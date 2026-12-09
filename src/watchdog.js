// Нагляд за інтерфейсом → журнал «Помилки» (reportError → system/errorLog, вкладка «Помилки» в суперадмінці).
// Файл однаковий в адмінці й клієнті (відрізняється лише стилем повідомлення — передається в initWatchdog).
//
// 1) «Мертві кліки»: натиснули кнопку, а за ~1.5 с нічого не сталося — не змінився екран, не було запиту
//    чи запису в базу, не відкрилося вікно/застосунок. Звіт: «Мертвий клік: «Кнопка»», екран, пристрій.
//    Не перевіряємо: вимкнені, вже активні/обрані (повторний тап по поточній вкладці), tel:/mailto:, завантаження
//    файлів і все з атрибутом data-no-deadclick. Не більше 3 звітів за сесію, офлайн — не перевіряємо.
// 2) «Сторож» критичних дій (запис, скасування, перенесення, черга, календар): після дії перевіряємо в базі,
//    що результат справді є. Немає за 10 с (або сервер не відповів) — повідомлення «Не вийшло, спробуйте
//    ще раз» і звіт із деталями. Лише читання бази, нічого не пише.
// На localhost/127.0.0.1 звіти не надсилаються, а пишуться в console.warn("[watchdog] …") — для e2e.
import { reportError } from "./errorReporter.js";
import { DEMO } from "./demo/demoMode";

const LOCAL = typeof location !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const DEAD_MS = 1500;
const DEAD_MAX = 3;
const ACTION_MS = 10000;
const ACTION_MAX = 5;

let toastStyle = {};
let deadSent = 0, actionSent = 0;
const deadSeen = new Set();

function send(message, lines) {
  const stack = lines.filter(Boolean).join("\n");
  if (LOCAL) { console.warn("[watchdog] " + message + "\n" + stack); return; }
  reportError({ message, stack });
}

// «iPhone · Safari», «Android · PWA», «iPhone · Viber»
export function deviceLabel() {
  try {
    const ua = navigator.userAgent || "";
    const os = /iPhone/.test(ua) ? "iPhone"
      : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad"
      : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "інше";
    const inApp = (ua.match(/Instagram|FBAN|FBAV|Telegram|Viber|Line\//) || [])[0];
    const br = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "браузер";
    const mode = window.Capacitor?.isNativePlatform?.() ? "застосунок"
      : inApp ? inApp.replace(/FBAN|FBAV/, "Facebook").replace("/", "")
      : (window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone) ? "PWA" : br;
    return `${os} · ${mode}`;
  } catch { return "?"; }
}

// Поточний екран: активна вкладка (адмінка — aria-current, клієнт — заголовок кабінету) + шлях
function screenLabel() {
  const cur = document.querySelector('#app-bottomnav [aria-current="page"]');
  const t = (cur?.getAttribute("aria-label") || document.querySelector(".cab-title")?.textContent || "").trim();
  return t ? `${t} (${location.pathname})` : location.pathname;
}

const clean = (s) => String(s || "").replace(/[\p{Extended_Pictographic}️‍]/gu, "").replace(/\s+/g, " ").trim();
function elLabel(el) {
  const t = clean(el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent);
  return (t || el.tagName.toLowerCase()).slice(0, 60);
}
function elDesc(el) {
  const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".") : "";
  return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (cls ? "." + cls : "");
}

// ─── Мертві кліки ────────────────────────────────────────────────────────────
const CLICKABLE = 'button, a[href], [role="button"], [role="tab"], summary';
const SKIP = [
  "[data-no-deadclick]", "[disabled]", '[aria-disabled="true"]',
  '[aria-current]:not([aria-current="false"])', '[aria-pressed="true"]', '[aria-selected="true"]',
  ".active", ".selected", ".on", ".cab-ic-active",
  'a[href^="tel:"]', 'a[href^="mailto:"]', 'a[href^="sms:"]', "a[download]", 'a[href^="blob:"]', 'a[href^="data:"]',
].join(",");

let pending = null; // { el, activity, timer, mo }
const markActivity = () => { if (pending) pending.activity = true; };

function stopPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.mo?.disconnect();
  pending = null;
}

function onClickCapture(e) {
  if (!e.isTrusted) { markActivity(); return; } // програмний клік (input.click() для файлу, a.click() для завантаження)
  stopPending(); // новий тап — попередню перевірку не завершуємо (щоб не дублювати)
  if (deadSent >= DEAD_MAX || navigator.onLine === false) return;
  const el = e.target?.closest?.(CLICKABLE);
  if (!el || el.matches(SKIP) || el.closest("[data-no-deadclick]")) return;
  const p = { el, activity: false };
  try {
    p.mo = new MutationObserver(() => { p.activity = true; p.mo.disconnect(); });
    p.mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  } catch { return; }
  p.timer = setTimeout(() => {
    p.mo.disconnect();
    if (pending === p) pending = null;
    if (p.activity || document.visibilityState !== "visible" || !el.isConnected || navigator.onLine === false) return;
    const label = elLabel(el), screen = screenLabel();
    const key = label + "|" + screen;
    if (deadSeen.has(key) || deadSent >= DEAD_MAX) return;
    deadSeen.add(key); deadSent += 1;
    send(`Мертвий клік: «${label}»`, [`екран: ${screen}`, `елемент: ${elDesc(el)}`, `пристрій: ${deviceLabel()}`]);
  }, DEAD_MS);
  pending = p;
}

// Обгортки, що лише позначають «щось сталося» і викликають оригінал без змін
function wrapMethod(obj, name) {
  const orig = obj?.[name];
  if (typeof orig !== "function" || orig.__wd) return;
  const fn = function (...args) { markActivity(); return orig.apply(this, args); };
  fn.__wd = true;
  try { obj[name] = fn; } catch { /* лише для читання — пропускаємо */ }
}

function initDeadClicks() {
  document.addEventListener("click", onClickCapture, true);
  ["scroll", "focusin", "submit", "input", "change"].forEach((t) => document.addEventListener(t, markActivity, true));
  ["blur", "pagehide", "popstate", "hashchange"].forEach((t) => window.addEventListener(t, markActivity, true));
  document.addEventListener("visibilitychange", markActivity);
  wrapMethod(window, "fetch");
  wrapMethod(window, "open");
  wrapMethod(history, "pushState");
  wrapMethod(history, "replaceState");
  wrapMethod(window.XMLHttpRequest?.prototype, "send");
  wrapMethod(window.WebSocket?.prototype, "send"); // Firebase Realtime Database пише через WebSocket
  wrapMethod(navigator, "sendBeacon");
  wrapMethod(navigator.clipboard, "writeText");
  wrapMethod(navigator, "share");
}

// ─── Сторож критичних дій ────────────────────────────────────────────────────
let toastEl = null, toastTimer = null;
function showFailToast(text) {
  try {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.setAttribute("role", "alert");
      Object.assign(toastEl.style, {
        position: "fixed", left: "50%", bottom: "calc(100px + env(safe-area-inset-bottom, 0px))", transform: "translateX(-50%)",
        zIndex: "10000", width: "calc(100% - 32px)", maxWidth: "340px", boxSizing: "border-box", padding: "11px 16px",
        borderRadius: "12px", fontSize: "13px", fontWeight: "700", lineHeight: "1.35", textAlign: "center", pointerEvents: "none",
        ...toastStyle,
      });
    }
    toastEl.textContent = text;
    if (!toastEl.isConnected) document.body.appendChild(toastEl);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.remove(), 5000);
  } catch { /* повідомлення не має ламати застосунок */ }
}

const NOOP = { ok() {}, cancel() {}, fail() {} };
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

// const w = watchAction("Запис", "2026-12-11 10:00");  … дія …
//   успіх → w.ok(verify)   — verify(): true, якщо в базі все як треба, або рядок «що не так»
//   помилку вже показав інтерфейс → w.cancel()
// Не викликали ні ok, ні cancel за 10 с → «сервер не відповів». verify не справдився до 10 с від початку
// (але не раніше ніж за 4 с після ok) → «у базі немає результату».
// key — щоб одна дія, яку пишуть два місця коду (напр. розклад і синхронізація станів в адмінці), мала одного сторожа
const activeKeys = new Set();
export function watchAction(name, details = "", key = "") {
  if (DEMO || typeof window === "undefined" || (key && activeKeys.has(key))) return NOOP;
  if (key) activeKeys.add(key);
  const t0 = Date.now();
  let state = "run";
  const finish = () => { state = "done"; clearTimeout(timer); if (key) activeKeys.delete(key); };
  const fail = (why) => {
    if (state === "done") return;
    finish();
    const offline = navigator.onLine === false;
    showFailToast(offline ? "Немає зв'язку з сервером. Перевірте інтернет і спробуйте ще раз." : "Не вийшло, спробуйте ще раз");
    if (offline || actionSent >= ACTION_MAX) return;
    actionSent += 1;
    send(`Дія не підтвердилась: ${name}`, [`причина: ${why}`, `екран: ${screenLabel()}`, details && `деталі: ${details}`, `час: ${Math.round((Date.now() - t0) / 100) / 10} с`, `пристрій: ${deviceLabel()}`]);
  };
  const timer = setTimeout(() => { if (state === "run") fail("сервер не відповів за 10 с"); }, ACTION_MS);
  return {
    ok(verify) {
      if (state !== "run") return;
      state = "verify";
      clearTimeout(timer);
      const deadline = Math.max(t0 + ACTION_MS, Date.now() + 4000);
      let last = "";
      const tick = async () => {
        if (state !== "verify") return;
        try {
          const r = await timeout(Promise.resolve(verify()), 4000);
          if (r === true) { finish(); return; }
          last = typeof r === "string" ? r : "результату немає";
        } catch (e) { last = "перевірка: " + (e?.message || e); }
        if (Date.now() >= deadline) fail("у базі немає результату — " + last);
        else setTimeout(tick, 1000);
      };
      tick();
    },
    cancel: finish,
    fail,
  };
}

// Для обіцянки запису: успіх → перевірка verify(результат); помилка → cancel (її показує інтерфейс)
// або, якщо failOnReject (адмінка ковтає помилки запису), — повідомлення і звіт.
export function guardAction(name, promise, verify, { details = "", failOnReject = false, key = "" } = {}) {
  const w = watchAction(name, details, key);
  promise.then(
    (res) => w.ok(() => verify(res)),
    (e) => (failOnReject && e?.code !== "license_readonly" ? w.fail("помилка: " + String(e?.code || e?.message || e).slice(0, 120)) : w.cancel()),
  );
  return promise;
}

export function initWatchdog(opts = {}) {
  if (DEMO || typeof window === "undefined" || window.__watchdog) return;
  window.__watchdog = true;
  toastStyle = opts.toastStyle || {};
  try { initDeadClicks(); } catch { /* нагляд не має ламати застосунок */ }
}
