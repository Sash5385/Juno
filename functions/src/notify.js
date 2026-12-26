// Сповіщення: push клієнту/майстру/персоналу, тексти сповіщень, шаблони повідомлень.
// Частина Cloud Functions (точка входу — functions/index.js).
const { LOCALE, MSGS_PER_10MIN, admin, fmtDateLong, hitRate, iRef, normLang, staffLang, studentLang, t, textFor, tgSendToStudent, tr, tzOf } = require("./base");

// Хелпер: зберегти сповіщення в RTDB для студента
async function saveNotification(iid, uid, title, body, type = "system") {
  const L = await studentLang(iid, uid);
  title = await tr(iid, textFor(title, L), L); body = await tr(iid, textFor(body, L), L);
  const ts = Date.now(), timeZone = await tzOf(iid); // сервер живе в UTC — час пишемо за салоном
  const time = new Date(ts).toLocaleTimeString(LOCALE[L], { timeZone, hour: "2-digit", minute: "2-digit" });
  const date = new Date(ts).toLocaleDateString(LOCALE[L], { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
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
const inStaff = async (iid, masterId) => (await iRef(iid, `staff/${masterId}/role`).get()).exists();
async function pushMaster(iid, masterId, title, body, data = {}) {
  // Майстра вже немає у складі салону — пишемо власнику, а не на пристрої колишнього майстра
  if (!masterId || masterId === iid || !(await inStaff(iid, masterId))) return pushAdmin(iid, title, body, data);
  return pushToStaffDevices(iid, `staffTokens/${masterId}`, title, body, data, await staffLang(iid, masterId));
}

// Подія запису: власник отримує завжди, майстер салону (masterId запису) — додатково на свої пристрої
async function pushBookingStaff(iid, booking, title, body, data = {}) {
  const res = await pushAdmin(iid, title, body, data);
  const m = booking && typeof booking.masterId === "string" ? booking.masterId : null;
  if (m && m !== iid && await inStaff(iid, m).catch(() => false)) await pushMaster(iid, m, title, body, data).catch(() => false);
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
const { symbolOf, formatPrice } = require("../currencies.cjs");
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
  // Те саме з даними запису, яких у цьому повідомленні немає («{послуга}» у привітанні): без речення, а не з дужками
  for (const k of ["послуга", "ціна", "дата", "час"]) {
    if (!s.includes(`{${k}}`) || (vars[k] != null && vars[k] !== "")) continue;
    const cut = s.replace(new RegExp(`[ \\t]*[^.!?\\n]*\\{${k}\\}[^.!?\\n]*[.!?]?`, "g"), "").replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
    s = cut || s.replaceAll(`{${k}}`, "").replace(/ {2,}/g, " ").trim();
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
const WELCOME_SALON_UK = "👋 Вітаємо, {ім'я}! Раді бачити Вас у {майстер}!\nОбирайте послугу й зручний час та записуйтесь онлайн — будемо раді Вас бачити! 🙂";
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
  // Салон: запис до конкретного майстра — його ім'я, а не назва салону
  const given = typeof vars === "function" ? vars(L) : vars;
  const own = given.masterId && given.masterId !== iid ? (await iRef(iid, `staff/${given.masterId}/name`).get().catch(() => null))?.val() : null;
  const fullVars = { ...given, "майстер": own || masterName, "інструктор": own || masterName };
  let delivered = false;
  // Салон: типове вітання («твій майстер», «перший запис») — нейтральний текст; змінений майстром шаблон лишається як є
  const salonWelcome = triggerId === "auto_welcome" && (await iRef(iid, "admin_settings/accountType").get().then((x) => x.val()).catch(() => null)) === "salon";
  for (const tpl of matches) {
    const body = salonWelcome && WELCOME_DEFAULTS_UK.includes(tpl.body) ? WELCOME_SALON_UK : tpl.body;
    const text = await tr(iid, renderTemplateBody(t(L, body), fullVars, curSym), L);
    const tplTitle = t(L, tpl.title || "Повідомлення");
    const time = new Date().toLocaleTimeString(LOCALE[L], { timeZone: await tzOf(iid), hour: "2-digit", minute: "2-digit" });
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
}       // повідомлень клієнта за 10 хв, понад це — без push майстру
// Push майстру про повідомлення клієнта: не частіше 1 на хвилину від одного клієнта і без push при флуді
// Повідомлення клієнта: "drop" — флуд (понад MSGS_PER_10MIN за 10 хв, повідомлення видаляється),
// "push" — сповістити (не частіше 1 push/хв), "quiet" — зберегти без push.
async function studentMsgVerdict(iid, uid) {
  if ((await hitRate(iid, uid, "msg", 10 * 60000)) > MSGS_PER_10MIN) return "drop";
  return (await hitRate(iid, uid, "msgPush", 60000)) === 1 ? "push" : "quiet";
}

// Для інших модулів functions/src
Object.assign(exports, { buildAdminLink, buildNewBookingBody, buildRescheduleBody, getActiveTemplateRaw, getInstructorName, hasTplTrigger, pushAdmin, pushBookingStaff, pushMaster, pushStudent, reminderHoursOf, renderTemplateBody, saveNotification, sendActiveTemplates, studentMsgVerdict });
