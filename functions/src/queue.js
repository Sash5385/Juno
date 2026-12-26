// Черга: запрошення, лічильники для клієнтів, каскад, відкриття слота.
// Частина Cloud Functions (точка входу — functions/index.js).
const { OFFER_WINDOW_MS, fmtDateLong, iRef, isLicenseReadonly, listInstructorIds, loadInst, onSchedule, onValueUpdated, onValueWritten, t, yesterdayKey } = require("./base");
const { pushStudent, saveNotification } = require("./notify");
const { inviteNextInQueue, parseSlotKey, queueKeyOf } = require("./queueCore");
const { slotsRootOf } = require("./slotOps");

// Кнопка "Запросити": записує offeredTo/{uid} і пушить студента
exports.onQueueInvite = onValueUpdated(
  { ref: "instructors/{iid}/queue/{slotKey}/entries/{uid}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before.val();
    const after  = event.data.after.val();
    // Повторне запрошення тієї самої людини має новий offeredAt
    if (!after || after.status !== "offered" || (before?.status === "offered" && (before.offeredAt || 0) === (after.offeredAt || 0))) return;

    const { iid, uid } = event.params;
    const slotKey = event.params.slotKey; // "2026-06-10_09:00" або "{masterId}~2026-06-10_09:00"
    const { master, date, time } = parseSlotKey(slotKey);
    if (!date || !time) return;
    const slotId = `slot${time.replace(":", "")}`;

    // Додаємо uid до offeredTo зі строком дії (перший → теж залишається)
    const until = Date.now() + OFFER_WINDOW_MS;
    await iRef(iid, `${slotsRootOf(iid, master)}/${date}/${slotId}/offeredTo/${uid}`).set({ until }).catch(() => {});

    // In-app сповіщення: клієнт підписаний на цей шлях. Якщо запрошення
    // прийшло від скасування конкретного запису — offerDurationHours несе
    // його тривалість, щоб бронювання з черги зайняло стільки ж часу.
    await iRef(iid, `users/${uid}/queueOffers/${slotKey}`).set({
      date, time, until, slotKey,
      ...(after.offerDurationHours ? { durationHours: after.offerDurationHours } : {}),
    }).catch(() => {});

    const url = `https://aldemi.com.ua/junoclient/cabinet?date=${date}&time=${encodeURIComponent(time)}${master ? `&master=${master}` : ""}`;
    const pushTitle = (L) => t(L, "🎉 Слот зарезервовано для вас!");
    const pushBody = (L) => t(L, "{date} о {time} — у вас 30 хвилин щоб записатись", { date: fmtDateLong(L, date), time }); // «вт, 3 листопада», не ISO
    await pushStudent(iid, uid, pushTitle, pushBody, { url, date, time, slotKey });
    await saveNotification(iid, uid, pushTitle, pushBody, "queue_offer");
  }
);


// ── Черга без витоку даних: читати queue/{slotKey}/entries (імена, телефони) може лише майстер.
// Клієнту сервер віддає: queueStats/{slotKey}/n — скільки чекають (бачать усі клієнти майстра),
// queueStats/{slotKey}/pos/{uid} — його місце (бачить лише він), userQueue/{uid}/{slotKey} — копія його запису.
async function syncQueueSlot(iid, slotKey) {
  const entries = (await iRef(iid, `queue/${slotKey}/entries`).get().catch(() => null))?.val() || {};
  const list = Object.entries(entries).filter(([, e]) => e && typeof e === "object")
    .sort(([, a], [, b]) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!list.length) { await iRef(iid, `queueStats/${slotKey}`).remove().catch(() => {}); return; }
  const pos = {};
  // Місце — лише серед тих, хто ще чекає або запрошений (записані й архівні не рахуються)
  list.filter(([, e]) => e.status === "waiting" || e.status === "offered").forEach(([u], i) => { pos[u] = i + 1; });
  await iRef(iid, `queueStats/${slotKey}`).set({ n: list.filter(([, e]) => e.status === "waiting").length, pos }).catch(() => {});
}
const queueMirror = (e) => {
  const { name, phone, ...rest } = e || {}; // копія для самого клієнта — без зайвих персональних даних
  return rest;
};

exports.onQueueEntryChanged = onValueWritten(
  { ref: "instructors/{iid}/queue/{slotKey}/entries/{uid}", region: "europe-west1" },
  async (event) => {
    const { iid, slotKey, uid } = event.params;
    const after = event.data.after.val();
    const mirror = iRef(iid, `userQueue/${uid}/${slotKey}`);
    await (after && typeof after === "object" ? mirror.set(queueMirror(after)) : mirror.remove()).catch(() => {});
    await syncQueueSlot(iid, slotKey);
    // Запрошення скасовано майстром, відхилено або видалено з черги — знімаємо його і в клієнта, і зі слота (інакше той ще
    // 30 хв зайнятий для решти). Поточний статус звіряємо: «Запросити ще раз» одразу повертає offered.
    if (event.data.before.val()?.status === "offered" && after?.status !== "offered") {
      const cur = (await iRef(iid, `queue/${slotKey}/entries/${uid}/status`).get()).val();
      const { master, date, time } = parseSlotKey(slotKey);
      if (cur !== "offered" && date && time) {
        await iRef(iid).update({
          [`${slotsRootOf(iid, master)}/${date}/slot${time.replace(":", "")}/offeredTo/${uid}`]: null,
          [`users/${uid}/queueOffers/${slotKey}`]: null,
        }).catch(() => {});
        // Людина відмовилась (або її прибрали з черги) — одразу кличемо наступного
        if (!after || after.status === "declined") await inviteNextInQueue(iid, slotKey, [uid], event.data.before.val().offerDurationHours || null).catch((e) => console.error("invite next", e?.message || e));
      }
    }
  }
);

// Щогодини: звіряє queueStats і userQueue з чергою (перший запуск — перенесення наявних черг, далі — самовиправлення)
async function rebuildQueueMirrorsRun() {
  for (const iid of await listInstructorIds()) {
    try {
      const q = (await iRef(iid, "queue").get()).val() || {};
      const stats = (await iRef(iid, "queueStats").get()).val() || {};
      const uq = (await iRef(iid, "userQueue").get()).val() || {};
      const upd = {};
      for (const k of Object.keys(stats)) if (!q[k]?.entries) upd[`queueStats/${k}`] = null;
      for (const [u, keys] of Object.entries(uq)) for (const k of Object.keys(keys || {})) if (!q[k]?.entries?.[u]) upd[`userQueue/${u}/${k}`] = null;
      for (const [k, slot] of Object.entries(q)) {
        const list = Object.entries(slot?.entries || {}).filter(([, e]) => e && typeof e === "object")
          .sort(([, a], [, b]) => (a.addedAt || 0) - (b.addedAt || 0));
        if (!list.length) { upd[`queueStats/${k}`] = null; continue; }
        const pos = {};
        list.forEach(([u, e]) => { upd[`userQueue/${u}/${k}`] = queueMirror(e); });
        list.filter(([, e]) => e.status === "waiting" || e.status === "offered").forEach(([u], i) => { pos[u] = i + 1; });
        upd[`queueStats/${k}`] = { n: list.filter(([, e]) => e.status === "waiting").length, pos };
      }
      if (Object.keys(upd).length) await iRef(iid).update(upd);
    } catch (e) { console.error(`rebuildQueueMirrors iid=${iid}`, e?.message || e); }
  }
}
exports.rebuildQueueMirrors = onSchedule({ schedule: "every 1 hours", region: "europe-west1" }, async () => { await rebuildQueueMirrorsRun(); });

// Кожні 10 хв: для кожного спроченого offeredTo → запрошує наступного
// (першому резерв залишається — він може й надалі записатися)
exports.cascadeQueueInvites = onSchedule({ schedule: "every 10 minutes", region: "europe-west1" }, async () => {
  const now = Date.now();

  for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadInst(iid, ["license", "timeslots", "timeslots_m", "queue"], yesterdayKey());

    if (isLicenseReadonly(inst?.license)) continue;
    // Календарі: власника (timeslots) і кожного майстра салону (timeslots_m/{mid}); ключ черги майстра — з префіксом «{mid}~»
    const calendars = [[null, inst?.timeslots || {}], ...Object.entries(inst?.timeslots_m || {}).map(([mid, d]) => [mid, d || {}])];

    for (const [master, data] of calendars) {
    for (const [date, dateSlots] of Object.entries(data)) {
      if (!dateSlots || typeof dateSlots !== "object" || date < yesterdayKey()) continue;
      for (const [slotId, slot] of Object.entries(dateSlots)) {
        if (!slot.offeredTo) continue;
        if (slot.available === false) continue; // слот вже зайнятий

        const time = slot.time;
        if (!time) continue;
        const slotKey = queueKeyOf(iid, master, date, time);

        const expiredUids = [];
        let activeOffer = false;
        for (const [uid, offer] of Object.entries(slot.offeredTo)) {
          if (offer?.until < now) expiredUids.push(uid);
          else activeOffer = true;
        }

        // Наступного запрошуємо лише коли ВСІ запрошення прострочені: інакше останній запрошений
        // отримував конкурента вже за 10 хв замість обіцяних 30
        if (!expiredUids.length || activeOffer) continue;

        // Всі хто вже отримав запрошення (offered/expired) — щоб не повторювати
        const queueEntries = inst?.queue?.[slotKey]?.entries;
        const alreadyOffered = queueEntries
          ? Object.entries(queueEntries)
              .filter(([, e]) => e.status === "offered" || e.status === "booked")
              .map(([uid]) => uid)
          : [];

        // Запрошуємо наступного (першому резерв НЕ видаляємо)
        await inviteNextInQueue(iid, slotKey, alreadyOffered);
      }
    }
    }
        } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
});

// Адмін відкрив заблокований слот → запрошуємо з черги (календар власника і календарі майстрів салону)
async function inviteFirstOnOpen(iid, master, date, slotId, before, after) {
  if (!before || !after) return;
  // Тригер тільки: adminBlocked true → false, available → true
  if (before.adminBlocked !== true) return;
  if (after.adminBlocked !== false || after.available !== true) return;

  let time = after.time;
  if (!time) {
    const m = slotId.match(/^slot(\d{2})(\d{2})$/);
    if (!m) return;
    time = `${m[1]}:${m[2]}`;
  }

  const slotKey = queueKeyOf(iid, master, date, time);
  // Статус «offered» → onQueueInvite відправить push і зарезервує слот; кого запрошувати — за режимом черги
  await inviteNextInQueue(iid, slotKey);
}

exports.onAdminSlotOpened = onValueWritten(
  { ref: "instructors/{iid}/timeslots/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const { iid, date, slotId } = event.params;
    await inviteFirstOnOpen(iid, null, date, slotId, event.data.before?.val(), event.data.after?.val());
  }
);

exports.onMasterSlotOpened = onValueWritten(
  { ref: "instructors/{iid}/timeslots_m/{mid}/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const { iid, mid, date, slotId } = event.params;
    await inviteFirstOnOpen(iid, mid, date, slotId, event.data.before?.val(), event.data.after?.val());
  }
);
