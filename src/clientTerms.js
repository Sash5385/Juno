// Умови клієнтів (users/{uid}: своя ціна за годину, знижка за годину) — для розрахунку ціни нового запису,
// перенесення й зміни тривалості. Заповнює App.jsx з живої підписки на users.
let map = null; // ще не прочитано — знижку, збережену в записі, не чіпаємо
export function setClientTerms(users) {
  const next = {};
  for (const [uid, u] of Object.entries(users || {})) {
    const customPrice = Number(u?.customPrice) || 0, discount = Number(u?.discount) || 0;
    if (customPrice > 0) next[uid] = { customPrice };
    else if (discount > 0) next[uid] = { discount };
  }
  map = next;
}
// Своя ціна замінює знижку; немає ні того, ні іншого — знижку запису (якщо була) прибираємо
export const termsOf = (uid) => (map ? map[uid] || { discount: 0 } : {});
