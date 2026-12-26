// Тарифи Juno: Соло, Салон, Про (+ доплата за Telegram-бот до Соло).
// Файл однаковий в адмінці й клієнті (src/plans.js) — змінюєте один, копіюйте в інший.
// Ціни й функції мають збігатися з functions/src/plans.js (сервер бере суму оплати звідти, не з фронту).

export const TIERS = ["solo", "salon", "pro"];
export const PERIODS = ["month", "year"];

// masters — скільки майстрів (разом із власником) можна мати в акаунті
export const PLAN_INFO = {
  solo:  { label: "Соло",  masters: 1,  month: 299, year: 2999 },
  salon: { label: "Салон", masters: 5,  month: 699, year: 6990 },
  pro:   { label: "Про",   masters: 10, month: 999, year: 9990 },
};

// Доплата за Telegram-бот (лише до Соло; у Про бот уже входить)
export const TG_ADDON = { month: 99, year: 990 };

// Функція → найнижчий тариф, з якого вона доступна
export const FEATURES = {
  multiMasters:   "salon", // кілька майстрів у акаунті
  allMasters:     "salon", // огляд «Усі майстри»
  portfolio:      "salon", // портфоліо майстрів
  tgbot:          "pro",   // нагадування клієнтам у Telegram (до Соло — доплатою)
  groups:         "pro",   // групові записи
  packages:       "pro",   // пакети (абонементи)
  clientCalendar: "pro",   // підписка клієнта на календар
  stats:          "pro",   // статистика
};

export const FEATURE_LABEL = {
  multiMasters: "Кілька майстрів", allMasters: "Огляд «Усі майстри»", portfolio: "Портфоліо майстрів",
  tgbot: "Telegram-бот", groups: "Групові записи", packages: "Пакети записів",
  clientCalendar: "Календар для клієнтів", stats: "Статистика",
};

// Що входить у тариф (для екрана оплати)
export const PLAN_FEATURES = {
  solo:  ["1 майстер", "Онлайн-запис", "Розклад", "Клієнти", "Пуш-нагадування"],
  salon: ["До 5 майстрів", "Усе з Соло", "Огляд «Усі майстри»", "Портфоліо майстрів"],
  pro:   ["До 10 майстрів", "Усе з Салону", "Telegram-бот", "Групові записи й пакети", "Календар для клієнтів", "Статистика"],
};

const rank = (tier) => TIERS.indexOf(tier);
export const validTier = (tier) => TIERS.includes(tier);

// Тариф ліцензії. null — повний доступ: пробний період, оплати до появи тарифів (без tier) або ліцензії нема.
export function licenseTier(lic) {
  if (!lic || lic.status === "trial") return null;
  return validTier(lic.tier) ? lic.tier : null;
}

export function hasFeature(lic, feature) {
  const tier = licenseTier(lic);
  if (!tier) return true;
  if (feature === "tgbot" && lic.addons?.tgbot === true) return true;
  const need = FEATURES[feature];
  return need ? rank(tier) >= rank(need) : true;
}

// Ліміт майстрів (разом із власником); Infinity — без обмеження тарифом
export function mastersLimit(lic) {
  const tier = licenseTier(lic);
  return tier ? PLAN_INFO[tier].masters : Infinity;
}

// Найнижчий тариф, з якого доступна функція — для підказки «Доступно в тарифі …»
export const featureTier = (feature) => FEATURES[feature] || "solo";

// Сума до оплати, ₴. tg — доплата за бот (діє лише для Соло)
export function planPrice(tier, period, tg = false) {
  const p = PLAN_INFO[tier] || PLAN_INFO.solo;
  const per = period === "year" ? "year" : "month";
  return p[per] + (tier === "solo" && tg ? TG_ADDON[per] : 0);
}

// Строк дії після оплати (днів доступу: місяць — 31, рік — 366). Змінюється тариф (або доплата за бот) —
// невикористаний оплачений залишок перераховується за ціною дня: старий тариф і період → новий тариф і період.
// Той самий тариф або пробний період — дні просто додаються. Повернень грошей немає: залишок завжди стає днями.
export const PERIOD_DAYS = { month: 31, year: 366 };
const DAY_MS = 86400000;
export function untilAfterPay(lic, tier, period, tg = false, now = Date.now()) {
  const per = period === "year" ? "year" : "month";
  const add = PERIOD_DAYS[per] * DAY_MS;
  const cur = lic?.status === "trial" ? lic.trialEndsAt : lic?.expiresAt || (lic?.status === "suspended" ? lic.trialEndsAt : null);
  if (!(cur > now)) return now + add;
  const paidTier = lic.status === "trial" || !lic.expiresAt ? null : validTier(lic.tier) ? lic.tier : "solo"; // оплата до тарифів — за ціною Соло
  const newTier = validTier(tier) ? tier : paidTier;
  const oldTg = paidTier === "solo" && lic.addons?.tgbot === true;
  const newTg = validTier(tier) ? newTier === "solo" && !!tg : oldTg;
  if (!paidTier || (newTier === paidTier && newTg === oldTg)) return cur + add;
  const oldPer = lic.plan === "yearly" ? "year" : "month";
  const oldRate = planPrice(paidTier, oldPer, oldTg) / PERIOD_DAYS[oldPer];
  const newRate = planPrice(newTier, per, newTg) / PERIOD_DAYS[per];
  return now + Math.round(((cur - now) * oldRate) / newRate) + add;
}

// Публічне дзеркало тарифу instructors/{iid}/plan = { tier, addons } (пише лише сервер) — для кабінету клієнта.
// Немає дзеркала — повний доступ (як licenseTier → null).
export const planMirrorLicense = (mirror) => (mirror && validTier(mirror.tier) ? { status: "active", tier: mirror.tier, addons: mirror.addons || {} } : null);

// Підпис тарифу ліцензії: «Салон · рік · 6990₴»
export function licensePlanLabel(lic) {
  if (!lic) return "—";
  if (lic.status === "trial") return "Пробний";
  const period = lic.plan === "yearly" ? "year" : "month";
  const tier = validTier(lic.tier) ? lic.tier : null;
  if (!tier) return period === "year" ? "Рік · 2999₴" : "Місяць · 299₴"; // оплата до появи тарифів
  const tg = tier === "solo" && lic.addons?.tgbot === true;
  return `${PLAN_INFO[tier].label}${tg ? " + бот" : ""} · ${period === "year" ? "рік" : "місяць"} · ${planPrice(tier, period, tg)}₴`;
}

// Місячна виручка з ліцензії (для MRR у суперадмінці)
export function licenseMonthly(lic) {
  if (!lic) return 0;
  const period = lic.plan === "yearly" ? "year" : "month";
  const tier = validTier(lic.tier) ? lic.tier : "solo";
  const sum = planPrice(tier, period, tier === "solo" && lic.addons?.tgbot === true);
  return period === "year" ? sum / 12 : sum;
}
