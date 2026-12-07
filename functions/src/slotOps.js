// Слоти запису: діапазон, блокування/звільнення, групові місця.
// Частина Cloud Functions (точка входу — functions/index.js).
const { blockRangeUpdates, bookingRange, fmtDateLong, iRef, restoreRangeUpdates, t } = require("./base");
const { pushAdmin, pushStudent } = require("./notify");

// Корінь слотів: власник/«Один майстер» — timeslots, інший майстер салону — timeslots_m/{masterId}
const slotsRootOf = (iid, master) => (master && master !== iid ? `timeslots_m/${master}` : "timeslots");

async function readSlotDay(iid, date, master = null) {
  const snap = await iRef(iid, `${slotsRootOf(iid, master)}/${date}`).get().catch(() => null);
  return snap?.val() || {};
}

// Хелпер: заблокувати / звільнити timeslots для запису за єдиними правилами
// (див. slotRules.js): блокування ставить phantom на позиції без власного
// документа; звільнення видаляє phantom, справжні повертає вільними, а
// відсутні НЕ створює — тому повторне/паралельне звільнення безпечне і день
// повертається рівно до стану ДО запису.
async function buildSlotUpdates(iid, bookingData, available, uid = null) {
  const r = bookingRange(bookingData);
  if (!r) return {};
  const day = await readSlotDay(iid, r.date, r.master);
  const prefix = `${slotsRootOf(iid, r.master)}/${r.date}/`;
  if (!available) return blockRangeUpdates(day, prefix, r.start, r.dur, { bufferMin: r.buffer });
  // Слот, який зайняв (bookedBy) інший клієнт, не звільняємо: запис-«накладка» на чужий час
  // не повинен відкривати чужий слот при скасуванні. bookedBy знімаємо зі звільнених.
  const mine = uid ? Object.fromEntries(Object.entries(day).filter(([, n]) => !n?.bookedBy || n.bookedBy === uid)) : day;
  return restoreRangeUpdates(mine, prefix, r.start, r.dur + r.buffer, { extra: { bookedBy: null } });
}

// Перенесення запису: заблокувати нове місце і звільнити старе (крім позицій,
// що одразу знову блокуються новим місцем).
async function buildRescheduleSlotUpdates(iid, before, after) {
  const oldR = bookingRange(before);
  const newR = bookingRange(after);
  const updates = {};
  let newDay = null;
  if (newR) {
    newDay = await readSlotDay(iid, newR.date, newR.master);
    Object.assign(updates, blockRangeUpdates(newDay, `${slotsRootOf(iid, newR.master)}/${newR.date}/`, newR.start, newR.dur, { bufferMin: newR.buffer }));
  }
  if (oldR) {
    const sameDay = newR && newR.date === oldR.date && newR.master === oldR.master;
    const oldDay = sameDay ? newDay : await readSlotDay(iid, oldR.date, oldR.master);
    Object.assign(updates, restoreRangeUpdates(oldDay, `${slotsRootOf(iid, oldR.master)}/${oldR.date}/`, oldR.start, oldR.dur + oldR.buffer, {
      skipRange: sameDay ? { start: newR.start, end: newR.start + newR.dur + newR.buffer } : null,
      extra: { bookedBy: null },
    }));
  }
  return updates;
}

// ── Групові записи: місця в groupSeats/{date}/{HHMM} = { serviceId, capacity, count, seats: { bookingId: uid } }.
// Клієнт сам займає місце транзакцією (db.js) — тут сервер лишається остаточним арбітром: підтверджує місце запису,
// відсікає перебір понад РЕАЛЬНУ місткість послуги (клієнт міг підробити capacity у вузлі) і звільняє слоти лише тоді,
// коли в групі не лишилось жодного учасника.
const seatNodeRef = (iid, b) => iRef(iid, `groupSeats/${b.date}/${String(b.time || "").replace(":", "")}`);

async function serviceCapacity(iid, serviceId) {
  const snap = await iRef(iid, "admin_data/services").get().catch(() => null);
  const val = snap?.val();
  const arr = Array.isArray(val) ? val : (val && typeof val === "object" ? Object.values(val) : []);
  const svc = arr.find((x) => x && x.id === serviceId);
  return Math.max(1, Math.min(30, Math.round(Number(svc?.capacity)) || 1));
}

// Гарантує місце в групі для запису (клієнт уже зайняв його сам, а записи майстра — тут). false → запис скасовано.
async function ensureGroupSeat(iid, uid, bookingId, b) {
  const realCap = await serviceCapacity(iid, b.serviceId);
  let reason = null;
  const nodeRef = seatNodeRef(iid, b);
  await nodeRef.transaction((cur) => {
    reason = null;
    if (!cur) {
      if (realCap < 2) { reason = "послуга не групова"; return undefined; }
      return { serviceId: b.serviceId, capacity: realCap, count: 1, seats: { [bookingId]: uid } };
    }
    if (cur.serviceId !== b.serviceId) { reason = "у цей час уже інша група"; return undefined; }
    const cap = Math.min(Number(cur.capacity) || realCap, realCap);
    const seats = cur.seats || {};
    if (seats[bookingId]) {
      if (Object.keys(seats).length > cap) { // перебір понад реальну місткість — прибираємо цей запис
        reason = "група заповнена";
        const rest = { ...seats }; delete rest[bookingId];
        return { ...cur, capacity: cap, count: Object.keys(rest).length, seats: rest };
      }
      return { ...cur, capacity: cap, count: Object.keys(seats).length };
    }
    if (Object.keys(seats).length >= cap) { reason = "група заповнена"; return undefined; }
    return { ...cur, capacity: cap, count: Object.keys(seats).length + 1, seats: { ...seats, [bookingId]: uid } };
  });
  if (!reason) return true;
  console.warn(`ensureGroupSeat: ${reason} iid=${iid} uid=${uid} booking=${bookingId}`);
  await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "group", groupError: reason }).catch(() => {});
  // Групи в цей час немає (відхилили єдиний запис) — слоти, які зайняв САМЕ він, повертаємо (чужі не чіпаємо)
  if (!(await nodeRef.get().catch(() => null))?.exists()) {
    const upd = await buildSlotUpdates(iid, b, true, uid);
    if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
  }
  await pushStudent(iid, uid, (L) => t(L, "⚠️ Запис недоступний"), (L) => t(L, "Не вдалося записати в групу: {reason}.", { reason: t(L, reason) }), { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
  await pushAdmin(iid, (L) => t(L, "⚠️ Запис у групу відхилено"), (L) => t(L, "{name} · {date} о {time}: {reason}", { name: b.studentName || t(L, "Клієнт"), date: fmtDateLong(L, b.date), time: b.time, reason: t(L, reason) })).catch(() => {});
  return false;
}

// Прибирає місце запису; повертає, скільки учасників лишилось (0 — вузол видалено)
async function removeGroupSeat(iid, bookingId, b) {
  let left = 0, had = false;
  await seatNodeRef(iid, b).transaction((cur) => {
    had = false;
    if (!cur) { left = 0; return cur; }
    const seats = { ...(cur.seats || {}) };
    had = !!seats[bookingId];
    delete seats[bookingId];
    left = Object.keys(seats).length;
    return left ? { ...cur, count: left, seats } : null;
  }).catch(() => {});
  return { left, had };
}

// Звільняє слоти запису. Для групового — лише коли він був останнім учасником. Повертає, чи слоти звільнено.
async function freeBookingSlots(iid, uid, bookingId, before) {
  if (before?.groupKey) {
    const { left, had } = await removeGroupSeat(iid, bookingId, before);
    if (left > 0) return false;
    // Слоти групи тримав перший учасник/сервер — звільняємо всі, але лише якщо запис справді мав місце в групі.
    // Інакше (підроблений groupKey) — як звичайний запис: тільки свої слоти, щоб не відкрити чужий час.
    const upd = await buildSlotUpdates(iid, before, true, had ? null : uid);
    if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
    return true;
  }
  const upd = await buildSlotUpdates(iid, before, true, uid);
  if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
  return true;
}

// Для інших модулів functions/src
Object.assign(exports, { buildRescheduleSlotUpdates, buildSlotUpdates, ensureGroupSeat, freeBookingSlots, readSlotDay, slotsRootOf });
