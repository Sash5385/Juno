// Тригер записів: новий, скасування, підтвердження, перенесення.
// Частина Cloud Functions (точка входу — functions/index.js).
const { db, fmtDateLong, iRef, isLicenseReadonly, localToMs, onValueWritten, syncRemindIdx, t, tzOf } = require("./base");
const { buildAdminLink, buildNewBookingBody, buildRescheduleBody, pushAdmin, pushBookingStaff, pushStudent, saveNotification, sendActiveTemplates } = require("./notify");
const { inviteForFreed } = require("./queueCore");
const { buildRescheduleSlotUpdates, buildSlotUpdates, ensureGroupSeat, freeBookingSlots } = require("./slotOps");
const { consumePackage, releasePackage } = require("./packages");
const { PRICE_AUDIT_ONLY, auditBookingPrice, bookCutoffH, isRealReschedule, rejectStudentBookingReason, unverifiedPhone } = require("./bookingRules");
const { dueKey, movePaidPrepay, prepayFieldsFor } = require("./prepay");

// Перенесення запису за пакетом, яке сервер відхилив: старий запис знято як перенесений, тож повертаємо його візит у пакет.
// Викликають обидві події (відмова новому і зняття старого) — спрацьовує та, що друга.
async function returnMovedPackage(iid, uid, rejected, oldBooking = null) {
  const from = rejected ? rejected.rescheduledFrom : `${oldBooking.date} ${oldBooking.time}`;
  const all = (await iRef(iid, `bookings/${uid}`).get()).val() || {};
  const news = Object.values(all).filter((x) => x && x.rescheduledFrom === from);
  if (!news.length || news.some((x) => x.cancelledBy !== "system")) return;
  for (const [id, x] of Object.entries(all)) {
    if (x && x.packageId && `${x.date} ${x.time}` === from && x.status === "cancelled" && x.cancelledBy === "reschedule") await releasePackage(iid, uid, id, x);
  }
}

// Чи є запис, на який перенесли цей (rescheduledFrom = його «дата час»)
// Застосунок до v25.12.2 (ще може бути в кеші телефона) спершу знімав старий запис — тож за кілька секунд дивимось ще раз
const MOVE_WAIT_MS = Number(process.env.MOVE_WAIT_MS ?? 8000);
async function hasMovedCopy(iid, uid, bookingId, b) {
  const look = async () => Object.entries((await iRef(iid, `bookings/${uid}`).get()).val() || {})
    .some(([id, x]) => id !== bookingId && x?.rescheduledFrom === `${b.date} ${b.time}`);
  if (await look()) return true;
  await new Promise((r) => setTimeout(r, MOVE_WAIT_MS));
  return look();
}

// Клієнт переніс запис: борг, мітка й ручна ціна, які майстер поставив на старий запис, переходять на новий
async function moveMasterMarks(iid, uid, bookingId, b) {
  const [d, tm] = String(b.rescheduledFrom).split(" ");
  const all = (await iRef(iid, `bookings/${uid}`).orderByChild("date").equalTo(d).get()).val() || {};
  const hit = Object.entries(all).find(([id, o]) => id !== bookingId && o && o.time === tm && (o.serviceId || null) === (b.serviceId || null)
    && (Number(o.debtAmount) > 0 || o.tagManual || o.manualPrice != null) && (o.status !== "cancelled" || o.cancelledBy === "reschedule"));
  if (!hit) return;
  const [oldId, old] = hit, upd = {};
  for (const k of ["debtAmount", "tag", "tagManual", "manualPrice"]) if (old[k] != null) upd[`${bookingId}/${k}`] = old[k];
  if (Number(old.debtAmount) > 0) upd[`${oldId}/debtAmount`] = null; // борг один, а не на двох записах
  await iRef(iid, `bookings/${uid}`).update(upd);
}
const vis = (b) => (b.manualPrice != null && b.manualPrice !== "" ? b.manualPrice : b.price); // ручна ціна майстра важливіша
const tplVars = (b, L, name, date, time) => ({ "ім'я": name, "дата": fmtDateLong(L, date), "час": time, "послуга": b.serviceName || b.service || "", "ціна": vis(b) != null ? String(vis(b)) : "", masterId: b.masterId || "" });

exports.onBookingChanged = onValueWritten(
  { ref: "instructors/{iid}/bookings/{uid}/{bookingId}", region: "europe-west1" },
  async (event) => {
    const before     = event.data.before.val();
    const after      = event.data.after.val();
    const { iid, uid, bookingId } = event.params;
    const rawName    = (after || before)?.studentName;
    const nameFor    = (L) => rawName || t(L, "Клієнт"); // ім'я клієнта в тексті для отримувача з мовою L
    const date       = (after || before)?.date || "—";
    const time       = (after || before)?.time || "—";
    const adminLink  = () => buildAdminLink("https://aldemi.com.ua/junoadmin", { date, time, uid, bookingId });

    // Салон: клієнт майстра (masterClients/{майстер}/{клієнт}) — за цим індексом правила БД пускають майстра в чат цього клієнта
    const mcMaster = after?.masterId;
    if (mcMaster && mcMaster !== iid && uid !== "personal" && uid !== "admin" && after.status !== "personal") {
      await iRef(iid, `masterClients/${mcMaster}/${uid}`).set(true).catch(() => {});
    }
    await syncRemindIdx(iid, uid, bookingId, before, after);
    // Передоплата: запис оплачено/скасовано/видалено — прибираємо його зі строків оплати
    if (before?.payStatus === "awaiting" && (!after || after.payStatus !== "awaiting" || after.status === "cancelled")) {
      await db.ref(`system/payDue/${dueKey(iid, uid, bookingId)}`).remove().catch(() => {});
    }

    // Запис перейшов з картки майстра на акаунт клієнта (students.js movedBookings): слоти, пакет і місце в групі вже його,
    // сповіщати нема про що. Звіряємо й ключ запису: копія запису з цим полем — справді новий запис.
    if (before === null && after?.movedFrom && String(after.movedFrom).endsWith(`~${bookingId}`)) {
      if (after.payStatus === "awaiting" && after.payDueAt && after.status !== "cancelled") await db.ref(`system/payDue/${dueKey(iid, uid, bookingId)}`).set(after.payDueAt).catch(() => {});
      return;
    }

    // Новий запис (before = null) — блокуємо слоти
    if (before === null && after) {
      // Іде відновлення з копії (scripts/restore-backup.js) — це не нові записи: не перевіряємо й нікого не сповіщаємо
      if (Number((await db.ref(`system/restoring/${iid}`).get()).val()) > Date.now()) return;
      const fromClient = after.createdBy !== "admin" && after.status !== "personal" && uid !== "admin";
      const realMove = fromClient && !!after.rescheduledFrom && await isRealReschedule(iid, uid, bookingId, after);
      // Режим читання (підписку не оплачено): клієнти не можуть записуватись. Клієнт
      // це вже не дозволяє, але застарілий кеш/прямий запит теж відсікаємо тут:
      // скасовуємо запис і повертаємо слоти. Записи адміна, особисті події та перенесення (старий запис уже скасовано) не чіпаємо.
      if (fromClient && !realMove) {
        const lic = (await iRef(iid, "license").get().catch(() => null))?.val();
        if (isLicenseReadonly(lic)) {
          console.warn(`onBookingChanged: booking rejected, license readonly iid=${iid} uid=${uid}`);
          await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "license", cancelledAt: Date.now() }).catch(() => {});
          await freeBookingSlots(iid, uid, bookingId, after);
          await pushStudent(iid, uid, (L) => t(L, "⚠️ Запис недоступний"), (L) => t(L, "Майстер тимчасово не приймає нові записи."), {
            url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
          }).catch(() => {});
          return;
        }
      }
      // Захист від підробленого запису клієнта (запит повз застосунок): битий формат, минула дата,
      // завелика тривалість або чужий/закритий майстром слот → скасовуємо без звільнення чужих слотів і без push.
      // Груповий запис теж перевіряємо (раніше groupKey обходив усі перевірки), але без «чужого слота»: слоти групи займає її перший учасник
      if (after.createdBy !== "admin" && after.status !== "personal" && uid !== "admin") {
        const reason = await rejectStudentBookingReason(iid, uid, after, { group: !!after.groupKey, reschedule: realMove });
        if (reason) {
          console.warn(`onBookingChanged: booking rejected (${reason}) iid=${iid} uid=${uid} id=${bookingId}`);
          await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "system", cancelledAt: Date.now() }).catch(() => {});
          // Слот, який клієнт сам зайняв під цей запис (bookedBy = він), повертаємо; чужі слоти freeBookingSlots не чіпає
          if (reason !== "slot-taken" && reason !== "slot-blocked") await freeBookingSlots(iid, uid, bookingId, after).catch(() => {});
          if (realMove) await returnMovedPackage(iid, uid, after).catch(() => {});
          // Застосунок уже показав клієнту «записано» — кажемо, що запису немає
          const say = reason === "rate-limit" ? [(L) => t(L, "⚠️ Забагато заявок"), (L) => t(L, "Дочекайтесь підтвердження попередніх записів або напишіть майстру.")]
            : ["slot-taken", "slot-blocked", "past-date", "cutoff", "no-phone"].includes(reason) ? [(L) => t(L, "⚠️ Запис недоступний"), (L) => t(L, "{date} о {time} — цей час уже недоступний. Оберіть інший.", { date: fmtDateLong(L, date), time })] : null;
          if (say) {
            await pushStudent(iid, uid, say[0], say[1], { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
            await saveNotification(iid, uid, say[0], say[1], "booking_cancelled").catch(() => {});
          }
          return;
        }
      }
      if (after.createdBy !== "admin" && after.status !== "personal" && uid !== "admin") {
        const mism = await auditBookingPrice(iid, uid, after).catch((e) => { console.error("auditBookingPrice failed", e?.message || e); return null; });
        if (mism) {
          console.warn(`price-mismatch iid=${iid} uid=${uid} id=${bookingId} expected=${mism.expected} got=${mism.got}`);
          await db.ref(`system/priceAudit/${iid}_${bookingId}`).set({ iid, uid, bookingId, ...mism, serviceId: after.serviceId || null, ts: Date.now() }).catch(() => {});
          if (!PRICE_AUDIT_ONLY) await iRef(iid, `bookings/${uid}/${bookingId}`).update({ price: mism.expected, clientPrice: mism.got, priceFixed: true }).catch(() => {});
          // Занижена ціна (підробка або похибка) — майстер має знати одразу, ціну він вирішить сам
          else if (mism.got < mism.expected) {
            await iRef(iid, `bookings/${uid}/${bookingId}`).update({ priceExpected: mism.expected }).catch(() => {});
            await pushAdmin(iid, (L) => t(L, "⚠️ Ціна запису нижча за розрахункову"), (L) => t(L, "{name} · {date} о {time}: {got} замість {expected}", { name: nameFor(L), date: fmtDateLong(L, date), time, got: mism.got, expected: mism.expected })).catch(() => {});
          }
        }
      }
      if (realMove) await moveMasterMarks(iid, uid, bookingId, after).catch((e) => console.error("moveMasterMarks", e?.message || e));
      const slotUpd = await buildSlotUpdates(iid, after, false);
      if (Object.keys(slotUpd).length) await iRef(iid).update(slotUpd).catch(() => {});
      if (after.groupKey && after.status !== "personal" && !(await ensureGroupSeat(iid, uid, bookingId, after).catch((e) => { console.error("ensureGroupSeat failed", e); return true; }))) return;
      if (after.packageId && after.status !== "personal") await consumePackage(iid, uid, bookingId, after).catch((e) => console.error("consumePackage failed", e));
      // Передоплата (майстер увімкнув у налаштуваннях): ставить лише сервер — клієнт ці поля писати не може.
      // Перенесення вже оплаченого запису оплату зберігає.
      if (after.createdBy !== "admin" && after.status !== "personal" && uid !== "admin" && uid !== "personal") {
        let pay = await movePaidPrepay(iid, uid, bookingId, after).catch((e) => { console.error("movePaidPrepay failed", e?.message || e); return null; });
        // Пакет, який сервер не зміг списати (packageError), передоплати не скасовує
        let pb = after;
        if (after.packageId && (await iRef(iid, `bookings/${uid}/${bookingId}/packageError`).get().catch(() => null))?.val()) pb = { ...after, packageId: null, packageUseId: null };
        if (!pay) pay = await prepayFieldsFor(iid, uid, pb).catch((e) => { console.error("prepayFieldsFor failed", e?.message || e); return null; });
        // Номер не підтверджено (анонімний гість або в запис вписано не той, що в Telegram) — запис підтверджує майстер
        if (await unverifiedPhone(uid, after).catch(() => false)) await iRef(iid, `bookings/${uid}/${bookingId}`).update({ guest: true }).catch(() => {});
        if (pay) {
          await iRef(iid, `bookings/${uid}/${bookingId}`).update(pay).catch(() => {});
          if (pay.payDueAt) await db.ref(`system/payDue/${dueKey(iid, uid, bookingId)}`).set(pay.payDueAt).catch(() => {});
        }
      }
      await iRef(iid, `activeStudents/${uid}`).set(true).catch(() => {});
      await iRef(iid, `recentStudents/${uid}`).set(Date.now()).catch(() => {});
      if (after.createdBy === "admin" && uid !== "admin") {
        // Адмін вручну записав клієнта — сповіщаємо клієнта
        console.log(`onBookingChanged: admin manual booking iid=${iid} uid=${uid}`);
        const tTitle = (L) => t(L, "📋 Запис заплановано"), tBody = (L) => t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
        await pushStudent(iid, uid, tTitle, tBody, {
          url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
        });
        await saveNotification(iid, uid, tTitle, tBody, "booking_confirmed");
      } else if (after.createdBy !== "admin" && after.status !== "personal") {
        // Клієнт записався сам — сповіщаємо адміна
        // (особисті події адміна не мають генерувати цей пуш — у них є власне
        // нагадування-будильник через sendPersonalEventReminders)
        console.log(`onBookingChanged: new booking iid=${iid} uid=${uid}`);
        if (after.rescheduledFrom) {
          // Клієнт переніс запис (старий запис скасовано з cancelledBy="reschedule", новий створено
          // з rescheduledFrom) — це не новий запис, а перенесення: кажемо з якого дня на який.
          await pushBookingStaff(iid, after, (L) => t(L, "🔁 Запис перенесено"), (L) => buildRescheduleBody(after, nameFor(L), date, time, L), { url: adminLink() });
        } else {
          await pushBookingStaff(iid, after, (L) => t(L, "📋 Новий запис"), (L) => buildNewBookingBody(after, nameFor(L), date, time, L), { url: adminLink() });
        }
      }
      return;
    }

    if (!before || !after) return;

    // Адмін натиснув «Попросити відгук» — пуш учню з посиланням на форму відгуку саме цього уроку.
    // Без return: зміна reviewRequestedAt/lessonRating/lessonNote не зачіпає інші гілки нижче.
    if (after.reviewRequestedAt && before.reviewRequestedAt !== after.reviewRequestedAt && after.status !== "cancelled" && after.status !== "personal" && uid !== "admin" && uid !== "personal") {
      console.log(`onBookingChanged: review requested iid=${iid} uid=${uid} bookingId=${bookingId}`);
      await pushStudent(iid, uid, (L) => t(L, "⭐ Оцініть візит"), (L) => t(L, "Як пройшов візит {date} о {time}? Залиште відгук", { date: fmtDateLong(L, date), time }), {
        url: `https://aldemi.com.ua/junoclient/cabinet/bookings?review=${encodeURIComponent(bookingId)}`, date, time,
      }).catch(() => {});
    }

    // Майстер позначив передоплату — кажемо клієнту
    if (after.payStatus === "paid" && before.payStatus === "awaiting" && after.status !== "cancelled") {
      const tTitle = (L) => t(L, "💳 Передоплату отримано"), tBody = (L) => t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
      await pushStudent(iid, uid, tTitle, tBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
      await saveNotification(iid, uid, tTitle, tBody, "booking_confirmed").catch(() => {});
    }

    // Строк передоплати минув (cancelUnpaidBookings) — звільняємо слоти, кажемо клієнту й майстру
    if (after.cancelledBy === "unpaid" && before.cancelledBy !== "unpaid") {
      console.log(`onBookingChanged: unpaid cancel iid=${iid} uid=${uid}`);
      const freed = await freeBookingSlots(iid, uid, bookingId, before);
      await releasePackage(iid, uid, bookingId, before);
      const tTitle = (L) => t(L, "❌ Запис знято"), tBody = (L) => t(L, "Передоплату за {date} о {time} не отримано вчасно", { date: fmtDateLong(L, date), time });
      await pushStudent(iid, uid, tTitle, tBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
      await saveNotification(iid, uid, tTitle, tBody, "booking_cancelled").catch(() => {});
      await pushBookingStaff(iid, before, (L) => t(L, "⌛ Запис знято: без передоплати"), (L) => t(L, "{name} · {date} о {time}", { name: nameFor(L), date: fmtDateLong(L, date), time }), { url: adminLink() }).catch(() => {});
      if (freed) await inviteForFreed(iid, before).catch((e) => console.error("inviteForFreed", e?.message || e));
      return;
    }

    // Клієнт скасував — звільняємо слоти
    // «Перенесення» без нового запису — те саме скасування (застосунок спершу створює новий запис, потім знімає старий)
    const fakeMove = after.status === "cancelled" && after.cancelledBy === "reschedule" && before.cancelledBy !== "reschedule"
      && !(await hasMovedCopy(iid, uid, bookingId, before).catch(() => true));
    if (fakeMove) await iRef(iid, `bookings/${uid}/${bookingId}`).update({ cancelledBy: "student" }).catch(() => {});
    else if (after.cancelledBy === "student" && before.cancelledBy === "reschedule") return; // це наша ж правка вище — усе вже зроблено
    if (fakeMove || (after.status === "cancelled" && after.cancelledBy === "student" && before.cancelledBy !== "student")) {
      console.log(`onBookingChanged: student cancel iid=${iid} uid=${uid}`);
      const freed = await freeBookingSlots(iid, uid, bookingId, before);
      // Пізнє скасування (ближче за «не пізніше ніж за N годин»; застосунок такого не дає — лише запит повз нього):
      // запис не повертаємо (слот уже могли зайняти), а позначаємо й окремо повідомляємо майстра
      const cutH = await bookCutoffH(iid);
      const leftMs = localToMs(before.date, before.time, await tzOf(iid)) - Date.now(); // cancelledAt пише клієнт — не довіряємо
      const late = cutH > 0 && leftMs < cutH * 3600000 - 10 * 60000;
      if (late) await iRef(iid, `bookings/${uid}/${bookingId}`).update({ lateCancel: true }).catch(() => {});
      // Візит уже почався — заняття з пакета використане, скасування заднім числом його не повертає
      if (localToMs(before.date, before.time, await tzOf(iid)) > Date.now()) await releasePackage(iid, uid, bookingId, before);
      if (late) await pushBookingStaff(iid, before, (L) => t(L, "⚠️ Пізнє скасування"), (L) => t(L, "{name} · {date} о {time} — менше ніж за {h} год", { name: nameFor(L), date: fmtDateLong(L, date), time, h: cutH }), { url: adminLink() });
      else await pushBookingStaff(iid, before, (L) => t(L, "❌ Запис скасовано"), (L) => t(L, "{name} · {date} о {time}", { name: nameFor(L), date: fmtDateLong(L, date), time }), { url: adminLink() });
      if (freed) await inviteForFreed(iid, before).catch((e) => console.error("inviteForFreed", e?.message || e));
      return;
    }

    // Адмін підтвердив
    // (зняли помилкову «неявку» на візиті, що вже минув, — це не підтвердження, клієнту не пишемо)
    if (after.status === "confirmed" && before.status !== "confirmed" && before.status !== "noshow") {
      console.log(`onBookingChanged: admin confirmed iid=${iid} uid=${uid}`);
      const vars = (L) => tplVars(after, L, nameFor(L), date, time);
      const usedTpl = await sendActiveTemplates(iid, uid, "auto_confirm", vars).catch(() => false);
      if (!usedTpl) {
        const tTitle = (L) => t(L, "✅ Запис підтверджено"), tBody = (L) => t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
        await pushStudent(iid, uid, tTitle, tBody, {
          url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
        });
        await saveNotification(iid, uid, tTitle, tBody, "booking_confirmed");
      }
      return;
    }

    // Адмін скасував — звільняємо слоти. ЄДИНЕ місце, що це робить (адмінський
    // клієнт більше не дублює цю логіку самостійно — див. cancelOne в
    // id4drive-admin-v5.jsx): раніше і клієнт, і ця функція незалежно читали
    // снепшот дня й відновлювали ті самі timeslots. Клієнтський запуск не
    // гарантовано встигав завершитись (адмін міг закрити застосунок одразу
    // після натискання "Скасувати"), а коли обидва все ж встигали
    // спрацювати — другий читав день уже ПІСЛЯ першого, бачив phantom-позиції
    // просто відсутніми (не phantom) і відновлював їх як "реальні" вільні
    // слоти — це й розбивало злитий годинний слот на 30-хв фрагменти.
    if (after.status === "cancelled" && before.status !== "cancelled" && after.cancelledBy === "admin") {
      console.log(`onBookingChanged: admin cancelled iid=${iid} uid=${uid}`);
      const freed = await freeBookingSlots(iid, uid, bookingId, before);
      await releasePackage(iid, uid, bookingId, before);
      const cancelVars = (L) => tplVars(before, L, nameFor(L), date, time);
      // «Повідомлення про скасування» вимкнено — без push і чату; у «Подіях» клієнта запис про скасування лишається
      const silent = (await iRef(iid, "admin_settings/autoCancel/enabled").get().catch(() => null))?.val() === false;
      const usedCancelTpl = silent ? false : await sendActiveTemplates(iid, uid, "auto_cancel", cancelVars).catch(() => false);
      if (!usedCancelTpl) {
        const tTitle = (L) => t(L, "❌ Запис скасовано"), tBody = (L) => t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
        if (!silent) await pushStudent(iid, uid, tTitle, tBody, {
          url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
        });
        await saveNotification(iid, uid, tTitle, tBody, "booking_cancelled");
      }
      if (freed) await inviteForFreed(iid, before).catch((e) => console.error("inviteForFreed", e?.message || e));
      return;
    }

    // Клієнт переносить запис: клієнт спершу займає нове місце, потім скасовує старий запис (cancelledBy "reschedule")
    // і сам звільняє старі слоти. Якщо правила БД його не пустили (слоти заброньовано до появи bookedBy) —
    // звільняємо тут. Слоти, зайняті вже кимось іншим (bookedBy), buildSlotUpdates не чіпає.
    if (after.cancelledBy === "reschedule" && before.cancelledBy !== "reschedule") {
      const freed = await freeBookingSlots(iid, uid, bookingId, before);
      // Новий запис сервер відхилив — візит з пакета не має згоріти разом зі старим
      if (before.packageId) await returnMovedPackage(iid, uid, null, before).catch(() => {});
      if (freed) await inviteForFreed(iid, before, [uid]).catch((e) => console.error("inviteForFreed", e?.message || e));
      return;
    }

    // Студент підтвердив присутність
    if (after.studentConfirmed && !before.studentConfirmed) {
      console.log(`onBookingChanged: student confirmed iid=${iid} uid=${uid}`);
      await pushBookingStaff(iid, after, (L) => t(L, "✅ Підтвердив присутність"), (L) => t(L, "{name} · {date} о {time}", { name: nameFor(L), date: fmtDateLong(L, date), time }), { url: adminLink() });
      return;
    }

    // Перенесено — блокуємо нове місце і звільняємо старе
    const rescheduled = after.status !== "cancelled" &&
      (after.date !== before.date || after.time !== before.time);
    if (rescheduled) {
      const blockUpd = await buildRescheduleSlotUpdates(iid, before, after, uid, bookingId);
      if (Object.keys(blockUpd).length) await iRef(iid).update(blockUpd).catch(() => {});
      // Новий час — нові нагадування: позначки «вже надіслано» і «буду» стосувались старого часу
      await iRef(iid).update({ [`sentReminders/${uid}/${bookingId}`]: null, [`bookings/${uid}/${bookingId}/studentConfirmed`]: null }).catch(() => {});
      // Перенесли двічі за хвилину: клієнт знає лише перший час — його й пишемо; повернули назад — писати нема про що
      const qRef = iRef(iid, `rescheduleQueue/${uid}/${bookingId}`);
      const queued = (await qRef.get().catch(() => null))?.val();
      const oldDate = queued?.oldDate || before.date || "—";
      const oldTime = queued?.oldTime || before.time || "—";
      await inviteForFreed(iid, before, [uid]).catch((e) => console.error("inviteForFreed", e?.message || e));
      if (queued && oldDate === date && oldTime === time) { await qRef.remove().catch(() => {}); return; }
      const body = `Новий час: ${date} о ${time} (було ${oldDate} о ${oldTime})`;
      console.log(`onBookingChanged: rescheduled iid=${iid} uid=${uid} bookingId=${bookingId} — queuing notif`);
      // date/time/oldDate/oldTime — щоб flushRescheduleQueue зібрав текст мовою клієнта (body — запасний, українською)
      await qRef.set({
        uid, body, date, time, oldDate, oldTime, sendAfter: Date.now() + 60000,
      }).catch(() => {});
      return;
    }

    // Клієнт додав/змінив нотатку до запису (вкладка "Записи") — сповіщаємо адміна.
    // Очищення нотатки пуш не шле; перенесення вже оброблено вище.
    const noteBefore = String(before.studentNote || "").trim();
    const noteAfter = String(after.studentNote || "").trim();
    if (noteAfter && noteAfter !== noteBefore && after.status !== "cancelled" && after.createdBy !== "admin") {
      console.log(`onBookingChanged: student note changed iid=${iid} uid=${uid}`);
      await pushBookingStaff(iid, after, (L) => t(L, "💬 Коментар до запису"), (L) => `${t(L, "{name} · {date} о {time}", { name: nameFor(L), date: fmtDateLong(L, date), time })}\n${noteAfter}`, { url: adminLink() });
    }
  }
);
