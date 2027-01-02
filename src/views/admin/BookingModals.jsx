// Винесено з id4drive-admin-v5.jsx (без змін логіки).
import { useState, useEffect, useMemo, useContext, useRef } from "react";
import { durText, durClock, durShort, minutesText } from "../../units.js";
import PhoneField from "../../PhoneField.jsx";
import { MetalIcon } from "../../MetalIcon";
import { update, onValue, off } from "firebase/database";
import { iRef, auth, getActiveMaster, getCurrentIid } from "../../firebase";
import { normStaff } from "../../workspace";
import { normPackages, pickPackage } from "../../packages";
import { isGroupService, capacityOf, groupKeyOf } from "../../groups";
import { normAddons, bufferOf, bookingAddonTotals, pickAddons, addonsTotals, addonsSnapshot, addonsLabel, rangeSurcharge } from "../../addons";
import { effectivePrice, tariffPrice } from "../../pricing.js";
import { termsOf } from "../../clientTerms.js";
import { splitPhone } from "../../phoneCountries";
import { normTz } from "../../tz";
import { ThemeContext, GREEN, BLUE, PURPLE, GOLD, RED } from "../../theme.js";
import { useBackClose } from "../../ui";
import FogScope from "../../FogScope";
import { isSalon } from "../../workspace.js";
import { TAG_PRESETS, AUTO_TAG_IDS } from "../../tags";
import { TagIcon } from "../../TagIcon";
import { cur as curSym, money } from "../../currency";
import { knownTag, _DLABELS, _DLABELS_FULL, _MLABELS, getDayInfo, fmtTime, colorOf, computeBookingPrice } from "./shared.jsx";

const BookingModalFog = (p) => <FogScope><BookingModal {...p}/></FogScope>;
const NewBookingModalFog = (p) => <FogScope><NewBookingModal {...p}/></FogScope>;

// Черга: у майстра салону ключ із префіксом «{майстер}~» (як у клієнті й functions/src/queueCore.js)
const queuePre = (b) => (b.masterId && b.masterId !== getCurrentIid() ? `${b.masterId}~` : "");
// Для порівняння номерів: старі картки без коду («067…», «8067…») — як +380
const digitsOf = (p) => { const d = String(p || "").replace(/\D/g, ""); return /^0\d{9}$/.test(d) ? "38" + d : /^80\d{9}$/.test(d) ? "3" + d : d; };
// Номер повний (для своєї країни), а не перша цифра
const phoneOk = (p) => { const s = splitPhone(p); return s.national.length >= s.country.min; };

// Вибір тривалості: пігулки + «−/+» (крок 15 хв) для довільного значення
function DurPicker({ value, onChange, dark, min = 15, max = 480 }) {
  const { SURF_LO, DIM, SO } = useContext(ThemeContext);
  const PRESETS = [30, 45, 60, 90, 120];
  const set = (v) => onChange(Math.min(max, Math.max(min, v)));
  const pill = (active) => ({
    minWidth:0, padding:"9px 0", borderRadius:10, border:"none", cursor:"pointer", fontFamily:"inherit",
    textAlign:"center", fontSize:13, fontWeight:active?800:500, transition:"all .12s",
    background: active ? (dark ? GREEN : "linear-gradient(165deg,#2f6fe0,#1d4ed8)") : (dark ? "rgba(0,0,0,0.22)" : SURF_LO),
    color: active ? (dark ? "#0a0d0a" : "#fff") : (dark ? "rgba(255,255,255,.75)" : DIM),
    boxShadow: active ? (dark ? "none" : `0 4px 12px ${BLUE}55`) : (dark ? "none" : SO),
  });
  return (
    <div style={{display:"grid",gridTemplateColumns:`repeat(${PRESETS.length + 2},minmax(0,1fr))`,gap:5}}>
      <button type="button" onClick={()=>set(value - 15)} aria-label="Мінус 15 хвилин" style={{...pill(false),fontSize:16,fontWeight:800}}>−</button>
      {PRESETS.map(m => (
        <button type="button" key={m} onClick={()=>set(m)} style={pill(value === m)}>{durClock(m)}</button>
      ))}
      <button type="button" onClick={()=>set(value + 15)} aria-label="Плюс 15 хвилин" style={{...pill(false),fontSize:16,fontWeight:800}}>+</button>
      {!PRESETS.includes(value) && (
        <div style={{...pill(true),gridColumn:"1 / -1",cursor:"default"}}>{durClock(value)}</div>
      )}
    </div>
  );
}

function BookingModal({ booking, onClose, onAction, settings, bookings, onViewStudent, mergeInfo, autoTag }) {
  const { BG, BG_DEEP, SURFACE, SURF_HI, SURF_LO, BORDER, TEXT, DIM, FAINT, ACCENT, ACC_HI, SO, SI , GLOW, SHADE, INK } = useContext(ThemeContext);
  const glow=a=>`rgba(${GLOW},${a})`,shade=a=>`rgba(${SHADE},${a})`,ink=a=>`rgba(${INK},${a})`;
  const SURFACE_HI = SURF_HI, SURFACE_LO = SURF_LO, TEXT_DIM = DIM, TEXT_FAINT = FAINT, ACCENT_HI = ACC_HI, SHADOW_OUT = SO, SHADOW_IN = SI;
  const [queueEntries, setQueueEntries] = useState([]);
  const [closing, setClosing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draftPrice, setDraftPrice] = useState("");
  const [draftDur, setDraftDur] = useState("");
  const [editRate, setEditRate] = useState(0);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [debtInput, setDebtInput] = useState("");
  useEffect(() => { setDebtInput(booking?.debtAmount ? String(booking.debtAmount) : ""); }, [booking?.id, booking?.debtAmount]);
  useEffect(() => {
    if (!booking) return;
    setClosing(false);
    setEditOpen(false);
    const dateStr = booking.date || (() => {
      const d = new Date(); d.setHours(0,0,0,0);
      d.setDate(d.getDate() + booking.day);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();
    const hh = String(Math.floor(booking.startMin/60)).padStart(2,'0');
    const mm = String(booking.startMin%60).padStart(2,'0');
    const slotKey = `${queuePre(booking)}${dateStr}_${hh}:${mm}`;
    const r = iRef( `queue/${slotKey}/entries`);
    const unsub = onValue(r, snap => {
      if (!snap.exists()) { setQueueEntries([]); return; }
      const entries = Object.values(snap.val())
        .filter(e => e.status === 'waiting')
        .sort((a,b) => (a.addedAt||0) - (b.addedAt||0));
      setQueueEntries(entries);
    });
    return () => unsub();
  }, [booking]);

  useEffect(() => {
    if (!booking) return;
    setTagPickerOpen(false);
  }, [booking]);

  // booking може стати null синхронно (напр. cancel обнуляє вибір), поки closing=true.
  // Guard "!booking && !closing" пропускав такий кадр далі й падав на booking.serviceId
  // (сірий екран). Достатньо: немає booking — нічого не рендеримо. Анімацію закриття це
  // не ламає — при звичайному закритті booking лишається до кінця анімації (onClose на animationEnd).
  useBackClose(!!booking, () => setClosing(true)); // системна «назад» закриває вікно, а не застосунок (до раннього return — порядок хуків)
  if (!booking) return null;

  // Минулий запис при увімкненому settings.lockPastBookings — заборонено
  // редагувати ціну/тривалість і скасовувати (перенос теж заблокований —
  // окремо, на рівні drag у ScheduleView).
  const isPastLocked = (() => {
    if (!settings.lockPastBookings) return false;
    const dateStr = booking.date || (() => {
      const d = new Date(); d.setHours(0,0,0,0);
      d.setDate(d.getDate() + booking.day);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();
    const endMs = new Date(dateStr + "T00:00:00").getTime() + (booking.startMin + (booking.durMin||60)) * 60000;
    return endMs <= Date.now();
  })();
  // Запис уже почався — можна позначити «Не прийшов» (status "noshow" рахується у статистиці неявок)
  const hasStarted = (() => {
    const dateStr = booking.date || (() => {
      const d = new Date(); d.setHours(0,0,0,0);
      d.setDate(d.getDate() + booking.day);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();
    return new Date(dateStr + "T00:00:00").getTime() + (booking.startMin || 0) * 60000 <= Date.now();
  })();
  const isNoshow = booking.status === "noshow";

  const bSvcs = settings.services || [];
  const bType = booking.serviceType || booking.type;
  const svc   = bSvcs.find(s => s.id === booking.serviceId)
             || bSvcs.find(s => s.active && s.type===bType && Number(s.duration)===booking.durMin)
             || bSvcs.find(s => s.type===bType && Number(s.duration)===booking.durMin)
             || bSvcs.find(s => s.active && s.type===bType)
             || bSvcs.find(s => s.type===bType);
  const c     = colorOf(svc?.colorId);
  const day = booking.date
    ? (() => { const d = new Date(booking.date + "T12:00:00"); const dow = (d.getDay()+6)%7; return { num:d.getDate(), month:_MLABELS[d.getMonth()], label:_DLABELS[dow], fullLabel:_DLABELS_FULL[dow], wk:dow>=5 }; })()
    : getDayInfo(booking.day);
  // Сусідні записи цього клієнта об'єднані на картці розкладу — тут показуємо
  // сумарну ціну й тривалість (booking сам лишається одним "чесним" записом
  // для дій: скасувати/неявка/повтор/редагування діють лише на нього).
  const durMinDisplay = mergeInfo ? mergeInfo.durMin : booking.durMin;
  const discountAmtDisplay = (booking.discount && !(booking.customPrice > 0)) ? Math.round(booking.discount * booking.durMin / 60) : 0;
  const price = mergeInfo ? mergeInfo.price : computeBookingPrice(booking, settings.services);
  const ini   = booking.name.trim().split(" ").slice(0, 2).map(w => w[0]).join("");
  // Порядковий номер цього запису серед усіх записів клієнта (без особистих подій
  // і скасованих) — бейдж у шапці картки запису.
  const lessonNumber = (() => {
    if (booking.type === "personal") return null;
    const studentLessons = (bookings || [])
      .filter(x => x.userId === booking.userId && x.status !== "cancelled" && x.type !== "personal")
      .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.startMin - b.startMin));
    const idx = studentLessons.findIndex(x => x.id === booking.id);
    return idx >= 0 ? idx + 1 : studentLessons.length + 1;
  })();
  const typeLabel = (isSalon(settings) && booking.serviceName) ? <span style={{display:"inline-flex",alignItems:"center",gap:5}}><MetalIcon name="tag" size={16}/>{booking.serviceName}</span> : booking.type === "school" ? <span style={{display:"inline-flex",alignItems:"center",gap:5}}><MetalIcon name="clipboard" size={16}/>Стандарт</span> : <span style={{display:"inline-flex",alignItems:"center",gap:5}}><MetalIcon name="user" size={16}/>Індивідуальний</span>; // салон: назва послуги замість типу

  const sameDayBookings = (bookings || []).filter(x =>
    x.id !== booking.id && x.status !== "cancelled" &&
    (booking.date ? x.date === booking.date : x.day === booking.day)
  );
  const otherDayTotal = sameDayBookings.reduce((sum, x) => sum + computeBookingPrice(x, settings.services), 0);
  const nextStart = sameDayBookings
    .filter(x => x.startMin > booking.startMin)
    .reduce((min, x) => Math.min(min, x.startMin), Infinity);
  const maxDurMin = nextStart === Infinity ? Math.max(480, booking.durMin) : Math.max(15, nextStart - booking.startMin);
  // Конфлікт нової тривалості: перетин з наступним записом або вихід за робочі години
  const _wantDur = parseInt(draftDur, 10) || booking.durMin;
  const durConflict = !editOpen || _wantDur <= booking.durMin ? null // лише ціна чи коротша тривалість — час не перевіряємо
    : (nextStart !== Infinity && booking.startMin + _wantDur > nextStart) ? "Час зайнятий"
    : (settings.workEnd != null && booking.startMin + _wantDur > settings.workEnd * 60 && _wantDur > booking.durMin) ? "Поза робочим часом"
    : null;

  const openEdit = () => {
    // Редагування завжди діє лише на цей окремий запис — навіть якщо картка
    // об'єднана, стартуємо від його власної (не сумарної) ціни.
    const ownPrice = mergeInfo ? computeBookingPrice(booking, settings.services) : price;
    setDraftPrice(String(ownPrice));
    setDraftDur(String(booking.durMin));
    setEditRate(booking.durMin > 0 ? ownPrice / booking.durMin : 0);
    setEditOpen(true);
  };
  const priceFor = (d) => computeBookingPrice({ ...booking, ...(d === booking.durMin ? {} : termsOf(booking.userId)), manualPrice: null, durMin: d }, settings.services);
  const onDurChange = (v) => {
    setDraftDur(v);
    const n = parseInt(v, 10);
    if (isNaN(n)) return;
    // Ручну ціну множимо пропорційно; звичайну рахуємо за тарифом (допуслуги й надбавка від тривалості не залежать)
    if (booking.manualPrice == null) setDraftPrice(String(priceFor(n)));
    else if (editRate) setDraftPrice(String(Math.round(editRate * n)));
  };
  const saveEdit = () => {
    if (durConflict) return;
    const p = Math.max(0, parseInt(draftPrice, 10) || 0);
    const d = _wantDur <= booking.durMin ? Math.max(Math.min(15, booking.durMin), _wantDur) : Math.min(maxDurMin, _wantDur);
    // Ручну ціну фіксуємо лише якщо майстер справді змінив суму; збіглася з розрахунковою (тариф, надбавка, знижка) — лишаємо авто,
    // щоб ціна далі сама відстежувала знижку/зміну тарифу.
    const autoP = priceFor(d);
    onAction("editBooking", { ...booking, manualPrice: (p === autoP && d === booking.durMin) ? null : p, durMin: d, durationHours: d / 60 });
    setEditOpen(false);
  };

  const IcoPhone = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2A19.79 19.79 0 0 1 4.14 6.18 2 2 0 0 1 6.12 4h3a2 2 0 0 1 2 1.72c.13 1 .37 1.98.72 2.91a2 2 0 0 1-.45 2.11L10 12a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.93.35 1.91.59 2.91.72A2 2 0 0 1 22 16.92z"/></svg>;
  const IcoChat  = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>;
  const IcoProfile = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>;
  const IcoHistory = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>;

  const _close = () => setClosing(true);

  return (
    <>
      <style>{`
        @keyframes _bm-up{from{transform:translateY(100%)}to{transform:translateY(0)}}
        @keyframes _bm-down{from{transform:translateY(0);opacity:1}to{transform:translateY(100%);opacity:0}}
        @keyframes _bm-bg-in{from{opacity:0}to{opacity:1}}
        @keyframes _bm-bg-out{from{opacity:1}to{opacity:0}}
        ._bm-press{transition:transform .12s ease,opacity .12s ease}
        ._bm-press:active{transform:scale(0.94);opacity:0.85}
      `}</style>
      <div onClick={closing ? undefined : _close} style={{
        position:"fixed",inset:0,zIndex:200,
        background:shade(0.55),
        display:"flex",alignItems:"flex-end",justifyContent:"center",
        backdropFilter:"blur(8px)",
        animation: closing ? `_bm-bg-out 0.26s ease-in forwards` : `_bm-bg-in 0.2s ease-out`,
      }}>
        <div onClick={e=>e.stopPropagation()}
          onAnimationEnd={closing ? ()=>{ setClosing(false); onClose(); } : undefined}
          style={{
            position:"relative",
            width:"calc(100% - 20px)",margin:"0 10px calc(12px + env(safe-area-inset-bottom,0px))",
            background:`linear-gradient(180deg,color-mix(in srgb,${c} 24%,transparent),transparent 150px),color-mix(in srgb,${BG_DEEP} 62%,transparent)`,
            backdropFilter:"blur(22px)",WebkitBackdropFilter:"blur(22px)",
            border:"1px solid rgba(255,255,255,0.2)",borderRadius:30,
            boxShadow:"inset 0 1px 0 rgba(255,255,255,0.22), 0 10px 34px rgba(0,0,0,0.45)",
            maxHeight:"85vh",overflowY:"auto",
            WebkitOverflowScrolling:"touch",scrollbarWidth:"none",
            pointerEvents: closing ? "none" : undefined,
            animation: closing
              ? `_bm-down 0.26s ease-in forwards`
              : `_bm-up 0.38s cubic-bezier(0.34,1.56,0.64,1)`,
          }}>
          <button aria-label="Закрити" onClick={_close} style={{
            position:"sticky", top:10, zIndex:5, marginLeft:"auto", marginRight:12, marginTop:10, marginBottom:-42, // липне при прокрутці: хрестик завжди видно
            width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
            background:"none", color:"#ef4444",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:13, fontWeight:800, lineHeight:1,
          }}><MetalIcon name="cross" size={32}/></button>

          {/* Стрічка з номером запису — у лівому куті картки */}
          {lessonNumber != null && (
            <div aria-hidden="true" style={{
              position:"absolute",left:-36,top:22,width:140,transform:"rotate(-38deg)",textAlign:"center",
              padding:"4px 0",fontSize:11,fontWeight:800,color:"#fff",zIndex:4,pointerEvents:"none",
              background:`linear-gradient(90deg,${BLUE},color-mix(in srgb,${BLUE} 70%,#000))`,boxShadow:"0 3px 8px rgba(0,0,0,0.4)",
            }}>{`${lessonNumber}-й запис`}</div>
          )}

          {/* Header: student info */}
          <div style={{padding:"16px 16px 10px"}}>
            <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:6,padding:"0 36px",textAlign:"center"}}>{/* по центру; праворуч — кнопка ✕ */}
              <div style={{
                width:54,height:54,borderRadius:16,flexShrink:0,
                background:`linear-gradient(145deg,color-mix(in srgb,${c} 70%,#fff),${c} 50%,color-mix(in srgb,${c} 60%,#000))`,
                boxShadow:"inset 0 1px 0 rgba(255,255,255,0.45), 0 6px 16px rgba(0,0,0,0.35)",
                display:"flex",alignItems:"center",justifyContent:"center",
                fontSize:18,fontWeight:900,color:"#0b1a08", // плитка світла — темні літери читаються на будь-якому кольорі
              }}>{ini}</div>
              <div style={{minWidth:0,maxWidth:"100%"}}>
                <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:6,flexWrap:"wrap"}}>
                  <div style={{fontSize:18,fontWeight:800,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:"100%"}}>{booking.name}</div>
                </div>
                <div style={{fontSize:13,color:c,fontWeight:800,marginTop:2}}>{typeLabel}</div>
              </div>
            </div>
          </div>

          <div className="win-cols" style={{padding:"0 0 4px"}}>
          {/* Action buttons: 4 однакові кнопки в ряд */}
          <div style={{padding:"10px 10px 4px",display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:6}}>
            <button onClick={() => onAction("call", booking)} style={{
              display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:4,minWidth:0,
              padding:"10px 2px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              border:`1px solid color-mix(in srgb,${GREEN} 38%,transparent)`,boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
              background:`color-mix(in srgb,${GREEN} 16%,rgba(255,255,255,0.04))`,color:GREEN,fontSize:11.5,fontWeight:800,
            }}>{IcoPhone} Дзвонити</button>
            <button onClick={() => onAction("chat", booking)} style={{
              display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:4,minWidth:0,
              padding:"10px 2px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              border:`1px solid color-mix(in srgb,${BLUE} 38%,transparent)`,boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
              background:`color-mix(in srgb,${BLUE} 16%,rgba(255,255,255,0.04))`,color:BLUE,fontSize:11.5,fontWeight:800,
            }}>{IcoChat} Чат</button>
            <button onClick={() => onViewStudent?.(booking.userId, false)} style={{
              display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:4,minWidth:0,
              padding:"10px 2px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              border:`1px solid color-mix(in srgb,${PURPLE} 38%,transparent)`,boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
              background:`color-mix(in srgb,${PURPLE} 16%,rgba(255,255,255,0.04))`,color:PURPLE,fontSize:11.5,fontWeight:800,
            }}>{IcoProfile} Профіль</button>
            <button onClick={() => onViewStudent?.(booking.userId, true)} style={{
              display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:4,minWidth:0,
              padding:"10px 2px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              border:`1px solid color-mix(in srgb,${GOLD} 38%,transparent)`,boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
              background:`color-mix(in srgb,${GOLD} 16%,rgba(255,255,255,0.04))`,color:GOLD,fontSize:11.5,fontWeight:800,
            }}>{IcoHistory} Історія</button>
          </div>

          {/* Ціна/час — синя колірна картка (редагувати + дата/час/ціна разом) */}
          {booking.note && booking.type !== "personal" && (
            <div style={{margin:"12px 14px 0",padding:"10px 14px",borderRadius:14,background:`${BLUE}14`,border:`1px solid ${BLUE}4d`}}>
              <div style={{fontSize:11,fontWeight:700,letterSpacing:.5,color:BLUE,marginBottom:3}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="note" size={18}/>Примітка</span></div>
              <div data-notrans="" style={{fontSize:13,color:TEXT,lineHeight:1.4,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>{booking.note}</div>
            </div>
          )}
          {booking.studentNote && (
            <div style={{
              margin:"12px 14px 0",padding:"10px 14px",borderRadius:14,
              background:`${GOLD}14`,border:`1px solid ${GOLD}4d`,
            }}>
              <div style={{fontSize:11,fontWeight:700,letterSpacing:.5,color:GOLD,marginBottom:3}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="chat" size={18}/>Коментар клієнта</span></div>
              <div style={{fontSize:13,color:TEXT,lineHeight:1.4,whiteSpace:"pre-wrap",wordBreak:"break-word"}}>{booking.studentNote}</div>
            </div>
          )}
          <div style={{margin:"10px 14px 0",display:"flex",flexDirection:"column",gap:8}}>
            {/* Info grid */}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
              {[
                { label:"Дата",  val:`${day.num} ${day.month}`, sub:day.fullLabel },
                { label:"Час",   val:`${fmtTime(booking.startMin)}`, sub:`–${fmtTime(booking.startMin+durMinDisplay)}` },
                { label:"Ціна",  val:`${money(price)}`, sub: mergeInfo ? `${mergeInfo.count} записи, ${durText(durMinDisplay)}` : booking.surcharge && discountAmtDisplay ? `+${money(booking.surcharge)} / −${money(discountAmtDisplay)}` : booking.surcharge ? `+${money(booking.surcharge)}` : discountAmtDisplay ? `−${money(discountAmtDisplay)} знижка` : "", gold: !!booking.surcharge && !mergeInfo },
              ].map(({ label, val, sub, gold }, i) => { const tc = [BLUE, PURPLE, GREEN][i]; return (
                <div key={i} style={{
                  padding:"12px 4px",borderRadius:14,minWidth:0,
                  display:"flex",flexDirection:"column",alignItems:"center",textAlign:"center",
                  background:`color-mix(in srgb,${tc} 16%,rgba(255,255,255,0.04))`,
                  border:`1px solid color-mix(in srgb,${tc} 38%,transparent)`,boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
                }}>
                  <div style={{fontSize:11,fontWeight:800,letterSpacing:1,color:tc,textTransform:"uppercase",marginBottom:4}}>{label}</div>
                  <div style={{fontSize:i===0 ? "clamp(14px,4.4vw,20px)" : 20 /* «23 листопада», «23. Dezember» не вилазять з плитки */,fontWeight:900,color: gold ? GOLD : TEXT,lineHeight:"22px"}}>{val}</div>
                  <div style={{fontSize:11,color: gold ? `${GOLD}cc` : DIM,marginTop:3,fontWeight:700}}>{sub}</div>
                </div>
              ); })}
            </div>
            {/* Гість без Telegram: номер введено вручну — майстер підтверджує запис сам */}
            {booking.guest && booking.status === "pending" && (
              <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:14,
                background:`color-mix(in srgb,${BLUE} 14%,rgba(255,255,255,0.04))`,border:`1px solid color-mix(in srgb,${BLUE} 38%,transparent)`}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:11,fontWeight:800,letterSpacing:1,color:BLUE,textTransform:"uppercase"}}>Гостьовий запис</div>
                  <div style={{fontSize:12,color:DIM,fontWeight:600,marginTop:2,lineHeight:1.35}}>Номер не підтверджено — зателефонуйте й підтвердіть</div>
                </div>
                <button onClick={() => onAction("confirm", booking)} style={{flexShrink:0,minHeight:40,padding:"0 14px",borderRadius:12,cursor:"pointer",fontFamily:"inherit",fontSize:13,fontWeight:800,
                  background:`color-mix(in srgb,${GREEN} 22%,transparent)`,border:`1px solid color-mix(in srgb,${GREEN} 50%,transparent)`,color:TEXT}}>Підтвердити</button>
              </div>
            )}
            {/* Передоплата: строк і «Оплату отримано» (сервер ставить payStatus новим записам клієнта) */}
            {(booking.payStatus === "awaiting" || booking.payStatus === "paid") && (() => {
              const paid = booking.payStatus === "paid", tc = paid ? GREEN : GOLD;
              const due = booking.payDueAt ? new Date(booking.payDueAt) : null;
              const dueTxt = due ? `до ${String(due.getHours()).padStart(2,"0")}:${String(due.getMinutes()).padStart(2,"0")}${due.toDateString() !== new Date().toDateString() ? `, ${due.getDate()} ${_MLABELS[due.getMonth()]}` : ""}` : "";
              return (
                <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:14,
                  background:`color-mix(in srgb,${tc} 14%,rgba(255,255,255,0.04))`,border:`1px solid color-mix(in srgb,${tc} 38%,transparent)`}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:11,fontWeight:800,letterSpacing:1,color:tc,textTransform:"uppercase"}}>Передоплата</div>
                    <div style={{fontSize:13,color:TEXT,fontWeight:700,marginTop:2}}>{paid ? `${money(booking.prepayAmount || 0)} · отримано` : `${money(booking.prepayAmount || 0)} · ${dueTxt}`}</div>
                  </div>
                  {!paid && (
                    <button onClick={() => onAction("markPaid", booking)} style={{flexShrink:0,minHeight:40,padding:"0 14px",borderRadius:12,cursor:"pointer",fontFamily:"inherit",fontSize:13,fontWeight:800,
                      background:`color-mix(in srgb,${GREEN} 22%,transparent)`,border:`1px solid color-mix(in srgb,${GREEN} 50%,transparent)`,color:TEXT}}>Оплату отримано</button>
                  )}
                </div>
              );
            })()}
            {!editOpen && !isPastLocked && (
              <button onClick={openEdit} style={{
                width:"100%",padding:"10px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
                background:"rgba(255,255,255,0.08)",border:"1px solid rgba(255,255,255,0.2)",boxShadow:"inset 0 1px 0 rgba(255,255,255,0.18)",color:TEXT,fontSize:13,fontWeight:800,
                display:"flex",alignItems:"center",justifyContent:"center",gap:7,
              }}><MetalIcon name="edit" size={16}/>Редагувати ціну і час</button>
            )}

            {/* Edit sheet: ціна/тривалість */}
            {editOpen && (
              <div style={{padding:12,borderRadius:16,background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.16)"}}>
                <div style={{textAlign:"center",fontSize:11,fontWeight:700,color:GOLD,marginBottom:10}}>
                  Разом за день: {money(otherDayTotal + (parseInt(draftPrice,10)||0))}
                </div>
                <div style={{display:"flex",gap:10,marginBottom:8}}>
                  <div style={{flex:1}}>
                    <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:DIM,textTransform:"uppercase",marginBottom:5,textAlign:"center"}}>Тривалість, хвилин</div>
                    <input type="number" min={15} max={maxDurMin} step={5} value={draftDur}
                      onChange={e=>onDurChange(e.target.value)}
                      style={{width:"100%",textAlign:"center",padding:"9px 6px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"rgba(0,0,0,0.22)",color:"#fff",fontSize:14,fontWeight:800,fontFamily:"inherit"}}/>
                  </div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:DIM,textTransform:"uppercase",marginBottom:5,textAlign:"center"}}>{`Ціна, ${curSym()}`}</div>
                    <input type="number" min={0} step={50} value={draftPrice}
                      onChange={e=>setDraftPrice(e.target.value)}
                      style={{width:"100%",textAlign:"center",padding:"9px 6px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"rgba(0,0,0,0.22)",color:"#fff",fontSize:14,fontWeight:800,fontFamily:"inherit"}}/>
                  </div>
                </div>
                <div style={{marginBottom:8}}>
                  <DurPicker value={parseInt(draftDur,10)||booking.durMin} onChange={v=>onDurChange(String(v))}/>
                </div>
                {durConflict && (
                  <div style={{fontSize:12,color:"#ef4444",textAlign:"center",marginBottom:8,fontWeight:700}}>{durConflict}</div>
                )}
                <div style={{fontSize:11,color:DIM,textAlign:"center",marginBottom:10}}>
                  {`Найбільша тривалість зараз: ${durText(maxDurMin)} · ціна перераховується автоматично при зміні тривалості`}
                </div>
                <div style={{display:"flex",gap:8}}>
                  <button onClick={()=>setEditOpen(false)} style={{flex:1,padding:"9px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",background:"rgba(0,0,0,0.22)",color:DIM,fontSize:12.5,fontWeight:700}}>Скасувати</button>
                  <button onClick={saveEdit} disabled={!!durConflict} style={{flex:1,padding:"9px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",opacity:durConflict?0.45:1,background:GREEN,color:"#0a0d0a",fontSize:12.5,fontWeight:800}}>Зберегти</button>
                </div>
              </div>
            )}

          </div>

          {/* Група: учасники (тап — відкрити окремий запис учасника) */}
          {booking.groupKey && (() => {
            const members = (bookings || []).filter(x => x.groupKey === booking.groupKey && x.status !== "cancelled");
            return (
              <div style={{margin:"10px 14px 0",padding:"10px 14px",borderRadius:14,background:`rgba(${GLOW},0.06)`,border:`1px solid ${BORDER}`,fontSize:12,color:TEXT}}>
                <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:FAINT,textTransform:"uppercase",marginBottom:5}}><MetalIcon name="users" size={16} style={{marginRight:5}}/>Група: {members.length}{booking.groupCap ? ` з ${booking.groupCap}` : ""}</div>
                {members.map(m => (
                  <div key={m.id} onClick={() => m.id !== booking.id && onAction("openMember", m)} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0",cursor:m.id===booking.id?"default":"pointer"}}>
                    <span style={{flex:1,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontWeight:m.id===booking.id?800:600}}>{m.name}</span>
                    <span style={{color:DIM}}>{m.phone}</span>
                    {m.id !== booking.id && <span style={{color:FAINT}}>›</span>}
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Допуслуги й перерва запису (з послуги на момент запису) */}
          {(normAddons(booking.addons).length > 0 || bufferOf(booking) > 0 || booking.packageId) && (
            <div style={{margin:"10px 14px 0",padding:"10px 14px",borderRadius:14,background:`rgba(${GLOW},0.06)`,border:`1px solid ${BORDER}`,fontSize:12,color:TEXT,lineHeight:1.5}}>
              {normAddons(booking.addons).length > 0 && (() => {
                const ax = bookingAddonTotals(booking);
                return (
                  <div><MetalIcon name="plus" size={16} style={{marginRight:5}}/><b>{addonsLabel(normAddons(booking.addons))}</b>
                    <span style={{color:DIM}}> · +{money(ax.price)}{ax.minutes>0?` · +${minutesText(ax.minutes)}`:""}</span>
                  </div>
                );
              })()}
              {bufferOf(booking) > 0 && <div style={{color:DIM}}><MetalIcon name="timer" size={16} style={{marginRight:5}}/>{`Перерва після запису: ${minutesText(bufferOf(booking))}`}</div>}
              {booking.packageId && <div><MetalIcon name="ticket" size={16} style={{marginRight:5}}/>{booking.packageError ? <span style={{color:ACCENT}}>Пакет «{booking.packageName}» не списано: {booking.packageError}</span> : <>З пакета «{booking.packageName}»</>}</div>}
            </div>
          )}

          {/* Мітка — booking.tag/tagManual, якщо ручна; інакше показуємо автотег
              (за порядком запису/сумою боргу), рахований у батьківському компоненті. */}
          {(() => {
            const displayTag = knownTag(booking.tagManual ? (booking.tag || null) : (booking.tag || autoTag || null));
            const isAuto = !booking.tagManual && !booking.tag && !!autoTag;
            return (
              <div style={{
                margin:"10px 14px",padding:"9px 12px",borderRadius:14,
                background:`color-mix(in srgb,${GOLD} 10%,rgba(255,255,255,0.03))`,
                border:`1px solid color-mix(in srgb,${GOLD} 35%,transparent)`,
              }}>
                <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:(displayTag || tagPickerOpen) ? 6 : 0}}>
                  <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:"rgba(255,255,255,.8)",textTransform:"uppercase"}}>
                    <MetalIcon name="tag" size={16} style={{marginRight:5}}/>Мітка {isAuto && <span style={{color:"rgba(255,255,255,.6)",textTransform:"none",letterSpacing:0}}>(авто)</span>}
                  </div>
                  <div onClick={() => setTagPickerOpen(o => !o)} style={{
                    fontSize:11,fontWeight:800,color:"#fff",cursor:"pointer",padding:"2px 8px",
                    borderRadius:8,background:"rgba(0,0,0,0.25)",
                  }}>{tagPickerOpen ? "Закрити" : (displayTag ? "Змінити" : "+ Додати")}</div>
                </div>
                {displayTag && !tagPickerOpen && (() => {
                  const tp = TAG_PRESETS.find(t=>t.id===displayTag);
                  if (!tp) return null;
                  const label = displayTag === "debt" && booking.debtAmount > 0 ? `${tp.label} ${money(booking.debtAmount)}` : tp.label;
                  return (
                    <div onClick={()=>onAction("setTag",{...booking,tag:null})} title="Тап — прибрати" style={{
                      display:"inline-flex",alignItems:"center",gap:5,padding:"5px 9px",borderRadius:20,
                      background:"rgba(0,0,0,0.22)",border:"1px solid rgba(255,255,255,0.25)",cursor:"pointer",
                    }}>
                      <span style={{fontSize:14,display:"inline-flex"}}><TagIcon tag={tp} size={14}/></span>
                      <span style={{fontSize:11,fontWeight:700,color:"#fff"}}>{label}</span>
                    </div>
                  );
                })()}
                {displayTag === "debt" && !tagPickerOpen && (
                  <div style={{display:"flex",alignItems:"center",gap:6,marginTop:7}}>
                    <input
                      type="number" inputMode="decimal" min="0"
                      placeholder={`Сума боргу, ${curSym()}`}
                      value={debtInput}
                      onChange={e=>setDebtInput(e.target.value)}
                      onKeyDown={e=>{ if(e.key==="Enter") onAction("setTag",{...booking,tag:"debt",debtAmount:Math.max(0,Number(debtInput)||0)}); }}
                      style={{
                        flex:1,padding:"7px 10px",borderRadius:10,
                        border:"1px solid rgba(255,255,255,0.18)",background:"rgba(0,0,0,0.22)",color:"#fff",
                        fontSize:12,outline:"none",boxSizing:"border-box",
                      }}
                    />
                    <button onClick={()=>onAction("setTag",{...booking,tag:"debt",debtAmount:Math.max(0,Number(debtInput)||0)})} style={{
                      padding:"7px 12px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",
                      background:"rgba(0,0,0,0.25)",color:"#fff",fontSize:12,fontWeight:800,
                    }}>Зберегти</button>
                  </div>
                )}
                {tagPickerOpen && (
                  <div style={{display:"grid",gridTemplateColumns:"repeat(2,1fr)",gap:7,paddingTop:displayTag?8:0}}>
                    {TAG_PRESETS.map(tp=>(
                      <button key={tp.id} onClick={()=>{ onAction("setTag",{...booking,tag: displayTag===tp.id?null:tp.id}); setTagPickerOpen(false); }} style={{
                        display:"flex",alignItems:"center",justifyContent:"center",gap:6,
                        padding:"9px 4px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
                        border: displayTag===tp.id ? "1.5px solid rgba(255,255,255,0.6)" : "1px solid rgba(255,255,255,0.18)",
                        background: displayTag===tp.id ? "rgba(0,0,0,0.3)" : "rgba(0,0,0,0.22)",
                      }}>
                        <span style={{fontSize:15,display:"inline-flex"}}><TagIcon tag={tp} size={14}/></span>
                        <span style={{fontSize:11,fontWeight:700,color:"rgba(255,255,255,.85)"}}>{tp.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Queue */}
          {queueEntries.length > 0 && (
            <div style={{padding:"10px 14px",borderBottom:`1px solid ${ink(0.06)}`}}>
              <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:GOLD,textTransform:"uppercase",marginBottom:6}}>
                <MetalIcon name="hourglass" size={16} style={{marginRight:5}}/>Черга ({queueEntries.length})
              </div>
              {queueEntries.map((e, i) => (
                <div key={e.uid||i} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0",borderBottom: i < queueEntries.length-1 ? `1px solid ${ink(0.04)}` : "none"}}>
                  <div style={{width:16,height:16,borderRadius:5,background:ink(0.07),display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:800,color:GOLD,flexShrink:0}}>{i+1}</div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:12,fontWeight:700,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{e.name || "—"}</div>
                    {e.phone && <div style={{fontSize:11,color:DIM}}>{e.phone}</div>}
                  </div>
                  {e.uid && (() => {
                    const dateStr = booking.date || (() => {
                      const d = new Date(); d.setHours(0,0,0,0);
                      d.setDate(d.getDate() + (booking.day || 0));
                      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
                    })();
                    const hh = String(Math.floor(booking.startMin/60)).padStart(2,'0');
                    const mm = String(booking.startMin%60).padStart(2,'0');
                    const slotKey = `${queuePre(booking)}${dateStr}_${hh}:${mm}`;
                    return (
                      <button aria-label="Прибрати з черги" onClick={() => update(iRef(), {
                        [`queue/${slotKey}/entries/${e.uid}`]: null,
                        [`userQueue/${e.uid}/${slotKey}`]: null,
                      }).catch(()=>{})}
                        style={{width:22,height:22,borderRadius:7,border:"none",cursor:"pointer",flexShrink:0,
                          background:"rgba(239,68,68,0.15)",color:"rgba(248,113,113,0.9)",fontSize:11,fontWeight:800,
                          display:"flex",alignItems:"center",justifyContent:"center"}}>✕</button>
                    );
                  })()}
                </div>
              ))}
            </div>
          )}

          </div>{/* /win-cols */}

          {/* Низ: «Не прийшов» і «Скасувати запис» — пара однакових кнопок (на ПК — по центру) */}
          {!isPastLocked || hasStarted || isNoshow ? (
          <div className="modal-footer" style={{gap:8,padding:"12px 14px 16px",marginTop:8,borderTop:`1px solid ${ink(0.05)}`}}>
          {/* Неявка: лише для запису, що вже почався; повторний тап повертає «прийшов» */}
          {(hasStarted || isNoshow) && (
            <button onClick={() => { onAction(isNoshow ? "attended" : "noshow", booking); _close(); }} style={{
              width:"100%",margin:0,padding:"12px 10px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              // «Не прийшов» — нейтральна (не плутати з червоним «Скасувати запис»)
              border:`1px solid ${isNoshow ? `${GREEN}55` : ink(0.14)}`,
              background:isNoshow ? `${GREEN}14` : ink(0.06),
              color:isNoshow ? GREEN : TEXT,fontSize:13,fontWeight:800,
            }}>{isNoshow ? "↺ Клієнт прийшов" : <span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="ban" size={20}/>Не прийшов</span>}</button>
          )}

          {!isPastLocked && (
            <button onClick={() => { onAction("cancel", booking); _close(); }} style={{
              width:"100%",padding:"12px 10px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
              border:"1px solid rgba(239,68,68,0.38)",background:"rgba(239,68,68,0.12)",boxShadow:"inset 0 1px 0 rgba(255,255,255,0.12)",
              color:"#fca5a5",fontSize:13,fontWeight:800,
            }}>Скасувати запис</button>
          )}
          </div>
          ) : null}

          {/* Минулий запис: замість скасування — пояснення */}
          {isPastLocked && (
            <div style={{
              width:"100%",padding:"10px",textAlign:"center",
              borderTop:`1px solid ${ink(0.05)}`,
              color:TEXT_FAINT,fontSize:11,fontWeight:600,
              marginTop:4,marginBottom:20,
            }}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="lock" size={18}/>Минулий запис — змінити чи скасувати не можна</span></div>
          )}

        </div>
      </div>
    </>
  );
}

function NewBookingModal({ data, onClose, onConfirm, settings, bookings = [], openSlots = {} }) {
  const { BG, BG_DEEP, SURFACE, SURF_HI, SURF_LO, BORDER, TEXT, DIM, FAINT, ACCENT, ACC_HI, SO, SI , GLOW, SHADE, INK } = useContext(ThemeContext);
  const glow=a=>`rgba(${GLOW},${a})`,shade=a=>`rgba(${SHADE},${a})`,ink=a=>`rgba(${INK},${a})`;
  const SURFACE_HI = SURF_HI, SURFACE_LO = SURF_LO, TEXT_DIM = DIM, TEXT_FAINT = FAINT, ACCENT_HI = ACC_HI, SHADOW_OUT = SO, SHADOW_IN = SI;
  const timeStep = data?.freeSnap ? 5 : (settings.snapMin || 30);
  const timeItems = useMemo(()=>{
    const arr=[];
    for(let m=Math.round(settings.workStart*60); m<Math.round(settings.workEnd*60); m+=timeStep)
      arr.push({label:fmtTime(m), value:m});
    return arr;
  },[settings.workStart, settings.workEnd, timeStep]);

  const activeServices = useMemo(()=>
    settings.services.filter(s=>s.active)
  ,[settings.services]);

  const [search,     setSearch]     = useState("");
  const [selStudent, setSelStudent] = useState(null);
  const [phone,      setPhone]      = useState("");
  const [newName,    setNewName]    = useState("");
  const [newPhone,   setNewPhone]   = useState("");
  const [dateOffset, setDateOffset] = useState(0);
  const [timeVal,    setTimeVal]    = useState(null);
  const [svcId,      setSvcId]      = useState(null);
  const [durSel,     setDurSel]     = useState(null); // null = тривалість послуги
  const [addonIds,   setAddonIds]   = useState([]);
  const [usePkg,     setUsePkg]     = useState(true);
  const [note,       setNote]       = useState("");
  const [debtAmount, setDebtAmount] = useState("");
  const [newTag,     setNewTag]     = useState(null); // ручна мітка: id довільної мітки
  const [students,   setStudents]   = useState([]);
  const [closing,    setClosing]    = useState(false);
  const [step,       setStep]       = useState(0);     // крок майстра запису
  const [leaving,    setLeaving]    = useState(false); // анімація зникнення кроку
  const [calMonth,   setCalMonth]   = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [debtOn,     setDebtOn]     = useState(false);
  const [skipDT,     setSkipDT]     = useState(false); // відкрито з конкретного слота — дата й час уже відомі
  const [dragY,      setDragY]      = useState(0);     // свайп вниз для закриття
  const dragRef = useRef(null);
  const askPhoneRef = useRef(false); // поле телефону на останньому кроці вже показано — не ховаємо, поки людина вводить номер
  const [staffM,     setStaffM]     = useState([]); // салон: склад майстрів (для рядка «Майстер»)
  useEffect(()=>onValue(iRef("staff"), snap => setStaffM(snap.exists() ? normStaff(snap.val(), auth.currentUser?.uid || "") : []), ()=>{}),[]);
  const activeM = staffM.length>1 ? staffM.find(m=>m.id===getActiveMaster()) : null;

  useEffect(()=>{
    const r = iRef( "users");
    const handler = onValue(r, snap => {
      const d = snap.val() || {};
      setStudents(Object.entries(d).map(([uid, u]) => {
        const p = u.profile || {};
        return { id:uid, name:p.name||u.name||"Клієнт", phone:p.phone||u.phone||"", packages:normPackages(u.packages) };
      }).filter(s=>s.name!=="Клієнт"||s.phone));
    });
    return () => off(r, "value", handler);
  }, []);

  useEffect(()=>{
    if(data){
      const snapped = timeItems.find(t=>t.value>=(data.startMin??settings.workStart*60));
      setTimeVal(data.fromSlot && data.startMin != null ? data.startMin : snapped?.value ?? timeItems[0]?.value ?? null); // зі слота — рівно його час (09:15)
      askPhoneRef.current = false;
      setDateOffset(Math.max(0, data.day??0));
      setSearch(""); setSelStudent(null); setPhone("");
      setNewName(""); setNewPhone(""); setNote("");
      setDebtAmount("");
      setSvcId(null); setDurSel(null);
      setAddonIds([]);
      setNewTag(null); setDebtOn(false); setUsePkg(true);
      setStep(0); setLeaving(false); setSkipDT(!!data.fromSlot); setDragY(0);
      const d0 = new Date(); d0.setDate(d0.getDate() + Math.max(0, data.day ?? 0));
      setCalMonth(new Date(d0.getFullYear(), d0.getMonth(), 1));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[!!data]);

  // Форма відкрита з чату («Записати»): клієнт уже обраний
  useEffect(() => {
    if (!data?.studentId || selStudent) return;
    const s = students.find(x => x.id === data.studentId);
    if (s) { setSelStudent(s); setPhone(s.phone); setSearch(""); setStep(x => x === 0 ? 1 : x); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.studentId, students]);

  const sortedStudents = useMemo(() => {
    const lastBooked = {};
    bookings.forEach(b => {
      if (b.userId && b.createdAt && (!lastBooked[b.userId] || b.createdAt > lastBooked[b.userId]))
        lastBooked[b.userId] = b.createdAt;
    });
    return [...students].sort((a, b) => {
      const la = lastBooked[a.id] || 0;
      const lb = lastBooked[b.id] || 0;
      if (la || lb) return lb - la;
      return a.name.localeCompare(b.name, "uk");
    });
  }, [students, bookings]);

  useBackClose(!!data, () => setClosing(true)); // системна «назад» закриває форму, а не вкладку
  if(!data && !closing) return null;

  const isNewStudent = selStudent?.id === "new";
  const selSvc    = activeServices.find(s=>s.id===svcId) ?? null;
  // Допуслуги вибраної послуги: ціна додається до запису, хвилини — до його тривалості
  const svcAddons = normAddons(selSvc?.addons);
  const chosenAddons = pickAddons(selSvc, addonIds);
  const axTotals = addonsTotals(chosenAddons);
  const totalDur = selSvc ? selSvc.duration + axTotals.minutes : 0;
  // Пакет клієнта, який можна списати на цю послугу в обрану дату
  const pkgDateStr = (() => { const d0 = new Date(); d0.setHours(0,0,0,0); d0.setDate(d0.getDate() + dateOffset); return `${d0.getFullYear()}-${String(d0.getMonth()+1).padStart(2,"0")}-${String(d0.getDate()).padStart(2,"0")}`; })();
  const availPkg = (selSvc && selStudent && selStudent.id !== "new") ? pickPackage(selStudent.packages || [], selSvc.id, pkgDateStr, normTz(settings.timeZone)) : null;
  const pkgOn = !!availPkg && usePkg;
  const finalName = isNewStudent ? newName.trim() : selStudent ? selStudent.name : search.trim();
  const finalPhone= isNewStudent ? newPhone.trim() : phone || (selStudent?.phone ?? "");
  const dur = durSel ?? (selSvc ? totalDur : 60);
  const nbDateStr = (() => {
    const t = new Date(); t.setHours(0,0,0,0); t.setDate(t.getDate() + dateOffset);
    return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
  })();
  // Ціна як у клієнта на цей самий час: своя ціна або знижка клієнта, надбавка чи фіксована ціна слота, тариф на дату
  const daySlots = openSlots[nbDateStr] || {};
  const nbFixed = timeVal != null ? daySlots[fmtTime(timeVal)]?.fixedPrice || null : null;
  const nbSurcharge = timeVal != null && !nbFixed ? rangeSurcharge(m => daySlots[fmtTime(m)], timeVal, dur) : 0;
  const nbTerms = selStudent && !isNewStudent ? termsOf(selStudent.id) : {};
  const nbTotal = !selSvc ? 0 : pkgOn ? axTotals.price : nbFixed ? nbFixed + axTotals.price
    : tariffPrice({ serviceId: selSvc.id, durMin: dur, addons: addonsSnapshot(chosenAddons), addonsPrice: axTotals.price, ...nbTerms }, settings.services, nbDateStr, nbSurcharge);
  // Групова послуга: учасники тієї самої групи не роблять час зайнятим, поки є місця
  const joinable = (x, start) => !!selSvc && isGroupService(selSvc) && !!x.groupKey && x.serviceId === selSvc.id && x.startMin === start
    && bookings.filter(y => y.groupKey === x.groupKey && y.serviceId === x.serviceId && y.status !== "cancelled").length < capacityOf(selSvc);
  // Перетин з активним записом того дня (скасовані та vip-слоти не рахуємо) або вихід за робочі години
  const durOutside = !!selSvc && timeVal != null && timeVal + dur > settings.workEnd * 60;
  const durBusy = !!selSvc && timeVal != null && bookings.some(x =>
    x.status !== "cancelled" && x.type !== "vip-slot" && x.startMin != null && x.durMin && !joinable(x, timeVal) &&
    (x.date || (() => { const t = new Date(); t.setHours(0,0,0,0); t.setDate(t.getDate() + (x.day || 0)); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`; })()) === nbDateStr &&
    timeVal < x.startMin + x.durMin && timeVal + dur > x.startMin);
  const readyToConfirm = finalName.length > 1 && !!selSvc && timeVal != null && !durOutside && !durBusy;
  // Новому клієнту й клієнту без номера потрібен повний телефон
  const phoneMissing = isNewStudent ? !phoneOk(newPhone) : !selStudent?.phone && !phoneOk(phone);
  if (phoneMissing && step === 4) askPhoneRef.current = true;
  const canConfirm  = readyToConfirm && !phoneMissing;

  const q        = search.toLowerCase().trim();
  const filtered = q ? sortedStudents.filter(s=>s.name.toLowerCase().includes(q)||s.phone.includes(q)) : sortedStudents;

  const SL = ({children})=>(
    <div style={{fontSize:11,fontWeight:700,letterSpacing:1.2,color:TEXT_FAINT,
      textTransform:"uppercase",marginBottom:7}}>{children}</div>
  );

  const _close = () => setClosing(true);

  const handleConfirm = () => {
    if(!canConfirm) return;
    const today = new Date(); today.setHours(0,0,0,0);
    const d = new Date(today); d.setDate(d.getDate() + dateOffset);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    onConfirm({
      id:`b-${Date.now()}`,
      day:dateOffset, date:dateStr, startMin:timeVal, durMin:dur,
      name:finalName, phone:finalPhone, serviceId:selSvc.id, serviceName:selSvc.name || "",
      type:selSvc.type||"private", status:"confirmed",
      hoursDone:0, categoryId:null, isVipOnly:false,
      // Новий клієнт із номером, який уже є в списку, — той самий клієнт (без дубля картки)
      userId: (!isNewStudent && selStudent?.id) ? selStudent.id : students.find(s => digitsOf(s.phone) === digitsOf(finalPhone))?.id || null,
      ...(!pkgOn && nbTotal > 0 && { price: nbTotal }),
      ...(!pkgOn && nbSurcharge > 0 && { surcharge: nbSurcharge }),
      ...(!pkgOn && !nbFixed && nbTerms.discount > 0 && { discount: nbTerms.discount }),
      ...(note.trim() && { note:note.trim() }),
      ...(Number(debtAmount) > 0 && { debtAmount: Number(debtAmount) }),
      ...(newTag && { tag: newTag, tagManual: true }),
      ...(debtTagOn && { tag: "debt", tagManual: true }),
      ...(chosenAddons.length && { addons: addonsSnapshot(chosenAddons), addonsPrice: axTotals.price }),
      ...(bufferOf(selSvc) > 0 && { bufferMin: bufferOf(selSvc) }),
      ...(pkgOn && { packageId: availPkg.id, packageName: availPkg.name }),
      ...(isGroupService(selSvc) && { groupKey: groupKeyOf(dateStr, fmtTime(timeVal)), groupCap: capacityOf(selSvc) }),
    });
    _close();
  };

  // ── Майстер у 5 кроків: окремі модалки з пружинною анімацією ──
  const STEPS = [
    { k:"cl",  t:"Клієнт",          ic:"user" },
    { k:"svc", t:"Послуга",         ic:"list" },     // послуга до часу: на кроці «Час» видно лише години, куди вона вміщається
    { k:"d",   t:"Дата",            ic:"calendar" },
    { k:"t",   t:"Час початку",     ic:"clock" },
    { k:"fin", t:"Мітки та деталі", ic:"tag" },
  ];
  const curStep = STEPS[Math.min(step, STEPS.length-1)];
  const go = (n) => { if (leaving || n === step) return; setLeaving(true); setTimeout(() => { setStep(n); setLeaving(false); }, 200); };
  // Відкрито з слота (дата й час відомі): клієнт → послуга → деталі
  const next = () => go(skipDT && step === 1 ? 4 : step + 1);
  const prev = () => go(skipDT && step === 4 ? 1 : step - 1);

  const today0 = (() => { const t = new Date(); t.setHours(0,0,0,0); return t; })();
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const byDate = {};
  bookings.forEach(x => {
    if (x.status === "cancelled" || x.type === "vip-slot" || x.startMin == null || !x.durMin) return;
    const ds = x.date || (() => { const t = new Date(today0); t.setDate(t.getDate() + (x.day || 0)); return ymd(t); })();
    (byDate[ds] = byDate[ds] || []).push(x);
  });
  const nowM = (() => { const n = new Date(); return n.getHours()*60 + n.getMinutes(); })();
  const slotState = (ds, m, isToday) => (isToday && m < nowM) ? "past"
    : (byDate[ds] || []).some(x => m >= x.startMin && m < x.startMin + x.durMin && !joinable(x, m)) ? "busy" : "free";
  const isClosed = (ds) => {
    const ov = (settings.dateOverrides || []).find(o => o?.date === ds);
    if (ov) return ov.type === "closed";
    const dow = (new Date(ds + "T12:00:00").getDay() + 6) % 7;
    const ws = (settings.weekSchedule || [])[dow] || {};
    return ws.enabled === false || (!ws.start && (settings.weekends || []).includes(dow));
  };
  const lunchOn = settings.lunchEnabled ?? true;
  const lS = (settings.lunchStart ?? 12) * 60, lE = (settings.lunchEnd ?? 13) * 60;
  const weMin = Math.round(settings.workEnd * 60);
  const fitsAt = (tv, d) => tv != null && tv + d <= weMin &&
    !(byDate[nbDateStr] || []).some(x => tv < x.startMin + x.durMin && tv + d > x.startMin && !joinable(x, tv));
  const fits = (d) => fitsAt(timeVal, d);
  const selDate = new Date(today0); selDate.setDate(selDate.getDate() + dateOffset);
  const dayLbl = `${_DLABELS_FULL[(selDate.getDay()+6)%7]}, ${selDate.getDate()} ${_MLABELS[selDate.getMonth()]}`;
  const MONTHS = ["Січень","Лютий","Березень","Квітень","Травень","Червень","Липень","Серпень","Вересень","Жовтень","Листопад","Грудень"];

  // Стилі: симетричні кнопки на всю ширину
  const GRID = (cols, gap = 8) => ({ display:"grid", gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`, gap });
  const BTN = (x = {}) => ({ width:"100%", minWidth:0, minHeight:46, borderRadius:14, border:`1.5px solid ${BORDER}`,
    background:SURFACE_LO, color:TEXT, fontFamily:"inherit", fontSize:14, fontWeight:700, cursor:"pointer",
    boxShadow:SHADOW_OUT, display:"flex", alignItems:"center", justifyContent:"center", gap:8, padding:"8px 12px",
    transition:"transform .1s, background .12s", ...x });
  const INP = { width:"100%", boxSizing:"border-box", padding:"11px 13px", borderRadius:14, border:`1.5px solid ${BORDER}`,
    background:SURFACE_LO, color:TEXT, fontSize:14, fontWeight:600, outline:"none", fontFamily:"inherit" };
  const btnSecondary = BTN({ minHeight:50, color:TEXT_DIM, fontSize:15, fontWeight:800 });
  const btnPrimary = (on) => BTN({ minHeight:50, border:"none", fontSize:15, fontWeight:800,
    background:on ? `linear-gradient(160deg,${GREEN},#4ade80)` : SURFACE_LO, color:on ? "#0a0d0a" : TEXT_FAINT,
    boxShadow:on ? `0 6px 20px ${GREEN}55` : SHADOW_OUT, cursor:on ? "pointer" : "default" });
  const BackBtn = () => <button onClick={prev} style={btnSecondary}><span>‹</span><span>Назад</span></button>;
  const NextBtn = ({ on }) => <button disabled={!on} onClick={next} style={btnPrimary(on)}><span>Далі</span><span>›</span></button>;

  const clientOk = isNewStudent ? newName.trim().length > 1 : !!selStudent;

  // «Повторити минулий запис»: остання послуга й час цього клієнта
  const lastB = (!isNewStudent && selStudent) ? bookings
    .filter(x => x.userId === selStudent.id && x.status !== "cancelled" && x.type !== "vip-slot" && x.startMin != null && activeServices.some(sv => sv.id === x.serviceId))
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0))[0] : null;
  const lastSvc = lastB ? activeServices.find(x => x.id === lastB.serviceId) : null;
  const repeatLast = () => {
    setSvcId(lastSvc.id); setAddonIds([]); setDurSel(null);
    if (!skipDT) {
      // найближчий такий самий день тижня (до 9 тижнів), де цей час вільний
      const wd = lastB.date ? new Date(lastB.date + "T12:00:00").getDay() : null;
      let found = null;
      for (let i = 0; i < 63 && found == null; i++) {
        const dt = new Date(today0); dt.setDate(dt.getDate() + i);
        if (wd != null && dt.getDay() !== wd) continue;
        if (!isClosed(ymd(dt)) && slotState(ymd(dt), lastB.startMin, i === 0) === "free") found = i;
      }
      if (found == null) { go(2); return; }
      const d = new Date(today0); d.setDate(d.getDate() + found);
      setDateOffset(found); setTimeVal(lastB.startMin); setCalMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    }
    go(4);
  };
  const repeatCard = lastSvc && step === 1 && (
    <button onClick={repeatLast} style={BTN({justifyContent:"flex-start",textAlign:"left",marginBottom:12,border:`1.5px solid ${GOLD}66`,background:`${GOLD}14`})}>
      <span style={{display:"inline-flex"}}><MetalIcon name="refresh" size={22}/></span>
      <span style={{display:"flex",flexDirection:"column",minWidth:0}}>
        <span>Повторити минулий запис</span>
        <span style={{fontSize:12,color:TEXT_DIM,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
          {lastSvc.name} · {fmtTime(lastB.startMin)}{!skipDT && lastB.date && <> · {_DLABELS_FULL[(new Date(lastB.date + "T12:00:00").getDay() + 6) % 7]}</>}
        </span>
      </span>
    </button>
  );

  // Свайп вниз по шапці — закрити
  const swipe = {
    onTouchStart: e => { dragRef.current = e.touches[0].clientY; },
    onTouchMove: e => { if (dragRef.current != null) setDragY(Math.max(0, e.touches[0].clientY - dragRef.current)); },
    onTouchEnd: () => { dragRef.current = null; if (dragY > 90) _close(); else setDragY(0); },
  };
  const debtTagOn = debtOn || Number(debtAmount) > 0;

  const body = () => {
    if (curStep.k === "cl") {
      if (isNewStudent) return (
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          <SL>Новий клієнт</SL>
          <input type="text" placeholder="Прізвище, ім'я, по батькові" value={newName} onChange={e=>setNewName(e.target.value)} style={INP}/>
          <PhoneField placeholder="+380..." value={newPhone} onChange={setNewPhone} inputStyle={INP}/>
        </div>
      );
      return (
        <>
          <div style={{display:"flex",alignItems:"center",gap:8,padding:"10px 13px",borderRadius:14,background:SURFACE_LO,border:`1.5px solid ${BORDER}`,boxShadow:SHADOW_IN}}>
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={TEXT_FAINT} strokeWidth="2.5" strokeLinecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
            <input type="text" placeholder="Пошук за ПІБ або телефоном" value={search} onChange={e=>setSearch(e.target.value)}
              style={{flex:1,minWidth:0,background:"none",border:"none",outline:"none",color:TEXT,fontSize:14,fontWeight:600,fontFamily:"inherit"}}/>
            {search && <button aria-label="Очистити пошук" onClick={()=>setSearch("")}
              style={{background:"none",border:"none",cursor:"pointer",color:TEXT_FAINT,fontSize:18,padding:0,lineHeight:1}}>×</button>}
          </div>
          <div style={{...GRID(1,6),marginTop:10}}>
            <button onClick={()=>{setSelStudent({id:"new",name:"",phone:""});setNewName(q.length>1?search.trim():"");setNewPhone("");setSearch("");}}
              style={BTN({color:GREEN,border:`1.5px solid ${GREEN}55`,background:`${GREEN}14`})}>
              <span style={{fontSize:18,lineHeight:1}}>+</span><span>{q.length>1 ? `Додати «${search.trim()}»` : "Новий клієнт"}</span>
            </button>
            {filtered.map(s => {
              const on = selStudent?.id === s.id;
              return (
                <button key={s.id} onClick={()=>{setSelStudent(s);setPhone(s.phone);setSearch("");next();}}
                  style={BTN({justifyContent:"space-between",textAlign:"left",...(on && {border:`1.5px solid ${GOLD}`,background:`${GOLD}1f`})})}>
                  <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{s.name}</span>
                  <span style={{fontSize:12,color:TEXT_FAINT,fontWeight:600,whiteSpace:"nowrap"}}>{s.phone}</span>
                </button>
              );
            })}
            {q && !filtered.length && <div style={{padding:10,fontSize:12,color:TEXT_FAINT,textAlign:"center"}}>Не знайдено</div>}
          </div>
        </>
      );
    }
    if (curStep.k === "d") {
      const y = calMonth.getFullYear(), mo = calMonth.getMonth();
      const first = (new Date(y, mo, 1).getDay() + 6) % 7, nd = new Date(y, mo + 1, 0).getDate();
      const canPrev = y > today0.getFullYear() || (y === today0.getFullYear() && mo > today0.getMonth());
      const cells = [];
      for (let i = 0; i < first; i++) cells.push(<div key={"e"+i}/>);
      for (let d = 1; d <= nd; d++) {
        const dt = new Date(y, mo, d), ds = ymd(dt), past = dt < today0, isToday = +dt === +today0;
        const sel = ds === nbDateStr, closed = isClosed(ds);
        const free = !past && timeItems.some(t => slotState(ds, t.value, isToday) === "free");
        const wk = (dt.getDay() + 6) % 7 >= 5;
        cells.push(
          <button key={ds} disabled={past} onClick={()=>{
            const off = Math.round((dt - today0) / 864e5);
            setDateOffset(off);
            if (timeVal != null && slotState(ds, timeVal, isToday) !== "free") setTimeVal(null);
            next();
          }} style={BTN({minHeight:42,padding:0,flexDirection:"column",gap:3,fontSize:14,fontWeight:800,
            opacity:past?0.42:closed?0.65:1,cursor:past?"default":"pointer",
            color:sel?"#1a1200":wk?ACCENT:TEXT,
            ...(sel && {background:`linear-gradient(165deg,${GOLD},#e6a800)`,border:`1.5px solid ${GOLD}`,boxShadow:`0 4px 12px ${GOLD}55`}),
            ...(isToday && !sel && {border:`1.5px solid ${GOLD}`})})}>
            <span>{d}</span>
            <span style={{width:4,height:4,borderRadius:"50%",background:past?"transparent":sel?"#1a1200":free?GREEN:RED}}/>
          </button>
        );
      }
      return (
        <>
          <div style={{display:"grid",gridTemplateColumns:"46px 1fr 46px",gap:8,alignItems:"center",marginBottom:10}}>
            <button aria-label="Попередній місяць" disabled={!canPrev} onClick={()=>setCalMonth(new Date(y,mo-1,1))} style={BTN({padding:0,fontSize:20,opacity:canPrev?1:0.3})}>‹</button>
            <div style={{textAlign:"center",fontSize:15,fontWeight:800,color:TEXT}}>{`${MONTHS[mo]} ${y}`}</div>
            <button aria-label="Наступний місяць" onClick={()=>setCalMonth(new Date(y,mo+1,1))} style={BTN({padding:0,fontSize:20})}>›</button>
          </div>
          <div style={GRID(7,5)}>
            {_DLABELS.map((l,i)=><div key={l} style={{textAlign:"center",fontSize:11,fontWeight:700,color:i>=5?ACCENT:TEXT_FAINT,paddingBottom:2}}>{l}</div>)}
            {cells}
          </div>
          <div style={{display:"flex",justifyContent:"center",gap:14,marginTop:10,fontSize:11,color:TEXT_FAINT}}>
            <span style={{display:"inline-flex",alignItems:"center",gap:5}}><span style={{width:6,height:6,borderRadius:"50%",background:GREEN}}/><span>є вільний час</span></span>
            <span style={{display:"inline-flex",alignItems:"center",gap:5}}><span style={{width:6,height:6,borderRadius:"50%",background:RED}}/><span>все зайнято</span></span>
          </div>
        </>
      );
    }
    if (curStep.k === "t") {
      const isToday = dateOffset === 0;
      // «busy» — зайнято або обрана послуга (з допуслугами) сюди не вміщається
      const st = timeItems.map(t => { const s0 = slotState(nbDateStr, t.value, isToday); return { ...t, s: s0 === "free" && selSvc && !fitsAt(t.value, dur) ? "busy" : s0 }; });
      const freeCnt = st.filter(t => t.s === "free").length;
      return (
        <>
          <SL>{`${dayLbl} · вільно ${freeCnt}`}</SL>
          {isClosed(nbDateStr) && <div style={{fontSize:12,color:ACCENT,marginBottom:8}}>Цей день у розкладі вихідний</div>}
          <div style={GRID(4,6)}>
            {st.filter(t => t.s !== "past").map(t => {
              const busy = t.s === "busy", on = t.value === timeVal && !busy;
              const lunch = lunchOn && t.value >= lS && t.value < lE;
              return (
                <button key={t.value} disabled={busy} onClick={()=>{setTimeVal(t.value);next();}} style={BTN({
                  minHeight:44,padding:0,fontSize:15,fontWeight:800,
                  ...(busy && {opacity:0.5,textDecoration:"line-through",cursor:"default",boxShadow:"none"}),
                  ...(lunch && !on && {background:"repeating-linear-gradient(45deg,#1a1b1f,#1a1b1f 6px,#222428 6px,#222428 12px)",color:TEXT_DIM,boxShadow:"none"}),
                  ...(on && {background:`linear-gradient(160deg,${BLUE},#3b7ae8)`,border:`1.5px solid ${BLUE}`,color:"#fff",boxShadow:`0 0 14px ${BLUE}77`})})}>
                  {t.label}
                </button>
              );
            })}
          </div>
          {!freeCnt && <div style={{fontSize:12,color:TEXT_FAINT,textAlign:"center",marginTop:10}}>Вільного часу немає — оберіть іншу дату</div>}
        </>
      );
    }
    if (curStep.k === "svc") return (
      <div style={GRID(1,6)}>
        {activeServices.map(s => {
          const on = s.id === svcId, c = colorOf(s.colorId || (s.type==="school"?"green":"yellow")), ok = !skipDT || fits(s.duration); // час відомий лише при відкритті зі слота
          return (
            <button key={s.id} onClick={()=>{ if (s.id!==svcId) { setSvcId(s.id); setAddonIds([]); } setDurSel(null); next(); }}
              style={BTN({justifyContent:"space-between",textAlign:"left",
                ...(on && {background:`${c}1a`,border:`1.5px solid ${c}`,boxShadow:`0 4px 14px ${c}2a`})})}>
              <span style={{width:9,height:9,borderRadius:"50%",background:c,flexShrink:0}}/>
              <span style={{display:"flex",flexDirection:"column",minWidth:"min-content",maxWidth:"75%",flex:1}}>
                <span style={{overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflowWrap:"break-word",lineHeight:1.25}}>{s.name}</span>
                {!ok && <span style={{fontSize:11,color:RED,fontWeight:600}}>Не вміщається в цей час</span>}
              </span>
              <span style={{fontSize:12,fontWeight:700,color:on?c:TEXT_FAINT,textAlign:"right",minWidth:0}}><span style={{whiteSpace:"nowrap"}}>{money(effectivePrice(s, nbDateStr))}</span>{" · "}<wbr/><span style={{whiteSpace:"nowrap"}}>{durShort(s.duration)}</span></span>
            </button>
          );
        })}
        {!activeServices.length && <div style={{fontSize:12,color:TEXT_FAINT,textAlign:"center"}}>Немає активних послуг</div>}
      </div>
    );
    // Мітки та деталі
    const need = [];
    if (finalName.length <= 1) need.push("клієнта");
    if (timeVal == null) need.push("час");
    if (!selSvc) need.push("послугу");
    const msg = need.length ? `Оберіть ${need.join(", ")}, щоб створити запис`
      : durOutside ? "Запис виходить за робочий час — оберіть раніший час або коротшу послугу"
      : durBusy ? "Цей час уже зайнятий — оберіть інший"
      : phoneMissing ? "Введіть повний номер телефону" : null;
    return (
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div>
          <SL>Мітки</SL>
          <div style={GRID(2)}>
            {(tl => tl.map((tp, ti) => {
              const isDebt = tp.id === "debt";
              const on = isDebt ? debtTagOn : newTag === tp.id;
              return (
                <button key={tp.id} type="button" onClick={()=>{
                  if (isDebt) { if (debtTagOn) { setDebtOn(false); setDebtAmount(""); } else { setDebtOn(true); setNewTag(null); } }
                  else { setNewTag(on ? null : tp.id); setDebtOn(false); setDebtAmount(""); } // мітка одна, як і в картці запису
                }} style={BTN({
                  ...(ti === tl.length - 1 && tl.length % 2 === 1 && {gridColumn:"1 / -1"}), // непарна остання — на всю ширину, щоб був симетричний ряд
                  ...(on && {border:`1.5px solid ${tp.color}`,background:`color-mix(in srgb,${tp.color} 22%,${SURFACE_LO})`,boxShadow:`0 0 10px color-mix(in srgb,${tp.color} 40%,transparent)`})})}>
                  <span style={{display:"inline-flex"}}><TagIcon tag={tp} size={14}/></span><span>{tp.label}</span>
                </button>
              );
            }))(TAG_PRESETS.filter(t => t.id !== "first"))}
          </div>
          {debtTagOn && (
            <input type="number" inputMode="decimal" min="0" autoFocus placeholder={`Сума боргу, ${curSym()}`}
              value={debtAmount} onChange={e=>setDebtAmount(e.target.value)} style={{...INP,marginTop:8}}/>
          )}
        </div>

        {selSvc && isGroupService(selSvc) && (
          <div style={{padding:"9px 13px",borderRadius:14,background:`${BLUE}14`,border:`1px solid ${BLUE}30`,fontSize:12,color:TEXT_DIM,lineHeight:1.5}}>
            <MetalIcon name="users" size={18} style={{marginRight:5}}/>{`Групова послуга, до ${capacityOf(selSvc)} місць. Запис приєднається до наявної групи на цей час або створить нову; якщо місць немає — його буде відхилено.`}</div>
        )}

        {selSvc && svcAddons.length > 0 && (
          <div>
            <SL>Допуслуги</SL>
            <div style={GRID(2,6)}>
              {svcAddons.map((a, ai) => {
                const on = addonIds.includes(a.id);
                return (
                  <button key={a.id} type="button" onClick={()=>setAddonIds(ids=>on?ids.filter(x=>x!==a.id):[...ids,a.id])}
                    style={BTN({flexDirection:"column",gap:2,fontSize:13,...(ai === svcAddons.length - 1 && svcAddons.length % 2 === 1 && {gridColumn:"1 / -1"}),...(on ? {border:`1.5px solid ${GOLD}`,background:`${GOLD}1f`} : {color:TEXT_DIM})})}>
                    <span>{a.name}</span>
                    <span style={{fontSize:11,opacity:0.75,fontWeight:600}}>{`${money(a.price)}${a.minutes>0?` · +${minutesText(a.minutes)}`:""}`}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {availPkg && (
          <button type="button" onClick={()=>setUsePkg(v=>!v)} style={BTN({justifyContent:"flex-start",textAlign:"left",
            ...(pkgOn && {border:`1.5px solid ${GREEN}`,background:`${GREEN}1a`})})}>
            <span style={{display:"inline-flex"}}><MetalIcon name="ticket" size={22}/></span>
            <span style={{flex:1}}>Списати з пакета «{availPkg.name}» <span style={{color:TEXT_DIM,fontWeight:600}}>(лишилось {availPkg.left})</span></span>
            <span style={{color:pkgOn?GREEN:TEXT_FAINT}}>{pkgOn?"✓":"○"}</span>
          </button>
        )}

        {selSvc && (
          <div>
            <SL>{"Тривалість"}</SL>
            <DurPicker value={dur} onChange={v=>setDurSel(v)}/>
          </div>
        )}

        {askPhoneRef.current && finalName.length > 1 && (
          <div>
            <SL>Телефон клієнта</SL>
            <PhoneField placeholder="+380..." value={isNewStudent ? newPhone : phone} onChange={isNewStudent ? setNewPhone : setPhone} inputStyle={INP}/>
          </div>
        )}

        <input type="text" placeholder="Примітка" value={note} onChange={e=>setNote(e.target.value)} style={INP}/>

        {selSvc && (
          <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 13px",borderRadius:14,background:`${GOLD}14`,border:`1px solid ${GOLD}30`}}>
            <span style={{display:"inline-flex"}}><MetalIcon name="coin" size={22}/></span>
            <div style={{fontSize:15,fontWeight:800,color:GOLD}}>{money(nbTotal)}</div>
            <div style={{fontSize:12,color:TEXT_DIM}}>{`· ${durText(dur)}`}</div>
            {timeVal!=null && <div style={{marginLeft:"auto",fontSize:12,color:TEXT_DIM}}>{`${fmtTime(timeVal)} → ${fmtTime(timeVal + dur)}`}</div>}
          </div>
        )}

        {msg && <div style={{fontSize:12,color:need.length ? TEXT_FAINT : ACCENT,textAlign:"center"}}>{msg}</div>}
      </div>
    );
  };

  const footer = () => {
    if (curStep.k === "cl" && isNewStudent) return <>
      <button onClick={()=>{setSelStudent(null);setNewName("");setNewPhone("");}} style={btnSecondary}><span>‹</span><span>До списку</span></button>
      <NextBtn on={clientOk}/>
    </>;
    if (curStep.k === "cl") return <>
      <button onClick={_close} style={btnSecondary}>Скасувати</button>
      <NextBtn on={clientOk}/>
    </>;
    if (curStep.k === "fin") return <>
      <BackBtn/>
      <button disabled={!canConfirm} onClick={handleConfirm} style={btnPrimary(canConfirm)}><span>Створити</span><span>✓</span></button>
    </>;
    // «Час»: лише вільний час, куди вміщається послуга (за замовчуванням підставлено першу годину дня — вона може бути зайнята)
    const timeOk = timeVal != null && !durBusy && !durOutside && slotState(nbDateStr, timeVal, dateOffset === 0) === "free";
    return <><BackBtn/><NextBtn on={curStep.k==="d" || (curStep.k==="t" ? timeOk : !!selSvc)}/></>;
  };

  // Чіпси з уже обраним — тап повертає на крок
  const chips = [
    [0, finalName.length > 1 ? finalName.split(" ").slice(0,2).join(" ") : null],
    [1, selSvc?.name],
    [2, dayLbl],
    [3, timeVal != null ? fmtTime(timeVal) : null],
  ].filter(([i, v]) => i < step && v);

  const cardAnim = closing || leaving ? `_nb-out 0.2s ease-in forwards` : `_nb-pop 0.55s cubic-bezier(0.34,1.56,0.64,1) both`;

  return (
    <>
      <style>{`
        @keyframes _nb-pop{0%{transform:scale(.5);opacity:0}60%{transform:scale(1.04);opacity:1}80%{transform:scale(.98)}100%{transform:scale(1)}}
        @keyframes _nb-out{to{transform:scale(.7);opacity:0}}
        @keyframes _nb-bg-in{from{opacity:0}to{opacity:1}}
        @keyframes _nb-bg-out{from{opacity:1}to{opacity:0}}
        ._nb-card button:not(:disabled):active{transform:scale(.96)}
      `}</style>
      <div onClick={closing ? undefined : _close} style={{
        position:"fixed",inset:0,zIndex:200,
        background:shade(0.55),
        display:"flex",alignItems:"center",justifyContent:"center",
        backdropFilter:"blur(8px)",
        animation: closing ? `_nb-bg-out 0.26s ease-in forwards` : `_nb-bg-in 0.2s ease-out`,
      }}>
        <div onClick={e=>e.stopPropagation()} style={{width:"calc(100% - 24px)",maxWidth:440,display:"flex",justifyContent:"center",
          transform:`translateY(${dragY}px)`,transition:dragRef.current != null ? "none" : "transform .25s cubic-bezier(0.34,1.56,0.64,1)"}}>
        <div key={step} className="_nb-card"
          onAnimationEnd={closing ? (e)=>{ if (e.target !== e.currentTarget) return; setClosing(false); onClose(); } : undefined}
          style={{
            position:"relative",
            width:"100%",background:BG_DEEP,
            borderRadius:24,
            boxShadow:`0 0 0 1px rgba(34,197,94,0.25), 0 16px 60px ${shade(0.6)}`,
            maxHeight:"88vh",display:"flex",flexDirection:"column",overflow:"hidden",
            pointerEvents: closing || leaving ? "none" : undefined,
            animation: cardAnim,
          }}>
          <button aria-label="Закрити" onClick={_close} style={{
            position:"absolute", top:10, right:12, zIndex:5,
            width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
            background:"none", color:"#ef4444",
            display:"flex", alignItems:"center", justifyContent:"center",
          }}><MetalIcon name="cross" size={32}/></button>

          {/* Header */}
          <div {...swipe} style={{
            padding:"8px 18px 12px",flexShrink:0,touchAction:"none",
            background:"linear-gradient(145deg,rgba(34,197,94,0.12),rgba(22,163,74,0.05))",
            borderBottom:"1px solid rgba(34,197,94,0.15)",
          }}>
            <div style={{width:36,height:4,borderRadius:2,background:"rgba(34,197,94,0.35)",margin:"0 auto 8px"}}/>
            <div style={{padding:"0 36px",textAlign:"center"}}>
              <div style={{fontSize:17,fontWeight:800,color:TEXT}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name={curStep.ic} size={28}/>{curStep.t}</span></div>
              {activeM && <div style={{marginTop:6,fontSize:12,fontWeight:600,color:TEXT_DIM,display:"flex",alignItems:"center",justifyContent:"center",gap:6,minWidth:0}}>Майстер: <span style={{width:9,height:9,borderRadius:"50%",background:activeM.color,flexShrink:0}}/><span style={{color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{activeM.name}</span></div>}
              <div style={{marginTop:5,fontSize:12,fontWeight:700,color:TEXT_FAINT}}>{`Крок ${step+1} з ${STEPS.length}`}</div>
            </div>
            <div style={{display:"flex",gap:5,justifyContent:"center",marginTop:8}}>
              {STEPS.map((s,i)=><span key={s.k} style={{width:24,height:4,borderRadius:2,background:i<=step?GREEN:ink(0.08),boxShadow:i<=step?`0 0 6px ${GREEN}99`:"none"}}/>)}
            </div>
          </div>

          {chips.length > 0 && (
            <div style={{display:"flex",flexWrap:"wrap",gap:6,justifyContent:"center",padding:"10px 14px 0",flexShrink:0}}>
              {chips.map(([i,v]) => (
                <button key={i} onClick={()=>go(i)} style={{padding:"4px 10px",borderRadius:12,border:`1px solid ${BORDER}`,background:SURFACE,boxShadow:SHADOW_OUT,
                  color:TEXT,fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"inherit",maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{v}</button>
              ))}
            </div>
          )}

          <div style={{flex:1,minHeight:0,overflowY:"auto",WebkitOverflowScrolling:"touch",scrollbarWidth:"none",padding:"14px 14px 4px"}}>
            {repeatCard}
            {body()}
          </div>

          <div style={{...GRID(2),padding:"12px 14px 14px",flexShrink:0}}>
            {footer()}
          </div>
        </div>
        </div>
      </div>
    </>
  );
}

export { BookingModalFog, NewBookingModalFog };
