// Запуск: bash tests/flows/run.sh  (потрібні firebase-tools, Java і клонований DrivePad-Client поруч або CLIENT_DIR=...)
// Наскрізний тест записів/скасувань/переносів: РЕАЛЬНИЙ клієнтський db.js (бандл) + РЕАЛЬНІ правила БД
// + серверна onBookingChanged (виклик вручну після кожної зміни запису) на емуляторах Database+Auth.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const DRIVEPAD = resolve(HERE, "../..");
import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from "firebase/auth";
import { getDatabase, connectDatabaseEmulator, ref, update, get } from "firebase/database";

process.env.GCLOUD_PROJECT = "demo-flow";
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: "demo-flow", databaseURL: "http://127.0.0.1:9000/?ns=demo-flow-default-rtdb" });
process.env.FIREBASE_DATABASE_EMULATOR_HOST = "127.0.0.1:9000";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
const req = createRequire(resolve(DRIVEPAD, "functions/index.js"));
const admin = req("firebase-admin");
const fns = req(resolve(DRIVEPAD, "functions/index.js"));
const C = await import("./client.bundle.mjs");
const adb = admin.database();

let failed = 0;
const check = (name, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`); };

// ── користувачі (Auth-емулятор)
const mkUser = async (auth, email) => { try { return (await createUserWithEmailAndPassword(auth, email, "pass123456")).user.uid; } catch { return (await signInWithEmailAndPassword(auth, email, "pass123456")).user.uid; } };
const instApp = initializeApp({ apiKey: "x", projectId: "demo-flow", databaseURL: "https://demo-flow-default-rtdb.firebaseio.com" }, "inst");
const instAuth = getAuth(instApp); connectAuthEmulator(instAuth, "http://127.0.0.1:9099", { disableWarnings: true });
const instDb = getDatabase(instApp); connectDatabaseEmulator(instDb, "127.0.0.1", 9000);
const IID = await mkUser(instAuth, "inst@t.dev");
const UA = await mkUser(C.auth, "a@t.dev");
const UB = await mkUser(C.auth, "b@t.dev");
const loginAs = async (email) => { await signInWithEmailAndPassword(C.auth, email, "pass123456"); await new Promise((r) => setTimeout(r, 1000)); }; // RTDB-з'єднання перевіряється під новим токеном асинхронно

// ── дані
const pad = (n) => String(n).padStart(2, "0");
const dateIn = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const D1 = dateIn(7), D2 = dateIn(8), D3 = dateIn(9);
const grid = (step) => { const o = {}; for (let m = 9 * 60; m < 14 * 60; m += step) o[`slot${pad(m / 60 | 0)}${pad(m % 60)}`] = { time: `${pad(m / 60 | 0)}:${pad(m % 60)}`, available: true }; return o; };
const seedDays = async () => {
  await adb.ref(`instructors/${IID}/timeslots`).set({ [D1]: grid(30), [D2]: grid(60), [D3]: grid(30) });
  await adb.ref(`instructors/${IID}/bookings`).set(null);
};
const seed = async () => {
  await adb.ref("/").set({ instructors: { [IID]: {
    license: { status: "active", expiresAt: Date.now() + 30 * 86400000 },
    admin_settings: { profile: { name: "I" } },
    users: { [UA]: { profile: { name: "A", phone: "1" } }, [UB]: { profile: { name: "B", phone: "2" } } },
  } } });
  await seedDays();
};
const day = async (d) => { const v = (await adb.ref(`instructors/${IID}/timeslots/${d}`).get()).val() || {}; return v; };
const clean = (v) => Object.fromEntries(Object.entries(v).map(([k, s]) => { const { lastChangedBy, lastChangedAt, ...r } = s; return [k, r]; }));
const show = (v) => Object.entries(v).filter(([, s]) => s.available === false || s.bookedBy || s.phantom).map(([k, s]) => `${k.slice(4)}:${s.available === false ? "X" : "."}${s.phantom ? "P" : ""}${s.bookedBy ? "<" + (s.bookedBy === UA ? "A" : s.bookedBy === UB ? "B" : "?") : ""}`).join(" ") || "(all free)";
const bk = async (uid, id) => (await adb.ref(`instructors/${IID}/bookings/${uid}/${id}`).get()).val();
let keepRate = false; // антиспам-лічильник (rate/{uid}) скидаємо перед кожним викликом, крім тесту самого ліміту
const fire = async (uid, id, before, after) => { if (!keepRate) await adb.ref(`instructors/${IID}/rate`).remove(); await fns.onBookingChanged.run({ data: { before: { val: () => before }, after: { val: () => after } }, params: { iid: IID, uid, bookingId: id } }); };
// дія над записом + спрацювання серверного тригера, як у проді
const act = async (uid, id, fn) => { const before = await bk(uid, id); const r = await fn(); const after = await bk(uid, id); await fire(uid, id, before, after); return r; };

console.log("admin ns:", adb.ref().toString());
C.setCurrentTenant(IID, "t");
const book = async (uid, date, time, hours, extra = {}) => {
  const ok = await C.claimSlot(date, time, hours, 30);
  if (!ok) return null;
  const key = await C.createBooking(uid, { date, time, serviceType: "private", serviceName: "Приватний", durationHours: hours, price: 600 * hours, studentName: "X", phone: "1", ...extra });
  await fire(uid, key, null, await bk(uid, key));
  return key;
};

// ── репліка адмін-логіки з DrivePad/src/App.jsx (blockSlots / freeSlots / скасування / перенесення)
const adminCtx = async (d) => { const dd = await day(d); return new Set(Object.entries(dd).filter(([, s]) => !s.phantom).map(([, s]) => s.time)); };
const aBlock = (upd, date, startMin, durMin, exists, onlyExisting = false) => {
  for (let cur = startMin; cur < startMin + durMin; cur += 30) {
    const t = `${pad(cur / 60 | 0)}:${pad(cur % 60)}`; if (onlyExisting && !exists.has(t)) continue;
    const key = `timeslots/${date}/slot${pad(cur / 60 | 0)}${pad(cur % 60)}`;
    if (!exists.has(t)) upd[`${key}/phantom`] = true;
    upd[`${key}/available`] = false; upd[`${key}/time`] = t; upd[`${key}/lastChangedBy`] = "admin";
    if (!process.env.STALE) upd[`${key}/bookedBy`] = null; // виправлення: адмін не лишає чужий bookedBy
  }
};
const aFree = (upd, date, startMin, durMin, exists) => {
  for (let cur = startMin; cur < startMin + durMin; cur += 30) {
    const t = `${pad(cur / 60 | 0)}:${pad(cur % 60)}`; const key = `timeslots/${date}/slot${pad(cur / 60 | 0)}${pad(cur % 60)}`;
    if (exists.has(t)) { upd[`${key}/available`] = true; if (!process.env.STALE) upd[`${key}/bookedBy`] = null; upd[`${key}/lastChangedBy`] = "admin"; } else upd[key] = null;
  }
};
await signInWithEmailAndPassword(instAuth, "inst@t.dev", "pass123456");
const mm = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

(async () => {
  await seed();
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const pristine = clean(await day(D1));

  console.log("── 1. Запис клієнта (1 год, сітка 30 хв)");
  const bA = await book(UA, D1, "10:00", 1);
  let d = clean(await day(D1));
  check("запис створено, статус pending, ціна збережена", (await bk(UA, bA))?.status === "pending" && (await bk(UA, bA))?.price === 600);
  console.log("   слоти:", show(d));
  check("зайняті рівно 10:00 і 10:30, власник = клієнт A", d.slot1000.available === false && d.slot1030.available === false && d.slot1000.bookedBy === UA && d.slot1030.bookedBy === UA && d.slot0930.available && d.slot1100.available);
  check("activeStudents виставлено сервером", (await adb.ref(`instructors/${IID}/activeStudents/${UA}`).get()).val() === true);

  console.log("── 2. Другий клієнт на перекриття 09:30–10:30");
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  const okB = await C.claimSlot(D1, "09:30", 1, 30);
  d = clean(await day(D1));
  check("claimSlot відмовлено (10:00 зайнято)", okB === false);
  check("компенсація: 09:30 знову вільний без сліду bookedBy", d.slot0930.available === true && !d.slot0930.bookedBy && JSON.stringify(d.slot0930) === JSON.stringify(pristine.slot0930), JSON.stringify(d.slot0930));
  check("слоти A не зачеплено", d.slot1000.bookedBy === UA && d.slot1030.available === false);

  console.log("── 3. Скасування клієнтом");
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  await act(UA, bA, () => C.cancelBooking(UA, bA));
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("запис cancelled/student", (await bk(UA, bA)).status === "cancelled" && (await bk(UA, bA)).cancelledBy === "student");
  check("день повернувся РІВНО до початкового (без bookedBy/phantom)", JSON.stringify(d) === JSON.stringify(pristine), JSON.stringify(d));

  console.log("── 4. Phantom-слот (сітка 60 хв, запис на 1 год → :30 створюється як phantom)");
  const pr2 = clean(await day(D2));
  const bP = await book(UA, D2, "10:00", 1);
  d = clean(await day(D2));
  console.log("   слоти:", show(d));
  check("створено phantom 10:30, 10:00 зайнято", d.slot1030?.phantom === true && d.slot1030.available === false && d.slot1000.available === false);
  await act(UA, bP, () => C.cancelBooking(UA, bP));
  d = clean(await day(D2));
  check("після скасування phantom видалено, день як був", JSON.stringify(d) === JSON.stringify(pr2), JSON.stringify(d));

  console.log("── 5. Перенесення запису клієнтом (claim нового → новий запис → cancel старого)");
  const b1 = await book(UA, D1, "10:00", 1);
  // як BookingsTab (з v25.12.2): 1) claimSlot новий 2) createBooking(rescheduledFrom) 3) cancelBooking(isReschedule)
  const okNew = await C.claimSlot(D1, "12:00", 1, 30);
  const b2 = await C.createBooking(UA, { date: D1, time: "12:00", serviceType: "private", durationHours: 1, price: 600, studentName: "X", phone: "1", rescheduledFrom: `${D1} 10:00` });
  await fire(UA, b2, null, await bk(UA, b2));
  await act(UA, b1, () => C.cancelBooking(UA, b1, { isReschedule: true }));
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("новий час зайнято клієнтом A", okNew && d.slot1200.available === false && d.slot1230.available === false && d.slot1200.bookedBy === UA);
  check("старий час 10:00–10:30 звільнено", d.slot1000.available === true && d.slot1030.available === true && !d.slot1000.bookedBy);
  check("старий запис cancelled/reschedule, новий pending з rescheduledFrom", (await bk(UA, b1)).cancelledBy === "reschedule" && (await bk(UA, b2)).rescheduledFrom === `${D1} 10:00`);
  // перенос на перекриття — має відмовити, а не зламати
  const okOverlap = await C.claimSlot(D1, "12:30", 1, 30);
  check("перенос на перекриття власного запису відхиляється, слоти не псуються", okOverlap === false && clean(await day(D1)).slot1200.bookedBy === UA && clean(await day(D1)).slot1300.available === true);

  console.log("── 6. Скасування адміном");
  await act(UA, b2, async () => {
    const ex = await adminCtx(D1); const upd = {};
    aFree(upd, D1, mm("12:00"), 60, ex);
    upd[`instructors/${IID}/bookings/${UA}/${b2}/status`] = "cancelled"; upd[`instructors/${IID}/bookings/${UA}/${b2}/cancelledBy`] = "admin"; upd[`instructors/${IID}/bookings/${UA}/${b2}/cancelledAt`] = Date.now();
    const rel = {}; for (const [k, v] of Object.entries(upd)) rel[k.startsWith("instructors/") ? k.slice(`instructors/${IID}/`.length) : k] = v;
    await update(ref(instDb, `instructors/${IID}`), rel);
  });
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("слоти 12:00–12:30 вільні, bookedBy знято", d.slot1200.available === true && d.slot1230.available === true && !d.slot1200.bookedBy && !d.slot1230.bookedBy, JSON.stringify([d.slot1200, d.slot1230]));
  check("сервер на admin-cancel не звільнив чужого", JSON.stringify(d) === JSON.stringify(pristine), JSON.stringify(d));

  console.log("── 7. Перенос запису адміном (drag: звільнити старе + блок нового + поля запису)");
  const b3 = await book(UA, D1, "10:00", 1);
  await act(UA, b3, async () => {
    const ex = await adminCtx(D1); const upd = {};
    aFree(upd, D1, mm("10:00"), 60, ex); aBlock(upd, D1, mm("13:00"), 60, ex, true);
    upd[`bookings/${UA}/${b3}/date`] = D1; upd[`bookings/${UA}/${b3}/time`] = "13:00"; upd[`bookings/${UA}/${b3}/startMin`] = mm("13:00"); upd[`bookings/${UA}/${b3}/rescheduledAt`] = Date.now();
    await update(ref(instDb, `instructors/${IID}`), upd);
  });
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("старе місце 10:00–10:30 вільне", d.slot1000.available === true && d.slot1030.available === true && !d.slot1000.bookedBy);
  check("нове місце 13:00–13:30 зайняте", d.slot1300.available === false && d.slot1330.available === false);
  console.log("   → перенос в інший день (D3)");
  await act(UA, b3, async () => {
    const ex1 = await adminCtx(D1), ex3 = await adminCtx(D3); const upd = {};
    aFree(upd, D1, mm("13:00"), 60, ex1); aBlock(upd, D3, mm("09:00"), 60, ex3, true);
    upd[`bookings/${UA}/${b3}/date`] = D3; upd[`bookings/${UA}/${b3}/time`] = "09:00"; upd[`bookings/${UA}/${b3}/rescheduledAt`] = Date.now();
    await update(ref(instDb, `instructors/${IID}`), upd);
  });
  const d1 = clean(await day(D1)), d3 = clean(await day(D3));
  console.log("   D1:", show(d1), "| D3:", show(d3));
  check("D1 повністю вільний, D3 09:00–09:30 зайнято", JSON.stringify(d1) === JSON.stringify(pristine) && d3.slot0900.available === false && d3.slot0930.available === false);

  console.log("── 8. Атака: клієнт A намагається звільнити слот, зайнятий адміном/іншим після його запису");
  await seedDays();
  const b4 = await book(UA, D1, "11:00", 1);
  // адмін скасовує запис A і одразу ставить свій запис у цей час
  await act(UA, b4, async () => {
    const ex = await adminCtx(D1); const upd = {};
    aFree(upd, D1, mm("11:00"), 60, ex);
    upd[`bookings/${UA}/${b4}/status`] = "cancelled"; upd[`bookings/${UA}/${b4}/cancelledBy`] = "admin";
    await update(ref(instDb, `instructors/${IID}`), upd);
  });
  { const ex = await adminCtx(D1); const upd = {}; aBlock(upd, D1, mm("11:00"), 60, ex); await update(ref(instDb, `instructors/${IID}`), upd); }
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  let denied = false;
  const dbS = C.db; // студентський db
  try { await update(ref(dbS, `instructors/${IID}/timeslots/${D1}/slot1100`), { available: true, bookedBy: null }); } catch { denied = true; }
  check("A не може звільнити слот, який тепер займає адмін (немає лишку bookedBy)", denied === true && (clean(await day(D1))).slot1100.available === false);

  console.log("── 9. Старий слот БЕЗ bookedBy (бронь до цієї версії)");
  await seedDays();
  await adb.ref(`instructors/${IID}/timeslots/${D1}`).update({ "slot1000/available": false, "slot1030/available": false });
  const bL = C.createBooking ? await C.createBooking(UA, { date: D1, time: "10:00", serviceType: "private", durationHours: 1, price: 600, studentName: "X", phone: "1" }) : null;
  await fire(UA, bL, null, await bk(UA, bL));
  await act(UA, bL, () => C.cancelBooking(UA, bL));
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("скасування старого запису: сервер звільняє слоти (клієнт не може — немає bookedBy)", d.slot1000.available === true && d.slot1030.available === true, JSON.stringify([d.slot1000, d.slot1030]));
  await adb.ref(`instructors/${IID}/timeslots/${D1}`).update({ "slot1000/available": false, "slot1030/available": false });
  const bL2 = await C.createBooking(UA, { date: D1, time: "10:00", serviceType: "private", durationHours: 1, price: 600, studentName: "X", phone: "1" });
  await fire(UA, bL2, null, await bk(UA, bL2));
  const okN = await C.claimSlot(D1, "12:00", 1, 30);
  const b5 = await C.createBooking(UA, { date: D1, time: "12:00", serviceType: "private", durationHours: 1, price: 600, studentName: "X", phone: "1", rescheduledFrom: `${D1} 10:00` });
  await fire(UA, b5, null, await bk(UA, b5));
  await act(UA, bL2, () => C.cancelBooking(UA, bL2, { isReschedule: true }));
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("ПЕРЕНОС старого запису (без bookedBy): старе місце звільняється", okN && d.slot1000.available === true && d.slot1030.available === true, `старе місце лишилось зайнятим: ${show(d)}`);

  console.log("── 10. Клієнт скасовує запис, який адмін раніше переніс");
  await seedDays();
  const b6 = await book(UA, D1, "10:00", 1);
  await act(UA, b6, async () => {
    const ex = await adminCtx(D1); const upd = {};
    aFree(upd, D1, mm("10:00"), 60, ex); aBlock(upd, D1, mm("13:00"), 60, ex, true);
    upd[`bookings/${UA}/${b6}/date`] = D1; upd[`bookings/${UA}/${b6}/time`] = "13:00";
    await update(ref(instDb, `instructors/${IID}`), upd);
  });
  let threw = false;
  try { await act(UA, b6, () => C.cancelBooking(UA, b6)); } catch { threw = true; }
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("cancelBooking не кидає помилку клієнту, день як був (сервер звільнив нове місце)", !threw && JSON.stringify(d) === JSON.stringify(pristine), JSON.stringify([threw, show(d)]));

  console.log("── 11. «Накладка»: A створює запис на час, зайнятий B, і скасовує його");
  await seedDays();
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  const bB = await book(UB, D1, "10:00", 1);
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const bOver = await C.createBooking(UA, { date: D1, time: "10:00", serviceType: "private", durationHours: 1, price: 1, studentName: "X", phone: "1" }); // без claimSlot
  await fire(UA, bOver, null, await bk(UA, bOver));
  await act(UA, bOver, () => C.cancelBooking(UA, bOver));
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("слоти B лишились зайнятими (скасування накладки їх не звільнило)", d.slot1000.available === false && d.slot1030.available === false && d.slot1000.bookedBy === UB, show(d));
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  await act(UB, bB, () => C.cancelBooking(UB, bB));
  check("B скасовує свій запис — слоти звільнено", clean(await day(D1)).slot1000.available === true);

  console.log("── 12. Допуслуги і перерва після запису");
  const bookBuf = async (uid, date, time, hours, buffer, extra = {}) => {
    const ok = await C.claimSlot(date, time, hours, 30, buffer);
    if (!ok) return null;
    const key = await C.createBooking(uid, { date, time, serviceType: "private", serviceName: "Манікюр", durationHours: hours, price: 900, studentName: "X", phone: "1", bufferMin: buffer || undefined, ...extra });
    await fire(uid, key, null, await bk(uid, key));
    return key;
  };
  await seedDays();
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const bBuf = await bookBuf(UA, D1, "10:00", 1.25, 30, { addons: [{ id: "a1", name: "Покриття", price: 150, minutes: 15 }], addonsPrice: 150 });
  d = clean(await day(D1));
  console.log("   слоти:", show(d));
  check("запис з допуслугою (1 год 15 хв) + перерва 30 хв створено, поля збережено", !!bBuf && (await bk(UA, bBuf))?.bufferMin === 30 && (await bk(UA, bBuf))?.addons?.[0]?.name === "Покриття" && (await bk(UA, bBuf))?.addonsPrice === 150);
  check("зайняті 10:00–11:00 (запис+допуслуга) і 11:30 (перерва), 12:00 вільний", [d.slot1000, d.slot1030, d.slot1100, d.slot1130].every((x) => x.available === false) && d.slot1200.available === true);
  await act(UA, bBuf, () => C.cancelBooking(UA, bBuf));
  check("скасування клієнтом звільняє і перерву — день як був", JSON.stringify(clean(await day(D1))) === JSON.stringify(pristine), JSON.stringify(show(clean(await day(D1)))));

  console.log("── 12б. Слот у перерві закритий майстром — не чіпаємо ні при записі, ні при скасуванні");
  await seedDays();
  await adb.ref(`instructors/${IID}/timeslots/${D1}/slot1100`).update({ available: false, adminBlocked: true });
  const bBlk = await bookBuf(UA, D1, "10:00", 1, 30);
  d = clean(await day(D1));
  check("запис проходить, закритий 11:00 лишився закритим без bookedBy", !!bBlk && d.slot1100.available === false && d.slot1100.adminBlocked === true && !d.slot1100.bookedBy);
  await act(UA, bBlk, () => C.cancelBooking(UA, bBlk));
  d = clean(await day(D1));
  check("після скасування 10:00–10:30 вільні, а закритий 11:00 так і закритий", d.slot1000.available === true && d.slot1030.available === true && d.slot1100.available === false && d.slot1100.adminBlocked === true);

  console.log("── 12в. Одразу після запису вже є чужий запис — перерви немає, діапазон не береться");
  await seedDays();
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  const bNext = await book(UB, D1, "11:00", 1);
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const before12 = JSON.stringify(clean(await day(D1)));
  const bNo = await bookBuf(UA, D1, "10:00", 1, 30);
  check("claimSlot з перервою відмовлено (11:00 зайнято)", bNo === null);
  check("слоти A повністю повернуто, чужий запис не зачеплено", JSON.stringify(clean(await day(D1))) === before12);
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  await act(UB, bNext, () => C.cancelBooking(UB, bNext));

  console.log("── 12г. Запис без клієнтського claim (як адмінський): сервер сам блокує перерву й звільняє її");
  await seedDays();
  const kAdm = "adm12";
  await adb.ref(`instructors/${IID}/bookings/${UA}/${kAdm}`).set({ id: kAdm, date: D1, time: "10:00", startMin: 600, durMin: 60, durationHours: 1, status: "confirmed", createdBy: "admin", studentName: "X", bufferMin: 30 });
  await fire(UA, kAdm, null, await bk(UA, kAdm));
  d = clean(await day(D1));
  check("сервер блокує 10:00–10:30 і перерву 11:00", d.slot1000.available === false && d.slot1030.available === false && d.slot1100.available === false && d.slot1130.available === true);
  const bef = await bk(UA, kAdm);
  await adb.ref(`instructors/${IID}/bookings/${UA}/${kAdm}`).update({ status: "cancelled", cancelledBy: "admin" });
  await fire(UA, kAdm, bef, await bk(UA, kAdm));
  check("скасування адміном звільняє і перерву — день як був", JSON.stringify(clean(await day(D1))) === JSON.stringify(pristine));

  console.log("── 13. Пакети (абонементи): списання, повернення, перенесення, відмова");
  await seedDays();
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  await adb.ref(`instructors/${IID}/users/${UA}/packages/p1`).set({ id: "p1", name: "2 записи", total: 2, serviceIds: ["sv1"], createdAt: 1 });
  const pk = async () => (await adb.ref(`instructors/${IID}/users/${UA}/packages/p1`).get()).val();
  const usesN = async () => Object.keys((await pk())?.uses || {}).length;
  const bookPkg = async (time, extra = {}) => {
    const ok = await C.claimSlot(D1, time, 1, 30); if (!ok) return null;
    const key = await C.createBooking(UA, { date: D1, time, serviceType: "private", serviceId: "sv1", serviceName: "Масаж", durationHours: 1, studentName: "X", phone: "1", packageId: "p1", packageName: "2 записи", ...extra });
    await fire(UA, key, null, await bk(UA, key));
    return key;
  };
  const k1 = await bookPkg("09:00");
  check("перший запис списав одне з пакета", (await usesN()) === 1 && (await bk(UA, k1))?.packageUsed === true && !(await bk(UA, k1))?.packageError);
  const k2 = await bookPkg("10:00");
  check("другий запис списав ще одне (лишилось 0)", (await usesN()) === 2 && (await bk(UA, k2))?.packageUsed === true);
  const k3 = await bookPkg("11:00");
  check("третій — пакет вичерпано: packageError, список списань не змінився", (await usesN()) === 2 && /не лишилось/.test((await bk(UA, k3))?.packageError || ""), JSON.stringify(await bk(UA, k3)));
  await act(UA, k3, () => C.cancelBooking(UA, k3));
  check("скасування запису з помилкою пакета нічого не повертає", (await usesN()) === 2);
  await act(UA, k1, () => C.cancelBooking(UA, k1));
  check("скасування клієнтом повертає запис у пакет", (await usesN()) === 1 && !(await pk()).uses[k1] && !!(await pk()).uses[k2]);
  // перенесення: новий запис з packageUseId старого, старий скасовано як reschedule — залишок не змінюється
  const ok2 = await C.claimSlot(D1, "12:00", 1, 30);
  const kNew = await C.createBooking(UA, { date: D1, time: "12:00", serviceType: "private", serviceId: "sv1", durationHours: 1, studentName: "X", phone: "1", packageId: "p1", packageName: "2 записи", packageUseId: k2, rescheduledFrom: `${D1} 10:00` });
  await fire(UA, kNew, null, await bk(UA, kNew));
  await act(UA, k2, () => C.cancelBooking(UA, k2, { isReschedule: true }));
  check("перенесення не списує вдруге й не повертає", ok2 && (await usesN()) === 1 && !!(await pk()).uses[k2] && (await bk(UA, kNew))?.packageUsed === true);
  await act(UA, kNew, () => C.cancelBooking(UA, kNew));
  check("скасування перенесеного запису повертає запис у пакет (ключ старого)", (await usesN()) === 0);
  // інша послуга
  const kx = await C.createBooking(UA, { date: D1, time: "13:00", serviceType: "private", serviceId: "svX", durationHours: 1, studentName: "X", phone: "1", packageId: "p1", packageName: "2 записи" });
  await fire(UA, kx, null, await bk(UA, kx));
  check("пакет не діє на іншу послугу", (await usesN()) === 0 && /не діє/.test((await bk(UA, kx))?.packageError || ""));
  // скасування адміном повертає
  const k4 = await bookPkg("09:30");
  const bef4 = await bk(UA, k4);
  await adb.ref(`instructors/${IID}/bookings/${UA}/${k4}`).update({ status: "cancelled", cancelledBy: "admin" });
  await fire(UA, k4, bef4, await bk(UA, k4));
  check("скасування адміном повертає запис у пакет", (await usesN()) === 0);
  // Атака: другий запис із packageUseId активного запису й вигаданим rescheduledFrom — не має пройти безкоштовно
  const kPA = await bookPkg("09:00");
  const okX = await C.claimSlot(D1, "14:00", 1, 30);
  const kX = await C.createBooking(UA, { date: D1, time: "14:00", serviceType: "private", serviceId: "sv1", durationHours: 1, studentName: "X", phone: "1", packageId: "p1", packageName: "2 записи", packageUseId: kPA, rescheduledFrom: `${D1} 23:00` });
  await fire(UA, kX, null, await bk(UA, kX));
  check("підроблене перенесення з чужим ключем списує окремий запис", okX && (await usesN()) === 2 && (await bk(UA, kX))?.packageUseKey === kX && (await bk(UA, kPA))?.status !== "cancelled");

  console.log("── 14. Групові записи (місця, спільні слоти, звільнення останнім)");
  await seedDays();
  await adb.ref(`instructors/${IID}/admin_data/services`).set([{ id: "g1", name: "Група", duration: 60, price: 300, active: true, capacity: 2 }]);
  const seatsNode = async () => (await adb.ref(`instructors/${IID}/groupSeats/${D1}/1000`).get()).val();
  const bookGroup = async (uid, email, first) => {
    await loginAs(email); await C.getUserProfile(uid);
    if (first && !(await C.claimSlot(D1, "10:00", 1, 30))) return { err: "claim" };
    const id = C.newBookingId(uid);
    const seated = await C.joinGroupSeat(D1, "10:00", "g1", 2, id, uid);
    if (!seated) return { err: "seat" };
    await C.createBooking(uid, { id, groupKey: `${D1}_1000`, groupCap: 2, date: D1, time: "10:00", serviceType: "private", serviceId: "g1", serviceName: "Група", durationHours: 1, price: 300, studentName: "X", phone: "1" });
    await fire(uid, id, null, await bk(uid, id));
    return { id };
  };
  const g1 = await bookGroup(UA, "a@t.dev", true);
  let nodeG = await seatsNode();
  check("перший учасник створив групу (count 1, capacity 2) і зайняв слоти", !g1.err && nodeG?.count === 1 && nodeG?.capacity === 2 && clean(await day(D1)).slot1000.available === false);
  const g2 = await bookGroup(UB, "b@t.dev", false);
  nodeG = await seatsNode();
  check("другий приєднався до групи (count 2), слоти не чіпали", !g2.err && nodeG?.count === 2 && Object.keys(nodeG.seats).length === 2, JSON.stringify(nodeG));
  const g3 = await C.joinGroupSeat(D1, "10:00", "g1", 2, "extra", UB);
  check("третього клієнтська транзакція не пускає (група повна)", g3 === false && (await seatsNode()).count === 2);
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const tamper = await C.joinGroupSeat(D1, "10:00", "gX", 2, "x2", UA).catch(() => false);
  check("інша послуга в цей час не приєднується", tamper === false);
  // перший учасник скасовує — слоти лишаються, бо в групі є ще один
  await act(UA, g1.id, () => C.cancelBooking(UA, g1.id));
  nodeG = await seatsNode();
  d = clean(await day(D1));
  check("перший вийшов: місце звільнено (count 1), слоти групи лишились зайняті", nodeG?.count === 1 && !nodeG.seats[g1.id] && d.slot1000.available === false && d.slot1030.available === false, JSON.stringify([nodeG, show(d)]));
  // останній виходить — слоти й вузол звільняються
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  await act(UB, g2.id, () => C.cancelBooking(UB, g2.id));
  check("останній вийшов: групу видалено, день як був", (await seatsNode()) === null && JSON.stringify(clean(await day(D1))) === JSON.stringify(pristine), JSON.stringify(show(clean(await day(D1)))));
  // запис майстра: сервер сам займає місце; перебір понад місткість відхиляється
  await seedDays();
  const mk = async (uid, id) => { await adb.ref(`instructors/${IID}/bookings/${uid}/${id}`).set({ id, date: D1, time: "10:00", startMin: 600, durMin: 60, durationHours: 1, status: "confirmed", createdBy: "admin", studentName: "X", serviceId: "g1", groupKey: `${D1}_1000`, groupCap: 2 }); await fire(uid, id, null, await bk(uid, id)); };
  await mk(UA, "ma1"); await mk(UB, "mb1"); await mk(UA, "ma2");
  nodeG = await seatsNode();
  check("записи майстра: сервер створив групу і місця (2), третій запис відхилено", nodeG?.count === 2 && (await bk(UA, "ma2"))?.status === "cancelled" && (await bk(UA, "ma2"))?.cancelledBy === "group", JSON.stringify([nodeG, await bk(UA, "ma2")]));
  // підроблена місткість у вузлі (клієнт записав capacity 30) не обходить реальну
  await seedDays();
  await adb.ref(`instructors/${IID}/groupSeats/${D1}/1000`).set({ serviceId: "g1", capacity: 30, count: 3, seats: { f1: UA, f2: UB, f3: UA } });
  await adb.ref(`instructors/${IID}/bookings/${UA}/f3`).set({ id: "f3", date: D1, time: "10:00", status: "pending", serviceId: "g1", groupKey: `${D1}_1000`, durationHours: 1 });
  await fire(UA, "f3", null, await bk(UA, "f3"));
  check("підроблена capacity=30: третій запис понад реальні 2 відхиляється сервером", (await bk(UA, "f3"))?.cancelledBy === "group" && (await seatsNode()).count === 2, JSON.stringify(await seatsNode()));

  // ── 15. Салон: запис майстра салону блокує слоти САМЕ його календаря (timeslots_m/{masterId}), слоти власника не чіпає
  console.log("── 15. Салон: слоти по майстрах (timeslots_m)");
  await seedDays();
  const MID = "masterX";
  const mday = async (d) => (await adb.ref(`instructors/${IID}/timeslots_m/${MID}/${d}`).get()).val() || {};
  await adb.ref(`instructors/${IID}/timeslots_m/${MID}`).set({ [D1]: grid(30) });
  const ownerBefore = JSON.stringify(clean(await day(D1)));
  const mset = async (id, extra) => { await adb.ref(`instructors/${IID}/bookings/${UA}/${id}`).set({ id, date: D1, time: "10:00", startMin: 600, durMin: 60, durationHours: 1, status: "confirmed", createdBy: "admin", studentName: "X", masterId: MID, ...extra }); };
  await mset("sm1");
  await fire(UA, "sm1", null, await bk(UA, "sm1"));
  let md = clean(await mday(D1));
  check("запис майстра блокує слоти 10:00–11:00 у його календарі", md.slot1000?.available === false && md.slot1030?.available === false && md.slot1100?.available === true, show(md));
  check("слоти власника в цей час не зачеплені", JSON.stringify(clean(await day(D1))) === ownerBefore);
  // перенесення на 12:00 того ж майстра
  const bfSm = await bk(UA, "sm1");
  await adb.ref(`instructors/${IID}/bookings/${UA}/sm1`).update({ time: "12:00", startMin: 720 });
  await fire(UA, "sm1", bfSm, await bk(UA, "sm1"));
  md = clean(await mday(D1));
  check("перенесення: старий час звільнено, новий зайнято — усе в календарі майстра", md.slot1000?.available === true && md.slot1200?.available === false && md.slot1230?.available === false, show(md));
  check("слоти власника і після перенесення не зачеплені", JSON.stringify(clean(await day(D1))) === ownerBefore);
  // скасування адміном
  const bSm = await bk(UA, "sm1");
  await adb.ref(`instructors/${IID}/bookings/${UA}/sm1`).update({ status: "cancelled", cancelledBy: "admin" });
  await fire(UA, "sm1", bSm, await bk(UA, "sm1"));
  md = clean(await mday(D1));
  check("скасування: календар майстра повернувся до початкового", Object.keys(md).length === Object.keys(grid(30)).length && Object.values(md).every((n) => n.available === true && !n.phantom) && JSON.stringify(clean(await day(D1))) === ownerBefore, show(md));
  // запис без masterId (власник) іде в timeslots, як і раніше
  await mset("so1", { masterId: null });
  await fire(UA, "so1", null, await bk(UA, "so1"));
  check("запис без masterId займає слоти власника, не майстра", clean(await day(D1)).slot1000?.available === false && clean(await mday(D1)).slot1000?.available === true);

  // ── 16. Салон, клієнтський бік: клієнт обирає майстра, слоти й запис йдуть у календар майстра, скасування звільняє саме його слоти
  console.log("── 16. Салон: клієнт бронює у календарі майстра (реальний db.js)");
  await seedDays();
  const MID2 = "masterY";
  await adb.ref(`instructors/${IID}/timeslots_m/${MID2}`).set({ [D1]: grid(30) });
  await adb.ref(`instructors/${IID}/staff/${MID2}`).set({ role: "master", name: "Анна", color: "#34d399", joinedAt: Date.now() });
  await adb.ref(`instructors/${IID}/masters`).set({ [IID]: { name: "Власник", color: "#60a5fa", owner: true }, [MID2]: { name: "Анна", color: "#34d399", owner: false } });
  const mday2 = async (d) => (await adb.ref(`instructors/${IID}/timeslots_m/${MID2}/${d}`).get()).val() || {};
  const ownerPristine = JSON.stringify(clean(await day(D1)));
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  let list = null;
  const unsubM = C.subscribeMasters((l) => { list = l; });
  await new Promise((r) => setTimeout(r, 400)); unsubM();
  check("клієнт бачить публічний список майстрів (власник першим)", list?.length === 2 && list[0].owner === true && list[1].id === MID2, JSON.stringify(list));
  C.setClientMaster(MID2);
  const gotM = await C.getSlotsForDate(D1);
  check("слоти для дати читаються з календаря майстра", Object.keys(gotM).length === Object.keys(grid(30)).length);
  const okM = await C.claimSlot(D1, "10:00", 1, 30);
  const keyM = okM ? await C.createBooking(UA, { date: D1, time: "10:00", serviceType: "private", serviceName: "Приватний", durationHours: 1, price: 600, studentName: "X", phone: "1", masterId: MID2 }) : null;
  await fire(UA, keyM, null, await bk(UA, keyM));
  const mdB = clean(await mday2(D1));
  check("клієнт зайняв 10:00–11:00 у календарі майстра, запис має masterId", okM && (await bk(UA, keyM))?.masterId === MID2 && mdB.slot1000?.available === false && mdB.slot1000?.bookedBy === UA && mdB.slot1030?.available === false && mdB.slot1100?.available === true, show(mdB));
  check("слоти власника не зачеплені", JSON.stringify(clean(await day(D1))) === ownerPristine);
  // той самий час у власника вільний — інший клієнт може його взяти
  C.setClientMaster(null);
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  const okOwner = await C.claimSlot(D1, "10:00", 1, 30);
  check("той самий час у календарі власника вільний (календарі незалежні)", okOwner === true && clean(await day(D1)).slot1000?.available === false);
  await C.cancelBooking(UB, "nonexistent").catch(() => {});
  // другий клієнт у календарі МАЙСТРА на зайнятий час отримує відмову
  C.setClientMaster(MID2);
  const clash = await C.claimSlot(D1, "10:00", 1, 30);
  check("зайнятий час у календарі майстра не береться вдруге", clash === false);
  // скасування клієнтом звільняє слоти майстра (за masterId запису), а не власника
  C.setClientMaster(null); // корінь «забули» — cancelBooking бере його із запису
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  await act(UA, keyM, () => C.cancelBooking(UA, keyM));
  const mdC = clean(await mday2(D1));
  check("скасування звільнило слоти календаря майстра", Object.values(mdC).every((n) => n.available === true && !n.phantom && !n.bookedBy), show(mdC));
  check("слоти власника (зайняті іншим клієнтом) скасування не чіпало", clean(await day(D1)).slot1000?.available === false);

  // ── 17. Салон: черга очікування у календарі майстра (ключ з префіксом майстра)
  console.log("── 17. Салон: черга очікування в календарі майстра");
  await seedDays();
  const MQ = "masterQ";
  await adb.ref(`instructors/${IID}/timeslots_m/${MQ}`).set({ [D1]: grid(30) });
  await adb.ref(`instructors/${IID}/staff/${MQ}`).set({ role: "master", name: "Ія", color: "#f472b6", joinedAt: Date.now() });
  const qk = `${MQ}~${D1}_10:00`;
  const mq = async (d) => (await adb.ref(`instructors/${IID}/timeslots_m/${MQ}/${d}`).get()).val() || {};
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  C.setClientMaster(MQ);
  const okQ = await C.claimSlot(D1, "10:00", 1, 30);
  const keyQ = okQ ? await C.createBooking(UA, { date: D1, time: "10:00", serviceType: "private", serviceName: "Приватний", durationHours: 1, price: 600, studentName: "A", phone: "1", masterId: MQ }) : null;
  await fire(UA, keyQ, null, await bk(UA, keyQ));
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  await C.joinQueue(UB, D1, "10:00", "private", 1, "B", "2");
  const qEntry = async () => (await adb.ref(`instructors/${IID}/queue/${qk}/entries/${UB}`).get()).val();
  check("клієнт став у чергу з ключем майстра", (await qEntry())?.status === "waiting" && (await adb.ref(`instructors/${IID}/queue/${D1}_10:00`).get()).val() === null, JSON.stringify(await qEntry()));
  // A скасовує — сервер запрошує першого в черзі саме з черги МАЙСТРА
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  C.setClientMaster(null);
  await act(UA, keyQ, () => C.cancelBooking(UA, keyQ));
  check("скасування запрошує першого в черзі майстра (status offered)", (await qEntry())?.status === "offered", JSON.stringify(await qEntry()));
  // тригер запрошення резервує слот у календарі майстра і кладе пропозицію клієнтові
  const waitingE = { ...(await qEntry()), status: "waiting" };
  await fns.onQueueInvite.run({ data: { before: { val: () => waitingE }, after: { val: () => ({ ...waitingE, status: "offered" }) } }, params: { iid: IID, slotKey: qk, uid: UB } });
  const offerNode = (await adb.ref(`instructors/${IID}/users/${UB}/queueOffers/${qk}`).get()).val();
  const slotQ = (await mq(D1)).slot1000;
  check("пропозиція зарезервована в календарі майстра, а не власника", !!slotQ?.offeredTo?.[UB] && offerNode?.date === D1 && offerNode?.time === "10:00" && !(await day(D1)).slot1000?.offeredTo, JSON.stringify({ slotQ, offerNode }));
  // поки йдуть 30 хвилин запрошеного, інший клієнт цей час не займе; після них слот вільний для всіх
  const offerRef = adb.ref(`instructors/${IID}/timeslots_m/${MQ}/${D1}/slot1000/offeredTo/${UB}/until`), offerUntil = (await offerRef.get()).val();
  C.setClientMaster(MQ);
  const early = await C.claimSlot(D1, "10:00", 1, 30);
  await offerRef.set(Date.now() - 1000);
  const afterExp = await C.claimSlot(D1, "10:00", 1, 30);
  check("слот із запрошенням: іншому зайнято 30 хв, після строку — вільний", early === false && afterExp === true, `${early}/${afterExp}`);
  await adb.ref(`instructors/${IID}/timeslots_m/${MQ}/${D1}`).update({ "slot1000/available": true, "slot1000/bookedBy": null, "slot1030/available": true, "slot1030/bookedBy": null });
  await offerRef.set(offerUntil);
  // клієнт приймає пропозицію: бронь у календарі майстра з masterId
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  C.setClientMaster(null); // як у кабінеті: корінь береться з ключа пропозиції
  await C.claimQueueOffer(UB, qk, { date: D1, time: "10:00" }, { name: "B", phone: "2" });
  const bookedQ = Object.values((await adb.ref(`instructors/${IID}/bookings/${UB}`).get()).val() || {}).find((x) => x.date === D1 && x.time === "10:00");
  const after17 = clean(await mq(D1));
  check("приймання пропозиції: бронь має masterId, слоти майстра зайняті, пропозиція знята", bookedQ?.masterId === MQ && after17.slot1000?.available === false && !after17.slot1000?.offeredTo?.[UB] && (await qEntry())?.status === "booked", JSON.stringify({ bookedQ, s: after17.slot1000 }));

  // Розсилка: запрошення було і в A, але час уже зайняв B — A отримує відмову, а не подвійний запис
  await adb.ref(`instructors/${IID}/queue/${qk}/entries/${UA}`).set({ uid: UA, status: "offered", studentType: "private", durationHours: 1, name: "A", phone: "1", addedAt: 5 });
  await loginAs("a@t.dev"); await C.getUserProfile(UA); C.setClientMaster(null);
  const late = await C.claimQueueOffer(UA, qk, { date: D1, time: "10:00" }, { name: "A", phone: "1" }).then(() => "записано", (e) => e.message);
  const dbl = Object.values((await adb.ref(`instructors/${IID}/bookings/${UA}`).get()).val() || {}).filter((x) => x.date === D1 && x.time === "10:00" && x.masterId === MQ && x.status !== "cancelled");
  check("друге запрошення на вже зайнятий час — відмова без запису", /щойно зайняли/.test(late) && dbl.length === 0 && (await mq(D1)).slot1000.bookedBy === UB, late);

  // ── Пентест 22.11: запис повз claimSlot на чужий слот / на минулу дату — сервер скасовує
  console.log("── Пентест: підроблені записи");
  C.setClientMaster(null);
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  const kA = await book(UA, D3, "15:00", 1);
  await loginAs("b@t.dev"); await C.getUserProfile(UB);
  const kB = await C.createBooking(UB, { date: D3, time: "15:00", serviceType: "private", serviceName: "Приватний", durationHours: 1, price: 600, studentName: "B", phone: "2" });
  await fire(UB, kB, null, await bk(UB, kB));
  check("друга бронь на чужий слот (повз claimSlot) скасована сервером", !!kA && (await bk(UB, kB))?.status === "cancelled" && (await bk(UA, kA))?.status === "pending" && (await day(D3)).slot1500?.bookedBy === UA, JSON.stringify({ b: await bk(UB, kB), s: (await day(D3)).slot1500 }));
  const kP = await C.createBooking(UB, { date: dateIn(-3), time: "10:00", serviceType: "private", serviceName: "Приватний", durationHours: 1, price: 600, studentName: "B", phone: "2" });
  await fire(UB, kP, null, await bk(UB, kP));
  check("бронь на минулу дату скасована сервером", (await bk(UB, kP))?.status === "cancelled");

  // ── Антиспам: не більше 5 нових записів клієнта за добу
  console.log("── Антиспам: ліміт записів");
  await loginAs("a@t.dev"); await C.getUserProfile(UA);
  await adb.ref(`instructors/${IID}/rate`).remove(); keepRate = true;
  const DL = dateIn(12), keysL = [];
  for (const tm of ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00"]) keysL.push(await book(UA, DL, tm, 1));
  const stL = await Promise.all(keysL.map((k) => bk(UA, k).then((b) => b?.status)));
  check("5 записів пройшли, 6-й скасовано сервером, його слот повернуто", stL.slice(0, 5).every((x) => x === "pending") && stL[5] === "cancelled" && (await day(DL)).slot1400?.available !== false, JSON.stringify({ stL, s: (await day(DL)).slot1400 }));
  keepRate = false;

  // ── Звірка ціни (тихий режим): підроблена ціна потрапляє в system/priceAudit, запис не змінюється
  console.log("── Звірка ціни");
  await adb.ref(`instructors/${IID}/admin_data/services`).set([{ id: "svT", name: "Тест", type: "private", duration: 60, price: 500, active: true }]);
  const DP = dateIn(13);
  const kCheat = await book(UA, DP, "09:00", 1, { serviceId: "svT", price: 1 });
  const kFair = await book(UA, DP, "11:00", 1, { serviceId: "svT", price: 500 });
  const audit = (await adb.ref("system/priceAudit").get()).val() || {};
  const aCheat = audit[`${IID}_${kCheat}`], aFair = audit[`${IID}_${kFair}`];
  check("підроблена ціна зафіксована (очікувано 500, прийшло 1), запис не змінено", aCheat?.expected === 500 && aCheat?.got === 1 && (await bk(UA, kCheat))?.price === 1, JSON.stringify({ aCheat }));
  check("чесна ціна не потрапляє в аудит", !aFair, JSON.stringify({ aFair }));

  // ── Пробний період від сервера: новий простір без license отримує trial, наявну ліцензію не чіпаємо
  await adb.ref("instructors/newT/license").remove();
  await fns.ensureTrialLicense.run({ data: { val: () => ({ name: "N" }) }, params: { iid: "newT" } });
  const licN = (await adb.ref("instructors/newT/license").get()).val();
  await adb.ref("instructors/oldT/license").set({ status: "active", expiresAt: 123 });
  await fns.ensureTrialLicense.run({ data: { val: () => ({ name: "O" }) }, params: { iid: "oldT" } });
  const licO = (await adb.ref("instructors/oldT/license").get()).val();
  check("сервер створив trial на 14 днів для нового простору; наявну ліцензію не змінив", licN?.status === "trial" && licN.trialEndsAt > Date.now() + 13 * 86400000 && licO?.status === "active" && licO.expiresAt === 123, JSON.stringify({ licN, licO }));

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
