// Сторінки інструкції з cards*.mjs і targets*.json (місця натискань із shoot.mjs) → landing/guide/*.html, landing/en/guide/*.html, landing/pl/guide/*.html
// Запуск: node scripts/guide/build.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, cards, groups, ui, checkQuotes } from "./lang.mjs";
const HERE = dirname(fileURLToPath(import.meta.url)), LAND = resolve(HERE, "../../landing");
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const UK = {
  lang: "uk", name: "Українська",
  title: (t) => `${t} — інструкція Juno`, back: "Інструкція", help: "Довідка", try: "Спробувати",
  foot: [["../help", "Довідка"], ["../terms", "Публічна оферта"], ["../privacy", "Політика конфіденційності"]],
  demoT: "Спробуйте в демо", demoP: "Справжній застосунок із вигаданими клієнтами. Нічого не зіпсуєте, і повідомлення нікому не підуть.", demoB: "Відкрити демо",
  hint: "Спробуйте тут: натискайте туди, де світиться.", prev: "Назад", play: "Увімкнути показ", next: "Далі", pause: "Пауза", again: "Ще раз",
  tips: "Корисно знати", faq: "Якщо не виходить", more: "Інші інструкції", langs: "Мова",
  steps: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "крок" : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? "кроки" : "кроків"}`,
  iTitle: "Інструкція Juno: розклад, записи, клієнти", iDesc: "Інструкція Juno з показом на екрані телефону: робочі години, послуги, записи, клієнти, нагадування й передоплата.",
  h1: "Як це зробити в Juno", lead: "Виберіть, що потрібно. У кожній інструкції є екран телефону, на якому можна потренуватись.",
  ph: "Наприклад: перенести запис", find: "Пошук в інструкції", none: "Такого в інструкції ще немає. Спробуйте інше слово або подивіться", noneA: "повну довідку",
  helpT: "Ще в довідці", helpP: "Без показу, але коротко.",
  helpList: [
    ["salon", "Власнику салону", "Запросити майстрів, задати їм графік і ціни", "салон майстри команда запросити співробітник вкладки"],
    ["salon-master", "Майстру салону", "Що ви бачите й що робить власник", "салон запрошення роль"],
    ["client", "Клієнту", "Як записатися, перенести запис, стати в чергу", "клієнт записатись черга кабінет скасувати"],
    ["pay", "Оплата й тарифи", "Скільки коштує Juno і як змінити тариф", "підписка ціна тариф картка повернення гроші соло про"],
],
};

function build(lang) {
const U = ui(lang) || UK, CARDS = cards(lang), GROUPS = groups(lang), sub = lang === "uk" ? "" : lang, up = sub ? "../../" : "../"; // up — корінь сайту
const T = JSON.parse(readFileSync(resolve(HERE, `targets${sub && `.${sub}`}.json`), "utf8")), IMG = `img/guide/${sub && `${sub}/`}`;
if (sub) checkQuotes(lang);
mkdirSync(resolve(LAND, sub, "guide"), { recursive: true });
const site = (l, url) => `https://juno-booking.web.app/${l === "uk" ? "" : `${l}/`}guide/${url}`;
const langs = (url) => `<nav class="g-lang" aria-label="${U.langs}">${LANGS.map((l) => (l === lang ? `<span aria-current="page">${(ui(l) || UK).name}</span>` : `<a lang="${l}" href="${up}${l === "uk" ? "" : `${l}/`}guide/${url}">${(ui(l) || UK).name}</a>`)).join("")}</nav>`;
const DEMO = `  <div class="g-demo glass">
    <div><h2>${U.demoT}</h2><p>${U.demoP}</p></div>
    <a class="btn btn-primary" href="https://aldemi.com.ua/junoadmin/?demo=1&amp;lang=${lang}" target="_blank" rel="noopener">${U.demoB}</a>
  </div>`;

const page = ({ title, desc, url, back, body, scripts, base = "" }) => `<!doctype html>
<!-- Зібрано scripts/guide/build.mjs. Тексти правити в scripts/guide/cards${sub && `.${sub}`}.mjs -->
<html lang="${lang}">
<head>
<meta charset="utf-8">${base}
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${attr(desc)}">
<link rel="canonical" href="${site(lang, url)}">
${LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${site(l, url)}">`).join("\n")}
<meta name="theme-color" content="#0c1018">
<link rel="icon" href="${up}img/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}css/fonts.css">
<link rel="stylesheet" href="${up}css/fog.css">
<link rel="stylesheet" href="${up}css/guide.css">
</head>
<body>
<header><div class="wrap nav">
  <a class="brand" href="${U.home || "../"}"><img src="${up}img/icon-192.png" alt="" width="32" height="32">Juno</a>
  <a class="g-back" href="${back[1]}">${back[0]}</a>
  <a class="btn btn-primary btn-sm" data-app href="#">${U.try}</a>
</div></header>

<main class="wrap">
${body}
</main>

<footer><div class="wrap foot">
  <div>© <span data-year></span> Juno · <span data-fop-name></span></div>
  <div>${U.foot.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div>
</div></footer>
<script src="${up}js/config.js"></script><script src="${up}js/site.js"></script><script src="${up}js/${scripts}"></script>
</body></html>
`;

// ── Картки ──
for (const [slug, c] of Object.entries(CARDS)) {
  const t = T[slug];
  if (!t || t.length !== c.steps.length) throw new Error(`${lang}/${slug}: знімків ${t?.length || 0}, кроків ${c.steps.length} — запустіть shoot.mjs ${slug}`);
  c.steps.forEach((_, i) => { if (!existsSync(resolve(LAND, `${IMG}${slug}-${i + 1}.webp`))) throw new Error(`${lang}/${slug}: немає знімка ${i + 1}`); });
  const li = c.steps.map((s, i) => {
    const hold = s.act === "hold" || s.act === "press" ? " data-hold" : "", grab = s.act === "press" ? " data-grab" : "";
    const p = t[i - 1], from = s.act === "drag" ? ` data-from="${(p[0] + p[2] / 2).toFixed(2)} ${(p[1] + p[3] / 2).toFixed(2)}"` : "";
    return `    <li data-t="${t[i].join(" ")}"${hold}${grab}${from}${s.at ? " data-row" : ""}${s.done ? " data-done" : ""}><h2>${s.h}</h2><p>${s.p}</p></li>`;
  }).join("\n");
  const group = GROUPS.find((g) => g.cards.includes(slug)), all = GROUPS.flatMap((g) => g.cards);
  // далі — наступні за змістом, спершу зі свого розділу
  const i = group.cards.indexOf(slug), own = [...group.cards.slice(i + 1), ...group.cards.slice(0, i)];
  const next = [...own, ...all.slice(all.indexOf(slug) + 1), ...all].filter((x, k, a) => x !== slug && a.indexOf(x) === k).slice(0, 3);
  writeFileSync(resolve(LAND, sub, `guide/${slug}.html`), page({
    title: U.title(c.title), desc: c.desc, url: slug, back: [U.back, "./"], scripts: "guide-player.js",
    body: `<article class="g" data-guide data-img="${up}${IMG}${slug}-" data-pause="${U.pause}" data-again="${U.again}">
  <div class="g-head">
    <h1>${c.title}</h1>
    <p>${c.lead} <span>${U.hint}</span></p>
  </div>

  <ol class="g-steps">
${li}
  </ol>

  <div class="g-stage">
    <div class="g-phone"><div class="g-view"><div class="g-shot">
      <img src="${up}${IMG}${slug}-1.webp" alt="${attr(c.steps[0].h)}" width="780" height="1688">
    </div></div></div>
    <div class="g-ctrl">
      <button type="button" class="btn btn-ghost" data-prev>${U.prev}</button>
      <button type="button" class="btn btn-ghost" data-play>${U.play}</button>
      <button type="button" class="btn btn-primary" data-next>${U.next}</button>
    </div>
  </div>
</article>

<section class="g-more">
  <div class="g-tip">
    <h2>${U.tips}</h2>
${c.tips.map((x) => `    <p>${x}</p>`).join("\n")}
  </div>
  <div class="g-faq">
    <h2>${U.faq}</h2>
${c.faq.map(([q, a]) => `    <details><summary>${q}</summary><p>${a}</p></details>`).join("\n")}
  </div>
  <nav class="g-next">
    <h2>${U.more}</h2>
    ${next.map((x) => `<a href="${x}">${CARDS[x].short}</a>`).join("\n    ")}
  </nav>
${DEMO}
</section>
${langs(slug)}`,
  }));
}

// ── Зміст ──
const card = (slug, num) => {
  const c = CARDS[slug], [x, y, w, h] = T[slug][c.thumb - 1];
  const cy = (y + h / 2) / 100 * 844, top = Math.max(0, Math.min(644, cy - 100)); // той самий шматок, що в shoot.mjs
  // ../guide/… — щоб працювало і за адресою /guide без риски в кінці
  return `    <a class="gi-card" href="../guide/${slug}" data-k="${attr(`${c.title} ${c.keys} ${c.steps.map((s) => s.h).join(" ")}`)}">
      <span class="gi-pic" style="--px:${c.thumbX ?? (x + w / 2).toFixed(0)}%;--py:${((cy - top) / 2).toFixed(0)}%"><img src="${up}${IMG}${slug}-t.webp" alt="" width="780" height="400" loading="lazy"></span>
      <span class="gi-txt"><b>${num ? `${num}. ` : ""}${c.short}</b><i>${U.steps(c.steps.length - 1)}</i></span>
    </a>`;
};
writeFileSync(resolve(LAND, sub, "guide/index.html"), page({
  base: sub && `<base href="/${sub}/guide/">`, // адреса /en/guide без риски в кінці
  title: U.iTitle, desc: U.iDesc, url: "", back: [U.help, "../help"], scripts: "guide-index.js",
  body: `<div class="gi-head">
  <h1>${U.h1}</h1>
  <p>${U.lead}</p>
  <div class="gi-find"><input type="search" id="q" placeholder="${U.ph}" aria-label="${U.find}" autocomplete="off" enterkeyhint="search"></div>
</div>
<p class="gi-none" role="status" hidden>${U.none} <a href="../help">${U.noneA}</a>.</p>
${GROUPS.map((g) => `<section class="gi-group" id="${g.id}">
  <h2>${g.t}</h2><p>${g.p}</p>
  <div class="gi-cards n${g.cards.length}">
${g.cards.map((s, i) => card(s, g.id === "start" ? i + 1 : 0)).join("\n")}
  </div>
</section>`).join("\n")}
<section class="gi-group" id="more">
  <h2>${U.helpT}</h2><p>${U.helpP}</p>
  <div class="gi-list">
${U.helpList.map(([u, t, p, k]) => `    <a href="../help#${u}" data-k="${attr(`${t} ${p} ${k}`)}"><b>${t}</b><span>${p}</span></a>`).join("\n")}
  </div>
</section>
<section class="g-more">
${DEMO}
</section>
${langs("")}`,
}));
console.log(lang, "сторінок:", Object.keys(CARDS).length + 1);
}
LANGS.forEach(build);
