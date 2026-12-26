// Ціна запису — одне місце для розкладу, картки запису, статистики, підсумків клієнта і перенесення.
// Чисті функції без React/Firebase — покриті тестом tests/addons/pricing.test.mjs.
import { bookingAddonTotals } from "./addons.js";

// Тариф послуги на дату запису: якщо задано nextPrice/nextPriceFrom і дата вже досягла nextPriceFrom — нова ціна
export function effectivePrice(svc, dateStr) {
  if (!svc) return 0;
  if (svc.nextPrice != null && svc.nextPriceFrom && dateStr && dateStr >= svc.nextPriceFrom) return svc.nextPrice;
  return svc.price;
}

// Тривалість запису у хвилинах (у старих записах — лише durationHours)
export const bookingDurMin = (b) => Number(b?.durMin) || (b?.durationHours ? Math.round(b.durationHours * 60) : 60);

// Послуга запису: за id, інакше активна того ж типу й тривалості (старі записи без serviceId)
export function findBookingService(b, services, durMin = bookingDurMin(b)) {
  const list = services || [];
  return list.find((s) => s.id === b.serviceId)
    || list.find((s) => s.active && s.type === (b.serviceType || b.type) && Number(s.duration) === durMin)
    || null;
}

const localDate = (dayOffset) => {
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + (dayOffset || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Ціна за тарифом (без збереженої b.price) на дату dateStr з надбавкою surcharge:
// індивідуальна ціна клієнта (₴/год, замінює тариф і знижку) або тариф послуги; допуслуги — окремо
// (їхні хвилини не множаться на тариф); знижка клієнта — ₴/год, масштабується на тривалість.
export function tariffPrice(b, services, dateStr, surcharge = 0) {
  const durMin = bookingDurMin(b);
  const ax = bookingAddonTotals(b);
  const baseMin = Math.max(0, durMin - ax.minutes);
  if (b.customPrice > 0) return Math.max(0, Math.round((b.customPrice / 60) * baseMin + ax.price + surcharge));
  const svc = findBookingService(b, services, durMin);
  const base = svc && Number(svc.duration) > 0
    ? Math.round((effectivePrice(svc, dateStr) / svc.duration) * baseMin) + ax.price
    : b.price && b.durationHours
      ? Math.round((b.price / (b.durationHours * 60)) * durMin)
      : (Number(b.price) || 0);
  // Послугу видалено — рахуємо від збереженої ціни: знижка й надбавка в ній уже є
  if (!(svc && Number(svc.duration) > 0) && Number(b.price) > 0) return Math.max(0, Math.round(base + surcharge - (Number(b.surcharge) || 0)));
  const discount = (b.discount || 0) * (baseMin / 60);
  return Math.max(0, Math.round(base + surcharge - discount));
}

// Підсумкова ціна запису: ручна ціна адміна → пакет (лише допуслуги) → ціна, записана при бронюванні
// (поки тривалість не змінилась) → тариф на дату запису з його надбавкою
export function computeBookingPrice(b, services) {
  if (b.manualPrice != null) return Number(b.manualPrice) || 0;
  if (b.packageId && !b.packageError) return bookingAddonTotals(b).price;
  const durMin = bookingDurMin(b);
  const hrs = b.durationHours != null ? b.durationHours : durMin / 60;
  // Пакет не списано: у price — лише допослуги, тож рахуємо повний тариф
  if (!(b.packageId && b.packageError) && typeof b.price === "number" && b.price > 0 && Math.round(hrs * 60) === durMin) return b.price;
  return tariffPrice(b, services, b.date || localDate(b.day), b.surcharge || 0);
}
