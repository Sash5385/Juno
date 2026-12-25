// Статистика: скасування проти перенесень, години «Дня»
import assert from "node:assert/strict";
import { cancelStats, dayHourRange } from "../../src/views/stats-extra.js";
const b = (status, cancelledBy) => ({ status, cancelledBy, price: 100 });
const r = cancelStats([b("confirmed"), b("cancelled", "student"), b("cancelled", "admin"), b("cancelled", "unpaid"), b("cancelled", "reschedule"), b("noshow")], (x) => x.price);
assert.deepEqual([r.total, r.active, r.client, r.salon, r.system, r.noshow, r.lost], [5, 1, 1, 1, 1, 1, 400], "перенесення не є скасуванням");
const D = "2026-12-25", at = (time, date = D) => ({ date, time });
assert.deepEqual(dayHourRange([], D), { from: 8, to: 17 });
assert.deepEqual(dayHourRange([at("07:30"), at("19:30"), at("22:00", "2026-12-26")], D), { from: 7, to: 19 }, "ранкові й вечірні записи");
console.log("stats-extra ok");
