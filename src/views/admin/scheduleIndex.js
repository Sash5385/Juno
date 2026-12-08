// Чисті порахунки по записах розкладу (без React) — тест: tests/addons/schedule-index.test.mjs
const SERVICE_ONLY = (b) => b.type !== "block" && b.type !== "vip-slot" && b.type !== "personal";
const byTime = (a, b) => a.day - b.day || a.startMin - b.startMin;

// Накопичені години клієнта на момент кожного запису: { [bookingId]: годин (округлено) }
export function cumulativeHours(bookings) {
  const byUser = {};
  for (const b of bookings) {
    if (!SERVICE_ONLY(b) || !b.userId) continue;
    (byUser[b.userId] ||= []).push(b);
  }
  const map = {};
  Object.values(byUser).forEach((list) => {
    list.sort(byTime);
    let sum = 0;
    for (const b of list) { sum += (b.durMin || 60) / 60; map[b.id] = Math.round(sum); }
  });
  return map;
}

// Порядковий номер запису клієнта серед УСІХ його нескасованих записів (включно з майбутніми) —
// основа для автоматичних міток (1-й запис / перевірка / іспит): { [bookingId]: N }
export function studentOrder(bookings) {
  const byStudent = {};
  for (const b of bookings) {
    if (!SERVICE_ONLY(b) || b.status === "cancelled") continue;
    const key = b.userId || b.phone;
    if (!key) continue;
    (byStudent[key] ||= []).push(b);
  }
  const map = {};
  Object.values(byStudent).forEach((list) => { list.sort(byTime); list.forEach((b, i) => { map[b.id] = i + 1; }); });
  return map;
}

// Індекси записів за днем (b.day, відсортовано за часом) і датою (b.date) — щоб колонки розкладу
// не проходили весь масив записів на кожен рендер
export function indexBookings(bookings) {
  const byDay = new Map(), byDate = new Map();
  for (const b of bookings) {
    let l = byDay.get(b.day);
    if (!l) byDay.set(b.day, l = []);
    l.push(b);
    if (b.date) {
      let m = byDate.get(b.date);
      if (!m) byDate.set(b.date, m = []);
      m.push(b);
    }
  }
  byDay.forEach((l) => l.sort((a, c) => a.startMin - c.startMin));
  return { bookingsByDay: byDay, bookingsByDate: byDate };
}

// Групові записи (один groupKey) — одна картка: перший за часом створення учасник — { rep, members }, решта — { hidden }
export function groupCards(bookings) {
  const by = {};
  bookings.forEach((b) => { if (b.groupKey && b.status !== "cancelled" && b.type !== "personal") (by[b.groupKey] ||= []).push(b); });
  const map = {};
  Object.values(by).forEach((list) => {
    list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)));
    list.forEach((b, i) => { map[b.id] = i === 0 ? { rep: true, members: list } : { hidden: true }; });
  });
  return map;
}
