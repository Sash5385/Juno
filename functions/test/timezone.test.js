// Юніт-тест часового поясу салону (admin_settings/timeZone): нагадування, передоплата, календар, «минула дата». БД — у пам'яті.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const tree = { instructors: {} };
const getAt = (p) => String(p || "").split("/").filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), tree);
const mkRef = (p = "") => ({ child: (c) => mkRef(`${p}/${c}`), get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : v), exists: () => v !== undefined }; } });
const adminPath = require.resolve("firebase-admin");
require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { initializeApp: () => {}, database: () => ({ ref: mkRef }) } };
const { isQuietHour, localDateKey, localMinutes, localToMs, tzOf, validTz } = require("../src/base");
const { buildCalendar } = require("../src/calendar");
const { prepayFieldsFor } = require("../src/prepay");
const iso = (d, t, z) => new Date(localToMs(d, t, z)).toISOString().slice(0, 16);

test("час салону → UTC: Київ (типово), Варшава, Нью-Йорк, Індія", () => {
  assert.equal(iso("2027-01-12", "10:00"), "2027-01-12T08:00");
  assert.equal(iso("2027-07-12", "10:00"), "2027-07-12T07:00");
  assert.equal(iso("2027-01-12", "10:00", "Europe/Warsaw"), "2027-01-12T09:00");
  assert.equal(iso("2027-01-12", "10:00", "America/New_York"), "2027-01-12T15:00");
  assert.equal(iso("2027-01-12", "10:00", "Asia/Kolkata"), "2027-01-12T04:30");
  assert.ok(Number.isNaN(localToMs("2026-13-45", "99:99")) && Number.isNaN(localToMs(null, "10:00")));
});
test("доба переведення годинника", () => {
  assert.equal(iso("2027-03-28", "10:00", "Europe/Warsaw"), "2027-03-28T08:00");
  assert.equal(iso("2027-03-14", "04:00", "America/New_York"), "2027-03-14T08:00"); // уже літній час
  assert.equal(iso("2027-03-14", "01:30", "America/New_York"), "2027-03-14T06:30"); // ще зимовий
});
test("дата, хвилини й тихі години — за салоном", () => {
  const ms = Date.UTC(2027, 0, 12, 23, 30); // Київ 01:30 13-го, Нью-Йорк 18:30 12-го
  assert.equal(localDateKey(ms), "2027-01-13");
  assert.equal(localDateKey(ms, "America/New_York"), "2027-01-12");
  assert.equal(localMinutes(ms, "America/New_York"), 18 * 60 + 30);
  assert.equal(isQuietHour(ms, "Europe/Kyiv"), true);
  assert.equal(isQuietHour(ms, "America/New_York"), false);
});
test("tzOf: немає або невідомий пояс — Київ", async () => {
  tree.instructors = { a: {}, b: { admin_settings: { timeZone: "Mars/Base" } }, c: { admin_settings: { timeZone: "Europe/Warsaw" } } };
  assert.deepEqual([await tzOf("a"), await tzOf("b"), await tzOf("c"), validTz(5)], ["Europe/Kyiv", "Europe/Kyiv", "Europe/Warsaw", "Europe/Kyiv"]);
});
test("календар клієнта: 10:00 у салоні — та сама мить", () => {
  const args = { bookings: { b: { date: "2027-01-12", time: "10:00", durationHours: 1 } }, now: Date.UTC(2027, 0, 10) };
  assert.match(buildCalendar(args), /X-WR-TIMEZONE:Europe\/Kyiv[\s\S]*DTSTART:20270112T080000Z/);
  assert.match(buildCalendar({ ...args, timeZone: "Europe/Warsaw" }), /X-WR-TIMEZONE:Europe\/Warsaw[\s\S]*DTSTART:20270112T090000Z/);
});
test("передоплата: строк від часу візиту в поясі салону", async () => {
  const now = Date.UTC(2027, 0, 12, 12, 0); // візит о 10:00 у Нью-Йорку = 15:00 UTC, рівно 3 год
  const st = { prepayEnabled: true, prepayLink: "https://pay.example/x" };
  tree.instructors.ny = { admin_settings: { ...st, timeZone: "America/New_York" } };
  const b = { date: "2027-01-12", time: "10:00", price: 500 };
  assert.equal((await prepayFieldsFor("ny", "u", b, now)).payDueAt, now + 30 * 60000);
});
