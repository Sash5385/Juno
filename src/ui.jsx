// ═══════════════════════════════════════════════════════════════
// Juno · Shared UI design system
// Single source of truth for windows: panels, modals, fields, buttons.
// Panel look = gradient SURF_HI→SURFACE. Coffee-correct via glow/shade/ink.
// ═══════════════════════════════════════════════════════════════
import { useState, useEffect, useRef, useContext } from "react";
import { createPortal } from "react-dom";
import PhoneField from "./PhoneField.jsx";
import { MetalIcon } from "./MetalIcon";
import { ThemeContext } from "./theme.js";

// ── useBackClose: Android/PWA back gesture closes an open modal/sheet
//    instead of navigating away from the app ─────────────────────
// Стек відкритих вікон: Escape на клавіатурі закриває лише верхнє (як системна «назад»)
const escStack = [];
// Запис історії щойно закритого вікна: якщо в ту ж мить відкрилось інше (форма → підтвердження видалення), воно забирає
// цей запис собі. Інакше history.back() від першого вікна спрацював би вже після відкриття другого й закрив би його.
let freeEntry = null;
export function useBackClose(active, onClose) {
  const pushedRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return undefined;
    const key = {};
    escStack.push(key);
    const onKey = (e) => {
      if (e.key !== "Escape" || escStack[escStack.length - 1] !== key) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = escStack.indexOf(key);
      if (i >= 0) escStack.splice(i, 1);
    };
  }, [active]);
  useEffect(() => {
    if (!active) return;
    // власна позначка запису в історії: закриваємо/відкочуємо лише СВІЙ запис, а глибину вкладок (ui4Tab) зберігаємо
    const id = Math.random().toString(36).slice(2);
    const st = { ui4Modal: id, ui4Tab: window.history.state?.ui4Tab };
    if (freeEntry && window.history.state?.ui4Modal === freeEntry) window.history.replaceState(st, "");
    else window.history.pushState(st, "");
    freeEntry = null;
    pushedRef.current = true;
    const onPop = () => {
      if (window.history.state?.ui4Modal === id) return; // наш запис ще на місці — «назад» стосувалась іншого вікна
      pushedRef.current = false;
      onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (pushedRef.current) {
        pushedRef.current = false;
        // відкочуємо лише якщо наш запис нагорі (інакше, напр. після переходу на іншу вкладку, зняли б чужий крок)
        if (window.history.state?.ui4Modal !== id) return;
        freeEntry = id;
        queueMicrotask(() => {
          if (freeEntry !== id) return;
          freeEntry = null;
          if (window.history.state?.ui4Modal === id) window.history.back();
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}

// ── design tokens ──────────────────────────────────────────────
export const RADIUS = { pill: 7, chip: 8, control: 10, avatar: 10, card: 14, button: 14, modal: 24 };
export const PAD    = { card: "12px 14px", control: "10px 14px", button: "13px", tile: "10px 8px", sheet: "20px 18px 36px", popup: "20px" };
export const SCRIM  = 0.75; // modal dimmer opacity (warm-brown on coffee)

// theme-derived effect helpers (light specular / dark shadow / contrast ink)
export function useFX() {
  const { GLOW, SHADE, INK } = useContext(ThemeContext);
  return {
    glow:  a => `rgba(${GLOW},${a})`,
    shade: a => `rgba(${SHADE},${a})`,
    ink:   a => `rgba(${INK},${a})`,
  };
}
export const panel = (SURF_HI, SURFACE) => `linear-gradient(155deg,${SURF_HI},${SURFACE})`;
export const softA = (c, a) => `color-mix(in srgb, ${c} ${Math.round(a*100)}%, transparent)`;

// ── shared global CSS (animations, scrollbar) ──────────
export function UICss() {
  const { GLOW, SHADE, BORDER, SURF_LO, GREEN, BTN_GRAD } = useContext(ThemeContext);
  return <style>{`
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
::-webkit-scrollbar{width:6px;height:6px}
::-webkit-scrollbar-thumb{background:${BORDER};border-radius:3px}
::-webkit-scrollbar-track{background:transparent}
.ui-toggle{width:46px;height:26px;border-radius:13px;cursor:pointer;position:relative;transition:background .2s;background:${SURF_LO};box-shadow:inset 2px 2px 5px rgba(${SHADE},0.4);flex-shrink:0}
.ui-toggle.on{background:${BTN_GRAD || `linear-gradient(165deg,${GREEN},color-mix(in srgb,${GREEN} 70%,#000))`}}
.ui-toggle-thumb{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:10px;background:linear-gradient(135deg,#fff,#ccc);transition:left .2s;box-shadow:-1px 2px 4px rgba(${SHADE},0.3)}
.ui-toggle.on .ui-toggle-thumb{left:23px}
.drag-item{transition:transform .12s,box-shadow .12s;touch-action:none}
.drag-item.dragging{opacity:.85;box-shadow:0 16px 40px rgba(${SHADE},0.6);z-index:50;transform:scale(1.01)}
@keyframes fade-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.fade-in{animation:fade-in .18s ease both}
@keyframes modal-sheet-in{from{opacity:0;transform:translateY(100%)}to{opacity:1;transform:translateY(0)}}
@keyframes modal-pop-in{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
.modal-sheet-in{animation:modal-sheet-in .38s cubic-bezier(0.34,1.56,0.64,1) both}
.modal-pop-in{animation:modal-pop-in .18s ease both}
.modal-footer>*{flex:1}

`}</style>;
}

// ── Card: the canonical panel (gradient) ───────────────────────
export function Card({ children, style = {}, onClick, inset = false, className }) {
  const { SURF_HI, SURFACE, BG_DEEP, BORDER, SO, SI } = useContext(ThemeContext);
  return (
    <div onClick={onClick} className={className} style={{
      background: inset ? BG_DEEP : panel(SURF_HI, SURFACE),
      borderRadius: RADIUS.card,
      border: `1px solid ${BORDER}`,
      boxShadow: inset ? SI : SO,
      overflow: "hidden",
      ...style,
    }}>{children}</div>
  );
}


// on/off switch (uses .ui-toggle from UICss)
export function Toggle({ on, onChange }) {
  return <div className={`ui-toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}><div className="ui-toggle-thumb" /></div>;
}

// small status/label badge
export function Pill({ label, color, bg, style = {} }) {
  return <span style={{ display: "inline-flex", alignItems: "center", padding: "3px 10px", borderRadius: RADIUS.chip, fontSize: 11, fontWeight: 700, color, background: bg, whiteSpace: "nowrap", ...style }}>{label}</span>;
}

// ── SectionTitle: row heading ──────────────────────────────────
export function SectionTitle({ children, right, style = {} }) {
  const { TEXT } = useContext(ThemeContext);
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, ...style }}>
      <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: -0.2, color: TEXT }}>{children}</div>
      {right}
    </div>
  );
}

// ── Section: collapsible panel ─────────────────────────────────
export function Section({ title, icon, children, right, defaultOpen = false }) {
  const { SURF_HI, SURFACE, SURF_LO, BORDER, TEXT, FAINT, SO } = useContext(ThemeContext);
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ background: panel(SURF_HI, SURFACE), borderRadius: RADIUS.card, overflow: "hidden", boxShadow: SO, border: `1px solid ${BORDER}` }}>
      <div onClick={() => setOpen(v => !v)} style={{ display: "flex", alignItems: "center", gap: 10, padding: PAD.card, cursor: "pointer", userSelect: "none" }}>
        {icon != null && (
          <div style={{ width: 32, height: 32, borderRadius: RADIUS.control, flexShrink: 0, background: `linear-gradient(145deg,${SURF_HI},${SURF_LO})`, boxShadow: SO, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>{icon}</div>
        )}
        <span style={{ flex: 1, fontSize: 13, fontWeight: 800, color: TEXT }}>{title}</span>
        {right}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={FAINT} strokeWidth="2.2" strokeLinecap="round"
          style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s", flexShrink: 0 }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </div>
      {open && <div style={{ borderTop: `1px solid ${BORDER}`, padding: PAD.card }}>{children}</div>}
    </div>
  );
}

// ── Field: labelled input / textarea ───────────────────────────
export function Field({ label, value, onChange, placeholder, type = "text", textarea = false, rows = 3, style = {} }) {
  const { BG_DEEP, BORDER, TEXT, FAINT } = useContext(ThemeContext);
  const base = { width: "100%", background: BG_DEEP, border: `1px solid ${BORDER}`, borderRadius: RADIUS.control, padding: PAD.control, color: TEXT, fontSize: 16, outline: "none", boxSizing: "border-box", fontFamily: "inherit" };
  return (
    <div style={{ marginBottom: 12, ...style }}>
      {label && <div style={{ fontSize: 11, color: FAINT, letterSpacing: 1, marginBottom: 5 }}>{label.toUpperCase()}</div>}
      {textarea
        ? <textarea value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} rows={rows} style={{ ...base, resize: "vertical" }} />
        : type === "tel" ? <PhoneField value={value} onChange={onChange} placeholder={placeholder} inputStyle={base} /> : <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} style={base} />}
    </div>
  );
}

// ── Chip: selectable colour chip ───────────────────────────────
export function Chip({ active, color, onClick, children, style = {} }) {
  const { SURF_HI, SURFACE, DIM, SO, CHIP_R } = useContext(ThemeContext);
  return (
    <button onClick={onClick} style={{
      padding: "7px 12px", borderRadius: CHIP_R ?? RADIUS.chip + 1, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700, fontFamily: "inherit",
      display: "inline-flex", alignItems: "center", justifyContent: "center", textAlign: "center", lineHeight: 1.25,
      background: active ? `linear-gradient(145deg,${color}55,${color}22)` : `linear-gradient(145deg,${SURF_HI},${SURFACE})`,
      color: active ? `color-mix(in srgb,${color} 60%,#fff)` : DIM, boxShadow: SO, ...style,
    }}>{children}</button>
  );
}

// ── Btn: primary (accent) / ghost / danger / dashed ──────────────────────────────
export function Btn({ children, onClick, variant = "primary", accent, disabled = false, flex, style = {}, "aria-label": ariaLabel }) {
  const { SURF_HI, SURFACE, DIM, FAINT, ACCENT, RED, SO, BTN_R, BTN_GRAD, BTN_TX, BTN_SH } = useContext(ThemeContext);
  const { glow } = useFX();
  const c = accent || ACCENT;
  const base = { border: "none", cursor: disabled ? "default" : "pointer", borderRadius: BTN_R ?? RADIUS.button, padding: PAD.button, fontSize: 13, fontWeight: 700, fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, ...(flex != null ? { flex } : {}), ...style };
  if (variant === "danger") {
    return (
      <button aria-label={ariaLabel} onClick={disabled ? undefined : onClick} style={{ ...base, opacity: disabled ? 0.5 : 1,
        background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.35)", color: RED,
      }}>{children}</button>
    );
  }
  if (variant === "dashed") {
    return (
      <button aria-label={ariaLabel} onClick={disabled ? undefined : onClick} style={{ ...base, opacity: disabled ? 0.5 : 1,
        background: "transparent", border: `1px dashed ${c}88`, color: c,
      }}>{children}</button>
    );
  }
  if (variant === "primary" && !disabled) {
    return (
      <button aria-label={ariaLabel} onClick={onClick} style={{ ...base,
        background: BTN_GRAD && !accent ? BTN_GRAD : `linear-gradient(165deg,${c},color-mix(in srgb,${c} 65%,#000))`,
        color: BTN_GRAD && !accent ? BTN_TX : "#fff", boxShadow: BTN_SH && !accent ? BTN_SH : `0 4px 14px ${softA(c, 0.4)},inset 1px 1px 0 ${glow(0.2)}`,
      }}>{children}</button>
    );
  }
  return (
    <button aria-label={ariaLabel} onClick={disabled ? undefined : onClick} style={{ ...base,
      background: `linear-gradient(145deg,${SURF_HI},${SURFACE})`, color: disabled ? FAINT : DIM, boxShadow: SO,
    }}>{children}</button>
  );
}

// ── StatTile: small inset metric ───────────────────────────────
export function StatTile({ value, label, color }) {
  const { BG_DEEP, FAINT, SI } = useContext(ThemeContext);
  return (
    <div style={{ background: BG_DEEP, borderRadius: RADIUS.control, boxShadow: SI, padding: PAD.tile, textAlign: "center" }}>
      <div style={{ fontSize: 18, fontWeight: 900, color }}>{value}</div>
      <div style={{ fontSize: 11, color: FAINT, marginTop: 2, letterSpacing: 0.5 }}>{(label || "").toUpperCase()}</div>
    </div>
  );
}

// ── Modal: adaptive width, sheet or centered ───────────────────
// size: "sm"|"md"|"lg" or a number (px). sheet=true → bottom sheet.
// icon: optional emoji shown in header icon box.
export function Modal({ open, onClose, children, size = "md", sheet = true, title, subtitle, icon, grabber = true, pad = true, footer, maxH, cols = false, z = 200 }) {
  const { SURF_HI, SURFACE, BG, TEXT, FAINT, BORDER, SHEET, MODAL_R, RED } = useContext(ThemeContext);
  const { shade, ink } = useFX();
  useBackClose(open, onClose);
  if (!open) return null;
  const W = typeof size === "number" ? size : ({ sm: 380, md: 460, lg: 560 }[size] ?? size);
  const bodyPad = !pad ? 0 : footer ? "14px 20px" : sheet ? "14px 20px 28px" : "14px 20px 16px";
  const containerStyle = sheet
    ? { width: "100%", margin: "0 auto", background: SHEET || `linear-gradient(180deg,${SURFACE},${BG})`, borderRadius: `${MODAL_R ?? RADIUS.modal}px ${MODAL_R ?? RADIUS.modal}px 0 0`, overflow: "hidden", display: "flex", flexDirection: "column", maxHeight: maxH || "min(92vh, calc(100dvh - 48px - env(safe-area-inset-top, 0px)))" }
    : { maxWidth: W, width: "100%", margin: "0 16px", background: SHEET || panel(SURF_HI, SURFACE), borderRadius: MODAL_R ?? RADIUS.modal, overflow: "hidden", boxShadow: `0 20px 60px ${shade(0.6)}`, display: "flex", flexDirection: "column", maxHeight: maxH || "88vh" };
  // Портал у body: вікно не обрізається батьківськими контейнерами (колонки .win-cols, transform, overflow)
  return createPortal(
    <div onClick={onClose} className={sheet ? "pc-center-scrim" : undefined} style={{ position: "fixed", inset: 0, zIndex: z, background: shade(SCRIM), backdropFilter: "blur(8px)", display: "flex", alignItems: sheet ? "flex-end" : "center", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} className={sheet ? "modal-sheet-in pc-center-box" : "modal-pop-in"} style={sheet ? { ...containerStyle, "--pcw": (cols || size === "lg" || W > 560) ? "1040px" : "620px" } : containerStyle}>
        {sheet && grabber && <div className="modal-grabber" style={{ width: 36, height: 4, borderRadius: 2, background: ink(0.18), margin: "10px auto 0", flexShrink: 0 }} />}
        {title && (
          <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, padding: "14px 56px 12px", borderBottom: `1px solid ${BORDER}`, flexShrink: 0, textAlign: "center" }}>
            {icon && <div style={{ width: 38, height: 38, borderRadius: 10, background: ink(0.07), display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>{icon}</div>}
            <div style={{ fontSize: 16, fontWeight: 700, color: TEXT, textWrap: "balance" }}>{title}</div>
            {subtitle && <div style={{ fontSize: 12, color: FAINT, marginTop: -3 }}>{subtitle}</div>}
            <div onClick={onClose} role="button" aria-label="Закрити" style={{ position: "absolute", top: 8, right: 10, width: 40, height: 40, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, userSelect: "none" }}><MetalIcon name="cross" size={32}/></div>
          </div>
        )}
        <div style={{ flex: 1, overflowY: "auto", padding: bodyPad }}>
          {cols ? <div className="win-cols">{children}</div> : children}
        </div>
        {footer && (
          <div className="modal-footer" style={{ padding: "10px 20px 16px", borderTop: `1px solid ${BORDER}`, display: "flex", gap: 8, flexShrink: 0 }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  , document.body);
}

// ── ModalSection: labelled block inside a Modal ─────────────────
export function ModalSection({ label, children, first = false }) {
  const { BORDER, FAINT } = useContext(ThemeContext);
  return (
    <div>
      {!first && <div style={{ height: 1, background: BORDER, margin: "12px 0" }} />}
      {label && <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", color: FAINT, marginBottom: 8, textTransform: "uppercase" }}>{label}</div>}
      {children}
    </div>
  );
}

// Рядок чипів із горизонтальним скролом: з країв — градієнтне затемнення й стрілки ‹ › (видно, що є ще розділи), активний чип підсувається в зону видимості
export function ScrollChips({ children, activeKey, fade, style }) {
  const { BG, BORDER, TEXT, SURF_HI } = useContext(ThemeContext);
  const ref = useRef(null);
  const [edge, setEdge] = useState({ l: false, r: false, x: 0 }); // змінюється при скролі → перемальовує крапки
  const upd = () => {
    const el = ref.current; if (!el) return;
    setEdge({ l: el.scrollLeft > 4, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 4, x: Math.round(el.scrollLeft / 8) });
  };
  useEffect(() => {
    upd();
    const el = ref.current; if (!el) return undefined;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(upd) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current; const a = el?.querySelector("[data-active='1']");
    if (!el || !a) return;
    const left = a.offsetLeft - 40, right = a.offsetLeft + a.offsetWidth + 40;
    if (left < el.scrollLeft) el.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
    else if (right > el.scrollLeft + el.clientWidth) el.scrollTo({ left: right - el.clientWidth, behavior: "smooth" });
  }, [activeKey]);
  // Крапки-індикатори замість стрілок: кількість «сторінок» = scrollWidth / clientWidth
  const el0 = ref.current;
  const pages = el0 && el0.clientWidth ? Math.ceil(el0.scrollWidth / el0.clientWidth - 0.05) : 1;
  const cur = el0 && pages > 1 ? Math.min(pages - 1, Math.round(el0.scrollLeft / Math.max(1, (el0.scrollWidth - el0.clientWidth) / (pages - 1)))) : 0;
  const toPage = (i) => { const el = ref.current; if (el) el.scrollTo({ left: i * (el.scrollWidth - el.clientWidth) / Math.max(1, pages - 1), behavior: "smooth" }); };
  return (
    <div style={{position:"relative",flexShrink:0}}>
      <div ref={ref} onScroll={upd} style={{display:"flex",gap:6,overflowX:"auto",scrollbarWidth:"none",padding:"12px 16px 24px",margin:"-12px -16px -16px",...style}}>{children}</div>
      {pages > 1 && (
        <div style={{display:"flex",justifyContent:"center",gap:2,marginTop:2}}>
          {Array.from({length:pages}).map((_, i) => (
            <button key={i} aria-label={`Сторінка ${i+1}`} onClick={()=>toPage(i)} style={{border:"none",background:"none",padding:"9px 5px",cursor:"pointer"}}>
              <span style={{display:"block",height:6,width:i===cur?18:6,borderRadius:3,background:i===cur?"#60a5fa":BORDER,transition:"all .2s"}}/>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Hint: пояснювальний надпис на всю ширину в «бульбашці» з іконкою «i» (метал + глянець) ──
// tone="warn" — жовта «бульбашка» зі знаком «!» для попереджень
export function Hint({ children, style = {}, tone }) {
  const { DIM } = useContext(ThemeContext);
  const warn = tone === "warn";
  return (
    // Звичайна підказка — градієнтна рамка (блакитний → фіолетовий → рожевий), текст 13px по центру, компактні відступи; warn — жовта, як була
    <div style={{ width: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", borderRadius: 12,
      background: warn ? "rgba(245,158,11,0.12)" : "linear-gradient(rgba(22,28,40,.92),rgba(22,28,40,.92)) padding-box, linear-gradient(135deg,#7fb2ff,#b38cff,#ff9ec7) border-box",
      border: warn ? "1px solid rgba(245,158,11,0.38)" : "1px solid transparent", fontSize: 13, lineHeight: 1.35, color: warn ? DIM : "#c3cad6", textAlign: "center", ...style }}>
      <MetalIcon name={warn ? "warn" : "info"} size={18} square/>
      <div style={{ flex: 1, minWidth: 0, textWrap: "balance" }}>{children}</div>
      {!warn && <span aria-hidden="true" style={{ width: 18, flex: "none" }}/>/* противага іконці — текст точно по центру */}
    </div>
  );
}
