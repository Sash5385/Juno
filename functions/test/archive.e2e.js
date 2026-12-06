// Архів старих записів і нагадування через індекс remind_idx — на ЕМУЛЯТОРІ Realtime Database.
// Запуск (з кореня репо): npx firebase-tools emulators:exec --only database --project demo-arc "node functions/test/archive.e2e.js"
process.env.GCLOUD_PROJECT = "demo-arc";
process.env.FIREBASE_DATABASE_EMULATOR_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:1";
process.env.LIQPAY_PRIVATE_KEY = "k"; process.env.LIQPAY_PUBLIC_KEY = "k"; process.env.MONOBANK_TOKEN = "k";

const admin = require("firebase-admin");
const fns = require("../index.js");
const db = admin.database();
let failed = 0;
const check = (name, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`); };
const run = (fn) => (fn.run ? fn.run({}) : fn({}));
const kyiv = (ms) => {
  const d = new Date(ms);
  return {
    date: d.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }),
    time: d.toLocaleTimeString("uk", { timeZone: "Europe/Kyiv", hour: "2-digit", minute: "2-digit", hour12: false }),
  };
};
const I = "inst1";
const val = async (p) => (await db.ref(`instructors/${I}/${p}`).get()).val();

(async () => {
  // Правила проєкту (з .indexOn) — у цей простір імен емулятора: запити за дочірнім полем без індексу admin SDK відхиляє
  const ns = new URL(admin.app().options.databaseURL).hostname.split(".")[0];
  const rules = require("fs").readFileSync(require("path").join(__dirname, "../../database.rules.json"), "utf8");
  const put = await fetch(`http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/.settings/rules.json?ns=${ns}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules });
  if (!put.ok) throw new Error("rules upload " + put.status + " " + (await put.text()));
  await db.ref("/").set(null);
  const day = 86400000, now = Date.now();
  const old = kyiv(now - 400 * day), fresh = kyiv(now - 30 * day);

  console.log("── archiveOldBookings");
  await db.ref(`instructors/${I}`).set({
    admin_settings: { accountType: "solo" },
    bookings: {
      u1: {
        a: { date: old.date, time: "10:00", status: "confirmed", studentName: "A" },
        b: { date: fresh.date, time: "10:00", status: "confirmed" },
        c: { date: old.date, time: "11:00", status: "pending" },
        d: { date: old.date, time: "12:00", status: "confirmed", debtAmount: 100 },
      },
      personal: { p: { date: old.date, time: "09:00", status: "personal" } },
    },
    sentReminders: { u1: { a: { r24: true }, b: { r24: true } } },
    remind_idx: { "2000-01-01": { u1: { z: true } } },
  });
  await run(fns.archiveOldBookings);
  const live = await val("bookings"), arch = await val("bookings_archive");
  check("old confirmed moved to archive unchanged", !live.u1.a && arch?.u1?.a?.studentName === "A", JSON.stringify(arch));
  check("fresh booking stays live", !!live.u1.b && !arch.u1.b);
  check("pending and debt bookings stay live", !!live.u1.c && !!live.u1.d);
  check("old personal event archived", !live.personal && !!arch.personal?.p);
  check("sentReminders of archived removed, others kept", !(await val("sentReminders/u1/a")) && !!(await val("sentReminders/u1/b")));
  check("old remind_idx dates removed", !(await val("remind_idx/2000-01-01")));
  await run(fns.archiveOldBookings);
  check("second run is a no-op", JSON.stringify(await val("bookings_archive")) === JSON.stringify(arch));

  console.log("── sendLessonReminders: full path builds index, indexed path sends");
  const soon = kyiv(now + 110 * 60000); // у вікні нагадування «за 2 год» (1г45–2г)
  const later = kyiv(now + 3 * day);
  await db.ref(`instructors/${I}`).set({
    admin_settings: { accountType: "solo" },
    admin_data: { templates: [{ id: "t1", trigger: "auto_reminder", active: true, reminderHours: 2, title: "Нагадування", body: "Запис о {час}" }] },
    activeStudents: { u1: true },
    users: { u1: { profile: { name: "Оля" } } },
    bookings: { u1: {
      s1: { date: soon.date, time: soon.time, status: "confirmed", studentName: "Оля" },
      s2: { date: later.date, time: later.time, status: "confirmed" },
      s3: { date: soon.date, time: soon.time, status: "cancelled" },
    } },
  });
  await run(fns.sendLessonReminders);
  check("remindIdxReady set after first run", (await val("remindIdxReady")) === true);
  check("index has active future bookings only", (await val(`remind_idx/${soon.date}/u1/s1`)) === true && (await val(`remind_idx/${later.date}/u1/s2`)) === true && !(await val(`remind_idx/${soon.date}/u1/s3`)));
  check("full path: reminder sent (r2)", (await val("sentReminders/u1/s1/r2")) === true, JSON.stringify(await val("sentReminders")));

  // Новий запис (індекс ставить тригер onBookingChanged — тут вручну) обробляється індексним шляхом
  await db.ref(`instructors/${I}`).update({
    "bookings/u1/s4": { date: soon.date, time: soon.time, status: "confirmed", studentName: "Оля" },
    [`remind_idx/${soon.date}/u1/s4`]: true,
    [`remind_idx/${soon.date}/u1/ghost`]: true, // запису немає — індекс має прибратись
  });
  await run(fns.sendLessonReminders);
  check("indexed path: reminder sent for new booking", (await val("sentReminders/u1/s4/r2")) === true, JSON.stringify(await val("sentReminders")));
  check("indexed path: no duplicate for already sent", (await val("sentReminders/u1/s1/r2")) === true);
  check("indexed path: stale index entry removed", !(await val(`remind_idx/${soon.date}/u1/ghost`)));

  console.log("── sendPersonalEventReminders reads only future events");
  await db.ref(`instructors/${I}/bookings/personal`).set({
    old: { date: old.date, time: "09:00", status: "personal", reminderHours: 1 },
    now1: { date: soon.date, time: soon.time, status: "personal", reminderHours: 3, masterId: I },
  });
  await run(fns.sendPersonalEventReminders);
  check("future personal event marked reminderSent", (await val("bookings/personal/now1/reminderSent")) === true);
  check("old personal event untouched", !(await val("bookings/personal/old/reminderSent")));

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
