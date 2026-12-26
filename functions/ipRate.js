// Ліміт запитів за IP для публічних функцій (без входу). Лічильники — system/{node}/{хеш IP} = { w, n }, прибирає cleanupErrorLog.
// X-Forwarded-For: перші адреси може дописати сам відправник, останню ставить інфраструктура Google/Hosting. Тож крім звичайного
// ліміту за першою адресою є ширший за останньою (через Hosting вона спільна для багатьох людей) — підробкою заголовка його не обійти.
const crypto = require("crypto");
const LAST_FACTOR = 10;
const hash = (ip) => crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);

function ipsOf(req) {
  const list = String(req.headers?.["x-forwarded-for"] || req.ip || "").split(",").map((s) => s.trim()).filter(Boolean);
  return { first: list[0] || "", last: list[list.length - 1] || "" };
}
async function hit(db, path, max, windowMs, gapMs = 0) {
  const now = Date.now();
  const r = await db.ref(path).transaction((cur) => {
    const c = cur || { w: now, n: 0, t: 0 };
    if (now - c.w > windowMs) { c.w = now; c.n = 0; }
    if (c.n >= max || (gapMs && now - (c.t || 0) < gapMs)) return undefined; // ліміт — скасовуємо транзакцію
    c.n += 1;
    if (gapMs) c.t = now;
    return c;
  });
  return r.committed;
}
// true — запит у межах ліміту
async function ipAllowed(db, req, node, max, windowMs, gapMs = 0) {
  const { first, last } = ipsOf(req);
  // Хто вже вичерпав свій ліміт, спільного лічильника (на Hosting — один на багатьох людей) не збільшує
  if (first !== last) {
    const own = (await db.ref(`system/${node}/${hash(first)}`).get()).val();
    if (own && Date.now() - (own.w || 0) <= windowMs && (own.n || 0) >= max) return false;
  }
  // Спершу ширший ліміт: підроблені адреси не плодять лічильників понад нього
  if (!(await hit(db, `system/${node}/last_${hash(last)}`, max * LAST_FACTOR, windowMs))) return false;
  return hit(db, `system/${node}/${hash(first)}`, max, windowMs, gapMs);
}
module.exports = { hash, hit, ipAllowed, ipsOf };
