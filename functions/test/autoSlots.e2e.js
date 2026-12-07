// Нічне автовідкриття слотів (autoOpenSlots) на ЕМУЛЯТОРІ: «Один майстер» і салон (власник + майстер зі своїм графіком).
// Запуск (з кореня репо): npx firebase-tools@13 emulators:exec --only database --project demo-as "node functions/test/autoSlots.e2e.js"
process.env.GCLOUD_PROJECT = "demo-as";
process.env.FIREBASE_DATABASE_EMULATOR_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:1";
process.env.LIQPAY_PRIVATE_KEY = "k"; process.env.LIQPAY_PUBLIC_KEY = "k"; process.env.MONOBANK_TOKEN = "k";

const admin = require("firebase-admin");
const fns = require("../index.js");
const db = admin.database();
let failed = 0;
const check = (name, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`); };
const run = (fn) => (fn.run ? fn.run({}) : fn({}));
const val = async (p) => (await db.ref(p).get()).val();
const kyivDay = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });

(async () => {
  // Правила проєкту (з .indexOn date) — у простір імен емулятора; без індексу admin SDK читав би всі записи
  const ns = new URL(admin.app().options.databaseURL).hostname.split(".")[0];
  const rules = require("fs").readFileSync(require("path").join(__dirname, "../../database.rules.json"), "utf8");
  const put = await fetch(`http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/.settings/rules.json?ns=${ns}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules });
  if (!put.ok) throw new Error("rules upload " + put.status);
  // ловимо попередження: має не бути ні відкату на повне читання, ні «Using an unspecified index»
  const warns = []; const w0 = console.warn; console.warn = (...a) => { warns.push(a.join(" ")); w0(...a); };
  await db.ref("/").set(null);
  const today = kyivDay(Date.now()), tomorrow = kyivDay(Date.now() + 86400000);
  const week = Array.from({ length: 7 }, () => ({ enabled: true, start: 9, end: 12, lunchEnabled: false }));
  const base = { autoSlots: true, slotGenDays: 2, weekSchedule: week };
  await db.ref("instructors").set({
    solo: { admin_settings: { ...base } },
    off: { admin_settings: { ...base, autoSlots: false } },
    sal: {
      admin_settings: { ...base, accountType: "salon" },
      staff: { sal: { role: "owner", name: "Власник" }, m1: { role: "master", name: "Олена" } },
      master_settings: { m1: { weekSchedule: week.map((d) => ({ ...d, start: 14, end: 17 })) } },
      bookings: { u1: {
        a: { date: tomorrow, time: "15:00", durMin: 60, status: "confirmed", masterId: "m1" }, // запис майстра
        b: { date: tomorrow, time: "10:00", durMin: 60, status: "confirmed" },               // запис власника
        old: { date: "2025-01-10", time: "10:00", durMin: 60, status: "confirmed" },        // минулий — не потрібен
      }, u2: { c: { date: tomorrow, time: "11:00", durMin: 60, status: "confirmed" } } },
      // день, заведений вручну, — не чіпаємо
      timeslots: { [today]: { slot1100: { time: "11:00", available: true } } },
    },
  });

  await run(fns.autoOpenSlots);

  check("solo: слоти на завтра", (await val(`instructors/solo/timeslots/${tomorrow}/slot0900/available`)) === true);
  check("solo: мітка дня", !!(await val(`instructors/solo/autoSlotsDone/${tomorrow}`)));
  check("solo: останній слот 11:00, не 12:00", (await val(`instructors/solo/timeslots/${tomorrow}/slot1100`)) && !(await val(`instructors/solo/timeslots/${tomorrow}/slot1200`)));
  check("вимкнене автовідкриття — нічого", (await val("instructors/off/timeslots")) === null);
  check("салон, власник: слоти за графіком салону", (await val(`instructors/sal/timeslots/${tomorrow}/slot0900/available`)) === true);
  check("салон, власник: його запис 10:00 зайнятий", (await val(`instructors/sal/timeslots/${tomorrow}/slot1000/available`)) === false);
  check("салон, власник: ручний день не змінено", await (async () => { const d = await val(`instructors/sal/timeslots/${today}`); return Object.keys(d || {}).join() === "slot1100" && d.slot1100.available === true && !(await val(`instructors/sal/autoSlotsDone/${today}`)); })());
  check("салон, майстер: свій графік 14–17", (await val(`instructors/sal/timeslots_m/m1/${tomorrow}/slot1400/available`)) === true && !(await val(`instructors/sal/timeslots_m/m1/${tomorrow}/slot0900`)));
  check("салон, майстер: лише його запис (15:00 зайнятий, 10:00 немає)", (await val(`instructors/sal/timeslots_m/m1/${tomorrow}/slot1500/available`)) === false && !(await val(`instructors/sal/timeslots_m/m1/${tomorrow}/slot1000`)));
  check("салон, майстер: мітки в autoSlotsDone_m", !!(await val(`instructors/sal/autoSlotsDone_m/m1/${tomorrow}`)) && !(await val(`instructors/sal/autoSlotsDone/${tomorrow}`))?.includes?.("14:00"));

  check("салон, власник: запис іншого клієнта 11:00 зайнятий", (await val(`instructors/sal/timeslots/${tomorrow}/slot1100/available`)) === false);
  check("записи читались за датою (без повного читання й без попереджень про індекс)", !warns.some((x) => /shallowKeys|unspecified index/i.test(x)), warns.join(" | "));

  // повторний запуск нічого не змінює (ідемпотентність): вручну видалений слот не повертається
  await db.ref(`instructors/sal/timeslots_m/m1/${tomorrow}/slot1400`).remove();
  await run(fns.autoOpenSlots);
  check("повторний запуск не відновлює видалений вручну слот", (await val(`instructors/sal/timeslots_m/m1/${tomorrow}/slot1400`)) === null);

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
