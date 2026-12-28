// Розклад: VIP, автовідкриття, слоти без запису, звільнені слоти.
// Частина Cloud Functions (точка входу — functions/index.js).
const { bookingRange, db, fmtDateLong, iRef, isLicenseReadonly, isQuietHour, listInstructorIds, loadFutureBookings, loadGated, loadInst, localDateKey, localToMs, normLang, onSchedule, onValueWritten, t, tzOf, yesterdayKey } = require("./base");
const { getActiveTemplateRaw, hasTplTrigger, pushAdmin, pushStudent, renderTemplateBody, saveNotification, sendActiveTemplates } = require("./notify");
const { slotsRootOf } = require("./slotOps");

// Кому можна написати: є push-токен або підключений Telegram, і клієнт не заблокований
const notifiable = (inst) => [...new Set([...Object.keys(inst?.studentTokens || {}), ...Object.keys(inst?.users || {}).filter((u) => inst.users[u]?.telegram?.chatId)])]
  .filter((uid) => inst?.users?.[uid]?.blocked !== true);

// Runs every hour — unlocks VIP slots within 48h and sends push to all non-VIP students
exports.unlockVipSlots = onSchedule("every 1 hours", async () => {
  const now = Date.now();
  const threshold = now + 48 * 60 * 60 * 1000;


  for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadInst(iid, ["license", "timeslots", "timeslots_m", "studentTokens", "users"], yesterdayKey());

    if (isLicenseReadonly(inst?.license)) continue;
    // Календар власника і кожного майстра салону
    const calendars = [["timeslots", inst?.timeslots || {}], ...Object.entries(inst?.timeslots_m || {}).map(([mid, d]) => [`timeslots_m/${mid}`, d || {}])];
    const tz = await tzOf(iid);
    const updates = {};
    let unlocked = false;

    for (const [root, slotsData] of calendars) for (const [date, dateSlots] of Object.entries(slotsData)) {
      if (!dateSlots || typeof dateSlots !== "object") continue;
      for (const [slotId, slot] of Object.entries(dateSlots)) {
        if (!slot.vipOnly || slot.available === false) continue;
        const time = slot.time;
        if (!time) continue;
        const slotMs = localToMs(date, time, tz);
        if (slotMs > now && slotMs <= threshold) {
          updates[`${root}/${date}/${slotId}/vipOnly`] = false;
          unlocked = true;
        }
      }
    }

    if (!unlocked) continue;
    await iRef(iid).update(updates);

    if (isQuietHour(now, tz)) continue; // уночі відкриваємо мовчки
    // Кожному його мовою; клієнтам лише з Telegram — у бот
    const uids = notifiable(inst);
    for (let i = 0; i < uids.length; i += 20) {
      await Promise.all(uids.slice(i, i + 20).map((uid) => pushStudent(iid, uid, (L) => t(L, "📅 З'явились нові слоти!"), (L) => t(L, "Відкрились нові години для запису. Поспішай!"), { url: "https://aldemi.com.ua/junoclient/cabinet" }).catch(() => false)));
    }
        } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
});

// «Автовідкриття слотів» на сервері: щодня заповнює дні в межах slotGenDays за тижневим шаблоном,
// навіть якщо майстер не заходив в адмінку. Той самий алгоритм і позначки autoSlotsDone, що й у адмінці
// (functions/autoSlots.js ↔ AutoSlots у id4drive-admin-v5.jsx), тож вони не конфліктують.
const { planAutoSlots, flattenBookings, masterOf, calendarsOf } = require("../autoSlots");
// Один простір: «Один майстер» — календар власника; салон — власник + кожен майстер (власний графік з master_settings,
// календар timeslots_m/{mid}, мітки autoSlotsDone_m/{mid}, лише його записи). Тест: functions/test/autoSlots.e2e.js.
async function autoOpenSlotsFor(iid, today) {
  // Спершу прапорець, повні дані — лише тим, у кого автослоти
  if ((await iRef(iid, "admin_settings/autoSlots").get()).val() !== true) return 0;
  const base = await loadInst(iid, ["admin_settings", "license", "autoSlotsDone", "timeslots", "staff", "master_settings"], today);
  const settings = base?.admin_settings;
  if (!settings || settings.autoSlots !== true) return 0;
  if (isLicenseReadonly(base?.license)) return 0;
  base.bookings = await loadFutureBookings(iid, today); // слотам потрібні лише записи від сьогодні
  const cals = calendarsOf(iid, settings, base.staff, base.master_settings);
  const extra = cals.filter((c) => c.mid !== iid).flatMap((c) => [c.root, c.doneRoot]);
  const inst = extra.length ? Object.assign(await loadInst(iid, extra, today), base) : base;
  const read = async (path) => {
    let v = inst;
    for (const k of path.split("/")) { v = v?.[k]; if (v == null) return null; }
    return v;
  };
  const allBookings = flattenBookings(inst.bookings);
  const chunked = async (u) => { const e = Object.entries(u); for (let i = 0; i < e.length; i += 400) await iRef(iid).update(Object.fromEntries(e.slice(i, i + 400))); };
  let touched = 0;
  for (const c of cals) {
    const bookings = cals.length > 1 ? allBookings.filter((b) => masterOf(b, iid) === c.mid) : allBookings;
    const { removals, all, marks } = await planAutoSlots({ settings: c.settings, bookings, today, read, root: c.root, doneRoot: c.doneRoot });
    if (Object.keys(removals).length) await chunked(removals);
    if (Object.keys(all).length) { await chunked(all); touched++; }
    if (Object.keys(marks).length) await iRef(iid).update(marks);
  }
  return touched;
}
exports.autoOpenSlots = onSchedule(
  { schedule: "every day 04:30", timeZone: "Europe/Kyiv", region: "europe-west1", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    const now = Date.now();
    let touched = 0;
    for (const iid of await listInstructorIds()) {
      try { touched += await autoOpenSlotsFor(iid, localDateKey(now, await tzOf(iid))); } catch (e) { console.error("autoOpenSlots", iid, e); }
    }
    console.log(`autoOpenSlots: оновлено календарів — ${touched}`);
  }
);

// Слот у найближчі 10 днів звільнився → ставимо в чергу, пуш через 5 хв
// ── Слоти, зайняті клієнтом без запису ─────────────────────────────────────────
// Клієнт спершу займає слот (bookedBy = він), потім створює запис. Правила БД не можуть зв'язати одне з одним,
// тож зловмисник міг би зайняти всі вільні слоти без записів. Кожне таке зайняття реєструємо
// (system/slotClaims), а releaseOrphanSlots через 15 хв звільняє слоти, під якими так і не з'явився запис.
const ORPHAN_GRACE_MS = 15 * 60 * 1000;
async function noteSlotClaim(iid, mid, date, slotId, before, after) {
  if (!after || after.available !== false || typeof after.bookedBy !== "string") return;
  if (after.bookedBy === iid || after.bookedBy === mid || after.bookedBy === before?.bookedBy || after.adminBlocked) return;
  await db.ref(`system/slotClaims/${iid}/${mid || "-"}~${date}~${slotId}`).set({ uid: after.bookedBy, at: Date.now() }).catch(() => {});
}
const slotMinOf = (slot, slotId) => {
  const m = String(slot?.time || "").match(/^(\d{1,2}):(\d{2})$/) || String(slotId).match(/^slot(\d{1,2})(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
// Хто раз у раз займає слоти без запису (скрипт, що знову й знову «забиває» календар), — на добу без права займати слоти.
// Лічильник за 24 год: system/orphanStrikes/{iid}/{uid} = { n, since }; рахуються спроби, а не слоти (один запис займає кілька слотів);
// від ORPHAN_STRIKES спроб — users/{uid}/slotBanUntil
// (правила timeslots/timeslots_m не дають клієнту займати слоти, поки slotBanUntil > now; клієнт цю мітку змінити не може).
const ORPHAN_STRIKES = 6, DAY_MS = 24 * 3600 * 1000;
async function strikeOrphan(iid, uid, now) {
  if (!uid || /[.#$[\]/]/.test(uid)) return;
  const ref = db.ref(`system/orphanStrikes/${iid}/${uid}`);
  const r = await ref.transaction((cur) => (cur && now - (cur.since || 0) < DAY_MS ? { n: (cur.n || 0) + 1, since: cur.since } : { n: 1, since: now })).catch(() => null);
  const n = r?.snapshot?.val()?.n || 0;
  if (n === ORPHAN_STRIKES) {
    await iRef(iid, `users/${uid}/slotBanUntil`).set(now + DAY_MS).catch(() => {});
    console.warn(`releaseOrphanSlots: iid=${iid} uid=${uid} — ${n} слотів без запису за добу, заборона займати слоти на 24 год`);
    await pushAdmin(iid, (L) => t(L, "⛔ Клієнт забивав календар"), (L) => t(L, "Обліковий запис займав слоти без запису ({n} за добу). Займати слоти йому заборонено на 24 год.", { n })).catch(() => {});
  }
}
// Чи стоїть на цьому часі група, де ще є люди (перший учасник, який займав слоти, міг уже вийти)
async function groupCovers(iid, mid, date, min) {
  const nodes = (await iRef(iid, `groupSeats/${date}`).get()).val() || {};
  for (const [key, g] of Object.entries(nodes)) {
    const own = key.split("~")[1] || null;
    if (own && own !== mid) continue; // ключ без майстра — власник або група, створена до поділу за майстрами
    for (const [bid, u] of Object.entries(g?.seats || {})) {
      const b = (await iRef(iid, `bookings/${u}/${bid}`).get()).val();
      if (!b || b.status === "cancelled" || ((b.masterId && b.masterId !== iid ? b.masterId : null) !== mid)) continue;
      const r = bookingRange(b);
      if (r && min >= r.start && min < r.start + r.dur + r.buffer) return true;
      break; // в усіх учасників групи однаковий час
    }
  }
  return false;
}
async function releaseOrphanSlotsRun(now = Date.now()) {
  const all = (await db.ref("system/slotClaims").get()).val() || {};
  let freedTotal = 0, checked = 0;
  for (const [iid, claims] of Object.entries(all)) {
    const today = localDateKey(now, await tzOf(iid));
    let freed = 0;
    const struck = new Set(); // одна спроба запису = один «штраф», хоч слотів у ній кілька
    for (const [key, c] of Object.entries(claims || {})) {
      if (checked >= 500) break;
      if (!c || now - (Number(c.at) || 0) < ORPHAN_GRACE_MS) continue;
      checked++;
      const done = () => db.ref(`system/slotClaims/${iid}/${key}`).remove().catch(() => {});
      const [midRaw, date, slotId] = key.split("~");
      const mid = midRaw === "-" ? null : midRaw;
      if (!date || !slotId || date < today) { await done(); continue; }
      const slotPath = mid ? `timeslots_m/${mid}/${date}/${slotId}` : `timeslots/${date}/${slotId}`;
      const slot = (await iRef(iid, slotPath).get()).val();
      if (!slot || slot.available !== false || slot.bookedBy !== c.uid || slot.adminBlocked) { await done(); continue; }
      const min = slotMinOf(slot, slotId);
      const books = (await iRef(iid, `bookings/${c.uid}`).orderByChild("date").equalTo(date).get()).val() || {};
      // Будь-який активний запис клієнта на цей час (у будь-якому календарі) — слот не чіпаємо (обережно: краще не звільнити, ніж звільнити зайвий)
      const covered = min == null || Object.values(books).some((b) => {
        if (!b || b.status === "cancelled") return false;
        const r = bookingRange(b);
        return r && min >= r.start && min < r.start + r.dur + r.buffer;
      });
      if (covered || await groupCovers(iid, mid, date, min)) { await done(); continue; }
      const upd = slot.phantom ? null : { ...slot, available: true, bookedBy: null, bookingStart: null };
      await iRef(iid, slotPath).set(upd).catch((e) => console.error("releaseOrphanSlots set", e?.message));
      console.warn(`releaseOrphanSlots: iid=${iid} ${slotPath} uid=${c.uid} — зайнято без запису, звільнено`);
      freed++; freedTotal++;
      const attempt = `${c.uid}~${mid || "-"}~${date}`;
      if (!struck.has(attempt)) { struck.add(attempt); await strikeOrphan(iid, c.uid, now); }
      await done();
    }
    if (freed) await pushAdmin(iid, (L) => t(L, "🧹 Звільнено слоти без запису"), (L) => t(L, "Клієнт зайняв {n} слот(и) і не створив запис — їх знову відкрито.", { n: freed })).catch(() => {});
  }
  return { checked, freed: freedTotal };
}
exports.releaseOrphanSlots = onSchedule({ schedule: "every 10 minutes", region: "europe-west1" }, async () => { await releaseOrphanSlotsRun(); });

exports.onSlotFreed = onValueWritten(
  { ref: "instructors/{iid}/timeslots/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before?.val();
    const after  = event.data.after?.val();
    await noteSlotClaim(event.params.iid, null, event.params.date, event.params.slotId, before, after);

    // Перехід до available: true (звільнився або з'явився новий слот)
    if (before?.available === true) return; // вже був вільний — не дублюємо
    if (!after || after.available !== true) return;

    const { iid, date, slotId } = event.params;

    const enabledSnap = await iRef(iid, "admin_settings/slotFreedPushEnabled").get();
    if (enabledSnap.exists() && enabledSnap.val() === false) return;

    // Тільки найближчі 10 днів
    const diffDays = Math.round((Date.parse(date) - Date.parse(localDateKey(Date.now(), await tzOf(iid)))) / 86400000);
    if (diffDays < 0 || diffDays > 10) return;

    const time = after.time;
    if (!time) return;

    const slotKey = `${date}_${time}`;
    // Записуємо в чергу — пуш відправиться через 5 хв якщо слот ще вільний
    await iRef(iid, `slotFreedQueue/${slotKey}`).set({
      date, time, sendAfter: Date.now() + 5 * 60 * 1000,
    }).catch(() => {});

    // Якщо в цьому слоті був phone-only запис — скасовуємо його
    const slotBookingSnap = await iRef(iid, `slotBookings/${date}/${slotId}`).get();
    if (slotBookingSnap.exists()) {
      const { phone, bookingId } = slotBookingSnap.val();
      if (phone && bookingId) {
        await iRef(iid, `bookings_by_phone/${phone}/${bookingId}`).update({
          status: "cancelled", cancelledAt: Date.now(), cancelledBy: "admin"
        }).catch(() => {});
        await iRef(iid, `slotBookings/${date}/${slotId}`).remove().catch(() => {});
      }
    }
  }
);

// Те саме для календаря майстра салону (timeslots_m/{mid}): слот звільнився → пуш клієнтам через 5 хв, якщо ще вільний
exports.onMasterSlotFreed = onValueWritten(
  { ref: "instructors/{iid}/timeslots_m/{mid}/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before?.val();
    const after  = event.data.after?.val();
    await noteSlotClaim(event.params.iid, event.params.mid, event.params.date, event.params.slotId, before, after);
    if (before?.available === true) return;
    if (!after || after.available !== true) return;

    const { iid, mid, date, slotId } = event.params;
    const enabledSnap = await iRef(iid, "admin_settings/slotFreedPushEnabled").get();
    if (enabledSnap.exists() && enabledSnap.val() === false) return;

    const diffDays = Math.round((Date.parse(date) - Date.parse(localDateKey(Date.now(), await tzOf(iid)))) / 86400000);
    if (diffDays < 0 || diffDays > 10) return;
    const time = after.time;
    if (!time) return;

    await iRef(iid, `slotFreedQueue/${mid}__${date}_${time}`).set({
      date, time, master: mid, sendAfter: Date.now() + 5 * 60 * 1000,
    }).catch(() => {});

    // Phone-only запис у цьому слоті майстра — скасовуємо, як і для календаря власника
    const sb = await iRef(iid, `slotBookings_m/${mid}/${date}/${slotId}`).get();
    if (sb.exists()) {
      const { phone, bookingId } = sb.val();
      if (phone && bookingId) {
        await iRef(iid, `bookings_by_phone/${phone}/${bookingId}`).update({ status: "cancelled", cancelledAt: Date.now(), cancelledBy: "admin" }).catch(() => {});
        await iRef(iid, `slotBookings_m/${mid}/${date}/${slotId}`).remove().catch(() => {});
      }
    }
  }
);

// Кожну хвилину: відправляємо відкладені пуші про звільнені слоти
exports.flushSlotFreedQueue = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      if (isQuietHour(now, await tzOf(iid))) continue; // тихі години 23:00–6:00 за часом салону
      const inst = await loadGated(iid, ["slotFreedQueue"], ["license", "studentTokens", "lastSlotNotif", "users", "staff", "admin_settings/profile", "admin_settings/bookCutoffHours"]);

      if (isLicenseReadonly(inst?.license)) continue;
      const queueData = inst?.slotFreedQueue;
      if (!queueData) continue;

      const tasks = Object.entries(queueData)
        .filter(([, val]) => val && val.sendAfter <= now)
        .map(([key, val]) => ({ key, ...val }));
      if (!tasks.length) continue;

      // Всі студенти з увімкненими push-сповіщеннями
      const notifyUids = notifiable(inst); // заблокованим не пишемо
      const tz = await tzOf(iid);
      if (!notifyUids.length) { // повідомляти нікого — завдання не накопичуємо
        await iRef(iid, "slotFreedQueue").update(Object.fromEntries(tasks.map((x) => [x.key, null]))).catch(() => {});
        continue;
      }

      // Rate-limit: не слати одному студенту частіше ніж раз на 30 хвилин
      const lastNotifData = inst?.lastSlotNotif || {};
      const RATE_LIMIT_MS = 30 * 60 * 1000;

      for (const { key, date, time, master } of tasks) {
        await iRef(iid, `slotFreedQueue/${key}`).remove().catch(() => {});

        // Перевіряємо що слот ще вільний (у календарі власника або майстра салону)
        const slotId = `slot${time.replace(":", "")}`;
        const slotSnap = await iRef(iid, `${slotsRootOf(iid, master)}/${date}/${slotId}`).get();
        const slot = slotSnap.val();
        if (!slot || slot.available !== true || slot.adminBlocked) continue;
        if (slot.vipOnly || slot.privateOnly) continue; // відкритий не для всіх — усім не пишемо
        const cutoffMs = (Number(inst?.admin_settings?.bookCutoffHours ?? 2) || 0) * 3600000;
        if (localToMs(date, time, tz) <= now + cutoffMs) continue; // час уже минув або запис на нього вже закрито
        // Слот зараз тримається за запрошеним із черги — повідомимо всіх, якщо він не скористається
        const until = Math.max(0, ...Object.values(slot.offeredTo || {}).map((o) => Number(o?.until) || 0));
        if (until > now) {
          await iRef(iid, `slotFreedQueue/${key}`).set({ date, time, ...(master ? { master } : {}), sendAfter: until + 60000 }).catch(() => {});
          continue;
        }

        // Broadcast на всіх клієнтів — беремо СИРИЙ текст першого активного
        // шаблону auto_queue (без запису в чат, щоб не заспамити чат усіх
        // клієнтів), а {ім'я} підставляємо нижче окремо для кожного клієнта.
        const tpl = await getActiveTemplateRaw(iid, "auto_queue").catch(() => null);
        const rawTitle = tpl?.title || "📅 Звільнився слот!";
        const rawBody  = tpl?.body  || "{date} о {time} — є вільне місце";
        const url   = `https://aldemi.com.ua/junoclient/cabinet?date=${date}${master && master !== iid ? `&master=${master}` : ""}`;

        for (const uid of notifyUids) {
          if (lastNotifData[uid] && now - lastNotifData[uid] < RATE_LIMIT_MS) continue;
          const profileSnap = await iRef(iid, `users/${uid}/profile`).get().catch(() => null);
          const L = normLang(inst?.users?.[uid]?.lang);
          const dateFormatted = fmtDateLong(L, date);
          const vars = { "дата": dateFormatted, "час": time, "ім'я": profileSnap?.val()?.name || t(L, "Клієнт"), "майстер": (master && inst?.staff?.[master]?.name) || inst?.admin_settings?.profile?.name || "", "інструктор": inst?.admin_settings?.profile?.name || "" };
          // типовий (не змінений майстром) шаблон перекладається, текст майстра — як є
          const title = renderTemplateBody(t(L, rawTitle), vars);
          const body  = renderTemplateBody(tpl ? t(L, rawBody) : t(L, rawBody, { date: dateFormatted, time }), vars);
          const sent = await pushStudent(iid, uid, title, body, { url, date, time }).catch(() => false);
          if (!sent) continue; // токен мертвий/не знайдено — не займаємо rate-limit слот даремно
          await saveNotification(iid, uid, title, body, "slot_freed").catch(() => {});
          lastNotifData[uid] = now; // локально щоб не спамити кілька слотів за один запуск
          await iRef(iid, `lastSlotNotif/${uid}`).set(now).catch(() => {});
        }
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// Відправляє відкладені повідомлення про перенос запису (дебаунс 1 хвилина)
exports.flushRescheduleQueue = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadGated(iid, ["rescheduleQueue"], ["license", "users", "admin_data/templates"]);

      if (isLicenseReadonly(inst?.license)) continue;
      const queueData = inst?.rescheduleQueue;
      if (!queueData) continue;

      const tasks = [];
      for (const [uid, userQueue] of Object.entries(queueData)) {
        for (const [bookingId, entry] of Object.entries(userQueue || {})) {
          if (entry && entry.sendAfter <= now) tasks.push({ uid, bookingId, body: entry.body, entry });
        }
      }
      await Promise.all(tasks.map(async ({ uid, bookingId, body, entry }) => {
        // Поки чекали хвилину, запис уже скасували або видалили — про перенесення не пишемо
        const cur = await iRef(iid, `bookings/${uid}/${bookingId}`).get().catch(() => null);
        if (cur && (!cur.exists() || cur.val().status === "cancelled")) {
          await iRef(iid, `rescheduleQueue/${uid}/${bookingId}`).remove();
          return;
        }
        const tTitle = (L) => t(L, "🔄 Запис перенесено");
        // Є дані перенесення — збираємо текст мовою клієнта; старі записи черги (лише body) йдуть українською
        const tBody = entry.date ? (L) => t(L, "Новий час: {date} о {time} (було {oldDate} о {oldTime})", {
          date: fmtDateLong(L, entry.date), time: entry.time, oldDate: fmtDateLong(L, entry.oldDate), oldTime: entry.oldTime,
        }) : body;
        // Активний шаблон «Запис перенесено» (Шаблони) — текст майстра в чат + push; інакше — стандартний push
        let usedTpl = false;
        if (entry.date && hasTplTrigger(inst?.admin_data?.templates, "auto_reschedule")) {
          const nm = inst?.users?.[uid]?.profile?.name || "";
          usedTpl = await sendActiveTemplates(iid, uid, "auto_reschedule", (L) => ({ masterId: cur?.val()?.masterId || "",
            "ім'я": nm || t(L, "Клієнт"), "дата": fmtDateLong(L, entry.date), "час": entry.time,
            "стара дата": fmtDateLong(L, entry.oldDate), "старий час": entry.oldTime,
          })).catch(() => false);
        }
        if (!usedTpl) {
          await pushStudent(iid, uid, tTitle, tBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" });
          await saveNotification(iid, uid, tTitle, tBody, "booking_rescheduled");
        }
        await iRef(iid, `rescheduleQueue/${uid}/${bookingId}`).remove();
        console.log(`flushRescheduleQueue: sent to iid=${iid} uid=${uid} bookingId=${bookingId}`);
      }));
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);
