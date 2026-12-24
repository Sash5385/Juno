// Застосунок відкритий через північ: записи лишаються під своїми датами (day перераховується), а не «переїжджають» на новий день.
// Запуск: node midnight.mjs http://localhost:4173/
import { chromium } from "playwright";
const base = process.argv[2] || "http://localhost:4173/";
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Kyiv" });
  const p = await ctx.newPage();
  await p.clock.install({ time: new Date("2026-12-31T21:30:00Z") }); // 23:30 за Києвом
  await p.goto(base + "?demo=1&lang=uk");
  // Записи колонки з датою — за координатами: підпис дня і картки під ним
  const cards = (label) => p.evaluate((l) => {
    const leaf = [...document.querySelectorAll("#root *")].filter((e) => !e.children.length && e.getBoundingClientRect().width);
    const head = leaf.find((e) => e.textContent.trim().startsWith(l) && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth);
    if (!head) return null;
    const h = head.getBoundingClientRect(), x = h.left + h.width / 2;
    return leaf.filter((e) => /^\d+₴$/.test(e.textContent.trim())).map((e) => e.getBoundingClientRect())
      .filter((r) => r.top > h.bottom && Math.abs(r.left - x) < 65).map((r) => Math.round(r.top)).sort((a, b) => a - b).join(",");
  }, label);
  await p.waitForTimeout(2500); await p.clock.fastForward(1500); await p.waitForTimeout(700);
  const old = await cards("31 грудня"), before = await cards("1 січня");
  if (!before || before === old) throw new Error(`немає з чим порівняти: 31.12 [${old}], 1.01 [${before}]`);
  await p.clock.fastForward(45 * 60000); await p.waitForTimeout(700); await p.clock.fastForward(6000); await p.waitForTimeout(700);
  const after = await cards("1 січня");
  if (after !== before) throw new Error(`записи 1 січня змінились після півночі: [${before}] → [${after}]`);
  console.log("MIDNIGHT OK");
} catch (e) { console.error("FAIL:", e.message); process.exitCode = 1; } finally { await browser.close(); }
