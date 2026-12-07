const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onValueCreated, onValueUpdated, onValueWritten } = require("firebase-functions/v2/database");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const { blockRangeUpdates, restoreRangeUpdates, slotIdAt } = require("./slotRules");
const crypto = require("crypto");

admin.initializeApp();
const db = admin.database();

const OFFER_WINDOW_MS = 30 * 60 * 1000; // 30 хвилин

// Хелпер: перевести "YYYY-MM-DDTHH:MM" за київським часом у абсолютні мс.
// На відміну від фіксованого зсуву "+03:00", коректно враховує DST
// (Київ — UTC+2 взимку, UTC+3 влітку).
function kyivLocalToMs(dateStr, timeStr) {
  // «Бита» дата/час (не рядок, 2026-13-45, 99:99) → NaN: виклик не падає, а порівняння з NaN просто false
  if (typeof dateStr !== "string" || typeof timeStr !== "string") return NaN;
  const [hh, mm] = timeStr.split(":");
  const guessMs = new Date(`${dateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`).getTime();
  if (!Number.isFinite(guessMs)) return NaN;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Kiev", hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(guessMs).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const asUtcIfKyivPartsWereUtc = Date.UTC(
    parts.year, parts.month - 1, parts.day, parts.hour === "24" ? 0 : parts.hour, parts.minute, parts.second
  );
  const offsetMs = asUtcIfKyivPartsWereUtc - guessMs;
  return guessMs - offsetMs;
}

// Хелпер: корінь дерева конкретного майстра
function iRef(iid, path) {
  return db.ref(path ? `instructors/${iid}/${path}` : `instructors/${iid}`);
}

// Напрямок послуг майстра (admin_settings/direction) → слова «майстер/клієнт/запис» у сповіщеннях і чаті
const { translate: translateTerms, normDirection } = require("./terms.cjs");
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
const { t, fmtDate, fmtDateLong, fmtTsDate, normLang, LOCALE } = require("./i18n.cjs");
const { tgSendToStudent, handleWebhook: tgWebhook, onConfigToken: tgOnConfigToken } = require("./telegram");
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

// Хелпер: зберегти сповіщення в RTDB для студента
async function saveNotification(iid, uid, title, body, type = "system") {
  const L = await studentLang(iid, uid);
  title = await tr(iid, textFor(title, L), L); body = await tr(iid, textFor(body, L), L);
  const ts = Date.now();
  const time = new Date(ts).toLocaleTimeString(LOCALE[L], { hour: "2-digit", minute: "2-digit" });
  const date = new Date(ts).toLocaleDateString(LOCALE[L], { day: "2-digit", month: "2-digit", year: "numeric" });
  await iRef(iid, `notifications/${uid}`).push({ title, body, type, ts, time, date }).catch(() => {});
}

// Хелпер: зібрати токени всіх пристроїв з вузла { deviceId: token, ... }
function collectDeviceTokens(devicesVal) {
  if (!devicesVal || typeof devicesVal !== "object") return [];
  return Object.entries(devicesVal).filter(([, t]) => !!t);
}

// Хелпер: відправити push студенту (на всі зареєстровані пристрої —
// студент міг заходити і з ПК, і з телефону, кожен пристрій має свій токен)
async function pushStudent(iid, uid, title, body, data = {}) {
  const L = await studentLang(iid, uid);
  title = await tr(iid, textFor(title, L), L); body = await tr(iid, textFor(body, L), L);
  const snap = await iRef(iid, `users/${uid}/fcmTokens`).get();
  const devices = collectDeviceTokens(snap.val());
  const link = data.url || "https://aldemi.com.ua/junoclient/cabinet";
  // Telegram (якщо клієнт підключив бота) — паралельно з push; доставка хоч одним каналом = true
  let sent = await tgSendToStudent(iid, uid, title, body, link, L).catch(() => false);
  if (!devices.length) return sent;
  for (const [deviceId, token] of devices) {
    try {
      // Data-only push — title/body/url у data (клієнт читає payload.data),
      // без notification, щоб браузер не показав дубль поверх showNotification().
      await admin.messaging().send({
        token,
        data: Object.fromEntries(Object.entries({ title, body, url: link, ...data }).map(([k,v]) => [k, String(v)])),
        webpush: {
          fcmOptions: { link },
        },
      });
      sent = true;
    } catch (e) {
      if (e.code === "messaging/registration-token-not-registered" ||
          e.code === "messaging/invalid-registration-token") {
        // Чистимо ОБИДВІ копії токена цього пристрою — studentTokens це окремий
        // індекс для broadcast-розсилок (flushSlotFreedQueue, unlockVipSlots), і
        // якщо його не чистити тут, студент назавжди лишається у списку
        // розсилки, хоча реальний токен вже видалено — пуш мовчки не
        // відправляється щоразу.
        await iRef(iid, `users/${uid}/fcmTokens/${deviceId}`).remove().catch(() => {});
        await iRef(iid, `studentTokens/${uid}/${deviceId}`).remove().catch(() => {});
      }
    }
  }
  return sent;
}

// Ключ черги: власник/«Один майстер» — "2026-06-10_09:00", календар майстра салону — "{masterId}~2026-06-10_09:00"
const queueKeyOf = (iid, master, date, time) => `${master && master !== iid ? master + "~" : ""}${date}_${time}`;
function parseSlotKey(key) {
  const s = String(key || "");
  const i = s.indexOf("~");
  const master = i > 0 ? s.slice(0, i) : null;
  const rest = i > 0 ? s.slice(i + 1) : s;
  const sep = rest.lastIndexOf("_");
  return { master, date: rest.slice(0, sep), time: rest.slice(sep + 1) };
}

// Хелпер: запросити наступного в черзі для слота.
// freedDurationHours — тривалість щойно скасованого запису: якщо відома,
// саме на неї треба записати клієнта з черги, а не на його власний вибір при
// вступі в чергу (інакше 2-годинний запис звільняється, а бронюється лише 1 год).
async function inviteNextInQueue(iid, slotKey, excludeUids = [], freedDurationHours = null) {
  const entriesSnap = await iRef(iid, `queue/${slotKey}/entries`).get();
  if (!entriesSnap.exists()) return;
  const entries = Object.entries(entriesSnap.val())
    .map(([uid, e]) => ({ uid, ...e }))
    .filter(e => e.status === "waiting" && !excludeUids.includes(e.uid))
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!entries.length) return;
  const next = entries[0];
  const upd = { status: "offered" };
  if (freedDurationHours) upd.offerDurationHours = freedDurationHours;
  await iRef(iid, `queue/${slotKey}/entries/${next.uid}`).update(upd);
  // onQueueInvite спрацює автоматично
}

// Хелпер: побудувати deep-link на конкретний запис у розкладі адмінки
function buildAdminLink(base, { date, time, uid, bookingId } = {}) {
  const p = new URLSearchParams();
  if (date && date !== "—") p.set("date", date);
  if (time && time !== "—") p.set("time", time);
  if (uid) p.set("uid", uid);
  if (bookingId) p.set("bookingId", bookingId);
  const qs = p.toString();
  return qs ? `${base}/?${qs}` : `${base}/`;
}

// Тривалість для пушів: 1 → «1 год», 1.25 → «1 год 15 хв» (запис із допуслугами не завжди цілий)
function fmtDurH(durH, L = "uk") {
  const min = Math.round((Number(durH) || 1) * 60);
  const h = Math.floor(min / 60), m = min % 60;
  if (normLang(L) === "uk") { // без скорочень: «1 година 15 хвилин»
    const pl = (n, f) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b >= 2 && b <= 4 ? f[1] : f[2]; };
    const hs = `${h} ${pl(h, ["година", "години", "годин"])}`, ms = `${m} ${pl(m, ["хвилина", "хвилини", "хвилин"])}`;
    return h === 0 ? ms : m === 0 ? hs : `${hs} ${ms}`;
  }
  return h === 0 ? t(L, "{m} хв", { m }) : m === 0 ? t(L, "{h} год", { h }) : t(L, "{h} год {m} хв", { h, m });
}

// Допуслуги запису одним рядком: «Покриття, Дизайн» (знімок addons у записі)
function addonsText(after) {
  const raw = after.addons;
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
  return list.map((a) => String(a?.name || "").trim()).filter(Boolean).join(", ");
}

// Формат тексту пуша "Запис перенесено": ім'я · послуга тривалість / з дати на дату
function buildRescheduleBody(after, name, date, time, L = "uk") {
  const svc = after.serviceName || after.service || "";
  const durH = after.durationHours || (after.durMin ? after.durMin / 60 : 1);
  const [od, ot] = String(after.rescheduledFrom || "").split(" ");
  const fmtD = (d) => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d || ""); return m ? `${m[2]}.${m[1]}` : (d || "—"); };
  const line1 = svc ? `${name} · ${svc} ${fmtDurH(durH, L)}` : `${name} · ${fmtDurH(durH, L)}`;
  return `${line1}\n${t(L, "з {od} о {ot} на {nd} о {nt}", { od: fmtD(od), ot: ot || "—", nd: fmtD(date), nt: time })}`;
}

// Формат тексту пуша "Новий запис": ім'я · послуга тривалість / дата о час · телефон
function buildNewBookingBody(after, name, date, time, L = "uk") {
  const svc = after.serviceName || after.service || "";
  const durH = after.durationHours || (after.durMin ? after.durMin / 60 : 1);
  const phone = after.phone || after.studentPhone || "";
  const line1 = svc ? `${name} · ${svc} ${fmtDurH(durH, L)}` : `${name} · ${fmtDurH(durH, L)}`;
  const line2 = phone ? t(L, "{date} о {time} · {phone}", { date: fmtDateLong(L, date), time, phone }) : t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
  const note = String(after.studentNote || "").trim();
  const adds = addonsText(after);
  const lines = [line1, ...(adds ? [`➕ ${adds}`] : []), line2, ...(note ? [`💬 ${note}`] : [])];
  return lines.join("\n");
}

// Хелпер: відправити push адміну (на всі зареєстровані пристрої власника)
async function pushAdmin(iid, title, body, data = {}) {
  return pushToStaffDevices(iid, "fcmTokens", title, body, data, await staffLang(iid, null));
}

// Push майстру салону (пристрої майстра лежать у staffTokens/{masterId}); власник і «Один майстер» — pushAdmin
async function pushMaster(iid, masterId, title, body, data = {}) {
  if (!masterId || masterId === iid) return pushAdmin(iid, title, body, data);
  return pushToStaffDevices(iid, `staffTokens/${masterId}`, title, body, data, await staffLang(iid, masterId));
}

// Подія запису: власник отримує завжди, майстер салону (masterId запису) — додатково на свої пристрої
async function pushBookingStaff(iid, booking, title, body, data = {}) {
  const res = await pushAdmin(iid, title, body, data);
  const m = booking && typeof booking.masterId === "string" ? booking.masterId : null;
  if (m && m !== iid) await pushMaster(iid, m, title, body, data).catch(() => false);
  return res;
}

async function pushToStaffDevices(iid, tokensPath, title, body, data = {}, L = "uk") {
  title = await tr(iid, textFor(title, L), L); body = await tr(iid, textFor(body, L), L);
  const snap = await iRef(iid, tokensPath).get();
  const devices = collectDeviceTokens(snap.val());
  console.log(`pushAdmin: iid=${iid} path=${tokensPath} devices=${devices.length}, title="${title}"`);
  if (!devices.length) { console.warn(`pushAdmin: no tokens at instructors/${iid}/${tokensPath}`); return false; }
  const link = data.url || "https://aldemi.com.ua/junoadmin";
  let sent = false;
  for (const [deviceId, token] of devices) {
    try {
      // Data-only push — адмінка читає payload.data (App.jsx + SW), без
      // notification, щоб не було дубля поверх showNotification().
      const result = await admin.messaging().send({
        token,
        data: Object.fromEntries(Object.entries({ title, body, url: link, ...data }).map(([k, v]) => [k, String(v)])),
        webpush: {
          fcmOptions: { link },
        },
      });
      console.log(`pushAdmin OK: ${title} messageId=${result}`);
      sent = true;
    } catch (e) {
      console.error(`pushAdmin error: code=${e.code} msg=${e.message}`);
      // Якщо токен протухнув — очищаємо щоб не повторювати помилку
      if (e.code === "messaging/registration-token-not-registered" ||
          e.code === "messaging/invalid-registration-token") {
        await iRef(iid, `${tokensPath}/${deviceId}`).remove().catch(() => {});
        console.warn(`pushAdmin: stale token removed for device=${deviceId}`);
      }
    }
  }
  return sent;
}

// ─── Шаблони повідомлень (admin_data/templates) ───────────────────
// Хелпер: підставити {ім'я}/{дата}/{час}/... у текст шаблону
// Валюта майстра (admin_settings/currency): шаблони пишуть «{ціна} ₴» — підставляємо суму з символом майстра
const { symbolOf, formatPrice } = require("./currencies.cjs");
async function getCurrencySym(iid) {
  const snap = await iRef(iid, "admin_settings/currency").get().catch(() => null);
  return symbolOf(snap?.val());
}
function renderTemplateBody(body, vars = {}, sym = "₴") {
  let s = body || "";
  // Ім'я майстра не заповнене — прибираємо речення з {майстер}, а не шлемо клієнту «{майстер}»
  for (const k of ["майстер", "інструктор"]) {
    if (k in vars && !vars[k]) s = s.replace(new RegExp(`[ \\t]*[^.!?\\n]*\\{${k}\\}[^.!?\\n]*[.!?]?`, "g"), "").replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
  }
  if (vars["ціна"] != null && vars["ціна"] !== "") {
    const p = String(vars["ціна"]);
    s = s.replace(/\{ціна\}( ?)₴/g, (_, sp) => formatPrice(p, sym, sp));
  }
  return s.replace(/\{[^}]+\}/g, (m) => {
    const key = m.slice(1, -1);
    return vars[key] != null && vars[key] !== "" ? String(vars[key]) : m;
  });
}

// Хелпер: ім'я майстра для {майстер} у шаблонах ({інструктор} — стара назва, лишається для збережених шаблонів)
async function getInstructorName(iid) {
  const snap = await iRef(iid, "admin_settings/profile/name").get().catch(() => null);
  return snap?.val() || "";
}

// Хелпер: за скільки годин до запису надсилається шаблон нагадування (без поля — за 24 год, як раніше)
function reminderHoursOf(tpl) {
  const h = Math.round(Number(tpl?.reminderHours));
  return Number.isFinite(h) && h > 0 ? Math.min(h, 168) : 24;
}
function hasTplTrigger(list, trigger) {
  return Array.isArray(list) && list.some((x) => x && x.trigger === trigger && x.active && (x.body || "").trim());
}

// Хелпер: надіслати клієнту ВСІ активні шаблони заданого тригера — чат-
// повідомлення (як ручна відправка з вкладки "Шаблони") + push. Повертає
// true лише якщо хоч одне повідомлення РЕАЛЬНО дійшло (чат-запис або push) —
// а не просто "знайдено активний шаблон". Виклик використовує це, щоб
// вирішити, чи ставити sentReminders / не слати хардкодний фолбек — якщо
// повернути true при провалі обох каналів, прапорець "відправлено"
// назавжди заблокував би повторні спроби (той самий клас багу, що вже
// фіксився для 24г/2г нагадувань).
const WELCOME_DEFAULTS_UK = [
  "👋 Привіт, {ім'я}! Раді бачити тебе в Juno!\nЯ — {майстер}, твій майстер.\nЗаписуйся на перший запис — будемо раді тебе бачити! 🙂",
  "👋 Привіт, {ім'я}! Раді бачити тебе в Juno!\nЯ — {майстер}, твій майстер.\nОбирай зручний час і записуйся онлайн — будемо раді тебе бачити! 🙂",
  "👋 Вітаємо, {ім'я}! Раді бачити Вас у Juno!\nЯ — {майстер}, Ваш майстер.\nОбирайте зручний час і записуйтесь онлайн — будемо раді Вас бачити! 🙂",
];
const WELCOME_SALON_UK = "👋 Привіт, {ім'я}! Раді бачити тебе в {майстер}!\nОбирай послугу й зручний час та записуйся онлайн — будемо раді тебе бачити! 🙂";
async function sendActiveTemplates(iid, uid, triggerId, vars = {}, filterFn = null) {
  const snap = await iRef(iid, "admin_data/templates").get();
  const list = snap.val();
  if (!Array.isArray(list)) return false;
  let matches = list.filter(t => t && t.trigger === triggerId && t.active && (t.body || "").trim());
  if (filterFn) matches = matches.filter(filterFn);
  if (!matches.length) return false;

  const masterName = await getInstructorName(iid);
  const curSym = await getCurrencySym(iid);
  // Мова клієнта: типові (не змінені майстром) шаблони перекладаємо, текст майстра лишається як є
  const L = await studentLang(iid, uid);
  const fullVars = { ...(typeof vars === "function" ? vars(L) : vars), "майстер": masterName, "інструктор": masterName };
  let delivered = false;
  // Салон: типове вітання («твій майстер», «перший запис») — нейтральний текст; змінений майстром шаблон лишається як є
  const salonWelcome = triggerId === "auto_welcome" && (await iRef(iid, "admin_settings/accountType").get().then((x) => x.val()).catch(() => null)) === "salon";
  for (const tpl of matches) {
    const body = salonWelcome && WELCOME_DEFAULTS_UK.includes(tpl.body) ? WELCOME_SALON_UK : tpl.body;
    const text = await tr(iid, renderTemplateBody(t(L, body), fullVars, curSym), L);
    const tplTitle = t(L, tpl.title || "Повідомлення");
    const time = new Date().toLocaleTimeString(LOCALE[L], { hour: "2-digit", minute: "2-digit" });
    const ts = Date.now();
    // channel:"push" — шаблон налаштований як лише сповіщення, без запису в чат.
    let chatSent = false;
    if (tpl.channel !== "push") {
      chatSent = await iRef(iid, `chats/${uid}`).push({ from: "admin", text, time, ts, auto: true })
        .then(() => true).catch(() => false);
      if (chatSent) {
        await iRef(iid, `chatMeta/${uid}`).update({
          unreadForStudent: admin.database.ServerValue.increment(1), lastMsg: text, lastTs: ts,
        }).catch(() => {});
      }
    }
    const pushed = await pushStudent(iid, uid, tplTitle, text, {}).catch(() => false);
    if (pushed || chatSent) await saveNotification(iid, uid, tplTitle, text, "template").catch(() => {}); // «Події» клієнта — і без push-токена
    if (chatSent || pushed) delivered = true;
  }
  return delivered;
}

// Хелпер: для масових розсилок (auto_queue) — СИРИЙ (без підстановки) текст
// першого активного шаблону, БЕЗ запису в чат (уникаємо спаму чату при
// broadcast на всіх клієнтів). Підстановка робиться окремо для кожного клієнта —
// {ім'я} тут не рендериться навмисно, інакше усі отримали б однаковий текст
// з іменем ПЕРШОГО підставленого клієнта (або взагалі невідому змінну "як є").
async function getActiveTemplateRaw(iid, triggerId) {
  const snap = await iRef(iid, "admin_data/templates").get();
  const list = snap.val();
  if (!Array.isArray(list)) return null;
  const tpl = list.find(t => t && t.trigger === triggerId && t.active && (t.body || "").trim());
  return tpl ? { title: tpl.title || "Повідомлення", body: tpl.body } : null;
}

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
const MSGS_PER_10MIN = 30;       // повідомлень клієнта за 10 хв, понад це — без push майстру
// Push майстру про повідомлення клієнта: не частіше 1 на хвилину від одного клієнта і без push при флуді
async function shouldPushStudentMsg(iid, uid) {
  if ((await hitRate(iid, uid, "msg", 10 * 60000)) > MSGS_PER_10MIN) return false;
  return (await hitRate(iid, uid, "msgPush", 60000)) === 1;
}

// Звірка ціни запису клієнта з цінами послуги (та сама формула, що в клієнті BookTab.jsx).
// ТИХИЙ РЕЖИМ: лише лог + system/priceAudit, запис не змінюється. Повертає { expected, got } або null.
const PRICE_AUDIT_ONLY = true;
async function auditBookingPrice(iid, uid, b) {
  if (b.groupKey) return null;
  const list = (await iRef(iid, "admin_data/services").get()).val();
  const arr = Array.isArray(list) ? list : Object.values(list || {});
  let svc = arr.find((x) => x && x.id === b.serviceId);
  if (!svc) return null; // запасні послуги без ціни / видалена послуга — не звіряємо
  if (typeof b.masterId === "string" && b.masterId) {
    const o = (await iRef(iid, `master_settings/${b.masterId}/svc/${svc.id}`).get()).val();
    if (o && Number.isFinite(Number(o.price)) && Number(o.price) >= 0) svc = { ...svc, price: Number(o.price) };
    if (o && Number.isFinite(Number(o.duration)) && Number(o.duration) > 0) svc = { ...svc, duration: Number(o.duration) };
  }
  const user = (await iRef(iid, `users/${uid}`).get()).val() || {};
  const discount = Number(user.discount) || 0;
  const custom = Number(user.customPrice) > 0 ? Number(user.customPrice) : null;
  // Допуслуги: ціни беремо з послуги за id зі знімка запису
  const svcAddons = Array.isArray(svc.addons) ? svc.addons : Object.values(svc.addons || {});
  const ids = (Array.isArray(b.addons) ? b.addons : Object.values(b.addons || {})).map((a) => a && a.id).filter(Boolean);
  const chosen = svcAddons.filter((a, i) => a && ids.includes(String(a.id || `ad${i}`)));
  const addonPrice = chosen.reduce((t, a) => t + Math.round(Math.max(0, Number(a.price) || 0)), 0);
  const addonMin = chosen.reduce((t, a) => t + Math.min(240, Math.round(Math.max(0, Number(a.minutes) || 0))), 0);
  const dur = Number(b.durationHours) || 1;
  const baseHours = Math.max(0, Math.round(dur * 60 - addonMin)) / 60;
  const baseDur = (Number(svc.duration) || 60) / 60;
  const svcPrice = svc.nextPrice != null && svc.nextPriceFrom && b.date >= svc.nextPriceFrom ? Number(svc.nextPrice) : Number(svc.price) || 0;
  const r = bookingRange(b);
  const day = r ? await readSlotDay(iid, r.date, r.master) : {};
  let sur = 0;
  for (let i = 0; r && i < Math.ceil(baseHours + addonMin / 60); i++) sur += Number(day[slotIdAt(r.start + i * 60)]?.surcharge) || 0;
  const fixed = r ? day[slotIdAt(r.start)]?.fixedPrice : null;
  let lesson;
  if (b.packageId) lesson = 0;
  else if (fixed != null) lesson = Number(fixed);
  else if (custom != null) lesson = Math.round(custom * baseHours) + sur;
  else {
    const base = Math.round(svcPrice * (baseHours / baseDur)) + sur;
    lesson = discount > 0 ? Math.max(0, Math.round(base - discount * baseHours)) : base;
  }
  const expected = lesson + addonPrice;
  const got = Number(b.price) || 0;
  return Math.abs(expected - got) > 1 ? { expected, got } : null;
}

// Перенесення справжнє, лише якщо в клієнта є інший запис на дату/час із rescheduledFrom (інакше поле — підробка,
// напр. щоб обійти режим «лише читання»)
async function isRealReschedule(iid, uid, bookingId, b) {
  const [d, tm] = String(b.rescheduledFrom || "").split(" ");
  if (!d || !tm) return false;
  const snap = await iRef(iid, `bookings/${uid}`).orderByChild("date").equalTo(d).get().catch(() => null);
  return Object.entries(snap?.val() || {}).some(([id, o]) => id !== bookingId && o && o.time === tm);
}

// Перевірка нового запису клієнта на сервері; повертає причину відмови або null
async function rejectStudentBookingReason(iid, uid, b, { group = false } = {}) {
  if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return "bad-date";
  if (typeof b.time !== "string" || !/^\d{1,2}:\d{2}$/.test(b.time)) return "bad-time";
  const [h, m] = b.time.split(":").map(Number);
  if (h > 23 || m > 59) return "bad-time";
  const dur = Number(b.durationHours ?? 1);
  if (!Number.isFinite(dur) || dur <= 0 || dur > 12) return "bad-duration";
  // Клієнт у чорному списку майстра (users/{uid}/blocked) — застосунок не пускає, а прямий запит відсікаємо тут
  const blocked = (await iRef(iid, `users/${uid}/blocked`).get().catch(() => null))?.val();
  if (blocked === true) return "blocked";
  if ((await hitRate(iid, uid, "bk", 24 * 3600000)) > BOOKINGS_PER_DAY) return "rate-limit";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kiev" }).format(new Date());
  if (b.date < today) return "past-date";
  const r = bookingRange(b);
  if (!r) return "bad-range";
  const day = await readSlotDay(iid, r.date, r.master);
  const node = day[slotIdAt(r.start)];
  if (!group && node && node.bookedBy && node.bookedBy !== uid) return "slot-taken";
  if (node && node.adminBlocked) return "slot-blocked";
  return null;
}

// Корінь слотів: власник/«Один майстер» — timeslots, інший майстер салону — timeslots_m/{masterId}
const slotsRootOf = (iid, master) => (master && master !== iid ? `timeslots_m/${master}` : "timeslots");

async function readSlotDay(iid, date, master = null) {
  const snap = await iRef(iid, `${slotsRootOf(iid, master)}/${date}`).get().catch(() => null);
  return snap?.val() || {};
}

// Хелпер: заблокувати / звільнити timeslots для запису за єдиними правилами
// (див. slotRules.js): блокування ставить phantom на позиції без власного
// документа; звільнення видаляє phantom, справжні повертає вільними, а
// відсутні НЕ створює — тому повторне/паралельне звільнення безпечне і день
// повертається рівно до стану ДО запису.
async function buildSlotUpdates(iid, bookingData, available, uid = null) {
  const r = bookingRange(bookingData);
  if (!r) return {};
  const day = await readSlotDay(iid, r.date, r.master);
  const prefix = `${slotsRootOf(iid, r.master)}/${r.date}/`;
  if (!available) return blockRangeUpdates(day, prefix, r.start, r.dur, { bufferMin: r.buffer });
  // Слот, який зайняв (bookedBy) інший клієнт, не звільняємо: запис-«накладка» на чужий час
  // не повинен відкривати чужий слот при скасуванні. bookedBy знімаємо зі звільнених.
  const mine = uid ? Object.fromEntries(Object.entries(day).filter(([, n]) => !n?.bookedBy || n.bookedBy === uid)) : day;
  return restoreRangeUpdates(mine, prefix, r.start, r.dur + r.buffer, { extra: { bookedBy: null } });
}

// Перенесення запису: заблокувати нове місце і звільнити старе (крім позицій,
// що одразу знову блокуються новим місцем).
async function buildRescheduleSlotUpdates(iid, before, after) {
  const oldR = bookingRange(before);
  const newR = bookingRange(after);
  const updates = {};
  let newDay = null;
  if (newR) {
    newDay = await readSlotDay(iid, newR.date, newR.master);
    Object.assign(updates, blockRangeUpdates(newDay, `${slotsRootOf(iid, newR.master)}/${newR.date}/`, newR.start, newR.dur, { bufferMin: newR.buffer }));
  }
  if (oldR) {
    const sameDay = newR && newR.date === oldR.date && newR.master === oldR.master;
    const oldDay = sameDay ? newDay : await readSlotDay(iid, oldR.date, oldR.master);
    Object.assign(updates, restoreRangeUpdates(oldDay, `${slotsRootOf(iid, oldR.master)}/${oldR.date}/`, oldR.start, oldR.dur + oldR.buffer, {
      skipRange: sameDay ? { start: newR.start, end: newR.start + newR.dur + newR.buffer } : null,
      extra: { bookedBy: null },
    }));
  }
  return updates;
}

// ── Групові записи: місця в groupSeats/{date}/{HHMM} = { serviceId, capacity, count, seats: { bookingId: uid } }.
// Клієнт сам займає місце транзакцією (db.js) — тут сервер лишається остаточним арбітром: підтверджує місце запису,
// відсікає перебір понад РЕАЛЬНУ місткість послуги (клієнт міг підробити capacity у вузлі) і звільняє слоти лише тоді,
// коли в групі не лишилось жодного учасника.
const seatNodeRef = (iid, b) => iRef(iid, `groupSeats/${b.date}/${String(b.time || "").replace(":", "")}`);

async function serviceCapacity(iid, serviceId) {
  const snap = await iRef(iid, "admin_data/services").get().catch(() => null);
  const val = snap?.val();
  const arr = Array.isArray(val) ? val : (val && typeof val === "object" ? Object.values(val) : []);
  const svc = arr.find((x) => x && x.id === serviceId);
  return Math.max(1, Math.min(30, Math.round(Number(svc?.capacity)) || 1));
}

// Гарантує місце в групі для запису (клієнт уже зайняв його сам, а записи майстра — тут). false → запис скасовано.
async function ensureGroupSeat(iid, uid, bookingId, b) {
  const realCap = await serviceCapacity(iid, b.serviceId);
  let reason = null;
  const nodeRef = seatNodeRef(iid, b);
  await nodeRef.transaction((cur) => {
    reason = null;
    if (!cur) {
      if (realCap < 2) { reason = "послуга не групова"; return undefined; }
      return { serviceId: b.serviceId, capacity: realCap, count: 1, seats: { [bookingId]: uid } };
    }
    if (cur.serviceId !== b.serviceId) { reason = "у цей час уже інша група"; return undefined; }
    const cap = Math.min(Number(cur.capacity) || realCap, realCap);
    const seats = cur.seats || {};
    if (seats[bookingId]) {
      if (Object.keys(seats).length > cap) { // перебір понад реальну місткість — прибираємо цей запис
        reason = "група заповнена";
        const rest = { ...seats }; delete rest[bookingId];
        return { ...cur, capacity: cap, count: Object.keys(rest).length, seats: rest };
      }
      return { ...cur, capacity: cap, count: Object.keys(seats).length };
    }
    if (Object.keys(seats).length >= cap) { reason = "група заповнена"; return undefined; }
    return { ...cur, capacity: cap, count: Object.keys(seats).length + 1, seats: { ...seats, [bookingId]: uid } };
  });
  if (!reason) return true;
  console.warn(`ensureGroupSeat: ${reason} iid=${iid} uid=${uid} booking=${bookingId}`);
  await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "group", groupError: reason }).catch(() => {});
  // Групи в цей час немає (відхилили єдиний запис) — слоти, які зайняв САМЕ він, повертаємо (чужі не чіпаємо)
  if (!(await nodeRef.get().catch(() => null))?.exists()) {
    const upd = await buildSlotUpdates(iid, b, true, uid);
    if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
  }
  await pushStudent(iid, uid, (L) => t(L, "⚠️ Запис недоступний"), (L) => t(L, "Не вдалося записати в групу: {reason}.", { reason: t(L, reason) }), { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => {});
  await pushAdmin(iid, (L) => t(L, "⚠️ Запис у групу відхилено"), (L) => t(L, "{name} · {date} о {time}: {reason}", { name: b.studentName || t(L, "Клієнт"), date: fmtDateLong(L, b.date), time: b.time, reason: t(L, reason) })).catch(() => {});
  return false;
}

// Прибирає місце запису; повертає, скільки учасників лишилось (0 — вузол видалено)
async function removeGroupSeat(iid, bookingId, b) {
  let left = 0, had = false;
  await seatNodeRef(iid, b).transaction((cur) => {
    had = false;
    if (!cur) { left = 0; return cur; }
    const seats = { ...(cur.seats || {}) };
    had = !!seats[bookingId];
    delete seats[bookingId];
    left = Object.keys(seats).length;
    return left ? { ...cur, count: left, seats } : null;
  }).catch(() => {});
  return { left, had };
}

// Звільняє слоти запису. Для групового — лише коли він був останнім учасником. Повертає, чи слоти звільнено.
async function freeBookingSlots(iid, uid, bookingId, before) {
  if (before?.groupKey) {
    const { left, had } = await removeGroupSeat(iid, bookingId, before);
    if (left > 0) return false;
    // Слоти групи тримав перший учасник/сервер — звільняємо всі, але лише якщо запис справді мав місце в групі.
    // Інакше (підроблений groupKey) — як звичайний запис: тільки свої слоти, щоб не відкрити чужий час.
    const upd = await buildSlotUpdates(iid, before, true, had ? null : uid);
    if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
    return true;
  }
  const upd = await buildSlotUpdates(iid, before, true, uid);
  if (Object.keys(upd).length) await iRef(iid).update(upd).catch(() => {});
  return true;
}

// ── Пакети (абонементи) клієнта: users/{uid}/packages/{pid} = { name, total, expiresAt, serviceIds, uses: {ключ: ts} }.
// Залишок = total − кількість uses; запис за пакетом списує ключ (id запису, а при перенесенні — ключ старого запису,
// packageUseId), скасування його прибирає. Пише лише сервер (клієнт пакети читає, але змінити не може) — ідемпотентно.
const kyivDay = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });

async function consumePackage(iid, uid, bookingId, b) {
  let wantKey = b.rescheduledFrom && b.packageUseId ? String(b.packageUseId) : bookingId;
  // Перенесення переймає ключ списання старого запису. Захист від «безкоштовного» запису з підставленим
  // packageUseId: ключ віддає лише запис цього ж пакета з тими самими датою й часом, що в rescheduledFrom,
  // і лише одному новому запису. Якщо старий ще активний — скасовуємо його як перенесений (так і робить клієнт).
  if (wantKey !== bookingId) {
    const all = (await iRef(iid, `bookings/${uid}`).get()).val() || {};
    const keyOf = (id, x) => String(x.packageUseKey || x.packageUseId || id);
    const holders = Object.entries(all).filter(([id, x]) => id !== bookingId && x && x.packageId === b.packageId && keyOf(id, x) === wantKey);
    const old = holders.find(([, x]) => `${x.date} ${x.time}` === b.rescheduledFrom && (x.status !== "cancelled" || x.cancelledBy === "reschedule"));
    const otherActive = holders.some(([id, x]) => x.status !== "cancelled" && (!old || id !== old[0]));
    if (!old || otherActive) {
      console.warn(`consumePackage: недійсне перенесення пакета iid=${iid} uid=${uid} booking=${bookingId} key=${wantKey}`);
      wantKey = bookingId;
    } else if (old[1].status !== "cancelled") {
      await iRef(iid, `bookings/${uid}/${old[0]}`).update({ status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() }).catch(() => {});
    }
  }
  const pRef = iRef(iid, `users/${uid}/packages/${b.packageId}`);
  let reason = null;
  const useKey = wantKey;
  const res = await pRef.transaction((cur) => {
    reason = null;
    if (cur === null) return cur; // ще не в кеші — SDK повторить зі справжнім значенням
    const uses = cur.uses || {};
    const used = Object.keys(uses).filter((k) => k !== useKey).length;
    if (cur.expiresAt && b.date && b.date > kyivDay(cur.expiresAt)) reason = "термін пакета минув";
    else if (used >= (Number(cur.total) || 0)) reason = "у пакеті не лишилось записів";
    else if (Array.isArray(cur.serviceIds) && cur.serviceIds.length && !cur.serviceIds.includes(b.serviceId)) reason = "пакет не діє на цю послугу";
    if (reason) return undefined;
    return { ...cur, uses: { ...uses, [useKey]: Date.now() } };
  });
  const bRef = iRef(iid, `bookings/${uid}/${bookingId}`);
  if (!res.snapshot.exists()) reason = "пакет не знайдено";
  if (reason) {
    console.warn(`consumePackage: ${reason} iid=${iid} uid=${uid} booking=${bookingId}`);
    await bRef.update({ packageError: reason }).catch(() => {});
    await pushAdmin(iid, "⚠️ Пакет не списано", `${b.studentName || "Клієнт"} · ${b.date || ""} о ${b.time || ""}: ${reason}`).catch(() => {});
    return false;
  }
  await bRef.update({ packageUsed: true, packageUseKey: useKey }).catch(() => {});
  return true;
}

async function releasePackage(iid, uid, bookingId, b) {
  if (!b?.packageId || b.packageError) return;
  // packageUseKey — фактичний ключ списання (пише лише сервер); старі записи без нього — як раніше
  const useKey = b.packageUseKey ? String(b.packageUseKey) : b.packageUseId ? String(b.packageUseId) : bookingId;
  await iRef(iid, `users/${uid}/packages/${b.packageId}`).transaction((cur) => {
    if (cur === null) return cur;
    if (!cur.uses || !cur.uses[useKey]) return undefined;
    const uses = { ...cur.uses };
    delete uses[useKey];
    return { ...cur, uses: Object.keys(uses).length ? uses : null };
  }).catch(() => {});
}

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
const kyivDateKey = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });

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

    // Новий запис (before = null) — блокуємо слоти
    if (before === null && after) {
      // Режим читання (підписку не оплачено): клієнти не можуть записуватись. Клієнт
      // це вже не дозволяє, але застарілий кеш/прямий запит теж відсікаємо тут:
      // скасовуємо запис і повертаємо слоти. Записи адміна, особисті події та перенесення (старий запис уже скасовано) не чіпаємо.
      if (after.createdBy !== "admin" && after.status !== "personal" && uid !== "admin" && !(after.rescheduledFrom && await isRealReschedule(iid, uid, bookingId, after))) {
        const lic = (await iRef(iid, "license").get().catch(() => null))?.val();
        if (isLicenseReadonly(lic)) {
          console.warn(`onBookingChanged: booking rejected, license readonly iid=${iid} uid=${uid}`);
          await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "license" }).catch(() => {});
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
        const reason = await rejectStudentBookingReason(iid, uid, after, { group: !!after.groupKey });
        if (reason) {
          console.warn(`onBookingChanged: booking rejected (${reason}) iid=${iid} uid=${uid} id=${bookingId}`);
          await iRef(iid, `bookings/${uid}/${bookingId}`).update({ status: "cancelled", cancelledBy: "system" }).catch(() => {});
          // Слот, який клієнт сам зайняв під цей запис (bookedBy = він), повертаємо; чужі слоти freeBookingSlots не чіпає
          if (reason !== "slot-taken" && reason !== "slot-blocked") await freeBookingSlots(iid, uid, bookingId, after).catch(() => {});
          if (reason === "rate-limit") {
            await pushStudent(iid, uid, (L) => t(L, "⚠️ Забагато заявок"), (L) => t(L, "Дочекайтесь підтвердження попередніх записів або напишіть майстру."), {
              url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
            }).catch(() => {});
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
            await pushAdmin(iid, "⚠️ Ціна запису нижча за розрахункову", `${after.studentName || "Клієнт"} · ${after.date || ""} о ${after.time || ""}: ${mism.got} замість ${mism.expected}`).catch(() => {});
          }
        }
      }
      const slotUpd = await buildSlotUpdates(iid, after, false);
      if (Object.keys(slotUpd).length) await iRef(iid).update(slotUpd).catch(() => {});
      if (after.groupKey && after.status !== "personal" && !(await ensureGroupSeat(iid, uid, bookingId, after).catch((e) => { console.error("ensureGroupSeat failed", e); return true; }))) return;
      if (after.packageId && after.status !== "personal") await consumePackage(iid, uid, bookingId, after).catch((e) => console.error("consumePackage failed", e));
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

    // Клієнт скасував — звільняємо слоти
    if (after.cancelledBy === "student" && before.cancelledBy !== "student") {
      console.log(`onBookingChanged: student cancel iid=${iid} uid=${uid}`);
      const freed = await freeBookingSlots(iid, uid, bookingId, before);
      await releasePackage(iid, uid, bookingId, before);
      await pushBookingStaff(iid, before, (L) => t(L, "❌ Запис скасовано"), (L) => t(L, "{name} · {date} о {time}", { name: nameFor(L), date: fmtDateLong(L, date), time }), { url: adminLink() });
      if (freed && date !== "—" && time !== "—") {
        const freedDurationHours = before.durationHours || (before.durMin ? before.durMin / 60 : 1);
        await inviteNextInQueue(iid, queueKeyOf(iid, before.masterId, date, time), [], freedDurationHours).catch(() => {});
      }
      return;
    }

    // Адмін підтвердив
    if (after.status === "confirmed" && before.status !== "confirmed") {
      console.log(`onBookingChanged: admin confirmed iid=${iid} uid=${uid}`);
      const vars = (L) => ({ "ім'я": nameFor(L), "дата": fmtDateLong(L, date), "час": time, "послуга": after.serviceName || after.service || "", "ціна": after.price != null ? String(after.price) : "" });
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
      const cancelVars = (L) => ({ "ім'я": nameFor(L), "дата": fmtDateLong(L, date), "час": time });
      const usedCancelTpl = await sendActiveTemplates(iid, uid, "auto_cancel", cancelVars).catch(() => false);
      if (!usedCancelTpl) {
        const tTitle = (L) => t(L, "❌ Запис скасовано"), tBody = (L) => t(L, "{date} о {time}", { date: fmtDateLong(L, date), time });
        await pushStudent(iid, uid, tTitle, tBody, {
          url: "https://aldemi.com.ua/junoclient/cabinet/bookings",
        });
        await saveNotification(iid, uid, tTitle, tBody, "booking_cancelled");
      }
      if (freed && date !== "—" && time !== "—") {
        const freedDurationHours = before.durationHours || (before.durMin ? before.durMin / 60 : 1);
        await inviteNextInQueue(iid, queueKeyOf(iid, before.masterId, date, time), [], freedDurationHours).catch(() => {});
      }
      return;
    }

    // Клієнт переносить запис: клієнт спершу займає нове місце, потім скасовує старий запис (cancelledBy "reschedule")
    // і сам звільняє старі слоти. Якщо правила БД його не пустили (слоти заброньовано до появи bookedBy) —
    // звільняємо тут. Слоти, зайняті вже кимось іншим (bookedBy), buildSlotUpdates не чіпає.
    if (after.cancelledBy === "reschedule" && before.cancelledBy !== "reschedule") {
      await freeBookingSlots(iid, uid, bookingId, before);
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
      const blockUpd = await buildRescheduleSlotUpdates(iid, before, after);
      if (Object.keys(blockUpd).length) await iRef(iid).update(blockUpd).catch(() => {});
      const oldDate = before.date || "—";
      const oldTime = before.time || "—";
      const body = `Новий час: ${date} о ${time} (було ${oldDate} о ${oldTime})`;
      console.log(`onBookingChanged: rescheduled iid=${iid} uid=${uid} bookingId=${bookingId} — queuing notif`);
      // date/time/oldDate/oldTime — щоб flushRescheduleQueue зібрав текст мовою клієнта (body — запасний, українською)
      await iRef(iid, `rescheduleQueue/${uid}/${bookingId}`).set({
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

// Нормалізує телефон до самих цифр для порівняння (+380 67 123-45-67 -> 380671234567)
function normPhone(p) {
  return (p || "").replace(/\D/g, "");
}

// Клієнт, доданий вручну адміном (картка клієнта без .profile), запросив
// себе через посилання ("🔗 Запросити" в картці клієнта) або просто
// самостійно зареєструвався з тим самим номером телефону — зливаємо
// операційні поля (знижку/фікс.ціну/нотатки/години/VIP/медалі) в щойно
// зареєстрований акаунт. Історію записів/чатів навмисно НЕ переносимо —
// це критичний модуль, ризик вищий за користь для типового кейсу
// (запрошення надсилають ДО першого запису).
async function mergeInvitedStudentRecord(iid, uid, profile) {
  try {
    let oldKey = null;
    const token = profile?.inviteToken;
    if (token) {
      const invite = (await iRef(iid, `invites/${token}`).get()).val();
      if (invite?.studentKey) oldKey = invite.studentKey;
    }
    if (!oldKey) {
      // Без запрошення зливаємо лише за ПІДТВЕРДЖЕНИМ телефоном акаунта (вхід за SMS):
      // номер з анкети може ввести будь-хто і так забрати чужу картку (знижку, VIP, нотатки).
      const authPhone = await admin.auth().getUser(uid).then((u) => normPhone(u.phoneNumber)).catch(() => null);
      const phone = authPhone && authPhone === normPhone(profile?.phone) ? authPhone : null;
      if (phone) {
        const usersVal = (await iRef(iid, "users").get()).val() || {};
        const matches = Object.entries(usersVal).filter(([key, u]) =>
          key !== uid && !u.profile && normPhone(u.phone) === phone
        );
        if (matches.length === 1) oldKey = matches[0][0];
      }
    }
    if (token) await iRef(iid, `invites/${token}`).remove().catch(() => {});
    if (!oldKey || oldKey === uid) return;

    const old = (await iRef(iid, `users/${oldKey}`).get()).val();
    // Захист: зливаємо тільки із "заглушки" адміна (без .profile) —
    // ніколи не чіпаємо чужий реальний зареєстрований акаунт.
    if (!old || old.profile) return;

    const patch = {};
    [
      "discount", "customPrice", "notes", "hours", "hoursOffset",
      "isVip", "noIntervalLimit", "blocked", "badges",
      "maneuverCounts", "maneuverSuccessCounts", "createdAt",
    ].forEach((f) => { if (old[f] !== undefined) patch[`users/${uid}/${f}`] = old[f]; });
    patch[`users/${oldKey}`] = null;
    patch[`users/${uid}/profile/inviteToken`] = null;
    await iRef(iid).update(patch);
    console.log(`mergeInvitedStudentRecord: iid=${iid} merged ${oldKey} -> ${uid}`);
  } catch (e) {
    console.error("mergeInvitedStudentRecord failed:", e);
  }
}

// Новий майстер/салон (створено профіль) — гарантуємо пробний період на сервері.
// Інакше, обійшовши екран налаштування (прямий запис у БД), можна лишитись без вузла license,
// а без нього обмеження підписки не діють. Наявну ліцензію не чіпаємо; старі простори без license — теж (тригер лише на створення).
const SERVER_TRIAL_DAYS = 14;
exports.ensureTrialLicense = onValueCreated(
  { ref: "instructors/{iid}/admin_settings/profile", region: "europe-west1" },
  async (event) => {
    const { iid } = event.params;
    const res = await iRef(iid, "license").transaction((cur) => {
      if (cur) return; // уже є — нічого не міняємо
      return { status: "trial", trialEndsAt: Date.now() + SERVER_TRIAL_DAYS * 24 * 3600 * 1000, createdBy: "server" };
    }).catch((e) => { console.error("ensureTrialLicense failed", e); return null; });
    if (res?.committed) console.log(`ensureTrialLicense: trial created by server iid=${iid}`);
  }
);

// Новий клієнт зареєструвався (заповнив анкету) — сповіщаємо адміна
exports.onNewStudentRegistered = onValueCreated(
  { ref: "instructors/{iid}/users/{uid}/profile", region: "europe-west1" },
  async (event) => {
    const profile = event.data.val();
    const { iid, uid } = event.params;
    await mergeInvitedStudentRecord(iid, uid, profile);
    const name  = profile?.name  || "Новий клієнт";
    const phone = profile?.phone || "";
    console.log(`onNewStudentRegistered: iid=${iid} uid=${uid} name="${name}"`);
    const nameFor = (L) => profile?.name || t(L, "Новий клієнт");
    await pushAdmin(iid, (L) => t(L, "🎉 Новий клієнт"), (L) => (phone ? `${nameFor(L)} · ${phone}` : nameFor(L)), {
      url: buildAdminLink("https://aldemi.com.ua/junoadmin", { uid }),
    });
    await sendActiveTemplates(iid, uid, "auto_welcome", (L) => ({ "ім'я": nameFor(L) })).catch(() => {});
  }
);

// Кнопка "Запросити": записує offeredTo/{uid} і пушить студента
exports.onQueueInvite = onValueUpdated(
  { ref: "instructors/{iid}/queue/{slotKey}/entries/{uid}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before.val();
    const after  = event.data.after.val();
    if (!after || after.status !== "offered" || before?.status === "offered") return;

    const { iid, uid } = event.params;
    const slotKey = event.params.slotKey; // "2026-06-10_09:00" або "{masterId}~2026-06-10_09:00"
    const { master, date, time } = parseSlotKey(slotKey);
    if (!date || !time) return;
    const slotId = `slot${time.replace(":", "")}`;

    // Додаємо uid до offeredTo зі строком дії (перший → теж залишається)
    const until = Date.now() + OFFER_WINDOW_MS;
    await iRef(iid, `${slotsRootOf(iid, master)}/${date}/${slotId}/offeredTo/${uid}`).set({ until }).catch(() => {});

    // In-app сповіщення: клієнт підписаний на цей шлях. Якщо запрошення
    // прийшло від скасування конкретного запису — offerDurationHours несе
    // його тривалість, щоб бронювання з черги зайняло стільки ж часу.
    await iRef(iid, `users/${uid}/queueOffers/${slotKey}`).set({
      date, time, until, slotKey,
      ...(after.offerDurationHours ? { durationHours: after.offerDurationHours } : {}),
    }).catch(() => {});

    const url = `https://aldemi.com.ua/junoclient/cabinet?date=${date}&time=${encodeURIComponent(time)}${master ? `&master=${master}` : ""}`;
    const pushTitle = (L) => t(L, "🎉 Слот зарезервовано для вас!");
    const pushBody = (L) => t(L, "{date} о {time} — у вас 30 хвилин щоб записатись", { date: fmtDateLong(L, date), time }); // «вт, 3 листопада», не ISO
    await pushStudent(iid, uid, pushTitle, pushBody, { url, date, time, slotKey });
    await saveNotification(iid, uid, pushTitle, pushBody, "queue_offer");
  }
);


// ── Черга без витоку даних: читати queue/{slotKey}/entries (імена, телефони) може лише майстер.
// Клієнту сервер віддає: queueStats/{slotKey}/n — скільки чекають (бачать усі клієнти майстра),
// queueStats/{slotKey}/pos/{uid} — його місце (бачить лише він), userQueue/{uid}/{slotKey} — копія його запису.
async function syncQueueSlot(iid, slotKey) {
  const entries = (await iRef(iid, `queue/${slotKey}/entries`).get().catch(() => null))?.val() || {};
  const list = Object.entries(entries).filter(([, e]) => e && typeof e === "object")
    .sort(([, a], [, b]) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!list.length) { await iRef(iid, `queueStats/${slotKey}`).remove().catch(() => {}); return; }
  const pos = {};
  list.forEach(([u], i) => { pos[u] = i + 1; });
  await iRef(iid, `queueStats/${slotKey}`).set({ n: list.filter(([, e]) => e.status === "waiting").length, pos }).catch(() => {});
}
const queueMirror = (e) => {
  const { name, phone, ...rest } = e || {}; // копія для самого клієнта — без зайвих персональних даних
  return rest;
};

exports.onQueueEntryChanged = onValueWritten(
  { ref: "instructors/{iid}/queue/{slotKey}/entries/{uid}", region: "europe-west1" },
  async (event) => {
    const { iid, slotKey, uid } = event.params;
    const after = event.data.after.val();
    const mirror = iRef(iid, `userQueue/${uid}/${slotKey}`);
    await (after && typeof after === "object" ? mirror.set(queueMirror(after)) : mirror.remove()).catch(() => {});
    await syncQueueSlot(iid, slotKey);
  }
);

// Щогодини: звіряє queueStats і userQueue з чергою (перший запуск — перенесення наявних черг, далі — самовиправлення)
async function rebuildQueueMirrorsRun() {
  for (const iid of await listInstructorIds()) {
    try {
      const q = (await iRef(iid, "queue").get()).val() || {};
      const stats = (await iRef(iid, "queueStats").get()).val() || {};
      const uq = (await iRef(iid, "userQueue").get()).val() || {};
      const upd = {};
      for (const k of Object.keys(stats)) if (!q[k]?.entries) upd[`queueStats/${k}`] = null;
      for (const [u, keys] of Object.entries(uq)) for (const k of Object.keys(keys || {})) if (!q[k]?.entries?.[u]) upd[`userQueue/${u}/${k}`] = null;
      for (const [k, slot] of Object.entries(q)) {
        const list = Object.entries(slot?.entries || {}).filter(([, e]) => e && typeof e === "object")
          .sort(([, a], [, b]) => (a.addedAt || 0) - (b.addedAt || 0));
        if (!list.length) { upd[`queueStats/${k}`] = null; continue; }
        const pos = {};
        list.forEach(([u, e], i) => { pos[u] = i + 1; upd[`userQueue/${u}/${k}`] = queueMirror(e); });
        upd[`queueStats/${k}`] = { n: list.filter(([, e]) => e.status === "waiting").length, pos };
      }
      if (Object.keys(upd).length) await iRef(iid).update(upd);
    } catch (e) { console.error(`rebuildQueueMirrors iid=${iid}`, e?.message || e); }
  }
}
exports.rebuildQueueMirrors = onSchedule({ schedule: "every 1 hours", region: "europe-west1" }, async () => { await rebuildQueueMirrorsRun(); });

// Кожні 10 хв: для кожного спроченого offeredTo → запрошує наступного
// (першому резерв залишається — він може й надалі записатися)
exports.cascadeQueueInvites = onSchedule({ schedule: "every 10 minutes", region: "europe-west1" }, async () => {
  const now = Date.now();

  for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadInst(iid, ["license", "timeslots", "timeslots_m", "queue"], yesterdayKey());

    if (isLicenseReadonly(inst?.license)) continue;
    // Календарі: власника (timeslots) і кожного майстра салону (timeslots_m/{mid}); ключ черги майстра — з префіксом «{mid}~»
    const calendars = [[null, inst?.timeslots || {}], ...Object.entries(inst?.timeslots_m || {}).map(([mid, d]) => [mid, d || {}])];

    for (const [master, data] of calendars) {
    for (const [date, dateSlots] of Object.entries(data)) {
      if (!dateSlots || typeof dateSlots !== "object") continue;
      for (const [slotId, slot] of Object.entries(dateSlots)) {
        if (!slot.offeredTo) continue;
        if (slot.available === false) continue; // слот вже зайнятий

        const time = slot.time;
        if (!time) continue;
        const slotKey = queueKeyOf(iid, master, date, time);

        const expiredUids = [];
        for (const [uid, offer] of Object.entries(slot.offeredTo)) {
          if (offer.until < now) expiredUids.push(uid);
        }

        if (!expiredUids.length) continue;

        // Всі хто вже отримав запрошення (offered/expired) — щоб не повторювати
        const queueEntries = inst?.queue?.[slotKey]?.entries;
        const alreadyOffered = queueEntries
          ? Object.entries(queueEntries)
              .filter(([, e]) => e.status === "offered" || e.status === "booked")
              .map(([uid]) => uid)
          : [];

        // Запрошуємо наступного (першому резерв НЕ видаляємо)
        await inviteNextInQueue(iid, slotKey, alreadyOffered);
      }
    }
    }
        } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
});

// Адмін відкрив заблокований слот → запрошуємо першого в черзі (календар власника і календарі майстрів салону)
async function inviteFirstOnOpen(iid, master, date, slotId, before, after) {
  if (!before || !after) return;
  // Тригер тільки: adminBlocked true → false, available → true
  if (before.adminBlocked !== true) return;
  if (after.adminBlocked !== false || after.available !== true) return;

  let time = after.time;
  if (!time) {
    const m = slotId.match(/^slot(\d{2})(\d{2})$/);
    if (!m) return;
    time = `${m[1]}:${m[2]}`;
  }

  const slotKey = queueKeyOf(iid, master, date, time);
  const qSnap = await iRef(iid, `queue/${slotKey}/entries`).get();
  if (!qSnap.exists()) return;

  const entries = Object.entries(qSnap.val())
    .map(([uid, e]) => ({ uid, ...e }))
    .filter(e => e.status === "waiting")
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));

  if (!entries.length) return;
  // Ставимо першого як "offered" → onQueueInvite відправить push і зарезервує слот
  await iRef(iid, `queue/${slotKey}/entries/${entries[0].uid}`).update({ status: "offered" });
}

exports.onAdminSlotOpened = onValueWritten(
  { ref: "instructors/{iid}/timeslots/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const { iid, date, slotId } = event.params;
    await inviteFirstOnOpen(iid, null, date, slotId, event.data.before?.val(), event.data.after?.val());
  }
);

exports.onMasterSlotOpened = onValueWritten(
  { ref: "instructors/{iid}/timeslots_m/{mid}/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const { iid, mid, date, slotId } = event.params;
    await inviteFirstOnOpen(iid, mid, date, slotId, event.data.before?.val(), event.data.after?.val());
  }
);

// Runs every hour — unlocks VIP slots within 48h and sends push to all non-VIP students
exports.unlockVipSlots = onSchedule("every 1 hours", async () => {
  const now = Date.now();
  const threshold = now + 48 * 60 * 60 * 1000;


  for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadInst(iid, ["license", "timeslots", "studentTokens"], yesterdayKey());

    if (isLicenseReadonly(inst?.license)) continue;
    const slotsData = inst?.timeslots || {};
    const updates = {};
    let unlocked = false;

    for (const [date, dateSlots] of Object.entries(slotsData)) {
      if (!dateSlots || typeof dateSlots !== "object") continue;
      for (const [slotId, slot] of Object.entries(dateSlots)) {
        if (!slot.vipOnly || slot.available === false) continue;
        const time = slot.time;
        if (!time) continue;
        const slotMs = kyivLocalToMs(date, time);
        if (slotMs > now && slotMs <= threshold) {
          updates[`timeslots/${date}/${slotId}/vipOnly`] = false;
          unlocked = true;
        }
      }
    }

    if (!unlocked) continue;
    await iRef(iid).update(updates);

    const tokens = Object.values(inst?.studentTokens || {})
      .flatMap(devices => Object.values(devices || {}))
      .filter(Boolean);
    if (!tokens.length) continue;

    for (let i = 0; i < tokens.length; i += 500) {
      // Data-only push (title/body в data) — див. onPushTask/SW щодо дублів.
      await admin.messaging().sendEachForMulticast({
        tokens: tokens.slice(i, i + 500),
        data: {
          title: await tr(iid, "📅 З'явились нові слоти!"),
          body: await tr(iid, "Відкрились нові години для запису. Поспішай!"),
          url: "https://aldemi.com.ua/junoclient/cabinet",
        },
        webpush: {
          fcmOptions: { link: "https://aldemi.com.ua/junoclient/cabinet" },
        },
      }).catch(() => {});
    }
        } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
});

// «Автовідкриття слотів» на сервері: щодня заповнює дні в межах slotGenDays за тижневим шаблоном,
// навіть якщо майстер не заходив в адмінку. Той самий алгоритм і позначки autoSlotsDone, що й у адмінці
// (functions/autoSlots.js ↔ AutoSlots у id4drive-admin-v5.jsx), тож вони не конфліктують.
const { planAutoSlots, flattenBookings, masterOf, calendarsOf } = require("./autoSlots");
// Один простір: «Один майстер» — календар власника; салон — власник + кожен майстер (власний графік з master_settings,
// календар timeslots_m/{mid}, мітки autoSlotsDone_m/{mid}, лише його записи). Тест: functions/test/autoSlots.e2e.js.
async function autoOpenSlotsFor(iid, today) {
  // Спершу прапорець, повні дані — лише тим, у кого автослоти
  if ((await iRef(iid, "admin_settings/autoSlots").get()).val() !== true) return 0;
  const base = await loadInst(iid, ["admin_settings", "license", "autoSlotsDone", "timeslots", "staff", "master_settings"], today);
  const settings = base?.admin_settings;
  if (!settings || settings.autoSlots !== true) return 0;
  if (isLicenseReadonly(base?.license)) return 0;
  base.bookings = await loadFutureBookings(iid, today); // слотам потрібні лише записи від сьогодні
  const cals = calendarsOf(iid, settings, base.staff, base.master_settings);
  const extra = cals.filter((c) => c.mid !== iid).flatMap((c) => [c.root, c.doneRoot]);
  const inst = extra.length ? Object.assign(await loadInst(iid, extra, today), base) : base;
  const read = async (path) => {
    let v = inst;
    for (const k of path.split("/")) { v = v?.[k]; if (v == null) return null; }
    return v;
  };
  const allBookings = flattenBookings(inst.bookings);
  const chunked = async (u) => { const e = Object.entries(u); for (let i = 0; i < e.length; i += 400) await iRef(iid).update(Object.fromEntries(e.slice(i, i + 400))); };
  let touched = 0;
  for (const c of cals) {
    const bookings = cals.length > 1 ? allBookings.filter((b) => masterOf(b, iid) === c.mid) : allBookings;
    const { removals, all, marks } = await planAutoSlots({ settings: c.settings, bookings, today, read, root: c.root, doneRoot: c.doneRoot });
    if (Object.keys(removals).length) await chunked(removals);
    if (Object.keys(all).length) { await chunked(all); await iRef(iid).update(marks); touched++; }
  }
  return touched;
}
exports.autoOpenSlots = onSchedule(
  { schedule: "every day 04:30", timeZone: "Europe/Kyiv", region: "europe-west1", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    const today = kyivDay(Date.now());
    let touched = 0;
    for (const iid of await listInstructorIds()) {
      try { touched += await autoOpenSlotsFor(iid, today); } catch (e) { console.error("autoOpenSlots", iid, e); }
    }
    console.log(`autoOpenSlots: оновлено календарів — ${touched}`);
  }
);

// Слот у найближчі 10 днів звільнився → ставимо в чергу, пуш через 5 хв
// ── Слоти, зайняті клієнтом без запису ─────────────────────────────────────────
// Клієнт спершу займає слот (bookedBy = він), потім створює запис. Правила БД не можуть зв'язати одне з одним,
// тож зловмисник міг би зайняти всі вільні слоти без записів. Кожне таке зайняття реєструємо
// (system/slotClaims), а releaseOrphanSlots через 15 хв звільняє слоти, під якими так і не з'явився запис.
const ORPHAN_GRACE_MS = 15 * 60 * 1000;
async function noteSlotClaim(iid, mid, date, slotId, before, after) {
  if (!after || after.available !== false || typeof after.bookedBy !== "string") return;
  if (after.bookedBy === iid || after.bookedBy === mid || after.bookedBy === before?.bookedBy || after.adminBlocked) return;
  await db.ref(`system/slotClaims/${iid}/${mid || "-"}~${date}~${slotId}`).set({ uid: after.bookedBy, at: Date.now() }).catch(() => {});
}
const slotMinOf = (slot, slotId) => {
  const m = String(slot?.time || "").match(/^(\d{1,2}):(\d{2})$/) || String(slotId).match(/^slot(\d{1,2})(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
async function releaseOrphanSlotsRun(now = Date.now()) {
  const all = (await db.ref("system/slotClaims").get()).val() || {};
  const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  let freedTotal = 0, checked = 0;
  for (const [iid, claims] of Object.entries(all)) {
    let freed = 0;
    for (const [key, c] of Object.entries(claims || {})) {
      if (checked >= 500) break;
      if (!c || now - (Number(c.at) || 0) < ORPHAN_GRACE_MS) continue;
      checked++;
      const done = () => db.ref(`system/slotClaims/${iid}/${key}`).remove().catch(() => {});
      const [midRaw, date, slotId] = key.split("~");
      const mid = midRaw === "-" ? null : midRaw;
      if (!date || !slotId || date < today) { await done(); continue; }
      const slotPath = mid ? `timeslots_m/${mid}/${date}/${slotId}` : `timeslots/${date}/${slotId}`;
      const slot = (await iRef(iid, slotPath).get()).val();
      if (!slot || slot.available !== false || slot.bookedBy !== c.uid || slot.adminBlocked) { await done(); continue; }
      const min = slotMinOf(slot, slotId);
      const books = (await iRef(iid, `bookings/${c.uid}`).orderByChild("date").equalTo(date).get()).val() || {};
      // Будь-який активний запис клієнта на цей час (у будь-якому календарі) — слот не чіпаємо (обережно: краще не звільнити, ніж звільнити зайвий)
      const covered = min == null || Object.values(books).some((b) => {
        if (!b || b.status === "cancelled") return false;
        const r = bookingRange(b);
        return r && min >= r.start && min < r.start + r.dur + r.buffer;
      });
      if (covered) { await done(); continue; }
      const upd = slot.phantom ? null : { ...slot, available: true, bookedBy: null, bookingStart: null };
      await iRef(iid, slotPath).set(upd).catch((e) => console.error("releaseOrphanSlots set", e?.message));
      console.warn(`releaseOrphanSlots: iid=${iid} ${slotPath} uid=${c.uid} — зайнято без запису, звільнено`);
      freed++; freedTotal++;
      await done();
    }
    if (freed) await pushAdmin(iid, "🧹 Звільнено слоти без запису", `Клієнт зайняв ${freed} слот(и) і не створив запис — їх знову відкрито.`).catch(() => {});
  }
  return { checked, freed: freedTotal };
}
exports.releaseOrphanSlots = onSchedule({ schedule: "every 10 minutes", region: "europe-west1" }, async () => { await releaseOrphanSlotsRun(); });

exports.onSlotFreed = onValueWritten(
  { ref: "instructors/{iid}/timeslots/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before?.val();
    const after  = event.data.after?.val();
    await noteSlotClaim(event.params.iid, null, event.params.date, event.params.slotId, before, after);

    // Перехід до available: true (звільнився або з'явився новий слот)
    if (before?.available === true) return; // вже був вільний — не дублюємо
    if (!after || after.available !== true) return;

    const { iid, date, slotId } = event.params;

    const enabledSnap = await iRef(iid, "admin_settings/slotFreedPushEnabled").get();
    if (enabledSnap.exists() && enabledSnap.val() === false) return;

    // Тільки найближчі 10 днів
    const slotDate = new Date(date + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.round((slotDate - today) / 86400000);
    if (diffDays < 0 || diffDays > 10) return;

    const time = after.time;
    if (!time) return;

    const slotKey = `${date}_${time}`;
    // Записуємо в чергу — пуш відправиться через 5 хв якщо слот ще вільний
    await iRef(iid, `slotFreedQueue/${slotKey}`).set({
      date, time, sendAfter: Date.now() + 5 * 60 * 1000,
    }).catch(() => {});

    // Якщо в цьому слоті був phone-only запис — скасовуємо його
    const slotBookingSnap = await iRef(iid, `slotBookings/${date}/${slotId}`).get();
    if (slotBookingSnap.exists()) {
      const { phone, bookingId } = slotBookingSnap.val();
      if (phone && bookingId) {
        await iRef(iid, `bookings_by_phone/${phone}/${bookingId}`).update({
          status: "cancelled", cancelledAt: Date.now(), cancelledBy: "admin"
        }).catch(() => {});
        await iRef(iid, `slotBookings/${date}/${slotId}`).remove().catch(() => {});
      }
    }
  }
);

// Те саме для календаря майстра салону (timeslots_m/{mid}): слот звільнився → пуш клієнтам через 5 хв, якщо ще вільний
exports.onMasterSlotFreed = onValueWritten(
  { ref: "instructors/{iid}/timeslots_m/{mid}/{date}/{slotId}", region: "europe-west1" },
  async (event) => {
    const before = event.data.before?.val();
    const after  = event.data.after?.val();
    await noteSlotClaim(event.params.iid, event.params.mid, event.params.date, event.params.slotId, before, after);
    if (before?.available === true) return;
    if (!after || after.available !== true) return;

    const { iid, mid, date, slotId } = event.params;
    const enabledSnap = await iRef(iid, "admin_settings/slotFreedPushEnabled").get();
    if (enabledSnap.exists() && enabledSnap.val() === false) return;

    const slotDate = new Date(date + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.round((slotDate - today) / 86400000);
    if (diffDays < 0 || diffDays > 10) return;
    const time = after.time;
    if (!time) return;

    await iRef(iid, `slotFreedQueue/${mid}__${date}_${time}`).set({
      date, time, master: mid, sendAfter: Date.now() + 5 * 60 * 1000,
    }).catch(() => {});

    // Phone-only запис у цьому слоті майстра — скасовуємо, як і для календаря власника
    const sb = await iRef(iid, `slotBookings_m/${mid}/${date}/${slotId}`).get();
    if (sb.exists()) {
      const { phone, bookingId } = sb.val();
      if (phone && bookingId) {
        await iRef(iid, `bookings_by_phone/${phone}/${bookingId}`).update({ status: "cancelled", cancelledAt: Date.now(), cancelledBy: "admin" }).catch(() => {});
        await iRef(iid, `slotBookings_m/${mid}/${date}/${slotId}`).remove().catch(() => {});
      }
    }
  }
);

// Кожну хвилину: відправляємо відкладені пуші про звільнені слоти
exports.flushSlotFreedQueue = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    // Тихі години 23:00–6:00 за Києвом
    const kyivHour = parseInt(new Date().toLocaleString("uk", { timeZone: "Europe/Kiev", hour: "2-digit", hour12: false }), 10);
    if (kyivHour >= 23 || kyivHour < 6) return;

    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadGated(iid, ["slotFreedQueue"], ["license", "studentTokens", "lastSlotNotif", "users", "staff", "admin_settings/profile"]);

      if (isLicenseReadonly(inst?.license)) continue;
      const queueData = inst?.slotFreedQueue;
      if (!queueData) continue;

      const tasks = Object.entries(queueData)
        .filter(([, val]) => val && val.sendAfter <= now)
        .map(([key, val]) => ({ key, ...val }));
      if (!tasks.length) continue;

      // Всі студенти з увімкненими push-сповіщеннями
      const notifyUids = Object.keys(inst?.studentTokens || {});
      if (!notifyUids.length) continue;

      // Rate-limit: не слати одному студенту частіше ніж раз на 30 хвилин
      const lastNotifData = inst?.lastSlotNotif || {};
      const RATE_LIMIT_MS = 30 * 60 * 1000;

      for (const { key, date, time, master } of tasks) {
        await iRef(iid, `slotFreedQueue/${key}`).remove().catch(() => {});

        // Перевіряємо що слот ще вільний (у календарі власника або майстра салону)
        const slotId = `slot${time.replace(":", "")}`;
        const slotSnap = await iRef(iid, `${slotsRootOf(iid, master)}/${date}/${slotId}`).get();
        const slot = slotSnap.val();
        if (!slot || slot.available !== true) continue;

        // Broadcast на всіх клієнтів — беремо СИРИЙ текст першого активного
        // шаблону auto_queue (без запису в чат, щоб не заспамити чат усіх
        // клієнтів), а {ім'я} підставляємо нижче окремо для кожного клієнта.
        const tpl = await getActiveTemplateRaw(iid, "auto_queue").catch(() => null);
        const rawTitle = tpl?.title || "📅 Звільнився слот!";
        const rawBody  = tpl?.body  || "{date} о {time} — є вільне місце";
        const url   = `https://aldemi.com.ua/junoclient/cabinet?date=${date}${master && master !== iid ? `&master=${master}` : ""}`;

        for (const uid of notifyUids) {
          if (lastNotifData[uid] && now - lastNotifData[uid] < RATE_LIMIT_MS) continue;
          const profileSnap = await iRef(iid, `users/${uid}/profile`).get().catch(() => null);
          const L = normLang(inst?.users?.[uid]?.lang);
          const dateFormatted = fmtDateLong(L, date);
          const vars = { "дата": dateFormatted, "час": time, "ім'я": profileSnap?.val()?.name || t(L, "Клієнт"), "майстер": (master && inst?.staff?.[master]?.name) || inst?.admin_settings?.profile?.name || "", "інструктор": inst?.admin_settings?.profile?.name || "" };
          // типовий (не змінений майстром) шаблон перекладається, текст майстра — як є
          const title = renderTemplateBody(t(L, rawTitle), vars);
          const body  = renderTemplateBody(tpl ? t(L, rawBody) : t(L, rawBody, { date: dateFormatted, time }), vars);
          const sent = await pushStudent(iid, uid, title, body, { url, date, time }).catch(() => false);
          if (!sent) continue; // токен мертвий/не знайдено — не займаємо rate-limit слот даремно
          await saveNotification(iid, uid, title, body, "slot_freed").catch(() => {});
          lastNotifData[uid] = now; // локально щоб не спамити кілька слотів за один запуск
          await iRef(iid, `lastSlotNotif/${uid}`).set(now).catch(() => {});
        }
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// Відправляє відкладені повідомлення про перенос запису (дебаунс 1 хвилина)
exports.flushRescheduleQueue = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();

    for (const iid of await listInstructorIds()) {
      try {
      const inst = await loadGated(iid, ["rescheduleQueue"], ["license", "users", "admin_data/templates"]);

      if (isLicenseReadonly(inst?.license)) continue;
      const queueData = inst?.rescheduleQueue;
      if (!queueData) continue;

      const tasks = [];
      for (const [uid, userQueue] of Object.entries(queueData)) {
        for (const [bookingId, entry] of Object.entries(userQueue || {})) {
          if (entry && entry.sendAfter <= now) tasks.push({ uid, bookingId, body: entry.body, entry });
        }
      }
      await Promise.all(tasks.map(async ({ uid, bookingId, body, entry }) => {
        const tTitle = (L) => t(L, "🔄 Запис перенесено");
        // Є дані перенесення — збираємо текст мовою клієнта; старі записи черги (лише body) йдуть українською
        const tBody = entry.date ? (L) => t(L, "Новий час: {date} о {time} (було {oldDate} о {oldTime})", {
          date: fmtDateLong(L, entry.date), time: entry.time, oldDate: fmtDateLong(L, entry.oldDate), oldTime: entry.oldTime,
        }) : body;
        // Активний шаблон «Запис перенесено» (Шаблони) — текст майстра в чат + push; інакше — стандартний push
        let usedTpl = false;
        if (entry.date && hasTplTrigger(inst?.admin_data?.templates, "auto_reschedule")) {
          const nm = inst?.users?.[uid]?.profile?.name || "";
          usedTpl = await sendActiveTemplates(iid, uid, "auto_reschedule", (L) => ({
            "ім'я": nm || t(L, "Клієнт"), "дата": fmtDateLong(L, entry.date), "час": entry.time,
            "стара дата": fmtDateLong(L, entry.oldDate), "старий час": entry.oldTime,
          })).catch(() => false);
        }
        if (!usedTpl) {
          await pushStudent(iid, uid, tTitle, tBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" });
          await saveNotification(iid, uid, tTitle, tBody, "booking_rescheduled");
        }
        await iRef(iid, `rescheduleQueue/${uid}/${bookingId}`).remove();
        console.log(`flushRescheduleQueue: sent to iid=${iid} uid=${uid} bookingId=${bookingId}`);
      }));
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// Студент надіслав повідомлення → пуш адміну
exports.onStudentMessage = onValueCreated(
  { ref: "instructors/{iid}/chats/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "student") return;

    const { iid, uid } = event.params;
    // Загальний чат (uid="general") кладе ім'я прямо в повідомлення —
    // users/general/profile не існує, тож інакше завжди був би "Студент".
    let name = msg.name;
    if (!name) {
      const profileSnap = await iRef(iid, `users/${uid}/profile`).get();
      name = profileSnap.val()?.name;
    }

    const text = msg.text || "";
    if (uid !== "general" && !(await shouldPushStudentMsg(iid, uid))) return;
    await pushAdmin(iid, (L) => `💬 ${name || t(L, "Студент")}`, text.length > 100 ? text.slice(0, 100) + "…" : text);
  }
);

// Адмін надіслав повідомлення (ручний чат, розсилка, ручна відправка
// шаблону з вкладки "Шаблони") → пуш клієнту. Раніше такого тригера не було
// взагалі — ці повідомлення лише записувались у chats/{uid}, а push
// студенту ніколи не йшов. auto:true пропускаємо — ті повідомлення вже
// отримали власний push з sendActiveTemplates (auto_confirm/auto_cancel),
// інакше клієнт отримав би два пуші на одне й те саме повідомлення.
exports.onInstructorMessage = onValueCreated(
  { ref: "instructors/{iid}/chats/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "admin" || msg.auto) return;

    const { iid, uid } = event.params;
    if (uid === "general") return;

    const text = msg.text || "";
    if (!text) return;
    const name = (typeof msg.senderName === "string" && msg.senderName.trim()) || await getInstructorName(iid);
    const chatTitle = (L) => `💬 ${name || t(L, "Майстер")}`, chatBody = text.length > 100 ? text.slice(0, 100) + "…" : text;
    await pushStudent(iid, uid, chatTitle, chatBody, {
      url: "https://aldemi.com.ua/junoclient/cabinet/chat",
    });
    // «Події» клієнта: відповідь у чаті видно й без push (немає токена / вимкнено)
    await saveNotification(iid, uid, chatTitle, chatBody, "admin_message").catch(() => {});
  }
);

// Салон: окремі треди клієнта з майстром — chats_m/{mid}/{uid}. Непрочитані й push — по треду (chatMeta_m/{mid}/{uid}).
// Клієнт написав майстру → push саме цьому майстру (власник бачить тред в адмінці й без push)
exports.onStudentMasterMessage = onValueCreated(
  { ref: "instructors/{iid}/chats_m/{mid}/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "student") return;
    const { iid, mid, uid } = event.params;
    let name = msg.name;
    if (!name) name = (await iRef(iid, `users/${uid}/profile`).get()).val()?.name;
    const text = msg.text || "";
    if (!(await shouldPushStudentMsg(iid, uid))) return;
    await pushMaster(iid, mid, (L) => `💬 ${name || t(L, "Студент")}`, text.length > 100 ? text.slice(0, 100) + "…" : text);
  }
);

// Майстер (або власник) написав у тред з майстром → push клієнту з посиланням на цей тред
exports.onMasterThreadMessage = onValueCreated(
  { ref: "instructors/{iid}/chats_m/{mid}/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "admin" || msg.auto) return;
    const { iid, mid, uid } = event.params;
    const text = msg.text || "";
    if (!text) return;
    let name = typeof msg.senderName === "string" && msg.senderName.trim();
    if (!name) name = (await iRef(iid, `staff/${mid}/name`).get()).val() || (await getInstructorName(iid));
    const chatTitle = (L) => `💬 ${name || t(L, "Майстер")}`, chatBody = text.length > 100 ? text.slice(0, 100) + "…" : text;
    await pushStudent(iid, uid, chatTitle, chatBody, {
      url: `https://aldemi.com.ua/junoclient/cabinet/chat?m=${encodeURIComponent(mid)}`,
    });
    await saveNotification(iid, uid, chatTitle, chatBody, "admin_message").catch(() => {});
  }
);

// Ручна відправка шаблону з каналом "push" (вкладка "Шаблони") — клієнт
// отримує лише push-сповіщення, без запису повідомлення в чат. Клієнт
// пише в цей тимчасовий вузол, функція шле push і одразу прибирає запис.
exports.onTemplatePush = onValueCreated(
  { ref: "instructors/{iid}/templatePush/{uid}/{pushId}", region: "europe-west1" },
  async (event) => {
    const req = event.data.val();
    const { iid, uid, pushId } = event.params;
    if (req && req.title) {
      await pushStudent(iid, uid, req.title, req.body || "", {});
      await saveNotification(iid, uid, req.title, req.body || "", "template").catch(() => {});
    }
    await iRef(iid, `templatePush/${uid}/${pushId}`).remove().catch(() => {});
  }
);

// «Надіслати тест собі» з вкладки «Шаблони»: майстер бачить, як прийде сповіщення клієнту
exports.onTemplateTest = onValueCreated(
  { ref: "instructors/{iid}/templateTest/{id}", region: "europe-west1" },
  async (event) => {
    const { iid, id } = event.params;
    const req = event.data.val();
    if (req && typeof req.title === "string" && typeof req.body === "string") {
      await pushAdmin(iid, `🧪 ${req.title.slice(0, 100)}`, req.body.slice(0, 1000), {}).catch(() => false);
    }
    await iRef(iid, `templateTest/${id}`).remove().catch(() => {});
  }
);

// Кожні 5 хв: нагадування за 24 год і за 2 год до запису. Раніше запуск був раз на годину з
// вікном ±30 хв — тому "за 2 год" могло прийти за 2г25хв до запису. Тепер вікна вузькі:
// надсилаємо, щойно до запису лишилось ≤24г / ≤2г (і не раніше ніж 23г / 1г45хв).
exports.sendLessonReminders = onSchedule(
  { schedule: "every 5 minutes", region: "europe-west1" },
  async () => {
    const now = Date.now();
    const kyivHour = parseInt(
      new Date().toLocaleString("uk", { timeZone: "Europe/Kiev", hour: "2-digit", hour12: false }), 10
    );


    for (const iid of await listInstructorIds()) {
      try {
      // Акаунт з індексом remind_idx читає лише вікно дат; без індексу — повне читання (і заодно будує індекс)
      const ready = (await iRef(iid, "remindIdxReady").get()).val() === true;
      const c = ready ? await remindCandidatesIndexed(iid, now) : await remindCandidatesFull(iid);
      if (!c || !c.list.length || isLicenseReadonly(c.license)) continue;
      // Шаблони майстра: масив є — нагадування лише за активними шаблонами (вимкнений = не надсилається)
      const { tplList, sentOf, langOf, earlierOf } = c;
      const updates = {};

      {
        for (const { uid, bookingId, b } of c.list) {
          if (!b || b.status === "cancelled" || b.cancelledBy) continue;
          if (!b.date || !b.time) continue;

          const lessonMs = kyivLocalToMs(b.date, b.time);
          const diffMs = lessonMs - now;
          const sent = sentOf(uid, bookingId);
          const L = normLang(langOf(uid));
          const dateFmt = fmtDateLong(L, b.date);
          const reminderVars = { "ім'я": b.studentName || t(L, "Клієнт"), "дата": dateFmt, "час": b.time };

          // «Дякуємо за перший візит» (шаблон auto_thanks, типово вимкнений): через 1–3 год після кінця ПЕРШОГО візиту клієнта
          if (diffMs <= 0) {
            const endMs = lessonMs + (b.durMin || (b.durationHours ? b.durationHours * 60 : 60)) * 60000;
            const since = now - endMs;
            if (!sent.thx && since >= 3600000 && since <= 3 * 3600000 && b.status !== "noshow" && hasTplTrigger(tplList, "auto_thanks")) {
              const earlier = await earlierOf(uid, bookingId, lessonMs);
              if (!earlier) {
                const ok = await sendActiveTemplates(iid, uid, "auto_thanks", reminderVars).catch(() => false);
                if (ok) updates[`sentReminders/${uid}/${bookingId}/thx`] = true;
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
            const inWindow = H >= 12
              ? !(kyivHour >= 23 || kyivHour < 6) && diffMs >= (H - 1) * 3600000 && diffMs <= H * 3600000
              : diffMs >= H * 3600000 - 15 * 60000 && diffMs <= H * 3600000;
            if (!inWindow) continue;
            const usedTpl = tplList ? await sendActiveTemplates(iid, uid, "auto_reminder", reminderVars, (x) => reminderHoursOf(x) === H).catch(() => false) : false;
            if (usedTpl) { updates[`sentReminders/${uid}/${bookingId}/${key}`] = true; continue; }
            const rTitle = H === 2 ? t(L, "⏰ Запис через 2 години") : t(L, "⏰ Нагадування про запис");
            const rBody = H === 24 ? t(L, "Завтра о {time} — {date}", { time: b.time, date: dateFmt }) : t(L, "{date} о {time}", { time: b.time, date: dateFmt });
            const pushed = await pushStudent(iid, uid, rTitle, rBody, { url: "https://aldemi.com.ua/junoclient/cabinet/bookings" }).catch(() => false);
            if (pushed) {
              await saveNotification(iid, uid, rTitle, rBody, "reminder");
              updates[`sentReminders/${uid}/${bookingId}/${key}`] = true;
            }
          }
        }
      }

      if (Object.keys(updates).length) await iRef(iid).update(updates).catch(() => {});
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

const bookingEarlier = (bks, bookingId, lessonMs) => Object.entries(bks || {}).some(([id2, o]) => id2 !== bookingId && o && o.date && o.time && o.status !== "cancelled" && !o.cancelledBy && kyivLocalToMs(o.date, o.time) < lessonMs);

// Старий шлях (акаунт ще без індексу): повне читання, як раніше; заодно будує remind_idx і ставить remindIdxReady.
async function remindCandidatesFull(iid) {
  const inst = await loadGated(iid, ["activeStudents", "studentTokens"], ["license", "sentReminders", "admin_data/templates", "bookings", "bookings_by_phone", "users"]);
  if (!inst || !Object.keys(inst).length) return null;
  const fromDay = kyivDateKey(Date.now() - 86400000);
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
    earlierOf: async (uid, id, ms) => bookingEarlier(byUid[uid], id, ms),
  };
}

// Новий шлях: лише вікно дат індексу (вчора … +7 діб — найдовше нагадування 168 год) і точкові читання.
async function remindCandidatesIndexed(iid, now) {
  const from = kyivDateKey(now - 86400000), to = kyivDateKey(now + 169 * 3600000);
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
      if (bookingEarlier((await iRef(iid, `bookings/${uid}`).get()).val(), id, ms)) return true;
      return (await iRef(iid, `bookings_archive/${uid}`).limitToFirst(1).get()).exists();
    },
  };
}

// Нагадування "з будильником" для особистих подій адміна (bookings/personal/*)
// з полем reminderHours. Раз на хвилину — при "За 15 хв"/"За 30 хв" вікно
// [0, reminderHours] само по собі не ширше за 15/30 хв, і перевірка раз на
// 15 хв (як було раніше) регулярно повністю проскакувала його між двома
// тіками, залежно від фази — нагадування мовчки не приходило.
// Щодня о 11:00 за Києвом: клієнтам, яким «пора» повторити послугу (service.rebookDays), надсилаємо м'яке нагадування
const { findRebookDue, findWinbackDue, findBirthdays } = require("./rebook");
exports.sendRebookReminders = onSchedule(
  { schedule: "0 11 * * *", timeZone: "Europe/Kyiv", region: "europe-west1" },
  async () => {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
    for (const iid of await listInstructorIds()) {
      try {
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
      // Лише майбутні події (з сьогодні), а не вся історія особистих подій — щохвилинний запуск
      const personal = (await iRef(iid, "bookings/personal").orderByChild("date").startAt(kyivDateKey(now)).get()).val();
      if (!personal) continue;
      if (isLicenseReadonly((await iRef(iid, "license").get()).val())) continue;

      const updates = {};
      for (const [id, ev] of Object.entries(personal)) {
        if (!ev || ev.status !== "personal" || ev.reminderSent || !ev.reminderHours) continue;
        if (!ev.date || !ev.time) continue;

        const startMs = kyivLocalToMs(ev.date, ev.time);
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
    const tokened = tokenSnap.exists()
      ? Object.entries(tokenSnap.val()).flatMap(([uid, devices]) =>
          Object.values(devices || {}).filter(Boolean).map(token => ({ uid, token }))
        )
      : [];

    if (!tokened.length) {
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
    const url = `https://aldemi.com.ua/junoclient/cabinet?date=${date}${slotsArr[0] ? `&time=${encodeURIComponent(slotsArr[0])}` : ""}`;
    const notifiedUids = [...new Set(tokened.map(({ uid }) => uid))];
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

    await Promise.all(notifiedUids.map(uid => saveNotification(iid, uid, texts[langOf[uid]].title, texts[langOf[uid]].body, "slot_broadcast").catch(() => {})));
    await iRef(iid, `push_tasks/${taskId}`).update({ status: "sent", sentCount, sentAt: Date.now() });
  }
);
// Кожну хвилину: пуш-нагадування по нотатках дня з увімкненим дзвіночком (notify:true).
// Спрацьовує один раз, рівно в хвилину початку інтервалу (startMin), за київським часом.
exports.flushDayNoteReminders = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1" },
  async () => {
    const now = new Date();
    const kyivParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kiev", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
    const dateStr = `${kyivParts.year}-${kyivParts.month}-${kyivParts.day}`;
    const nowMin = parseInt(kyivParts.hour, 10) * 60 + parseInt(kyivParts.minute, 10);


    for (const iid of await listInstructorIds()) {
      try {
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

// Кожні 6 годин: за 3 дні до кінця — попередження (один раз на період),
// у пільгову добу — нагадування (один раз), після неї — статус suspended.
// Якщо вузла license нема — нічого не робимо (фіча вимкнена для цього інстансу).
exports.checkLicenseExpiry = onSchedule(
  { schedule: "every 6 hours", region: "europe-west1" },
  async () => {
    const now = Date.now();
    const link = { url: "https://aldemi.com.ua/junoadmin" };

    // Лише вузол license кожного майстра (раніше читалось усе дерево instructors разом із чатами)
    for (const iid of await listInstructorIds()) {
      try {
      const license = (await iRef(iid, "license").get()).val();
      if (!license || license.status === "suspended") continue;
      const untilTs = licenseUntilTs(license);
      if (!untilTs) continue;

      if (now > untilTs + LICENSE_GRACE_MS) {
        await iRef(iid, "license/status").set("suspended");
        await pushAdmin(iid, (L) => t(L, "🔒 Режим читання"),
          (L) => t(L, "Підписку не оплачено — акаунт переведено в режим читання. Оплатіть у Налаштуваннях, щоб відновити роботу."), link).catch(() => {});
      } else if (now > untilTs) {
        if (license.graceNotifiedFor !== untilTs) {
          await iRef(iid, "license/graceNotifiedFor").set(untilTs);
          await pushAdmin(iid, (L) => t(L, "⚠️ Підписку не оплачено"),
            (L) => t(L, "Сьогодні остання доба — далі акаунт перейде в режим читання. Оплатіть у Налаштуваннях."), link).catch(() => {});
        }
      } else if (untilTs - now <= LICENSE_WARN_MS && license.warnedFor !== untilTs) {
        const days = Math.max(1, Math.ceil((untilTs - now) / 86400000));
        await iRef(iid, "license/warnedFor").set(untilTs);
        const what = license.status === "trial" ? "Пробний період" : "Підписка";
        await pushAdmin(iid, (L) => t(L, "⏳ Скоро завершення"),
          (L) => t(L, "{what} закінчується {date} (через {days} дн.). Продовжіть у Налаштуваннях.", { what: t(L, what), date: fmtKyivDate(untilTs, L), days }), link).catch(() => {});
      }
          } catch (e) { console.error(`tenant ${iid} failed:`, e?.message || e); }
    }
  }
);

// ─── Форма зв'язку лендингу (landing/ → /api/contact) ──────────────
// Публічний POST без авторизації: honeypot-поле "website", валідація довжин,
// обмеження частоти за хешем IP (30 с між запитами, до 5 за годину). Повідомлення
// зберігаються в system/contactMessages (читає лише суперадмін, вкладка "Звернення").
// invoker:"public" — без нього Cloud Run відповідав 403 до виклику функції (форма лендингу й моніторинг не працювали)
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
    const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
    const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);
    const now = Date.now();
    const rate = await db.ref(`system/contactRate/${ipHash}`).transaction(cur => {
      const c = cur || { w: now, n: 0, t: 0 };
      if (now - c.w > 3600000) { c.w = now; c.n = 0; }
      if (now - c.t < 30000 || c.n >= 5) return; // перевищено ліміт — скасовуємо транзакцію
      c.n += 1; c.t = now;
      return c;
    });
    if (!rate.committed) { res.status(429).json({ ok: false, error: "rate" }); return; }
    await db.ref("system/contactMessages").push({ name, email, phone, message, at: now, ip: ipHash, status: "new" });
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("submitContact error:", e);
    res.status(500).json({ ok: false });
  }
});

// ─── Моніторинг помилок (адмінка і застосунок клієнта → /api/report-error) ──────
// Публічний POST без авторизації (помилка може статись до входу). Захист: ліміт 20 запитів/хв
// за хешем IP, обрізання довжин, групування за відбитком (повтор лише збільшує лічильник).
// Дані — system/errorLog/{відбиток} (читає лише суперадмін, вкладка "Помилки"). Про НОВУ
// помилку власнику йде push (не частіше ніж раз на 10 хв), а в Cloud Logging — console.error.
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
    const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
    const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);
    const now = Date.now();
    const rate = await db.ref(`system/errorRate/${ipHash}`).transaction(cur => {
      const c = cur || { w: now, n: 0 };
      if (now - c.w > 60000) { c.w = now; c.n = 0; }
      if (c.n >= 20) return; // перевищено ліміт — скасовуємо транзакцію
      c.n += 1;
      return c;
    });
    if (!rate.committed) { res.status(429).json({ ok: false }); return; }
    const fp = crypto.createHash("sha1").update(`${app}|${message}|${stack.split("\n").slice(0, 2).join("|")}`).digest("hex").slice(0, 16);
    let isNew = false;
    await db.ref(`system/errorLog/${fp}`).transaction(cur => {
      isNew = !cur;
      return cur
        ? { ...cur, count: (cur.count || 1) + 1, last: now, version, url, ua }
        : { app, message, stack, url, version, ua, count: 1, first: now, last: now };
    });
    res.status(200).json({ ok: true });
    if (!isNew) return;
    console.error(`clientError [${app} ${version}] ${message}\n${stack}`);
    const push = await db.ref("system/errorLogMeta/lastPush").transaction(cur => (cur && now - cur < 600000 ? undefined : now));
    if (!push.committed) return;
    const owner = await admin.auth().getUserByEmail(VENDOR_EMAIL).catch(() => null);
    if (owner) await pushAdmin(owner.uid, `🐞 Нова помилка (${app === "client" ? "клієнт" : "адмінка"} ${version})`, message.slice(0, 120), {}).catch(() => {});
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
  const pkRate = (await db.ref("system/passkeyRate").get()).val() || {};
  for (const [k, v] of Object.entries(pkRate)) if (!v || (v.w || 0) < now - 3600000) upd[`system/passkeyRate/${k}`] = null;
  // Невикористані челенджі passkey (живуть 5 хв) — щоб запити без входу не роздували базу
  try {
    const oldCh = (await db.ref("passkey_challenges").orderByChild("at").endAt(now - 3600000).limitToFirst(5000).get()).val() || {};
    for (const k of Object.keys(oldCh)) upd[`passkey_challenges/${k}`] = null;
  } catch (e) { console.warn("cleanup passkey_challenges:", e.message); } // без індексу (старі правила) — пропускаємо, решта чистки йде далі
  if (Object.keys(upd).length) await db.ref().update(upd);
});

// ─── Видалення акаунтів ──────────────────────────────────────────────
// POST /api/delete-account (Bearer ID-токен). Тіло: {type:"instructor", iid} або {type:"student", iid, uid}.
//  • майстер: може сам майстер (uid === iid) або суперадмін;
//  • клієнт: сам клієнт (uid === токен), його майстер або суперадмін.
// Перед видаленням майстра повний архів його даних кладеться в Storage:
// backups/deleted/{iid}-{ts}.json (це не чіпає щоденне очищення 30-денних копій).
const VENDOR_EMAIL = "sash5385@gmail.com";
const STUDENT_NODES = ["bookings", "bookings_archive", "chats", "chatMeta", "notifications", "userQueue", "users"];

async function deleteStudentData(iid, uid) {
  // 1) скасовуємо майбутні записи й звільняємо слоти
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  const bookings = (await iRef(iid, `bookings/${uid}`).get()).val() || {};
  for (const b of Object.values(bookings)) {
    if (!b || b.status === "cancelled" || b.cancelledBy || !b.date || b.date < today) continue;
    const bId = Object.keys(bookings).find((k) => bookings[k] === b);
    await freeBookingSlots(iid, uid, bId, b).catch(() => {});
  }
  // 2) видаляємо вузли клієнта
  const updates = {};
  STUDENT_NODES.forEach((n) => { updates[n + "/" + uid] = null; });
  updates[`activeStudents/${uid}`] = null;
  updates[`recentStudents/${uid}`] = null;
  updates[`studentColors/${uid}`] = null;
  updates[`studentTokens/${uid}`] = null;
  updates[`templatePush/${uid}`] = null;
  updates[`rescheduleQueue/${uid}`] = null;
  updates[`sentReminders/${uid}`] = null;
  updates[`chats/general/members/${uid}`] = null;
  // треди з майстрами салону (chats_m/{mid}/{uid}) — за індексом masterClients
  const mcAll = (await iRef(iid, "masterClients").get()).val() || {};
  Object.keys(mcAll).forEach((mid) => {
    if (!mcAll[mid]?.[uid]) return;
    updates[`chats_m/${mid}/${uid}`] = null;
    updates[`chatMeta_m/${mid}/${uid}`] = null;
    updates[`masterClients/${mid}/${uid}`] = null;
  });
  await iRef(iid).update(updates);
  // 3) прибираємо з черг очікування
  const queue = (await iRef(iid, "queue").get()).val() || {};
  const qUpd = {};
  Object.keys(queue).forEach((k) => { if (queue[k]?.entries?.[uid]) qUpd[`queue/${k}/entries/${uid}`] = null; });
  if (Object.keys(qUpd).length) await iRef(iid).update(qUpd);
}

// Вхід за Face ID / відбитком (WebAuthn passkeys) — див. passkey.js
exports.passkey = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, (req, res) => require("./passkey").handler(req, res));

exports.deleteAccount = onRequest({ region: "europe-west1", cors: true, timeoutSeconds: 300, memory: "512MiB" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  try {
    const idToken = (req.get("Authorization") || "").replace(/^Bearer /, "");
    if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
    const caller = await admin.auth().verifyIdToken(idToken);
    const isVendor = caller.email === VENDOR_EMAIL && caller.email_verified === true;
    const { type, iid, uid } = req.body || {};
    if (!iid || typeof iid !== "string" || /[.#$[\]/]/.test(iid)) { res.status(400).json({ error: "bad iid" }); return; }

    if (type === "instructor") {
      if (!isVendor && caller.uid !== iid) { res.status(403).json({ error: "forbidden" }); return; }
      if (iid === caller.uid && isVendor) { res.status(400).json({ error: "vendor account" }); return; }
      const inst = (await db.ref(`instructors/${iid}`).get()).val();
      // архів перед видаленням
      try {
        const bucket = admin.storage().bucket(BACKUP_BUCKET);
        await bucket.file(`backups/deleted/${iid}-${Date.now()}.json`).save(
          JSON.stringify({ iid, deletedAt: Date.now(), deletedBy: caller.uid, data: inst || null }),
          { contentType: "application/json", resumable: false });
      } catch (e) { console.error("deleteAccount: archive failed", e); res.status(500).json({ error: "archive" }); return; }
      const slug = inst?.admin_settings?.profile?.slug || (await db.ref(`instructor_index/${iid}/slug`).get()).val();
      const upd = { [`instructors/${iid}`]: null, [`instructor_index/${iid}`]: null };
      if (slug) upd[`slugs/${slug}`] = null;
      upd[`payment_test/${iid}`] = null;
      upd[`passkeys/${iid}`] = null;
      await db.ref().update(upd);
      // файли Storage майстра (фото, галерея)
      try { await admin.storage().bucket(BACKUP_BUCKET).deleteFiles({ prefix: `instructors/${iid}/` }); } catch (e) { console.warn("deleteAccount: storage", e.message); }
      // сам обліковий запис
      try { await admin.auth().deleteUser(iid); } catch (e) { console.warn("deleteAccount: auth", e.code); }
      console.log(`deleteAccount: instructor ${iid} deleted by ${caller.uid}`);
      res.json({ ok: true }); return;
    }

    if (type === "student") {
      const target = typeof uid === "string" ? uid : null;
      if (!target || /[.#$[\]/]/.test(target)) { res.status(400).json({ error: "bad uid" }); return; }
      const self = caller.uid === target;
      if (!self && !isVendor && caller.uid !== iid) { res.status(403).json({ error: "forbidden" }); return; }
      if (self) {
        // самовидалення: прибираємо дані в усіх майстрів, де є цей клієнт, і сам обліковий запис
        const idx = Object.keys((await db.ref("instructor_index").get()).val() || {});
        for (const id of idx) {
          if ((await iRef(id, `users/${target}`).get()).exists() || (await iRef(id, `bookings/${target}`).get()).exists()) {
            await deleteStudentData(id, target);
          }
        }
        try { await admin.auth().deleteUser(target); } catch (e) { console.warn("deleteAccount: auth", e.code); }
      } else {
        await deleteStudentData(iid, target);
      }
      console.log(`deleteAccount: student ${target} (iid=${iid}) deleted by ${caller.uid}`);
      res.json({ ok: true }); return;
    }
    res.status(400).json({ error: "type" });
  } catch (e) {
    console.error("deleteAccount error:", e);
    res.status(500).json({ error: "server" });
  }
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
  "staff", "master_settings", "masters", "masterClients", "pushTemplates", "groupSeats",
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

// ─── Оплата підписки: LiqPay + Monobank ───────────────────────────
// Обидва провайдери дають готовий hosted-чекаут з Apple Pay/Google Pay/карткою.
// LiqPay action:"subscribe" — справжнє автосписання щомісяця (вебхук сам
// продовжує ліцензію, без участі вендора). Monobank Acquiring — рахунок
// (invoice), не підписка: автосписання карткою Monobank Acquiring не дає,
// тому майстру доведеться раз на місяць самому натиснути оплату —
// але вендору (нам) все одно нічого перемикати вручну, вебхук робить усе сам.

const LIQPAY_PUBLIC_KEY  = defineSecret("LIQPAY_PUBLIC_KEY");
const LIQPAY_PRIVATE_KEY = defineSecret("LIQPAY_PRIVATE_KEY");
const MONOBANK_TOKEN     = defineSecret("MONOBANK_TOKEN");

const MONTHLY_PRICE_UAH = 299;
const YEARLY_PRICE_UAH  = 2999;
const LICENSE_PERIOD_MS      = 31  * 24 * 3600 * 1000; // трохи більше місяця — запас на затримку вебхука
const LICENSE_YEAR_PERIOD_MS = 366 * 24 * 3600 * 1000;

// LiqPay: signature = base64( sha1_binary(private_key + data + private_key) )
function liqpaySign(privateKey, data) {
  return crypto.createHash("sha1").update(privateKey + data + privateKey, "utf8").digest("base64");
}

// Продовжує ліцензію конкретного майстра на місяць від сьогодні, а якщо
// вона ще активна — від дати закінчення поточного періоду (щоб оплата
// заздалегідь не "згоряла").
// dedupeKey — унікальний ID саме цієї транзакції (LiqPay payment_id,
// Monobank invoiceId), а НЕ order_id/reference (той повторюється щомісяця
// для однієї підписки). Провайдери повторюють вебхук, якщо не отримали 200
// вчасно, тому без цієї перевірки один і той самий платіж продовжував би
// ліцензію по кілька разів. Транзакція на вузлі дедуплікації — щоб два
// майже одночасні повтори вебхука не проскочили обидва.
async function extendLicense(iid, provider, dedupeKey, extra = {}, plan = "month") {
  const now = Date.now();
  if (dedupeKey) {
    const dedupeRef = iRef(iid, `license/processedPayments/${dedupeKey}`);
    const result = await dedupeRef.transaction(current => current === null ? now : undefined);
    if (!result.committed) {
      console.log(`extendLicense: duplicate webhook, skipped (iid=${iid}, provider=${provider}, key=${dedupeKey})`);
      return;
    }
  }
  const snap = await iRef(iid, "license").get();
  const lic = snap.val() || {};
  const base = lic.status === "active" && lic.expiresAt > now ? lic.expiresAt : now;
  const periodMs = plan === "year" ? LICENSE_YEAR_PERIOD_MS : LICENSE_PERIOD_MS;
  const newExpiresAt = base + periodMs;
  const patch = {
    status: "active",
    plan: plan === "year" ? "yearly" : "monthly",
    provider,
    expiresAt: newExpiresAt,
    lastPaymentAt: now,
    ...extra,
  };
  // Журнал платежу — щоб за поверненням коштів точно відкотити саме цей період
  if (dedupeKey) {
    patch[`paymentLog/${dedupeKey}`] = {
      at: now, provider, periodMs, newExpiresAt,
      prevStatus: lic.status || null,
      prevExpiresAt: lic.expiresAt || null,
      prevPlan: lic.plan || null,
    };
  }
  await iRef(iid, "license").update(patch);
}

// Повернення коштів (статус "reversed" у вебхуку): знімаємо період, який дав цей платіж.
// Якщо після нього нових оплат не було — повертаємо ліцензію до стану ДО платежу
// (trial лишається trial, active — з попередньою датою, а якщо раніше її не було —
// suspended). Інакше просто віднімаємо тривалість цього платежу. Повторний вебхук
// ігнорується (прапорець reversedAt).
async function reverseLicense(iid, provider, dedupeKey) {
  if (!dedupeKey) return false;
  const logRef = iRef(iid, `license/paymentLog/${dedupeKey}`);
  const logSnap = await logRef.get();
  const log = logSnap.val();
  if (!log) { console.warn(`reverseLicense: no payment log (iid=${iid}, key=${dedupeKey})`); return false; }
  const claim = await iRef(iid, `license/paymentLog/${dedupeKey}/reversedAt`)
    .transaction(cur => cur === null ? Date.now() : undefined);
  if (!claim.committed) { console.log(`reverseLicense: already reversed (key=${dedupeKey})`); return false; }

  const lic = (await iRef(iid, "license").get()).val() || {};
  const now = Date.now();
  let patch;
  if (lic.expiresAt === log.newExpiresAt) {
    // нових оплат після цієї не було — повний відкат
    patch = log.prevStatus === "active" && log.prevExpiresAt
      ? { status: "active", expiresAt: log.prevExpiresAt, plan: log.prevPlan || "monthly" }
      : log.prevStatus === "trial"
        ? { status: "trial", expiresAt: null, plan: null }
        : { status: "suspended", expiresAt: null, plan: null };
  } else {
    // були й пізніші оплати — віднімаємо лише цей період
    patch = { expiresAt: Math.max(now, (lic.expiresAt || now) - (log.periodMs || 0)) };
  }
  await iRef(iid, "license").update({ ...patch, lastRefundAt: now });
  return true;
}

// order_id/reference провайдера несе iid майстра, щоб вебхук (без
// Firebase Auth контексту) знав, кому продовжувати ліцензію. UID Firebase
// Auth ніколи не містить дефіс, тож розбір безпечний.
// Річний тариф кодується як "-y-" (старі посилання без плану = місяць).
function buildPaymentRef(iid, plan) {
  return plan === "year" ? `drivepad-${iid}-y-${Date.now()}` : `drivepad-${iid}-${Date.now()}`;
}
function parsePaymentRef(ref) {
  const m = /^drivepad-([^-]+)(-y)?-\d+$/.exec(ref || "");
  return m ? { iid: m[1], plan: m[2] ? "year" : "month" } : null;
}

// Тестова оплата 1₴: сума береться на СЕРВЕРІ, якщо в БД є payment_test/{iid} = true.
// Вузол payment_test закритий правилами (за замовчуванням — заборона для клієнтів),
// тож вмикається лише вручну в Firebase Console (Realtime Database) для тестового
// майстра — майстер сам собі знижку виставити не може. Тариф/термін не
// змінюються: тестова оплата "рік" все одно продовжує ліцензію на рік.
async function isTestPayment(iid) {
  try { return (await db.ref(`payment_test/${iid}`).get()).val() === true; }
  catch { return false; }
}

// Створення LiqPay-замовлення на підписку. Викликається з фронту (кнопка
// оплати в Налаштуваннях), авторизований запит — Bearer ID-токен адміна.
exports.createLiqPayOrder = onRequest(
  { region: "europe-west1", secrets: [LIQPAY_PUBLIC_KEY, LIQPAY_PRIVATE_KEY], cors: true },
  async (req, res) => {
    if (req.method !== "POST") { res.status(405).send("Method not allowed"); return; }
    // LiqPay тимчасово вимкнено (приймаємо лише Monobank). Колбек liqpayCallback працює далі —
    // існуючі підписки з автосписанням продовжуються. Повернути: змінна середовища LIQPAY_ENABLED=1.
    if (process.env.LIQPAY_ENABLED !== "1") { res.status(503).json({ error: "liqpay disabled" }); return; }
    try {
      const authHeader = req.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
      const decoded = await admin.auth().verifyIdToken(idToken);
      const iid = decoded.uid;
      const plan = req.body?.plan === "year" ? "year" : "month";
      const testPay = await isTestPayment(iid);

      const publicKey  = LIQPAY_PUBLIC_KEY.value();
      const privateKey = LIQPAY_PRIVATE_KEY.value();
      const now = new Date();
      const pad = n => String(n).padStart(2, "0");
      const subscribeDateStart = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      const payload = {
        version: 3,
        public_key: publicKey,
        action: "subscribe",
        amount: testPay ? 1 : (plan === "year" ? YEARLY_PRICE_UAH : MONTHLY_PRICE_UAH),
        currency: "UAH",
        description: (plan === "year" ? "Juno — річна підписка" : "Juno — місячна підписка") + (testPay ? " (ТЕСТ 1₴)" : ""),
        order_id: buildPaymentRef(iid, plan),
        subscribe: 1,
        subscribe_date_start: subscribeDateStart,
        subscribe_periodicity: plan === "year" ? "year" : "month",
        server_url: "https://europe-west1-juno-booking.cloudfunctions.net/liqpayCallback",
        result_url: "https://aldemi.com.ua/junoadmin/",
        language: "uk",
      };
      const data = Buffer.from(JSON.stringify(payload)).toString("base64");
      const signature = liqpaySign(privateKey, data);
      res.json({ data, signature, action: "https://www.liqpay.ua/api/3/checkout" });
    } catch (e) {
      console.error("createLiqPayOrder error:", e);
      res.status(500).json({ error: "server error" });
    }
  }
);

// Серверний колбек LiqPay — приходить POST з полями data+signature напряму
// від LiqPay (без Firebase Auth, підпис — єдиний захист, тому перевіряємо
// його завжди перед тим, як довіряти вмісту).
exports.liqpayCallback = onRequest(
  { region: "europe-west1", secrets: [LIQPAY_PRIVATE_KEY] },
  async (req, res) => {
    try {
      const { data, signature } = req.body || {};
      if (!data || !signature) { res.status(400).send("bad request"); return; }
      const privateKey = LIQPAY_PRIVATE_KEY.value();
      const expected = liqpaySign(privateKey, data);
      // Порівняння за сталий час (не видає довжину збігу префікса через таймінг)
      const a = Buffer.from(String(expected)), b = Buffer.from(String(signature));
      if (a.length !== b.length || !require("crypto").timingSafeEqual(a, b)) {
        console.error("liqpayCallback: invalid signature");
        res.status(400).send("invalid signature");
        return;
      }
      const payload = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
      console.log(`liqpayCallback: order=${payload.order_id} status=${payload.status}`);
      const parsed = parsePaymentRef(payload.order_id);
      const iid = parsed?.iid;
      if (!iid) {
        console.error(`liqpayCallback: cannot parse iid from order_id=${payload.order_id}`);
        res.status(200).send("ok");
        return;
      }
      if (payload.status === "reversed") {
        const key = payload.payment_id != null ? String(payload.payment_id) : payload.order_id;
        const done = await reverseLicense(iid, "liqpay", key);
        if (done) await pushAdmin(iid, (L) => t(L, "↩️ Платіж повернено ({provider})", { provider: "LiqPay" }), (L) => t(L, "Кошти повернено — підписку Juno знято."), {}).catch(() => {});
      } else if (["subscribed", "success", "sandbox"].includes(payload.status)) {
        const dedupeKey = payload.payment_id != null ? String(payload.payment_id) : payload.order_id;
        await extendLicense(iid, "liqpay", dedupeKey, { liqpayOrderId: payload.order_id }, parsed.plan);
        await pushAdmin(iid, (L) => t(L, "✅ Оплата отримана ({provider})", { provider: "LiqPay" }), (L) => t(L, "Підписку Juno продовжено на {period}.", { period: t(L, parsed.plan === "year" ? "рік" : "місяць") }), {}).catch(() => {});
      } else {
        console.warn(`liqpayCallback: non-success status "${payload.status}" for order=${payload.order_id}`);
      }
      res.status(200).send("ok");
    } catch (e) {
      console.error("liqpayCallback error:", e);
      res.status(500).send("error");
    }
  }
);

const MONOBANK_API = "https://api.monobank.ua/api/merchant";
let cachedMonoPubKeyPem = null;

async function getMonobankPubKey(token) {
  if (cachedMonoPubKeyPem) return cachedMonoPubKeyPem;
  const resp = await fetch(`${MONOBANK_API}/pubkey`, { headers: { "X-Token": token } });
  const json = await resp.json();
  cachedMonoPubKeyPem = Buffer.from(json.key, "base64").toString("utf8");
  return cachedMonoPubKeyPem;
}

// Створення рахунку Monobank Acquiring (hosted-сторінка з Apple/Google Pay).
exports.createMonobankInvoice = onRequest(
  { region: "europe-west1", secrets: [MONOBANK_TOKEN], cors: true },
  async (req, res) => {
    if (req.method !== "POST") { res.status(405).send("Method not allowed"); return; }
    try {
      const authHeader = req.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
      const decoded = await admin.auth().verifyIdToken(idToken);
      const iid = decoded.uid;
      const plan = req.body?.plan === "year" ? "year" : "month";
      const testPay = await isTestPayment(iid);

      const token = MONOBANK_TOKEN.value();
      const resp = await fetch(`${MONOBANK_API}/invoice/create`, {
        method: "POST",
        headers: { "X-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: (testPay ? 1 : (plan === "year" ? YEARLY_PRICE_UAH : MONTHLY_PRICE_UAH)) * 100,
          ccy: 980,
          merchantPaymInfo: {
            reference: buildPaymentRef(iid, plan),
            destination: (plan === "year" ? "Juno — річна підписка" : "Juno — місячна підписка") + (testPay ? " (ТЕСТ 1₴)" : ""),
          },
          redirectUrl: "https://aldemi.com.ua/junoadmin/",
          webHookUrl: "https://europe-west1-juno-booking.cloudfunctions.net/monobankCallback",
          validity: 3600,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        console.error("createMonobankInvoice: monobank error", json);
        res.status(502).json({ error: "monobank error" });
        return;
      }
      res.json({ pageUrl: json.pageUrl, invoiceId: json.invoiceId });
    } catch (e) {
      console.error("createMonobankInvoice error:", e);
      res.status(500).json({ error: "server error" });
    }
  }
);

// Вебхук Monobank — підпис перевіряємо публічним ключем мерчанта (ECDSA
// P-256 над сирим тілом запиту). ВАЖЛИВО: формат X-Sign (base64 DER) звірено
// з відкритою документацією без прямого доступу до офіційних докс (мережевий
// проксі блокував api.monobank.ua) — перед першим реальним запуском
// обов'язково перевірити на тестовому вебхуку від Monobank.
exports.monobankCallback = onRequest(
  { region: "europe-west1", secrets: [MONOBANK_TOKEN] },
  async (req, res) => {
    try {
      const signatureB64 = req.get("X-Sign");
      const rawBody = req.rawBody;
      if (!signatureB64 || !rawBody) { res.status(400).send("bad request"); return; }

      const token = MONOBANK_TOKEN.value();
      const pubKeyPem = await getMonobankPubKey(token);
      const verifier = crypto.createVerify("SHA256");
      verifier.update(rawBody);
      const valid = verifier.verify(pubKeyPem, Buffer.from(signatureB64, "base64"));
      if (!valid) {
        console.error("monobankCallback: invalid signature");
        res.status(400).send("invalid signature");
        return;
      }

      const payload = req.body || {};
      console.log(`monobankCallback: invoice=${payload.invoiceId} status=${payload.status}`);
      const parsed = parsePaymentRef(payload.merchantPaymInfo?.reference || payload.reference);
      const iid = parsed?.iid;
      if (!iid) {
        console.error(`monobankCallback: cannot parse iid from reference`);
        res.status(200).send("ok");
        return;
      }
      if (payload.status === "reversed") {
        const done = await reverseLicense(iid, "monobank", payload.invoiceId);
        if (done) await pushAdmin(iid, (L) => t(L, "↩️ Платіж повернено ({provider})", { provider: "Monobank" }), (L) => t(L, "Кошти повернено — підписку Juno знято."), {}).catch(() => {});
      }
      if (payload.status === "success") {
        await extendLicense(iid, "monobank", payload.invoiceId, { monobankInvoiceId: payload.invoiceId }, parsed.plan);
        await pushAdmin(iid, (L) => t(L, "✅ Оплата отримана ({provider})", { provider: "Monobank" }), (L) => t(L, "Підписку Juno продовжено на {period}.", { period: t(L, parsed.plan === "year" ? "рік" : "місяць") }), {}).catch(() => {});
      }
      res.status(200).send("ok");
    } catch (e) {
      console.error("monobankCallback error:", e);
      res.status(500).send("error");
    }
  }
);

// ── Telegram-бот (див. functions/telegram.js) ──
exports.telegramWebhook = onRequest({ region: "europe-west1", invoker: "public" }, (req, res) => tgWebhook(req, res));
exports.onTelegramConfig = onValueWritten({ ref: "_config/telegram/token", region: "europe-west1" }, (event) => tgOnConfigToken(event));
