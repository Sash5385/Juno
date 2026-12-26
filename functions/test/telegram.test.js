// Юніт-тест Telegram-бота: БД і Telegram API — у пам'яті (без мережі й емулятора).
const assert = require("node:assert/strict");
const { test } = require("node:test");

// ── Фейкова RTDB (get/set/update/remove на дереві в пам'яті)
const tree = {};
const parts = (p) => String(p || "").split("/").filter(Boolean);
const getAt = (p) => parts(p).reduce((o, k) => (o == null ? undefined : o[k]), tree);
function setAt(p, v) {
  const ks = parts(p); let o = tree;
  for (const k of ks.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === "object" ? o[k] : {};
  if (v == null) delete o[ks.at(-1)]; else o[ks.at(-1)] = JSON.parse(JSON.stringify(v));
}
const mkRef = (p = "") => ({
  child: (c) => mkRef(`${p}/${c}`),
  get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : v), exists: () => v !== undefined }; },
  set: async (v) => setAt(p, v),
  remove: async () => setAt(p, null),
  update: async (u) => { for (const [k, v] of Object.entries(u)) setAt(`${p}/${k}`, v); },
  // Як справжній SDK: перший виклик — з null (кешу немає); undefined на ньому скасовує транзакцію без звірки з сервером
  transaction: async (fn) => {
    const snap = () => ({ val: () => { const v = getAt(p); return v === undefined ? null : v; }, exists: () => getAt(p) !== undefined });
    if (fn(null) === undefined) return { committed: false, snapshot: { val: () => null, exists: () => false } };
    const cur = getAt(p); const next = fn(cur === undefined ? null : JSON.parse(JSON.stringify(cur)));
    if (next === undefined) return { committed: false, snapshot: snap() };
    setAt(p, next); return { committed: true, snapshot: snap() };
  },
  orderByChild: (k) => ({ endAt: (max) => ({ limitToFirst: () => ({ get: async () => {
    const v = Object.fromEntries(Object.entries(getAt(p) || {}).filter(([, x]) => (x?.[k] ?? 0) <= max));
    return { val: () => v, exists: () => Object.keys(v).length > 0 };
  } }) }) }),
});
const adminPath = require.resolve("firebase-admin");
require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { database: () => ({ ref: mkRef }) } };

// ── Фейковий Telegram API
const calls = [];
let sendStatus = 200;
global.fetch = async (url, opts) => {
  const method = url.split("/").pop(); const body = JSON.parse(opts.body);
  calls.push({ method, body });
  if (method === "getMe") return { status: 200, json: async () => ({ ok: true, result: { username: "juno_test_bot" } }) };
  if (method === "sendMessage" && sendStatus !== 200) return { status: sendStatus, json: async () => ({ ok: false, description: "Forbidden: bot was blocked by the user" }) };
  return { status: 200, json: async () => ({ ok: true, result: {} }) };
};

const tg = require("../telegram");
const resMock = () => { const r = { code: 0, status(c) { r.code = c; return r; }, send() { return r; } }; return r; };
const req = (secret, message) => ({ method: "POST", body: { message }, get: (h) => (h === "X-Telegram-Bot-Api-Secret-Token" ? secret : undefined) });
const msg = (text, chatId = 555) => ({ chat: { id: chatId, type: "private" }, from: { language_code: "uk" }, text });

test("telegram: налаштування, прив'язка, відправка, /stop", async () => {
  setAt("_config/telegram/token", "T0KEN");
  await tg.onConfigToken({ data: { after: { val: () => "T0KEN" } } });
  const secret = getAt("_config/telegram/secret");
  assert.ok(secret && secret.length >= 32);
  assert.equal(getAt("tg_bot/username"), "juno_test_bot");
  const wh = calls.find((c) => c.method === "setWebhook");
  assert.equal(wh.body.secret_token, secret);

  // Невірний секрет → 403, нічого не пишеться
  let r = resMock(); await tg.handleWebhook(req("bad", msg("/start abcdefghij0123456789")), r);
  assert.equal(r.code, 403);

  // Прив'язка за кодом
  setAt("tg_codes/abcdefghij0123456789", { iid: "inst1", uid: "stu1", at: Date.now() });
  r = resMock(); await tg.handleWebhook(req(secret, msg("/start abcdefghij0123456789")), r);
  assert.equal(r.code, 200);
  assert.equal(getAt("instructors/inst1/users/stu1/telegram/chatId"), 555);
  assert.equal(getAt("tg_chats/555/inst1~stu1"), true);
  assert.equal(getAt("tg_codes/abcdefghij0123456789"), undefined);

  // Повторне використання коду — відмова, прив'язка не змінюється
  r = resMock(); await tg.handleWebhook(req(secret, msg("/start abcdefghij0123456789", 777)), r);
  assert.equal(getAt("instructors/inst1/users/stu1/telegram/chatId"), 555);

  // Прострочений код
  setAt("tg_codes/oldoldoldo0123456789", { iid: "inst1", uid: "stu2", at: Date.now() - 2 * 3600000 });
  await tg.handleWebhook(req(secret, msg("/start oldoldoldo0123456789", 888)), resMock());
  assert.equal(getAt("instructors/inst1/users/stu2"), undefined);

  // Відправка з HTML-екрануванням і кнопкою
  calls.length = 0;
  assert.equal(await tg.tgSendToStudent("inst1", "stu1", "⏰ <Нагадування>", "Завтра о 10:00", "https://aldemi.com.ua/junoclient/cabinet", "uk"), true);
  const sm = calls.find((c) => c.method === "sendMessage");
  assert.equal(sm.body.chat_id, 555);
  assert.match(sm.body.text, /&lt;Нагадування&gt;/);
  assert.equal(sm.body.reply_markup.inline_keyboard[0][0].url, "https://aldemi.com.ua/junoclient/cabinet");
  // Не підключений клієнт → false
  assert.equal(await tg.tgSendToStudent("inst1", "nobody", "a", "b", null, "uk"), false);

  // Бот заблоковано → відв'язка
  sendStatus = 403;
  assert.equal(await tg.tgSendToStudent("inst1", "stu1", "a", "b", null, "uk"), false);
  assert.equal(getAt("instructors/inst1/users/stu1/telegram"), undefined);
  sendStatus = 200;

  // /stop
  setAt("tg_codes/abcdefghij9999999999", { iid: "inst1", uid: "stu1", at: Date.now() });
  await tg.handleWebhook(req(secret, msg("/start abcdefghij9999999999")), resMock());
  assert.equal(getAt("instructors/inst1/users/stu1/telegram/chatId"), 555);
  await tg.handleWebhook(req(secret, msg("/stop")), resMock());
  assert.equal(getAt("instructors/inst1/users/stu1/telegram"), undefined);
  assert.equal(getAt("tg_chats/555"), undefined);
});

test("telegram: нагадування лише в тарифі з ботом", async () => {
  setAt("instructors/inst9/users/stu9/telegram", { chatId: 999 });
  setAt("instructors/inst9/license", { status: "active", tier: "solo", addons: { tgbot: false } });
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), false);
  setAt("instructors/inst9/license/addons/tgbot", true); // Соло + доплата
  // chatId вписав майстер, а людина бота не підключала (/start) — не шлемо
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), false);
  setAt("tg_chats/999", { "inst9~stu9": true });
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), true);
  setAt("instructors/inst9/license", { status: "active", tier: "salon" });
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), false);
  setAt("instructors/inst9/license", { status: "active", tier: "pro" });
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), true);
  setAt("instructors/inst9/license", { status: "trial", tier: "solo" }); // пробний — усе доступно
  assert.equal(await tg.tgSendToStudent("inst9", "stu9", "a", "b", null, "uk"), true);
});

test("telegram: вхід через бота", async () => {
  const secret = getAt("_config/telegram/secret");
  const jres = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  const post = async (body) => { const r = jres(); await tg.loginHandler({ method: "POST", body }, r, async (uid) => `TOKEN:${uid}`); return r; };

  let r = await post({ action: "start" });
  assert.equal(r.code, 200);
  const code = r.body.code;
  assert.match(code, /^[a-f0-9]{32}$/);
  assert.equal(r.body.bot, "juno_test_bot");
  const pin = r.body.pin;
  assert.match(pin, /^[1-9][0-9]$/);
  r = await post({ action: "poll", code });
  assert.deepEqual(r.body, { pending: true });

  // /start login_{code} → три числа на вибір (одне з екрана входу); без вибору токена нема
  calls.length = 0;
  const from = { id: 4242, first_name: "Олена", language_code: "uk" };
  const lmsg = (text) => ({ chat: { id: 4242, type: "private" }, from, text });
  await tg.handleWebhook(req(secret, lmsg(`/start login_${code}`)), resMock());
  const ask = calls.find((c) => c.method === "sendMessage");
  const choices = ask.body.reply_markup.keyboard[0].map((b) => b.text);
  assert.equal(choices.length, 3);
  assert.equal(new Set(choices).size, 3);
  assert.ok(choices.includes(pin));
  assert.equal((await post({ action: "poll", code })).body.pending, true);

  await tg.handleWebhook(req(secret, lmsg(pin)), resMock());
  r = await post({ action: "poll", code });
  assert.equal(r.body.token, "TOKEN:tg_4242");
  assert.equal(r.body.name, "Олена");
  // Відповідь загубилась — той самий код ще хвилину віддає вхід; далі згорає
  assert.equal((await post({ action: "poll", code })).body.token, "TOKEN:tg_4242");
  setAt(`tg_logins/${code}/usedAt`, Date.now() - 61000);
  assert.equal((await post({ action: "poll", code })).code, 410);

  // Прострочений код і чужий формат
  setAt("tg_logins/" + "b".repeat(32), { at: Date.now() - 11 * 60000 });
  assert.equal((await post({ action: "poll", code: "b".repeat(32) })).code, 410);
  assert.equal((await post({ action: "poll", code: "../x" })).code, 400);
  // Натискання кнопки без очікування входу — звичайна відповідь, токена нема
  calls.length = 0;
  await tg.handleWebhook(req(secret, lmsg(pin)), resMock());
  assert.equal(getAt("tg_login_wait/4242"), undefined);

  // Чуже посилання на вхід: хибне число — код згорає, токена нема
  r = await post({ action: "start" });
  const code2 = r.body.code, pin2 = r.body.pin;
  calls.length = 0;
  await tg.handleWebhook(req(secret, lmsg(`/start login_${code2}`)), resMock());
  const wrong = calls.find((c) => c.method === "sendMessage").body.reply_markup.keyboard[0].map((b) => b.text).find((x) => x !== pin2);
  await tg.handleWebhook(req(secret, lmsg(wrong)), resMock());
  assert.equal(getAt(`tg_logins/${code2}`), undefined);
  assert.equal((await post({ action: "poll", code: code2 })).code, 410);
});

test("telegram: гостьовий запис — поділитися номером", async () => {
  const secret = getAt("_config/telegram/secret");
  const jres = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  const post = async (body) => { const r = jres(); await tg.loginHandler({ method: "POST", body }, r, async (uid) => `TOKEN:${uid}`); return r; };
  const from = { id: 5151, first_name: "Ірина", language_code: "uk" };
  const msg = (extra) => ({ chat: { id: 5151, type: "private" }, from, ...extra });

  // Число з екрана → потім свій контакт → токен + номер
  const pickPin = async (pin) => {
    const kb = calls.find((c) => c.method === "sendMessage").body.reply_markup.keyboard[0].map((x) => x.text);
    assert.ok(kb.includes(pin));
    calls.length = 0;
    await tg.handleWebhook(req(secret, msg({ text: pin })), resMock());
  };
  let st = (await post({ action: "start", contact: true })).body;
  let code = st.code;
  calls.length = 0;
  await tg.handleWebhook(req(secret, msg({ text: `/start login_${code}` })), resMock());
  // Контакт до числа — не приймаємо (підсунуте посилання)
  await tg.handleWebhook(req(secret, msg({ contact: { user_id: 5151, phone_number: "380671112233" } })), resMock());
  assert.equal((await post({ action: "poll", code })).body.pending, true);
  await pickPin(st.pin);
  const btn = calls.find((c) => c.method === "sendMessage").body.reply_markup.keyboard[0][0];
  assert.equal(btn.request_contact, true);
  await tg.handleWebhook(req(secret, msg({ contact: { user_id: 5151, phone_number: "380671112233" } })), resMock());
  let r = await post({ action: "poll", code });
  assert.equal(r.body.token, "TOKEN:tg_5151");
  assert.equal(r.body.phone, "+380671112233");
  assert.equal(getAt("system/tgPhone/tg_5151"), "+380671112233");

  // Чужий контакт (переслали) → вхід є, номера нема
  st = (await post({ action: "start", contact: true })).body;
  code = st.code;
  calls.length = 0;
  await tg.handleWebhook(req(secret, msg({ text: `/start login_${code}` })), resMock());
  await pickPin(st.pin);
  await tg.handleWebhook(req(secret, msg({ contact: { user_id: 777, phone_number: "+380000000000" } })), resMock());
  r = await post({ action: "poll", code });
  assert.equal(r.body.token, "TOKEN:tg_5151");
  assert.equal(r.body.phone, "");
  assert.equal(getAt("system/tgPhone/tg_5151"), "+380671112233"); // підтверджений раніше лишається
});
