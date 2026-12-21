// Передоплата 50% за посиланням майстра (Monobank/LiqPay). Ключів еквайрингу не зберігаємо:
// клієнт платить за посиланням, майстер позначає оплату в записі (payStatus 'paid').
// Неоплачений запис знімає cancelUnpaidBookings після строку payDueAt.
const { db, iRef, kyivLocalToMs, onSchedule } = require("./base");

const HOUR = 3600000, MIN = 60000;
const LINK_RE = /^https:\/\/\S{4,}$/;

// 50% ціни, округлено до десятків (мінімум 10)
function prepayAmount(price) {
  const p = Number(price) || 0;
  if (p <= 0) return 0;
  return Math.max(10, Math.round(p * 0.5 / 10) * 10);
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
  if (!after || after.packageId || after.packageUseId || after.groupKey) return null;
  const st = (await iRef(iid, "admin_settings").get().catch(() => null))?.val() || {};
  if (!st.prepayEnabled || !LINK_RE.test(st.prepayLink || "")) return null;
  const { expectedBookingPrice } = require("./bookingRules");
  const expected = await expectedBookingPrice(iid, uid, after).catch(() => null);
  const amount = prepayAmount(expected != null ? expected : after.price);
  if (!amount) return null;
  const visit = kyivLocalToMs(after.date, after.time);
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
    const b = bRef ? (await bRef.get().catch(() => null))?.val() : null;
    if (b && b.payStatus === "awaiting" && b.status !== "cancelled") {
      await bRef.update({ status: "cancelled", cancelledBy: "unpaid", payStatus: "expired", cancelledAt: now }).catch((e) => console.error("cancelUnpaid", key, e?.message || e));
      console.log(`cancelUnpaidBookings: cancelled iid=${iid} uid=${uid} id=${bookingId}`);
    }
    await db.ref(`system/payDue/${key}`).remove().catch(() => {});
  }
});

module.exports = { cancelUnpaidBookings, dueKey, payDueAt, prepayAmount, prepayFieldsFor };
