// Слоти запису: діапазон, блокування/звільнення, групові місця.
// Частина Cloud Functions (точка входу — functions/index.js).
const { blockRangeUpdates, bookingRange, fmtDateLong, iRef, loadFutureBookings, restoreRangeUpdates, t } = require("./base");
const { pushAdmin, pushStudent } = require("./notify");

// Корінь слотів: власник/«Один майстер» — timeslots, інший майстер салону — timeslots_m/{masterId}
const slotsRootOf = (iid, master) => (master && master !== iid ? `timeslots_m/${master}` : "timeslots");

async function readSlotDay(iid, date, master = null) {
  const snap = await iRef(iid, `${slotsRootOf(iid, master)}/${date}`).get().catch(() => null);
  return snap?.val() || {};
}

// Час, зайнятий ІНШИМИ активними записами цього дня й календаря (разом із перервою): [[start, end], …].
// Записи майстра не мають bookedBy на слотах, тож звільняти слоти лише за bookedBy не можна — відкрився б чужий час.
// except(uid, id) — записи, які не рахуємо (той, що звільняють).
async function busyRanges(iid, date, master, except) {
  const list = [];
  const own = (m) => (m && m !== iid ? m : null);
  const add = (uid, id, b) => {
    if (!b || b.date !== date || b.status === "cancelled" || b.cancelledBy || except(uid, id)) return;
    const r = bookingRange(b);
    if (r && own(r.master) === own(master)) list.push([r.start, r.start + r.dur + r.buffer]);
  };
  const byDate = async (uid) => { for (const [id, b] of Object.entries((await iRef(iid, `bookings/${uid}`).orderByChild("date").equalTo(date).get()).val() || {})) add(uid, id, b); };
  if ((await iRef(iid, "remindIdxReady").get()).val() === true) {
    const idx = (await iRef(iid, `remind_idx/${date}`).get()).val() || {};
    await Promise.all([byDate("personal"), byDate("admin"), ...Object.entries(idx).flatMap(([uid, ids]) => Object.entries(ids || {}).filter(([, v]) => v === true).map(async ([id]) => add(uid, id, (await iRef(iid, `bookings/${uid}/${id}`).get()).val())))]);
  } else {
    for (const [uid, bks] of Object.entries((await loadFutureBookings(iid, date)) || {})) for (const [id, b] of Object.entries(bks || {})) add(uid, id, b);
  }
  return list;
}
const slotIdMin = (id) => { const m = /^slot(\d{2})(\d{2})$/.exec(id); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
const withoutBusy = (day, busy) => (busy.length ? Object.fromEntries(Object.entries(day).filter(([id]) => { const m = slotIdMin(id); return !busy.some(([a, z]) => m >= a && m < z); })) : day);

// Хелпер: заблокувати / звільнити timeslots для запису за єдиними правилами
// (див. slotRules.js): блокування ставить phantom на позиції без власного
// документа; звільнення видаляє phantom, справжні повертає вільними, а
// відсутні НЕ створює — тому повторне/паралельне звільнення безпечне і день
// повертається рівно до стану ДО запису.
async function buildSlotUpdates(iid, bookingData, available, uid = null, except = () => false) {
  const r = bookingRange(bookingData);
  if (!r) return {};
  const day = await readSlotDay(iid, r.date, r.master);
  const prefix = `${slotsRootOf(iid, r.master)}/${r.date}/`;
  if (!available) return blockRangeUpdates(day, prefix, r.start, r.dur, { bufferMin: r.buffer });
  // Слот, який зайняв (bookedBy) інший клієнт, не звільняємо: запис-«накладка» на чужий час
  // не повинен відкривати чужий слот при скасуванні. bookedBy знімаємо зі звільнених.
  const mine = uid ? Object.fromEntries(Object.entries(day).filter(([, n]) => !n?.bookedBy || n.bookedBy === uid)) : day;
  return restoreRangeUpdates(withoutBusy(mine, await busyRanges(iid, r.date, r.master, except)), prefix, r.start, r.dur + r.buffer, { extra: { bookedBy: null } });
}

// Перенесення запису: заблокувати нове місце і звільнити старе (крім позицій,
// що одразу знову блокуються новим місцем).
async function buildRescheduleSlotUpdates(iid, before, after, uid = null, bookingId = null) {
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
    const allOld = sameDay ? newDay : await readSlotDay(iid, oldR.date, oldR.master);
    // Час, який уже зайняв інший запис або клієнт, перенесення не відкриває
    const oldDay = withoutBusy(uid ? Object.fromEntries(Object.entries(allOld).filter(([, n]) => !n?.bookedBy || n.bookedBy === uid)) : allOld,
      await busyRanges(iid, oldR.date, oldR.master, (u, id) => u === uid && id === bookingId));
    Object.assign(updates, restoreRangeUpdates(oldDay, `${slotsRootOf(iid, oldR.master)}/${oldR.date}/`, oldR.start, oldR.dur + oldR.buffer, {
      skipRange: sameDay ? { start: newR.start, end: newR.start + newR.dur + newR.buffer } : null,
      extra: { bookedBy: null },
    }));
  }
  return updates;
}

// ── Групові записи: місця в groupSeats/{date}/{HHMM} (майстер салону — {HHMM}~{masterId}) = { serviceId, capacity, count, seats: { bookingId: uid } }.
// Клієнт сам займає місце транзакцією (db.js) — тут сервер лишається остаточним арбітром: підтверджує місце запису,
// відсікає перебір понад РЕАЛЬНУ місткість послуги (клієнт міг підробити capacity у вузлі) і звільняє слоти лише тоді,
// коли в групі не лишилось жодного учасника.
const seatKeyOf = (iid, b) => `${String(b.time || "").replace(":", "")}${b.masterId && b.masterId !== iid ? `~${b.masterId}` : ""}`;
const seatNodeRef = (iid, b) => iRef(iid, `groupSeats/${b.date}/${seatKeyOf(iid, b)}`);
// Групи майстрів, створені до поділу за майстрами, лишились під ключем без майстра — місце шукаємо й там
async function seatRefOf(iid, bookingId, b) {
  const ref = seatNodeRef(iid, b);
  if (seatKeyOf(iid, b).includes("~")) {
    const old = iRef(iid, `groupSeats/${b.date}/${String(b.time || "").replace(":", "")}`);
    if ((await old.child(`seats/${bookingId}`).get().catch(() => null))?.exists()) return old;
  }
  return ref;
}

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
      // null лише підтверджуємо (не перериваємо): перший виклик транзакції приходить без справжнього значення
      if (realCap < 2) { reason = "послуга не групова"; return null; }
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
  await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "group", cancelledAt: Date.now(), groupError: reason }).catch(() => {});
  // Місце, якщо було, прибираємо; групи не лишилось — слоти, які зайняв САМЕ цей запис, повертаємо (чужі не чіпаємо).
  // Інша група на цей час є — її слоти лишаються закритими (час групи серед зайнятих записів).
  await freeBookingSlots(iid, uid, bookingId, b).catch(() => {});
  await pushStudent(iid, uid, (L) => t(L, "⚠️ Запис недоступний"), (L) => t(L, "Не вдалося записати в групу: {reason}.", { reason: t(L, reason) }), { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
  await pushAdmin(iid, (L) => t(L, "⚠️ Запис у групу відхилено"), (L) => t(L, "{name} · {date} о {time}: {reason}", { name: b.studentName || t(L, "Клієнт"), date: fmtDateLong(L, b.date), time: b.time, reason: t(L, reason) })).catch(() => {});
  return false;
}

// Прибирає місце запису; повертає, скільки учасників лишилось (0 — вузол видалено)
async function removeGroupSeat(iid, bookingId, b) {
  let left = 0, had = false;
  await (await seatRefOf(iid, bookingId, b)).transaction((cur) => {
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
// except(uid, id) — чиї записи не вважати зайнятим часом (типово — лише цей; при видаленні клієнта — усі його)
async function freeBookingSlots(iid, uid, bookingId, before, except = (u, id) => u === uid && id === bookingId) {
  if (before?.groupKey) {
    const { left, had } = await removeGroupSeat(iid, bookingId, before);
    if (left > 0) return false;
    // Слоти групи тримав перший учасник/сервер — звільняємо всі, але лише якщо запис справді мав місце в групі.
    // Інакше (підроблений groupKey) — як звичайний запис: тільки свої слоти, щоб не відкрити чужий час.
    const upd = await buildSlotUpdates(iid, before, true, had ? null : uid, except);
    if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
    return true;
  }
  const upd = await buildSlotUpdates(iid, before, true, uid, except);
  if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
  return true;
}

// Для інших модулів functions/src
Object.assign(exports, { seatKeyOf, buildRescheduleSlotUpdates, buildSlotUpdates, ensureGroupSeat, freeBookingSlots, readSlotDay, slotsRootOf });
