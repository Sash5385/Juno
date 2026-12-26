#!/usr/bin/env node
// Відновлення даних майстра з нічної резервної копії (backups/{YYYY-MM-DD}/{iid}.json у Storage, див. src/ops.js).
// За замовчуванням — ЛИШЕ ПОКАЗУЄ, що зміниться. Пише в базу тільки з --apply (і підтвердженням).
// Перед записом зберігає поточні значення у файл відкату (restore-undo-…json) — його можна відновити тим самим скриптом.
//
// Запуск (з кореня репо, ключ сервісного акаунта Firebase у GOOGLE_APPLICATION_CREDENTIALS):
//   node functions/scripts/restore-backup.js --iid <iid> --date 2026-12-14            показати різницю (усі вузли копії)
//   node functions/scripts/restore-backup.js --iid <iid> --date 2026-12-14 --keys bookings,users
//   node functions/scripts/restore-backup.js --iid <iid> --date 2026-12-14 --keys bookings/<uid> --apply
//   node functions/scripts/restore-backup.js --iid <iid> --file restore-undo-….json --mode replace --apply   (відкат)
//   --global замість --iid — глобальні вузли (_global.json: salons, slugs, …), стосуються ВСІХ майстрів.
// Режими:
//   merge   (за замовчуванням) — повертає лише те, чого зараз немає (видалене); новіші дані не чіпає;
//   replace — вузол цілком стає таким, як у копії (усе, що з'явилося після копії, зникне).
// Чого в копії немає: чати, timeslots, сповіщення, push-токени. Після відновлення записів слоти розкладу
// перевірте в адмінці (за потреби — перегенерувати).
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const DB_URL = "https://juno-booking-default-rtdb.europe-west1.firebasedatabase.app";
const BUCKET = "juno-booking.firebasestorage.app";
const CHUNK = 500; // шляхів на один update

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// Шлях усередині копії; у файлі відкату ключі можуть бути складені («bookings/<uid>») — їх беремо напряму
const getAt = (obj, p) => (isObj(obj) && Object.prototype.hasOwnProperty.call(obj, p) ? obj[p]
  : p.split("/").filter(Boolean).reduce((o, k) => (isObj(o) ? o[k] : undefined), obj));

// merge: шляхи (відносно кореня) з копії, яких зараз немає. Конфлікти (є і там, і там, але різні) — лишаємо поточне.
function mergePlan(cur, bak, base, out = { upd: {}, added: 0, conflicts: 0 }) {
  if (bak === undefined || bak === null) return out;
  if (cur === undefined || cur === null) { out.upd[base] = bak; out.added++; return out; }
  if (isObj(cur) && isObj(bak)) {
    for (const k of Object.keys(bak)) mergePlan(cur[k], bak[k], `${base}/${k}`, out);
    return out;
  }
  if (JSON.stringify(cur) !== JSON.stringify(bak)) out.conflicts++;
  return out;
}

// Прибирає з плану записи, які вже лежать в архіві; повертає скільки
function dropArchived(upd, archive) {
  let n = 0;
  for (const p of Object.keys(upd)) {
    const [node, uid, id] = p.split("/");
    if (node !== "bookings") continue;
    if (id) { if (archive[uid]?.[id]) { delete upd[p]; n++; } continue; }
    const strip = (list, u) => Object.fromEntries(Object.entries(list || {}).filter(([k]) => { const dup = !!archive[u]?.[k]; if (dup) n++; return !dup; }));
    upd[p] = uid ? strip(upd[p], uid) : Object.fromEntries(Object.entries(upd[p] || {}).map(([u, l]) => [u, strip(l, u)]));
    if (!Object.keys(upd[p]).length) delete upd[p];
  }
  return n;
}

// План відновлення: keys — шляхи всередині копії (bookings, bookings/<uid>, users/<uid>/name …)
function planRestore(current, backup, keys, mode) {
  const upd = {}, report = [];
  for (const key of keys) {
    const bak = getAt(backup, key), cur = current[key];
    if (bak === undefined) { report.push({ key, note: "немає в копії — пропуск" }); continue; }
    if (mode === "replace") {
      const same = JSON.stringify(cur ?? null) === JSON.stringify(bak);
      if (!same) upd[key] = bak;
      report.push({ key, note: same ? "без змін" : "буде замінено цілком",
        now: isObj(cur) ? Object.keys(cur).length : cur == null ? 0 : 1, backup: isObj(bak) ? Object.keys(bak).length : 1 });
    } else {
      const r = mergePlan(cur, bak, key);
      Object.assign(upd, r.upd);
      report.push({ key, note: r.added ? `повернеться: ${r.added}` : "нічого повертати", conflicts: r.conflicts });
    }
  }
  return { upd, report };
}

function parseArgs(argv) {
  const a = { mode: "merge" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--apply" || k === "--yes" || k === "--global") a[k.slice(2)] = true;
    else if (k.startsWith("--")) a[k.slice(2)] = argv[++i];
  }
  return a;
}

const ask = (q) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (ans) => { rl.close(); res(ans.trim()); });
});

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const target = a.global ? "_global" : a.iid;
  if (!target || (!a.date && !a.file) || !["merge", "replace"].includes(a.mode) || (a.date && !/^\d{4}-\d{2}-\d{2}$/.test(a.date))) {
    console.error("Використання: --iid <iid> | --global, --date YYYY-MM-DD | --file <json>, [--keys a,b/c] [--mode merge|replace] [--apply] [--yes]");
    process.exit(2);
  }
  const admin = require("firebase-admin");
  admin.initializeApp({ databaseURL: DB_URL, storageBucket: BUCKET }); // з FIREBASE_DATABASE_EMULATOR_HOST SDK сам іде в емулятор
  const db = admin.database();

  // 1. Копія
  let file;
  if (a.file) file = JSON.parse(fs.readFileSync(a.file, "utf8"));
  else {
    const [buf] = await admin.storage().bucket().file(`backups/${a.date}/${target}.json`).download();
    file = JSON.parse(buf.toString("utf8"));
  }
  if (!a.global && file.iid && file.iid !== target) throw new Error(`копія належить ${file.iid}, а не ${target}`);
  const backup = file.data || {};
  const keys = a.keys ? a.keys.split(",").map((s) => s.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean) : Object.keys(backup);
  const root = a.global ? "" : `instructors/${target}/`;
  console.log(`Копія: ${a.file || `backups/${a.date}/${target}.json`} (збережено ${file.savedAt ? new Date(file.savedAt).toLocaleString("uk") : "?"}), режим: ${a.mode}`);

  // 2. Поточні значення тих самих вузлів
  const current = {};
  for (const k of keys) current[k] = (await db.ref(root + k).get()).val();

  // 3. План
  const { upd, report } = planRestore(current, backup, keys, a.mode);
  // Записи, які після копії пішли в архів, у bookings не повертаємо (інакше вони вважались би новими)
  const skipped = a.global || a.mode === "replace" ? 0 : dropArchived(upd, (await db.ref(root + "bookings_archive").get()).val() || {});
  if (skipped) console.log(` • записів уже в архіві — не повертаємо: ${skipped}`);
  for (const r of report) console.log(` • ${r.key}: ${r.note}${r.conflicts ? ` (відрізняються й лишаться як зараз: ${r.conflicts})` : ""}${r.now !== undefined ? ` [зараз ${r.now} → у копії ${r.backup}]` : ""}`);
  const paths = Object.keys(upd);
  if (!paths.length) { console.log("Змін немає."); process.exit(0); }
  if (!a.apply) { console.log(`\nЛише перегляд: ${paths.length} шлях(ів) до запису. Щоб записати — додайте --apply.`); process.exit(0); }

  // 4. Підтвердження
  if (!a.yes) {
    const ans = await ask(`\nЗаписати ${paths.length} шлях(ів) у ${root || "корінь бази"}? Для підтвердження введіть «${target}»: `);
    if (ans !== target) { console.log("Скасовано."); process.exit(1); }
  }

  // 5. Файл відкату: поточні значення вузлів, які зміняться (формат як у копії → можна відновити з --mode replace)
  const undo = {};
  for (const k of keys) if (paths.some((p) => p === k || p.startsWith(k + "/"))) undo[k] = current[k];
  const undoFile = path.resolve(`restore-undo-${target}-${Date.now()}.json`);
  fs.writeFileSync(undoFile, JSON.stringify({ iid: a.global ? undefined : target, savedAt: Date.now(), trigger: "restore-undo", data: undo }));
  console.log(`Відкат збережено: ${undoFile}`);

  // 6. Запис частинами. Мітка для сервера: записи з копії — не нові (без перевірок, скасувань і сповіщень клієнтам).
  // Не знімаємо її одразу: тригери бази спрацьовують із запізненням, мітка сама втрачає чинність за 15 хв.
  if (!a.global && paths.some((p) => p === "bookings" || p.startsWith("bookings/"))) await db.ref(`system/restoring/${target}`).set(Date.now() + 15 * 60000);
  for (let i = 0; i < paths.length; i += CHUNK) {
    const part = {};
    for (const p of paths.slice(i, i + CHUNK)) part[root + p] = upd[p];
    await db.ref().update(part);
  }
  console.log(`Готово: записано ${paths.length} шлях(ів). Відкат: ${a.global ? "--global" : `--iid ${target}`} --file ${undoFile} --keys ${Object.keys(undo).join(",")} --mode replace --apply`);
  process.exit(0);
}

if (require.main === module) main().catch((e) => { console.error("Помилка:", e?.message || e); process.exit(1); });
module.exports = { dropArchived, planRestore, mergePlan, getAt, parseArgs };
