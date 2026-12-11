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

module.exports = { TIERS, PLAN_INFO, TG_ADDON, FEATURES, validTier, licenseTier, hasFeature, mastersLimit, planPrice };
