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
