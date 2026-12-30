// Наскрізний тест запису клієнта на емуляторах Auth + Database (реальні правила бази, реальний UI клієнтського застосунку):
// вхід за SMS → профіль → запис на слот (ціна, слоти зайняті) → двоє клієнтів одночасно на один час — запис лише в одного
// → правила: чужі записи не читаються, чужий слот не звільнити → скасування звільняє слоти.
// Майстер увесь час відкритий в адмінці: нові записи з'являються в його розкладі наживо, скасований — зникає.
// Наприкінці клієнт вмикає підписку на календар і відкликає її.
// Запуск: bash tests/e2e/run.sh  (потрібен клієнт поруч: CLIENT_DIR, за замовчуванням ../Juno-client)
import { chromium } from "playwright";
import fs from "fs";
import assert from "node:assert/strict";

const CLIENT = process.env.CLIENT_URL || "http://localhost:4181";
const ADMIN = process.env.E2E_URL || "http://localhost:4180";
const DB = "http://127.0.0.1:9000";
const AUTH = "http://127.0.0.1:9099";
const NS = "juno-booking-default-rtdb";
const PROJECT = process.env.GCLOUD_PROJECT || "demo-e2e";
const MID = "e2eMaster", SLUG = "e2e-master";
const owner = { Authorization: "Bearer owner" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dbGet = async (path, token) => {
  const r = await fetch(`${DB}/${path}.json?ns=${NS}${token ? "&auth=" + token : ""}`, { headers: token === undefined ? owner : {} });
  return { status: r.status, val: await r.json() };
};
const step = (s) => console.log("· " + s);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// Чекає, поки умова на даних з бази стане істинною (запис/звільнення слотів асинхронні)
async function until(fn, what, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(300)) { const v = await fn(); if (v) return v; }
  throw new Error("не дочекались: " + what);
}

// Майстер із послугою і розкладом на післязавтра
const day = new Date(Date.now() + 2 * 86400000);
const DATE = ymd(day);
const DDMM = `${String(day.getDate()).padStart(2, "0")}.${String(day.getMonth() + 1).padStart(2, "0")}`;
const slots = {};
for (const t of ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30"]) slots["slot" + t.replace(":", "")] = { time: t, available: true };
const rules = fs.readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8");
assert.equal((await fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: owner, body: rules })).status, 200, "правила не завантажились");
const seed = {
  [`slugs/${SLUG}`]: { iid: MID },
  [`instructors/${MID}`]: {
    admin_settings: { profile: { name: "Тест Майстер", slug: SLUG }, interval: 30, workStart: 9, workEnd: 18 },
    admin_data: { services: [{ id: "sv1", name: "Стрижка", type: "school", duration: 60, price: 500, colorId: "green", active: true }] },
    license: { status: "trial", trialEndsAt: Date.now() + 14 * 86400000 },
    timeslots: { [DATE]: slots },
  },
};
assert.equal((await fetch(`${DB}/.json?ns=${NS}`, { method: "PATCH", headers: owner, body: JSON.stringify(seed) })).status, 200, "майстра не створено");
// Обліковий запис майстра з тим самим uid — для входу в адмінку
const mu = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: "POST", headers: { ...owner, "Content-Type": "application/json" }, body: JSON.stringify({ localId: MID, email: "e2e-master@e2e.test", password: "secret123" }) });
assert.ok(mu.status === 200 || /DUPLICATE_LOCAL_ID|EMAIL_EXISTS/.test(await mu.text()), "обліковий запис майстра не створено"); // повторний локальний запуск

// SMS-коди емулятор Auth віддає через свій API (справжні SMS не надсилаються)
async function smsCode(phone) {
  return until(async () => {
    const r = await (await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/verificationCodes`)).json();
    return (r.verificationCodes || []).filter((c) => c.phoneNumber === phone).pop()?.code;
  }, "SMS-код для " + phone);
}
// Токен клієнта для прямих запитів до бази (перевірка правил) — вхід за тим самим номером через REST емулятора
async function idToken(phone) {
  const api = (m, body) => fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:${m}?key=e2e`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const { sessionInfo } = await api("sendVerificationCode", { phoneNumber: phone, recaptchaToken: "e2e" });
  const res = await api("signInWithPhoneNumber", { sessionInfo, code: await smsCode(phone) });
  assert.ok(res.idToken, "немає токена для " + phone);
  return res.idToken;
}

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const errors = [];
// Сторож і мертві кліки (src/watchdog.js) на 127.0.0.1 пишуть у console.warn("[watchdog] …") — збираємо:
// у звичайному сценарії їх бути не має (інакше — хибне спрацювання або справжня поломка)
const watchdog = [];
// tapWs: з'єднання з базою йде через Playwright — так можна «загубити» запис (dropWs), ніби сервер не відповідає
let dropWs = null;
const newPage = async (tapWs = false) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "uk-UA", serviceWorkers: "block" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "warning" && m.text().startsWith("[watchdog]")) watchdog.push(m.text()); });
  if (tapWs) await p.routeWebSocket(/\/\.ws\?/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => { if (!(dropWs && dropWs(String(m)))) server.send(m); });
  });
  return p;
};

// Посилання майстра → «Увійти» (або «Забронювати» найближчий слот) → SMS → ім'я/прізвище + умови → кабінет. Повертає uid клієнта.
async function register(p, local, first, last, viaSlot = false) {
  const phone = "+380" + local;
  await p.goto(`${CLIENT}/i/${SLUG}`);
  await p.getByRole("button", { name: viaSlot ? "Забронювати" : "Увійти", exact: true }).click();
  // «Забронювати» відкриває гостьовий запис (/book) — звідти «Увійти» (обраний час зберігається)
  if (viaSlot) await p.getByRole("button", { name: "Увійти", exact: true }).click();
  await p.getByRole("button", { name: "Увійти через SMS", exact: true }).click(); // SMS — запасний спосіб, за посиланням під Email
  await p.locator("input[type=tel]").fill(local);
  await p.getByRole("button", { name: /Надіслати код/ }).click();
  await p.getByRole("button", { name: /Підтвердити/ }).waitFor({ timeout: 15000 });
  await p.locator("input[type=tel]").fill(await smsCode(phone));
  await p.getByRole("button", { name: /Підтвердити/ }).click();
  await p.getByPlaceholder("Олександр").fill(first, { timeout: 15000 });
  await p.getByPlaceholder("Петренко").fill(last);
  await p.getByText("Переглянути умови").click();
  await p.getByRole("button", { name: /Погоджуюсь/ }).click();
  await p.getByRole("button", { name: /Завершити реєстрацію/ }).click();
  await p.waitForURL(/\/cabinet/, { timeout: 15000 });
  const users = (await dbGet(`instructors/${MID}/users`)).val || {};
  const uid = Object.keys(users).find((k) => users[k]?.profile?.phone === phone);
  assert.ok(uid, "профіль клієнта не збережено: " + phone);
  assert.equal(users[uid].profile.name, `${first} ${last}`);
  return { uid, phone };
}
// Календар → день → час → кнопка підтвердження
async function openSlot(p, time) {
  if (day.getMonth() !== new Date().getMonth()) await p.getByRole("button", { name: /^(›|Наступний місяць)$/ }).first().click();
  // день календаря має aria-label «11 грудня: вільно» (доступність: стан дня не лише кольором)
  await p.getByRole("button", { name: new RegExp(`^${day.getDate()} \\S+: (вільно|мало вільних)$`) }).click();
  await p.getByRole("button", { name: new RegExp("^" + time) }).click();
  const confirm = p.getByRole("button", { name: new RegExp(`Записатись ${DDMM.replace(".", "\\.")} о ${time}`) });
  await confirm.waitFor({ timeout: 10000 });
  return confirm;
}
// Картка запису в розкладі адмінки: «Ім'я Прізвище / Послуга / Ціна» (режим «3 дні» показує сьогодні…післязавтра)
const card = (who) => `${who.replace(" ", "\\s*")}\\s*Стрижка\\s*500₴`;
const masterSees = (p, who, visible = true) => p.waitForFunction(([src, v]) =>
  [...document.querySelectorAll("div")].some((d) => new RegExp(src).test(d.innerText)) === v, [card(who), visible], { timeout: 10000 });
const activeAt = async (time) => {
  const all = (await dbGet(`instructors/${MID}/bookings`)).val || {};
  return Object.entries(all).flatMap(([uid, bs]) => Object.values(bs || {}).map((b) => ({ uid, ...b })))
    .filter((b) => b.date === DATE && b.time === time && b.status !== "cancelled");
};
const slotAt = async (id) => (await dbGet(`instructors/${MID}/timeslots/${DATE}/${id}`)).val;

try {
  // 0) Майстер входить в адмінку і лишається в розкладі
  const pM = await newPage();
  await pM.goto(ADMIN + "/");
  await pM.getByRole("button", { name: /Я майстер/ }).click();
  await pM.fill("#lg-email", "e2e-master@e2e.test");
  await pM.fill("#lg-pass", "secret123");
  await pM.locator(".lg-btn").click();
  await pM.locator("#app-bottomnav").waitFor({ timeout: 15000 });
  await masterSees(pM, "Ірина Клієнтка", false);
  step("майстер в адмінці, розклад порожній");

  // 1) Клієнт на сторінці майстра тисне «Забронювати» найближчий слот (10:00) → реєструється за SMS →
  //    після входу одразу вкладка «Запис» з цим днем і часом (без повторного вибору в календарі)
  const pA = await newPage(true);
  const A = await register(pA, "671000001", "Ірина", "Клієнтка", true);
  step("слот з лендингу → вхід за SMS і профіль → кабінет");
  const confirmA = pA.getByRole("button", { name: new RegExp(`Записатись ${DDMM.replace(".", "\\.")} о 10:00`) });
  await confirmA.waitFor({ timeout: 15000 });
  step("після входу обраний на лендингу слот уже вибраний");
  await pA.getByPlaceholder(/Коментар для майстра/).fill("E2E коментар");
  await confirmA.click();
  await pA.getByText("Запис заброньовано!").waitFor({ timeout: 15000 });
  const [bA] = await until(async () => { const r = await activeAt("10:00"); return r.length ? r : null; }, "запис 10:00 у базі");
  assert.equal(bA.uid, A.uid);
  assert.equal(bA.status, "pending");
  assert.equal(bA.serviceId, "sv1");
  assert.equal(bA.price, 500);
  assert.equal(bA.durationHours, 1);
  assert.equal(bA.studentName, "Ірина Клієнтка");
  assert.equal(bA.phone, A.phone);
  assert.ok(Object.values(bA).includes("E2E коментар"), "коментар не потрапив у запис");
  for (const id of ["slot1000", "slot1030"]) {
    const s = await slotAt(id);
    assert.equal(s.available, false, id + " не зайнятий"); assert.equal(s.bookedBy, A.uid);
  }
  assert.equal((await slotAt("slot1100")).available, true, "зайнято зайвий слот");
  step("запис 10:00: послуга, ціна 500, коментар; слоти 10:00–11:00 зайняті");
  await masterSees(pM, "Ірина Клієнтка");
  step("майстер бачить новий запис у розкладі без перезавантаження");

  // 2) Двоє клієнтів одночасно на 11:00 — запис отримує лише один (11:30 не підходить: майстер у тесті — як старий акаунт без поля lunchEnabled, тож адмінка вмикає обід 12–13)
  const pB = await newPage(), pC = await newPage();
  const B = await register(pB, "671000002", "Богдан", "Перший");
  const C = await register(pC, "671000003", "Василь", "Другий");
  const [cB, cC] = [await openSlot(pB, "11:00"), await openSlot(pC, "11:00")];
  await Promise.all([cB.click(), cC.click()]);
  await sleep(4000);
  const at1100 = await activeAt("11:00");
  assert.equal(at1100.length, 1, `на 11:00 записів: ${at1100.length} (має бути 1)`);
  const win = at1100[0].uid === B.uid ? B : C, lose = win === B ? C : B;
  for (const id of ["slot1100", "slot1130"]) assert.equal((await slotAt(id)).bookedBy, win.uid, id + " не за переможцем");
  assert.equal((await dbGet(`instructors/${MID}/bookings/${lose.uid}`)).val, null, "у другого клієнта з'явився запис");
  assert.equal(await (lose === B ? pB : pC).getByText("Запис заброньовано!").count(), 0, "другому клієнту показано успішний запис");
  step("одночасний запис на 11:00 → лише один запис, слоти за ним");
  await masterSees(pM, win === B ? "Богдан Перший" : "Василь Другий");
  await masterSees(pM, win === B ? "Василь Другий" : "Богдан Перший", false);
  step("у майстра в розкладі — лише запис переможця");

  // 3) Правила бази: чужі записи не читаються, чужий слот не звільнити, без входу записів не видно
  const tLose = await idToken(lose.phone);
  assert.notEqual((await dbGet(`instructors/${MID}/bookings/${win.uid}`, tLose)).status, 200, "клієнт читає чужі записи");
  assert.equal((await dbGet(`instructors/${MID}/bookings/${lose.uid}`, tLose)).status, 200, "клієнт не читає свої записи");
  assert.notEqual((await dbGet(`instructors/${MID}/bookings`, "")).status, 200, "записи видно без входу");
  const steal = await fetch(`${DB}/instructors/${MID}/timeslots/${DATE}/slot1100.json?ns=${NS}&auth=${tLose}`, { method: "PATCH", body: JSON.stringify({ available: true, bookedBy: null }) });
  assert.notEqual(steal.status, 200, "клієнт звільнив чужий слот");
  assert.equal((await slotAt("slot1100")).bookedBy, win.uid);
  step("правила: чужі записи й слоти недоступні, без входу записів не видно");

  // 4) Обмеження майстра: пауза між записами, дозвіл на перенесення; саме перенесення 10:00 → 12:00
  const setSt = async (v) => assert.equal((await fetch(`${DB}/instructors/${MID}/admin_settings.json?ns=${NS}`, { method: "PATCH", headers: owner, body: JSON.stringify(v) })).status, 200);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
  await setSt({ minBookingIntervalDays: 1, studentCanReschedule: false, lunchEnabled: false });
  await fetch(`${DB}/instructors/${MID}/timeslots/${today}.json?ns=${NS}`, { method: "PUT", headers: owner, body: JSON.stringify({ slot0000: { time: "00:00", available: true } }) });
  await pA.reload();
  await pA.goto(`${CLIENT}/cabinet/`);
  if (day.getMonth() !== new Date().getMonth()) await pA.getByRole("button", { name: /^(›|Наступний місяць)$/ }).first().click();
  await pA.getByRole("button", { name: new RegExp(`^${day.getDate()} \\S+: (вільно|мало вільних)$`) }).click();
  await pA.getByRole("button", { name: /^12:00/ }).click();
  await pA.getByText(/Між записами має бути щонайменше 1 день/).waitFor({ timeout: 5000 });
  assert.equal(await pA.getByRole("button", { name: /Записатись .* о 12:00/ }).count(), 0, "пауза між записами не діє");
  step("пауза між записами: другий запис того ж дня не пропонується");
  await pA.getByRole("button", { name: /Мої записи/ }).click();
  await pA.getByRole("button", { name: "Скасувати", exact: true }).waitFor();
  await until(async () => (await pA.getByRole("button", { name: "Перенести", exact: true }).count()) === 0, "перенесення вимкнено — кнопки немає"); // налаштування дочитуються після відкриття
  await setSt({ studentCanReschedule: true, studentCanCancel: false });
  await pA.reload();
  await pA.getByRole("button", { name: /Мої записи/ }).click();
  await pA.getByRole("button", { name: "Перенести", exact: true }).click();
  const dlg = pA.locator(".dialog");
  await dlg.locator(".cal-day.today").click();
  await dlg.getByText("На цю дату немає слотів").waitFor({ timeout: 8000 }); // 00:00 сьогодні вже минуло
  if (day.getMonth() !== new Date().getMonth()) await dlg.getByRole("button", { name: "Наступний місяць" }).click();
  await dlg.locator(".cal-day:not(.empty)").nth(day.getDate() - 1).click();
  await dlg.getByRole("button", { name: "12:00", exact: true }).click();
  await dlg.getByRole("button", { name: /Перенести/ }).click();
  await pA.getByText("Запис перенесено").waitFor({ timeout: 10000 });
  const [bA2] = await activeAt("12:00");
  assert.equal(bA2?.uid, A.uid); assert.equal(bA2.rescheduledFrom, `${DATE} 10:00`); assert.equal(bA2.price, 500);
  assert.equal((await dbGet(`instructors/${MID}/bookings/${A.uid}/${bA.id}/cancelledBy`)).val, "reschedule");
  await until(async () => (await slotAt("slot1000")).available && (await slotAt("slot1200")).bookedBy === A.uid, "старі слоти вільні, нові зайняті");
  await setSt({ studentCanCancel: true, minBookingIntervalDays: 0 });
  await pA.reload();
  step("перенесення: власний дозвіл, минулий час сховано, 10:00 → 12:00 зі збереженням ціни");

  // 5) Клієнт скасовує запис → статус «скасовано», слоти знову вільні
  await pA.getByRole("button", { name: /Мої записи/ }).click();
  await pA.getByRole("button", { name: "Скасувати", exact: true }).click();
  await pA.getByRole("button", { name: "Так", exact: true }).click();
  await until(async () => (await dbGet(`instructors/${MID}/bookings/${A.uid}/${bA2.id}/status`)).val === "cancelled", "скасування запису");
  await until(async () => { const [s1, s2] = [await slotAt("slot1200"), await slotAt("slot1230")]; return s1.available && s2.available && !s1.bookedBy && !s2.bookedBy; }, "звільнення слотів 12:00–13:00");
  step("скасування → статус cancelled, слоти 12:00–13:00 вільні");
  await masterSees(pM, "Ірина Клієнтка", false);
  step("скасований запис зник з розкладу майстра");

  // 5б) Межа «не пізніше ніж за N годин» (тут 100 год, а візит за два дні): час сховано від усіх, крім запрошеного з черги
  const pL = lose === B ? pB : pC;
  const openDay = async () => {
    await pL.goto(`${CLIENT}/cabinet/`);
    if (day.getMonth() !== new Date().getMonth()) await pL.getByRole("button", { name: /^(›|Наступний місяць)$/ }).first().click();
    await pL.getByRole("button", { name: new RegExp(`^${day.getDate()} \\S+: `) }).click();
  };
  await setSt({ bookCutoffHours: 100 });
  await openDay();
  await sleep(1500);
  assert.equal(await pL.getByRole("button", { name: /^12:00/ }).count(), 0, "час у межах bookCutoffHours показано без запрошення");
  const put = (path, v) => fetch(`${DB}/instructors/${MID}/${path}.json?ns=${NS}`, { method: "PUT", headers: owner, body: JSON.stringify(v) });
  await put(`queue/${DATE}_12:00/entries/${lose.uid}`, { uid: lose.uid, status: "offered", addedAt: Date.now(), offeredAt: Date.now() });
  await put(`timeslots/${DATE}/slot1200/offeredTo/${lose.uid}`, { until: Date.now() + 30 * 60000 });
  await openDay();
  await pL.getByRole("button", { name: /^12:00/ }).click({ timeout: 8000 });
  await pL.getByRole("button", { name: new RegExp(`Записатись ${DDMM.replace(".", "\\.")} о 12:00`) }).click();
  await until(async () => (await activeAt("12:00"))[0]?.uid === lose.uid, "запис за запрошенням із черги");
  await setSt({ bookCutoffHours: null });
  step("межа «за N годин» ховає час, а запрошений із черги його бачить і записується");

  // 6) Підписка на календар: секрет посилання зберігається в базі, кнопки підписки з'являються; відкликання його видаляє
  await pA.getByRole("button", { name: "Профіль", exact: true }).click();
  const calSec = pA.locator(".profile-section", { hasText: "Календар" });
  await calSec.getByRole("button", { name: /Синхронізувати з календарем/ }).click();
  await calSec.getByRole("button", { name: /Google Календар/ }).waitFor({ timeout: 10000 });
  const tok = (await dbGet(`instructors/${MID}/users/${A.uid}/calToken`)).val;
  assert.match(String(tok), /^[A-Za-z0-9_-]{43}$/, "секрет календаря не збережено");
  for (const n of [/iPhone/, /Копіювати/, /Відкликати/]) assert.equal(await calSec.getByRole("button", { name: n }).count(), 1);
  if (process.env.E2E_SHOTS) await calSec.screenshot({ path: `${process.env.E2E_SHOTS}/e2e-calendar.png` });
  await calSec.getByRole("button", { name: /Відкликати/ }).click();
  await pA.getByRole("button", { name: "Відкликати", exact: true }).last().click();
  await until(async () => (await dbGet(`instructors/${MID}/users/${A.uid}/calToken`)).val === null, "відкликання посилання календаря");
  await calSec.getByRole("button", { name: /Синхронізувати з календарем/ }).waitFor({ timeout: 10000 });
  step("календар: посилання створюється і відкликається");

  // 7) Нагляд: мертва кнопка → звіт; «загублений» запис (сервер не відповів) → повідомлення клієнту і звіт
  assert.deepEqual(watchdog, [], "сторож/мертві кліки спрацювали у звичайному сценарії");
  await pA.evaluate(() => {
    const b = document.createElement("button");
    b.id = "e2e-dead"; b.textContent = "E2E мертва кнопка";
    b.style.cssText = "position:fixed;top:60px;left:10px;z-index:99999";
    document.body.appendChild(b);
  });
  await pA.click("#e2e-dead");
  await until(async () => watchdog.find((w) => w.includes("Мертвий клік: «E2E мертва кнопка»")), "звіт про мертвий клік", 5000);
  assert.match(watchdog[0], /екран: Профіль \(\/cabinet\/profile\)/);
  watchdog.length = 0;
  await pA.evaluate(() => document.getElementById("e2e-dead").remove());
  step("мертвий клік → звіт з назвою кнопки й екраном");
  dropWs = (m) => m.includes('"a":"p"') && m.includes("calToken");
  await calSec.getByRole("button", { name: /Синхронізувати з календарем/ }).click();
  await pA.getByText("Не вийшло, спробуйте ще раз").waitFor({ timeout: 15000 });
  await until(async () => watchdog.find((w) => w.includes("Дія не підтвердилась: Календар: увімкнути")), "звіт сторожа", 5000);
  assert.match(watchdog[0], /причина: сервер не відповів за 10 с/);
  watchdog.length = 0;
  dropWs = null;
  step("сторож: запис без відповіді сервера → «Не вийшло, спробуйте ще раз» і звіт");

  assert.deepEqual(watchdog, [], "зайві спрацювання сторожа");
  assert.deepEqual(errors, [], "помилки JS у застосунку");
  console.log("BOOKING E2E OK");
} catch (e) {
  console.error("FAIL:", e.message);
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: `${process.env.E2E_SHOTS || "."}/e2e-booking-fail-${i}.png` }).catch(() => {});
  if (errors.length) console.error("JS errors:", errors);
  if (watchdog.length) console.error("watchdog:", watchdog);
  process.exitCode = 1;
} finally {
  await browser.close();
}
