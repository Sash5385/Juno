// Підписка клієнта на календар: GET calendarFeed?i={iid}&u={uid}&t={токен} → .ics з його записами.
// Токен (32–64 символи [A-Za-z0-9_-]) клієнт створює сам у users/{uid}/calToken і може відкликати: нове значення
// або видалення — і старе посилання перестає працювати (404). Календар телефону сам перечитує посилання, тож нові,
// перенесені й скасовані записи оновлюються без участі клієнта.
// У події лише послуга, майстер, адреса й час — без імені й телефону клієнта (на випадок, якщо посилання витече).
const { bookingRange, crypto, iRef, localToMs, normLang, onRequest, validTz } = require("./base");
const { hasFeature } = require("./plans");

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const HIDDEN = new Set(["cancelled", "declined", "rejected"]);
const PAST_DAYS = 60; // минулі записи в календарі — за 2 місяці
const DEFAULT_TITLE = { uk: "Запис", en: "Booking", pl: "Wizyta", de: "Termin", es: "Cita", fr: "Rendez-vous" };

// Текст для ICS: \ ; , і переноси рядків екрануються (RFC 5545 §3.3.11)
const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// Рядки довші за 75 байт переносяться: продовження починається з пробілу і саме має ≤ 74 байти; символ UTF-8 не розривається
function fold(line) {
  const out = [];
  let cur = "", bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// bookings: { bookingId: booking } одного клієнта; masterNames: { masterId: ім'я } (салон); owner — ім'я власника/салону
function buildCalendar({ bookings, owner = "", masterNames = {}, address = "", lang = "uk", now = Date.now(), timeZone }) {
  const tz = validTz(timeZone);
  const L = normLang(lang);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Juno//Calendar//UK", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(owner ? `Juno — ${owner}` : "Juno")}`, `X-WR-TIMEZONE:${tz}`,
    // Підказка календарям перечитувати щогодини (iPhone/Google мають власний розклад, але враховують її)
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
  ];
  const from = now - PAST_DAYS * 86400000;
  for (const [id, b] of Object.entries(bookings || {})) {
    if (!b || typeof b !== "object" || HIDDEN.has(b.status)) continue;
    const r = bookingRange(b);
    if (!r) continue;
    const start = localToMs(r.date, `${Math.floor(r.start / 60)}:${r.start % 60}`, tz);
    if (!Number.isFinite(start) || start < from) continue;
    const dur = Number(r.dur) > 0 ? Math.min(Number(r.dur), 24 * 60) : 60;
    const master = (r.master && masterNames[r.master]) || owner;
    const title = [b.serviceName || DEFAULT_TITLE[L] || DEFAULT_TITLE.uk, master].filter(Boolean).join(" — ");
    lines.push("BEGIN:VEVENT", `UID:${id}@juno-booking`, `DTSTAMP:${utc(now)}`,
      `DTSTART:${utc(start)}`, `DTEND:${utc(start + dur * 60000)}`, `SUMMARY:${esc(title)}`);
    if (address) lines.push(`LOCATION:${esc(address)}`);
    lines.push(`STATUS:${b.status === "pending" ? "TENTATIVE" : "CONFIRMED"}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// Порівняння токена за сталий час (без підказок про збіг префікса)
function tokenMatches(saved, given) {
  if (typeof saved !== "string" || typeof given !== "string" || saved.length !== given.length) return false;
  return crypto.timingSafeEqual(Buffer.from(saved), Buffer.from(given));
}

async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).send("Method not allowed");
  const { i, u, t: token } = req.query || {};
  const notFound = () => res.status(404).send("Not found");
  if (typeof i !== "string" || !ID_RE.test(i) || typeof u !== "string" || !ID_RE.test(u) || typeof token !== "string" || !TOKEN_RE.test(token)) return notFound();
  if (!tokenMatches((await iRef(i, `users/${u}/calToken`).get()).val(), token)) return notFound();
  // Календар для клієнтів — функція тарифу Про (пробний період і старі оплати — повний доступ)
  if (!hasFeature((await iRef(i, "license").get()).val(), "clientCalendar")) return notFound();
  const [bookings, profile, masters, lang, timeZone] = await Promise.all([
    iRef(i, `bookings/${u}`).get(), iRef(i, "admin_settings/profile").get(), iRef(i, "masters").get(), iRef(i, `users/${u}/lang`).get(), iRef(i, "admin_settings/timeZone").get(),
  ].map((p) => p.then((s) => s.val())));
  const masterNames = Object.fromEntries(Object.entries(masters || {}).filter(([, m]) => m && m.name).map(([id, m]) => [id, String(m.name)]));
  const ics = buildCalendar({ bookings, owner: profile?.name || "", masterNames, address: profile?.address || "", lang: lang || "uk", timeZone });
  res.set("Content-Type", "text/calendar; charset=utf-8");
  res.set("Content-Disposition", 'inline; filename="juno.ics"');
  res.set("Cache-Control", "private, max-age=300");
  return res.status(200).send(ics);
}

exports.calendarFeed = onRequest({ region: "europe-west1", invoker: "public", memory: "256MiB" }, handler);
Object.assign(exports, { buildCalendar, fold, handler, tokenMatches, TOKEN_RE });
