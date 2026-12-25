// Часовий пояс салону: салон у Варшаві, телефон клієнта в Києві (і навпаки). «Вже минуло» рахується за годинником салону.
// Запуск: bash tests/e2e/run.sh
import { chromium } from "playwright";
import assert from "node:assert/strict";
const CLIENT = process.env.CLIENT_URL || "http://localhost:4181", NS = "juno-booking-default-rtdb";
const patch = async (v) => assert.equal((await fetch(`http://127.0.0.1:9000/.json?ns=${NS}`, { method: "PATCH", headers: { Authorization: "Bearer owner" }, body: JSON.stringify(v) })).status, 200);
// Зараз 10:30 UTC завтрашнього дня: у Варшаві 11:30/12:30, у Києві 12:30/13:30 — година взимку й улітку різна, тож рахуємо
const now = new Date(Math.floor(Date.now() / 86400000) * 86400000 + 86400000 + 10.5 * 3600000);
const hourIn = (tz) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit" }).format(now));
const DATE = now.toISOString().slice(0, 10), hh = (h) => `${String(h).padStart(2, "0")}:00`;
const salon = (slug, timeZone) => {
  const h = hourIn(timeZone), slots = {};
  for (let i = h - 1; i <= h + 3; i++) for (const m of ["00", "30"]) { const t = `${String(i).padStart(2, "0")}:${m}`; slots["slot" + t.replace(":", "")] = { time: t, available: true }; }
  return {
    [`slugs/${slug}`]: { iid: slug },
    [`instructors/${slug}`]: {
      admin_settings: { profile: { name: "Майстер " + slug, slug }, interval: 30, workStart: 6, workEnd: 22, bookCutoffHours: 0, ...(timeZone === "Europe/Kyiv" ? {} : { timeZone }) },
      admin_data: { services: [{ id: "sv1", name: "Стрижка", type: "school", duration: 60, price: 500, colorId: "green", active: true }] },
      license: { status: "trial", trialEndsAt: Date.now() + 14 * 86400000 },
      timeslots: { [DATE]: slots },
    },
  };
};
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
try {
  for (const [slug, tz, device] of [["tz-warsaw", "Europe/Warsaw", "Europe/Kyiv"], ["tz-kyiv", "Europe/Kyiv", "Europe/Warsaw"]]) {
    await patch(salon(slug, tz));
    const ctx = await browser.newContext({ timezoneId: device, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const p = await ctx.newPage(), errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.clock.setFixedTime(now);
    const h = hourIn(tz), past = hh(h), next = hh(h + 1); // зараз h:30 у салоні
    await p.goto(`${CLIENT}/i/${slug}`);
    await p.getByText(next, { exact: true }).first().waitFor({ timeout: 15000 });
    assert.equal(await p.getByText(past, { exact: true }).count(), 0, `${slug}: на сторінці майстра видно час ${past}, що вже минув`);
    // Календар запису (гостем, без входу): сьогоднішній день салону
    await p.goto(`${CLIENT}/book`);
    await p.locator(".cal-day.today").first().click({ timeout: 15000 });
    await p.getByText(next, { exact: true }).first().waitFor({ timeout: 15000 }).catch(async (e) => { console.log((await p.evaluate(() => document.body.innerText)).slice(0, 900)); throw e; });
    if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/${slug}.png`, fullPage: true });
    assert.equal(await p.getByText(past, { exact: true }).count(), 0, `${slug}: у календарі запису видно час ${past}, що вже минув`);
    assert.deepEqual(errors, []);
    console.log(`· салон ${tz}, телефон ${device}: з ${next}, а ${past} сховано`);
    await ctx.close();
  }
  console.log("Часовий пояс: OK");
} catch (e) { console.error("FAIL", e.message); process.exitCode = 1; } finally { await browser.close(); }
