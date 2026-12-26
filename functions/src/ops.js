// Службове: форма зв'язку, журнал помилок, архів, резервні копії, Telegram.
// Частина Cloud Functions (точка входу — functions/index.js).
const { VENDOR_EMAIL, admin, crypto, db, iRef, kyivDateKey, listInstructorIds, loadInst, onRequest, onSchedule, onValueWritten, tgOnConfigToken, tgWebhook } = require("./base");
const { pushAdmin, pushMaster, pushStudent } = require("./notify");
const { t } = require("./base");
const { hash, hit, ipAllowed, ipsOf } = require("../ipRate");

// ─── Форма зв'язку лендингу (landing/ → /api/contact) ──────────────
// Публічний POST без авторизації: honeypot-поле "website", валідація довжин,
// обмеження частоти за хешем IP (30 с між запитами, до 5 за годину). Повідомлення
// зберігаються в system/contactMessages (читає лише суперадмін, вкладка "Звернення").
// invoker:"public" — без нього Cloud Run відповідав 403 до виклику функції (форма лендингу й моніторинг не працювали)
const CONTACT_PER_DAY = 100;
exports.submitContact = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  try {
    const b = req.body || {};
    if (b.website) { res.status(200).json({ ok: true }); return; } // бот заповнив приховане поле
    const name = String(b.name || "").trim().slice(0, 80);
    const email = String(b.email || "").trim().slice(0, 120);
    const phone = String(b.phone || "").trim().slice(0, 30);
    const message = String(b.message || "").trim().slice(0, 2000);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 5) {
      res.status(400).json({ ok: false, error: "invalid" }); return;
    }
    const now = Date.now();
    const ipHash = hash(ipsOf(req).first);
    if (!(await ipAllowed(db, req, "contactRate", 5, 3600000, 30000))) { res.status(429).json({ ok: false, error: "rate" }); return; }
    // Загальна стеля на добу (на випадок ботів із різних IP): понад CONTACT_PER_DAY — 429
    const day = kyivDateKey(now);
    const daily = await db.ref("system/contactDaily").transaction(cur => {
      const c = cur && cur.d === day ? cur : { d: day, n: 0 };
      if (c.n >= CONTACT_PER_DAY) return;
      c.n += 1;
      return c;
    });
    if (!daily.committed) { res.status(429).json({ ok: false, error: "rate" }); return; }
    await db.ref("system/contactMessages").push({ name, email, phone, message, at: now, ip: ipHash, status: "new" });
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("submitContact error:", e);
    res.status(500).json({ ok: false });
  }
});

// ─── Скарги та пропозиції із застосунків (кнопка в профілі) ─────────
// Лише для входу з акаунтом (гості/анонімні — ні). Лежать поруч зі зверненнями лендингу, у вкладці «Звернення»:
// майстер скарг своїх клієнтів не бачить. Ім'я й телефон беремо з бази/токена, а не з запиту — підписатись іншим не можна.
// Ліміт: 5 на добу з акаунта, 30 с між ними, FEEDBACK_PER_DAY на всіх.
const FEEDBACK_PER_DAY = 200;
const FEEDBACK_KINDS = { complaint: "Скарга", idea: "Ідея", bug: "Помилка" };
exports.submitFeedback = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  try {
    const caller = await admin.auth().verifyIdToken((req.get("Authorization") || "").replace(/^Bearer /, "")).catch(() => null);
    if (!caller || caller.firebase?.sign_in_provider === "anonymous") { res.status(401).json({ ok: false, error: "unauthorized" }); return; }
    const b = req.body || {};
    const kind = Object.hasOwn(FEEDBACK_KINDS, b.kind) ? b.kind : null;
    const message = String(b.message || "").trim().slice(0, 2000);
    const app = b.app === "client" ? "client" : "admin";
    if (!kind || message.length < 5) { res.status(400).json({ ok: false, error: "invalid" }); return; }
    const uid = caller.uid, now = Date.now();
    if (!(await hit(db, `system/feedbackRate/${uid}`, 5, 86400000, 30000))) { res.status(429).json({ ok: false, error: "rate" }); return; }
    if (!(await hit(db, "system/feedbackRate/all", FEEDBACK_PER_DAY, 86400000))) { res.status(429).json({ ok: false, error: "rate" }); return; }
    // iid — лише якщо людина справді клієнт або майстер цього акаунта
    const iid = typeof b.iid === "string" && /^[\w-]{1,128}$/.test(b.iid) ? b.iid : null;
    const row = iid && iid !== uid ? (await iRef(iid, `${app === "client" ? "users" : "staff"}/${uid}`).get()).val() : null;
    const own = iid === uid ? (await iRef(iid, "admin_settings/profile").get()).val() : null;
    const who = row?.profile || row || own || {}; // клієнт — users/{uid}/profile, майстер салону — staff/{uid}
    await db.ref("system/contactMessages").push({
      kind, app, message, uid, at: now, status: "new",
      iid: row || iid === uid ? iid : null,
      name: String(who.name || caller.name || "Без імені").slice(0, 80),
      email: String(caller.email || "").slice(0, 120),
      phone: String(caller.phone_number || who.phone || "").slice(0, 30),
      version: String(b.version || "").slice(0, 20),
    });
    // Відповідь — після сповіщення: коли відповідь надіслано, сервер може зупинити функцію
    const owner = await admin.auth().getUserByEmail(VENDOR_EMAIL).catch(() => null);
    if (owner) await pushAdmin(owner.uid, `📨 ${FEEDBACK_KINDS[kind]} (${app === "client" ? "клієнт" : "майстер"})`, message.slice(0, 120), {}).catch(() => {});
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("submitFeedback error:", e);
    if (!res.headersSent) res.status(500).json({ ok: false });
  }
});

// Відповідь на звернення з панелі (лише суперадмін). Одна на звернення: лягає у feedback_replies/{uid}/{id} — читає лише
// автор звернення (майстер скарг своїх клієнтів не бачить), і людині йде push без тексту відповіді.
exports.replyFeedback = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  try {
    const caller = await admin.auth().verifyIdToken((req.get("Authorization") || "").replace(/^Bearer /, "")).catch(() => null);
    if (!caller || caller.email !== VENDOR_EMAIL || caller.email_verified !== true) { res.status(403).json({ ok: false, error: "forbidden" }); return; }
    const { id, text } = req.body || {};
    const reply = String(text || "").trim().slice(0, 2000);
    if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || reply.length < 2) { res.status(400).json({ ok: false, error: "invalid" }); return; }
    const m = (await db.ref(`system/contactMessages/${id}`).get()).val();
    if (!m) { res.status(404).json({ ok: false, error: "gone" }); return; }
    if (!m.uid) { res.status(400).json({ ok: false, error: "no-account" }); return; } // форма на лендингу — відповідають поштою
    if (m.reply) { res.status(409).json({ ok: false, error: "replied" }); return; }
    const at = Date.now();
    await db.ref().update({
      [`system/contactMessages/${id}/reply`]: reply,
      [`system/contactMessages/${id}/replyAt`]: at,
      [`system/contactMessages/${id}/status`]: "done",
      [`feedback_replies/${m.uid}/${id}`]: { app: m.app, kind: m.kind, message: String(m.message || "").slice(0, 2000), reply, at },
    });
    const title = (L) => t(L, "📨 Відповідь на ваше звернення"), body = (L) => t(L, "Відкрийте профіль, щоб прочитати");
    const pushed = !m.iid ? false : await (m.app === "client"
      ? pushStudent(m.iid, m.uid, title, body, { url: "https://aldemi.com.ua/junoclient/cabinet/profile" })
      : pushMaster(m.iid, m.uid, title, body, { url: "https://aldemi.com.ua/junoadmin/?feedback=1" })).catch(() => false);
    res.status(200).json({ ok: true, pushed: !!pushed });
  } catch (e) {
    console.error("replyFeedback error:", e);
    if (!res.headersSent) res.status(500).json({ ok: false });
  }
});

// ─── Моніторинг помилок (адмінка і застосунок клієнта → /api/report-error) ──────
// Публічний POST без авторизації (помилка може статись до входу). Захист: ліміт 20 запитів/хв
// за хешем IP, обрізання довжин, групування за відбитком (повтор лише збільшує лічильник).
// Дані — system/errorLog/{відбиток} (читає лише суперадмін, вкладка "Помилки"). Про НОВУ
// помилку власнику йде push (не частіше ніж раз на 10 хв), а в Cloud Logging — console.error.
const NEW_ERRORS_PER_DAY = 300;
exports.reportError = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  try {
    let b = req.body || {};
    if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
    const message = String(b.message || "").trim().slice(0, 300);
    if (!message) { res.status(400).json({ ok: false }); return; }
    const app = b.app === "client" ? "client" : "admin";
    const stack = String(b.stack || "").slice(0, 1500);
    const url = String(b.url || "").replace(/[?#].*$/, "").slice(0, 160);
    const version = String(b.version || "").slice(0, 20);
    const ua = String(b.ua || req.get("user-agent") || "").slice(0, 160);
    const now = Date.now();
    if (!(await ipAllowed(db, req, "errorRate", 20, 60000))) { res.status(429).json({ ok: false }); return; }
    const fp = crypto.createHash("sha1").update(`${app}|${message}|${stack.split("\n").slice(0, 2).join("|")}`).digest("hex").slice(0, 16);
    // Стеля НОВИХ відбитків на добу: смітник із різних IP не роздує журнал (повтори відомих помилок рахуються далі)
    const day = kyivDateKey(now);
    const meta = (await db.ref("system/errorLogMeta/daily").get()).val();
    if (meta && meta.d === day && meta.n >= NEW_ERRORS_PER_DAY && !(await db.ref(`system/errorLog/${fp}`).get()).exists()) {
      res.status(200).json({ ok: true }); return; // ліміт нових на сьогодні — не записуємо
    }
    let isNew = false;
    await db.ref(`system/errorLog/${fp}`).transaction(cur => {
      isNew = !cur;
      return cur
        ? { ...cur, count: (cur.count || 1) + 1, last: now, version, url, ua }
        : { app, message, stack, url, version, ua, count: 1, first: now, last: now };
    });
    if (!isNew) { res.status(200).json({ ok: true }); return; }
    await db.ref("system/errorLogMeta/daily").transaction(cur => (cur && cur.d === day ? { d: day, n: (cur.n || 0) + 1 } : { d: day, n: 1 }));
    console.error(`clientError [${app} ${version}] ${message}\n${stack}`);
    const push = await db.ref("system/errorLogMeta/lastPush").transaction(cur => (cur && now - cur < 600000 ? undefined : now));
    if (!push.committed) { res.status(200).json({ ok: true }); return; }
    const owner = await admin.auth().getUserByEmail(VENDOR_EMAIL).catch(() => null);
    if (owner) await pushAdmin(owner.uid, `🐞 Нова помилка (${app === "client" ? "клієнт" : "адмінка"} ${version})`, message.slice(0, 120), {}).catch(() => {});
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("reportError error:", e);
    if (!res.headersSent) res.status(500).json({ ok: false });
  }
});

// Щодня прибирає журнал помилок старше 14 діб і лічильники частоти
exports.cleanupErrorLog = onSchedule({ schedule: "every 24 hours", region: "europe-west1" }, async () => {
  const now = Date.now();
  const log = (await db.ref("system/errorLog").get()).val() || {};
  const upd = {};
  for (const [k, v] of Object.entries(log)) if (!v || (v.last || 0) < now - 14 * 86400000) upd[`system/errorLog/${k}`] = null;
  const rate = (await db.ref("system/errorRate").get()).val() || {};
  for (const [k, v] of Object.entries(rate)) if (!v || (v.w || 0) < now - 3600000) upd[`system/errorRate/${k}`] = null;
  const ctRate = (await db.ref("system/contactRate").get()).val() || {};
  for (const [k, v] of Object.entries(ctRate)) if (!v || (v.w || 0) < now - 3600000) upd[`system/contactRate/${k}`] = null;
  const fbRate = (await db.ref("system/feedbackRate").get()).val() || {};
  for (const [k, v] of Object.entries(fbRate)) if (!v || (v.w || 0) < now - 86400000) upd[`system/feedbackRate/${k}`] = null;
  // Оброблені звернення старші за рік — прибираємо (необроблені лишаються, доки їх не розглянуть)
  const msgs = (await db.ref("system/contactMessages").get()).val() || {};
  for (const [k, m] of Object.entries(msgs)) if (m?.status === "done" && (m.at || 0) < now - 365 * 86400000) upd[`system/contactMessages/${k}`] = null;
  const replies = (await db.ref("feedback_replies").get()).val() || {};
  for (const [u, list] of Object.entries(replies)) for (const [k, r] of Object.entries(list || {})) if ((r?.at || 0) < now - 365 * 86400000) upd[`feedback_replies/${u}/${k}`] = null;
  const pkRate = (await db.ref("system/passkeyRate").get()).val() || {};
  for (const [k, v] of Object.entries(pkRate)) if (!v || (v.w || 0) < now - 3600000) upd[`system/passkeyRate/${k}`] = null;
  const tgRate = (await db.ref("system/tgLoginRate").get()).val() || {};
  for (const [k, v] of Object.entries(tgRate)) if (!v || (v.w || 0) < now - 3600000) upd[`system/tgLoginRate/${k}`] = null;
  // Невикористані коди Telegram (прив'язка кабінету, вхід) — живуть хвилини
  for (const node of ["tg_codes", "tg_login_wait", "tg_logins"]) {
    const all = (await db.ref(node).get()).val() || {};
    for (const [k, v] of Object.entries(all)) if (!((v?.at || 0) > now - 3600000)) upd[`${node}/${k}`] = null;
  }
  // Невикористані челенджі passkey (живуть 5 хв) — щоб запити без входу не роздували базу
  try {
    const oldCh = (await db.ref("passkey_challenges").orderByChild("at").endAt(now - 3600000).limitToFirst(5000).get()).val() || {};
    for (const k of Object.keys(oldCh)) upd[`passkey_challenges/${k}`] = null;
  } catch (e) { console.warn("cleanup passkey_challenges:", e.message); } // без індексу (старі правила) — пропускаємо, решта чистки йде далі
  if (Object.keys(upd).length) await db.ref().update(upd);
});

// ─── Архів старих записів ────────────────────────────────────────────
// Щоночі переносить записи, старші за ARCHIVE_AFTER_DAYS, з bookings/{uid}/{id} у bookings_archive/{uid}/{id}
// (той самий вигляд). Адмінка й клієнт тримають живу підписку лише на bookings — тож її розмір більше не росте
// з історією; статистика, картка клієнта й шаблони довантажують архів разово, коли потрібен.
// Не переносимо: очікувані (pending) і записи з боргом. Заодно чистимо sentReminders цих записів і старі дати remind_idx.
const ARCHIVE_AFTER_DAYS = 365;
function archivePlan(bookings, cutoff) {
  const upd = {};
  let n = 0;
  for (const [uid, bks] of Object.entries(bookings || {})) {
    if (!bks || typeof bks !== "object") continue;
    for (const [id, b] of Object.entries(bks)) {
      if (!b || typeof b !== "object" || typeof b.date !== "string" || !b.date || b.date >= cutoff) continue;
      if (b.status === "pending" || Number(b.debtAmount) > 0) continue;
      upd[`bookings_archive/${uid}/${id}`] = b;
      upd[`bookings/${uid}/${id}`] = null;
      upd[`sentReminders/${uid}/${id}`] = null;
      n++;
    }
  }
  return { upd, n };
}
exports.archiveOldBookings = onSchedule(
  { schedule: "every day 03:40", timeZone: "Europe/Kyiv", region: "europe-west1", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    const now = Date.now();
    const cutoff = kyivDateKey(now - ARCHIVE_AFTER_DAYS * 86400000);
    const idxBefore = kyivDateKey(now - 3 * 86400000);
    let total = 0;
    for (const iid of await listInstructorIds()) {
      try {
        // Лише записи до порогу — запит за датою по кожному клієнту був би дорожчим, тож читаємо вузол раз на добу
        const bookings = (await iRef(iid, "bookings").get()).val();
        const { upd, n } = archivePlan(bookings, cutoff);
        const oldIdx = (await iRef(iid, "remind_idx").orderByKey().endAt(idxBefore).get()).val();
        Object.keys(oldIdx || {}).forEach((d) => { upd[`remind_idx/${d}`] = null; });
        // Архів пишемо раніше за видалення: спершу всі bookings_archive, потім решту
        const e = Object.entries(upd);
        const first = e.filter(([k]) => k.startsWith("bookings_archive/")), rest = e.filter(([k]) => !k.startsWith("bookings_archive/"));
        for (const part of [first, rest]) for (let i = 0; i < part.length; i += 300) await iRef(iid).update(Object.fromEntries(part.slice(i, i + 300)));
        total += n;
      } catch (e) { console.error(`archiveOldBookings ${iid}:`, e?.message || e); }
    }
    console.log(`archiveOldBookings: перенесено ${total}, поріг ${cutoff}`);
  }
);

// ─── Резервна копія записів ──────────────────────────────────────────
// Щоночі (03:00 за Києвом) складає JSON-копію даних кожного майстра в Cloud Storage:
// backups/{YYYY-MM-DD}/{iid}.json. Працює ЛИШЕ коли суперадмін увімкнув тумблер
// (system/backupEnabled = true у суперадмінці). Зберігає 30 днів, старіші видаляє.
// Не копіюються: чати, timeslots (відновлюються генерацією), сповіщення, push-токени.
// Статус останнього запуску пишеться в system/backupStatus (видно в суперадмінці).
const BACKUP_BUCKET = "juno-booking.firebasestorage.app";
const BACKUP_KEEP_DAYS = 30;
const BACKUP_KEYS = [
  "bookings", "bookings_archive", "bookings_by_phone", "users", "admin_settings", "admin_data",
  "dayNotes", "studentColors", "license", "reviews", "activeStudents",
  // салон: склад, графіки/ціни майстрів, публічний список майстрів, клієнти майстрів; шаблони пушів майстра
  "staff", "master_settings", "masters", "masterClients", "pushTemplates", "groupSeats", "queue",
];
// Глобальні вузли (поза instructors): салони, слаги сторінок запису, індекси — окремим файлом _global.json
const BACKUP_GLOBAL_KEYS = ["salons", "slugs", "staff_index", "instructor_index"];

// Саме копіювання. Викликається і нічним розкладом (якщо тумблер увімкнено), і кнопкою
// "Зробити копію зараз" (system/backupRequest) — вона працює незалежно від тумблера.
async function runBackup(trigger) {
  const startedAt = Date.now();
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" }); // YYYY-MM-DD
  try {
    const bucket = admin.storage().bucket(BACKUP_BUCKET);
    // Читаємо лише потрібні вузли кожного майстра (не все дерево з чатами й слотами — економія трафіку RTDB)
    let count = 0, bytes = 0, failed = 0;

    for (const iid of await listInstructorIds()) {
      try {
        const data = await loadInst(iid, BACKUP_KEYS);
        const body = JSON.stringify({ iid, date, savedAt: startedAt, trigger, data });
        await bucket.file(`backups/${date}/${iid}.json`).save(body, { contentType: "application/json", resumable: false });
        count++; bytes += Buffer.byteLength(body);
      } catch (e) { failed++; console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
    try {
      const global = {};
      await Promise.all(BACKUP_GLOBAL_KEYS.map(async (k) => { const v = (await db.ref(k).get()).val(); if (v != null) global[k] = v; }));
      const body = JSON.stringify({ date, savedAt: startedAt, trigger, data: global });
      await bucket.file(`backups/${date}/_global.json`).save(body, { contentType: "application/json", resumable: false });
      bytes += Buffer.byteLength(body);
    } catch (e) { failed++; console.error("global backup failed:", e?.message || e); }

    // Видаляємо копії старші за BACKUP_KEEP_DAYS днів
    const cutoff = new Date(startedAt - BACKUP_KEEP_DAYS * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
    const [files] = await bucket.getFiles({ prefix: "backups/" });
    let removed = 0;
    for (const f of files) {
      const m = /^backups\/(\d{4}-\d{2}-\d{2})\//.exec(f.name);
      if (m && m[1] < cutoff) { await f.delete().catch(() => {}); removed++; }
    }

    await db.ref("system/backupStatus").set({ ok: failed === 0, at: Date.now(), date, instructors: count, failed, bytes, removed, trigger, ...(failed ? { error: `не вдалося зберегти: ${failed}` } : {}) });
    console.log(`backup(${trigger}): ${failed ? "partial" : "ok"} date=${date} instructors=${count} failed=${failed} bytes=${bytes} removed=${removed}`);
  } catch (e) {
    console.error("backup error:", e);
    await db.ref("system/backupStatus").set({ ok: false, at: Date.now(), date, trigger, error: String(e?.message || e).slice(0, 300) }).catch(() => {});
  }
}

exports.nightlyBackup = onSchedule(
  { schedule: "every day 03:00", timeZone: "Europe/Kyiv", region: "europe-west1", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    const enabled = (await db.ref("system/backupEnabled").get()).val() === true;
    if (!enabled) { console.log("nightlyBackup: вимкнено в суперадмінці — пропуск"); return; }
    await runBackup("schedule");
  }
);

// Кнопка "Зробити копію зараз" у суперадмінці пише system/backupRequest = Date.now()
exports.manualBackup = onValueWritten(
  { ref: "system/backupRequest", region: "europe-west1", timeoutSeconds: 540, memory: "512MiB" },
  async (event) => {
    if (!event.data.after.val()) return;
    await runBackup("manual");
  }
);

// ── Telegram-бот (див. functions/telegram.js) ──
exports.telegramWebhook = onRequest({ region: "europe-west1", invoker: "public" }, (req, res) => tgWebhook(req, res));
exports.onTelegramConfig = onValueWritten({ ref: "_config/telegram/token", region: "europe-west1" }, (event) => tgOnConfigToken(event));
// Вхід клієнта через Telegram (custom token Firebase; потрібна та сама роль IAM, що й для passkey)
exports.telegramLogin = onRequest({ region: "europe-west1", cors: true, invoker: "public" },
  (req, res) => require("../telegram").loginHandler(req, res, (uid) => admin.auth().createCustomToken(uid)));

// Для інших модулів functions/src
Object.assign(exports, { BACKUP_BUCKET });
