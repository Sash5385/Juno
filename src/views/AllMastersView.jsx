import { useState, useEffect, useLayoutEffect, useRef, useContext, useMemo, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { MetalIcon } from "../MetalIcon";
import { ThemeContext } from "../theme.js";
import { masterOf } from "../workspace";
import { onValue } from "firebase/database";
import { iRef } from "../firebase";
import { useAllCols, allColsEffective } from "../allCols";
import { makeGlobalCSS, computeBookingPrice, STUDENT_PALETTE } from "./admin/shared.jsx";
import { MANUAL_DEFAULT_COLOR } from "../studentColors";
import { money } from "../currency";
import { serviceColorOf } from "../svcPalette";
import { contentW } from "../allCols";
import { mergeMasterServices } from "../masterSettings";
import { dateLoc } from "../i18n";

const MonthCalendarSheet = lazy(() => import("./id4drive-admin-v5").then(m => ({ default: m.MonthCalendarSheet })));

// Огляд салону на день: колонка на кожного майстра, записи блоками за часом. Лише перегляд — тап по запису відкриває календар
// цього майстра (там усе редагується як завжди).
const AXIS_W = 40;
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const SKIP = new Set(["vip-slot", "personal"]);


const FORMER = "__former"; // записи майстрів, яких уже немає у складі, — окрема колонка, інакше вони просто зникали б з екрана

export default function AllMastersView({ bookings, staff: staffNow, settings, onPick, onViewStudent }) {
  const theme = useContext(ThemeContext);
  const { TEXT, DIM, FAINT, SURFACE, SURF_HI, SURF_LO, BORDER, ACCENT, GREEN, GLOW, SHADE, INK } = theme;
  // Поточний час (червона лінія), оновлюється щохвилини
  const [nowMin, setNowMin] = useState(() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); });
  useEffect(() => { const t = setInterval(() => { const n = new Date(); setNowMin(n.getHours() * 60 + n.getMinutes()); }, 60000); return () => clearInterval(t); }, []);
  const [date, setDate] = useState(() => new Date());
  // Кнопка «Календар» у верхній панелі (як в індивідуальному розкладі): три однакові металеві кнопки в ряд
  const [keyPortalEl, setKeyPortalEl] = useState(null);
  useEffect(() => { setKeyPortalEl(document.getElementById("topbar-key-portal")); }, []);
  const [calOpen, setCalOpen] = useState(false);
  // Колір, обраний у картці клієнта (studentColors/{uid}), має пріоритет над кольором майстра
  const [clientColors, setClientColors] = useState({});
  useEffect(() => onValue(iRef("studentColors"), (s) => setClientColors(s.val() || {})), []);
  // Розмір вікна: масштаб осі часу й ширина колонок залежать від кнопок «години / діб» зверху
  const [win, setWin] = useState(() => ({ w: contentW(), h: window.innerHeight }));
  useEffect(() => { const f = () => setWin({ w: contentW(), h: window.innerHeight }); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const day = ymd(date);
  const ownerIid = (staffNow.find((m) => m.owner) || {}).id;
  const [masterSet, setMasterSet] = useState({}); // власні ціни майстрів — як у їхніх календарях
  useEffect(() => onValue(iRef("master_settings"), (s) => setMasterSet(s.val() || {}), () => {}), []);
  const staff = useMemo(() => {
    const ids = new Set(staffNow.map((m) => m.id));
    const former = staffNow.length > 0 && bookings.some((b) => b.date === day && !SKIP.has(b.type) && b.type !== "block" && b.status !== "cancelled" && !ids.has(masterOf(b, ownerIid)));
    return former ? [...staffNow, { id: FORMER, name: "Колишній майстер", color: "#94a3b8" }] : staffNow;
  }, [staffNow, bookings, day, ownerIid]);
  const shift = (n) => { const d = new Date(date); d.setDate(d.getDate() + n); setDate(d); };

  const byMaster = useMemo(() => {
    const map = new Map(staff.map((m) => [m.id, []]));
    for (const b of bookings) {
      if (b.date !== day || SKIP.has(b.type)) continue;
      const list = map.get(masterOf(b, ownerIid)) || (b.type !== "block" && b.status !== "cancelled" && map.get(FORMER));
      if (list) list.push(b);
    }
    return map;
  }, [bookings, staff, day, ownerIid]);

  // Кольори карток — як в індивідуальному розкладі: обраний у картці клієнта → автоколір за порядком появи клієнта
  const autoColor = useMemo(() => {
    const first = new Map();
    for (const b of bookings) {
      if (b.type === "block" || SKIP.has(b.type)) continue;
      const k = b.userId || b.phone || b.name; if (!k) continue;
      const t = b.createdAt ?? 0;
      if (!first.has(k) || t < first.get(k)) first.set(k, t);
    }
    const keys = [...first.keys()].sort((a, c) => (first.get(a) - first.get(c)) || String(a).localeCompare(String(c)));
    const map = {}; keys.forEach((k, i) => { map[k] = STUDENT_PALETTE[i % STUDENT_PALETTE.length]; });
    return map;
  }, [bookings]);
  const colorOfB = (b) => (b.userId && clientColors[b.userId]) || (settings.autoStudentColors === false ? MANUAL_DEFAULT_COLOR : (autoColor[b.userId || b.phone || b.name || b.id] || STUDENT_PALETTE[0]));
  // № запису клієнта (накопичені години на момент запису) — кружечок зліва зверху, як в індивідуальному
  const visitNo = useMemo(() => {
    const by = {};
    for (const b of bookings) { if (b.type === "block" || SKIP.has(b.type) || !b.userId || b.status === "cancelled") continue; (by[b.userId] ||= []).push(b); }
    const map = {};
    Object.values(by).forEach((list) => { list.sort((a, c) => String(a.date).localeCompare(String(c.date)) || a.startMin - c.startMin); let sum = 0; for (const b of list) { sum += (b.durMin || 60) / 60; map[b.id] = Math.round(sum); } });
    return map;
  }, [bookings]);
  const services = settings.services || [];
  // «Авто» (не вибрано): у огляді салону — плоскі плитки кольору майстра (менше шуму, ніж 10+ кольорів клієнтів і глянець)
  const flat = !settings.tileStyle || settings.tileStyle === "auto" || settings.tileStyle === "flat";
  const colorMode = !settings.tileColor || settings.tileColor === "auto" ? "master" : settings.tileColor;
  // Обід того дня (як в індивідуальному: виняток дня → графік дня тижня → загальні налаштування)
  const lunch = (() => {
    const dow = (new Date(day + "T12:00:00").getDay() + 6) % 7;
    const ov = (settings.dateOverrides || []).find((o) => o?.date === day);
    const ws = (settings.weekSchedule || [])[dow] || {};
    return { enabled: ov?.lunchEnabled ?? ws.lunchEnabled ?? settings.lunchEnabled ?? true, start: (ov?.lunchStart ?? ws.lunchStart ?? settings.lunchStart ?? 12) * 60, end: (ov?.lunchEnd ?? ws.lunchEnd ?? settings.lunchEnd ?? 13) * 60 };
  })();

  // Вісь часу: години салону, розширені записами цього дня
  const all = [...byMaster.values()].flat();
  let from = Math.floor((Number(settings.workStart) || 9) * 60 / 60) * 60;
  let to = Math.ceil((Number(settings.workEnd) || 18) * 60 / 60) * 60;
  for (const b of all) { from = Math.min(from, Math.floor(b.startMin / 60) * 60); to = Math.max(to, Math.ceil((b.startMin + b.durMin) / 60) * 60); }
  to = Math.min(to, 24 * 60);
  const hours = Array.from({ length: Math.max(1, (to - from) / 60) }, (_, i) => from + i * 60);
  // «N годин» — скільки годин вміщається на екрані (Авто — весь діапазон записів); «N діб» — скільки колонок майстрів на екрані
  const wantHours = settings.autoHourHeight ? Math.max(6, Math.min(16, hours.length)) : Math.max(1, ((Number(settings.workEnd) || 18) - (Number(settings.workStart) || 9)) * 60 / (Number(settings.hourHeightPx) || 60));
  const END_PAD = 10; // запас знизу: остання картка не обрізається заокругленням колонки
  // Реальні розміри: висота під сітку = висота вкладки мінус усе над сіткою; ширина — видима ширина горизонтального скролу.
  // (Раніше бралися «на око» від розміру вікна — знизу лишалась порожнеча, а збоку визирала зайва колонка.)
  const rootRef = useRef(null), rowRef = useRef(null), scrollRef = useRef(null);
  const headRef = useRef(null);
  const syncHead = () => { if (headRef.current && scrollRef.current) headRef.current.style.transform = `translateX(${-scrollRef.current.scrollLeft}px)`; };
  useLayoutEffect(syncHead); // ширина колонок чи майстри змінились — шапка лишається над своєю колонкою
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const root = rootRef.current, row = rowRef.current, sc = scrollRef.current;
    if (!root || !row || !sc) return undefined;
    const measure = () => {
      const top = row.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
      const h = root.clientHeight - top - 12, w = sc.clientWidth;
      setBox(p => (p && p.h === h && p.w === w ? p : { h, w }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root); ro.observe(sc);
    return () => ro.disconnect();
  }, []);
  const HOUR_H = Math.max(win.h < 500 && win.w > win.h && win.w >= 480 ? 56 : 26, Math.round((box ? Math.max(240, box.h - 46 - END_PAD - 24) : Math.max(240, win.h - 335)) / wantHours)); // 46 — шапка колонки, 24 — підсумок дня; 56 — телефон горизонтально: не стискаємо, гортаємо
  // Скільки майстрів на екрані: вибір 1–5 (запам'ятовується на пристрої); без вибору — телефон 1, інакше «N діб» зверху.
  // Гортання вбік прилипає до колонки.
  const phone = win.w < 480;
  const colPick = useAllCols(); // вибирається кнопками «N майстр.» у верхній панелі
  // «Ховати майстрів без записів» — лише з записами цього дня (якщо порожні всі — показуємо всіх)
  const shownStaff = settings.amHideEmpty && staff.some((m) => (byMaster.get(m.id) || []).length) ? staff.filter((m) => (byMaster.get(m.id) || []).length) : staff;
  const cols = allColsEffective(colPick, shownStaff.length, settings.daysShown, phone);
  const COL_W = Math.max(44, Math.floor((box?.w || (win.w - 36 - AXIS_W)) / cols));
  const total = all.filter((b) => b.type !== "block").length;
  const isToday = day === ymd(new Date());
  // Мітку години поруч із червоною плашкою поточного часу не малюємо — вони накладались
  const nearNow = (min) => isToday && nowMin >= from && nowMin <= to && (Math.abs(min - nowMin) / 60) * HOUR_H < 13;
  const label = date.toLocaleDateString(dateLoc(), { weekday: "long", day: "numeric", month: "long" });

  return (
    // Вкладка розкладу не прокручується (overflow hidden) — свій скрол, щоб підказка внизу не ховалась під нижнім меню
    <div ref={rootRef} style={{ color: TEXT, display: "flex", flexDirection: "column", gap: 10, height: "100%", overflowY: "auto", paddingBottom: 12, boxSizing: "border-box" }}>
      {keyPortalEl && createPortal(
        <button className="tb-metal" onClick={() => setCalOpen(true)} title="Місячний календар" aria-label="Місячний календар">
          <MetalIcon name="calendar" size={22} />
          <span style={{ fontSize: 12.5, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>Календар</span>
        </button>, keyPortalEl)}
      {calOpen && (
        <Suspense fallback={null}>
          <MonthCalendarSheet bookings={bookings} onClose={() => setCalOpen(false)} onPickDate={(ds) => { const [y, mo, d] = String(ds).split("-").map(Number); if (y) setDate(new Date(y, mo - 1, d)); setCalOpen(false); }} />
        </Suspense>
      )}
      {/* Дата: ‹ [скляна картка] › — однакової висоти; тап по картці повертає на сьогодні */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button className="tb-metal" aria-label="Попередній день" onClick={() => shift(-1)} style={{ flex: "0 0 48px", width: 48, height: 42, fontSize: 18 }}>‹</button>
        <button onClick={() => setDate(new Date())} disabled={isToday} aria-label="Сьогодні" style={{ flex: 1, minWidth: 0, height: 42, borderRadius: 14, background: SURFACE, border: `1px solid ${BORDER}`, color: TEXT, fontFamily: "inherit", cursor: isToday ? "default" : "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "0 6px" }}>
          <span style={{ fontSize: 14, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>{label.charAt(0).toUpperCase() + label.slice(1)}</span>
          <span style={{ fontSize: 11, color: DIM, marginTop: 1 }}>{total % 10 === 1 && total % 100 !== 11 ? `${total} запис у салоні` : total % 10 > 1 && total % 10 < 5 && (total % 100 < 11 || total % 100 > 14) ? `${total} записи у салоні` : `${total} записів у салоні`}{isToday ? "" : " · тап — сьогодні"}</span>
        </button>
        <button className="tb-metal" aria-label="Наступний день" onClick={() => shift(1)} style={{ flex: "0 0 48px", width: 48, height: 42, fontSize: 18 }}>›</button>
      </div>

      <style>{makeGlobalCSS(SURF_LO, ACCENT, GLOW, SHADE, INK) + ".am-scroll::-webkit-scrollbar{display:none}"}</style>
      {/* Вісь часу — окремо від горизонтального скролу (як в індивідуальному розкладі): прозора, картки під неї не заїжджають */}
      <div ref={rowRef}>
        {/* Імена майстрів — закріплені вгорі при гортанні вниз; вбік рухаються разом із колонками (onScroll нижче) */}
        <div style={{ position: "sticky", top: 0, zIndex: 6, display: "flex", height: 46, pointerEvents: "none" }}>
          <div style={{ width: AXIS_W, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
            <div ref={headRef} style={{ display: "flex", minWidth: shownStaff.length * COL_W, pointerEvents: "auto" }}>
              {shownStaff.map((m) => (
                <div key={m.id} style={{ flex: 1, minWidth: COL_W, padding: "0 2px" }}>
                  <button onClick={() => m.id !== FORMER && onPick(m.id)} style={{ width: "100%", height: 40, marginBottom: 6, display: "flex", flexDirection: COL_W < 90 ? "column" : "row", alignItems: "center", justifyContent: "center", gap: COL_W < 90 ? 2 : 6, background: `linear-gradient(${SURFACE},${SURFACE}), ${theme.SHEET || SURF_LO}`, border: `1px solid color-mix(in srgb,${m.color} 55%,transparent)`, borderRadius: 12, color: TEXT, fontFamily: "inherit", fontSize: 12.5, fontWeight: 800, cursor: "pointer", padding: "0 6px" }}>
                    <span style={{ width: COL_W < 90 ? 7 : 9, height: COL_W < 90 ? 7 : 9, borderRadius: "50%", background: m.color, flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%", fontSize: COL_W < 90 ? 11 : undefined, lineHeight: 1.1 }}>{m.name}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {/* Вісь часу: години великим, :30 — дрібно; поточний час — червона плашка */}
          <div style={{ width: AXIS_W, flexShrink: 0 }}>
            <div style={{ position: "relative", height: hours.length * HOUR_H + END_PAD }}>
              {hours.map((h, i) => (
                <div key={h}>
                  {!nearNow(h) && <div style={{ position: "absolute", top: i * HOUR_H - 7, right: 6, fontSize: 12, fontWeight: 800, color: TEXT, opacity: 0.85 }}>{`${Math.floor(h / 60)}:00`}</div>}
                  {HOUR_H >= 40 && !nearNow(h + 30) && <div style={{ position: "absolute", top: i * HOUR_H + HOUR_H / 2 - 6, right: 6, fontSize: 9.5, color: FAINT }}>{`${Math.floor(h / 60)}:30`}</div>}
                </div>
              ))}
              {isToday && nowMin >= from && nowMin <= to && (
                <div style={{ position: "absolute", left: 2, right: 2, top: ((nowMin - from) / 60) * HOUR_H, transform: "translateY(-50%)", background: "#ef4444", color: "#fff", fontSize: 10, fontWeight: 900, lineHeight: 1, borderRadius: 6, padding: "3px 0", textAlign: "center", boxShadow: "0 2px 8px rgba(239,68,68,0.5)", zIndex: 2 }}>{fmt(nowMin)}</div>
              )}
            </div>
          </div>
          <div ref={scrollRef} onScroll={syncHead} className={`cal-neon am-scroll${flat ? " tile-flat" : ""}`} style={{ flex: 1, minWidth: 0, overflowX: "auto", WebkitOverflowScrolling: "touch", scrollSnapType: "x mandatory", scrollbarWidth: "none" }}>
          <div style={{ display: "flex", minWidth: shownStaff.length * COL_W }}>
          {shownStaff.map((m, mi) => {
            const list = byMaster.get(m.id) || [];
            const services = mergeMasterServices(settings.services || [], masterSet[m.id]);
            const daySum = list.filter((b) => b.type !== "block" && b.status !== "cancelled" && b.status !== "noshow").reduce((t, b) => t + computeBookingPrice(b, services), 0);
            return (
              <div key={m.id} style={{ flex: 1, minWidth: COL_W, padding: "0 2px", scrollSnapAlign: "start", display: "flex", flexDirection: "column" }}>
                <div style={{ position: "relative", height: hours.length * HOUR_H + END_PAD, borderRadius: 12, background: "rgba(0,0,0,0.22)", border: `1px solid ${BORDER}`, overflow: "hidden" }}>
                  {/* Лінії: година — помітніше, :30 — ледь видно */}
                  {Array.from({ length: hours.length * 2 - 1 }, (_, i) => (
                    <div key={i} style={{ position: "absolute", left: 0, right: 0, top: ((i + 1) / 2) * HOUR_H, height: 1, background: (i + 1) % 2 === 0 ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.025)" }} />
                  ))}
                  {lunch.enabled && lunch.end > from && lunch.start < to && (
                    <div style={{ position: "absolute", left: 0, right: 0, top: ((Math.max(lunch.start, from) - from) / 60) * HOUR_H, height: ((Math.min(lunch.end, to) - Math.max(lunch.start, from)) / 60) * HOUR_H, background: "repeating-linear-gradient(135deg, transparent, transparent 6px, rgba(255,255,255,0.04) 6px, rgba(255,255,255,0.04) 12px)", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                      {mi === 0 && <span style={{ fontSize: 8, fontWeight: 700, color: FAINT, letterSpacing: 0.5, textTransform: "uppercase" }}>обід</span>}
                    </div>
                  )}
                  {isToday && nowMin >= from && nowMin <= to && (
                    <div style={{ position: "absolute", left: 0, right: 0, top: ((nowMin - from) / 60) * HOUR_H, height: 3, zIndex: 1, pointerEvents: "none", background: "#ef4444", boxShadow: "0 2px 6px rgba(239,68,68,0.6)" }} />
                  )}
                  {list.map((b) => {
                    const top = ((b.startMin - from) / 60) * HOUR_H + 1.5;
                    const h = Math.max(22, (b.durMin / 60) * HOUR_H - 3); // 3px між сусідніми — тривалість читається краще
                    const blocked = b.type === "block";
                    const c = colorMode === "master" && m.color ? m.color : (colorMode === "service" && serviceColorOf(b, services, theme)) || colorOfB(b);
                    const price = blocked ? 0 : computeBookingPrice(b, services);
                    const [fName, ...rest] = String(b.name || "").split(" ");
                    const lName = rest.join(" ");
                    const svc = (services.find((x) => x.id === b.serviceId) || {}).name || b.serviceName || "";
                    // Широка колонка — ім'я одним рядком; пріоритет рядків: ім'я → ціна → послуга
                    const wide = COL_W >= 150;
                    const fs = Math.max(8, Math.min(11, Math.floor((COL_W - 10) / 9)));
                    // Час: у вузькій колонці не дублюємо (є шкала зліва); у широкій — «з–до»
                    const timeTxt = COL_W >= 110 ? `${b.time || fmt(b.startMin)}–${fmt(b.startMin + b.durMin)}` : "";
                    const noOn = settings.showVisitNo === true && visitNo[b.id] != null && h >= 20;
                    const textTop = timeTxt || noOn ? 13 : 3;
                    const maxLines = Math.max(1, Math.min(4, Math.floor((h - textTop - 1) / (fs * 1.22))));
                    const nameLines = wide || !lName ? [[b.name || "", 800, "rgba(255,255,255,0.95)"]] : [[fName, 800, "rgba(255,255,255,0.95)"], [lName, 700, "rgba(255,255,255,0.8)"]];
                    const priceL = price > 0 ? [[money(price), 900, "rgba(255,255,255,0.9)"]] : [];
                    const svcL = svc && COL_W >= 110 ? [[svc, 600, "rgba(255,255,255,0.8)"]] : []; // у вузькій колонці послуга все одно обрізана
                    const pick = [...nameLines, ...svcL, ...priceL];
                    const lines = blocked ? [] : (pick.length <= maxLines ? pick : [...nameLines.slice(0, Math.max(1, maxLines - priceL.length)), ...priceL].slice(0, maxLines));
                    return (
                      <button key={b.id} onClick={() => (!blocked && b.userId && onViewStudent ? onViewStudent(b.userId) : m.id !== FORMER && onPick(m.id))} title={`${fmt(b.startMin)}–${fmt(b.startMin + b.durMin)}`}
                        className={blocked ? "slot-base" : "slot-base slot-colored"}
                        style={{ "--c": c, position: "absolute", left: 1, right: 1, top, height: h, padding: 0, textAlign: "center", cursor: "pointer", fontFamily: "inherit", zIndex: 2, touchAction: "pan-x pan-y",
                          ...(blocked ? { background: "repeating-linear-gradient(45deg,rgba(148,163,184,.12),rgba(148,163,184,.12) 6px,rgba(148,163,184,.22) 6px,rgba(148,163,184,.22) 12px)", border: `1px solid ${BORDER}` } : {}) }}>
                        {/* Низька картка (малий масштаб, напр. «14 годин»): усе в один рядок — № · ім'я · час */}
                        {!blocked && h < 36 ? (
                          <span style={{ position: "absolute", inset: "0 4px", display: "flex", alignItems: "center", gap: 4, overflow: "hidden" }}>
                            {settings.showVisitNo === true && visitNo[b.id] != null && h >= 16 && <span style={{ flexShrink: 0, width: 13, height: 13, borderRadius: "50%", background: "rgba(20,20,24,0.85)", color: "rgba(255,255,255,0.8)", border: "1px solid rgba(255,255,255,0.2)", fontSize: 7.5, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center" }}>{visitNo[b.id]}</span>}
                            <span style={{ flex: 1, minWidth: 0, fontSize: Math.min(11, Math.max(8, h - 12)), fontWeight: 800, color: "rgba(255,255,255,0.95)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textAlign: "left" }}>{wide ? (b.name || "") : fName}</span>
                            {COL_W >= 130 && <span style={{ flexShrink: 0, fontSize: Math.min(9.5, Math.max(7.5, h - 14)), fontWeight: 800, color: "rgba(255,255,255,0.85)" }}>{b.time || fmt(b.startMin)}</span>}
                          </span>
                        ) : <>
                        {/* Верхній ряд: № візиту ліворуч · час праворуч. Єдиний flex-ряд: якщо обидва не влазять у вузьку колонку —
                            кружечок відкидається (час важливіший), тож значки не накладаються. */}
                        {!blocked && (() => {
                          if (!timeTxt && !noOn) return null;
                          const rowW = (COL_W - 6) - 7, timeW = timeTxt ? 62 : 0, noW = 11;
                          const showNo = noOn && noW + 2 + timeW <= rowW;
                          return (
                            <span style={{ position: "absolute", top: 2, left: 3, right: 4, height: 11, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, pointerEvents: "none", overflow: "hidden" }}>
                              {showNo ? <span style={{ flexShrink: 0, width: 11, height: 11, boxSizing: "border-box", borderRadius: "50%", background: "rgba(20,20,24,0.85)", color: "rgba(255,255,255,0.8)", border: "1px solid rgba(255,255,255,0.2)", fontSize: 7, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center" }}>{visitNo[b.id]}</span> : <span />}
                              <span style={{ flexShrink: 0, fontSize: 9.5, fontWeight: 800, lineHeight: 1, color: "rgba(255,255,255,0.92)" }}>{timeTxt}</span>
                            </span>
                          );
                        })()}
                        <span style={{ position: "absolute", top: textTop, left: 3, right: 3, bottom: 2, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: !flat ? "center" : "flex-start", textAlign: !flat ? "center" : "left", gap: 1, overflow: "hidden" }}>
                          {blocked ? <span style={{ fontSize: 10, fontWeight: 700, color: DIM }}>Блок</span> : lines.slice(0, maxLines).map(([t, w, col], i) => (
                            <span key={i} style={{ fontSize: fs, fontWeight: w, color: col, lineHeight: 1.2, width: "100%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t}</span>
                          ))}
                        </span>
                        </>}
                      </button>
                    );
                  })}
                </div>
                {/* Підсумок дня майстра */}
                {/* Підсумок дня — просто текст під колонкою, без рамки (менше нагромадження) */}
                <div style={{ marginTop: 6, textAlign: "center", fontSize: 12, fontWeight: 800, color: daySum > 0 ? GREEN : FAINT }}>
                  {daySum > 0 ? money(daySum.toLocaleString("uk")) : "—"}
                </div>
              </div>
            );
          })}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}
