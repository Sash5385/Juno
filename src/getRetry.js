import { get } from "firebase/database";

// Читання, після якого застосунок ЗАПИСУЄ те саме місце назад (налаштування, послуги, шаблони). Помилка мережі —
// не «даних немає»: інакше типові значення затерли б справжні. Тож повторюємо, доки база не відповість.
// alive() === false — екран закрито, повертаємо null.
export async function getRetry(r, alive = () => true) {
  for (let wait = 1500; alive(); wait = Math.min(wait * 2, 15000)) {
    try { return await get(r); } catch { await new Promise((ok) => setTimeout(ok, wait)); }
  }
  return null;
}
