import { useState, useEffect } from "react";
// Вкладки нижньої панелі адмінки (спільне для App.jsx і налаштувань «Вигляд»)
export const TAB_IDS = [
  { id:"schedule",  lk:"nav.schedule",  badge:null },
  { id:"journal",   lk:"nav.journal",   badge:null },
  { id:"students",  lk:"nav.students",  badge:null },
  { id:"bookings",  lk:"nav.bookings",  badge:null },
  { id:"queue",     lk:"nav.queue",     badge:null },
  { id:"services",  lk:"nav.services",  badge:null },
  { id:"chats",     lk:"nav.chats",     badge:null },
  { id:"templates", lk:"nav.templates", badge:null },
  { id:"stats",     lk:"nav.stats",     badge:null },
  { id:"settings",  lk:"nav.settings",  badge:null },
];
// Іконка й колір кожної вкладки (MetalIcon)
export const TAB_ICON = {
  schedule:["calendar","#2563eb"], bookings:["list","#059669"], students:["users","#7c3aed"], services:["tag","#ea580c"], chats:["chat","#047857"],
  templates:["note","#d97706"], stats:["chart","#6d28d9"], settings:["gear","#334155"], queue:["list","#7c3aed"], journal:["clipboard","#0891b2"],
};
// Колір акценту панелі: [основний, світлий, підпис, середній]
export const NAV_ACCENTS = {
  blue:   ["#2563eb", "#93c5fd", "#7fb2ff", "#60a5fa"],
  violet: ["#7c3aed", "#c4b5fd", "#b9a4ff", "#a78bfa"],
  teal:   ["#0d9488", "#5eead4", "#5fe0cf", "#2dd4bf"],
  orange: ["#ea580c", "#fdba74", "#ffb27a", "#fb923c"],
  pink:   ["#db2777", "#f9a8d4", "#ff9fcf", "#f472b6"],
};
export const navAccentOf = s => NAV_ACCENTS[s?.navAccent] || NAV_ACCENTS.blue;
// Телефон: 3 вкладки на панелі (між ними — «+», праворуч — «Ще»)
export const NAV_PRIMARY_MAX = 3;
export const NAV_PRIMARY_DEFAULT = ["schedule", "students", "chats"];
const known = id => TAB_IDS.some(t => t.id === id);
export function navPrimaryOf(settings) {
  const p = Array.isArray(settings?.navPrimary) ? settings.navPrimary.filter(known).slice(0, NAV_PRIMARY_MAX) : null;
  return p && p.length ? p : NAV_PRIMARY_DEFAULT;
}
// ПК: видимі вкладки у порядку navTabs; «Налаштування» завжди лишаються (інакше їх не повернути)
export function navVisibleOf(settings) {
  const nt = settings?.navTabs;
  if (!Array.isArray(nt)) return TAB_IDS;
  const ids = nt.filter(known);
  if (!ids.includes("settings")) ids.push("settings");
  // Власний порядок — лише після налаштування в «Вигляді» (navCustom), інакше — стандартний
  if (!settings.navCustom) return TAB_IDS.filter(t => ids.includes(t.id));
  return [...new Set(ids)].map(id => TAB_IDS.find(t => t.id === id));
}
// Кнопка «+» на панелі телефона: booking (новий запис) | student (новий клієнт) | off (сховати)
export const NAV_PLUS_MODES = ["booking", "student", "off"];
export const navPlusOf = settings => NAV_PLUS_MODES.includes(settings?.navPlus) ? settings.navPlus : "booking";

// Налаштування панелі лише для цього пристрою (localStorage) — перекривають спільні з акаунта
const NAV_LOCAL_KEY = "juno_nav_local";
const NAV_KEYS = ["navTabs", "navPrimary", "navCustom", "navPlus", "navAccent"];
export const pickNav = s => Object.fromEntries(NAV_KEYS.map(k => [k, s?.[k] ?? null]));
export function readNavLocal() {
  try { const v = JSON.parse(localStorage.getItem(NAV_LOCAL_KEY) || "null"); return v && typeof v === "object" ? v : null; } catch { return null; }
}
export function writeNavLocal(v) {
  try { v ? localStorage.setItem(NAV_LOCAL_KEY, JSON.stringify(pickNav(v))) : localStorage.removeItem(NAV_LOCAL_KEY); } catch { /* ignore */ }
  window.dispatchEvent(new Event("juno:navLocal"));
}
export function useNavLocal() {
  const [v, setV] = useState(readNavLocal);
  useEffect(() => { const f = () => setV(readNavLocal()); window.addEventListener("juno:navLocal", f); return () => window.removeEventListener("juno:navLocal", f); }, []);
  return v;
}
