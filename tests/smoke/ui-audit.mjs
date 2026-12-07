// Аудит інтерфейсу в демо-режимі: проходить вкладки на кількох ширинах, робить скриншоти й шукає
// обрізаний текст, вихід за край екрана, елементи під шторками/навбаром, накладання кнопок,
// низький контраст і надто дрібний шрифт. Не входить у CI (є суб'єктивні знахідки) — запускати вручну.
// Запуск: node tests/smoke/ui-audit.mjs <admin|salon|client> <BASE_URL> <OUT_DIR> [ширини через кому]
import { chromium } from "playwright";
import fs from "fs";

const [kind, baseArg, out, widthsArg] = process.argv.slice(2);
const base = (baseArg || "http://localhost:4173").replace(/\/$/, "");
const QS = { admin: "?demo=1&lang=uk", salon: "?demo=1&salon=20&clients=50&lang=uk", client: "?demo=1&lang=uk" };
const TABS = {
  admin: ["Записи", "Журнал", "Клієнти", "Черга", "Послуги", "Чати", "Шаблони", "Статист", "Налашт"],
  client: ["Записи", "Черга", "Чат", "Події"],
};
TABS.salon = TABS.admin;
if (!QS[kind] || !out) { console.error("usage: ui-audit.mjs <admin|salon|client> <BASE_URL> <OUT_DIR> [320,390,1280]"); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const widths = (widthsArg || "320,390,1280").split(",").map(Number);

// Виконується в сторінці: повертає список знахідок для поточного екрана
function auditPage() {
  const W = innerWidth, H = innerHeight, res = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05; };
  const txt = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
  const where = (el) => { const p = []; for (let e = el; e && e !== document.body && p.length < 3; e = e.parentElement) p.unshift(e.tagName.toLowerCase() + (e.id ? "#" + e.id : "")); return p.join(">"); };
  const inScroller = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") return true; } return false; };
  const rgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (top, bot) => { const a = top[3]; return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1]; };
  // Фон під елементом: шари backgroundColor від елемента вгору; градієнт/картинка — невідомо (null)
  const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage !== "none") return null; const c = rgba(cs.backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } let acc = [255, 255, 255, 1]; for (let i = layers.length - 1; i >= 0; i--) acc = blend(layers[i], acc); return acc; };
  const seen = new Set();
  const add = (type, el, extra = {}) => { const k = type + "|" + txt(el); if (seen.has(k)) return; seen.add(k); const r = el.getBoundingClientRect(); res.push({ type, text: txt(el), at: where(el), box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], ...extra }); };

  for (const el of document.querySelectorAll("body *")) {
    if (!vis(el) || el.closest("svg")) continue;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (ownText) {
      const clipsX = cs.overflowX === "hidden" || cs.overflowX === "clip";
      if (clipsX && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== "ellipsis") add("обрізано по ширині (без …)", el, { need: el.scrollWidth, has: el.clientWidth });
      if ((cs.overflowY === "hidden" || cs.overflowY === "clip") && el.scrollHeight > el.clientHeight + 3 && cs.webkitLineClamp === "none" && cs.display !== "-webkit-box") add("обрізано по висоті", el, { need: el.scrollHeight, has: el.clientHeight });
      const fs = parseFloat(cs.fontSize);
      if (fs < 10.5) add("дрібний шрифт", el, { px: fs });
      const fg = rgba(cs.color), bg = bgOf(el);
      if (fg && bg && r.top < H && r.bottom > 0) {
        const f = blend(fg, bg), L1 = lum(f), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const big = fs >= 18.5 || (fs >= 14 && +cs.fontWeight >= 700);
        if (ratio < (big ? 3 : 4.5) - 0.01 && ratio < 4.5) add("низький контраст", el, { ratio: +ratio.toFixed(2), px: fs });
      }
    }
    if ((r.right > W + 1 || r.left < -1) && r.width < W && !inScroller(el) && cs.position !== "fixed") add("за краєм екрана", el, { left: Math.round(r.left), right: Math.round(r.right) });
  }
  // Кнопки, які щось перекриває (навбар, шторка, інша кнопка): центр елемента має належати йому
  const clickables = [...document.querySelectorAll("button, a[href], [role=button], input, select, textarea")].filter(vis);
  for (const el of clickables) {
    const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cx > W || cy < 0 || cy > H) continue;
    const top = document.elementFromPoint(cx, cy);
    if (top && !el.contains(top) && !top.contains(el)) {
      const tcs = getComputedStyle(top); let fixedHost = null;
      for (let e = top; e; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") { fixedHost = e; break; } }
      add("перекрито іншим елементом", el, { by: txt(top).slice(0, 30), byWhere: where(top), fixed: !!fixedHost, pe: tcs.pointerEvents });
    }
    if ((r.width < 28 || r.height < 28) && el.tagName !== "INPUT") add("мала кнопка (<28px)", el, { w: Math.round(r.width), h: Math.round(r.height) });
  }
  return res;
}

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const report = {};
for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w >= 1000 ? 800 : (w <= 320 ? 640 : 844) }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/${QS[kind]}`);
  await page.waitForTimeout(2500);
  const shot = async (name) => {
    const file = `${out}/${kind}-${w}-${name}.png`;
    await page.screenshot({ path: file });
    // стан «вгорі» і «прокручено до кінця» (сторінка і внутрішні прокрутки) — щоб знайти перекрите навбаром унизу
    const topIssues = await page.evaluate(auditPage);
    await page.evaluate(() => { document.scrollingElement.scrollTop = 1e6; document.querySelectorAll("*").forEach((e) => { const o = getComputedStyle(e).overflowY; if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight) e.scrollTop = 1e6; }); });
    await page.waitForTimeout(300);
    const botIssues = await page.evaluate(auditPage);
    await page.screenshot({ path: `${out}/${kind}-${w}-${name}-end.png` });
    await page.evaluate(() => { document.scrollingElement.scrollTop = 0; document.querySelectorAll("*").forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); });
    // «перекрито» рахуємо лише в кінці прокрутки: вгорі елемент під навбаром — звичайна прокрутка, а в кінці — до нього не дістатись
    const all = [...topIssues.filter((t) => t.type !== "перекрито іншим елементом"), ...botIssues.filter((b) => b.type === "перекрито іншим елементом" || !topIssues.some((t) => t.type === b.type && t.text === b.text)).map((b) => ({ ...b, state: "end" }))];
    report[`${kind}-${w}-${name}`] = all;
    console.log(`${w} ${name}: ${all.length} знахідок`);
  };
  await shot("home");
  for (const tab of TABS[kind]) {
    let btn = page.locator(`#app-bottomnav button[aria-label="${tab}"], button[aria-label="${tab}"], button:has-text("${tab}")`).last();
    if (!(await btn.count()) && kind !== "client") {
      const more = page.locator('#app-bottomnav button[aria-label="Ще"]');
      if (await more.count()) { await more.click(); await page.waitForTimeout(400); btn = page.locator(`#app-bottomnav [role="dialog"] button:has-text("${tab}")`).first(); }
    }
    if (!(await btn.count())) { console.log(`${w} ${tab}: вкладку не знайдено`); continue; }
    try { await btn.click({ timeout: 5000 }); } catch { await btn.dispatchEvent("click").catch(() => {}); }
    await page.waitForTimeout(1200);
    await shot(tab);
  }
  if (errors.length) report[`${kind}-${w}-errors`] = errors;
  await ctx.close();
}
fs.writeFileSync(`${out}/${kind}-report.json`, JSON.stringify(report, null, 1));
await browser.close();
