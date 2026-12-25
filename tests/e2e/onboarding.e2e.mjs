// Наскрізний тест шляху нового майстра на емуляторах Auth + Database (реальні правила бази, реальний UI адмінки):
// реєстрація → «Налаштування профілю» → пробний період, адреса (slug) і запис у списку майстрів → розклад відкрився;
// клієнт без входу бачить адресу й профіль; зайняту й зарезервовану адресу взяти не можна.
// Запуск: bash tests/e2e/run.sh  (збирає адмінку з VITE_EMULATOR=1 і піднімає емулятори)
import { chromium } from "playwright";
import fs from "fs";
import assert from "node:assert/strict";

const APP = process.env.E2E_URL || "http://localhost:4180";
const DB = "http://127.0.0.1:9000";
const NS = "juno-booking-default-rtdb"; // простір імен бази з firebaseConfig застосунку
const owner = { Authorization: "Bearer owner" };
const dbGet = async (path, auth = true) => { const r = await fetch(`${DB}/${path}.json?ns=${NS}`, { headers: auth ? owner : {} }); return { status: r.status, val: await r.json() }; };

// Правила бази — ті самі, що в проді (емулятор застосовує їх до нашого простору імен)
const rules = fs.readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8");
const pr = await fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: owner, body: rules });
assert.equal(pr.status, 200, "правила бази не завантажились в емулятор");

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const errors = [];
const newPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "uk-UA", serviceWorkers: "block" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  // Сторож і мертві кліки (src/watchdog.js) на 127.0.0.1 пишуть у console.warn — у реєстрації їх бути не має
  p.on("console", (m) => { if (m.type() === "warning" && m.text().startsWith("[watchdog]")) errors.push(m.text()); });
  return p;
};
const step = (s) => console.log("· " + s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Реєстрація з екрана входу і заповнення профілю
async function register(p, email, { name, phone, slug }) {
  await p.goto(APP + "/");
  await p.getByRole("button", { name: "Зареєструватись" }).first().click();
  await p.fill("#lg-email", email);
  await p.fill("#lg-pass", "secret123");
  await p.fill("#lg-pass2", "secret123");
  await p.locator(".lg-btn").click();
  await p.getByText("Налаштування профілю").waitFor({ timeout: 15000 });
  await p.getByPlaceholder("Олександр Коваленко").fill(name);
  await p.locator("input[type=tel], input[inputmode=tel]").first().fill(phone).catch(async () => {
    // PhoneField без type=tel — беремо поле одразу під підписом «Телефон»
    await p.locator("div:has-text('Телефон *') + div input").first().fill(phone);
  });
  await p.getByPlaceholder("ivan-marchenko").fill(slug);
  await p.getByRole("button", { name: /Розпочати роботу/ }).click();
}

try {
  // 1) Новий майстер: реєстрація → профіль → розклад
  const p1 = await newPage();
  const t0 = Date.now();
  await register(p1, "master1@e2e.test", { name: "Тест Майстер", phone: "671234567", slug: "test-master" });
  await p1.getByText("Налаштування профілю").waitFor({ state: "detached", timeout: 15000 });
  await p1.locator("#app-bottomnav").waitFor({ timeout: 15000 });
  step("реєстрація і профіль → застосунок відкрився");

  // 2) Дані в базі: адреса, профіль, пробний період, список майстрів
  const slug = await dbGet("slugs/test-master");
  const iid = slug.val?.iid;
  assert.ok(iid, "адреса test-master не заброньована");
  const inst = (await dbGet(`instructors/${iid}`)).val;
  assert.equal(inst.admin_settings.profile.name, "Тест Майстер");
  assert.equal(inst.admin_settings.profile.slug, "test-master");
  assert.ok(/\d{9}/.test(String(inst.admin_settings.profile.phone).replace(/\D/g, "")), "телефон не збережено");
  assert.equal(inst.license.status, "trial");
  assert.equal(inst.admin_settings.lunchEnabled, false, "у нового майстра увімкнено обід");
  const days = (inst.license.trialEndsAt - t0) / 86400000;
  assert.ok(days > 13.9 && days < 14.1, `пробний період ${days.toFixed(2)} дн. замість 14`);
  const idx = (await dbGet(`instructor_index/${iid}`)).val;
  assert.equal(idx.slug, "test-master");
  step("у базі: адреса, профіль, пробні 14 днів, обід вимкнено, запис у списку майстрів");

  // 3) Клієнт без входу бачить адресу й профіль (сторінка запису /book/test-master)
  const pubSlug = await dbGet("slugs/test-master", false);
  assert.equal(pubSlug.status, 200); assert.equal(pubSlug.val.iid, iid);
  const pubProfile = await dbGet(`instructors/${iid}/admin_settings/profile`, false);
  assert.equal(pubProfile.status, 200); assert.equal(pubProfile.val.name, "Тест Майстер");
  // …а чужі дані майстра — ні
  const pubLic = await dbGet(`instructors/${iid}/license`, false);
  assert.notEqual(pubLic.status, 200, "ліцензія майстра доступна без входу");
  step("без входу: адреса й профіль видно, ліцензію — ні");

  // 4) Другий майстер не може взяти зайняту адресу, а зарезервовану — тим більше
  const p2 = await newPage();
  await register(p2, "master2@e2e.test", { name: "Другий Майстер", phone: "671234568", slug: "test-master" });
  await p2.getByText("Цей slug вже зайнятий").waitFor({ timeout: 10000 });
  await p2.getByPlaceholder("ivan-marchenko").fill("admin");
  await p2.getByRole("button", { name: /Розпочати роботу/ }).click();
  await p2.getByText("Ця адреса зарезервована").waitFor({ timeout: 10000 });
  assert.equal((await dbGet("slugs/test-master")).val.iid, iid, "зайняту адресу перезаписано");
  await p2.getByPlaceholder("ivan-marchenko").fill("second-master");
  await p2.getByRole("button", { name: /Розпочати роботу/ }).click();
  await p2.locator("#app-bottomnav").waitFor({ timeout: 15000 });
  const iid2 = (await dbGet("slugs/second-master")).val?.iid;
  assert.ok(iid2 && iid2 !== iid, "друга адреса не заброньована");
  step("зайняту й зарезервовану адресу взяти не можна, вільну — можна");

  // 5) Повторний вхід: профіль уже є — одразу застосунок, без екрана налаштування
  const p3 = await newPage();
  await p3.goto(APP + "/");
  await p3.getByRole("button", { name: /Я майстер/ }).click();
  await p3.fill("#lg-email", "master1@e2e.test");
  await p3.fill("#lg-pass", "secret123");
  await p3.locator(".lg-btn").click();
  await p3.locator("#app-bottomnav").waitFor({ timeout: 15000 });
  assert.equal(await p3.getByText("Налаштування профілю").count(), 0);
  // Адмінка після відкриття синхронізує налаштування — обід має лишитися вимкненим
  await sleep(2500);
  assert.equal((await dbGet(`instructors/${iid}/admin_settings/lunchEnabled`)).val, false, "адмінка ввімкнула обід новому майстру");
  step("повторний вхід → одразу розклад, обід і далі вимкнено");

  // 6) База не відповідає при вході: ні «Налаштування профілю», ні типових значень поверх справжніх
  const put = (path, v) => fetch(`${DB}/${path}.json?ns=${NS}`, { method: "PUT", headers: owner, body: JSON.stringify(v) });
  const svc = [{ id: "s1", name: "Манікюр", price: 500, duration: 60, active: true, type: "private" }];
  await put(`instructors/${iid}/admin_settings/workStart`, 7);
  await put(`instructors/${iid}/admin_data/services`, svc);
  let down = true;
  await p3.routeWebSocket(/127\.0\.0\.1:9000/, (ws) => { if (down) ws.close(); else ws.connectToServer(); });
  await p3.route(/127\.0\.0\.1:9000/, (r) => (down ? r.abort() : r.continue()));
  await p3.evaluate(() => localStorage.setItem("admin_tab", "services"));
  await p3.reload();
  await sleep(14000);
  assert.equal(await p3.getByText("Налаштування профілю").count(), 0, "без бази майстер бачить реєстрацію");
  assert.ok(await p3.locator("#app-bottomnav").count(), "без бази застосунок не відкрився на знайомому пристрої");
  down = false;
  await p3.getByText("Манікюр").first().waitFor({ timeout: 40000 });
  await sleep(2500);
  assert.equal((await dbGet(`instructors/${iid}/admin_settings/workStart`)).val, 7, "типові налаштування перезаписали справжні");
  assert.equal((await dbGet(`instructors/${iid}/admin_data/services`)).val?.[0]?.name, "Манікюр", "послуги затерто");
  step("збій бази при вході → налаштування й послуги цілі, після відновлення все завантажилось");

  // 7) База відмовляє в читанні (збій токена чи App Check), а запис проходить: типові значення не мають лягти поверх справжніх
  const setRules = (body) => fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: owner, body });
  await setRules(JSON.stringify({ rules: { ".read": false, ".write": true } }));
  await p3.reload();
  await sleep(9000);
  const kept = [(await dbGet(`instructors/${iid}/admin_settings/workStart`)).val, (await dbGet(`instructors/${iid}/admin_data/services`)).val?.[0]?.name];
  const setup = await p3.getByText("Налаштування профілю").count();
  await setRules(rules);
  assert.equal(setup, 0, "відмова читання показує реєстрацію нового майстра");
  assert.deepEqual(kept, [7, "Манікюр"], "відмова читання затерла налаштування або послуги");
  await p3.getByText("Манікюр").first().waitFor({ timeout: 20000 });
  step("база відмовляє в читанні → нічого не затерто, послуги підтягнулись самі");

  assert.deepEqual(errors, [], "помилки JS у застосунку");
  console.log("ONBOARDING E2E OK");
} catch (e) {
  console.error("FAIL:", e.message);
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: `${process.env.E2E_SHOTS || "."}/e2e-fail-${i}.png` }).catch(() => {});
  if (errors.length) console.error("JS errors:", errors);
  process.exitCode = 1;
} finally {
  await browser.close();
}
