// Сторож записів в адмінці (див. src/watchdog.js): після створення, перенесення чи скасування запису
// перевіряємо в базі, що він справді в потрібному стані. Код розкладу часто «ковтає» помилки запису
// (.catch(() => {})), тож без цього майстер не дізнався б, що зміна не збереглась.
import { get } from "firebase/database";
import { iRef } from "./firebase";
import { watchAction } from "./watchdog.js";

// writes — обіцянка(и) запису; uid/keys — де лежить запис (bookings/{uid}/{key}, ключів може бути два: _fbKey і id);
// check(запис або null) → true або рядок «що не так». Перевіряємо після завершення всіх записів (після відповіді сервера).
const live = new Map(); // запис → сторож останньої дії: нова дія з тим самим записом скасовує попередню перевірку (інакше «перенесли, потім скасували» — хибна тривога)
export function watchBooking(kind, name, writes, uid, keys, check, details = "") {
  const ks = [...new Set((keys || []).filter(Boolean))];
  if (!uid || !ks.length) return;
  const w = watchAction(name, details, `${kind}:${uid}/${ks[0]}`);
  const lk = `${uid}/${ks[0]}`;
  live.get(lk)?.cancel?.();
  live.set(lk, w);
  Promise.allSettled([].concat(writes)).then((rs) => {
    // Підписка лише для читання — записи відхиляються свідомо, про це вже каже банер
    if (rs.some((r) => r.status === "rejected" && r.reason?.code === "license_readonly")) { w.cancel(); return; }
    w.ok(async () => {
      let last = null;
      for (const k of ks) {
        const v = (await get(iRef(`bookings/${uid}/${k}`))).val();
        if (!v || !v.date) continue;
        const r = check(v);
        if (r === true) return true;
        last = r;
      }
      return last ?? check(null);
    });
  });
}

const notCancelled = (v) => v.status !== "cancelled" && !v.cancelledBy;
export const isCancelledCheck = (v) => !v || !notCancelled(v) || `статус ${v.status || "—"}`;
export const isAtCheck = (date, time) => (v) =>
  !v ? "запису немає" : v.date === date && v.time === time && notCancelled(v) ? true : `у базі: ${v.date} ${v.time} ${v.status || ""}`.trim();
