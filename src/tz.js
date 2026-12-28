// Часовий пояс салону (admin_settings/timeZone, IANA). Немає — Київ: так працювали всі акаунти до появи цього поля.
// За ним сервер рахує нагадування, передоплату й календар, а клієнтський застосунок — що вже минуло.
export const KYIV = "Europe/Kyiv";
// Старі назви, які ще віддають браузери
const ALIAS = { "Europe/Kiev": KYIV, "Europe/Uzhgorod": KYIV, "Europe/Zaporozhye": KYIV };
export const normTz = (tz) => ALIAS[tz] || tz || KYIV;
export const deviceTz = () => { try { return normTz(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return KYIV; } };

// Українські назви найчастіших; решта — назва міста з коду поясу
const NAMES = {
  "Europe/Kyiv": "Київ", "Europe/Warsaw": "Варшава", "Europe/Berlin": "Берлін", "Europe/Prague": "Прага", "Europe/Vienna": "Відень",
  "Europe/Bratislava": "Братислава", "Europe/Budapest": "Будапешт", "Europe/Bucharest": "Бухарест", "Europe/Chisinau": "Кишинів",
  "Europe/Vilnius": "Вільнюс", "Europe/Riga": "Рига", "Europe/Tallinn": "Таллінн", "Europe/Helsinki": "Гельсінкі", "Europe/Stockholm": "Стокгольм",
  "Europe/Oslo": "Осло", "Europe/Copenhagen": "Копенгаген", "Europe/Amsterdam": "Амстердам", "Europe/Brussels": "Брюссель", "Europe/Zurich": "Цюрих",
  "Europe/Paris": "Париж", "Europe/Madrid": "Мадрид", "Europe/Lisbon": "Лісабон", "Europe/Rome": "Рим", "Europe/Athens": "Афіни",
  "Europe/Sofia": "Софія", "Europe/London": "Лондон", "Europe/Dublin": "Дублін", "Europe/Istanbul": "Стамбул", "Asia/Tbilisi": "Тбілісі",
  "Asia/Jerusalem": "Єрусалим", "Asia/Dubai": "Дубай", "America/New_York": "Нью-Йорк", "America/Chicago": "Чикаго", "America/Denver": "Денвер",
  "America/Los_Angeles": "Лос-Анджелес", "America/Toronto": "Торонто", "America/Vancouver": "Ванкувер",
};
export const tzCity = (tz, lang = "uk") => (lang === "uk" && NAMES[tz]) || tz.split("/").pop().replace(/_/g, " ");

// Зсув від UTC у хвилинах саме зараз (з літнім часом)
export function tzOffsetMin(tz, now = Date.now()) {
  for (const id of tz === KYIV ? [KYIV, "Europe/Kiev"] : [tz]) { // старі браузери знають лише «Kiev»
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: id, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(now).map((x) => [x.type, x.value]));
      return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - now) / 60000);
    } catch { /* наступна назва */ }
  }
  return 0;
}
export const tzOffsetLabel = (tz) => {
  const m = tzOffsetMin(tz), a = Math.abs(m);
  return `GMT${m < 0 ? "−" : "+"}${Math.floor(a / 60)}${a % 60 ? ":" + String(a % 60).padStart(2, "0") : ""}`;
};
// Усі пояси: спершу відомі, далі решта за абеткою
export function tzList() {
  let all = [];
  try { all = Intl.supportedValuesOf("timeZone").map(normTz); } catch { /* старий браузер — лише відомі */ }
  return [...new Set([...Object.keys(NAMES), ...all.filter((z) => z.includes("/")).sort()])];
}
