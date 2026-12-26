// Нагадування: візити, повторний запис, особисті події, push-задачі, нотатки дня.
// Частина Cloud Functions (точка входу — functions/index.js).
const { admin, fmtDateLong, iRef, isLicenseReadonly, isQuietHour, listInstructorIds, loadGated, loadInst, localDateKey, localMinutes, localToMs, normLang, onSchedule, onValueCreated, remindable, studentLang, t, tgSendToStudent, tr, tzOf } = require("./base");
const { hasTplTrigger, pushAdmin, pushMaster, pushStudent, reminderHoursOf, saveNotification, sendActiveTemplates } = require("./notify");

// Кожні 5 хв: нагадування за 24 год і за 2 год до запису. Раніше запуск був раз на годину з
// вікном ±30 хв — тому "за 2 год" могло прийти за 2г25хв до запису. Тепер вікна вузькі:
// надсилаємо, щойно до запису лишилось ≤24г / ≤2г (і не раніше ніж 23г / 1г45хв).
exports.sendLessonReminders = onSchedule(
  { schedule: "every 5 minutes", region: "europe-west1", timeoutSeconds: 290 },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      // Акаунт з індексом remind_idx читає лише вікно дат; без індексу — повне читання (і заодно будує індекс)
      const tz = await tzOf(iid);
      const quiet = isQuietHour(now, tz);
      const ready = (await iRef(iid, "remindIdxReady").get()).val() === true;
      const c = ready ? await remindCandidatesIndexed(iid, now, tz) : await remindCandidatesFull(iid, tz);
      if (!c || !c.list.length || isLicenseReadonly(c.license)) continue;
      // Шаблони майстра: масив є — нагадування лише за активними шаблонами (вимкнений = не надсилається)
      const { tplList, sentOf, langOf, earlierOf } = c;

      {
        for (const { uid, bookingId, b } of c.list) {
          if (!b || b.status === "cancelled" || b.cancelledBy) continue;
          if (!b.date || !b.time) continue;

          const lessonMs = localToMs(b.date, b.time, tz);
          const diffMs = lessonMs - now;
          const sent = sentOf(uid, bookingId);
          const L = normLang(langOf(uid));
          const dateFmt = fmtDateLong(L, b.date);
          const reminderVars = { "ім'я": b.studentName || t(L, "Клієнт"), "дата": dateFmt, "час": b.time, "послуга": b.serviceName || b.service || "", "ціна": String((b.manualPrice != null && b.manualPrice !== "" ? b.manualPrice : b.price) ?? ""), masterId: b.masterId || "" };
          // Позначку пишемо одразу: якщо функцію зупинять посередині, вже надіслане не піде вдруге
          const markSent = (key) => iRef(iid, `sentReminders/${uid}/${bookingId}/${key}`).set(true).catch(() => {});

          // «Дякуємо за перший візит» (шаблон auto_thanks, типово вимкнений): через 1 год (уночі — вранці) після кінця ПЕРШОГО візиту клієнта
          if (diffMs <= 0) {
            const endMs = lessonMs + (b.durMin || (b.durationHours ? b.durationHours * 60 : 60)) * 60000;
            const since = now - endMs;
            // Уночі не пишемо — тоді подяка йде вранці
            if (!sent.thx && !quiet && since >= 3600000 && since <= 12 * 3600000 && b.status !== "noshow" && b.status !== "pending" && hasTplTrigger(tplList, "auto_thanks")) {
              const earlier = await earlierOf(uid, bookingId, lessonMs);
              if (!earlier) {
                const ok = await sendActiveTemplates(iid, uid, "auto_thanks", reminderVars).catch(() => false);
                if (ok) await markSent("thx");
              }
            }
            continue;
          }

          // Нагадування перед записом — за шаблонами «Нагадування» (до 3, будь-яка кількість годин).
          // Шаблонів ще немає (старий акаунт) — як раніше: за 24 і за 2 год стандартним текстом.
          const hoursList = tplList ? [...new Set(tplList.filter((x) => x && x.trigger === "auto_reminder" && x.active && (x.body || "").trim()).map((x) => reminderHoursOf(x)))] : [24, 2];
          for (const H of hoursList) {
            const key = H === 24 ? "r24" : H === 2 ? "r2" : `r${H}`;
            if (sent[key]) continue;
            // ≥12 год: вікно 1 год і не в тихі години (23:00–6:00); менше — вікно 15 хв, завжди
            // Вікно ≥12 год припало на тихі години (візит о 14:00, «за 12 год» = 2:00) — надсилаємо, щойно вони скінчаться
            const late = H >= 12 && isQuietHour(lessonMs - H * 3600000, tz);
            const inWindow = H >= 12
              ? !quiet && diffMs >= (H - (late ? 8 : 1)) * 3600000 && diffMs <= H * 3600000
              : diffMs >= H * 3600000 - 15 * 60000 && diffMs <= H * 3600000;
            if (!inWindow) continue;
            const usedTpl = tplList ? await sendActiveTemplates(iid, uid, "auto_reminder", reminderVars, (x) => reminderHoursOf(x) === H).catch(() => false) : false;
            if (usedTpl) { await markSent(key); continue; }
            const rTitle = H === 2 ? t(L, "⏰ Запис через 2 години") : t(L, "⏰ Нагадування про запис");
            const rBody = H === 24 ? t(L, "Завтра о {time} — {date}", { time: b.time, date: dateFmt }) : t(L, "{date} о {time}", { time: b.time, date: dateFmt });
            const pushed = await pushStudent(iid, uid, rTitle, rBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => false);
            if (pushed) {
              await saveNotification(iid, uid, rTitle, rBody, "reminder");
              await markSent(key);
            }
          }
        }
      }

          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

const bookingEarlier = (bks, bookingId, lessonMs, tz) => Object.entries(bks || {}).some(([id2, o]) => id2 !== bookingId && o && o.date && o.time && o.status !== "cancelled" && o.status !== "noshow" && !o.cancelledBy && localToMs(o.date, o.time, tz) < lessonMs);

// Старий шлях (акаунт ще без індексу): повне читання, як раніше; заодно будує remind_idx і ставить remindIdxReady.
async function remindCandidatesFull(iid, tz) {
  const inst = await loadGated(iid, ["activeStudents", "studentTokens"], ["license", "sentReminders", "admin_data/templates", "bookings", "bookings_by_phone", "users"]);
  if (!inst || !Object.keys(inst).length) return null;
  const fromDay = localDateKey(Date.now() - 86400000, tz);
  const idx = { remindIdxReady: true };
  for (const [uid, bks] of Object.entries(inst.bookings || {})) {
    for (const [id, b] of Object.entries(bks || {})) if (remindable(uid, b) && b.date >= fromDay) idx[`remind_idx/${b.date}/${uid}/${id}`] = true;
  }
  const tgUids = Object.keys(inst.users || {}).filter((u) => inst.users[u]?.telegram?.chatId);
  const allUids = new Set([...Object.keys(inst.activeStudents || {}), ...Object.keys(inst.studentTokens || {}), ...tgUids]);
  const byUid = {}, list = [];
  for (const uid of allUids) {
    const bookingsObj = { ...(inst.bookings?.[uid] || {}) };
    const rawPhone = (inst.users?.[uid]?.profile?.phone || "").replace(/\D/g, "");
    const phoneBookings = rawPhone ? inst.bookings_by_phone?.[rawPhone] : null;
    if (phoneBookings) Object.entries(phoneBookings).forEach(([id, b]) => {
      if (bookingsObj[id]) return;
      bookingsObj[id] = b;
      if (remindable(uid, b) && b.date >= fromDay) idx[`remind_idx/${b.date}/${uid}/${id}`] = rawPhone;
    });
    byUid[uid] = bookingsObj;
    for (const [bookingId, b] of Object.entries(bookingsObj)) list.push({ uid, bookingId, b });
  }
  const e = Object.entries(idx);
  for (let i = 0; i < e.length; i += 400) await iRef(iid).update(Object.fromEntries(e.slice(i, i + 400)));
  return {
    list, license: inst.license,
    tplList: Array.isArray(inst.admin_data?.templates) ? inst.admin_data.templates : null,
    sentOf: (uid, id) => inst.sentReminders?.[uid]?.[id] || {},
    langOf: (uid) => inst.users?.[uid]?.lang,
    earlierOf: async (uid, id, ms) => bookingEarlier(byUid[uid], id, ms, tz),
  };
}

// Новий шлях: лише вікно дат індексу (вчора … +7 діб — найдовше нагадування 168 год) і точкові читання.
async function remindCandidatesIndexed(iid, now, tz) {
  const from = localDateKey(now - 86400000, tz), to = localDateKey(now + 169 * 3600000, tz);
  const win = (await iRef(iid, "remind_idx").orderByKey().startAt(from).endAt(to).get()).val();
  if (!win) return null;
  const refs = [];
  for (const [date, byUid] of Object.entries(win)) for (const [uid, ids] of Object.entries(byUid || {})) for (const [id, v] of Object.entries(ids || {})) refs.push({ date, uid, id, v });
  // Як і раніше: лише клієнти з активністю або push-токенами
  const okUid = {};
  await Promise.all([...new Set(refs.map((r) => r.uid))].map(async (uid) => {
    const [a, tk, tg] = await Promise.all([iRef(iid, `activeStudents/${uid}`).get(), iRef(iid, `studentTokens/${uid}`).get(), iRef(iid, `users/${uid}/telegram/chatId`).get()]);
    okUid[uid] = a.exists() || tk.exists() || tg.exists();
  }));
  const live = refs.filter((r) => okUid[r.uid]);
  if (!live.length) return null;
  const [license, tpls] = await Promise.all([iRef(iid, "license").get(), iRef(iid, "admin_data/templates").get()]);
  const sent = {}, lang = {}, list = [], stale = {};
  await Promise.all(live.map(async (r) => {
    const phone = typeof r.v === "string" ? r.v : null;
    const [bs, ss] = await Promise.all([
      iRef(iid, phone ? `bookings_by_phone/${phone}/${r.id}` : `bookings/${r.uid}/${r.id}`).get(),
      iRef(iid, `sentReminders/${r.uid}/${r.id}`).get(),
    ]);
    const b = bs.val();
    if (!b || b.date !== r.date) { stale[`remind_idx/${r.date}/${r.uid}/${r.id}`] = null; return; } // запис видалено/перенесено без тригера
    sent[`${r.uid}/${r.id}`] = ss.val() || {};
    list.push({ uid: r.uid, bookingId: r.id, b });
  }));
  await Promise.all([...new Set(list.map((x) => x.uid))].map(async (uid) => { lang[uid] = (await iRef(iid, `users/${uid}/lang`).get()).val(); }));
  if (Object.keys(stale).length) await iRef(iid).update(stale).catch(() => {});
  const tplVal = tpls.val();
  return {
    list, license: license.val(),
    tplList: Array.isArray(tplVal) ? tplVal : null,
    sentOf: (uid, id) => sent[`${uid}/${id}`] || {},
    langOf: (uid) => lang[uid],
    // «Перший візит» — рідкісна перевірка: лише тут читаємо всі записи клієнта і чи є в нього архів
    earlierOf: async (uid, id, ms) => {
      if (bookingEarlier((await iRef(iid, `bookings/${uid}`).get()).val(), id, ms, tz)) return true;
      return (await iRef(iid, `bookings_archive/${uid}`).limitToFirst(1).get()).exists();
    },
  };
}

// Нагадування "з будильником" для особистих подій адміна (bookings/personal/*)
// з полем reminderHours. Раз на хвилину — при "За 15 хв"/"За 30 хв" вікно
// [0, reminderHours] само по собі не ширше за 15/30 хв, і перевірка раз на
// 15 хв (як було раніше) регулярно повністю проскакувала його між двома
// тіками, залежно від фази — нагадування мовчки не приходило.
// Щодня об 11:00 за часом салону (запуск щогодини, спрацьовує той, у кого зараз 11-та): клієнтам, яким «пора» повторити послугу (service.rebookDays), надсилаємо м'яке нагадування
const { findRebookDue, findWinbackDue, findBirthdays } = require("../rebook");
exports.sendRebookReminders = onSchedule(
  { schedule: "0 * * * *", timeZone: "Europe/Kyiv", region: "europe-west1", timeoutSeconds: 540 },
  async () => {
    const now = Date.now();
    for (const iid of await listInstructorIds()) {
      try {
      const tz = await tzOf(iid);
      if (Math.floor(localMinutes(now, tz) / 60) !== 11) continue;
      const today = localDateKey(now, tz);
      // Спершу дешеві вузли; записи й клієнтів читаємо, лише якщо є що надсилати (інтервал у послуг або активні шаблони)
      const inst = await loadInst(iid, ["license", "admin_data/services", "admin_data/templates"]);
      if (isLicenseReadonly(inst?.license)) continue;
      const svcRaw = inst?.admin_data?.services;
      const hasRebook = (Array.isArray(svcRaw) ? svcRaw : Object.values(svcRaw || {})).some((s) => Math.round(Number(s?.rebookDays)) > 0);
      const tplsPre = Array.isArray(inst?.admin_data?.templates) ? inst.admin_data.templates : null;
      if (!hasRebook && !hasTplTrigger(tplsPre, "auto_winback") && !hasTplTrigger(tplsPre, "auto_birthday")) continue;
      Object.assign(inst, await loadInst(iid, (hasRebook || hasTplTrigger(tplsPre, "auto_winback")) ? ["bookings", "users"] : ["users"]));
      for (const d of findRebookDue(inst, today)) {
        const pushed = await pushStudent(iid, d.uid, (L) => t(L, "📅 Час записатись знову"), (L) => t(L, "Минуло {days} дн. після «{service}». Оберіть зручний час.", { days: d.days, service: d.serviceName }), {
          url: "https://aldemi.com.ua/junoclient/cabinet",
        }).catch(() => false);
        if (pushed !== false) await iRef(iid, `users/${d.uid}/rebookReminded`).set(d.bookingId).catch(() => {}); // один раз на візит
      }
      // Шаблони «Давно не були» і «З днем народження» (типово вимкнені — майстер вмикає в «Шаблони»)
      const tpls = Array.isArray(inst?.admin_data?.templates) ? inst.admin_data.templates : null;
      const winTpl = tpls && tpls.find((x) => x && x.trigger === "auto_winback" && x.active && (x.body || "").trim());
      if (winTpl) {
        for (const d of findWinbackDue(inst, today, Math.round(Number(winTpl.days)) || 60)) {
          const nm = inst?.users?.[d.uid]?.profile?.name || "";
          const ok = await sendActiveTemplates(iid, d.uid, "auto_winback", (L) => ({ "ім'я": nm || t(L, "Клієнт") })).catch(() => false);
          if (ok) await iRef(iid, `users/${d.uid}/winbackSent`).set(d.bookingId).catch(() => {});
        }
      }
      if (hasTplTrigger(tpls, "auto_birthday")) {
        for (const uid of findBirthdays(inst, today)) {
          const nm = inst?.users?.[uid]?.profile?.name || "";
          const ok = await sendActiveTemplates(iid, uid, "auto_birthday", (L) => ({ "ім'я": nm || t(L, "Клієнт") })).catch(() => false);
          if (ok) await iRef(iid, `users/${uid}/bdaySent`).set(today.slice(0, 4)).catch(() => {});
        }
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

exports.sendPersonalEventReminders = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      const tz = await tzOf(iid);
      // Лише майбутні події (з сьогодні), а не вся історія особистих подій — щохвилинний запуск
      const personal = (await iRef(iid, "bookings/personal").orderByChild("date").startAt(localDateKey(now, tz)).get()).val();
      if (!personal) continue;
      if (isLicenseReadonly((await iRef(iid, "license").get()).val())) continue;

      const updates = {};
      for (const [id, ev] of Object.entries(personal)) {
        if (!ev || ev.status !== "personal" || ev.reminderSent || !ev.reminderHours) continue;
        if (!ev.date || !ev.time) continue;

        const startMs = localToMs(ev.date, ev.time, tz);
        const diffMs = startMs - now;
        if (diffMs <= 0) continue; // подія вже почалась

        const thresholdMs = ev.reminderHours * 3600000;
        if (diffMs <= thresholdMs) {
          await pushMaster(
            iid, ev.masterId,
            (L) => ev.name ? `⏰ ${ev.name}` : t(L, "⏰ Нагадування"),
            (L) => `${t(L, "{date} о {time}", { date: fmtDateLong(L, ev.date), time: ev.time })}${ev.note ? " · " + ev.note : ""}`,
            { url: `https://aldemi.com.ua/junoadmin/?date=${ev.date}`, alarm: "1" }
          );
          updates[`bookings/personal/${id}/reminderSent`] = true;
        }
      }

      if (Object.keys(updates).length) await iRef(iid).update(updates).catch(() => {});
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// Ручна розсилка адміна → пуш УСІМ клієнтам з увімкненими сповіщеннями
// (раніше — лише активним за останні 30 днів; обмеження прибрано за
// прямим запитом: розсилка про вільний слот має йти всім).
exports.onPushTask = onValueCreated(
  { ref: "instructors/{iid}/push_tasks/{taskId}", region: "europe-west1" },
  async (event) => {
    const task = event.data.val();
    if (!task || task.status === "sent") return;
    const { date, slots, comment } = task;
    const { iid, taskId } = event.params;

    const tokenSnap = await iRef(iid, "studentTokens").get();
    const blocked = new Set(); // заблокованим клієнтам розсилку не шлемо
    await Promise.all(Object.keys(tokenSnap.val() || {}).map(async (uid) => { if ((await iRef(iid, `users/${uid}/blocked`).get()).val() === true) blocked.add(uid); }));
    const tokened = tokenSnap.exists()
      ? Object.entries(tokenSnap.val()).filter(([uid]) => !blocked.has(uid)).flatMap(([uid, devices]) =>
          Object.values(devices || {}).filter(Boolean).map(token => ({ uid, token }))
        )
      : [];

    // Клієнти, які підключили Telegram (з push чи без нього)
    const usersVal = (await iRef(iid, "users").get()).val() || {};
    const tgUids = Object.keys(usersVal).filter((u) => usersVal[u]?.telegram?.chatId && usersVal[u].blocked !== true);
    if (!tokened.length && !tgUids.length) {
      await iRef(iid, `push_tasks/${taskId}`).update({ status: "sent", sentCount: 0, sentAt: Date.now() });
      return;
    }

    const slotsArr = Array.isArray(slots) ? slots : Object.values(slots || {});
    // Текст — мовою кожного клієнта (коментар майстра не перекладається); групуємо пристрої за мовою
    const textsFor = async (L) => {
      const slotsStr = slotsArr.filter(Boolean).join(t(L, " та "));
      return {
        title: await tr(iid, t(L, "📅 Є вільний слот!"), L),
        body: await tr(iid, `${fmtDateLong(L, date)} ${t(L, "о {time}", { time: slotsStr })}${comment ? " — " + comment : ""}`, L),
      };
    };
    const url = `https://aldemi.com.ua/junoclient/cabinet?date=${date}${slotsArr[0] ? `&time=${encodeURIComponent(slotsArr[0])}` : ""}${task.masterId && task.masterId !== iid ? `&master=${encodeURIComponent(task.masterId)}` : ""}`;
    const notifiedUids = [...new Set([...tokened.map(({ uid }) => uid), ...tgUids])];
    const langOf = Object.fromEntries(await Promise.all(notifiedUids.map(async (uid) => [uid, await studentLang(iid, uid)])));
    const byLang = {};
    for (const x of tokened) (byLang[langOf[x.uid]] ||= []).push(x);

    let sentCount = 0;
    const texts = {};
    for (const [L, group] of Object.entries(byLang)) {
      texts[L] = await textsFor(L);
      const { title, body } = texts[L];
      for (let i = 0; i < group.length; i += 500) {
        const batch = group.slice(i, i + 500);
        // Data-only push — title/body в data (клієнт читає payload.data),
        // без top-level/webpush "notification", інакше браузер показав би
        // сповіщення ще раз ДОДАТКОВО до showNotification() у SW (дубль).
        const res = await admin.messaging().sendEachForMulticast({
          tokens: batch.map(x => x.token),
          data: { title, body, url, date, time: slotsArr[0] || "" },
          webpush: { fcmOptions: { link: url } },
        }).catch(() => ({ successCount: 0 }));
        sentCount += res?.successCount || 0;
      }
    }

    const pushUids = new Set(tokened.map(({ uid }) => uid));
    for (const uid of tgUids) {
      const L = langOf[uid], tx = (texts[L] ||= await textsFor(L));
      const ok = await tgSendToStudent(iid, uid, tx.title, tx.body, url, L).catch(() => false);
      if (ok && !pushUids.has(uid)) sentCount++;
    }

    await Promise.all(notifiedUids.map(uid => saveNotification(iid, uid, texts[langOf[uid]].title, texts[langOf[uid]].body, "slot_broadcast").catch(() => {})));
    await iRef(iid, `push_tasks/${taskId}`).update({ status: "sent", sentCount, sentAt: Date.now() });
  }
);
// Кожну хвилину: пуш-нагадування по нотатках дня з увімкненим дзвіночком (notify:true).
// Спрацьовує один раз, рівно в хвилину початку інтервалу (startMin), за часом салону.
exports.flushDayNoteReminders = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      const tz = await tzOf(iid);
      const dateStr = localDateKey(now, tz), nowMin = localMinutes(now, tz);
      const inst = await loadGated(iid, [`dayNotes/${dateStr}/notes`], ["license"]);

      if (isLicenseReadonly(inst?.license)) continue;
      const notes = inst?.dayNotes?.[dateStr]?.notes;
      if (!notes) continue;

      for (const [key, note] of Object.entries(notes)) {
        if (!note.notify || note.notified) continue;
        // Толерантне вікно замість точної рівності хвилини — "every 1 minutes"
        // у Cloud Scheduler іноді спрацьовує із затримкою (холодний старт,
        // джиттер), і точна рівність могла "проскочити" цільову хвилину,
        // назавжди залишаючи нагадування невідправленим.
        if (nowMin < note.startMin || nowMin > note.startMin + 5) continue;
        console.log(`flushDayNoteReminders: iid=${iid} sending push for key=${key}`);
        const title = (L) => t(L, "🔔 Нагадування");
        const body = (L) => note.text || t(L, "Нотатка на {date}", { date: dateStr });
        await pushAdmin(iid, title, body, { url: `https://aldemi.com.ua/junoadmin/?date=${dateStr}`, alarm: "1" });
        await iRef(iid, `dayNotes/${dateStr}/notes/${key}/notified`).set(true).catch(() => {});
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);
