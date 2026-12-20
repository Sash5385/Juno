// Telegram-бот Juno: один спільний бот для всіх майстрів.
// Налаштування (лише сервер, правила БД закривають читання/запис): _config/telegram = { token, secret?, username? }.
//   Власник вписує token у консолі Firebase → тригер onTelegramConfig сам генерує secret, бере username (getMe),
//   публікує його в tg_bot/username (публічне — кабінет клієнта будує посилання t.me/...) і ставить webhook.
// Прив'язка клієнта: кабінет пише tg_codes/{code} = { iid, uid, at } і відкриває t.me/{bot}?start={code};
//   webhook на /start {code} пише instructors/{iid}/users/{uid}/telegram = { chatId, at } і tg_chats/{chatId}/{iid~uid}.
// Нагадування в Telegram — функція тарифу (Про або доплата до Соло): без неї tgSendToStudent нічого не шле.
// Вхід клієнта через Telegram (loginHandler): кабінет просить код (action start) → відкриває t.me/{bot}?start=login_{code}
//   → бот просить підтвердити кнопкою «✅ Увійти в Juno» → кабінет опитує (action poll) і отримує custom token
//   Firebase для uid tg_{id користувача Telegram}. Вузли tg_logins/{code} і tg_login_wait/{chatId} — лише сервер.
const admin = require("firebase-admin");
const crypto = require("crypto");
const { t, normLang } = require("./i18n.cjs");
const { hasFeature } = require("./src/plans");

const db = () => admin.database();
const CODE_TTL_MS = 60 * 60 * 1000; // код прив'язки дійсний 1 год
const LOGIN_TTL_MS = 10 * 60 * 1000; // код входу дійсний 10 хв
const LOGIN_CODE_RE = /^[A-Za-z0-9]{32}$/;
const WEBHOOK_URL = "https://europe-west1-juno-booking.cloudfunctions.net/telegramWebhook";

let cfgCache = null;
async function tgConfig() {
  if (cfgCache && Date.now() - cfgCache.at < 60000) return cfgCache.v;
  const v = (await db().ref("_config/telegram").get()).val() || {};
  cfgCache = { v, at: Date.now() };
  return v;
}

async function tgApi(token, method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload || {}),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: !!j.ok, result: j.result, description: j.description };
}

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

// Надіслати клієнту в Telegram (якщо підключено). true — доставлено.
async function tgSendToStudent(iid, uid, title, body, link, lang) {
  const { token } = await tgConfig();
  if (!token) return false;
  // Тариф майстра без Telegram-бота — не шлемо (клієнт отримає push, як і раніше)
  const lic = (await db().ref(`instructors/${iid}/license`).get()).val();
  if (!hasFeature(lic, "tgbot")) return false;
  const ref = db().ref(`instructors/${iid}/users/${uid}/telegram`);
  const chatId = (await ref.child("chatId").get()).val();
  if (!chatId) return false;
  const text = [title && `<b>${esc(title)}</b>`, body && esc(body)].filter(Boolean).join("\n");
  const payload = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (link && /^https:\/\//.test(link)) payload.reply_markup = { inline_keyboard: [[{ text: t(normLang(lang), "Відкрити"), url: link }]] };
  try {
    const r = await tgApi(token, "sendMessage", payload);
    // 403 — клієнт заблокував бота / видалив чат: відв'язуємо, щоб не стукати марно
    if (r.status === 403 || (r.status === 400 && /chat not found/i.test(r.description || ""))) {
      await unlink(iid, uid, chatId);
      return false;
    }
    return r.ok;
  } catch (e) {
    console.error("tgSend failed:", e?.message || e);
    return false;
  }
}

async function unlink(iid, uid, chatId) {
  const u = { [`instructors/${iid}/users/${uid}/telegram`]: null };
  if (chatId) u[`tg_chats/${chatId}/${iid}~${uid}`] = null;
  await db().ref().update(u).catch(() => {});
}

async function reply(token, chatId, text) {
  await tgApi(token, "sendMessage", { chat_id: chatId, text }).catch(() => {});
}

// HTTPS webhook від Telegram
async function handleWebhook(req, res) {
  if (req.method !== "POST") { res.status(405).send(""); return; }
  const { token, secret } = await tgConfig();
  if (!token || !secret || req.get("X-Telegram-Bot-Api-Secret-Token") !== secret) { res.status(403).send(""); return; }
  try {
    const msg = req.body?.message;
    const chatId = msg?.chat?.id;
    const text = String(msg?.text || "").trim();
    if (!chatId || msg.chat.type !== "private") { res.status(200).send("ok"); return; }
    const L = normLang(msg.from?.language_code);

    const login = text.match(/^\/start\s+login_([A-Za-z0-9]{32})$/);
    if (login) { await loginStart(token, chatId, msg.from, login[1], L); res.status(200).send("ok"); return; }
    const wait = (await db().ref(`tg_login_wait/${chatId}`).get()).val();
    // Гостьовий запис: клієнт ділиться СВОЇМ контактом (кнопка request_contact) — беремо номер, лише якщо контакт його власний
    if (wait && wait.contact && msg.contact) {
      const own = msg.contact.user_id && msg.contact.user_id === msg.from?.id;
      await loginConfirm(token, chatId, msg.from, wait, L, own ? msg.contact.phone_number : null);
      res.status(200).send("ok"); return;
    }
    if (wait && text === wait.label) { await loginConfirm(token, chatId, msg.from, wait, L); res.status(200).send("ok"); return; }

    const m = text.match(/^\/start(?:\s+([A-Za-z0-9]{16,40}))?$/);
    if (m && m[1]) {
      const codeRef = db().ref(`tg_codes/${m[1]}`);
      const c = (await codeRef.get()).val();
      await codeRef.remove().catch(() => {});
      if (!c || !c.iid || !c.uid || !(Date.now() - (c.at || 0) < CODE_TTL_MS)) {
        await reply(token, chatId, t(L, "Посилання застаріло. Відкрийте кабінет і натисніть «Підключити Telegram» ще раз."));
      } else {
        const ul = normLang((await db().ref(`instructors/${c.iid}/users/${c.uid}/lang`).get()).val() || L);
        await db().ref().update({
          [`instructors/${c.iid}/users/${c.uid}/telegram`]: { chatId, at: Date.now() },
          [`tg_chats/${chatId}/${c.iid}~${c.uid}`]: true,
        });
        await reply(token, chatId, t(ul, "✅ Telegram підключено. Сюди надходитимуть нагадування про записи. Відключити — командою /stop або в кабінеті."));
      }
    } else if (text === "/stop") {
      const links = (await db().ref(`tg_chats/${chatId}`).get()).val() || {};
      await Promise.all(Object.keys(links).map(async (k) => {
        const [iid, uid] = k.split("~");
        const cur = (await db().ref(`instructors/${iid}/users/${uid}/telegram/chatId`).get()).val();
        if (cur === chatId) await db().ref(`instructors/${iid}/users/${uid}/telegram`).remove().catch(() => {});
      }));
      await db().ref(`tg_chats/${chatId}`).remove().catch(() => {});
      await reply(token, chatId, t(L, "Telegram відключено. Нагадування сюди більше не надходитимуть."));
    } else {
      await reply(token, chatId, t(L, "Щоб отримувати нагадування, відкрийте кабінет клієнта і натисніть «Підключити Telegram»."));
    }
  } catch (e) {
    console.error("telegramWebhook:", e?.message || e);
  }
  res.status(200).send("ok"); // завжди 200, інакше Telegram повторює доставку
}

// ── Вхід клієнта через Telegram ──
const loginLabel = (L) => t(L, "✅ Увійти в Juno");

// /start login_{code}: просимо підтвердити вхід кнопкою (захист від чужого посилання на вхід)
async function loginStart(token, chatId, from, code, L) {
  const c = (await db().ref(`tg_logins/${code}`).get()).val();
  if (!c || c.tgId || !(Date.now() - (c.at || 0) < LOGIN_TTL_MS) || !from?.id) {
    await reply(token, chatId, t(L, "Посилання для входу застаріло. Поверніться в застосунок і натисніть «Увійти через Telegram» ще раз."));
    return;
  }
  const contact = !!c.contact;
  const label = contact ? t(L, "📱 Поділитися номером") : loginLabel(L);
  await db().ref(`tg_login_wait/${chatId}`).set({ code, label, at: Date.now(), ...(contact ? { contact: true } : {}) });
  await tgApi(token, "sendMessage", {
    chat_id: chatId,
    text: contact
      ? t(L, "Щоб підтвердити запис, поділіться номером кнопкою нижче. Якщо ви зараз не записуєтесь у Juno — нічого не натискайте.")
      : t(L, "Підтвердіть вхід у Juno кнопкою нижче. Якщо ви зараз не входите в Juno — нічого не натискайте."),
    reply_markup: { keyboard: [[contact ? { text: label, request_contact: true } : { text: label }]], one_time_keyboard: true, resize_keyboard: true },
  }).catch(() => {});
}

async function loginConfirm(token, chatId, from, wait, L, phone = null) {
  await db().ref(`tg_login_wait/${chatId}`).remove().catch(() => {});
  const ref = db().ref(`tg_logins/${wait.code}`);
  const c = (await ref.get()).val();
  const done = { reply_markup: { remove_keyboard: true } };
  if (!c || c.tgId || !(Date.now() - (c.at || 0) < LOGIN_TTL_MS) || !from?.id) {
    await tgApi(token, "sendMessage", { chat_id: chatId, text: t(L, "Посилання для входу застаріло. Поверніться в застосунок і натисніть «Увійти через Telegram» ще раз."), ...done }).catch(() => {});
    return;
  }
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").slice(0, 60);
  const ph = phone ? String(phone).replace(/[^\d+]/g, "").replace(/^(?!\+)/, "+").slice(0, 20) : null;
  await ref.update({ tgId: from.id, name, okAt: Date.now(), ...(ph ? { phone: ph } : {}) });
  await tgApi(token, "sendMessage", { chat_id: chatId, text: wait.contact ? t(L, "✅ Номер отримано. Поверніться в Juno — запис завершиться сам.") : t(L, "✅ Вхід підтверджено. Поверніться в застосунок Juno."), ...done }).catch(() => {});
}

// POST { action: "start", contact? } → { code, bot }; POST { action: "poll", code } → { pending } | { token, name, phone } | 410
// contact: true — гостьовий запис: бот просить поділитися номером (request_contact), номер віддаємо разом із токеном
async function loginHandler(req, res, createToken) {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  const { username } = await tgConfig();
  if (!username) { res.status(503).json({ error: "bot not configured" }); return; }
  const action = req.body?.action;
  if (action === "start") {
    const code = crypto.randomBytes(16).toString("hex"); // 32 символи, 128 біт
    await db().ref(`tg_logins/${code}`).set({ at: Date.now(), ...(req.body?.contact === true ? { contact: true } : {}) });
    // Прибирання прострочених кодів (вузол лише сервера, тож чистимо тут)
    const old = await db().ref("tg_logins").orderByChild("at").endAt(Date.now() - LOGIN_TTL_MS).limitToFirst(20).get().catch(() => null);
    if (old?.exists()) await Promise.all(Object.keys(old.val()).map((k) => db().ref(`tg_logins/${k}`).remove().catch(() => {})));
    res.json({ code, bot: username });
    return;
  }
  if (action === "poll") {
    const code = String(req.body?.code || "");
    if (!LOGIN_CODE_RE.test(code)) { res.status(400).json({ error: "bad code" }); return; }
    const ref = db().ref(`tg_logins/${code}`);
    const c = (await ref.get()).val();
    if (!c || !(Date.now() - (c.at || 0) < LOGIN_TTL_MS)) { await ref.remove().catch(() => {}); res.status(410).json({ error: "expired" }); return; }
    if (!c.tgId) { res.json({ pending: true }); return; }
    // Код одноразовий: забираємо транзакцією, щоб два опитування не отримали токен двічі
    const claim = await ref.transaction((cur) => (cur && cur.tgId && !cur.usedAt ? { ...cur, usedAt: Date.now() } : undefined));
    if (!claim.committed) { res.status(410).json({ error: "used" }); return; }
    await ref.remove().catch(() => {});
    try {
      const tokenStr = await createToken(`tg_${c.tgId}`);
      res.json({ token: tokenStr, name: c.name || "", phone: c.phone || "" });
    } catch (e) {
      console.error("telegram login createCustomToken:", e?.message || e);
      res.status(503).json({ error: "iam" });
    }
    return;
  }
  res.status(400).json({ error: "action" });
}

// Тригер на _config/telegram/token: secret + username + setWebhook
async function onConfigToken(event) {
  cfgCache = null;
  const token = event.data.after.val();
  if (!token || typeof token !== "string") { await db().ref("tg_bot").remove().catch(() => {}); return; }
  const me = await tgApi(token, "getMe");
  if (!me.ok) { console.error("Telegram getMe failed:", me.description); return; }
  let secret = (await db().ref("_config/telegram/secret").get()).val();
  if (!secret) { secret = crypto.randomBytes(24).toString("hex"); await db().ref("_config/telegram/secret").set(secret); }
  await db().ref("_config/telegram/username").set(me.result.username);
  const wh = await tgApi(token, "setWebhook", { url: WEBHOOK_URL, secret_token: secret, allowed_updates: ["message"] });
  if (!wh.ok) console.error("Telegram setWebhook failed:", wh.description);
  await db().ref("tg_bot/username").set(me.result.username);
  cfgCache = null;
}

module.exports = { tgSendToStudent, handleWebhook, onConfigToken, loginHandler };
