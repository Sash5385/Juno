// Юніт-тест ціни запису (src/pricing.js): node tests/addons/pricing.test.mjs
import assert from "node:assert/strict";
import { rangeSurcharge } from "../../src/addons.js";
import { effectivePrice, bookingDurMin, findBookingService, tariffPrice, computeBookingPrice } from "../../src/pricing.js";

const svc = { id: "s1", type: "private", active: true, price: 600, duration: 60, nextPrice: 800, nextPriceFrom: "2026-12-20" };
const svcs = [svc, { id: "s2", type: "group", active: true, price: 300, duration: 90 }];
const base = { serviceId: "s1", durMin: 60, date: "2026-12-10" };

// Тариф на дату: нова ціна діє з nextPriceFrom
assert.equal(effectivePrice(svc, "2026-12-19"), 600);
assert.equal(effectivePrice(svc, "2026-12-20"), 800);
assert.equal(effectivePrice(null, "2026-12-20"), 0);

// Тривалість зі старих записів (лише durationHours)
assert.equal(bookingDurMin({ durMin: 90 }), 90);
assert.equal(bookingDurMin({ durationHours: 1.5 }), 90);
assert.equal(bookingDurMin({}), 60);

// Послуга: за id, інакше активна того ж типу й тривалості
assert.equal(findBookingService({ serviceId: "s2" }, svcs).id, "s2");
assert.equal(findBookingService({ type: "group", durMin: 90 }, svcs).id, "s2");
assert.equal(findBookingService({ type: "group", durMin: 60 }, svcs), null);

// Ручна ціна адміна — понад усе
assert.equal(computeBookingPrice({ ...base, manualPrice: 123, price: 999 }, svcs), 123);
// Пакет: платяться лише допуслуги
assert.equal(computeBookingPrice({ ...base, packageId: "p1", addons: [{ id: "a", name: "Дизайн", price: 150, minutes: 15 }] }, svcs), 150);
// Пакет, який не вдалося списати — рахуємо як звичайний запис
assert.equal(computeBookingPrice({ ...base, packageId: "p1", packageError: true }, svcs), 600);
// Ціна, записана при бронюванні — джерело істини, поки тривалість та сама
assert.equal(computeBookingPrice({ ...base, price: 550, durationHours: 1 }, svcs), 550);
// …а після зміни тривалості — тариф заново
assert.equal(computeBookingPrice({ ...base, durMin: 90, price: 550, durationHours: 1 }, svcs), 900);

// Тариф: надбавка, знижка ₴/год (масштабується на тривалість), нова ціна з дати
assert.equal(computeBookingPrice({ ...base, surcharge: 100 }, svcs), 700);
assert.equal(computeBookingPrice({ ...base, durMin: 120, discount: 50 }, svcs), 1100);
assert.equal(computeBookingPrice({ ...base, date: "2026-12-21" }, svcs), 800);
// Індивідуальна ціна клієнта замінює тариф і знижку; надбавка слоту лишається
assert.equal(computeBookingPrice({ ...base, durMin: 90, customPrice: 500, discount: 100, surcharge: 50 }, svcs), 800);
// customPrice = 0 (поле очищено як «0») — як без індивідуальної ціни
assert.equal(computeBookingPrice({ ...base, customPrice: 0 }, svcs), 600);
// Допуслуги: їхні хвилини не множаться на тариф, ціна додається окремо
assert.equal(computeBookingPrice({ ...base, durMin: 75, addons: [{ id: "a", name: "Дизайн", price: 150, minutes: 15 }] }, svcs), 750);
// Ціна не буває від'ємною
assert.equal(computeBookingPrice({ ...base, discount: 1000 }, svcs), 0);
// Без послуги: пропорційно старій ціні, інакше збережена ціна, інакше 0
assert.equal(computeBookingPrice({ durMin: 90, price: 400, durationHours: 1 }, []), 600);
assert.equal(computeBookingPrice({ durMin: 60 }, []), 0);
// Послуга з нульовою тривалістю не дає NaN/Infinity
assert.equal(computeBookingPrice({ serviceId: "z", durMin: 60 }, [{ id: "z", price: 500, duration: 0 }]), 0);

// Перенесення: тариф на НОВУ дату з надбавкою нового слоту
assert.equal(tariffPrice({ ...base }, svcs, "2026-12-25", 0), 800);
assert.equal(tariffPrice({ ...base, price: 600, durationHours: 1 }, svcs, "2026-12-11", 150), 750);

// Надбавки погодинних слотів, які покриває запис (75 хв → 2 слоти; слот без надбавки — 0)
const sl = { 1020: { surcharge: 100 }, 1080: { surcharge: 200 }, 1140: {} };
assert.equal(rangeSurcharge((m) => sl[m], 1020, 60), 100);
assert.equal(rangeSurcharge((m) => sl[m], 1020, 75), 300);
assert.equal(rangeSurcharge((m) => sl[m], 1080, 120), 200);
assert.equal(rangeSurcharge(() => undefined, 600, 90), 0);

console.log("pricing: ok");
