// Мови інструкції. uk — основа (cards.mjs); en/pl накладають свої тексти на ті самі кроки.
// Елементи в демо шукаємо за написами, тому для інших мов написи в селекторах перекладаються тим самим словником, що й застосунок.
import { readFileSync } from "node:fs";
import * as uk from "./cards.mjs";
import * as en from "./cards.en.mjs";
import * as pl from "./cards.pl.mjs";
const DICT = JSON.parse(readFileSync(new URL("../../src/i18n/dict.json", import.meta.url), "utf8"));
// Написи, яких у словнику немає окремим рядком (складені, частини підказок у полях, імена з демо)
const EXTRA = {
  "Закрити": ["Close day", "Zamknij dzień"], "Особиста": ["Personal", "Wydarzenie"], "Назва послуги": ["Service name", "Nazwa usługi"], "Наприклад: Лікар": ["For example: Doctor", "Na przykład: Lekarz"],
  "Софія Ткаченко": ["Sophie Turner", "Zofia Tkacz"], "Стандарт 1 година": ["Standard 1 h", "Standard 1 godz."], "Скопійовано": ["Copied", "Skopiowano"],
  "За 1 годину до запису": ["1 h before booking", "1 godz. przed wizytą"], "За 3 години до запису": ["3 h before booking", "3 godz. przed wizytą"], "години": ["h", "godz."],
  "Повторити": ["Repeat", "Powtórz"], "Календар": ["Calendar", "Kalendarz"],
};
const SETS = { en, pl };
export const LANGS = ["uk", "en", "pl"];
export const ui = (l) => SETS[l]?.UI;

// Кожен український шматок у рядку (селектор, напис, код функції) → напис мовою l
export function tr(l, s) {
  const i = l === "en" ? 0 : 1, set = SETS[l];
  return !set || s == null ? s : s.replace(/(?:\d{2}\s|\+ |За \d )?[А-Яа-яІіЇїЄєҐґ][А-Яа-яІіЇїЄєҐґ'’: 0-9.%]*(?<![ '])/g, (m) => {
    const v = set.TYPE[m] ?? EXTRA[m]?.[i] ?? DICT[m]?.[l];
    if (!v) throw new Error(`${l}: немає перекладу напису «${m}»`);
    return v;
  });
}

export function cards(l) {
  const set = SETS[l];
  if (!set) return uk.CARDS;
  return Object.fromEntries(Object.entries(uk.CARDS).map(([slug, c]) => {
    const t = set.CARDS[slug];
    if (!t || t.steps.length !== c.steps.length || t.tips.length !== c.tips.length || t.faq.length !== c.faq.length) throw new Error(`${l}/${slug}: кроків, порад чи відповідей не стільки, як в українській картці`);
    const loc = (s) => ({ ...s, css: tr(l, s.css), text: tr(l, s.text), fn: s.el && tr(l, s.el.toString()), type: s.type && (set.TYPE[s.type] ?? s.type) });
    return [slug, { ...c, ...t, pre: c.pre?.map((s) => ({ ...loc(s), type: s.type })), steps: c.steps.map((s, i) => ({ ...loc(s), h: t.steps[i][0], p: t.steps[i][1] })) }];
  }));
}
export const groups = (l) => uk.GROUPS.map((g) => (SETS[l] ? { ...g, t: SETS[l].GROUPS[g.id][0], p: SETS[l].GROUPS[g.id][1] } : g));

// Назви кнопок у лапках мають бути справжніми написами застосунку
export function checkQuotes(l) {
  const own = new Set(Object.values(DICT).map((v) => v[l])), ok = { en: ["+", "3 days", "Close day", "Copy Mon for all working days"], pl: ["+", "3 dni", "Zamknij dzień", "Kopiuj Pn na wszystkie dni robocze", "Ustawieniach", "VIP"] }[l];
  ok.push("VIP");
  const bad = [...JSON.stringify(SETS[l].CARDS).matchAll(l === "en" ? /“([^”]+)”/g : /„([^”]+)”/g)].map((m) => m[1]).filter((q) => !own.has(q) && !ok.includes(q));
  if (bad.length) throw new Error(`${l}: таких написів у застосунку немає: ${[...new Set(bad)].join(", ")}`);
}
