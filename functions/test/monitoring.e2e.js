// Тест моніторингу помилок і вимкненого LiqPay на ЕМУЛЯТОРІ Realtime Database.
// Запуск (з кореня DrivePad): npx firebase-tools emulators:exec --only database --project demo-mon "node functions/test/monitoring.e2e.js"
process.env.GCLOUD_PROJECT = "demo-mon";
process.env.FIREBASE_DATABASE_EMULATOR_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:1"; // Auth-емулятора немає: пошук власника для push швидко падає, як і має
process.env.LIQPAY_PRIVATE_KEY = "k"; process.env.LIQPAY_PUBLIC_KEY = "k"; process.env.MONOBANK_TOKEN = "k";
delete process.env.LIQPAY_ENABLED;

const admin = require("firebase-admin");
const fns = require("../index.js");
const db = admin.database();
let failed = 0;
const check = (name, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`); };
const call = async (fn, { method = "POST", body = {}, ip = "1.1.1.1", token = "" } = {}) => {
  const res = { code: 200, out: null, headersSent: false, status(c) { this.code = c; return this; }, json(b) { this.out = b; this.headersSent = true; return this; }, send(b) { this.out = b; this.headersSent = true; return this; }, set() { return this; },
    // мінімум для cors-обгортки onRequest
    on() {}, setHeader() {}, getHeader() {}, removeHeader() {}, end() {} };
  const req = { method, body, headers: { "x-forwarded-for": ip }, ip, get: (h) => (h === "Authorization" ? `Bearer ${token}` : "test-agent") };
  await (fn.run || fn)(req, res);
  return res;
};
const log = async () => (await db.ref("system/errorLog").get()).val() || {};
const err = (over = {}) => ({ app: "admin", message: "TypeError: x is undefined", stack: "TypeError: x\n    at a (app.js:1:1)\n    at b (app.js:2:2)", url: "/schedule?token=secret", version: "v02.10.19", ua: "UA", ...over });

(async () => {
  await db.ref("/").set(null);
  console.log("── reportError");
  let r = await call(fns.reportError, { body: err() });
  let l = await log(); const k = Object.keys(l);
  check("valid report → 200 and stored", r.code === 200 && k.length === 1 && l[k[0]].count === 1 && l[k[0]].app === "admin", JSON.stringify(l));
  check("query string stripped from url", l[k[0]]?.url === "/schedule", l[k[0]]?.url);
  await call(fns.reportError, { body: err({ version: "v02.10.20" }) });
  l = await log();
  check("same error groups: count=2, latest version kept", Object.keys(l).length === 1 && l[k[0]].count === 2 && l[k[0]].version === "v02.10.20");
  await call(fns.reportError, { body: err({ app: "client" }) });
  check("same message from other app is a separate group", Object.keys(await log()).length === 2);
  r = await call(fns.reportError, { body: { message: "" } });
  check("empty message → 400", r.code === 400);
  r = await call(fns.reportError, { method: "GET" });
  check("GET → 405", r.code === 405);
  await call(fns.reportError, { body: err({ message: "x".repeat(5000), stack: "s".repeat(9000), ua: "u".repeat(999) }) });
  const big = Object.values(await log()).find((e) => e.message.startsWith("xxxx"));
  check("oversized fields are truncated", big && big.message.length === 300 && big.stack.length === 1500 && big.ua.length === 160);
  let last;
  for (let i = 0; i < 25; i++) last = await call(fns.reportError, { body: err({ message: `flood ${i}` }), ip: "9.9.9.9" });
  const flood = Object.values(await log()).filter((e) => e.message.startsWith("flood")).length;
  check("rate limit: 20 per minute per IP, then 429", flood === 20 && last.code === 429, `stored=${flood} last=${last.code}`);
  r = await call(fns.reportError, { body: err({ message: "other ip ok" }), ip: "8.8.8.8" });
  check("other IP is not limited", r.code === 200);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  await db.ref("system/errorLogMeta/daily").set({ d: today, n: 300 });
  r = await call(fns.reportError, { body: err({ message: "over daily cap" }), ip: "7.7.7.7" });
  check("daily cap of NEW errors: not stored", r.code === 200 && !Object.values(await log()).some((e) => e.message === "over daily cap"));
  const before = Object.values(await log()).find((e) => e.message === "other ip ok").count;
  await call(fns.reportError, { body: err({ message: "other ip ok" }), ip: "7.7.7.8" });
  check("daily cap: known error still counted", Object.values(await log()).find((e) => e.message === "other ip ok").count === before + 1);
  await db.ref("system/errorLogMeta/daily").set({ d: "2000-01-01", n: 999 });
  await call(fns.reportError, { body: err({ message: "new day" }), ip: "7.7.7.9" });
  check("daily cap resets next day", Object.values(await log()).some((e) => e.message === "new day") && (await db.ref("system/errorLogMeta/daily").get()).val()?.n === 1);

  console.log("── submitContact");
  const contact = (over = {}) => ({ name: "Ім'я", email: "a@b.cd", message: "Привіт, питання", ...over });
  r = await call(fns.submitContact, { body: contact(), ip: "5.5.5.1" });
  check("contact stored", r.code === 200 && Object.keys((await db.ref("system/contactMessages").get()).val() || {}).length === 1);
  r = await call(fns.submitContact, { body: contact({ website: "spam" }), ip: "5.5.5.2" });
  check("honeypot: 200 but not stored", r.code === 200 && Object.keys((await db.ref("system/contactMessages").get()).val() || {}).length === 1);
  r = await call(fns.submitContact, { body: contact(), ip: "5.5.5.1" });
  check("same IP within 30 s → 429", r.code === 429);
  await db.ref("system/contactDaily").set({ d: today, n: 100 });
  r = await call(fns.submitContact, { body: contact(), ip: "5.5.5.3" });
  check("daily cap (any IP) → 429", r.code === 429 && Object.keys((await db.ref("system/contactMessages").get()).val() || {}).length === 1);

  console.log("── submitFeedback");
  const toks = { cli: { uid: "u1", phone_number: "+380501112233" }, own: { uid: "i1", email: "m@x.cd" }, anon: { uid: "a1", firebase: { sign_in_provider: "anonymous" } }, str: { uid: "zz" }, ven: { uid: "v1", email: require("../vendor").VENDOR_EMAIL, email_verified: true }, fake: { uid: "v2", email: require("../vendor").VENDOR_EMAIL, email_verified: false } };
  admin.auth().verifyIdToken = async (t) => { if (!toks[t]) throw new Error("bad token"); return toks[t]; };
  await db.ref("instructors/i1").update({ "users/u1": { profile: { name: "Олена", phone: "1" } }, "admin_settings/profile": { name: "Майстер" } });
  await db.ref("system/contactMessages").remove();
  const fb = (over = {}) => ({ kind: "complaint", app: "client", iid: "i1", message: "Не відкривається чат", ...over });
  const fbAll = async () => Object.values((await db.ref("system/contactMessages").get()).val() || {});
  r = await call(fns.submitFeedback, { body: fb() });
  check("no sign-in → 401", r.code === 401);
  r = await call(fns.submitFeedback, { body: fb(), token: "anon" });
  check("anonymous guest → 401", r.code === 401 && (await fbAll()).length === 0);
  r = await call(fns.submitFeedback, { body: fb({ kind: "constructor" }), token: "cli" });
  check("unknown kind → 400", r.code === 400);
  r = await call(fns.submitFeedback, { body: fb({ message: "  a " }), token: "cli" });
  check("too short → 400", r.code === 400);
  r = await call(fns.submitFeedback, { body: fb({ name: "Підробка", phone: "000" }), token: "cli" });
  let f0 = (await fbAll())[0];
  check("client: stored, name/phone from server not body", r.code === 200 && f0.name === "Олена" && f0.phone === "+380501112233" && f0.iid === "i1" && f0.status === "new", JSON.stringify(f0));
  r = await call(fns.submitFeedback, { body: fb(), token: "cli" });
  check("same user within 30 s → 429", r.code === 429 && (await fbAll()).length === 1);
  r = await call(fns.submitFeedback, { body: fb({ app: "admin", kind: "idea" }), token: "own" });
  f0 = (await fbAll()).find((m) => m.uid === "i1");
  check("owner: name from profile", r.code === 200 && f0?.name === "Майстер" && f0.email === "m@x.cd" && f0.app === "admin");
  r = await call(fns.submitFeedback, { body: fb(), token: "str" });
  f0 = (await fbAll()).find((m) => m.uid === "zz");
  check("stranger cannot claim someone's salon", r.code === 200 && f0 && !f0.iid);
  await db.ref("system/feedbackRate/u1").set({ w: Date.now(), n: 5, t: 0 });
  r = await call(fns.submitFeedback, { body: fb(), token: "cli" });
  check("5 per day per account → 429", r.code === 429);
  await db.ref("system/feedbackRate").set({ all: { w: Date.now(), n: 200, t: 0 } });
  r = await call(fns.submitFeedback, { body: fb(), token: "cli" });
  check("daily cap for all → 429", r.code === 429 && (await fbAll()).length === 3);
  console.log("── replyFeedback");
  const cm0 = (await db.ref("system/contactMessages").get()).val();
  const idOf = (uid) => Object.keys(cm0).find((k) => cm0[k].uid === uid);
  const rep = (id, text = "Дякуємо, виправили") => ({ id, text });
  for (const token of ["", "cli", "own", "fake"]) { r = await call(fns.replyFeedback, { body: rep(idOf("u1")), token }); check(`reply by ${token || "nobody"} → 403`, r.code === 403); }
  r = await call(fns.replyFeedback, { body: rep("../x"), token: "ven" });
  check("bad id → 400", r.code === 400);
  r = await call(fns.replyFeedback, { body: rep("nope"), token: "ven" });
  check("deleted appeal → 404", r.code === 404);
  r = await call(fns.replyFeedback, { body: rep(idOf("u1")), token: "ven" });
  const rp = (await db.ref(`feedback_replies/u1/${idOf("u1")}`).get()).val(), m1 = (await db.ref(`system/contactMessages/${idOf("u1")}`).get()).val();
  check("reply stored for the author, appeal done", r.code === 200 && r.out.pushed === false && rp?.reply === "Дякуємо, виправили" && rp.app === "client" && rp.message === "Не відкривається чат" && m1.status === "done" && m1.reply === rp.reply, JSON.stringify([r.out, rp, m1]));
  r = await call(fns.replyFeedback, { body: rep(idOf("u1"), "ще раз"), token: "ven" });
  check("second reply → 409", r.code === 409);
  await db.ref("system/contactMessages/land").set({ name: "Гість", email: "a@b.cd", at: 1, status: "new" });
  r = await call(fns.replyFeedback, { body: rep("land"), token: "ven" });
  check("landing form (no account) → 400", r.code === 400 && r.out.error === "no-account");
  await db.ref("system/contactMessages/land").remove();
  // push: пристрій клієнта і майстра отримують сповіщення своєю мовою, без тексту відповіді
  const sent = [], realMsg = admin.messaging;
  Object.defineProperty(admin, "messaging", { configurable: true, value: () => ({ send: async (x) => { sent.push(x); return "ok"; } }) });
  await db.ref("instructors/i1").update({ "users/u5/fcmTokens/d": "tokC", "users/u5/lang": "en", "fcmTokens/d": "tokA" });
  await db.ref("system/contactMessages").update({ pc: { uid: "u5", iid: "i1", app: "client", kind: "bug", message: "m", at: 1, status: "new" }, pa: { uid: "i1", iid: "i1", app: "admin", kind: "bug", message: "m", at: 1, status: "new" } });
  r = await call(fns.replyFeedback, { body: rep("pc", "секрет"), token: "ven" });
  check("client push: own language, link to profile, no reply text", r.out.pushed === true && sent[0]?.token === "tokC" && sent[0].data.title === "📨 Reply to your message" && sent[0].data.url.endsWith("/cabinet/profile") && !JSON.stringify(sent[0]).includes("секрет"), JSON.stringify(sent));
  r = await call(fns.replyFeedback, { body: rep("pa"), token: "ven" });
  check("master push: opens feedback", r.out.pushed === true && sent[1]?.token === "tokA" && sent[1].data.url.includes("feedback=1"), JSON.stringify(sent));
  Object.defineProperty(admin, "messaging", { configurable: true, value: realMsg });
  await db.ref("system/contactMessages").update({ pc: null, pa: null });

  r = await call(fns.deleteAccount, { body: { type: "student", iid: "i1", uid: "u1" }, token: "own" });
  check("master removes client: complaint stays", r.code === 200 && (await fbAll()).some((m) => m.uid === "u1"), `code=${r.code}`);
  r = await call(fns.deleteAccount, { body: { type: "student", iid: "i1", uid: "u1" }, token: "cli" });
  check("client deletes own account: own complaints removed, others kept", r.code === 200 && !(await fbAll()).some((m) => m.uid === "u1") && (await fbAll()).length === 2, JSON.stringify(await fbAll()));
  check("client deletes own account: replies removed", !(await db.ref("feedback_replies/u1").get()).exists());
  await db.ref("system/feedbackRate/u1").set({ w: Date.now(), n: 1, t: 0 });
  await db.ref("system/feedbackRate/stale").set({ w: Date.now() - 2 * 86400000, n: 1, t: 0 });

  console.log("── cleanupErrorLog");
  await db.ref("system/errorLog/old1").set({ app: "admin", message: "old", count: 1, last: Date.now() - 20 * 86400000 });
  await db.ref("system/errorLog/new1").set({ app: "admin", message: "new", count: 1, last: Date.now() - 1000 });
  await db.ref("system/errorRate/stale").set({ w: Date.now() - 2 * 3600000, n: 3 });
  await db.ref("system/contactRate/stale").set({ w: Date.now() - 2 * 3600000, n: 1, t: 0 });
  const yr = Date.now() - 366 * 86400000;
  await db.ref("system/contactMessages").update({ oldDone: { at: yr, status: "done" }, oldNew: { at: yr, status: "new" }, freshDone: { at: Date.now(), status: "done" } });
  await db.ref("feedback_replies/u7").set({ old: { reply: "a", at: yr }, fresh: { reply: "b", at: Date.now() } });
  await (fns.cleanupErrorLog.run || fns.cleanupErrorLog)({});
  l = await log();
  const cm = (await db.ref("system/contactMessages").get()).val() || {};
  check("contact messages: only processed ones older than a year removed", !cm.oldDone && !!cm.oldNew && !!cm.freshDone);
  const r7 = (await db.ref("feedback_replies/u7").get()).val() || {};
  check("replies older than a year removed, fresh kept", !r7.old && !!r7.fresh);
  check("entries older than 14 days removed, fresh kept", !l.old1 && !!l.new1);
  check("stale rate counters removed", !(await db.ref("system/errorRate/stale").get()).exists() && !(await db.ref("system/contactRate/stale").get()).exists() && !(await db.ref("system/feedbackRate/stale").get()).exists() && (await db.ref("system/feedbackRate/u1").get()).exists());

  console.log("── LiqPay temporarily disabled");
  r = await call(fns.createLiqPayOrder, { body: { plan: "month" } });
  check("createLiqPayOrder → 503 while disabled", r.code === 503, `code=${r.code}`);
  r = await call(fns.createLiqPayOrder, { method: "GET" });
  check("createLiqPayOrder GET → 405", r.code === 405);

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
