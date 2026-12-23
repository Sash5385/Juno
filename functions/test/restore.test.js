// План відновлення з резервної копії (functions/scripts/restore-backup.js). Запуск: cd functions && node --test test/restore.test.js
const test = require("node:test");
const assert = require("node:assert");
const { planRestore, getAt } = require("../scripts/restore-backup");

const backup = { bookings: { u1: { b1: { date: "2026-12-01" }, b2: { date: "2026-12-02" } }, u2: { b3: { date: "2026-12-03" } } }, users: { u1: { name: "Оля" } } };

test("merge: повертає лише видалене, новіше не чіпає", () => {
  const cur = { bookings: { u1: { b1: { date: "2026-12-10" }, b9: { date: "2026-12-12" } } } };
  const { upd, report } = planRestore(cur, backup, ["bookings"], "merge");
  assert.deepStrictEqual(Object.keys(upd).sort(), ["bookings/u1/b2", "bookings/u2"]);
  assert.strictEqual(report[0].conflicts, 1); // b1 змінено після копії — лишається поточним
});

test("merge: порожній вузол — повертається цілком", () => {
  const { upd } = planRestore({ users: null }, backup, ["users"], "merge");
  assert.deepStrictEqual(upd, { users: backup.users });
});

test("replace: вузол стає як у копії; однаковий — без запису", () => {
  const { upd } = planRestore({ bookings: { x: 1 }, users: backup.users }, backup, ["bookings", "users"], "replace");
  assert.deepStrictEqual(upd, { bookings: backup.bookings });
});

test("підшлях і ключ, якого немає в копії", () => {
  const { upd, report } = planRestore({ "bookings/u2": null, chats: null }, backup, ["bookings/u2", "chats"], "replace");
  assert.deepStrictEqual(upd, { "bookings/u2": backup.bookings.u2 });
  assert.match(report[1].note, /немає в копії/);
});

test("відкат: null у файлі відкату видаляє вузол (replace)", () => {
  const undo = { "bookings/u2": null };
  assert.strictEqual(getAt(undo, "bookings/u2"), null);
  const { upd } = planRestore({ "bookings/u2": { b3: {} } }, undo, ["bookings/u2"], "replace");
  assert.deepStrictEqual(upd, { "bookings/u2": null });
});
