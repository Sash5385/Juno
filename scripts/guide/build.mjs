// Сторінки інструкції з cards.mjs і targets.json (місця натискань із shoot.mjs) → landing/guide/*.html
// Запуск: node scripts/guide/build.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS, GROUPS } from "./cards.mjs";
const HERE = dirname(fileURLToPath(import.meta.url)), LAND = resolve(HERE, "../../landing"), T = JSON.parse(readFileSync(resolve(HERE, "targets.json"), "utf8"));
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const steps = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "крок" : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? "кроки" : "кроків"}`;
const DEMO = `  <div class="g-demo glass">
    <div><h2>Спробуйте в демо</h2><p>Справжній застосунок із вигаданими клієнтами. Нічого не зіпсуєте, і повідомлення нікому не підуть.</p></div>
    <a class="btn btn-primary" href="https://aldemi.com.ua/junoadmin/?demo=1&amp;lang=uk" target="_blank" rel="noopener">Відкрити демо</a>
  </div>`;

const page = ({ title, desc, url, back, body, scripts }) => `<!doctype html>
<!-- Зібрано scripts/guide/build.mjs. Тексти правити в scripts/guide/cards.mjs -->
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${attr(desc)}">
<link rel="canonical" href="https://juno-booking.web.app/guide/${url}">
<meta name="theme-color" content="#0c1018">
<link rel="icon" href="../img/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../css/fonts.css">
<link rel="stylesheet" href="../css/fog.css">
<link rel="stylesheet" href="../css/guide.css">
</head>
<body>
<header><div class="wrap nav">
  <a class="brand" href="../"><img src="../img/icon-192.png" alt="" width="32" height="32">Juno</a>
  <a class="g-back" href="${back[1]}">${back[0]}</a>
  <a class="btn btn-primary btn-sm" data-app href="#">Спробувати</a>
</div></header>

<main class="wrap">
${body}
</main>

<footer><div class="wrap foot">
  <div>© <span data-year></span> Juno · <span data-fop-name></span></div>
  <div><a href="../help">Довідка</a><a href="../terms">Публічна оферта</a><a href="../privacy">Політика конфіденційності</a></div>
</div></footer>
<script src="../js/config.js"></script><script src="../js/site.js"></script><script src="../js/${scripts}"></script>
</body></html>
`;

// ── Картки ──
for (const [slug, c] of Object.entries(CARDS)) {
  const t = T[slug];
  if (!t || t.length !== c.steps.length) throw new Error(`${slug}: знімків ${t?.length || 0}, кроків ${c.steps.length} — запустіть shoot.mjs ${slug}`);
  c.steps.forEach((_, i) => { if (!existsSync(resolve(LAND, `img/guide/${slug}-${i + 1}.webp`))) throw new Error(`${slug}: немає знімка ${i + 1}`); });
  const li = c.steps.map((s, i) => {
    const hold = s.act === "hold" || s.act === "press" ? " data-hold" : "", grab = s.act === "press" ? " data-grab" : "";
    const p = t[i - 1], from = s.act === "drag" ? ` data-from="${(p[0] + p[2] / 2).toFixed(2)} ${(p[1] + p[3] / 2).toFixed(2)}"` : "";
    return `    <li data-t="${t[i].join(" ")}"${hold}${grab}${from}${s.done ? " data-done" : ""}><h2>${s.h}</h2><p>${s.p}</p></li>`;
  }).join("\n");
  const group = GROUPS.find((g) => g.cards.includes(slug)), all = GROUPS.flatMap((g) => g.cards);
  // далі — наступні за змістом, спершу зі свого розділу
  const i = group.cards.indexOf(slug), own = [...group.cards.slice(i + 1), ...group.cards.slice(0, i)];
  const next = [...own, ...all.slice(all.indexOf(slug) + 1), ...all].filter((x, k, a) => x !== slug && a.indexOf(x) === k).slice(0, 3);
  writeFileSync(resolve(LAND, `guide/${slug}.html`), page({
    title: `${c.title} — інструкція Juno`, desc: c.desc, url: slug, back: ["Інструкція", "./"], scripts: "guide-player.js",
    body: `<article class="g" data-guide data-img="../img/guide/${slug}-">
  <div class="g-head">
    <h1>${c.title}</h1>
    <p>${c.lead} <span>Спробуйте тут: натискайте туди, де світиться.</span></p>
  </div>

  <ol class="g-steps">
${li}
  </ol>

  <div class="g-stage">
    <div class="g-phone"><div class="g-view"><div class="g-shot">
      <img src="../img/guide/${slug}-1.webp" alt="${attr(c.steps[0].h)}" width="780" height="1688">
    </div></div></div>
    <div class="g-ctrl">
      <button type="button" class="btn btn-ghost" data-prev>Назад</button>
      <button type="button" class="btn btn-ghost" data-play>Увімкнути показ</button>
      <button type="button" class="btn btn-primary" data-next>Далі</button>
    </div>
  </div>
</article>

<section class="g-more">
  <div class="g-tip">
    <h2>Корисно знати</h2>
${c.tips.map((x) => `    <p>${x}</p>`).join("\n")}
  </div>
  <div class="g-faq">
    <h2>Якщо не виходить</h2>
${c.faq.map(([q, a]) => `    <details><summary>${q}</summary><p>${a}</p></details>`).join("\n")}
  </div>
  <nav class="g-next">
    <h2>Інші інструкції</h2>
    ${next.map((x) => `<a href="${x}">${CARDS[x].short}</a>`).join("\n    ")}
  </nav>
${DEMO}
</section>`,
  }));
}

// ── Зміст ──
const HELP = [
  ["../help#salon", "Власнику салону", "Запросити майстрів, задати їм графік і ціни", "салон майстри команда запросити співробітник вкладки"],
  ["../help#salon-master", "Майстру салону", "Що ви бачите й що робить власник", "салон запрошення роль"],
  ["../help#client", "Клієнту", "Як записатися, перенести запис, стати в чергу", "клієнт записатись черга кабінет скасувати"],
  ["../help#pay", "Оплата й тарифи", "Скільки коштує Juno і як змінити тариф", "підписка ціна тариф картка повернення гроші соло про"],
];
const card = (slug, num) => {
  const c = CARDS[slug], [x, y, w, h] = T[slug][c.thumb - 1];
  const cy = (y + h / 2) / 100 * 844, top = Math.max(0, Math.min(644, cy - 100)); // той самий шматок, що в shoot.mjs
  // ../guide/… — щоб працювало і за адресою /guide без риски в кінці
  return `    <a class="gi-card" href="../guide/${slug}" data-k="${attr(`${c.title} ${c.keys} ${c.steps.map((s) => s.h).join(" ")}`)}">
      <span class="gi-pic" style="--px:${c.thumbX ?? (x + w / 2).toFixed(0)}%;--py:${((cy - top) / 2).toFixed(0)}%"><img src="../img/guide/${slug}-t.webp" alt="" width="780" height="400" loading="lazy"></span>
      <span class="gi-txt"><b>${num ? `${num}. ` : ""}${c.short}</b><i>${steps(c.steps.length - 1)}</i></span>
    </a>`;
};
writeFileSync(resolve(LAND, "guide/index.html"), page({
  title: "Інструкція Juno: розклад, записи, клієнти", desc: "Інструкція Juno з показом на екрані телефону: робочі години, послуги, записи, клієнти, нагадування й передоплата.", url: "", back: ["Довідка", "../help"], scripts: "guide-index.js",
  body: `<div class="gi-head">
  <h1>Як це зробити в Juno</h1>
  <p>Виберіть, що потрібно. У кожній інструкції є екран телефону, на якому можна потренуватись.</p>
  <div class="gi-find"><input type="search" id="q" placeholder="Наприклад: перенести запис" aria-label="Пошук в інструкції" autocomplete="off" enterkeyhint="search"></div>
</div>
<p class="gi-none" role="status" hidden>Такого в інструкції ще немає. Спробуйте інше слово або подивіться <a href="../help">повну довідку</a>.</p>
${GROUPS.map((g) => `<section class="gi-group" id="${g.id}">
  <h2>${g.t}</h2><p>${g.p}</p>
  <div class="gi-cards n${g.cards.length}">
${g.cards.map((s, i) => card(s, g.id === "start" ? i + 1 : 0)).join("\n")}
  </div>
</section>`).join("\n")}
<section class="gi-group" id="more">
  <h2>Ще в довідці</h2><p>Без показу, але коротко.</p>
  <div class="gi-list">
${HELP.map(([u, t, p, k]) => `    <a href="${u}" data-k="${attr(`${t} ${p} ${k}`)}"><b>${t}</b><span>${p}</span></a>`).join("\n")}
  </div>
</section>
<section class="g-more">
${DEMO}
</section>`,
}));
console.log("сторінок:", Object.keys(CARDS).length + 1);
