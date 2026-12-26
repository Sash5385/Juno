// Дрібні частини розкладу: віртуалізовані колонки, віяло дій над записом, панель оцінки заняття.
// Винесено з ScheduleView.jsx без змін логіки.
import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { ThemeContext } from "../../theme.js";

// Віртуалізовані колонки розкладу. Діапазон (vRange) живе ТУТ, а не в ScheduleView:
// зміна діапазону під час скролу перерендерює лише цей компонент, а не весь розклад.
// Елементи колонок кешуються в межах одного renderCol (його ідентичність змінюється
// на кожному рендері ScheduleView, тож будь-яка зміна даних/стану скидає кеш) — при
// скролі створюються лише НОВІ колонки, а вже відрендерені React пропускає цілком.
function VirtualCols({ vRangeRef, subRef, colW, nDays, renderCol }) {
  const [range, setRange] = useState(() => vRangeRef.current);
  useLayoutEffect(() => {
    subRef.current = setRange;
    const cur = vRangeRef.current;
    if (cur.s !== range.s || cur.e !== range.e) setRange({ s: cur.s, e: cur.e });
    return () => { if (subRef.current === setRange) subRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cacheRef = useRef(null);
  if (!cacheRef.current || cacheRef.current.fn !== renderCol) cacheRef.current = { fn: renderCol, map: new Map() };
  const map = cacheRef.current.map;
  const cols = [];
  for (let i = range.s; i <= range.e; i++) {
    let el = map.get(i);
    if (el === undefined) { el = renderCol(i); map.set(i, el); }
    cols.push(el);
  }
  if (map.size > cols.length + 8) {
    for (const k of Array.from(map.keys())) if (k < range.s || k > range.e) map.delete(k);
  }
  const stride = colW + 4;
  return (
    <>
      {range.s > 0 && <div style={{width:range.s*stride, flexShrink:0}}/>}
      {cols}
      {(nDays-1-range.e)>0 && <div style={{width:(nDays-1-range.e)*stride-4, flexShrink:0}}/>}
    </>
  );
}

// ── Віяла дій на картці запису (після довгого тапу) ───────────────────
// Нормалізація телефону до E.164 (лише цифри, без "+"); порожній рядок — якщо номера нема
const phoneDigits = (p) => {
  let d = String(p || "").replace(/\D/g, "");
  if (!d) return "";
  if (String(p).trim()[0] === "+") return d; // код країни вже вказано
  if (d.length === 10 && d[0] === "0") d = "38" + d;       // 0671234567 → 380671234567
  else if (d.length === 9) d = "380" + d;                  // 671234567 → 380671234567
  return d;
};
const FAN_R = 112, FAN_BTN = 44;
// Фірмові значки месенджерів (SVG), щоб одразу було видно, що це Viber / Telegram
const ICON_VIBER = (
  <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#fff" d="M11.4 2C7 2.1 3.2 3.4 2.9 9.1c-.2 3.6.4 6.3 2.4 7.9v3.3c0 .5.6.7.9.4l2.4-2.6c4.5.4 9.2-.2 10.6-3.9 1-2.7 1-5.6.3-8.1C18.4 2.6 14.6 1.9 11.4 2zm.1 1.5c2.7 0 5.8.5 6.6 3.1.6 2.1.6 4.6-.2 6.9-1.1 3-5.2 3.3-8.9 3l-.4-.1-1.6 1.7v-2.3l-.3-.2c-1.7-1.2-2.2-3.4-2-6.5.2-4.6 3.2-5.5 6.8-5.6z"/>
    <path fill="#fff" d="M8.6 6.3c.3 0 .5.2.7.5l.8 1.3c.2.4.1.8-.2 1l-.5.4c-.2.2-.2.4-.1.7.6 1.4 1.6 2.4 3 3 .3.1.5.1.7-.1l.4-.5c.3-.3.7-.4 1-.2l1.3.8c.3.2.5.5.4.8-.1.9-.9 1.6-1.8 1.5-3-.3-6.3-3.5-6.6-6.6-.1-.9.6-1.7 1.4-1.8z"/>
  </svg>
);
const ICON_TG = (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#fff" d="M4.3 11.4l13.9-5.4c.7-.2 1.2.2 1 1.2l-2.4 11.2c-.2.8-.7 1-1.3.6l-3.6-2.7-1.8 1.7c-.2.2-.4.4-.8.4l.3-3.7 6.7-6.1c.3-.3-.1-.4-.4-.2l-8.3 5.2-3.6-1.1c-.8-.2-.8-.8.2-1.1z"/>
  </svg>
);
// Віяло з круглих кнопок: портал у body (position:fixed) — не обрізається колонками/сусідніми картками
function ActionFan({ side, cx, cy, items, onClose }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    // тап поза віялом — закриває; скрол/ресайз — теж (координати fixed застаріють)
    const down = (e) => { if (!e.target.closest?.("[data-fan]")) onClose(); };
    const close = () => onClose();
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      cancelAnimationFrame(r);
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [onClose]);
  const vw = window.innerWidth, vh = window.innerHeight;
  const sy = cy < FAN_R + 50 ? 1 : -1;                      // біля верху екрана — розкриваємо вниз
  let sx = side === "r" ? -1 : 1;                           // праве — вліво, ліве — вправо
  if (sx < 0 && cx - FAN_R < 24) sx = 1;
  if (sx > 0 && cx + FAN_R > vw - 24) sx = -1;
  const n = items.length;
  return createPortal(
    <div data-fan="1" style={{ position:"fixed", left:0, top:0, width:0, height:0, zIndex:10050 }}>
      {items.map((it, i) => {
        const t = (n === 1 ? 0.5 : i / (n - 1)) * (Math.PI / 2);
        const x = Math.max(4, Math.min(vw - FAN_BTN - 4, cx + sx * FAN_R * Math.cos(t) - FAN_BTN / 2));
        const y = Math.max(4, Math.min(vh - FAN_BTN - 4, cy + sy * FAN_R * Math.sin(t) - FAN_BTN / 2));
        return (
          <button key={it.k} data-fan="1" disabled={!it.on} title={it.label} aria-label={it.label}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); e.preventDefault(); if (it.on) it.run(); }}
            style={{
              position:"fixed", left:x, top:y, width:FAN_BTN, height:FAN_BTN, borderRadius:"50%",
              border:"none", padding:0, fontSize:20, lineHeight:1, display:"flex", alignItems:"center", justifyContent:"center",
              background: it.on ? it.bg : "linear-gradient(145deg,#6b7280,#374151)",
              opacity: it.on ? 1 : 0.5, filter: it.on ? "none" : "grayscale(1)",
              boxShadow: "0 0 0 2px rgba(30,30,40,0.85), 0 4px 12px rgba(0,0,0,0.45)",
              cursor: it.on ? "pointer" : "default", touchAction:"manipulation",
              transform: shown ? "translate(0,0) scale(1)" : `translate(${cx - FAN_BTN/2 - x}px,${cy - FAN_BTN/2 - y}px) scale(0.2)`,
              transition: `transform .22s cubic-bezier(.2,.9,.3,1.2) ${i * 28}ms, opacity .15s`,
            }}>{it.icon}</button>
        );
      })}
    </div>, document.body);
}
// Міні-панель «Оцінка уроку»: 5 зірок + коментар. Нотатку можна зберегти й без зірок.
function LessonRatePanel({ b, cx, cy, title, onSave, onClose }) {
  const [stars, setStars] = useState(Number(b.lessonRating) || 0);
  const [note, setNote] = useState(b.lessonNote || "");
  const vw = window.innerWidth, vh = window.innerHeight;
  const w = Math.min(300, vw - 16);
  const left = Math.max(8, Math.min(vw - w - 8, cx - w / 2));
  const pos = cy > vh / 2 ? { bottom: Math.max(8, vh - cy + 20) } : { top: Math.min(vh - 260, cy + 20) };
  return createPortal(
    <div data-fan="1" onClick={e => { e.stopPropagation(); onClose(); }} onPointerDown={e => e.stopPropagation()}
      style={{ position:"fixed", inset:0, zIndex:10060 }}>
      <div onClick={e => e.stopPropagation()} style={{
        position:"absolute", left, width:w, boxSizing:"border-box", padding:12, borderRadius:16, ...pos,
        background:"rgba(28,28,40,0.97)", border:"1px solid rgba(255,255,255,0.14)", color:"#fff",
        boxShadow:"0 10px 30px rgba(0,0,0,0.55)",
      }}>
        <div style={{ fontSize:12, fontWeight:800, marginBottom:8, opacity:.85 }}>{title} · {b.name || b.studentName || ""}</div>
        <div style={{ display:"flex", gap:4, justifyContent:"center", marginBottom:8 }}>
          {[1,2,3,4,5].map(n => (
            <button key={n} onClick={() => setStars(s => s === n ? 0 : n)} aria-label={String(n)} style={{
              background:"none", border:"none", padding:2, fontSize:30, lineHeight:1, cursor:"pointer",
              color: n <= stars ? "#fbbf24" : "rgba(255,255,255,0.28)",
            }}>★</button>
          ))}
        </div>
        <textarea value={note} maxLength={500} rows={3} onChange={e => setNote(e.target.value)}
          placeholder={"Коментар до уроку (бачить клієнт)"} style={{
            width:"100%", boxSizing:"border-box", resize:"none", borderRadius:10, padding:8, fontSize:16,
            background:"rgba(0,0,0,0.35)", color:"#fff", border:"1px solid rgba(255,255,255,0.14)", fontFamily:"inherit", outline:"none",
          }}/>
        <button onClick={() => onSave(stars || null, note.trim().slice(0, 500))} style={{
          marginTop:8, width:"100%", padding:"9px 0", borderRadius:10, border:"none", cursor:"pointer",
          background:"linear-gradient(145deg,#fbbf24,#d97706)", color:"#1f1300", fontWeight:800, fontSize:13, fontFamily:"inherit",
        }}>{"Зберегти"}</button>
      </div>
    </div>, document.body);
}

export { VirtualCols, phoneDigits, ICON_VIBER, ICON_TG, ActionFan, LessonRatePanel };
