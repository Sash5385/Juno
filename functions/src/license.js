// Ліцензія: попередження про закінчення.
// Частина Cloud Functions (точка входу — functions/index.js).
const { LICENSE_GRACE_MS, LICENSE_WARN_MS, fmtKyivDate, iRef, licenseUntilTs, listInstructorIds, onSchedule, t } = require("./base");
const { pushAdmin } = require("./notify");

// Кожні 6 годин: за 3 дні до кінця — попередження (один раз на період),
// у пільгову добу — нагадування (один раз), після неї — статус suspended.
// Якщо вузла license нема — нічого не робимо (фіча вимкнена для цього інстансу).
exports.checkLicenseExpiry = onSchedule(
  { schedule: "every 6 hours", region: "europe-west1" },
  async () => {
    const now = Date.now();
    const link = { url: "https://aldemi.com.ua/junoadmin" };

    // Лише вузол license кожного майстра (раніше читалось усе дерево instructors разом із чатами)
    for (const iid of await listInstructorIds()) {
      try {
      const license = (await iRef(iid, "license").get()).val();
      if (!license || license.status === "suspended") continue;
      const untilTs = licenseUntilTs(license);
      if (!untilTs) continue;

      if (now > untilTs + LICENSE_GRACE_MS) {
        await iRef(iid, "license/status").set("suspended");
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
