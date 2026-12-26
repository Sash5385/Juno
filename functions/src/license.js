// Ліцензія: попередження про закінчення.
// Частина Cloud Functions (точка входу — functions/index.js).
const { LICENSE_GRACE_MS, LICENSE_WARN_MS, db, fmtKyivDate, iRef, licenseUntilTs, listInstructorIds, onSchedule, onValueCreated, onValueWritten, t } = require("./base");
const { pushAdmin } = require("./notify");
const { syncPayLog } = require("./payments");
const { licenseTier, mastersLimit, PLAN_INFO } = require("./plans");

// Щогодини: за 3 дні до кінця — попередження (один раз на період),
// у пільгову добу — нагадування (один раз), після неї — статус suspended.
// Якщо вузла license нема — нічого не робимо (фіча вимкнена для цього інстансу).
exports.checkLicenseExpiry = onSchedule(
  { schedule: "every 1 hours", region: "europe-west1" },
  async () => {
    const now = Date.now();
    const link = { url: "https://aldemi.com.ua/junoadmin" };

    // Лише вузол license кожного майстра (раніше читалось усе дерево instructors разом із чатами)
    for (const iid of await listInstructorIds()) {
      try {
      const license = (await iRef(iid, "license").get()).val();
      if (license) await syncPayLog(iid, license).catch((e) => console.error("syncPayLog", iid, e?.message || e));
      if (license) await mirrorPlan(iid, license).catch((e) => console.error("mirrorPlan", iid, e?.message || e)); // дзеркало могло відстати (збій або події не по черзі)
      if (!license || license.status === "suspended") continue;
      // Пробний період без дати кінця діяв би вічно (створений в обхід застосунку) — ставимо дату від сьогодні
      if (license.status === "trial" && !license.trialEndsAt) {
        await iRef(iid, "license/trialEndsAt").set(now + 14 * 86400000);
        console.warn(`checkLicenseExpiry: trial without trialEndsAt fixed iid=${iid}`);
        continue;
      }
      const untilTs = licenseUntilTs(license);
      if (!untilTs) continue;

      if (now > untilTs + LICENSE_GRACE_MS) {
        // Оплата могла прийти, поки ми читали, — перевіряємо строк ще раз у транзакції
        const res = await iRef(iid, "license").transaction((cur) => {
          if (cur === null) return cur;
          const until = licenseUntilTs(cur);
          return cur.status !== "suspended" && until && Date.now() > until + LICENSE_GRACE_MS ? { ...cur, status: "suspended" } : undefined;
        });
        if (!res.committed || res.snapshot.val()?.status !== "suspended") continue;
        await pushAdmin(iid, (L) => t(L, "🔒 Режим читання"),
          (L) => t(L, "Підписку не оплачено — акаунт переведено в режим читання. Оплатіть у Налаштуваннях, щоб відновити роботу."), link).catch(() => {});
      } else if (now > untilTs) {
        if (license.graceNotifiedFor !== untilTs) {
          await iRef(iid, "license/graceNotifiedFor").set(untilTs);
          await pushAdmin(iid, (L) => t(L, "⚠️ Підписку не оплачено"),
            (L) => t(L, "Сьогодні остання доба — далі акаунт перейде в режим читання. Оплатіть у Налаштуваннях."), link).catch(() => {});
        }
      } else if (untilTs - now <= LICENSE_WARN_MS && license.warnedFor !== untilTs) {
        const days = Math.max(1, Math.ceil((untilTs - now) / 86400000));
        await iRef(iid, "license/warnedFor").set(untilTs);
        const what = license.status === "trial" ? "Пробний період" : "Підписка";
        await pushAdmin(iid, (L) => t(L, "⏳ Скоро завершення"),
          (L) => t(L, "{what} закінчується {date} (через {days} дн.). Продовжіть у Налаштуваннях.", { what: t(L, what), date: fmtKyivDate(untilTs, L), days }), link).catch(() => {});
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// Публічне дзеркало тарифу instructors/{iid}/plan = { tier, addons: { tgbot } } — кабінет клієнта за ним ховає
// функції, яких немає в тарифі майстра (Telegram-бот, календар). Саму license клієнт не читає (правила).
// Немає тарифу (пробний період, старі оплати) — дзеркала нема, тобто повний доступ.
async function mirrorPlan(iid, lic) {
  const tier = licenseTier(lic);
  let mirror = tier ? { tier, addons: { tgbot: lic.addons?.tgbot === true } } : null;
  // Призупинення теж дзеркалимо: кабінет клієнта не може читати license і без цього не знав, що запис закрито
  if (lic?.status === "suspended") mirror = { ...(mirror || {}), suspended: true };
  const cur = (await iRef(iid, "plan").get()).val();
  const key = (p) => (p ? `${p.tier || ""}|${p.addons?.tgbot === true}|${p.suspended === true}` : "");
  if (key(cur) === key(mirror)) return;
  await iRef(iid, "plan").set(mirror);
}
exports.syncPlanMirror = onValueWritten(
  { ref: "instructors/{iid}/license", region: "europe-west1" },
  async (event) => {
    const { iid } = event.params;
    // Поточний стан, а не дані події: події можуть прийти не по черзі
    await mirrorPlan(iid, (await iRef(iid, "license").get()).val());
  }
);

// Ліміт майстрів тарифу: майстер приєднався за запрошенням понад ліміт (Соло — 1, Салон — 5, Про — 10,
// разом із власником) — його рядок прибираємо, майстру салону — сповіщення. Запрошення в адмінці теж не дає
// перевищити ліміт, тут — захист від старих посилань і обходу інтерфейсу.
exports.enforceMastersLimit = onValueCreated(
  { ref: "instructors/{iid}/staff/{mid}", region: "europe-west1" },
  async (event) => {
    const { iid, mid } = event.params;
    if (mid === iid || event.data.val()?.role !== "master") return;
    const lic = (await iRef(iid, "license").get()).val();
    const limit = mastersLimit(lic);
    if (!Number.isFinite(limit)) return;
    const staff = (await iRef(iid, "staff").get()).val() || {};
    // Місця займають за часом приєднання: двоє одночасно на одне вільне місце — лишається перший, а не жоден
    const order = Object.keys(staff).filter((k) => k !== iid).sort((a, b) => (Number(staff[a]?.joinedAt) || 0) - (Number(staff[b]?.joinedAt) || 0) || (a < b ? -1 : 1));
    if (!order.includes(mid) || order.indexOf(mid) + 2 <= limit) return; // +1 власник, +1 — позиція з нуля
    await db.ref().update({ [`instructors/${iid}/staff/${mid}`]: null, [`staff_index/${mid}`]: null }).catch(() => {});
    const name = PLAN_INFO[licenseTier(lic)]?.label || "";
    await pushAdmin(iid, (L) => t(L, "Ліміт майстрів"),
      (L) => t(L, "Тариф {name} дозволяє до {limit} майстрів. Новий майстер не доданий — змініть тариф у Налаштуваннях.", { name, limit }),
      { url: "https://aldemi.com.ua/junoadmin" }).catch(() => {});
  }
);
