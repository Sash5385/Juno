// Перевірка нового запису клієнта: ціна, підробки, ліміти.
// Частина Cloud Functions (точка входу — functions/index.js).
const { BOOKINGS_PER_DAY, admin, bookingRange, db, hitRate, iRef, localDateKey, localToMs, slotIdAt, tzOf } = require("./base");

// Антиспам гостьових записів (без реєстрації): на номер — 3 на добу, анонімний гість — 2 на добу,
// усіх гостьових записів у майстра — не більше 20 за годину (захист від масового флуду ботами)
const GUEST_PER_PHONE_DAY = 3, ANON_PER_DAY = 2, GUESTS_PER_HOUR = 20;
// "tg" — вхід через Telegram (номер з контакту), "anon" — лише введений номер, null — звичайний клієнт
async function guestKindOf(uid) {
  if (uid.startsWith("tg_")) return "tg";
  if (uid.startsWith("guest_")) return null;
  const u = await admin.auth().getUser(uid).catch(() => null);
  return u && !u.providerData?.length && !u.email && !u.phoneNumber ? "anon" : null;
}

const digitsOf = (p) => String(p || "").replace(/\D/g, "").replace(/^0(?=\d{9}$)/, "380");
// Чи не підтверджений номер у записі: анонімний гість — завжди; гість із Telegram — якщо номер не той, яким він поділився в боті.
// Немає запису в system/tgPhone — звичайний вхід через Telegram без номера: як і інші зареєстровані клієнти, без позначки.
async function unverifiedPhone(uid, b) {
  const kind = await guestKindOf(uid);
  if (kind !== "tg") return kind === "anon";
  const own = (await db.ref(`system/tgPhone/${uid}`).get()).val();
  return own != null && (!own || digitsOf(own) !== digitsOf(b.phone));
}

const { readSlotDay } = require("./slotOps");

// Звірка ціни запису клієнта з цінами послуги (та сама формула, що в клієнті BookTab.jsx).
// ТИХИЙ РЕЖИМ: лише лог + system/priceAudit, запис не змінюється. Повертає { expected, got } або null.
const PRICE_AUDIT_ONLY = true;
// Розрахункова ціна запису за даними майстра (послуга, знижка, надбавки слота, допуслуги); null — послугу не знайдено
// fullTime: true — тривалість не менша за послугу (для передоплати: 0,01 год з клієнта не здешевить суму)
async function expectedBookingPrice(iid, uid, b, { fullTime = false } = {}) {
  if (b.groupKey) return null;
  const list = (await iRef(iid, "admin_data/services").get()).val();
  const arr = Array.isArray(list) ? list : Object.values(list || {});
  let svc = arr.find((x) => x && x.id === b.serviceId);
  if (!svc) return null; // запасні послуги без ціни / видалена послуга — не звіряємо
  if (typeof b.masterId === "string" && b.masterId) {
    const o = (await iRef(iid, `master_settings/${b.masterId}/svc/${svc.id}`).get()).val();
    if (o && Number.isFinite(Number(o.price)) && Number(o.price) >= 0) svc = { ...svc, price: Number(o.price), nextPrice: null, nextPriceFrom: null }; // своя ціна майстра не змінюється разом із салоном
    if (o && Number.isFinite(Number(o.duration)) && Number(o.duration) > 0) svc = { ...svc, duration: Number(o.duration) };
  }
  const user = (await iRef(iid, `users/${uid}`).get()).val() || {};
  const discount = Number(user.discount) || 0;
  const custom = Number(user.customPrice) > 0 ? Number(user.customPrice) : null;
  // Допуслуги: ціни беремо з послуги за id зі знімка запису
  const svcAddons = Array.isArray(svc.addons) ? svc.addons : Object.values(svc.addons || {});
  const ids = (Array.isArray(b.addons) ? b.addons : Object.values(b.addons || {})).map((a) => a && a.id).filter(Boolean);
  const chosen = svcAddons.filter((a, i) => a && ids.includes(String(a.id || `ad${i}`)));
  const addonPrice = chosen.reduce((t, a) => t + Math.round(Math.max(0, Number(a.price) || 0)), 0);
  const addonMin = chosen.reduce((t, a) => t + Math.min(240, Math.round(Math.max(0, Number(a.minutes) || 0))), 0);
  const dur = Number(b.durationHours) || 1;
  let baseHours = Math.max(0, Math.round(dur * 60 - addonMin)) / 60;
  const baseDur = (Number(svc.duration) || 60) / 60;
  const svcPrice = svc.nextPrice != null && svc.nextPriceFrom && b.date >= svc.nextPriceFrom ? Number(svc.nextPrice) : Number(svc.price) || 0;
  const r = bookingRange(b);
  const day = r ? await readSlotDay(iid, r.date, r.master) : {};
  if (fullTime) baseHours = Math.max(baseHours, (Number(r && day[slotIdAt(r.start)]?.durMin) || baseDur * 60) / 60);
  let sur = 0;
  for (let i = 0; r && i < Math.ceil(baseHours + addonMin / 60); i++) sur += Number(day[slotIdAt(r.start + i * 60)]?.surcharge) || 0;
  const fixed = r ? day[slotIdAt(r.start)]?.fixedPrice : null;
  let lesson;
  if (b.packageId) lesson = 0;
  else if (fixed != null) lesson = Number(fixed);
  else if (custom != null) lesson = Math.round(custom * baseHours) + sur;
  else {
    const base = Math.round(svcPrice * (baseHours / baseDur)) + sur;
    lesson = discount > 0 ? Math.max(0, Math.round(base - discount * baseHours)) : base;
  }
  return lesson + addonPrice;
}

async function auditBookingPrice(iid, uid, b) {
  const expected = await expectedBookingPrice(iid, uid, b);
  if (expected == null) return null;
  const got = Number(b.price) || 0;
  return Math.abs(expected - got) > 1 ? { expected, got } : null;
}

// Перенесення справжнє, лише якщо в клієнта є інший запис на дату/час із rescheduledFrom (інакше поле — підробка,
// напр. щоб обійти режим «лише читання»)
async function isRealReschedule(iid, uid, bookingId, b) {
  const [d, tm] = String(b.rescheduledFrom || "").split(" ");
  if (!d || !tm) return false;
  const snap = await iRef(iid, `bookings/${uid}`).orderByChild("date").equalTo(d).get().catch(() => null);
  // Старий запис має бути чинним або щойно знятим саме через перенесення, і кожен дає лише одне перенесення
  const olds = Object.entries(snap?.val() || {}).filter(([id, o]) => id !== bookingId && o && o.time === tm && (o.status !== "cancelled" || o.cancelledBy === "reschedule"));
  if (!olds.length) return false;
  const used = (await iRef(iid, `bookings/${uid}`).get().catch(() => null))?.val() || {};
  return Object.entries(used).filter(([id, o]) => id !== bookingId && o && o.rescheduledFrom === b.rescheduledFrom && o.cancelledBy !== "system").length < olds.length;
}

// «Не пізніше ніж за N годин» (admin_settings/bookCutoffHours); не збережено — 2 год, як показує адмінка
const bookCutoffH = async (iid) => Number((await iRef(iid, "admin_settings/bookCutoffHours").get().catch(() => null))?.val() ?? 2) || 0;

// Перевірка нового запису клієнта на сервері; повертає причину відмови або null
// reschedule — справжнє перенесення: не новий запис, тож ліміти кількості не діють (інакше клієнт лишився б без обох записів)
async function rejectStudentBookingReason(iid, uid, b, { group = false, reschedule = false } = {}) {
  if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return "bad-date";
  if (typeof b.time !== "string" || !/^\d{1,2}:\d{2}$/.test(b.time)) return "bad-time";
  const [h, m] = b.time.split(":").map(Number);
  if (h > 23 || m > 59) return "bad-time";
  const dur = Number(b.durationHours ?? 1);
  if (!Number.isFinite(dur) || dur <= 0 || dur > 12) return "bad-duration";
  // Клієнт у чорному списку майстра (users/{uid}/blocked) — застосунок не пускає, а прямий запит відсікаємо тут
  const blocked = (await iRef(iid, `users/${uid}/blocked`).get().catch(() => null))?.val();
  if (blocked === true) return "blocked";
  if (!reschedule && (await hitRate(iid, uid, "bk", 24 * 3600000)) > BOOKINGS_PER_DAY) return "rate-limit";
  const guest = await guestKindOf(uid);
  if (guest) {
    const digits = String(b.phone || "").replace(/\D/g, "");
    if (digits.length < 9) return "no-phone"; // номер обов'язковий
    if (reschedule) { /* ліміти — лише для нових записів */ }
    else if ((await hitRate(iid, `ph_${digits.slice(-12)}`, "bk", 24 * 3600000)) > GUEST_PER_PHONE_DAY) return "rate-limit";
    else if (guest === "anon" && (await hitRate(iid, uid, "anon", 24 * 3600000)) > ANON_PER_DAY) return "rate-limit";
    else if ((await hitRate(iid, "_guests", "bk", 3600000)) > GUESTS_PER_HOUR) return "rate-limit";
  }
  const tz = await tzOf(iid);
  const today = localDateKey(Date.now(), tz);
  if (b.date < today) return "past-date";
  // Час початку: не в минулому і не ближче за «не пізніше ніж за N годин» майстра (типово 2, як в адмінці).
  // Запас 35 хв: запрошення з черги діє 30 хв і могло бути надіслане ще до межі; 10 хв — на розбіжність годинника
  const startMs = localToMs(b.date, b.time, tz);
  if (startMs < Date.now() - 10 * 60000) return "past-date";
  // Перенесення не відхиляємо (старий запис уже знято — клієнт лишився б без обох), а запрошеного з черги кличемо
  // аж до початку: статус offered ставить лише сервер або майстер (booked — після нього)
  const cutH = await bookCutoffH(iid);
  if (!reschedule && cutH > 0 && startMs < Date.now() + cutH * 3600000 - 35 * 60000) {
    const master = b.masterId && b.masterId !== iid ? `${b.masterId}~` : "";
    const st = (await iRef(iid, `queue/${master}${b.date}_${b.time}/entries/${uid}/status`).get().catch(() => null))?.val();
    if (st !== "offered" && st !== "booked") return "cutoff";
  }
  const r = bookingRange(b);
  if (!r) return "bad-range";
  const day = await readSlotDay(iid, r.date, r.master);
  const node = day[slotIdAt(r.start)];
  if (!group && node && node.bookedBy && node.bookedBy !== uid) return "slot-taken";
  if (node && node.adminBlocked) return "slot-blocked";
  return null;
}

// Для інших модулів functions/src
Object.assign(exports, { PRICE_AUDIT_ONLY, auditBookingPrice, bookCutoffH, expectedBookingPrice, guestKindOf, isRealReschedule, rejectStudentBookingReason, unverifiedPhone });
