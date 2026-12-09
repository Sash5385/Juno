// Юніт-тест підписки на календар (functions/src/calendar.js): БД — у пам'яті, без мережі й емулятора.
const assert = require("node:assert/strict");
const { test } = require("node:test");

// ── Фейкова RTDB (лише читання дерева в пам'яті)
const tree = {};
const getAt = (p) => String(p || "").split("/").filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), tree);
const mkRef = (p = "") => ({ child: (c) => mkRef(`${p}/${c}`), get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : v), exists: () => v !== undefined }; } });
const adminPath = require.resolve("firebase-admin");
require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { initializeApp: () => {}, database: () => ({ ref: mkRef }) } };

const { buildCalendar, fold, handler, tokenMatches } = require("../src/calendar");

const TOKEN = "a".repeat(43);
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
Object.assign(tree, {
  instructors: {
    m1: {
      admin_settings: { profile: { name: "Студія Ліна", address: "Київ, вул. Хрещатик, 1" } },
      masters: { mB: { name: "Олена" } },
      users: { c1: { calToken: TOKEN, lang: "uk", profile: { name: "Ірина Секретна", phone: "+380671234567" } } },
      bookings: { c1: {
        b1: { date: day(3), time: "10:00", durationHours: 1, serviceName: "Стрижка", status: "confirmed", studentName: "Ірина Секретна", phone: "+380671234567" },
        b2: { date: day(4), time: "15:30", durMin: 90, serviceName: "Фарбування", status: "pending", masterId: "mB" },
        b3: { date: day(5), time: "12:00", serviceName: "Скасований", status: "cancelled" },
        b4: { date: day(-90), time: "12:00", serviceName: "Давній", status: "done" },
        b5: { date: "2026-13-45", time: "99:99", serviceName: "Битий" },
      } },
    },
  },
});

function call(query, method = "GET") {
  return new Promise((resolve) => {
    const res = { headers: {}, code: 0, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; }, send(b) { resolve({ code: this.code, headers: this.headers, body: b }); return this; } };
    handler({ method, query }, res);
  });
}

test("правильний токен → календар клієнта без імені й телефону", async () => {
  const r = await call({ i: "m1", u: "c1", t: TOKEN });
  assert.equal(r.code, 200);
  assert.match(r.headers["Content-Type"], /^text\/calendar/);
  const ics = r.body.replace(/\r\n /g, ""); // розгорнути перенесені рядки
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /X-WR-CALNAME:Juno — Студія Ліна/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2, "мають бути лише 2 актуальні записи");
  assert.match(ics, /SUMMARY:Стрижка — Студія Ліна/);
  assert.match(ics, /SUMMARY:Фарбування — Олена/); // майстер салону
  assert.match(ics, /LOCATION:Київ\\, вул. Хрещатик\\, 1/);
  assert.match(ics, /STATUS:TENTATIVE/); // pending
  assert.doesNotMatch(ics, /Скасований|Давній|Битий/);
  assert.doesNotMatch(ics, /Ірина|Секретна|671234567/, "ім'я/телефон клієнта потрапили в календар");
});

test("час — за Києвом у UTC, тривалість з durMin", () => {
  const ics = buildCalendar({ bookings: { x: { date: "2026-07-15", time: "10:00", durMin: 90, status: "confirmed" } }, now: Date.parse("2026-07-01T00:00:00Z") });
  assert.match(ics, /DTSTART:20260715T070000Z/); // літо: UTC+3
  assert.match(ics, /DTEND:20260715T083000Z/);
  assert.match(ics, /SUMMARY:Запис/);
  const winter = buildCalendar({ bookings: { y: { date: "2026-12-15", time: "10:00", status: "confirmed" } }, lang: "en", now: Date.parse("2026-12-01T00:00:00Z") });
  assert.match(winter, /DTSTART:20261215T080000Z/); // зима: UTC+2, тривалість за замовчуванням 1 год
  assert.match(winter, /DTEND:20261215T090000Z/);
  assert.match(winter, /SUMMARY:Booking/);
});

test("невірний, відкликаний або чужий токен → 404", async () => {
  assert.equal((await call({ i: "m1", u: "c1", t: "b".repeat(43) })).code, 404);
  assert.equal((await call({ i: "m1", u: "c1" })).code, 404);
  assert.equal((await call({ i: "m1", u: "c2", t: TOKEN })).code, 404); // інший клієнт без токена
  assert.equal((await call({ i: "../m1", u: "c1", t: TOKEN })).code, 404);
  assert.equal((await call({ i: "m1", u: "c1", t: TOKEN }, "POST")).code, 405);
  assert.equal(tokenMatches(TOKEN, TOKEN.slice(1)), false);
});

test("довгі рядки переносяться, не розриваючи UTF-8", () => {
  const line = "SUMMARY:" + "Довга назва послуги ".repeat(10);
  const parts = fold(line).split("\r\n");
  assert.ok(parts.length > 1);
  for (const [k, p] of parts.entries()) assert.ok(Buffer.byteLength(p) <= 75, `рядок ${k}: ${Buffer.byteLength(p)} байт`);
  assert.equal(parts.map((p, k) => (k ? p.slice(1) : p)).join(""), line);
});
