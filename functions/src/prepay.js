// Передоплата 50% за посиланням майстра (Monobank/LiqPay). Ключів еквайрингу не зберігаємо:
// клієнт платить за посиланням, майстер позначає оплату в записі (payStatus 'paid').
// Неоплачений запис знімає cancelUnpaidBookings після строку payDueAt.
const { db, iRef, localToMs, onSchedule, validTz } = require("./base");

const HOUR = 3600000, MIN = 60000;
const LINK_RE = /^https:\/\/\S{4,}$/;

// 50% ціни: від 200 — до десятків, менші суми (євро, злоті) — до одиниць, щоб не вийшло більше за половину
function prepayAmount(price) {
  const p = Number(price) || 0;
  if (p <= 0) return 0;
  return p >= 200 ? Math.round(p * 0.5 / 10) * 10 : Math.max(1, Math.round(p * 0.5));
}

// Строк оплати за часом до візиту:
//  > 24 год — 2 год, але не пізніше ніж за 12 год до візиту;
//  3–24 год — 30 хв, але не пізніше ніж за 2 год до візиту;
//  < 3 год — 10 хв.
function payDueAt(createdAt, visitMs) {
  const lead = visitMs - createdAt;
  if (lead > 24 * HOUR) return Math.min(createdAt + 2 * HOUR, visitMs - 12 * HOUR);
  if (lead >= 3 * HOUR) return Math.min(createdAt + 30 * MIN, visitMs - 2 * HOUR);
  return createdAt + 10 * MIN;
}

const dueKey = (iid, uid, bookingId) => `${iid}~${uid}~${bookingId}`;

// Поля передоплати для нового запису клієнта або null (вимкнено, без ціни, пакет, перенесення оплаченого)
// Сума — від розрахункової ціни сервера (ціні з клієнта не віримо: 0 обійшов би передоплату); послугу не знайдено — від ціни запису
async function prepayFieldsFor(iid, uid, after, now = Date.now()) {
  // packageUseId без packageId — підробка (пакета нема), передоплати не скасовує
  if (!after || after.packageId || after.groupKey) return null;
  const st = (await iRef(iid, "admin_settings").get().catch(() => null))?.val() || {};
  if (!st.prepayEnabled || !LINK_RE.test(st.prepayLink || "")) return null;
  const { expectedBookingPrice } = require("./bookingRules");
  const expected = await expectedBookingPrice(iid, uid, after, { fullTime: true }).catch(() => null);
  let price = expected;
  if (price == null) { // послугу не знайдено (видалена або вигадана) — не менше за найдешевшу послугу майстра
    const list = Object.values((await iRef(iid, "admin_data/services").get().catch(() => null))?.val() || {});
    const prices = list.map((s) => Number(s?.price) || 0).filter((p) => p > 0);
    price = Math.max(Number(after.price) || 0, prices.length ? Math.min(...prices) : 0);
  }
  const amount = prepayAmount(price);
  if (!amount) return null;
  const visit = localToMs(after.date, after.time, validTz(st.timeZone));
  if (!Number.isFinite(visit)) return null;
  return { payStatus: "awaiting", prepayAmount: amount, payDueAt: payDueAt(now, visit) };
}

// Кожні 5 хв знімаємо прострочені неоплачені записи (решту обробляє onBookingChanged: cancelledBy 'unpaid')
const cancelUnpaidBookings = onSchedule({ schedule: "every 5 minutes", region: "europe-west1" }, async () => {
  const now = Date.now();
  const snap = await db.ref("system/payDue").orderByValue().endAt(now).limitToFirst(300).get();
  const due = snap.val() || {};
  for (const key of Object.keys(due)) {
    const [iid, uid, bookingId] = key.split("~");
    const bRef = iid && uid && bookingId ? iRef(iid, `bookings/${uid}/${bookingId}`) : null;
    let b;
    // Збій читання чи запису — строк лишаємо, спробуємо за 5 хв; інакше неоплачений запис тримав би час назавжди
    try { b = bRef ? (await bRef.get()).val() : null; } catch (e) { console.error("cancelUnpaid read", key, e?.message || e); continue; }
    if (b && b.payStatus === "awaiting" && b.status !== "cancelled") {
      try { await bRef.update({ status: "cancelled", cancelledBy: "unpaid", payStatus: "expired", cancelledAt: now }); }
      catch (e) { console.error("cancelUnpaid", key, e?.message || e); continue; }
      console.log(`cancelUnpaidBookings: cancelled iid=${iid} uid=${uid} id=${bookingId}`);
    }
    await db.ref(`system/payDue/${key}`).remove().catch(() => {});
  }
});

// Перенесення оплаченого запису: оплата переходить на новий запис — один раз і лише на ту саму послугу.
// rescheduledFrom — «дата час» старого запису. Старий, якщо ще активний, скасовуємо як перенесений (так і робить клієнт).
async function movePaidPrepay(iid, uid, bookingId, b) {
  if (!b?.rescheduledFrom) return null;
  const [d, tm] = String(b.rescheduledFrom).split(" ");
  if (!d || !tm) return null;
  const all = (await iRef(iid, `bookings/${uid}`).orderByChild("date").equalTo(d).get()).val() || {};
  const hit = Object.entries(all).find(([id, o]) => id !== bookingId && o && o.time === tm && o.payStatus === "paid" && !o.payMovedTo
    && (o.serviceId || null) === (b.serviceId || null) && (o.status !== "cancelled" || o.cancelledBy === "reschedule"));
  if (!hit) return null;
  const [oldId, old] = hit;
  const ref = iRef(iid, `bookings/${uid}/${oldId}`);
  const claim = await ref.child("payMovedTo").transaction((cur) => (cur === null ? bookingId : undefined));
  if (!claim.committed) return null;
  if (old.status !== "cancelled") await ref.update({ status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() });
  return { payStatus: "paid", prepayAmount: old.prepayAmount || null, paidAt: old.paidAt || null };
}

module.exports = { cancelUnpaidBookings, movePaidPrepay, dueKey, payDueAt, prepayAmount, prepayFieldsFor };
