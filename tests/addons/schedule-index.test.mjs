// Юніт-тест порахунків розкладу (src/views/admin/scheduleIndex.js): node tests/addons/schedule-index.test.mjs
import assert from "node:assert/strict";
import { cumulativeHours, studentOrder, indexBookings, groupCards } from "../../src/views/admin/scheduleIndex.js";

const B = [
  { id: "a3", userId: "u1", day: 2, startMin: 600, durMin: 90 },
  { id: "a1", userId: "u1", day: 0, startMin: 600, durMin: 60 },
  { id: "a2", userId: "u1", day: 0, startMin: 720, durMin: 60, status: "cancelled" },
  { id: "p1", phone: "+380", day: 1, startMin: 540, durMin: 60 },
  { id: "x1", userId: "u1", day: 1, startMin: 500, type: "block" },
  { id: "x2", day: 1, startMin: 480, type: "personal", date: "2026-12-09" },
  { id: "g2", userId: "u2", day: 3, startMin: 600, groupKey: "G", createdAt: 20, date: "2026-12-11" },
  { id: "g1", userId: "u3", day: 3, startMin: 600, groupKey: "G", createdAt: 10, date: "2026-12-11" },
  { id: "g0", userId: "u4", day: 3, startMin: 600, groupKey: "G", createdAt: 5, status: "cancelled" },
];

// Години накопичуються за часом (скасовані теж — як було), службові записи не рахуються
assert.deepEqual(cumulativeHours(B), { a1: 1, a2: 2, a3: 4, g2: 1, g1: 1, g0: 1 });
// Номер запису: без скасованих і службових; клієнт без uid — за телефоном
assert.deepEqual(studentOrder(B), { a1: 1, a3: 2, p1: 1, g2: 1, g1: 1 });
// Індекси: день відсортовано за часом, дата — лише для записів із датою
const { bookingsByDay, bookingsByDate } = indexBookings(B);
assert.deepEqual(bookingsByDay.get(1).map((b) => b.id), ["x2", "x1", "p1"]);
assert.deepEqual(bookingsByDate.get("2026-12-11").map((b) => b.id), ["g2", "g1"]);
assert.equal(bookingsByDate.has(undefined), false);
// Група: представник — найраніше створений нескасований, решта приховані
const g = groupCards(B);
assert.equal(g.g1.rep, true);
assert.deepEqual(g.g1.members.map((b) => b.id), ["g1", "g2"]);
assert.deepEqual(g.g2, { hidden: true });
assert.equal(g.g0, undefined);

console.log("schedule-index: ok");
