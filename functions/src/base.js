// Спільне: Firebase, iRef, мови й переклад, дати за Києвом, читання даних майстрів, ліміти, ліцензія.
// Частина Cloud Functions (точка входу — functions/index.js).

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onValueCreated, onValueUpdated, onValueWritten } = require("firebase-functions/v2/database");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const { blockRangeUpdates, restoreRangeUpdates, slotIdAt } = require("../slotRules");
const crypto = require("crypto");

admin.initializeApp();
const db = admin.database();

const OFFER_WINDOW_MS = 30 * 60 * 1000; // 30 хвилин

// Хелпер: перевести "YYYY-MM-DDTHH:MM" за київським часом у абсолютні мс.
// На відміну від фіксованого зсуву "+03:00", коректно враховує DST
// (Київ — UTC+2 взимку, UTC+3 влітку).
// Часовий пояс салону — admin_settings/timeZone (IANA, «Europe/Warsaw»). Немає або невідомий — Київ, як було завжди.
const KYIV = "Europe/Kyiv";
function validTz(tz) {
  if (typeof tz !== "string" || !tz) return KYIV;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return KYIV; }
}
// Зсув поясу від UTC (мс) у конкретну мить; formatToParts, бо літній час у кожного поясу свій
const tzFmt = new Map();
function tzOffsetMs(ms, tz) {
  if (!tzFmt.has(tz)) tzFmt.set(tz, new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }));
  const p = tzFmt.get(tz).formatToParts(ms).reduce((acc, x) => { acc[x.type] = x.value; return acc; }, {});
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
// Місцеві дата й час салону → мілісекунди UTC
function localToMs(dateStr, timeStr, tz = KYIV) {
  // «Бита» дата/час (не рядок, 2026-13-45, 99:99) → NaN: виклик не падає, а порівняння з NaN просто false
  if (typeof dateStr !== "string" || typeof timeStr !== "string") return NaN;
  const [hh, mm] = timeStr.split(":");
  const guessMs = new Date(`${dateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`).getTime();
  if (!Number.isFinite(guessMs)) return NaN;
  // Другий прохід — коли між «здогадом» і справжньою миттю переводять годинник
  return guessMs - tzOffsetMs(guessMs - tzOffsetMs(guessMs, tz), tz);
}

// Хелпер: корінь дерева конкретного майстра
function iRef(iid, path) {
  return db.ref(path ? `instructors/${iid}/${path}` : `instructors/${iid}`);
}

// Пояс салону; кеш 5 хв, щоб щохвилинні функції не читали БД щоразу
const tzCache = new Map();
async function tzOf(iid) {
  const c = tzCache.get(iid);
  if (c && Date.now() - c.t < 300000) return c.tz;
  let tz;
  try { tz = validTz((await iRef(iid, "admin_settings/timeZone").get()).val()); } catch { return c?.tz || KYIV; }
  tzCache.set(iid, { tz, t: Date.now() });
  return tz;
}
// Дата (YYYY-MM-DD) і хвилини від півночі за годинником салону
const localDateKey = (ms, tz = KYIV) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: tz });
const localMinutes = (ms, tz = KYIV) => { const d = new Date(ms + tzOffsetMs(ms, tz)); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
// Тихі години 23:00–6:00 за часом салону
const isQuietHour = (ms, tz) => { const h = Math.floor(localMinutes(ms, tz) / 60); return h >= 23 || h < 6; };

// Напрямок послуг майстра (admin_settings/direction) → слова «майстер/клієнт/запис» у сповіщеннях і чаті
const { translate: translateTerms, normDirection } = require("../terms.cjs");
const directionCache = new Map();
async function getDirection(iid) {
  const c = directionCache.get(iid);
  if (c && Date.now() - c.t < 300000) return c.d;
  let d = "universal";
  try { d = normDirection((await iRef(iid, "admin_settings/direction").get()).val()); } catch { /* universal */ }
  directionCache.set(iid, { d, t: Date.now() });
  return d;
}
// Заміна слів за напрямком діє лише на український текст: для інших мов тексти вже написані «універсально» (booking / specialist)
async function tr(iid, text, lang = "uk") { return typeof text === "string" && lang === "uk" ? translateTerms(text, await getDirection(iid)) : text; }

// Мова отримувача (uk | en | pl | de | es | fr): клієнт — users/{uid}/lang, власник — admin_settings/lang,
// майстер салону — staff/{masterId}/lang. Немає значення → "uk" (поведінка як раніше). Кеш — 1 хв, щоб не читати БД на кожен пуш.
const { t, fmtDate, fmtDateLong, fmtTsDate, normLang, LOCALE } = require("../i18n.cjs");
const { tgSendToStudent, handleWebhook: tgWebhook, onConfigToken: tgOnConfigToken } = require("../telegram");
const langCache = new Map();
async function readLang(iid, path) {
  const key = `${iid}/${path}`;
  const c = langCache.get(key);
  if (c && Date.now() - c.t < 60000) return c.l;
  let l = "uk";
  try { l = normLang((await iRef(iid, path).get()).val()); } catch { /* uk */ }
  langCache.set(key, { l, t: Date.now() });
  return l;
}
const studentLang = (iid, uid) => readLang(iid, `users/${uid}/lang`);
const staffLang = (iid, masterId) => (!masterId || masterId === iid ? readLang(iid, "admin_settings/lang") : readLang(iid, `staff/${masterId}/lang`));
// Текст пуша може бути функцією від мови отримувача: (L) => t(L, "…", {…})
const textFor = (x, L) => (typeof x === "function" ? x(L) : x);

// Діапазон запису в хвилинах від півночі (або null, якщо даних замало)
// buffer — перерва після запису (service.bufferMin → booking.bufferMin), хв: слоти за записом теж займаються,
// але в тривалість запису вона не входить.
function bookingRange(bookingData) {
  const { date, time, durationHours, durMin, startMin, bufferMin, masterId } = bookingData || {};
  if (!date || (!time && startMin == null)) return null;
  let start;
  if (startMin != null) {
    start = startMin;
  } else {
    const [h, m] = (time || "0:0").split(":").map(Number);
    start = h * 60 + m;
  }
  const buf = Number(bufferMin);
  const buffer = Number.isFinite(buf) && buf > 0 ? Math.min(120, Math.round(buf)) : 0;
  return { date, start, dur: durMin ?? ((durationHours || 1) * 60), buffer, master: typeof masterId === "string" && masterId ? masterId : null };
}

// Лічильник дій клієнта (антиспам): rate/{uid}/{key} — мітки часу за вікно windowMs.
// Вузол пише лише сервер (клієнт до instructors/{iid}/rate доступу не має). Повертає кількість дій у вікні РАЗОМ із поточною.
async function hitRate(iid, uid, key, windowMs) {
  const now = Date.now();
  let count = 1;
  await iRef(iid, `rate/${uid}/${key}`).transaction((cur) => {
    const list = (Array.isArray(cur) ? cur : []).filter((t) => typeof t === "number" && now - t < windowMs).slice(-50);
    list.push(now);
    count = list.length;
    return list;
  }).catch(() => {});
  return count;
}
const BOOKINGS_PER_DAY = 5;      // нових записів клієнта за добу (без записів майстра)
const MSGS_PER_10MIN = 30;

// Всі зміни запису → push адміну або клієнту + синхронізація timeslots
// RTDB bandwidth: cron functions read only the nodes they need.
async function listInstructorIds() {
  try {
    const base = String(db.ref().toString()).replace(/\/+$/, "");
    const tok = await admin.app().options.credential.getAccessToken();
    const res = await fetch(`${base}/instructors.json?shallow=true`, { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (!res.ok) throw new Error("shallow HTTP " + res.status);
    return Object.keys((await res.json()) || {});
  } catch (e) {
    console.warn("listInstructorIds: shallow failed, full read fallback", e && e.message);
    return Object.keys((await db.ref("instructors").get()).val() || {});
  }
}
// Reads instructors/{iid}/{path} for each path; read errors are thrown (caught per tenant).
async function loadInst(iid, paths, fromDate) {
  const inst = {};
  await Promise.all(paths.map(async (p) => {
    const ref = db.ref(`instructors/${iid}/${p}`);
    const byDate = p === "timeslots" || p === "autoSlotsDone" || p.startsWith("timeslots_m/") || p.startsWith("autoSlotsDone_m/");
    const v = (await (byDate && fromDate ? ref.orderByKey().startAt(fromDate) : ref).get()).val();
    if (v == null) return;
    const parts = p.split("/");
    let o = inst;
    parts.slice(0, -1).forEach((k) => { o = o[k] = o[k] || {}; });
    o[parts[parts.length - 1]] = v;
  }));
  return inst;
}
// Ключі вузла без даних (REST ?shallow=true). На емуляторі — його адреса й токен «owner». null — не вдалося.
async function shallowKeys(path) {
  try {
    const emu = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    const ns = new URL(admin.app().options.databaseURL).hostname.split(".")[0];
    const base = emu ? `http://${emu}` : String(db.ref().toString()).replace(/\/+$/, "");
    const tok = emu ? "owner" : (await admin.app().options.credential.getAccessToken()).access_token;
    const res = await fetch(`${base}/${path}.json?shallow=true${emu ? `&ns=${ns}` : ""}`, { headers: { Authorization: `Bearer ${tok}` } });
    if (!res.ok) throw new Error("shallow HTTP " + res.status);
    return Object.keys((await res.json()) || {});
  } catch (e) {
    console.warn("shallowKeys", path, e && e.message);
    return null;
  }
}
// Лише майбутні записи (date ≥ fromDate) у формі bookings/{uid}/{id}: список клієнтів без даних, далі запит за датою
// по кожному (індекс bookings/$uid .indexOn date). Замість усієї історії — десятки КБ. Не вдалося — повне читання.
async function loadFutureBookings(iid, fromDate) {
  const uids = await shallowKeys(`instructors/${iid}/bookings`);
  if (!uids) return (await db.ref(`instructors/${iid}/bookings`).get()).val();
  const out = {};
  for (let i = 0; i < uids.length; i += 25) {
    await Promise.all(uids.slice(i, i + 25).map(async (uid) => {
      const v = (await db.ref(`instructors/${iid}/bookings/${uid}`).orderByChild("date").startAt(fromDate).get()).val();
      if (v) out[uid] = v;
    }));
  }
  return out;
}
// Loads the rest only when at least one of the gate nodes exists.
async function loadGated(iid, gates, rest) {
  const g = await loadInst(iid, gates);
  if (!Object.keys(g).length) return g;
  const r = await loadInst(iid, rest);
  return Object.assign(r, g);
}
const yesterdayKey = () => new Date(Date.now() - 48 * 3600000).toISOString().slice(0, 10);

// ── Індекс записів за датою для нагадувань: remind_idx/{date}/{uid}/{bookingId} = true | "<телефон>" (старі bookings_by_phone).
// Нагадування (кожні 5 хв) читають лише вікно дат цього індексу, а не всі записи й усіх клієнтів.
// Підтримується onBookingChanged; для старих акаунтів один раз будується з повних даних (remindIdxReady).
const remindable = (uid, b) => !!(b && b.date && b.time && uid !== "personal" && uid !== "admin" && b.status !== "cancelled" && !b.cancelledBy && b.status !== "personal");
async function syncRemindIdx(iid, uid, bookingId, before, after) {
  const upd = {};
  // Індекс тримає лише дати від «вчора», тож старі (напр. архівовані) записи не чіпаємо — без зайвих записів у БД
  if (before?.date && before.date >= kyivDateKey(Date.now() - 2 * 86400000) && (!remindable(uid, after) || after.date !== before.date)) upd[`remind_idx/${before.date}/${uid}/${bookingId}`] = null;
  if (remindable(uid, after)) upd[`remind_idx/${after.date}/${uid}/${bookingId}`] = true;
  if (Object.keys(upd).length) await iRef(iid).update(upd).catch((e) => console.warn("syncRemindIdx", iid, e?.message));
}
const kyivDateKey = (ms) => localDateKey(ms, KYIV);

// ─── Ліцензія: стани та режим "лише читання" ─────────────────────
// Після завершення терміну є 1 пільгова доба (все працює, але адмінка просить
// оплатити), далі — режим читання: майстер бачить свої дані, але нічого не
// змінює, а клієнти не можуть записуватись (свої записи бачать).
const LICENSE_GRACE_MS = 24 * 3600 * 1000;
const LICENSE_WARN_MS  = 3 * 24 * 3600 * 1000;

function licenseUntilTs(l) {
  return l ? (l.status === "trial" ? l.trialEndsAt : l.expiresAt) : null;
}
// true — призупинено вручну/системою АБО термін + пільгова доба минули.
// Немає вузла license — фіча вимкнена для цього майстра (false).
function isLicenseReadonly(l) {
  if (!l) return false;
  if (l.status === "suspended") return true;
  const until = licenseUntilTs(l);
  return !!until && Date.now() > until + LICENSE_GRACE_MS;
}
const fmtKyivDate = (ts, L = "uk") => fmtTsDate(L, ts);

// ─── Видалення акаунтів ──────────────────────────────────────────────
// POST /api/delete-account (Bearer ID-токен). Тіло: {type:"instructor", iid} або {type:"student", iid, uid}.
//  • майстер: може сам майстер (uid === iid) або суперадмін;
//  • клієнт: сам клієнт (uid === токен), його майстер або суперадмін.
// Перед видаленням майстра повний архів його даних кладеться в Storage:
// backups/deleted/{iid}-{ts}.json (це не чіпає щоденне очищення 30-денних копій).
const { VENDOR_EMAIL } = require("../vendor");

// Для інших модулів functions/src
Object.assign(exports, { BOOKINGS_PER_DAY, LICENSE_GRACE_MS, LICENSE_WARN_MS, LOCALE, MSGS_PER_10MIN, OFFER_WINDOW_MS, VENDOR_EMAIL, admin, blockRangeUpdates, bookingRange, crypto, db, defineSecret, fmtDateLong, fmtKyivDate, hitRate, iRef, isLicenseReadonly, isQuietHour, kyivDateKey, localDateKey, localMinutes, localToMs, licenseUntilTs, listInstructorIds, loadFutureBookings, loadGated, loadInst, normLang, onRequest, onSchedule, onValueCreated, onValueUpdated, onValueWritten, remindable, restoreRangeUpdates, slotIdAt, staffLang, studentLang, syncRemindIdx, t, textFor, tgOnConfigToken, tgSendToStudent, tgWebhook, tr, tzOf, validTz, yesterdayKey });
