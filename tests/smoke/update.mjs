// Тихе оновлення (src/updateGuard.inline.js): посеред роботи «викладаємо» нову версію й дивимось, що бачить людина.
// Запуск: node tests/smoke/update.mjs <тека dist> <база, напр. /junoadmin/>   (збірка: VITE_BASE=<база> npm run build)
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium } from "playwright";

const [dist, BASE] = process.argv.slice(2);
if (!dist || !BASE) { console.error("usage: update.mjs <dist> <base>"); process.exit(2); }
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const OLD = JSON.parse(readFileSync(join(dist, "version.json"), "utf8")).version, NEW = "v99.99.9";

// st.next — «викладено» нову версію, старих файлів на сервері вже немає; st.stuck — version.json новий, а сторінка стара
const serve = () => new Promise((ok) => {
  const st = { next: false, stuck: false, gone: false, urgent: 0 };
  const srv = createServer((q, s) => {
    let u = decodeURIComponent(q.url.split("?")[0]);
    if (NOSLASH && u === BASE) { s.writeHead(301, { location: q.url.replace(BASE, BASE.slice(0, -1)) }); return s.end(); }
    let f = u.startsWith(BASE) ? join(dist, u.slice(BASE.length)) : "";
    if (!f || !existsSync(f) || statSync(f).isDirectory()) { if (extname(u)) { s.writeHead(404); return s.end(); } f = join(dist, "index.html"); }
    if (st.gone && u.includes("/assets/")) { s.writeHead(404); return s.end(); }
    let b = readFileSync(f);
    if (st.next || st.stuck) {
      if (f.endsWith("version.json")) b = JSON.stringify({ version: NEW, urgent: st.urgent });
      if (st.next && f.endsWith("index.html")) b = b.toString().replace(`__VER=${JSON.stringify(OLD)}`, `__VER=${JSON.stringify(NEW)}`);
      if (f.endsWith("sw.js")) b = b.toString().replace(/(url:"index\.html",revision:")[^"]+/, "$1" + NEW) + "\n// " + NEW; // справжня збірка теж міняє відбиток сторінки
    }
    s.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream", "cache-control": "no-store" }); s.end(b);
  }).listen(0, "127.0.0.1", () => ok({ st, srv, url: `http://127.0.0.1:${srv.address().port}${BASE}${PLAIN ? "" : "?demo=1&lang=uk"}` }));
});

// NOSLASH=1 — як на aldemi.com.ua: /junoadmin/ → /junoadmin (сторінка поза областю SW, старі файли з кешу не беруться)
// PLAIN=1 — без ?demo=1: сторінку віддає збережений застосунок
const NOSLASH = !!process.env.NOSLASH, PLAIN = !!process.env.PLAIN;
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
let fails = 0;
const check = (n, ok, info = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${ok ? "" : "  " + info}`); };
const times = { check: 700, tick: 200, idle: 1500, away: 1200, late: 3600000, retry: 60000, draft: 60000, uIdle: 1000, uLate: 3600000 };

async function open(over = {}) {
  const { st, srv, url } = await serve();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((t) => {
    window.__updTimes = t;
    let hid = false;
    Object.defineProperty(document, "hidden", { get: () => hid, configurable: true });
    window.__hide = (v) => { hid = v; document.dispatchEvent(new Event("visibilitychange")); };
    new MutationObserver(() => { if (document.getElementById("__upd-ov")) sessionStorage.setItem("t_overlay", "1"); }).observe(document, { childList: true, subtree: true });
  }, { ...times, ...over });
  const p = await ctx.newPage(); const errors = []; let loads = 0;
  p.on("pageerror", (e) => errors.push(e.message)); p.on("load", () => loads++);
  await p.goto(url); await p.waitForFunction((no) => (no ? navigator.serviceWorker.getRegistrations().then((r) => !!r[0]?.active) : navigator.serviceWorker.controller), NOSLASH, { timeout: 20000 });
  await p.waitForTimeout(1200);
  return { st, p, ctx, errors, loads: () => loads, ver: () => p.evaluate(() => window.__VER), overlay: () => p.evaluate(() => !!sessionStorage.getItem("t_overlay")),
    updated: (ms = 9000) => p.waitForFunction((v) => window.__VER === v, NEW, { timeout: ms }).then(() => true, () => false),
    close: async () => { await ctx.close(); srv.closeAllConnections(); srv.close(); } };
}
// Поле з набраним текстом (власне, щоб тест не залежав від конкретного екрана)
const field = (p) => p.evaluate(() => { const i = document.createElement("input"); i.id = "t_in"; i.style.cssText = "position:fixed;top:0;left:0;z-index:99999"; document.body.appendChild(i); });

const cases = {
  "перше відкриття — без перезавантаження": async (x) => { await x.p.waitForTimeout(1500); return x.loads() === 1 || `завантажень ${x.loads()}`; },
  "людина натискає — не заважаємо; відійшла — оновилось тихо, один раз": async (x) => {
    x.st.next = true;
    for (let i = 0; i < 12; i++) { await x.p.evaluate(() => window.dispatchEvent(new Event("pointerdown"))); await x.p.waitForTimeout(300); }
    if (await x.ver() !== OLD) return "оновилось під час роботи";
    if (!await x.updated()) return "не оновилось після паузи";
    await x.p.waitForTimeout(3000);
    return (x.loads() === 2 && !await x.overlay()) || `завантажень ${x.loads()}, анімація ${await x.overlay()}`;
  },
  "набраний текст не губиться": async (x) => {
    await field(x.p); await x.p.fill("#t_in", "Олена"); await x.p.evaluate(() => document.activeElement.blur()); x.st.next = true; await x.p.waitForTimeout(4000);
    if (await x.p.evaluate(() => document.getElementById("t_in")?.value) !== "Олена") return "текст зник";
    await x.p.fill("#t_in", ""); await x.p.evaluate(() => document.activeElement.blur());
    return await x.updated() || "не оновилось, коли поле спорожніло";
  },
  "відкрите вікно не закривається": async (x) => {
    await x.p.evaluate(() => { const d = document.createElement("div"); d.id = "t_m"; d.style.cssText = "position:fixed;inset:0;z-index:200"; document.body.appendChild(d); });
    x.st.next = true; await x.p.waitForTimeout(4000);
    if (await x.ver() !== OLD) return "оновилось при відкритому вікні";
    await x.p.evaluate(() => document.getElementById("t_m").remove());
    return await x.updated() || "не оновилось після закриття";
  },
  "чекаємо код — не перезавантажуємо, навіть коли згорнули": async (x) => {
    await x.p.evaluate(() => { window.__updHold = 1; }); x.st.next = true; await x.p.waitForTimeout(1500);
    await x.p.evaluate(() => window.__hide(true)); await x.p.waitForTimeout(2500); await x.p.evaluate(() => window.__hide(false)); await x.p.waitForTimeout(1500);
    return await x.ver() === OLD || "оновилось";
  },
  "термінове: вистачає короткої паузи, з анімацією": [{ idle: 3600000 }, async (x) => { x.st.urgent = 1; x.st.next = true; return (await x.updated() && await x.overlay()) || "не оновилось"; }],
  "не термінове — короткої паузи мало": [{ idle: 3600000 }, async (x) => { x.st.next = true; await x.p.waitForTimeout(5000); return await x.ver() === OLD || "оновилось"; }],
  "термінове: набраний текст однаково не губиться": [{ idle: 3600000 }, async (x) => {
    await field(x.p); await x.p.fill("#t_in", "Олена"); await x.p.evaluate(() => document.activeElement.blur()); x.st.urgent = 1; x.st.next = true; await x.p.waitForTimeout(5000);
    if (await x.p.evaluate(() => document.getElementById("t_in")?.value) !== "Олена") return "текст зник";
    await x.p.fill("#t_in", ""); await x.p.evaluate(() => document.activeElement.blur());
    return await x.updated() || "не оновилось, коли поле спорожніло";
  }],
  "згорнули застосунок — оновилось у фоні": async (x) => { x.st.next = true; await x.p.evaluate(() => window.__hide(true)); return (await x.updated() && !await x.overlay()) || "не оновилось"; },
  "згорнули на мить — нічого не сталось": [{ idle: 3600000 }, async (x) => {
    x.st.next = true; await x.p.waitForTimeout(1000); await x.p.evaluate(() => { window.__hide(true); setTimeout(() => window.__hide(false), 400); });
    await x.p.waitForTimeout(1200); return await x.ver() === OLD || "оновилось";
  }],
  "без інтернету не перезавантажуємо": async (x) => {
    await x.p.evaluate(() => window.dispatchEvent(new Event("pointerdown"))); x.st.next = true; await x.p.waitForTimeout(900);
    await x.ctx.setOffline(true); await x.p.waitForTimeout(3500); return await x.ver() === OLD || "перезавантажилось";
  },
  "сервер віддає стару сторінку — без зациклення": async (x) => { x.st.stuck = true; await x.p.waitForTimeout(9000); return x.loads() <= 2 || `завантажень ${x.loads()}`; },
  "тихої миті немає довго — смужка, натиснули — оновилось": [{ late: 1500 }, async (x) => {
    await x.p.evaluate(() => { window.__updHold = 1; }); x.st.next = true;
    const b = x.p.locator(".update-banner"); await b.waitFor({ timeout: 8000 });
    await b.click(); return (await x.updated(12000) && await x.overlay()) || "не оновилось";
  }],
  "до оновлення старі розділи відкриваються, хоча файлів на сервері вже немає": [{ idle: 3600000 }, async (x) => {
    x.st.next = true; await x.p.waitForTimeout(3000); x.st.gone = true;
    const n = await x.p.evaluate(async () => {
      const names = (await Promise.all((await caches.keys()).filter((k) => k.includes("precache")).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url.split("?")[0])))).flat().filter((u) => /\/assets\/.*\.js$/.test(u));
      const r = await Promise.all(names.map((u) => fetch(u).then((q) => q.ok, () => false))); return { all: r.length, bad: r.filter((v) => !v).length };
    });
    return (n.all > 3 && !n.bad && await x.ver() === OLD) || JSON.stringify(n);
  }],
};
if (NOSLASH) delete cases["до оновлення старі розділи відкриваються, хоча файлів на сервері вже немає"];
if (PLAIN) delete cases["тихої миті немає довго — смужка, натиснули — оновилось"]; // на екрані входу смужки немає
const list = Object.entries(cases); let i = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (i < list.length) {
    const [name, c] = list[i++]; const [over, fn] = Array.isArray(c) ? c : [{}, c]; let x;
    try { x = await open(over); const r = await fn(x); check(name, r === true, r); if (x.errors.length) check(name + ": помилки JS", false, x.errors.join(" | ").slice(0, 300)); }
    catch (e) { check(name, false, e.message.split("\n")[0]); }
    finally { await x?.close(); }
  }
}));
await browser.close();
console.log(fails ? `\nUPDATE FAILED: ${fails}` : "\nUPDATE OK"); process.exit(fails ? 1 : 0);
