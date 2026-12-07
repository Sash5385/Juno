// Telegram-бот Juno: один спільний бот для всіх майстрів.
// Налаштування (лише сервер, правила БД закривають читання/запис): _config/telegram = { token, secret?, username? }.
//   Власник вписує token у консолі Firebase → тригер onTelegramConfig сам генерує secret, бере username (getMe),
//   публікує його в tg_bot/username (публічне — кабінет клієнта будує посилання t.me/...) і ставить webhook.
// Прив'язка клієнта: кабінет пише tg_codes/{code} = { iid, uid, at } і відкриває t.me/{bot}?start={code};
//   webhook на /start {code} пише instructors/{iid}/users/{uid}/telegram = { chatId, at } і tg_chats/{chatId}/{iid~uid}.
const admin = require("firebase-admin");
const crypto = require("crypto");
const { t, normLang } = require("./i18n.cjs");

const db = () => admin.database();
const CODE_TTL_MS = 60 * 60 * 1000; // код прив'язки дійсний 1 год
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

module.exports = { tgSendToStudent, handleWebhook, onConfigToken };
