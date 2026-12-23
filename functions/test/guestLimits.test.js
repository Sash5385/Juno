// node functions/test/guestLimits.test.js — антиспам гостьових записів (база й Auth у пам'яті)
const assert = require("node:assert/strict");
const { test } = require("node:test");
const tree = {};
const parts = (p) => String(p || "").split("/").filter(Boolean);
const getAt = (p) => parts(p).reduce((o, k) => (o == null ? undefined : o[k]), tree);
function setAt(p, v) { const ks = parts(p); let o = tree; for (const k of ks.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === "object" ? o[k] : {}; if (v == null) delete o[ks.at(-1)]; else o[ks.at(-1)] = JSON.parse(JSON.stringify(v)); }
const mkRef = (p = "") => ({
  child: (c) => mkRef(`${p}/${c}`),
  get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : v), exists: () => v !== undefined }; },
  set: async (v) => setAt(p, v), update: async (u) => { for (const [k, v] of Object.entries(u)) setAt(`${p}/${k}`, v); }, remove: async () => setAt(p, null),
  transaction: async (fn) => { const cur = getAt(p); const next = fn(cur === undefined ? null : JSON.parse(JSON.stringify(cur))); setAt(p, next); return { committed: true }; },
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
