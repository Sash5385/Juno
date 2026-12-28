// node functions/test/guestLimits.test.js — антиспам гостьових записів (база й Auth у пам'яті)
const assert = require("node:assert/strict");
const { test } = require("node:test");
const tree = {};
const parts = (p) => String(p || "").split("/").filter(Boolean);
const getAt = (p) => parts(p).reduce((o, k) => (o == null ? undefined : o[k]), tree);
function setAt(p, v) { const ks = parts(p); let o = tree; for (const k of ks.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === "object" ? o[k] : {}; if (v == null) delete o[ks.at(-1)]; else o[ks.at(-1)] = JSON.parse(JSON.stringify(v)); }
const mkRef = (p = "") => ({
  orderByChild: (k) => ({ equalTo: (x) => ({ get: async () => { const v = Object.fromEntries(Object.entries(getAt(p) || {}).filter(([, o]) => o?.[k] === x)); return { val: () => v }; } }) }),
  child: (c) => mkRef(`${p}/${c}`),
  get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : v), exists: () => v !== undefined }; },
  set: async (v) => setAt(p, v), update: async (u) => { for (const [k, v] of Object.entries(u)) setAt(`${p}/${k}`, v); }, remove: async () => setAt(p, null),
  transaction: async (fn) => { const cur = getAt(p); const next = fn(cur === undefined ? null : JSON.parse(JSON.stringify(cur))); if (next === undefined) return { committed: false }; setAt(p, next); return { committed: true }; },
});
const users = { anon1: { providerData: [] }, anon2: { providerData: [] }, reg1: { providerData: [{ providerId: "phone" }], phoneNumber: "+380671112233" } };
const adminPath = require.resolve("firebase-admin");
const fakeAdmin = { initializeApp: () => {}, database: Object.assign(() => ({ ref: mkRef }), { ServerValue: {} }), auth: () => ({ getUser: async (uid) => { if (!users[uid]) throw new Error("no user"); return users[uid]; } }) };
require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: fakeAdmin };
const { rejectStudentBookingReason, guestKindOf } = require("../src/bookingRules");

const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const bk = (phone, time = "10:00") => ({ date: day, time, durationHours: 1, phone });

test("guestKindOf", async () => {
  assert.equal(await guestKindOf("tg_5"), "tg");
  assert.equal(await guestKindOf("anon1"), "anon");
  assert.equal(await guestKindOf("reg1"), null);
});

test("гість без номера — відмова; анонім — не більше 2 на добу", async () => {
  assert.equal(await rejectStudentBookingReason("i1", "anon1", bk("")), "no-phone");
  setAt("instructors/i1/rate", null);
  assert.equal(await rejectStudentBookingReason("i1", "anon1", bk("+380501110001")), null);
  assert.equal(await rejectStudentBookingReason("i1", "anon1", bk("+380501110002", "11:00")), null);
  assert.equal(await rejectStudentBookingReason("i1", "anon1", bk("+380501110003", "12:00")), "rate-limit");
});

test("один номер — не більше 3 записів на добу з різних акаунтів", async () => {
  setAt("instructors/i2/rate", null);
  const ph = "+380509998877";
  assert.equal(await rejectStudentBookingReason("i2", "tg_1", bk(ph)), null);
  assert.equal(await rejectStudentBookingReason("i2", "tg_2", bk(ph)), null);
  assert.equal(await rejectStudentBookingReason("i2", "anon2", bk(ph)), null);
  assert.equal(await rejectStudentBookingReason("i2", "tg_3", bk(ph)), "rate-limit");
  // звичайний клієнт тим самим номером — гостьові ліміти не діють
  assert.equal(await rejectStudentBookingReason("i2", "reg1", bk(ph)), null);
});

test("не більше 20 гостьових записів на годину в майстра", async () => {
  setAt("instructors/i3/rate", null);
  for (let i = 0; i < 20; i++) assert.equal(await rejectStudentBookingReason("i3", `tg_${100 + i}`, bk(`+38050${String(1000000 + i)}`)), null);
  assert.equal(await rejectStudentBookingReason("i3", "tg_999", bk("+380507770000")), "rate-limit");
});

test("передоплата — від ціни послуги на сервері, а не від ціни з клієнта", async () => {
  const { prepayFieldsFor } = require("../src/prepay");
  setAt("instructors/i4/admin_data/services", [{ id: "s1", price: 600, duration: 60 }]);
  setAt("instructors/i4/admin_settings", { prepayEnabled: true, prepayLink: "https://send.monobank.ua/jar/x" });
  const f = await prepayFieldsFor("i4", "anon1", { ...bk("+380501112233"), serviceId: "s1", price: 0 });
  assert.equal(f.payStatus, "awaiting");
  assert.equal(f.prepayAmount, 300);
  setAt("instructors/i4/admin_settings/prepayEnabled", false);
  assert.equal(await prepayFieldsFor("i4", "anon1", { ...bk("+380501112233"), serviceId: "s1", price: 600 }), null);
});

test("передоплату не обійти: вигаданий пакет чи послуга, крихітна тривалість", async () => {
  const { prepayFieldsFor } = require("../src/prepay");
  setAt("instructors/i5/admin_data/services", [{ id: "s1", price: 600, duration: 60 }, { id: "s2", price: 400, duration: 30 }]);
  setAt("instructors/i5/admin_settings", { prepayEnabled: true, prepayLink: "https://send.monobank.ua/jar/x" });
  const f = async (x) => (await prepayFieldsFor("i5", "reg1", { ...bk("+380501112233"), serviceId: "s1", price: 600, ...x }))?.prepayAmount;
  assert.equal(await f({}), 300);
  assert.equal(await f({ packageUseId: "x" }), 300);
  assert.equal(await f({ durationHours: 0.01 }), 300);
  assert.equal(await f({ durationHours: 2 }), 600);
  assert.equal(await f({ serviceId: "нема", price: 0 }), 200); // найдешевша послуга
  assert.equal(await f({ packageId: "p1" }), undefined); // справжній пакет — без передоплати
});

test("перенесення оплаченого запису: оплата переходить один раз і лише на ту саму послугу", async () => {
  const { movePaidPrepay } = require("../src/prepay");
  const old = { date: day, time: "10:00", serviceId: "s1", status: "confirmed", payStatus: "paid", prepayAmount: 300, paidAt: 5 };
  setAt("instructors/i6/bookings/reg1/old", old);
  const nb = { ...bk("1", "12:00"), serviceId: "s1", rescheduledFrom: `${day} 10:00` };
  assert.equal(await movePaidPrepay("i6", "reg1", "n0", { ...nb, serviceId: "s2" }), null);
  assert.equal(await movePaidPrepay("i6", "reg1", "n0", { ...nb, rescheduledFrom: `${day} 09:00` }), null);
  assert.deepEqual(await movePaidPrepay("i6", "reg1", "n1", nb), { payStatus: "paid", prepayAmount: 300, paidAt: 5 });
  assert.equal(getAt("instructors/i6/bookings/reg1/old/status"), "cancelled");
  assert.equal(await movePaidPrepay("i6", "reg1", "n2", nb), null); // удруге — ні
});

test("ліміт за IP не обійти підробленим X-Forwarded-For", async () => {
  const { ipAllowed } = require("../ipRate");
  const db = { ref: mkRef };
  let ok = 0;
  for (let i = 0; i < 100; i++) if (await ipAllowed(db, { headers: { "x-forwarded-for": `10.0.0.${i}, 5.5.5.5` } }, "tst", 5, 60000)) ok++;
  assert.equal(ok, 50);
  let own = 0;
  for (let i = 0; i < 9; i++) if (await ipAllowed(db, { headers: { "x-forwarded-for": "7.7.7.7" } }, "tst", 5, 60000)) own++;
  assert.equal(own, 5);
});

test("журнал платежів відновлюється із system", async () => {
  const { syncPayLog } = require("../src/payments");
  setAt("system/payLog/i7", { a: { at: 1 } });
  await syncPayLog("i7", { paymentLog: { b: { at: 2 } } });
  assert.deepEqual(getAt("system/payLog/i7"), { a: { at: 1 }, b: { at: 2 } });
  assert.deepEqual(getAt("instructors/i7/license/paymentLog"), { a: { at: 1 } });
});

test("номер гостя з Telegram звіряється з тим, яким він поділився", async () => {
  const { unverifiedPhone } = require("../src/bookingRules");
  setAt("system/tgPhone", { tg_1: "+380671112233" });
  assert.equal(await unverifiedPhone("tg_1", { phone: "+38 067 111-22-33" }), false);
  assert.equal(await unverifiedPhone("tg_1", { phone: "0671112233" }), false);
  assert.equal(await unverifiedPhone("tg_1", { phone: "+380990000000" }), true);
  assert.equal(await unverifiedPhone("tg_1", {}), true);
  tree.system.tgPhone.tg_2 = ""; // контактом не поділився
  assert.equal(await unverifiedPhone("tg_2", { phone: "+380671112233" }), true);
  assert.equal(await unverifiedPhone("tg_3", { phone: "+380671112233" }), false); // звичайний вхід через Telegram
  assert.equal(await unverifiedPhone("anon1", { phone: "+380671112233" }), true);
  assert.equal(await unverifiedPhone("reg1", { phone: "+380990000000" }), false);
});


test("час запису: минулий і ближче за bookCutoffHours — відмова", async () => {
  const kyiv = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
  const at = (ms) => ({ ...kyiv(ms), durationHours: 1 });
  const H = 3600000, now = Date.now();
  assert.equal(await rejectStudentBookingReason("i3", "cut1", at(now - 2 * H)), "past-date");
  assert.equal(await rejectStudentBookingReason("i3", "cut2", at(now + 1 * H)), "cutoff"); // типово 2 год
  assert.equal(await rejectStudentBookingReason("i3", "cut3", at(now + 3 * H)), null);
  setAt("instructors/i3/admin_settings/bookCutoffHours", 0);
  assert.equal(await rejectStudentBookingReason("i3", "cut4", at(now + 20 * 60000)), null);
  setAt("instructors/i3/admin_settings/bookCutoffHours", 5);
  assert.equal(await rejectStudentBookingReason("i3", "cut5", at(now + 4 * H)), "cutoff");
  assert.equal(await rejectStudentBookingReason("i3", "cut6", at(now + 6 * H)), null);
});
