// Генератор ВИДУМАНИХ даних для демо-режиму (скріншоти, реклама). Усі імена, телефони й
// записи вигадані. Дати рахуються від "сьогодні", тож розклад завжди виглядає "живим".
// Структура повторює реальну базу instructors/{iid}/… (див. demoDb.js).
import { DEMO_UID, DEMO_AS, demoTheme, demoPreset, demoParam } from "./demoMode.js";

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const slotId = (m) => `slot${pad(Math.floor(m / 60))}${pad(m % 60)}`;
const addDays = (base, n) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };

// Детермінований генератор: кожне відкриття демо дає ту саму картинку
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// name, тип (school — стандарт, private — індивідуальний), vip, знижка ₴/год, своя ціна ₴/год,
// firstDay — день першого запису відносно сьогодні (null — навчається давно)
const STUDENTS = [
  { n: "Марія Шевчук",          t: "school"  },
  { n: "Олексій Коваленко",     t: "private" },
  { n: "Ірина Бондаренко",      t: "school", discount: 50 },
  { n: "Дмитро Мельник",        t: "private", vip: true },
  { n: "Софія Ткаченко",        t: "school"  },
  { n: "Андрій Кравченко",      t: "private" },
  { n: "Наталія Олійник",       t: "school"  },
  { n: "Максим Поліщук",        t: "private", discount: 100 },
  { n: "Катерина Лисенко",      t: "school", firstDay: 0 },
  { n: "Владислав Гриценко",    t: "private" },
  { n: "Анастасія Мороз",       t: "school"  },
  { n: "Богдан Савчук",         t: "private", vip: true },
  { n: "Юлія Руденко",          t: "school"  },
  { n: "Сергій Павленко",       t: "private", customPrice: 700 },
  { n: "Олена Кузьменко",       t: "school", firstDay: 1 },
  { n: "Тарас Іваненко",        t: "private" },
  { n: "Вікторія Семенко",      t: "school"  },
  { n: "Роман Гончаренко",      t: "private" },
  { n: "Дарина Остапенко",      t: "school", firstDay: 2 },
  { n: "Євген Марченко",        t: "private" },
  { n: "Оксана Бойко",          t: "school"  },
  { n: "Артем Нестеренко",      t: "private", firstDay: 3 },
  { n: "Людмила Пархоменко",    t: "private" },
  { n: "Ярослав Коваль",        t: "private", firstDay: 4 },
].concat(extraDemoClients()).map((s, i) => ({
  ...s, uid: `demo_u${pad(i + 1)}`, phone: `+38099${String(i + 10).padStart(7, "0")}`,
  firstDay: s.firstDay === undefined ? null : s.firstDay,
}));

// ?demo=1&clients=N — більше клієнтів у демо (24 базових + згенеровані, до 200)
function extraDemoClients() {
  const want = Math.min(200, Math.max(0, parseInt(demoParam("clients") || "0", 10) || 0));
  const extra = Math.max(0, want - 24);
  const FN = ["Аліна", "Віталій", "Галина", "Денис", "Єлизавета", "Захар", "Інна", "Кирило", "Лариса", "Микола", "Ніна", "Остап", "Поліна", "Ростислав", "Світлана", "Тимур", "Уляна", "Федір", "Христина", "Яна"];
  const LN = ["Ткачук", "Лисенко", "Гнатюк", "Петренко", "Савченко", "Кравець", "Мороз", "Зінченко", "Литвин", "Бондар", "Карпенко", "Шевченко"];
  return Array.from({ length: extra }, (_, i) => ({ n: `${FN[i % FN.length]} ${LN[(i * 7) % LN.length]}`, t: i % 2 ? "private" : "school", ...(i % 9 === 0 ? { vip: true } : {}) }));
}

const SERVICES = [
  { id: "sv1", name: "Стандарт 1 година", type: "school",  duration: 60,  price: 600,  colorId: "green",  active: true, description: "Стандартний запис",
    addons: [{ id: "ad1", name: "Додаткові матеріали", price: 150, minutes: 0 }, { id: "ad2", name: "Подовження +30 хвилин", price: 300, minutes: 30 }] },
  { id: "sv2", name: "Стандарт 2 години", type: "school",  duration: 120, price: 1100, colorId: "green",  active: true, description: "Подвійний запис" },
  { id: "sv3", name: "Індивідуальний 1 година", type: "private", duration: 60,  price: 800,  colorId: "yellow", active: true, description: "Індивідуальний запис",
    addons: [{ id: "ad3", name: "Подовження +15 хвилин", price: 150, minutes: 15 }], bufferMin: 15 },
  { id: "sv5", name: "Індивідуальний 1,5 години", type: "private", duration: 90, price: 1200, colorId: "purple", active: true, description: "Розширений запис" },
  { id: "sv4", name: "Індивідуальний 2 години", type: "private", duration: 120, price: 1500, colorId: "yellow", active: true, description: "Розширений запис із підготовкою" },
  { id: "sv6", name: "Груповий запис 1 година", type: "school", duration: 60, price: 300, colorId: "teal", active: true, description: "Група до 6 клієнтів", capacity: 6 },
];

// Пресети сфер: ті самі id послуг (sv1–sv6) і тривалості, щоб генератор записів працював без змін;
// міняються назви, ціни, профіль і напрям слів (direction).
const svc = (id, name, price, description) => ({ id, name, price, description });
const PRESETS = {
  barber: { profile: { name: "Максим Бондар", address: "Київ, Поділ", experience: 9 }, direction: "beauty", services: [
    svc("sv1", "Чоловіча стрижка", 450, "Стрижка машинкою й ножицями"), svc("sv2", "Стрижка + борода + камуфляж", 900, "Повний догляд"),
    svc("sv3", "Стрижка бороди", 300, "Контур і моделювання"), svc("sv5", "Стрижка + борода", 650, "Комплекс"),
    svc("sv4", "Королівське гоління + стрижка", 1100, "Гарячий рушник, догляд"), svc("sv6", "Дитяча стрижка", 300, "До 12 років") ] },
  nails: { profile: { name: "Олена Квітка", address: "Львів, центр", experience: 6 }, direction: "beauty", services: [
    svc("sv1", "Манікюр без покриття", 350, "Гігієнічний манікюр"), svc("sv2", "Нарощення нігтів", 1200, "Гель, будь-яка довжина"),
    svc("sv3", "Манікюр + гель-лак", 650, "Покриття однотон"), svc("sv5", "Манікюр + педикюр", 950, "Комплекс"),
    svc("sv4", "Педикюр з покриттям + дизайн", 1000, "Дизайн до 4 нігтів"), svc("sv6", "Зняття покриття", 150, "Без нового покриття") ] },
  cosmo: { profile: { name: "Ірина Соловей", address: "Одеса, Аркадія", experience: 11 }, direction: "beauty", services: [
    svc("sv1", "Консультація косметолога", 400, "Діагностика шкіри"), svc("sv2", "Комплексний догляд", 2200, "Чистка + пілінг + маска"),
    svc("sv3", "Чистка обличчя", 900, "Ультразвук + механічна"), svc("sv5", "Пілінг + маска", 1300, "Підбір під тип шкіри"),
    svc("sv4", "Біоревіталізація", 2800, "Препарат за погодженням"), svc("sv6", "Масаж обличчя", 600, "Класичний") ] },
  tutor: { profile: { name: "Андрій Ткачук", address: "Онлайн · Zoom", experience: 8 }, direction: "education", services: [
    svc("sv1", "Математика, 1 урок", 400, "5–9 клас"), svc("sv2", "Підготовка до НМТ, 2 уроки", 900, "Математика, НМТ"),
    svc("sv3", "Англійська, 1 урок", 500, "Розмовна практика"), svc("sv5", "Англійська інтенсив 1,5 години", 700, "Граматика + говоріння"),
    svc("sv4", "НМТ англійська, 2 уроки", 1000, "Тести й аудіювання"), svc("sv6", "Груповий урок", 200, "До 6 учнів") ] },
  psy: { profile: { name: "Марія Левченко", address: "Київ, Печерськ · онлайн", experience: 10 }, direction: "consult", services: [
    svc("sv1", "Консультація психолога", 900, "50 хвилин"), svc("sv2", "Подвійна сесія", 1700, "Для пар або глибокої роботи"),
    svc("sv3", "Онлайн-консультація", 800, "Zoom / Meet"), svc("sv5", "Сімейна консультація", 1400, "1,5 години"),
    svc("sv4", "Розширена сесія + план", 1900, "Діагностика й план терапії"), svc("sv6", "Група підтримки", 350, "До 6 учасників") ] },
};
const PRESET = PRESETS[demoPreset()] || null;
if (PRESET) for (const o of PRESET.services) Object.assign(SERVICES.find((s) => s.id === o.id), o, { addons: undefined });

const NOTES = ["Уточнити побажання", "Повторний візит", "Підготувати матеріали", "Додаткові деталі в чаті", "Другий етап роботи", "Коригування за результатом"];
const STUDENT_NOTES = ["Чи можна на 10 хвилин пізніше?", "Буду з другом", "Хочу обговорити деталі на місці"];

// Шаблон дня: Пн–Пт 9–19 з обідом 13–14, Сб 10–16 без обіду, Нд вихідний
function dayTemplate(date) {
  const dow = (date.getDay() + 6) % 7;
  if (dow === 6) return null;
  if (dow === 5) return { starts: [10, 11, 12, 13, 14, 15].map((h) => h * 60), end: 16 * 60, lunch: null };
  return { starts: [9, 10, 11, 14, 15, 16, 17, 18].map((h) => h * 60), end: 19 * 60, lunch: [13 * 60, 14 * 60] };
}

// Демо-«фото робіт»: SVG-плитки з градієнтом (справжніх фото в демо немає); так само в клієнтському демо
const DEMO_WORK_COLS = [["#f9a8d4", "#be185d"], ["#c4b5fd", "#6d28d9"], ["#fcd34d", "#b45309"], ["#99f6e4", "#0f766e"], ["#fca5a5", "#b91c1c"], ["#bae6fd", "#0369a1"], ["#d9f99d", "#4d7c0f"]];
function demoWorks(seed, count, nowTs) {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => {
    const [a, b] = DEMO_WORK_COLS[(seed + i * 3) % DEMO_WORK_COLS.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><defs><radialGradient id="g" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><rect width="600" height="600" fill="url(#g)"/><g fill="rgba(255,255,255,0.35)">${[0, 1, 2, 3, 4].map(k => `<ellipse cx="${120 + k * 90}" cy="${300 + ((k + i) % 3 - 1) * 40}" rx="34" ry="62"/>`).join("")}</g></svg>`;
    return [`w${i}`, { url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), ts: nowTs - i * 86400000 }];
  }));
}

export function buildDemoTree() {
  const rnd = rng(20260210);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const nowTs = Date.now();

  const bookings = {};       // bookings/{uid}/{id}
  const occ = {};            // зайнятість: date → [[from,to]]
  const list = [];           // усі записи для подальших кроків
  let seq = 0;

  const addBooking = (st, date, startMin, durMin, extra = {}) => {
    const id = `demo${String(++seq).padStart(4, "0")}`;
    const svc = st.t === "school"
      ? (durMin >= 120 ? "sv2" : "sv1")
      : (durMin >= 120 ? "sv4" : durMin === 90 ? "sv5" : "sv3");
    const b = {
      id, date, time: hhmm(startMin), startMin, durMin, durationHours: durMin / 60,
      studentName: st.n, name: st.n, phone: st.phone,
      serviceId: svc, serviceType: st.t, type: st.t,
      status: "confirmed", hours: 0,
      createdAt: Math.min(nowTs - seq * 60000, new Date(`${date}T00:00:00`).getTime() - 86400000 * (1 + (seq % 3)) + ((9 + (seq * 7) % 11) * 60 + (seq * 13) % 60) * 60000), createdBy: "admin",
      ...(st.vip ? { isVipOnly: true, categoryId: "cat-vip" } : {}),
      ...(PRESET ? { cardLabel: SERVICES.find((x) => x.id === svc)?.name } : {}),
      ...extra,
    };
    if (b.status === "pending") delete b.createdBy; // запис створив сам клієнт
    if (b.payStatus === "awaiting") { b.prepayAmount = Math.round((SERVICES.find((x) => x.id === svc)?.price || 600) * 0.5 / 10) * 10; b.payDueAt = nowTs + 2 * 3600000; }
    (bookings[st.uid] ||= {})[id] = b;
    (occ[date] ||= []).push([startMin, startMin + durMin]);
    list.push({ uid: st.uid, b });
    return b;
  };

  // ── записи: 60 днів історії + 21 день уперед ──────────────────
  const pickFrom = (eligible) => eligible[Math.floor(rnd() * eligible.length)];
  for (let d = -60; d <= 21; d++) {
    const date = addDays(today, d);
    const tpl = dayTemplate(date);
    if (!tpl) continue;
    const dateStr = ymd(date);
    const density = d < -14 ? 0.62 : d < 0 ? 0.82 : d <= 5 ? 0.9 : d <= 10 ? 0.72 : 0.5;
    const usedToday = new Set();
    let busyUntil = 0;
    const forced = STUDENTS.filter((s) => s.firstDay === d);
    for (const start of tpl.starts) {
      if (start < busyUntil) continue;
      let st;
      if (forced.length) st = forced.shift();
      else {
        if (rnd() > density) continue;
        const eligible = STUDENTS.filter((s) => !usedToday.has(s.uid) && (s.firstDay === null || d > s.firstDay));
        if (!eligible.length) continue;
        st = pickFrom(eligible);
      }
      const r = rnd();
      let dur = st.t === "school" ? (r < 0.8 ? 60 : 120) : (r < 0.62 ? 60 : r < 0.82 ? 90 : 120);
      const maxEnd = tpl.lunch && start < tpl.lunch[0] ? tpl.lunch[0] : tpl.end;
      if (start + dur > maxEnd) dur = 60;
      if (start + dur > maxEnd) continue;
      usedToday.add(st.uid);
      busyUntil = start + dur;

      const extra = {};
      if (d < 0) {
        if (rnd() < 0.04) extra.status = "noshow";
        else if (rnd() < 0.5) extra.rating = rnd() < 0.7 ? 5 : 4;
        if (d > -12 && rnd() < 0.035) extra.debtAmount = 300;
      } else if (d >= 2 && rnd() < 0.14) {
        // запис клієнта, що чекає підтвердження
        extra.status = "pending";
        extra.payStatus = "awaiting"; // передоплата (демо: увімкнено)
        extra.studentNote = STUDENT_NOTES[Math.floor(rnd() * STUDENT_NOTES.length)];
      }
      if (start >= 17 * 60 && rnd() < 0.3) extra.surcharge = 100;
      if (rnd() < 0.07) extra.note = NOTES[Math.floor(rnd() * NOTES.length)];
      else if (d >= 0 && rnd() < 0.05 && !extra.studentNote) extra.studentNote = STUDENT_NOTES[Math.floor(rnd() * STUDENT_NOTES.length)];
      addBooking(st, dateStr, start, dur, extra);
    }
  }

  // ручні мітки та борг для різноманіття у видимому вікні (мітка / перевірка / борг)
  const manualTag = (fromDay, tag, privateOnly) => {
    for (let d = fromDay; d < fromDay + 7; d++) {
      const ds = ymd(addDays(today, d));
      const hit = list.find((x) => x.b.date === ds && x.b.status === "confirmed" && !x.b.tag && !x.b.debtAmount
        && x.b.startMin < 17 * 60 && (!privateOnly || x.b.type === "private"));
      if (hit) { hit.b.tag = tag; hit.b.tagManual = true; return; }
    }
  };
  manualTag(1, "check", false);
  manualTag(2, "exam", true);
  {
    // борг (300 ₴) — на першому занятті сьогодні, а якщо його нема — вчорашньому
    const dbt = [0, -1, -2].map((d) => ymd(addDays(today, d))).map((ds) => list.find((x) => x.b.date === ds && x.uid !== "personal" && !x.b.tag && x.b.status === "confirmed")).find(Boolean);
    if (dbt) dbt.b.debtAmount = 300;
  }

  // особисті події адміна
  const personal = {};
  const addPersonal = (d, title, durMin, note, reminder) => {
    const date = addDays(today, d);
    const tpl = dayTemplate(date);
    if (!tpl) return;
    const dateStr = ymd(date);
    const taken = occ[dateStr] || [];
    const start = tpl.starts.find((s) => !taken.some(([a, b2]) => s < b2 && s + durMin > a));
    if (start == null) return;
    const id = `demo_pe${d + 100}`;
    personal[id] = { id, date: dateStr, time: hhmm(start), startMin: start, durMin, studentName: title, name: title, note, type: "personal", status: "personal", reminderHours: reminder, reminderSent: false, createdAt: nowTs, createdBy: "admin" };
    (occ[dateStr] ||= []).push([start, start + durMin]);
    list.push({ uid: "personal", b: personal[id] });
  };
  addPersonal(1, "Зустріч із постачальником", 60, "Офіс на Оболоні", 2);
  addPersonal(4, "Оплата рахунків", 60, "", null);
  bookings.personal = personal;

  // ── користувачі (клієнти) ───────────────────────────────────────
  const hoursByUid = {};
  list.forEach(({ uid, b }) => {
    if (uid === "personal") return;
    if (b.date < ymd(today) && b.status !== "noshow") hoursByUid[uid] = (hoursByUid[uid] || 0) + b.durMin / 60;
  });
  const users = {};
  STUDENTS.forEach((s, i) => {
    users[s.uid] = {
      profile: {
        name: s.n, phone: s.phone, type: s.t,
        createdAt: nowTs - 86400000 * (s.firstDay === null ? 70 : 2),
      },
      hours: Math.round(hoursByUid[s.uid] || 0),
      discount: s.discount || 0, customPrice: s.customPrice ?? null,
      notes: i === 3 ? "Постійний клієнт, віддає перевагу ранковим годинам" : "", blocked: false, isVip: !!s.vip, noIntervalLimit: false,
      ...(i === 2 ? { packages: { demo1: { id: "demo1", name: "5 записів", total: 5, createdAt: nowTs - 86400000 * 10, expiresAt: nowTs + 86400000 * 80, uses: { u1: 1, u2: 1 } } } } : {}),
    };
  });

  // ── слоти календаря (timeslots) ──────────────────────────────
  const timeslots = {};
  const flagRnd = rng(777);
  for (let d = -2; d <= 30; d++) {
    const date = addDays(today, d);
    const tpl = dayTemplate(date);
    if (!tpl) continue;
    const dateStr = ymd(date);
    const day = {};
    tpl.starts.forEach((s) => { day[slotId(s)] = { time: hhmm(s), available: true }; });
    // блокування під записи: наявні слоти стають зайнятими, проміжні позиції — phantom
    list.filter((x) => x.b.date === dateStr).forEach(({ b }) => {
      for (let m = b.startMin; m < b.startMin + b.durMin; m += 30) {
        const id = slotId(m);
        if (day[id]) { day[id].available = false; day[id].time = hhmm(m); }
        else day[id] = { time: hhmm(m), available: false, phantom: true };
        if (m === b.startMin) day[id].bookingStart = true;
        if (b.type === "personal") day[id].personal = true;
      }
    });
    // «фішки» вільних слотів — лише майбутні
    if (d >= 0) {
      Object.keys(day).forEach((id) => {
        const sl = day[id];
        if (sl.available !== true) return;
        const mins = Number(sl.time.slice(0, 2)) * 60 + Number(sl.time.slice(3));
        const r = flagRnd();
        if (r < 0.07) sl.vipOnly = true;
        else if (r < 0.14) sl.privateOnly = true;
        else if (r < 0.2 && mins >= 17 * 60) sl.surcharge = flagRnd() < 0.5 ? 100 : 200;
        else if (r < 0.25) sl.fixedPrice = 900;
        else if (r < 0.3) { sl.available = false; sl.adminBlocked = true; }
      });
    }
    timeslots[dateStr] = day;
  }
  // один слот, який зараз «дивиться» клієнт (👁)
  const viewDate = ymd(addDays(today, 2));
  const vd = timeslots[viewDate];
  const vId = vd && Object.keys(vd).find((id) => vd[id].available === true && !vd[id].vipOnly && !vd[id].privateOnly && !vd[id].surcharge && !vd[id].fixedPrice);
  if (vId) vd[vId].viewing = { [STUDENTS[4].uid]: nowTs };

  // ── черга: охочі на вже зайняті майбутні слоти ───────────────
  const queue = {};
  const future = list.filter((x) => x.uid !== "personal" && x.b.status === "confirmed" && x.b.durMin === 60 && x.b.date >= ymd(addDays(today, 1)) && x.b.date <= ymd(addDays(today, 4)));
  const qStatuses = [["waiting", "waiting"], ["waiting"], ["waiting", "waiting"], ["offered"], ["waiting"], ["booked"]];
  future.filter((_, i) => i % 3 === 1).slice(0, 6).forEach(({ b }, qi) => {
    const key = `${b.date}_${b.time}`;
    const cands = STUDENTS.filter((s) => s.firstDay === null && s.uid !== list.find((x) => x.b === b)?.uid);
    (qStatuses[qi] || ["waiting"]).forEach((status, k) => {
      const st = cands[(qi * 3 + k * 5) % cands.length];
      (queue[key] ||= { entries: {} }).entries[st.uid] = {
        uid: st.uid, studentType: st.t, durationHours: 1, name: st.n, phone: st.phone,
        addedAt: nowTs - 3600000 * (qi + k + 1), status, order: qi * 2 + k,
      };
    });
  });

  // клієнтка, очима якої показано клієнтський застосунок, теж стоїть у черзі на один зайнятий слот
  {
    const me = STUDENTS[2];
    const qk = Object.keys(queue).find((k) => !queue[k].entries[me.uid] && !list.some((x) => x.uid === me.uid && `${x.b.date}_${x.b.time}` === k));
    if (qk) queue[qk].entries[me.uid] = { uid: me.uid, studentType: me.t, durationHours: 1, name: me.n, phone: me.phone, addedAt: nowTs - 7200000, status: "waiting", order: 9 };
  }

  // ── нотатки днів ─────────────────────────────────────────────
  const dayNotes = {
    [ymd(addDays(today, 2))]: { notes: { 9: { startMin: 9 * 60, text: "Підготувати матеріали на завтра", notify: true } }, updatedAt: nowTs },
    [ymd(addDays(today, 4))]: { notes: { 15: { startMin: 15 * 60 + 30, text: "Нагадати про оплату за місяць", notify: false } }, updatedAt: nowTs },
  };

  // ── чати: кілька живих діалогів ──────────────────────────────
  const chats = { __broadcast__: {} };
  const chatMeta = {};
  const mkMsg = (from, text, minsAgo) => {
    const ts = nowTs - minsAgo * 60000;
    const t = new Date(ts);
    return { from, text, time: `${pad(t.getHours())}:${pad(t.getMinutes())}`, ts };
  };
  const dialogs = [
    [STUDENTS[0], [["student", "Доброго дня! Підкажіть, чи можна перенести завтрашній запис на годину пізніше?", 190], ["admin", "Добрий день, Маріє! Так, ставлю на 11:00 ✅", 170], ["student", "Дякую велике!", 160]], 0],
    [STUDENTS[7], [["student", "Андрію, я трохи запізнюсь, буду за 10 хвилин", 35]], 1],
    [STUDENTS[3], [["admin", "Нагадую: завтра запис о 10:00", 600], ["student", "Прийняв, буду вчасно 👍", 540], ["student", "А щось брати з собою?", 30]], 1],
    [STUDENTS[10], [["student", "Чи є вільні години на суботу?", 300], ["admin", "Так, на 11:00 та 12:00 вільно — записуйтесь у застосунку", 280]], 0],
    [STUDENTS[2], [["admin", "Ірино, на п'ятницю з'явилось вікно о 16:00 — якщо хочете, запишіться в застосунку", 420], ["student", "Дякую! Вже записалась 😊", 380], ["admin", "Чудово, чекаю на вас!", 370]], 0],
    [STUDENTS[15], [["student", "Дякую за запис! Результат дуже сподобався", 1400]], 0],
  ];
  dialogs.forEach(([st, msgs, unread]) => {
    msgs.forEach(([from, text, ago], i) => { (chats[st.uid] ||= {})[`m${String(i).padStart(2, "0")}`] = mkMsg(from, text, ago); });
    chatMeta[st.uid] = { unreadForAdmin: unread };
  });

  // ── сповіщення клієнта (кабінет клієнта в демо — це Ірина Бондаренко) ──
  const notifications = {};
  {
    const me = STUDENTS[2];
    const next = list.filter((x) => x.uid === me.uid && x.b.date >= ymd(today)).sort((a, c) => (a.b.date + a.b.time).localeCompare(c.b.date + c.b.time));
    const dl = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
    const mk = (type, title, body, minsAgo) => {
      const ts = nowTs - minsAgo * 60000, t = new Date(ts);
      return { type, title, body, date: `${pad(t.getDate())}.${pad(t.getMonth() + 1)}`, time: `${pad(t.getHours())}:${pad(t.getMinutes())}`, ts };
    };
    const n = (notifications[me.uid] = {});
    n.n1 = mk("admin_message", "Повідомлення від майстра", "Ірино, на п'ятницю з'явилось вікно о 16:00 — якщо хочете, запишіться в застосунку", 420);
    if (next[0]) n.n2 = mk("booking_confirmed", "Запис підтверджено ✅", `Запис ${dl(next[0].b.date)} о ${next[0].b.time} підтверджено майстром.`, 600);
    if (next[1]) n.n3 = mk("lesson_reminder_day", "Завтра запис 📅", `Нагадуємо: ${dl(next[1].b.date)} о ${next[1].b.time} у вас запис. До зустрічі!`, 1500);
    n.n4 = mk("queue_offer", "Звільнилось місце 🎉", "У черзі на 16:00 з'явилось вільне місце — встигніть забронювати.", 2900);
    n.n5 = mk("system", "Вітаємо! 🎉", "Ваш профіль підключено. Забронюйте запис у вкладці «Запис».", 60 * 24 * 40);
  }

  // ── відгуки ──────────────────────────────────────────────────
  const reviews = {};
  [[0, "Уважний майстер, пояснює кожен крок. Після трьох записів дуже задоволена. Рекомендую!", 5], [3, "Чітка робота й зрозумілі пояснення, результат з першого разу.", 5], [9, "Зручна система запису — все в телефоні.", 5]].forEach(([si, text, rating], i) => {
    const st = STUDENTS[si];
    (reviews[st.uid] ||= {})[`r${i}`] = { text, rating, name: st.n, createdAt: nowTs - 86400000 * (i + 2), status: "approved" };
  });

  // ── налаштування майстра ─────────────────────────────────
  const weekday = { enabled: true, start: 9, end: 19, lunchEnabled: true, lunchStart: 13, lunchEnd: 14 };
  const admin_settings = {
    profile: { name: "Андрій Мельник", phone: "+380990000000", address: "Київ, Оболонь", experience: 12, photo: null, slug: "demo", city: "Київ", ...(PRESET?.profile || {}) },
    workStart: 8, workEnd: 20, weekends: [6], daysShown: (typeof window !== "undefined" && window.innerWidth < 480 ? 3 : 5), // телефон — 3 дні (як за замовчуванням), інакше текст 6–8px
    snapMin: 30, interval: 30, slotCreateStep: 30,
    hourHeightPx: 60, autoHourHeight: true,
    lunchEnabled: true, lunchStart: 13, lunchEnd: 14,
    weekSchedule: [weekday, weekday, weekday, weekday, weekday, { enabled: true, start: 10, end: 16, lunchEnabled: false, lunchStart: 13, lunchEnd: 14 }, { enabled: false, start: 9, end: 18, lunchEnabled: false, lunchStart: 13, lunchEnd: 14 }],
    dateOverrides: [], pendingEnabled: true, lockPastBookings: false, prepayEnabled: true, prepayLink: "https://send.monobank.ua/",
    packages: [{ id: "pk1", name: "5 записів", count: 5, days: 90, price: 2500, serviceIds: [] }],
    intake: { enabled: true, fields: [
      { id: "f1", label: "Що хочете отримати від запису?", type: "text", required: false },
      { id: "f2", label: "Як зручніше спілкуватись", type: "select", options: ["Телефон", "Месенджер", "Не телефонуйте"], required: false },
      { id: "f3", label: "Є особливі побажання чи обмеження", type: "yesno", required: false },
    ] },
    theme: demoTheme(), language: "uk",
    direction: (() => { try { return new URLSearchParams(window.location.search).get("dir") || PRESET?.direction || "universal"; } catch { return "universal"; } })(), // ?demo=1&dir=education|consult|beauty
    queueAutoFifo: true, queueBroadcast: false, queueManual: false,
    studentCanReschedule: true, studentCanCancel: true, bookCutoffHours: 2, calendarOpenDays: 30, schoolCalendarOpenDays: 14, slotGenDays: 30,
    stickyTime: "both", showCompleteBtn: true, showSlotTimes: true, autoStudentColors: true,
    surcharges: [100, 200, 300],
    categories: [{ id: "cat-vip", name: "VIP", colorId: "purple" }, { id: "cat-std", name: "Стандарт", colorId: "blue" }],
    services: SERVICES,
  };

  // ?demo=1&salon=1 — демо салону: власник + двоє майстрів, частина записів розкидана між ними.
  // ?demo=1&salon=N (N ≥ 2) — власник + N майстрів, у кожного свій календар (timeslots_m) і свої записи.
  let salonExtra = {};
  let timeslotsM = null;
  try {
    const sv = demoParam("salon");
    const many = sv && sv !== "1" ? Math.min(30, Math.max(2, parseInt(sv, 10) || 0)) : 0;
    if (sv === "1" || many) {
      const NAMES = ["Олена", "Ігор", "Марія", "Дмитро", "Софія", "Максим", "Анна", "Тарас", "Юлія", "Богдан", "Наталя", "Олег", "Вікторія", "Роман", "Ірина", "Павло", "Катерина", "Сергій", "Оксана", "Назар"];
      const COLS = ["#f472b6", "#34d399", "#fbbf24", "#f87171", "#a78bfa", "#2dd4bf", "#fb923c", "#38bdf8", "#a3e635", "#e879f9", "#facc15", "#4ade80", "#fb7185", "#818cf8", "#22d3ee", "#f59e0b", "#c084fc", "#84cc16", "#f43f5e", "#14b8a6"];
      const staff = { [DEMO_UID]: { role: "owner", name: "Андрій", color: "#60a5fa", joinedAt: nowTs } };
      const ids = [DEMO_UID];
      if (many) {
        for (let i = 0; i < many; i++) { const id = `demo-master-${i + 1}`; ids.push(id); staff[id] = { role: "master", name: i < NAMES.length ? NAMES[i] : `Майстер ${i + 1}`, color: COLS[i % COLS.length], joinedAt: nowTs + i }; }
      } else {
        staff["demo-master-1"] = { role: "master", name: "Олена", color: "#f472b6", joinedAt: nowTs };
        staff["demo-master-2"] = { role: "master", name: "Ігор", color: "#34d399", joinedAt: nowTs };
      }
      admin_settings.accountType = "salon";
      let n = 0;
      if (many) {
        // записи по колу між власником і майстрами (власник — без masterId)
        Object.values(bookings).forEach(l => Object.values(l || {}).forEach(b => { if (b && b.status !== "cancelled") { const id = ids[n++ % ids.length]; if (id !== DEMO_UID) b.masterId = id; } }));
        // щільне заповнення: у кожного майстра (і власника) свої записи на -7…+14 днів, щоб календарі не були порожні
        {
          const r2 = rng(4242);
          for (const mid of ids) {
            const own = (b) => (b.masterId || DEMO_UID) === mid;
            for (let d = -7; d <= 14; d++) {
              const date = addDays(today, d); const tpl = dayTemplate(date); if (!tpl) continue;
              const dateStr = ymd(date);
              const taken = list.filter(x => x.b.status !== "cancelled" && own(x.b) && x.b.date === dateStr).map(x => [x.b.startMin, x.b.startMin + x.b.durMin]);
              const density = d < 0 ? 0.8 : d <= 5 ? 0.85 : 0.7;
              let busyUntil = 0;
              for (const start of tpl.starts) {
                if (start < busyUntil || r2() > density) continue;
                const rr = r2();
                const maxEnd = tpl.lunch && start < tpl.lunch[0] ? tpl.lunch[0] : tpl.end;
                let dur = rr < 0.7 ? 60 : rr < 0.88 ? 90 : 120;
                if (start + dur > maxEnd) dur = 60;
                if (start + dur > maxEnd) continue;
                if (taken.some(([x, y]) => start < y && start + dur > x)) continue;
                const st = STUDENTS[Math.floor(r2() * STUDENTS.length)];
                addBooking(st, dateStr, start, dur, mid === DEMO_UID ? {} : { masterId: mid });
                busyUntil = start + dur;
              }
            }
          }
        }
        // власні календарі: слоти з шаблону власника, блокування лише під записи цього майстра
        const bookedBy = (mid) => list.filter(({ b }) => b.status !== "cancelled" && (b.masterId || DEMO_UID) === mid);
        const build = (mid, keepFlags) => {
          const out = {};
          const mine = bookedBy(mid);
          Object.entries(timeslots).forEach(([dateStr, day]) => {
            const d = {};
            Object.entries(day).forEach(([id, v]) => { if (!v.phantom) { d[id] = { time: v.time, available: true }; if (keepFlags) ["vipOnly", "privateOnly", "surcharge", "fixedPrice"].forEach(k => { if (v[k] != null) d[id][k] = v[k]; }); } });
            mine.filter(x => x.b.date === dateStr).forEach(({ b }) => {
              for (let m = b.startMin; m < b.startMin + b.durMin; m += 30) {
                const id = slotId(m);
                if (d[id]) { d[id].available = false; d[id].time = hhmm(m); } else d[id] = { time: hhmm(m), available: false, phantom: true };
                if (m === b.startMin) d[id].bookingStart = true;
                if (b.type === "personal") d[id].personal = true;
              }
            });
            out[dateStr] = d;
          });
          return out;
        };
        timeslotsM = {};
        ids.forEach((mid) => { if (mid === DEMO_UID) return; timeslotsM[mid] = build(mid, false); });
        const ownDays = build(DEMO_UID, true);
        Object.keys(ownDays).forEach((k) => { timeslots[k] = ownDays[k]; });
      } else {
        Object.values(bookings).forEach(list2 => Object.values(list2 || {}).forEach(b => { if (b && b.status !== "cancelled" && n++ % 3) b.masterId = n % 2 ? "demo-master-1" : "demo-master-2"; }));
      }
      const master_settings = {};
      ids.forEach((mid, i) => { if (i % 2 === 0) master_settings[mid] = { ...(salonExtra.master_settings?.[mid] || {}), works: demoWorks(i, 3 + (i % 5) * 2, nowTs) }; });
      salonExtra = { master_settings, staff, masters: Object.fromEntries(Object.entries(staff).map(([id, m]) => [id, { name: m.name, color: m.color, owner: m.role === "owner" }])), ...(timeslotsM ? { timeslots_m: timeslotsM } : {}) };
      // Клієнти кожного майстра (на живих даних індекс веде сервер): без нього «Чати» майстра порожні
      const masterClients = {};
      Object.entries(bookings).forEach(([u, l]) => Object.values(l || {}).forEach(b => { if (b?.masterId && users[u]) (masterClients[b.masterId] ||= {})[u] = true; }));
      salonExtra.masterClients = masterClients;
    }
  } catch { /* лише демо */ }

  // ?as=K: індекс майстра → власник, щоб App.jsx пустив у ws-режим
  const staffIndex = DEMO_AS && salonExtra.staff?.[`demo-master-${DEMO_AS}`] ? { [`demo-master-${DEMO_AS}`]: { iid: DEMO_UID } } : null;
  return {
    ...(staffIndex ? { staff_index: staffIndex } : {}),
    instructors: {
      [DEMO_UID]: {
        ...salonExtra,
        admin_settings,
        admin_data: { services: SERVICES },
        users, bookings, timeslots, queue, dayNotes, chats, chatMeta, reviews, notifications,
        license: { status: "active", plan: "yearly", expiresAt: nowTs + 86400000 * 240 },
      },
    },
  };
}
