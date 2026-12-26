// Режим "лише читання" для простроченої підписки. vite.config.js підміняє
// імпорт "firebase/database" на цей модуль: він реекспортує все з
// @firebase/database, але set/update/remove/push/runTransaction по
// instructors/{iid}/… відхиляє, поки ліцензія в режимі readonly. Виняток —
// license, fcmTokens і staffTokens (оплата, push-токени) та вихід майстра із салону. Це захист клієнта; сервер додатково
// відкидає нові записи клієнтів (onBookingChanged) — див. functions/index.js.
import {
  set as realSet, update as realUpdate, remove as realRemove,
  push as realPush, runTransaction as realRunTransaction,
  onValue as realOnValue, get as realGet, off as realOff, child as realChild,
} from "@firebase/database";
import { DEMO } from "./demo/demoMode.js";

export * from "@firebase/database";

// ── Демо-режим (?demo=1, див. demo/demoMode.js): усе читання/запис іде у фейкову базу в
// пам'яті, до справжнього Firebase запити не доходять. Код демо — окремим чанком, який
// вантажиться лише в демо; без ?demo=1 цей блок нічого не змінює.
let demoMod = null;
let demoP = null;
const demo = () => (demoP ||= import("./demo/demoDb.js").then((m) => (demoMod = m)));

const ALLOWED = ["license", "fcmTokens", "staffTokens"];
let readOnly = false;
let guardIid = null;
let guardSelf = null; // рядок staff/{uid} самого майстра: вийти із салону можна й без підписки

export function setLicenseReadOnly(flag, iid, selfUid) {
  readOnly = !!flag;
  guardIid = iid || null;
  guardSelf = selfUid ? `staff/${selfUid}` : null;
}

function pathOf(r) {
  try { return decodeURIComponent(new URL(String(r)).pathname).replace(/^\/+|\/+$/g, ""); }
  catch { return null; }
}

function pathBlocked(full) {
  const prefix = `instructors/${guardIid}`;
  if (full !== prefix && !full.startsWith(prefix + "/")) return false;
  const rel = full.slice(prefix.length + 1);
  if (guardSelf && rel === guardSelf) return false;
  return !ALLOWED.some(a => rel === a || rel.startsWith(a + "/"));
}

function isBlocked(r, updateValues) {
  if (!readOnly || !guardIid) return false;
  const base = pathOf(r);
  if (base == null) return false;
  if (updateValues && typeof updateValues === "object") {
    return Object.keys(updateValues).some(k => pathBlocked(base ? `${base}/${k}` : k));
  }
  return pathBlocked(base);
}

function denyError() {
  const e = new Error("Режим читання: підписку не оплачено");
  e.code = "license_readonly";
  try { window.dispatchEvent(new CustomEvent("dp-license-readonly")); } catch { /* no window */ }
  return e;
}

// Частина коду відписується як off(ref, "value", handler), де handler — результат onValue (функція відписки), а не колбек.
// Справжній off такий виклик ігнорує — підписка жила до кінця сесії. Позначаємо функцію відписки, і off викликає її.
export const onValue = (r, cb, ...rest) => {
  if (!DEMO) { const stop = realOnValue(r, cb, ...rest); stop.__stop = true; return stop; }
  let unsub = () => {}, dead = false;
  demo().then((m) => { if (!dead) unsub = m.onValue(r, cb); });
  const stop = () => { dead = true; unsub(); };
  stop.__stop = true;
  return stop;
};
export const get = (r) => (DEMO ? demo().then((m) => m.get(r)) : realGet(r));
export const off = (r, evt, cb) => { if (typeof cb === "function" && cb.__stop) return cb(); if (DEMO) { demoMod && demoMod.off(r, evt, cb); } else realOff(r, evt, cb); };

// ── Архів записів (bookings_archive, див. functions archiveOldBookings). Записи старші за рік показуються у статистиці
// й картці клієнта з архіву; якщо код змінює такий запис за звичним шляхом bookings/{uid}/{id}, перенаправляємо
// запис в архів — інакше в bookings з'явився б «уламок» лише зі зміненими полями.
const archived = new Set(); // "uid/id"
export function markArchived(keys) { keys.forEach((k) => archived.add(k)); }
const BOOKING_RE = /^(instructors\/[^/]+)\/bookings\/([^/]+)\/([^/]+)(\/.*)?$/;
function archivedPath(full) {
  const m = archived.size && full ? BOOKING_RE.exec(full) : null;
  return m && archived.has(`${m[2]}/${m[3]}`) ? `${m[1]}/bookings_archive/${m[2]}/${m[3]}${m[4] || ""}` : null;
}
const retarget = (r) => { const p = archivedPath(pathOf(r)); return p ? realChild(r.root, p) : r; };
function retargetUpdate(r, values) {
  if (!archived.size || !values || typeof values !== "object") return [r, values];
  const base = pathOf(r);
  if (base == null) return [r, values];
  const keys = Object.keys(values);
  if (!keys.some((k) => archivedPath(base ? `${base}/${k}` : k))) return [retarget(r), values];
  const out = {};
  keys.forEach((k) => { const full = base ? `${base}/${k}` : k; out[archivedPath(full) || full] = values[k]; });
  return [r.root, out];
}

// Помилки запису (немає доступу, мережа тощо) часто «ковтаються» в коді через .catch(() => {}) — тут вони хоча б
// потрапляють у журнал помилок (reportError, з обмеженням на сесію). Сама обіцянка повертається без змін.
// Відмова доступу — з шляхом у тексті (інакше всі PERMISSION_DENIED злипаються в один запис журналу).
function watchWrite(p, r, op = "write") {
  p.then(undefined, (e) => {
    if (e?.code === "license_readonly") return;
    let err = e;
    if (/permission.denied/i.test(`${e?.code || ""} ${e?.message || ""}`)) {
      err = new Error(`permission_denied: ${op} ${pathOf(r) || ""}`);
      err.stack = `${err.message}\n${e?.stack || ""}`;
    }
    import("./errorReporter.js").then((m) => m.reportError(err, `write ${pathOf(r) || ""}`)).catch(() => {});
  });
  return p;
}

export const set = (r, value) => DEMO ? demo().then((m) => m.set(r, value)) : isBlocked(r) ? Promise.reject(denyError()) : watchWrite(realSet(retarget(r), value), r);
export const update = (r, values) => {
  if (DEMO) return demo().then((m) => m.update(r, values));
  if (isBlocked(r, values)) return Promise.reject(denyError());
  const [r2, v2] = retargetUpdate(r, values);
  return watchWrite(realUpdate(r2, v2), r);
};
export const remove = (r) => DEMO ? demo().then((m) => m.remove(r)) : isBlocked(r) ? Promise.reject(denyError()) : watchWrite(realRemove(retarget(r)), r);
export const runTransaction = (r, fn, opts) => DEMO ? demo().then((m) => m.runTransaction(r, fn)) : isBlocked(r) ? Promise.reject(denyError()) : watchWrite(realRunTransaction(r, fn, opts), r, "transaction");
export const push = (r, value) => {
  if (DEMO) {
    // push(ref) лише генерує ключ; із значенням — пишемо в пам'ять
    const pr = realPush(r);
    if (value !== undefined) demo().then((m) => m.set(pr, value));
    return pr;
  }
  // push(ref) без значення лише генерує ключ — нічого не пише
  if (value === undefined) return realPush(r);
  if (!isBlocked(r)) { const pr = realPush(r, value); watchWrite(pr, r, "push"); return pr; }
  const key = realPush(r).key;
  const p = Promise.reject(denyError());
  p.catch(() => {});
  p.key = key;
  return p;
};
