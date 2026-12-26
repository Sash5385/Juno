// Тарифи Juno на сервері: ціни й функції. Має збігатися з src/plans.js адмінки й клієнта.
// Сума оплати береться ЛИШЕ звідси — фронт передає тільки тариф, період і доплату за бот.

const TIERS = ["solo", "salon", "pro"];
const PLAN_INFO = {
  solo:  { label: "Соло",  masters: 1,  month: 299, year: 2999 },
  salon: { label: "Салон", masters: 5,  month: 699, year: 6990 },
  pro:   { label: "Про",   masters: 10, month: 999, year: 9990 },
};
const TG_ADDON = { month: 99, year: 990 };
const FEATURES = {
  multiMasters: "salon", allMasters: "salon", portfolio: "salon",
  tgbot: "pro", groups: "pro", packages: "pro", clientCalendar: "pro", stats: "pro",
};

const rank = (tier) => TIERS.indexOf(tier);
const validTier = (tier) => TIERS.includes(tier);

// null — повний доступ: пробний період, оплати до появи тарифів (без tier) або ліцензії нема
function licenseTier(lic) {
  if (!lic || lic.status === "trial") return null;
  return validTier(lic.tier) ? lic.tier : null;
}

function hasFeature(lic, feature) {
  const tier = licenseTier(lic);
  if (!tier) return true;
  if (feature === "tgbot" && lic.addons?.tgbot === true) return true;
  const need = FEATURES[feature];
  return need ? rank(tier) >= rank(need) : true;
}

function mastersLimit(lic) {
  const tier = licenseTier(lic);
  return tier ? PLAN_INFO[tier].masters : Infinity;
}

function planPrice(tier, period, tg = false) {
  const p = PLAN_INFO[tier] || PLAN_INFO.solo;
  const per = period === "year" ? "year" : "month";
  return p[per] + (tier === "solo" && tg ? TG_ADDON[per] : 0);
}

// Строк дії після оплати (днів доступу: місяць — 31, рік — 366). Змінюється тариф (або доплата за бот) —
// невикористаний оплачений залишок перераховується за ціною дня: старий тариф і період → новий тариф і період.
// Той самий тариф або пробний період — дні просто додаються. Повернень грошей немає: залишок завжди стає днями.
const PERIOD_DAYS = { month: 31, year: 366 };
const DAY_MS = 86400000;
function untilAfterPay(lic, tier, period, tg = false, now = Date.now()) {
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

module.exports = { PERIOD_DAYS, untilAfterPay, TIERS, PLAN_INFO, TG_ADDON, FEATURES, validTier, licenseTier, hasFeature, mastersLimit, planPrice };
