// Скільки майстрів на екрані в огляді «Усі» (1–5 на телефоні, до 20 на ПК/планшеті): спільний стан для верхньої панелі (TopBar) і AllMastersView.
// Зберігається на пристрої; зміна розсилається подією, щоб обидва місця оновились одразу.
import { useState, useEffect } from "react";

const KEY = "allMastersCols", EV = "juno:allCols";
const MAX_COLS = 20;
// ПК/планшет (ширина від 768px): більше варіантів «днів»/«майстрів» на екрані
export const isWideScreen = () => typeof window !== "undefined" && window.innerWidth >= 768;
export const DAY_OPTS = () => (isWideScreen() ? [1, 2, 3, 5, 7, 10, 14, 21] : [1, 2, 3, 5, 7]);
export const COL_OPTS = () => (isWideScreen() ? [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20] : [1, 2, 3, 4, 5]);
// «Днів на екрані» синхронізується між пристроями (налаштування в базі): на телефоні більше 7 не показуємо
export const clampDays = (n) => (isWideScreen() ? Number(n) || 1 : Math.min(7, Number(n) || 1));
export const readAllCols = () => { try { const n = parseInt(localStorage.getItem(KEY), 10); return n >= 1 && n <= MAX_COLS ? n : null; } catch { return null; } };
export function setAllCols(n) {
  try { localStorage.setItem(KEY, String(n)); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(EV, { detail: n }));
}
export function useAllCols() {
  const [v, setV] = useState(readAllCols);
  useEffect(() => { const h = (e) => setV(e.detail); window.addEventListener(EV, h); return () => window.removeEventListener(EV, h); }, []);
  return v;
}
// Фактична кількість колонок: вибір користувача, інакше телефон — 1, ширший екран — «N діб» з налаштувань
export const allColsEffective = (pick, staffCount, daysShown, phone) => Math.max(1, Math.min(staffCount, pick || (phone ? 1 : Math.min(5, Number(daysShown) || 5))));

// Бічне меню розділів на ПК (ширина вікна ≥ 1024): нижня панель стає колонкою зліва (index.css, #app-shell).
// Розклад і огляд «Усі майстри» рахують ширину колонок від вікна — віднімаємо ширину меню.
export const SIDE_NAV_MIN = 1024;
export const SIDE_NAV_W = 212;
export const sideNavW = () => (typeof window !== "undefined" && window.innerWidth >= SIDE_NAV_MIN ? SIDE_NAV_W : 0);
export const contentW = () => (typeof window !== "undefined" ? window.innerWidth - sideNavW() : 1024);
