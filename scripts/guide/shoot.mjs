// Знімки для інструкції: проходить справжній шлях у демо, зберігає екрани й місця натискань.
// Запуск: node scripts/guide/shoot.mjs [адреса адмінки] [uk|en|pl] [картка …] — без карток знімає всі; потім node scripts/guide/build.mjs
// Результат: landing/img/guide/[en/|pl/]<картка>-N.webp, <картка>-t.webp (для змісту) і scripts/guide/targets[.en|.pl].json
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, cards, tr, ui } from "./lang.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const args = process.argv.slice(2), BASE = args[0]?.startsWith("http") ? args.shift() : "http://localhost:4173/";
const LANG = LANGS.includes(args[0]) ? args.shift() : "uk", CARDS = cards(LANG), SUB = LANG === "uk" ? "" : LANG;
const HERE = dirname(fileURLToPath(import.meta.url)), IMG = resolve(HERE, "../../landing/img/guide", SUB), OUT = resolve(HERE, `targets${SUB && `.${SUB}`}.json`);
mkdirSync(IMG, { recursive: true });
const W = 390, H = 844;

// Де на екрані потрібне місце. Працює в сторінці
function locate({ cell, css, text, up, nth, fn, view, skip }) {
  if (cell) {
    const leaf = (re) => [...document.querySelectorAll("body *")].filter((e) => !e.children.length && re.test(e.textContent.trim()));
    const at = (t) => { const r = leaf(new RegExp(`^${t}$`)).map((e) => e.getBoundingClientRect()).filter((r) => r.left < 50 && r.width)[0]; return r.top + r.height / 2; };
    const heads = [...document.querySelectorAll("[data-help~=daycolor]")].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left > 40 && r.right < innerWidth).sort((a, b) => a.left - b.left); // лише видимі дні
    const [h, m] = cell.time.split(":").map(Number), next = `${m ? h + 1 : h}:${m ? "00" : "30"}`;
    const y = at(cell.time), row = at(next) - y, r = heads[cell.col];
    return { x: r.left, y: y + 9, width: r.width, height: row * cell.rows - 2 };
  }
  let e;
  if (fn) e = new Function(`return (${fn})()`)();
  else {
    const all = [...document.querySelectorAll(css || up)].filter((b) => (!text || (b.textContent.includes(text) && !b.textContent.includes(skip))) && b.getBoundingClientRect().width);
    e = nth != null ? all[nth] : all.pop();
  }
  if (!e) return null;
  if (view) e.scrollIntoView({ block: "center" });
  const r = e.getBoundingClientRect(), dx = r.height < 36 ? 6 : 0, dy = r.height < 36 ? (40 - r.height) / 2 : 0; // низьке поле — рамка з запасом
  return { x: Math.max(0, r.x - dx), y: r.y - dy, width: r.width + dx * 2, height: r.height + dy * 2 };
}

const saved = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const browser = await chromium.launch();
async function shoot(task) {
  const { tab, pre = [], steps, thumb } = CARDS[task];
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, serviceWorkers: "block", hasTouch: true, isMobile: true, timezoneId: "Europe/Kyiv", locale: ui(LANG)?.locale || "uk-UA", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  await page.addInitScript((t) => localStorage.setItem("admin_tab", t), tab);
  await page.clock.install({ time: new Date("2026-12-29T16:45:00+02:00") }); // шлях карток підібрано під розклад демо на цей вівторок
  await page.goto(`${BASE}?demo=1&lang=${LANG}`);
  await page.waitForTimeout(6000);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] });
  const webp = async (name, crop, q) => {
    const png = (await page.screenshot()).toString("base64");
    const out = await page.evaluate(async ([b64, crop, q]) => {
      const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
      const c = document.createElement("canvas"), g = c.getContext("2d"), k = 2;
      if (!crop) { c.width = img.width; c.height = img.height; g.drawImage(img, 0, 0); }
      else { // шматок екрана з обведеним місцем — картинка в змісті
        const { y, h, box: b } = crop; c.width = img.width; c.height = h * k; g.drawImage(img, 0, -y * k);
        g.fillStyle = "rgba(5,8,15,.42)"; g.beginPath(); g.rect(0, 0, c.width, c.height); g.roundRect(b.x * k, (b.y - y) * k, b.width * k, b.height * k, 24); g.fill("evenodd");
        g.strokeStyle = "#fff"; g.lineWidth = 5; g.beginPath(); g.roundRect(b.x * k, (b.y - y) * k, b.width * k, b.height * k, 24); g.stroke();
      }
      return c.toDataURL("image/webp", q).split(",")[1];
    }, [png, crop, q]);
    writeFileSync(resolve(IMG, `${name}.webp`), Buffer.from(out, "base64"));
  };
  const targets = []; let last = null;
  for (const [i, s] of [...pre, ...steps].entries()) {
    const n = i - pre.length;
    await page.waitForTimeout(s.wait ?? 1200);
    const q = { cell: s.cell, css: s.css, text: s.text, up: s.up, nth: s.nth, view: s.view, fn: s.fn || s.el?.toString(), skip: tr(LANG, "Повторити") };
    let box = await page.evaluate(locate, q);
    if (s.view) { await page.waitForTimeout(400); box = await page.evaluate(locate, q); }
    if (!box) { await page.screenshot({ path: `/tmp/guide-${LANG}-${task}-fail.png` }).catch(() => {}); throw new Error(`${task}: крок ${n + 1} «${s.h || "pre"}» — місце не знайдено`); }
    if (n >= 0) {
      targets.push([box.x / W, box.y / H, box.width / W, box.height / H].map((v) => +(v * 100).toFixed(2)));
      await webp(`${task}-${n + 1}`, null, 0.82);
      if (n + 1 === thumb) { const h = 200, y = Math.max(0, Math.min(H - h, box.y + box.height / 2 - h / 2)); await webp(`${task}-t`, { y, h, box }, 0.8); }
    }
    const act = s.done ? "none" : s.act || "tap";
    if (act === "none") continue;
    const p = { x: box.x + box.width * (s.at?.[0] ?? 0.5), y: box.y + box.height * (s.at?.[1] ?? 0.5) };
    if (act === "hold" || act === "press") { await touch("touchStart", p); await page.waitForTimeout(950); if (act === "hold") await touch("touchEnd"); }
    else if (act === "drag") { for (let k = 1; k <= 14; k++) { await touch("touchMove", { x: last.x + (p.x - last.x) * k / 14, y: last.y + (p.y - last.y) * k / 14 }); await page.waitForTimeout(45); } await page.waitForTimeout(400); await touch("touchEnd"); }
    else await page.touchscreen.tap(p.x, p.y);
    if (s.type != null) {
      await page.waitForTimeout(300);
      await page.evaluate(() => document.activeElement?.select?.());
      if (s.type) await page.keyboard.insertText(s.type); else await page.keyboard.press("Delete");
      await page.evaluate(() => document.activeElement?.blur?.());
    }
    last = p;
  }
  await ctx.close();
  saved[task] = targets;
  console.log(LANG, task, "екранів:", targets.length);
}
const list = args.length ? args : Object.keys(CARDS);
let bad = 0;
for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map((t) => shoot(t).catch((e) => { bad++; console.error("ПОМИЛКА", e.message.split("\n")[0]); })));
await browser.close();
writeFileSync(OUT, JSON.stringify(saved).replace(/\]\],/g, "]],\n") + "\n");
process.exit(bad ? 1 : 0);
