// Одиниці часу повними словами — без скорочень «г», «год», «хв», «гру». Однаковий файл в адмінці й клієнті
// (Juno/src/units.js ↔ Juno-client/src/utils/units.js). У вузьких місцях — числом: «1:30», «07.12».

// Українська множина: 1 година · 2 години · 5 годин; дробове число — «1,5 години»
export function plural(n, forms) {
  if (!Number.isInteger(n)) return forms[1];
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}
const num = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10).replace(".", ","));

export const HOURS = ["година", "години", "годин"];
export const MINUTES = ["хвилина", "хвилини", "хвилин"];
export const DAYS = ["день", "дні", "днів"];
export const MASTERS = ["майстер", "майстри", "майстрів"];
export const VISITS = ["візит", "візити", "візитів"];
export const BOOKINGS = ["запис", "записи", "записів"];

export const hoursText = (n) => `${num(n)} ${plural(n, HOURS)}`;
export const minutesText = (n) => `${num(n)} ${plural(n, MINUTES)}`;
export const daysText = (n) => `${num(n)} ${plural(n, DAYS)}`;

// Тривалість у хвилинах → «1 година 30 хвилин», «2 години», «45 хвилин»
export function durText(min) {
  const t = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(t / 60), m = t % 60;
  if (h === 0) return minutesText(m);
  return m === 0 ? hoursText(h) : `${hoursText(h)} ${minutesText(m)}`;
}
// Тривалість у годинах (1.25) → як durText
export const durHoursText = (hours) => durText((Number(hours) || 0) * 60);
// Компактно для вузьких місць (плитки, картки розкладу): «1:30», «0:45», «2:00»
export function durClock(min) {
  const t = Math.max(0, Math.round(Number(min) || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

// Коротко словами, як у клієнта: «1 год», «1 год 30 хв», «45 хв»
export function durShort(min) {
  const t = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(t / 60), m = t % 60;
  if (h === 0) return `${m} хв`;
  return m === 0 ? `${h} год` : `${h} год ${m} хв`;
}

// Місяці в родовому відмінку для дат: «7 грудня»
export const MONTHS_GEN = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
export const WEEKDAYS_FULL = ["неділя", "понеділок", "вівторок", "середа", "четвер", "п'ятниця", "субота"]; // за getDay()
// Дата числом для вузьких місць: «07.12»
export const dateShort = (d) => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
// «7 грудня»
export const dateText = (d) => `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
// після «за»/«на»: «за 1 годину», «за 21 хвилину»
export const hoursAcc = (n) => hoursText(n).replace(/ година$/, " годину");
export const minutesAcc = (n) => minutesText(n).replace(/ хвилина$/, " хвилину");
// після «до»: «до 1 години», «до 5 годин»
export const hoursGen = (n) => {
  const one = !Number.isInteger(n) || (n % 10 === 1 && n % 100 !== 11);
  return hoursText(n).replace(/ \S+$/, one ? " години" : " годин");
};
// Старі збережені назви без скорочень: «Стандарт 1 год» → «Стандарт 1 година», «за 1 год» → «за 1 годину», «+30 хв» → «+30 хвилин»
export function unabbrev(s) {
  if (typeof s !== "string") return s;
  return s.replace(/(за\s+)?(\d+(?:[.,]\d+)?)\s?(год|хв)\.?(?![а-яіїєґ'])/giu, (_, za, n, u) => {
    const v = Number(n.replace(",", "."));
    const w = u.toLowerCase() === "год" ? hoursText(v) : minutesText(v);
    return za ? za + w.replace(/ година$/, " годину").replace(/ хвилина$/, " хвилину") : w;
  });
}
