// Знімки для інструкції: проходить справжній шлях у демо й зберігає екрани та місця натискань.
// Запуск: node scripts/guide/shoot.mjs [адреса адмінки, типово http://localhost:4173/]
// Результат: landing/img/guide/<задача>-N.webp і координати в <li data-t="x y w h"> сторінки landing/guide/<задача>.html
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../landing");
const BASE = process.argv[2] || "http://localhost:4173/";
const W = 390, H = 844;

// Кроки: find — що підсвітити (текст кнопки або точка), act — що зробити далі
const TASKS = {
  "add-booking": { tab: "schedule", steps: [
    { cell: { col: 2, time: "12:00", rows: 2 }, act: "hold" },
    { text: "Додати запис", up: "button" },
    { text: "Софія Ткаченко", up: "button" },
    { text: "Стандарт 1 година", up: "button" },
    { text: "Створити", up: "button" },
    { cell: { col: 2, time: "12:00", rows: 2 }, act: "none", wait: 2600 },
  ] },
};

const browser = await chromium.launch();
for (const [task, { tab, steps }] of Object.entries(TASKS)) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, serviceWorkers: "block", hasTouch: true, isMobile: true, timezoneId: "Europe/Kyiv", locale: "uk-UA" });
  const page = await ctx.newPage();
  await page.addInitScript((t) => localStorage.setItem("admin_tab", t), tab);
  await page.goto(`${BASE}?demo=1&lang=uk`);
  await page.waitForTimeout(5000);
  const cdp = await ctx.newCDPSession(page);
  const targets = [];
  for (const [i, s] of steps.entries()) {
    await page.waitForTimeout(s.wait || 1200);
    const box = s.cell
      ? await page.evaluate(({ col, time, rows }) => {
          const leaf = (re) => [...document.querySelectorAll("body *")].filter((e) => !e.children.length && re.test(e.textContent.trim()));
          const at = (t) => { const r = leaf(new RegExp(`^${t}$`)).map((e) => e.getBoundingClientRect()).filter((r) => r.left < 50 && r.width)[0]; return r.top + r.height / 2; };
          const heads = leaf(/^(Понеділок|Вівторок|Середа|Четвер|П'ятниця|Субота|Неділя)$/).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left > 40 && r.right < innerWidth).sort((a, b) => a.left - b.left); // лише видимі дні
          const [h, m] = time.split(":").map(Number); const next = `${m ? h + 1 : h}:${m ? "00" : "30"}`;
          const y = at(time), row = at(next) - y, step = heads[1].left + heads[1].width / 2 - (heads[0].left + heads[0].width / 2);
          const cx = heads[col].left + heads[col].width / 2;
          return { x: cx - step / 2 + 2, y: y + 8, width: step - 5, height: row * rows };
        }, s.cell)
      : await page.evaluate(({ text, up }) => {
          const e = [...document.querySelectorAll(up)].filter((b) => b.textContent.includes(text) && !b.textContent.includes("Повторити") && b.getBoundingClientRect().width).pop();
          const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };
        }, s);
    targets.push([box.x / W, box.y / H, box.width / W, box.height / H].map((v) => +(v * 100).toFixed(2)));
    const png = (await page.screenshot()).toString("base64");
    const webp = await page.evaluate(async (b64) => {
      const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").drawImage(img, 0, 0);
      return c.toDataURL("image/webp", 0.82).split(",")[1];
    }, png);
    writeFileSync(resolve(ROOT, `img/guide/${task}-${i + 1}.webp`), Buffer.from(webp, "base64"));
    if (s.act === "none") continue;
    const p = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (s.act === "hold") {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      await page.waitForTimeout(900);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else await page.touchscreen.tap(p.x, p.y);
  }
  const f = resolve(ROOT, `guide/${task}.html`);
  let n = 0;
  try { writeFileSync(f, readFileSync(f, "utf8").replace(/data-t="[^"]*"/g, () => `data-t="${targets[n++].join(" ")}"`)); } catch { /* сторінки ще немає */ }
  console.log(task, "екранів:", targets.length, "на сторінці:", n, JSON.stringify(targets));
  await ctx.close();
}
await browser.close();
