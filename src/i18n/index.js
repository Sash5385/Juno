import { cur } from "../currency"
// Локалізація клієнта: uk (основна), en, pl, de, es, fr.
// Тексти в коді лишаються українськими; для іншої мови словник (dict.json: { "<uk>": { en, pl, … } }) підвантажується
// окремим чанком, а DOM перекладається на льоту (текст, placeholder/title/aria-label/alt, alert/confirm).
// Ключі з {0},{1} — шаблони для динамічних рядків.
export const LANGS = ['uk', 'en', 'pl', 'de', 'es', 'fr']
export const LANG_NAMES = { uk: 'Українська', en: 'English', pl: 'Polski', de: 'Deutsch', es: 'Español', fr: 'Français' }
const LOCALE = { uk: 'uk-UA', en: 'en-GB', pl: 'pl-PL', de: 'de-DE', es: 'es-ES', fr: 'fr-FR' }
import { toBaseAlts } from '../terms.js'
const CY = /[А-Яа-яІіЇїЄєҐґ]/
const UNIT = '(?:год(?:ин[аиу]?)?|хв(?:илин[аиу]?)?)'
// «{0} година», «{0} год {1} хв» — лише для чисел, інакше назва послуги «Індивідуальний 1 година» перекладалась наполовину
const DUR_KEY = new RegExp(`^\\{\\d+\\} ${UNIT}(?: \\{\\d+\\} ${UNIT})?$`)
const NAME_DUR = new RegExp(`^(.+?) (\\d+(?:[.,]\\d+)? ${UNIT}(?: \\d+ ${UNIT})?)$`)
const NUM = '([+−-]?\\d+(?:[.,:–-]\\d+)*)'
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt']

export function detectLang() {
  try {
    const q = new URLSearchParams(location.search).get('lang')
    if (q && LANGS.includes(q)) { localStorage.setItem('dp_lang', q); return q } // запам'ятати: редірект/перезавантаження губить ?lang
    const s = localStorage.getItem('dp_lang')
    if (s && LANGS.includes(s)) return s
  } catch { /* сховище недоступне */ }
  let n = ((navigator.languages && navigator.languages[0]) || navigator.language || 'uk').slice(0, 2).toLowerCase()
  if (n === 'ru') n = 'uk'
  return LANGS.includes(n) ? n : 'en'
}
let lang = 'uk'
export const getLang = () => lang
// Локаль для дат (toLocaleDateString): «8 березня 2028 р.» словник цілком не перекладає
const DATE_LOC = { uk: 'uk-UA', en: 'en-GB', pl: 'pl-PL', de: 'de-DE', es: 'es-ES', fr: 'fr-FR' }
export const dateLoc = () => DATE_LOC[lang] || 'uk-UA'
export function setLang(l) {
  if (!LANGS.includes(l)) return
  try { localStorage.setItem('dp_lang', l) } catch { /* ігноруємо */ }
  // ?lang= в адресі має пріоритет над збереженим вибором — прибираємо його, інакше після reload мова не зміниться
  try {
    const u = new URL(location.href)
    if (u.searchParams.has('lang')) { u.searchParams.delete('lang'); location.replace(u.href); return }
  } catch { /* ігноруємо */ }
  location.reload()
}

let exact = new Map()
let lower = new Map()
let patterns = []
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function build(dict, l) {
  exact = new Map(); lower = new Map(); patterns = []
  for (const [k, v] of Object.entries(dict)) {
    const t = v && v[l]
    if (!t) continue
    if (/\{\d+\}/.test(k)) {
      // «{0}г» (години) — лише для числа, інакше «Олег» → «Олеh»
      const cap = DUR_KEY.test(k) ? NUM : /^\{\d+\}[^\s{]{1,3}$/.test(k) ? '(\\d+(?:[.,]\\d+)?)' : '(.+?)'
      const re = new RegExp('^' + esc(k).replace(/\\\{\d+\\\}/g, cap) + '$')
      patterns.push({ re, t, n: k.length })
    } else { exact.set(k, t); const lk = k.toLowerCase(); if (!lower.has(lk)) lower.set(lk, t) }
  }
  patterns.sort((a, b) => b.n - a.n)
}

const MONTHS = /(\d{1,2}) (січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня)(?![а-яіїєґ])/g
export function tr(text) {
  if (lang === 'uk' || !text || !CY.test(text)) return text
  // Валюта майстра: словник містить «₴» — шукаємо з ₴ і повертаємо поточний символ
  const cs = cur()
  if (cs !== '₴' && text.includes(cs)) {
    // лише окремий символ, а не літери всередині слова («ден» у «день», «сом» у «сомелье»)
    const re = new RegExp('(^|[^\\p{L}])' + esc(cs) + '(?!\\p{L})', 'gu')
    return trRaw(text.replace(re, (m, p) => p + '₴')).split('₴').join(cs)
  }
  return trRaw(text)
}

// англійською дріб — з крапкою: «1.5 h»
const num = (s) => (lang === 'en' ? s.replace(/^(\d+),(\d+)$/, '$1.$2') : s)
function trRaw(text) {
  const lead = text.match(/^\s*/)[0], tail = text.match(/\s*$/)[0]
  const core = text.trim().replace(/\s+/g, ' ')
  const e = exact.get(core)
  if (e !== undefined) return lead + e + tail
  for (const p of patterns) {
    const m = core.match(p.re)
    if (m) return lead + p.t.replace(/\{(\d+)\}/g, (_, i) => tr(num(m[+i + 1] ?? ''))) + tail
  }
  // регістр: «ОЧІКУЮТЬ» (верхній, через CSS/toUpperCase) і «очікують» (нижній) беруть переклад «Очікують»
  const lc = lower.get(core.toLowerCase())
  if (lc !== undefined) {
    const up = core === core.toUpperCase() && core !== core.toLowerCase()
    return lead + (up ? lc.toUpperCase() : lc) + tail
  }
  // «· Стандарт 1 година» — роздільник на початку рядка
  if (core.startsWith('· ')) { const r = tr(core.slice(2)); if (r !== core.slice(2)) return lead + '· ' + r + tail }
  // «Індивідуальний 1 година» → назва послуги + тривалість; невідома назва — лишаємо рядок цілим
  const nd = core.match(NAME_DUR)
  if (nd) { const a = tr(nd[1]); return a !== nd[1] || !CY.test(nd[1]) ? lead + a + ' ' + tr(nd[2]) + tail : text }
  // «5 записів» → число + перекладене слово
  const nm = core.match(/^([+\-−]?\d+(?:[.,]\d+)?)\s+(.+)$/)
  if (nm) { const r = exact.get(nm[2]); if (r !== undefined) return lead + nm[1] + ' ' + r + tail }
  // складений рядок «25 грудня · 10:00 · 1 година» — перекладаємо частини окремо
  if (core.includes(' · ')) {
    const r = core.split(' · ').map(x => tr(x)).join(' · ')
    if (r !== core) return lead + r + tail
  }
  // дата всередині рядка: «Saturday, 26 грудня»
  const md = core.replace(MONTHS, (_, n, m) => `${n} ${exact.get(m) ?? m}`)
  if (md !== core) return lead + md + tail
  // текст міг пройти підміну напряму («запис»→«сеанс»): повертаємо до універсальних слів і шукаємо знову
  for (const bt of toBaseAlts(text)) { if (bt !== text) { const r = tr(bt); if (r !== bt) return r } }
  return text
}

function walk(root) {
  if (root.nodeType === 3) { fixText(root); return }
  if (root.nodeType !== 1) return
  if (root.closest && root.closest('[data-no-i18n]')) return
  const tag = root.tagName
  if (tag === 'SCRIPT' || tag === 'STYLE') return
  fixAttrs(root)
  for (let n = root.firstChild; n; n = n.nextSibling) walk(n)
}
function fixText(n) {
  const p = n.parentNode
  if (!p || (p.closest && p.closest('[data-no-i18n]'))) return
  const v = n.nodeValue
  if (!CY.test(v)) return
  // підпис меню: коротший переклад із ключа «… (меню)», щоб уміщався у вузьку вкладку
  const t = (p.hasAttribute && p.hasAttribute('data-menu') && exact.get(v.trim() + ' (меню)')) || tr(v)
  if (t !== v) n.nodeValue = t
}
function fixAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v && CY.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t) }
  }
}

let mo = null
function start() {
  walk(document.body)
  document.title = tr(document.title)
  mo = new MutationObserver((recs) => {
    mo.disconnect()
    for (const r of recs) {
      if (r.type === 'characterData') fixText(r.target)
      else if (r.type === 'attributes') fixAttrs(r.target)
      else r.addedNodes.forEach(walk)
    }
    document.title = tr(document.title)
    mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  })
  mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}

// Окремий чанк на мову (див. i18nDictSplit у vite.config.js)
const DICT = {
  en: () => import('virtual:i18n-dict/en'),
  pl: () => import('virtual:i18n-dict/pl'),
  de: () => import('virtual:i18n-dict/de'),
  es: () => import('virtual:i18n-dict/es'),
  fr: () => import('virtual:i18n-dict/fr'),
}

export async function initI18n() {
  lang = detectLang()
  document.documentElement.lang = lang
  if (lang === 'uk') return
  // дати й час — мовою інтерфейсу
  const loc = LOCALE[lang]
  for (const fn of ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString']) {
    const orig = Date.prototype[fn]
    Date.prototype[fn] = function (l, o) { return orig.call(this, typeof l === 'string' && /^uk/.test(l) ? loc : l, o) }
  }
  const nAlert = window.alert, nConfirm = window.confirm
  window.alert = (m) => nAlert.call(window, tr(String(m)))
  window.confirm = (m) => nConfirm.call(window, tr(String(m)))
  try {
    const mod = await DICT[lang]()
    build(mod.default || mod, lang)
  } catch { return }
  const go = () => start()
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go)
}
