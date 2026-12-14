import { useSyncExternalStore } from "react";
import { hasFeature, mastersLimit, licenseTier } from "../plans";

// Ліцензія поточного простору для перевірки функцій тарифу (Соло / Салон / Про) у будь-якому екрані
// без прокидання пропсів. Записує її AdminApp (App.jsx) з useLicense; undefined — ще не завантажено.
let current;
const subs = new Set();
export function setPlanLicense(lic) {
  if (lic === current) return;
  current = lic;
  subs.forEach((fn) => fn());
}
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const snapshot = () => current;

export const usePlanLicense = () => useSyncExternalStore(subscribe, snapshot, snapshot);
// Поки ліцензія не завантажена — функцію не блокуємо (щоб не блимав замок)
export const useFeature = (feature) => { const lic = usePlanLicense(); return lic === undefined ? true : hasFeature(lic, feature); };
export const useMastersLimit = () => { const lic = usePlanLicense(); return lic === undefined ? Infinity : mastersLimit(lic); };
export const usePlanTier = () => licenseTier(usePlanLicense());
