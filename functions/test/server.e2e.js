// Серверна логіка: слоти без запису, підроблені групи/перенесення, приватність черги, каскад запрошень — на ЕМУЛЯТОРІ Realtime Database.
// Запуск (з кореня репо): npx firebase-tools emulators:exec --only database --project demo-orph "node functions/test/server.e2e.js"
process.env.GCLOUD_PROJECT = "demo-orph";
process.env.FIREBASE_DATABASE_EMULATOR_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:1";
process.env.MOVE_WAIT_MS = "300";
process.env.LIQPAY_PRIVATE_KEY = "k"; process.env.LIQPAY_PUBLIC_KEY = "k"; process.env.MONOBANK_TOKEN = "k";

const admin = require("firebase-admin");
const fns = require("../index.js");
const db = admin.database();
let failed = 0;
const check = (name, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`); };
const I = "inst1";
const val = async (p) => (await db.ref(p).get()).val();
const ev = (params, before, after) => ({ params, data: { before: { val: () => before }, after: { val: () => after } } });

(async () => {
  // Правила проєкту (з .indexOn) — у простір імен емулятора: запит bookings за date потребує індексу
  const ns = new URL(admin.app().options.databaseURL).hostname.split(".")[0];
  const rules = require("fs").readFileSync(require("path").join(__dirname, "../../database.rules.json"), "utf8");
  const put = await fetch(`http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/.settings/rules.json?ns=${ns}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules });
  if (!put.ok) throw new Error("rules upload " + put.status);
  await db.ref("/").set(null);
  const D = new Date(Date.now() + 3 * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  const old = Date.now() - 20 * 60000;

  console.log("── noteSlotClaim (через тригери слотів)");
  await fns.onSlotFreed.run(ev({ iid: I, date: D, slotId: "slot1000" }, { time: "10:00", available: true }, { time: "10:00", available: false, bookedBy: "u1" }));
  check("зайняття клієнтом зареєстровано", (await val(`system/slotClaims/${I}/-~${D}~slot1000`))?.uid === "u1");
  await fns.onSlotFreed.run(ev({ iid: I, date: D, slotId: "slot1100" }, null, { time: "11:00", available: false, bookedBy: I }));
  check("зайняття самим майстром не реєструється", !(await val(`system/slotClaims/${I}/-~${D}~slot1100`)));
  await fns.onMasterSlotFreed.run(ev({ iid: I, mid: "mA", date: D, slotId: "slot1000" }, null, { time: "10:00", available: false, bookedBy: "u2", phantom: true }));
  check("зайняття в календарі майстра салону зареєстровано", (await val(`system/slotClaims/${I}/mA~${D}~slot1000`))?.uid === "u2");

  console.log("── releaseOrphanSlots");
  await db.ref(`instructors/${I}`).set({
    timeslots: { [D]: {
      slot0900: { time: "09:00", available: false, bookedBy: "u1" },               // є запис 09:00 (1 год)
      slot0930: { time: "09:30", available: false, bookedBy: "u1", phantom: true }, // покритий тим самим записом
      slot1200: { time: "12:00", available: false, bookedBy: "u1" },               // без запису → звільнити
      slot1230: { time: "12:30", available: false, bookedBy: "u1", phantom: true }, // без запису, phantom → видалити
      slot1400: { time: "14:00", available: false, bookedBy: "u1" },               // запис скасовано → звільнити
      slot1500: { time: "15:00", available: false, bookedBy: "u1" },               // свіже зайняття (< 15 хв) → не чіпати
      slot1600: { time: "16:00", available: false, bookedBy: "u3" },               // уже зайняв інший → заявку u1 прибрати
    } },
    timeslots_m: { mA: { [D]: { slot1000: { time: "10:00", available: false, bookedBy: "u2", phantom: true } } } },
    bookings: {
      u1: {
        b1: { date: D, time: "09:00", durationHours: 1, status: "pending" },
        b2: { date: D, time: "14:00", durationHours: 1, status: "cancelled" },
      },
      u2: { m1: { date: D, time: "10:00", durationHours: 1, status: "pending", masterId: "mA" } },
    },
  });
  const C = (k, uid, at = old) => db.ref(`system/slotClaims/${I}/${k}`).set({ uid, at });
  await db.ref("system/slotClaims").set(null);
  for (const s of ["slot0900", "slot0930", "slot1200", "slot1230", "slot1400", "slot1600"]) await C(`-~${D}~${s}`, "u1");
  await C(`-~${D}~slot1500`, "u1", Date.now());
  await C(`mA~${D}~slot1000`, "u2");
  await fns.releaseOrphanSlots.run({});
  const day = await val(`instructors/${I}/timeslots/${D}`);
  check("слот із записом лишається зайнятим", day.slot0900?.available === false && day.slot0930?.available === false);
  check("слот без запису звільнено", day.slot1200?.available === true && !day.slot1200?.bookedBy);
  check("phantom без запису видалено", !day.slot1230);
  check("слот під скасованим записом звільнено", day.slot1400?.available === true);
  check("свіже зайняття не чіпаємо", day.slot1500?.available === false);
  check("слот іншого клієнта не чіпаємо", day.slot1600?.bookedBy === "u3");
  check("слот майстра салону із записом лишився", (await val(`instructors/${I}/timeslots_m/mA/${D}/slot1000`))?.available === false);
  const left = Object.keys((await val(`system/slotClaims/${I}`)) || {});
  check("оброблені заявки прибрано, свіжа лишилась", left.length === 1 && left[0].endsWith("slot1500"), JSON.stringify(left));
  await fns.releaseOrphanSlots.run({});
  check("повторний запуск нічого не ламає", (await val(`instructors/${I}/timeslots/${D}/slot0900`))?.available === false);

  console.log("── підроблений groupKey не звільняє чужий слот");
  await db.ref(`instructors/${I}`).update({
    license: { status: "active", expiresAt: Date.now() + 30 * 86400000, plan: "monthly" },
    "admin_data/services": [{ id: "svc1", name: "Стрижка", price: 100, durationHours: 1, active: true }],
    "users/att": { profile: { name: "A" } },
    [`timeslots/${D}/slot1800`]: { time: "18:00", available: false, bookedBy: "victim" },
    [`bookings/victim/v1`]: { date: D, time: "18:00", durationHours: 1, status: "pending" },
  });
  const fake = { date: D, time: "18:00", durationHours: 1, groupKey: "x", serviceId: "svc1", status: "pending", price: 100, studentName: "A" };
  await db.ref(`instructors/${I}/bookings/att/g1`).set(fake);
  await fns.onBookingChanged.run(ev({ iid: I, uid: "att", bookingId: "g1" }, null, fake));
  check("запис-підробку скасовано", (await val(`instructors/${I}/bookings/att/g1/status`)) === "cancelled");
  check("слот жертви лишився зайнятим", (await val(`instructors/${I}/timeslots/${D}/slot1800`))?.bookedBy === "victim");
  // скасування такої підробки клієнтом теж не відкриває чужий слот
  await fns.onBookingChanged.run(ev({ iid: I, uid: "att", bookingId: "g1" }, fake, { ...fake, status: "cancelled", cancelledBy: "student" }));
  check("скасування підробки не звільняє слот жертви", (await val(`instructors/${I}/timeslots/${D}/slot1800`))?.available === false);
  const past = { ...fake, date: "2020-01-01" };
  await db.ref(`instructors/${I}/bookings/att/g2`).set(past);
  await fns.onBookingChanged.run(ev({ iid: I, uid: "att", bookingId: "g2" }, null, past));
  check("груповий запис на минулу дату відхилено", (await val(`instructors/${I}/bookings/att/g2/cancelledBy`)) === "system");

  console.log("── rescheduledFrom не обходить режим «лише читання»");
  await db.ref(`instructors/${I}/license`).set({ status: "expired", expiresAt: Date.now() - 86400000, plan: "monthly" });
  const rs = { date: D, time: "19:00", durationHours: 1, status: "pending", rescheduledFrom: `${D} 07:00`, studentName: "A" };
  await db.ref(`instructors/${I}/bookings/att/r1`).set(rs);
  await fns.onBookingChanged.run(ev({ iid: I, uid: "att", bookingId: "r1" }, null, rs));
  check("підроблене перенесення при простроченій підписці скасовано", (await val(`instructors/${I}/bookings/att/r1/cancelledBy`)) === "license");

  console.log("── черга: queueStats і userQueue");
  const QK = `${D}_18:00`, QP = `instructors/${I}/queue/${QK}/entries`;
  const e1 = { uid: "q1", name: "Q1", phone: "111", status: "waiting", addedAt: 1000 };
  const e2 = { uid: "q2", name: "Q2", phone: "222", status: "waiting", addedAt: 500 };
  await db.ref(QP).set({ q1: e1, q2: e2 });
  await fns.onQueueEntryChanged.run(ev({ iid: I, slotKey: QK, uid: "q1" }, null, e1));
  await fns.onQueueEntryChanged.run(ev({ iid: I, slotKey: QK, uid: "q2" }, null, e2));
  let qs = await val(`instructors/${I}/queueStats/${QK}`);
  check("кількість і місця в черзі (за часом)", qs?.n === 2 && qs.pos?.q2 === 1 && qs.pos?.q1 === 2, JSON.stringify(qs));
  const m1 = await val(`instructors/${I}/userQueue/q1/${QK}`);
  check("копія для клієнта без імені й телефону", m1?.status === "waiting" && !m1.phone && !m1.name);
  await db.ref(`${QP}/q2`).remove();
  await fns.onQueueEntryChanged.run(ev({ iid: I, slotKey: QK, uid: "q2" }, e2, null));
  qs = await val(`instructors/${I}/queueStats/${QK}`);
  check("вихід із черги оновлює місця і копію", qs?.n === 1 && qs.pos?.q1 === 1 && !qs.pos?.q2 && !(await val(`instructors/${I}/userQueue/q2/${QK}`)));
  // перенесення наявних черг (без тригерів) і прибирання застарілого
  await db.ref(`instructors/${I}/queue/${D}_19:00/entries/q3`).set({ uid: "q3", status: "offered", addedAt: 1, phone: "333" });
  await db.ref(`instructors/${I}/userQueue/q9/${D}_07:00`).set({ status: "waiting" });
  await db.ref(`instructors/${I}/queueStats/${D}_07:00`).set({ n: 5, pos: { q9: 1 } });
  await fns.rebuildQueueMirrors.run({});
  check("перебудова: нова черга з'явилась", (await val(`instructors/${I}/queueStats/${D}_19:00`))?.pos?.q3 === 1 && (await val(`instructors/${I}/userQueue/q3/${D}_19:00`))?.status === "offered");
  check("перебудова: застаріле прибрано", !(await val(`instructors/${I}/userQueue/q9`)) && !(await val(`instructors/${I}/queueStats/${D}_07:00`)));

  console.log("── каскад черги: наступного — лише коли всі запрошення прострочені");
  await db.ref(`instructors/${I}/license`).set({ status: "active", expiresAt: Date.now() + 30 * 86400000, plan: "monthly" });
  const CK = `${D}_20:00`, now0 = Date.now();
  await db.ref(`instructors/${I}/timeslots/${D}/slot2000`).set({ time: "20:00", available: true, offeredTo: { a: { until: now0 - 60000 }, b: { until: now0 + 20 * 60000 } } });
  await db.ref(`instructors/${I}/queue/${CK}/entries`).set({
    a: { uid: "a", status: "offered", addedAt: 1 }, b: { uid: "b", status: "offered", addedAt: 2 }, c: { uid: "c", status: "waiting", addedAt: 3 },
  });
  await fns.cascadeQueueInvites.run({});
  check("поки в b ще йдуть його 30 хв — c не запрошуємо", (await val(`instructors/${I}/queue/${CK}/entries/c/status`)) === "waiting");
  await db.ref(`instructors/${I}/timeslots/${D}/slot2000/offeredTo/b/until`).set(now0 - 1000);
  await fns.cascadeQueueInvites.run({});
  check("усі запрошення прострочені — запрошуємо c", (await val(`instructors/${I}/queue/${CK}/entries/c/status`)) === "offered");

  console.log("── режим черги: розсилка / вручну (раніше завжди запрошувало першого)");
  const openSlot = async (settings) => {
    await db.ref(`instructors/${I}/admin_settings`).update(settings);
    await db.ref(`instructors/${I}/queue/${CK}/entries`).set({ a: { uid: "a", status: "waiting", addedAt: 1 }, b: { uid: "b", status: "waiting", addedAt: 2 } });
    const v = (blocked) => ({ val: () => ({ time: "20:00", available: !blocked, adminBlocked: blocked }), exists: () => true });
    await fns.onAdminSlotOpened.run({ params: { iid: I, date: D, slotId: "slot2000" }, data: { before: v(true), after: v(false) } });
    const e = await val(`instructors/${I}/queue/${CK}/entries`);
    return `${e.a.status}/${e.b.status}`;
  };
  check("автоматично — лише перший", (await openSlot({ queueAutoFifo: true, queueBroadcast: false, queueManual: false })) === "offered/waiting");
  check("розсилка — усі", (await openSlot({ queueAutoFifo: false, queueBroadcast: true })) === "offered/offered");
  check("вручну — нікого", (await openSlot({ queueAutoFifo: false, queueBroadcast: false, queueManual: true })) === "waiting/waiting");
  check("«Пропозиція з черги» вимкнена — нікого", (await openSlot({ queueAutoFifo: true, queueManual: false, autoQueueOffer: { enabled: false } })) === "waiting/waiting");
  await db.ref(`instructors/${I}/admin_settings`).update({ autoQueueOffer: null });

  console.log("── скасоване запрошення і повідомлення про вільний час");
  const inv = { uid: "a", status: "offered", addedAt: 1 }, SL = `instructors/${I}/timeslots/${D}/slot2000`;
  const setInv = async (status) => {
    await db.ref(SL).set({ time: "20:00", available: true, offeredTo: { a: { until: Date.now() + 1200000 } } });
    await db.ref(`instructors/${I}/users/a/queueOffers/${CK}`).set({ date: D, time: "20:00", until: Date.now() + 1200000 });
    await db.ref(`instructors/${I}/queue/${CK}/entries`).set(status ? { a: { ...inv, status } } : null);
  };
  await setInv("offered");
  await fns.onQueueEntryChanged.run(ev({ iid: I, slotKey: CK, uid: "a" }, inv, { ...inv, status: "waiting" }));
  check("запросили ще раз одразу — запрошення лишається", !!(await val(`${SL}/offeredTo/a`)) && !!(await val(`instructors/${I}/users/a/queueOffers/${CK}`)));
  for (const [st, name] of [["waiting", "скасовано майстром"], [null, "видалено з черги"]]) {
    await setInv(st);
    await fns.onQueueEntryChanged.run(ev({ iid: I, slotKey: CK, uid: "a" }, inv, st ? { ...inv, status: st } : null));
    check(`${name} — слот вільний, банера в клієнта немає`, !(await val(`${SL}/offeredTo`)) && !(await val(`instructors/${I}/users/a/queueOffers`)));
  }
  await db.ref(`instructors/${I}/queue/${CK}/entries`).set({ a: { uid: "a", status: "waiting", addedAt: 1 } });
  await require("../src/queueCore").inviteNextInQueue(I, CK);
  check("автозапрошення має час — відлік у «Черзі» працює", (await val(`instructors/${I}/queue/${CK}/entries/a/offeredAt`)) > Date.now() - 60000);
  await db.ref(`instructors/${I}/queue/${CK}`).remove();
  // VIP-слоти майстрів салону: «зараз + 5 год» завжди в межах 48 год
  const vAt = new Date(Date.now() + 5 * 3600000);
  const vD = vAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }), vT = vAt.toLocaleTimeString("en-GB", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit" });
  const vRef = `instructors/${I}/timeslots_m/mV/${vD}/slot${vT.replace(":", "")}`;
  await db.ref(vRef).set({ time: vT, available: true, vipOnly: true });
  await fns.unlockVipSlots.run({});
  check("VIP-слот майстра салону відкривається для всіх", (await val(`${vRef}/vipOnly`)) === false);
  // Черга повідомлень: окремий майстер, у якого зараз полудень, — щоб тихі години не заважали
  const offs = 12 - new Date().getUTCHours(), noonTz = offs === 0 ? "Etc/GMT" : `Etc/GMT${offs > 0 ? "-" : "+"}${Math.abs(offs)}`;
  const F = "instructors/instFq", hold = Date.now() + 900000;
  await db.ref(F).set({
    license: { status: "active", expiresAt: Date.now() + 30 * 86400000, plan: "monthly" }, admin_settings: { timeZone: noonTz },
    studentTokens: { okc: { d: "t1" } }, users: { okc: { profile: { name: "О" } }, blk: { blocked: true } },
    timeslots: { [D]: { slot2000: { time: "20:00", available: true, offeredTo: { a: { until: hold } } } } },
    slotFreedQueue: { k1: { date: D, time: "20:00", sendAfter: 1 } },
  });
  await fns.flushSlotFreedQueue.run({});
  check("слот тримається за запрошеним — усім напишемо пізніше", (await val(`${F}/slotFreedQueue/k1/sendAfter`)) === hold + 60000, JSON.stringify(await val(`${F}/slotFreedQueue`)));
  await db.ref(F).update({ studentTokens: { blk: { d: "t2" } }, slotFreedQueue: { k2: { date: D, time: "20:00", sendAfter: 1 } } });
  await fns.flushSlotFreedQueue.run({});
  check("лише заблокований клієнт — не пишемо, завдання прибрано", !(await val(`${F}/slotFreedQueue`)));
  await db.ref().update({ [F]: null, [`instructors/${I}/timeslots_m/mV`]: null, [SL]: null });

  console.log("── перенесення майстром і зняття неявки");
  const P1 = { uid: "mv", bookingId: "m1", iid: I }, base = { date: D, time: "10:00", durationHours: 1, status: "confirmed", studentName: "М", createdBy: "admin" };
  await db.ref(`instructors/${I}/bookings/mv/m1`).set({ ...base, time: "17:00", studentConfirmed: true });
  await db.ref(`instructors/${I}/sentReminders/mv/m1`).set({ r24: true });
  const trig = (b, a) => fns.onBookingChanged.run({ params: P1, data: { before: { val: () => b, exists: () => !!b }, after: { val: () => a, exists: () => !!a } } });
  await trig({ ...base, studentConfirmed: true }, { ...base, time: "17:00", studentConfirmed: true });
  check("перенесено — нагадування прийде знову, «буду» знято", !(await val(`instructors/${I}/sentReminders/mv/m1`)) && !(await val(`instructors/${I}/bookings/mv/m1/studentConfirmed`)));
  await db.ref(`instructors/${I}/bookings/mv/m1/status`).set("cancelled");
  await db.ref(`instructors/${I}/rescheduleQueue/mv/m1/sendAfter`).set(1);
  await fns.flushRescheduleQueue.run({});
  check("скасований за хвилину запис: про перенесення не пишемо", !(await val(`instructors/${I}/rescheduleQueue/mv/m1`)) && !(await val(`instructors/${I}/notifications/mv`)), JSON.stringify(await val(`instructors/${I}/notifications/mv`)));
  await trig({ ...base, status: "noshow" }, base);
  check("зняття неявки не шле «Запис підтверджено»", !(await val(`instructors/${I}/notifications/mv`)));
  await trig({ ...base, status: "pending" }, base);
  check("звичайне підтвердження — пише", !!(await val(`instructors/${I}/notifications/mv`)));

  console.log("── картка майстра зливається з акаунтом клієнта");
  const pk = { p1: { name: "10 візитів", total: 10 } };
  await db.ref(`instructors/${I}`).update({ "users/-Ocard": { name: "Оля", phone: "+380501112233", discount: 50, packages: pk, profile: { name: "Оля" } }, "studentColors/-Ocard": "#ff0000", "invites/tok1": { studentKey: "-Ocard" }, "users/newu": { profile: { name: "Ольга", inviteToken: "tok1" } }, "users/real": { profile: { name: "Р" }, discount: 99 }, "invites/tok2": { studentKey: "real" } });
  const bk = (o) => ({ date: D, durationHours: 1, status: "confirmed", createdBy: "admin", studentName: "Оля", ...o });
  const yest = new Date(Date.now() - 3 * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  const card = { fut: bk({ time: "15:00", masterId: "mA", packageId: "p1" }), grp: bk({ time: "17:00", groupKey: "g", serviceId: "sg" }), canc: bk({ time: "16:00", status: "cancelled", cancelledBy: "admin" }), past: bk({ time: "15:00", date: yest }) };
  await db.ref(`instructors/${I}`).update({ "bookings/-Ocard": card, [`groupSeats/${D}/1700`]: { serviceId: "sg", capacity: 3, count: 2, seats: { grp: "-Ocard", other: "x" } }, "sentReminders/-Ocard/fut": { r24: true }, [`remind_idx/${D}/-Ocard/fut`]: true, [`timeslots_m/mA/${D}/slot1500`]: { time: "15:00", available: false } });
  const reg = (uid, profile) => fns.onNewStudentRegistered.run({ params: { iid: I, uid }, data: { val: () => profile } });
  await reg("-Ocard", { name: "Оля" });
  check("правка картки майстром — не реєстрація", !!(await val(`instructors/${I}/users/-Ocard`)) && !(await val(`instructors/${I}/chats/-Ocard`)));
  await reg("newu", { name: "Ольга", inviteToken: "tok1" });
  const nu = await val(`instructors/${I}/users/newu`);
  check("пакет, знижка й колір перейшли, картка прибрана", nu?.discount === 50 && nu.packages?.p1?.total === 10 && (await val(`instructors/${I}/studentColors/newu`)) === "#ff0000" && !(await val(`instructors/${I}/users/-Ocard`)), JSON.stringify(nu));
  const mv = (await val(`instructors/${I}/bookings/newu`)) || {}, mvOld = (await val(`instructors/${I}/bookings/-Ocard`)) || {};
  check("майбутні записи перейшли, скасовані й минулі — ні", Object.keys(mv).sort().join() === "fut,grp" && Object.keys(mvOld).sort().join() === "canc,past" && mv.fut.time === "15:00" && mv.fut.packageId === "p1", JSON.stringify([mv, mvOld]));
  const mvSeats = await val(`instructors/${I}/groupSeats/${D}/1700`);
  check("місце в групі тепер клієнта, кількість та сама", mvSeats.seats.grp === "newu" && mvSeats.seats.other === "x" && mvSeats.count === 2);
  // Тригери, які база запустить після перенесення: видалення зі старої картки і поява в клієнта
  const slotBefore = JSON.stringify(await val(`instructors/${I}/timeslots_m/mA/${D}`));
  await fns.onBookingChanged.run(ev({ iid: I, uid: "newu", bookingId: "fut" }, null, mv.fut));
  await fns.onBookingChanged.run(ev({ iid: I, uid: "-Ocard", bookingId: "fut" }, card.fut, null));
  check("без сповіщення «Запис заплановано», слоти й пакет без змін", !(await val(`instructors/${I}/notifications/newu`)) && slotBefore === JSON.stringify(await val(`instructors/${I}/timeslots_m/mA/${D}`)) && !(await val(`instructors/${I}/users/newu/packages/p1/uses`)));
  const ri = (await val(`instructors/${I}/remind_idx/${D}`)) || {};
  check("нагадування прийде клієнту", ri.newu?.fut === true && !ri["-Ocard"] && !(await val(`instructors/${I}/sentReminders/-Ocard`)) && (await val(`instructors/${I}/activeStudents/newu`)) === true, JSON.stringify(ri));
  check("майстер салону бачить чат клієнта", (await val(`instructors/${I}/masterClients/mA/newu`)) === true);
  await fns.onBookingChanged.run(ev({ iid: I, uid: "newu", bookingId: "copy" }, null, { ...mv.fut, masterId: null, packageId: null, time: "19:00" }));
  check("копія такого запису — новий запис, зі сповіщенням", !!(await val(`instructors/${I}/notifications/newu`)));
  await fns.onBookingChanged.run(ev({ iid: I, uid: "newu", bookingId: "fut" }, mv.fut, { ...mv.fut, status: "cancelled", cancelledBy: "student" }));
  check("клієнт скасував перенесений запис — слот вільний", (await val(`instructors/${I}/timeslots_m/mA/${D}/slot1500/available`)) === true);
  await reg("newu", { name: "Ольга", inviteToken: "tok2" });
  check("чужий зареєстрований акаунт не зливається", !!(await val(`instructors/${I}/users/real`)));

  console.log("── відгук лише після візиту (guardStudentReview)");
  const snap = async (p) => db.ref(p).get();
  const pastD = new Date(Date.now() - 2 * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  await db.ref(`instructors/${I}/bookings/rv`).set({ fut: { date: D, time: "10:00", durationHours: 1, status: "confirmed" }, old: { date: pastD, time: "10:00", durationHours: 1, status: "confirmed" } });
  await db.ref(`instructors/${I}/reviews/rv`).set({ fut: { rating: 5, createdAt: 1, status: "approved" }, old: { rating: 5, createdAt: 1, status: "approved" }, gone: { rating: 4, createdAt: 1, status: "approved" } });
  for (const rid of ["fut", "old", "gone"]) await fns.guardStudentReview.run({ params: { iid: I, uid: "rv", rid }, data: { after: await snap(`instructors/${I}/reviews/rv/${rid}`) } });
  check("відгук до майбутнього запису прибрано", !(await val(`instructors/${I}/reviews/rv/fut`)));
  check("відгук після візиту лишається", !!(await val(`instructors/${I}/reviews/rv/old`)));
  check("запис в архіві (немає в bookings) — відгук не чіпаємо", !!(await val(`instructors/${I}/reviews/rv/gone`)));

  console.log("── ліміт адрес на акаунт (limitSlugs/limitSalons)");
  await db.ref("slugs").set({ "sq-1": { iid: "sq" }, "sq-2": { iid: "sq" }, "sq-3": { iid: "sq" }, "ok-1": { iid: "ok" } });
  await fns.limitSlugs.run({ params: { slug: "sq-3" }, data: await snap("slugs/sq-3") });
  check("3 адреси — у межах ліміту", !!(await val("slugs/sq-3")));
  await db.ref("slugs/sq-4").set({ iid: "sq" });
  await fns.limitSlugs.run({ params: { slug: "sq-4" }, data: await snap("slugs/sq-4") });
  check("4-та адреса — прибрано, інші й чужі лишились", !(await val("slugs/sq-4")) && !!(await val("slugs/sq-1")) && !!(await val("slugs/ok-1")));
  await db.ref("salons").set({ s1: { ownerIid: "so", name: "1" }, s2: { ownerIid: "so", name: "2" }, s3: { ownerIid: "so", name: "3" }, s4: { ownerIid: "so", name: "4" }, s5: { ownerIid: "so", name: "5" }, s6: { ownerIid: "so", name: "6" } });
  await fns.limitSalons.run({ params: { slug: "s6" }, data: await snap("salons/s6") });
  check("6-й салон власника — прибрано", !(await val("salons/s6")) && !!(await val("salons/s5")));

  console.log("── флуд у чаті: понад 30 повідомлень за 10 хв не зберігаються");
  await db.ref(`instructors/${I}/rate/fl`).set(null);
  for (let i = 0; i < 31; i++) {
    const p = `instructors/${I}/chats/fl/m${String(i).padStart(2, "0")}`;
    await db.ref(p).set({ from: "student", text: `msg ${i}`, ts: Date.now() });
    await db.ref(`instructors/${I}/chatMeta/fl/unreadForAdmin`).set(i + 1);
    await fns.onStudentMessage.run({ params: { iid: I, uid: "fl", msgId: p.split("/").pop() }, data: await snap(p) });
  }
  const kept = Object.keys((await val(`instructors/${I}/chats/fl`)) || {});
  check("30 збережено, 31-ше видалено", kept.length === 30 && !kept.includes("m30"), `kept=${kept.length}`);

  check("лічильник непрочитаних без видаленого", (await val(`instructors/${I}/chatMeta/fl/unreadForAdmin`)) === 30);

  console.log("── перенесення клієнтом: борг, мітка й ручна ціна переходять на новий запис");
  const D2 = new Date(Date.now() + 4 * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  const bk0 = { studentName: "Борг", phone: "+380671112233", serviceId: "s1", durationHours: 1, status: "pending" };
  await db.ref(`instructors/${I}/bookings/dbt`).set({
    o1: { ...bk0, date: D, time: "08:00", status: "cancelled", cancelledBy: "reschedule", debtAmount: 200, tag: "debt", tagManual: true, manualPrice: 300 },
    n1: { ...bk0, date: D2, time: "08:00", rescheduledFrom: `${D} 08:00` },
  });
  await fns.onBookingChanged.run(ev({ iid: I, uid: "dbt", bookingId: "n1" }, null, await val(`instructors/${I}/bookings/dbt/n1`)));
  const moved = await val(`instructors/${I}/bookings/dbt`);
  check("новий запис має борг, мітку й ціну", moved.n1.debtAmount === 200 && moved.n1.tag === "debt" && moved.n1.manualPrice === 300, JSON.stringify(moved.n1));
  check("на старому записі боргу вже немає", moved.o1.debtAmount == null);

  console.log("── пакет: скасування заднім числом візит не повертає");
  const PD = new Date(Date.now() - 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  await db.ref(`instructors/${I}/users/pk/packages/p1`).set({ name: "П", total: 5, uses: { past: 1, fut: 1 } });
  for (const [id, date] of [["past", PD], ["fut", D]]) {
    const b = { ...bk0, date, time: "10:00", packageId: "p1", packageUsed: true, packageUseKey: id };
    await fns.onBookingChanged.run(ev({ iid: I, uid: "pk", bookingId: id }, b, { ...b, status: "cancelled", cancelledBy: "student" }));
  }
  const uses = (await val(`instructors/${I}/users/pk/packages/p1/uses`)) || {};
  check("минулий візит лишився використаним, майбутній повернуто", !!uses.past && !uses.fut, JSON.stringify(uses));

  console.log("── ліцензія: дзеркало тарифу й ліміт майстрів");
  await db.ref("instructors/lic").set({ license: { status: "active", tier: "salon", plan: "monthly", expiresAt: Date.now() + 20 * 86400000 }, plan: { suspended: true } });
  await fns.checkLicenseExpiry.run({});
  const mir = await val("instructors/lic/plan");
  check("застаріле «призупинено» виправлено", mir?.tier === "salon" && !mir.suspended, JSON.stringify(mir));
  await db.ref("instructors/lic/license/expiresAt").set(Date.now() - 3 * 86400000);
  await fns.checkLicenseExpiry.run({});
  check("прострочену — у режим читання", (await val("instructors/lic/license/status")) === "suspended");
  await db.ref("instructors/lic/license").update({ status: "active", expiresAt: Date.now() + 86400000 * 20 });
  const st = { lic: { role: "owner", joinedAt: 1 } };
  for (let i = 1; i <= 3; i++) st[`m${i}`] = { role: "master", joinedAt: i + 1 };
  st.zA = { role: "master", joinedAt: 50 }; st.zB = { role: "master", joinedAt: 40 };
  await db.ref("instructors/lic/staff").set(st); // власник + 3 + двоє нових = 6 із 5
  for (const m of ["zA", "zB"]) await fns.enforceMastersLimit.run({ params: { iid: "lic", mid: m }, data: { val: () => st[m] } });
  const after = (await val("instructors/lic/staff")) || {};
  check("двоє на одне місце — лишається перший", !!after.zB && !after.zA, Object.keys(after).join());

  console.log("── пізнє скасування клієнтом (повз застосунок)");
  {
    const kyiv = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
    await db.ref("instructors/lc").set({ admin_settings: { bookCutoffHours: 3 } });
    const mk = (id, ms) => ({ id, ...kyiv(ms), durationHours: 1, status: "confirmed" });
    const soon = mk("soon", Date.now() + 3600000), far = mk("far", Date.now() + 5 * 3600000);
    for (const b of [soon, far]) {
      await db.ref(`instructors/lc/bookings/u1/${b.id}`).set({ ...b, status: "cancelled", cancelledBy: "student", cancelledAt: Date.now() });
      await fns.onBookingChanged.run(ev({ iid: "lc", uid: "u1", bookingId: b.id }, b, { ...b, status: "cancelled", cancelledBy: "student", cancelledAt: Date.now() }));
    }
    check("за 1 год при межі 3 год — позначено пізнім", (await val("instructors/lc/bookings/u1/soon/lateCancel")) === true);
    check("за 5 год — без позначки", !(await val("instructors/lc/bookings/u1/far/lateCancel")));
    // Підроблений cancelledAt (ніби скасували вчора) позначку не знімає
    const run = async (id, b, patch) => { const a = { ...b, ...patch }; await db.ref(`instructors/lc/bookings/u1/${id}`).set(a); await fns.onBookingChanged.run(ev({ iid: "lc", uid: "u1", bookingId: id }, b, a)); };
    const s2 = mk("s2", Date.now() + 3600000);
    await run("s2", s2, { status: "cancelled", cancelledBy: "student", cancelledAt: Date.now() - 86400000 });
    check("підроблений cancelledAt — все одно пізнє", (await val("instructors/lc/bookings/u1/s2/lateCancel")) === true);
    // «Перенесення» без нового запису — це скасування
    const s3 = mk("s3", Date.now() + 90 * 60000);
    await run("s3", s3, { status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() });
    const r3 = await val("instructors/lc/bookings/u1/s3");
    check("фальшиве перенесення — скасування клієнтом, пізнє", r3.cancelledBy === "student" && r3.lateCancel === true, JSON.stringify(r3));
    // Справжнє перенесення лишається перенесенням
    const s4 = mk("s4", Date.now() + 100 * 60000);
    await db.ref("instructors/lc/bookings/u1/n4").set({ ...mk("n4", Date.now() + 50 * 3600000), rescheduledFrom: `${s4.date} ${s4.time}` });
    await run("s4", s4, { status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() });
    const r4 = await val("instructors/lc/bookings/u1/s4");
    check("справжнє перенесення не змінено", r4.cancelledBy === "reschedule" && !r4.lateCancel);
    // Стара версія застосунку: спершу зняла старий запис, новий створила трохи згодом
    const s6 = mk("s6", Date.now() + 110 * 60000);
    setTimeout(() => db.ref("instructors/lc/bookings/u1/n6").set({ ...mk("n6", Date.now() + 60 * 3600000), rescheduledFrom: `${s6.date} ${s6.time}` }), 100);
    await run("s6", s6, { status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() });
    check("новий запис з'явився за мить — це перенесення", (await val("instructors/lc/bookings/u1/s6/cancelledBy")) === "reschedule");
    // cancelledBy без статусу слот чинного запису не звільняє
    const s5 = mk("s5", Date.now() + 30 * 3600000), sl = `instructors/lc/timeslots/${s5.date}/slot${s5.time.replace(":", "")}`;
    await db.ref(sl).set({ time: s5.time, available: false, bookedBy: "u1" });
    await run("s5", s5, { cancelledBy: "student" });
    check("cancelledBy без status — слот лишається зайнятим", (await val(sl))?.available === false);
  }

  console.log("── межа «за N годин»: запрошений із черги й перенесення не відхиляються");
  {
    const kyiv = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
    await db.ref("instructors/ct").set({ admin_settings: { bookCutoffHours: 3 }, license: { status: "active", expiresAt: Date.now() + 9e9 } });
    const near = { ...kyiv(Date.now() + 3600000), durationHours: 1, status: "pending", studentName: "Q" };
    const create = async (uid, id, b) => { await db.ref(`instructors/ct/bookings/${uid}/${id}`).set(b); await fns.onBookingChanged.run(ev({ iid: "ct", uid, bookingId: id }, null, b)); return val(`instructors/ct/bookings/${uid}/${id}/status`); };
    check("без запрошення — відхилено", (await create("c1", "b1", near)) === "cancelled");
    await db.ref("instructors/ct/timeslots").set(null);
    await db.ref(`instructors/ct/queue/${near.date}_${near.time}/entries/c2`).set({ uid: "c2", status: "waiting", addedAt: 1 });
    check("лише чекає в черзі — відхилено", (await create("c2", "b2", near)) === "cancelled");
    await db.ref("instructors/ct/timeslots").set(null);
    await db.ref(`instructors/ct/queue/${near.date}_${near.time}/entries/c3`).set({ uid: "c3", status: "offered", addedAt: 1, offeredAt: Date.now() });
    check("запрошений із черги — записано", (await create("c3", "b3", near)) === "pending");
    await db.ref("instructors/ct/timeslots").set(null);
    await db.ref(`instructors/ct/queue/mB~${near.date}_${near.time}/entries/c4`).set({ uid: "c4", status: "offered", addedAt: 1, offeredAt: Date.now() });
    check("запрошений із черги майстра салону — записано", (await create("c4", "b4", { ...near, masterId: "mB" })) === "pending");
    const old = { ...kyiv(Date.now() + 40 * 3600000), durationHours: 1, status: "confirmed" };
    await db.ref("instructors/ct/bookings/c5/o5").set(old);
    check("перенесення — записано", (await create("c5", "b5", { ...near, time: near.time, rescheduledFrom: `${old.date} ${old.time}`, masterId: "mC" })) === "pending");
  }

  console.log(failed ? `${failed} FAILED` : "ALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
