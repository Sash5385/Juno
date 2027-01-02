import { useState, useEffect, useContext, useRef } from "react";
import { durHoursText, hoursText, hoursGen, hoursAcc, plural, BOOKINGS } from "../units.js";
import { MetalIcon } from "../MetalIcon";
import { onValue, get, update, push, increment } from "firebase/database";
import { iRef, auth, loadBookingsArchive, withArchive } from "../firebase";
import { normStaff, masterOf } from "../workspace";
import { LangContext } from "../App";
import { createT } from "../lang";

import { ThemeContext } from "../theme.js";
import { UICss, Card, ScrollChips, Hint } from "../ui";
import { computeBookingPrice } from "../pricing.js";
import { hasOwnSchedule, mergeMasterServices } from "../masterSettings";
import { onePerGroup, dayHourRange, periodDates, utilization, cancelStats, sources, clientStats, serviceStats, heatmap, quietestSlot, attendance, cohorts, courseStats, packageStats } from "./stats-extra";
// Зміна показника: синій ▲ / помаранчевий ▼ — розрізняються й без кольору (стрілка) і при дальтонізмі
const TREND_UP = "#6aa8ff", TREND_DN = "#f0a35e";
import { normDirection } from "../terms";
import { cur as curSym, money } from "../currency";
import { useToast } from "../Toast";
import { useConfirm } from "../ConfirmModal";
import { dateLoc, tr } from "../i18n";

// «Давно не були»: [початок, із посиланням, без посилання] — мовою клієнта (users/{uid}/lang)
const MISS_YOU = {
  uk: ["давно не бачились! Будемо раді вам знову — ", "оберіть зручний час: ", "напишіть, коли вам зручно."],
  en: ["it's been a while! We'd love to see you again — ", "pick a time that suits you: ", "message us when it suits you."],
  pl: ["dawno się nie widzieliśmy! Zapraszamy ponownie — ", "wybierz dogodny termin: ", "napisz, kiedy Ci pasuje."],
  de: ["lange nicht gesehen! Wir freuen uns auf Sie — ", "wählen Sie eine passende Zeit: ", "schreiben Sie uns, wann es Ihnen passt."],
  es: ["¡cuánto tiempo! Nos encantará verte de nuevo: ", "elige la hora que te venga bien: ", "escríbenos cuándo te viene bien."],
  fr: ["cela fait longtemps ! Nous serons ravis de vous revoir — ", "choisissez un horaire : ", "écrivez-nous quand cela vous convient."],
};
function missYouText(lang, first, link) {
  const [head, withLink, noLink] = MISS_YOU[lang] || MISS_YOU.uk;
  const s = head + (link ? withLink + link : noLink);
  return first ? `${first}, ${s}` : s.replace(/\p{L}/u, (x) => x.toUpperCase());
}

const UK_MONTHS     = ["Січень","Лютий","Березень","Квітень","Травень","Червень","Липень","Серпень","Вересень","Жовтень","Листопад","Грудень"];
const UK_WEEK_LABELS= ["Пн","Вт","Ср","Чт","Пт","Сб","Нд"];

// ─── HELPERS ────────────────────────────────────────────────────
const fmtK = n => money(String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " "), ' '); // повна сума з розділювачем тисяч («96 400 ₴»), як у розкладі

// «20 записів» / «2 записи» / «1 запис» — українська множина
function zapysiv(n) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? `${n} записів` : b === 1 ? `${n} запис` : b >= 2 && b <= 4 ? `${n} записи` : `${n} записів`;
}

// Дохід по днях/місяцях/годинах: стовпчики на всю ширину, тап — сума за стовпчик. Майбутні дні — блідіші.
function IncomeBars({ data, title, todayKey, c, detail }) {
  const [pick, setPick] = useState(null);
  const max = Math.max(...data.map(x => x.income || 0), 1);
  const step = Math.max(1, Math.ceil(data.length / 8));
  const sel = pick != null ? data[pick] : null;
  return (
    <Card className="fu" style={{padding:"12px 13px"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8,gap:8}}>
        <div style={{fontSize:11,color:c.DIM,letterSpacing:1,textTransform:"uppercase",fontWeight:700}}>{title}</div>
        <div style={{fontSize:12,fontWeight:800,color:c.GOLD,whiteSpace:"nowrap"}}>
          {sel ? <><span>{sel.label}</span> · <span>{sel.income ? fmtK(sel.income) : "—"}</span></> : data.some(x => x.income > 0) ? `максимум: ${fmtK(max)}` : "—"}
        </div>
      </div>
      <div style={{display:"flex",alignItems:"flex-end",gap:data.length > 20 ? 2 : 4,height:72}}>
        {data.map((d, i) => {
          const future = todayKey && /^\d{4}-\d{2}-\d{2}$/.test(d.key || "") && d.key > todayKey;
          const h = d.income ? Math.max(4, Math.round((d.income / max) * 72)) : 2;
          return (
            <button key={i} type="button" onClick={() => setPick(pick === i ? null : i)} aria-label={`${tr(d.label)}: ${d.income ? fmtK(d.income) : "—"}`}
              style={{flex:1,minWidth:0,height:"100%",display:"flex",alignItems:"flex-end",padding:0,border:"none",background:"transparent",cursor:"pointer"}}>
              <span style={{display:"block",width:"100%",height:h,borderRadius:3,
                background: d.income ? `linear-gradient(180deg,${c.GOLD},${c.GREEN})` : "rgba(255,255,255,.12)",
                opacity: future ? 0.4 : 1, outline: pick === i ? `2px solid ${c.TEXT}` : "none", outlineOffset:1,
                transition:"height .5s ease"}}/>
            </button>
          );
        })}
      </div>
      <div style={{display:"flex",gap:data.length > 20 ? 2 : 4,marginTop:4}}>
        {data.map((d, i) => (
          <span key={i} style={{flex:1,minWidth:0,fontSize:10,color:c.DIM,textAlign:"center",whiteSpace:"nowrap",overflow:"visible"}}>
            {i === data.length - 1 || (i % step === 0 && data.length - 1 - i >= Math.ceil(step / 2)) ? (d.axis ?? d.label) : ""}
          </span>
        ))}
      </div>
      {sel && detail && detail(sel.key)}
    </Card>
  );
}

// Деталі дня під графіком доходу: хто з майстрів скільки заробив, які послуги і які саме записи
function DayDetail({ groups, c }) {
  const [open, setOpen] = useState(() => new Set(groups.length === 1 ? [groups[0].id] : []));
  if (!groups.length) return <div style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${c.BORDER}`,fontSize:12,color:c.DIM,textAlign:"center"}}>Записів цього дня немає</div>;
  const single = groups.length === 1 && !groups[0].name;
  return (
    <div style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${c.BORDER}`,display:"flex",flexDirection:"column",gap:8}}>
      {groups.map(g => {
        const isOpen = single || open.has(g.id);
        return (
          <div key={g.id} style={{borderRadius:12,background:"rgba(255,255,255,0.04)",border:`1px solid ${c.BORDER}`,overflow:"hidden"}}>
            {!single && (
              <button type="button" onClick={() => setOpen(prev => { const n = new Set(prev); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; })}
                style={{width:"100%",display:"flex",alignItems:"center",gap:8,padding:"9px 10px",border:"none",background:"transparent",cursor:"pointer",fontFamily:"inherit",textAlign:"left",color:c.TEXT}}>
                <span style={{width:10,height:10,borderRadius:"50%",background:g.color || c.GOLD,flexShrink:0}}/>
                <span style={{flex:1,minWidth:0}}>
                  <span style={{display:"block",fontSize:13,fontWeight:800,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{g.name}</span>
                  <span style={{display:"block",fontSize:11,color:c.DIM,marginTop:1}}>{`${g.n} ${plural(g.n, BOOKINGS)} · ${durHoursText(g.hours)}`}</span>
                </span>
                <span style={{fontSize:14,fontWeight:900,color:c.GOLD,whiteSpace:"nowrap"}}>{money(g.sum)}</span>
                <span style={{fontSize:12,color:c.DIM,transform:isOpen?"rotate(90deg)":"none",transition:"transform .2s"}}>›</span>
              </button>
            )}
            {isOpen && (
              <div style={{padding:single?"8px 10px":"0 10px 9px"}}>
                <div style={{display:"flex",flexWrap:"wrap",gap:5,marginBottom:7}}>
                  {g.svcs.map(sv => (
                    <span key={sv.name} style={{fontSize:11,fontWeight:700,color:c.TEXT,padding:"3px 8px",borderRadius:99,background:"rgba(255,255,255,0.07)",whiteSpace:"nowrap"}}>{sv.name} ×{sv.n} · {money(sv.sum)}</span>
                  ))}
                </div>
                {g.rows.map((r, i) => (
                  <div key={i} style={{display:"flex",alignItems:"center",gap:8,padding:"5px 0",borderTop:i?`1px solid ${c.BORDER}`:"none",fontSize:12}}>
                    <span style={{flexShrink:0,color:c.DIM,fontSize:11.5,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>{r.time}</span>
                    <span style={{flex:1,minWidth:0}}>
                      <span style={{display:"block",color:c.TEXT,fontWeight:700,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.name}</span>
                      <span style={{display:"block",color:c.DIM,fontSize:11,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.svc}</span>
                    </span>
                    <span style={{fontWeight:800,color:r.price?c.TEXT:c.DIM,whiteSpace:"nowrap"}}>{r.price ? money(r.price) : "—"}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function getDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function bkType(b) { return b.serviceType || b.type || "private"; }
// Дохід із запису — та сама ціна, що в розкладі (src/pricing.js)
// svcs — функція «запис → послуги його майстра» (власні ціни майстра салону)
const bkIncome = (b, svcs) => computeBookingPrice(b, typeof svcs === "function" ? svcs(b) : svcs);

function aggregateBuckets(buckets, bookings, getKey, svcs) {
  const map = {};
  buckets.forEach(b => { map[b.key] = { ...b, income:0, lessons:0, hours:0, school:0, private:0, noshow:0, cancel:0 }; });
  const hoursOf = new Set(onePerGroup(bookings.filter(b => !b.status || b.status === "confirmed" || b.status === "pending"))); // година групи — одна на всіх
  bookings.forEach(b => {
    const k = getKey(b);
    if (!map[k]) return;
    const st = b.status || "confirmed";
    if (st === "confirmed" || st === "pending") {
      map[k].income += bkIncome(b, svcs);
      if (hoursOf.has(b)) map[k].hours += (b.durMin || (b.durationHours ? b.durationHours*60 : 60)) / 60;
      map[k].lessons += 1; // кожен запис — окрема картка в розкладі
      if (bkType(b) === "school") map[k].school++;
      else map[k].private++;
    } else if (st === "noshow")    { map[k].noshow++; }
    else if (st === "cancelled")  { map[k].cancel++; }
  });
  return buckets.map(b => map[b.key]);
}

function computeDayData(bookings, offsetDays = 0, svcs) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const dateStr = getDateStr(d);
  const { from, to } = dayHourRange(bookings, dateStr);
  const buckets = Array.from({length: to - from + 1}, (_, i) => {
    const h = from + i;
    return { key: `${dateStr}_${h}`, label: `${String(h).padStart(2,'0')}:00` };
  });
  return aggregateBuckets(buckets, bookings, b => {
    if (!b.date || b.date !== dateStr) return '';
    const h = parseInt((b.time || '').split(':')[0], 10);
    return `${b.date}_${h}`;
  }, svcs);
}

function computeWeekData(bookings, offset = 0, svcs) {
  const now = new Date();
  const wd  = now.getDay();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - (wd === 0 ? 6 : wd - 1) + offset * 7);
  weekStart.setHours(0, 0, 0, 0);
  const buckets = UK_WEEK_LABELS.map((label, i) => {
    const d = new Date(weekStart); d.setDate(weekStart.getDate() + i);
    return { key: getDateStr(d), label };
  });
  return aggregateBuckets(buckets, bookings, b => b.date || "", svcs);
}

// Бакети по днях довільного місяця (рік/місяць передаються напряму —
// потрібно для навігації календаря вперед/назад, не лише "поточний ± offset").
function computeCalendarMonthData(bookings, year, month, svcs) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const buckets = Array.from({length: daysInMonth}, (_, i) => {
    const d = new Date(year, month, i + 1);
    return { key: getDateStr(d), label: String(i + 1) };
  });
  return aggregateBuckets(buckets, bookings, b => b.date || "", svcs);
}

function computeMonthData(bookings, offsetMonths = 0, svcs) {
  const now = new Date();
  return computeCalendarMonthData(bookings, now.getFullYear(), now.getMonth() + offsetMonths, svcs);
}

function computeYearData(bookings, offsetYears = 0, svcs) {
  const now = new Date();
  const buckets = Array.from({length: 12}, (_, i) => {
    const d = new Date(now.getFullYear() + offsetYears, now.getMonth() - 11 + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    return { key, label: UK_MONTHS[d.getMonth()], axis: String(d.getMonth() + 1).padStart(2, '0') }; // на осі — номер місяця, повна назва — у підказці
  });
  return aggregateBuckets(buckets, bookings, b => (b.date||"").slice(0, 7), svcs);
}

function filterByPeriod(bookings, data, period) {
  const keys = new Set(data.map(b => b.key));
  return bookings.filter(b => {
    if (period === 'day') return keys.has(`${b.date}_${parseInt((b.time||'').split(':')[0], 10)}`);
    if (period === 'week' || period === 'month' || period === 'custom') return keys.has(b.date||'');
    return keys.has((b.date||'').slice(0, 7));
  });
}

// Довільний набір обраних днів (не обов'язково суцільний діапазон) —
// з календаря можна вибрати кілька окремих смуг днів довгим тапом+протяжкою.
function computeSelectedDaysData(bookings, selectedDates, svcs) {
  const sorted = [...selectedDates].sort();
  const buckets = sorted.map(dateStr => {
    const d = new Date(dateStr + "T00:00:00");
    return { key: dateStr, label: `${d.getDate()}.${String(d.getMonth()+1).padStart(2,'0')}` };
  });
  return aggregateBuckets(buckets, bookings, b => b.date || '', svcs);
}

function computeTopStudents(bookings, sortBy = 'paid', svcs) {
  const map = {};
  bookings.filter(b => b.status === "confirmed" || b.status === "pending").forEach(b => {
    const name = b.studentName || b.name || "Без імені";
    const key = b._uid || b.userId || name; // тезки — різні клієнти
    if (!map[key]) {
      map[key] = {
        name, paid: 0, hours: 0,
        type: bkType(b),
        hue: Math.abs((name.charCodeAt(0)||0)*53 + (name.charCodeAt(1)||0)*17) % 360,
      };
    }
    map[key].paid  += bkIncome(b, svcs);
    map[key].hours += (b.durMin || (b.durationHours ? b.durationHours*60 : 60)) / 60;
  });
  return Object.values(map)
    .sort((a, b) => sortBy === 'lessons' ? b.hours - a.hours : b.paid - a.paid)
    .slice(0, 5)
    .map(s => ({...s, hours: Math.round(s.hours * 10) / 10}));
}

function computePopularSlots(bookings, svcs) {
  const map = {};
  bookings.filter(b => (b.status === "confirmed" || b.status === "pending") && b.time).forEach(b => {
    const h = String(parseInt((b.time||'').split(':')[0], 10)).padStart(2,'0');
    if (!map[h]) map[h] = { hour: `${h}:00`, count: 0, income: 0 };
    map[h].count++;
    map[h].income += bkIncome(b, svcs);
  });
  return Object.values(map).sort((a, b) => b.count - a.count).slice(0, 6);
}


function periodSum(data) {
  return {
    income:  data.reduce((s, d) => s + d.income,  0),
    lessons: data.reduce((s, d) => s + d.lessons, 0),
    noshow:  data.reduce((s, d) => s + (d.noshow||0), 0),
  };
}

function trendPct(cur, prev) {
  if (!prev) return null; // немає з чим порівнювати — не вигадуємо фальшиві +100%
  return Math.round(((cur - prev) / prev) * 100);
}

// ─── CHIP ────────────────────────────────────────────────────────
const Chip = ({label, active, onClick, color}) => {
  const { ACC_HI, ACCENT, SURF_HI, SURFACE, DIM, SO, FOG, TEXT } = useContext(ThemeContext);
  if (FOG && !color) return (
    <button onClick={onClick} style={{
      flex:"1 1 0", minWidth:0, padding:"9px 0", borderRadius:10, border:"none", cursor:"pointer", fontSize:11, fontWeight:600, fontFamily:"inherit", textAlign:"center", whiteSpace:"nowrap",
      background: active ? SURF_HI : "transparent", color: active ? TEXT : DIM, boxShadow: active ? "0 2px 8px rgba(0,0,0,.12)" : "none",
    }}>{label}</button>
  );
  return (
    <button onClick={onClick} style={{
      flex:1, padding:"7px 4px", borderRadius:8, border:"none", cursor:"pointer", fontSize:11, fontWeight:700, fontFamily:"inherit", textAlign:"center",
      background: active ? `linear-gradient(145deg,${color||ACC_HI},${color?color+"bb":ACCENT})` : `linear-gradient(145deg,${SURF_HI},${SURFACE})`,
      color: active ? "#fff" : DIM, boxShadow: active ? "none" : SO,
    }}>{label}</button>
  );
};

// ─── MAIN ────────────────────────────────────────────────────────
export default function StatsView({ onViewStudent, direction } = {}) {
  const { BG_DEEP, SURFACE, SURF_HI, BORDER, TEXT, DIM, FAINT, ACCENT, ACC_HI, GREEN, BLUE, PURPLE, GOLD, RED, TEAL, SO, SI } = useContext(ThemeContext);
  const TEAL_C = TEAL || GREEN;
  const lang = useContext(LangContext);
  const t = createT(lang);
  const [period,     setPeriod]    = useState("month");
  const [bookingsRaw, setBookings] = useState([]);
  const [staff,      setStaff]     = useState([]);   // салон: склад майстрів (порожній — «Один майстер»)
  const [masterFilter, setMasterFilter] = useState(""); // "" — усі майстри
  const [services,   setServices]  = useState([]);
  const [topBy,      setTopBy]     = useState("paid");
  const [selectedDays, setSelectedDays] = useState(() => new Set());
  const today0 = new Date();
  const [calViewY, setCalViewY] = useState(today0.getFullYear());
  const [calViewM, setCalViewM] = useState(today0.getMonth());
  const [calDragPreview, setCalDragPreview] = useState(null); // { start, end } — дні поточного місяця під час протяжки
  const calGridRef = useRef(null);
  const calPressRef = useRef(null); // { day, startX, startY, longPressed, swiping }
  const calHoldTimerRef = useRef(null);
  const [incomeGoal,  setIncomeGoal]  = useState(0);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput,   setGoalInput]   = useState("");
  const [sec,         setSec]         = useState("overview"); // вкладка: overview | masters | clients | load
  const [weekSchedule, setWeekSchedule] = useState(null);     // тижневий графік салону (для завантаження %)
  const [masterSet,   setMasterSet]   = useState({});         // master_settings: власні графіки майстрів
  const [svcBy,       setSvcBy]       = useState("sum");
  const [sleepAll,    setSleepAll]    = useState(false);
  const [users,       setUsers]       = useState({});         // users/{uid}: пакети клієнтів
  const [toast, toastNode]     = useToast();
  const [confirm, confirmNode] = useConfirm();
  const [slug, setSlug]        = useState("");             // посилання на онлайн-запис (admin_settings/profile/slug)

  const css = `
@keyframes bar-grow{from{height:0%}to{height:var(--h)}}
@keyframes line-draw{from{stroke-dashoffset:var(--len)}to{stroke-dashoffset:0}}
.line-anim{animation:line-draw 1s ease both}
@keyframes fade-up{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.fu{animation:fade-up .2s ease both}
`;

  // Статистика — за всю історію: живі записи + архів старших за рік (читається раз за сесію)
  const [archive, setArchive] = useState(null);
  useEffect(() => { let on = true; loadBookingsArchive().then(a => { if (on) setArchive(a); }); return () => { on = false; }; }, []);
  useEffect(() => {
    if (archive === null) return;
    return onValue(iRef( "bookings"), snap => {
      const d = withArchive(snap.val(), archive);
      if (!d || !Object.keys(d).length) { setBookings([]); return; }
      const all = [];
      Object.entries(d).forEach(([uid, userBkgs]) => {
        if (!userBkgs) return;
        Object.entries(userBkgs).forEach(([bkId, raw]) => {
          if (!raw) return;
          all.push({ ...raw, _uid: uid, _key: bkId,
            name: raw.studentName || raw.name || "Без імені",
          });
        });
      });
      setBookings(all);
    }, () => {});
  }, [archive]);

  useEffect(() => {
    const owner = auth.currentUser?.uid || "";
    return onValue(iRef("staff"), snap => setStaff(snap.exists() ? normStaff(snap.val(), owner) : []), () => {});
  }, []);

  useEffect(() => {
    return onValue(iRef("admin_data/services"), snap => {
      const d = snap.val();
      setServices(Array.isArray(d) ? d : []);
    }, () => {});
  }, []);

  useEffect(() => onValue(iRef("admin_settings/weekSchedule"), snap => setWeekSchedule(Array.isArray(snap.val()) ? snap.val() : null), () => {}), []);
  const [dateOver, setDateOver] = useState([]); // винятки на дати (відпустка, інші години)
  useEffect(() => onValue(iRef("admin_settings/dateOverrides"), snap => setDateOver(Object.values(snap.val() || {})), () => {}), []);
  useEffect(() => onValue(iRef("master_settings"), snap => setMasterSet(snap.val() || {}), () => {}), []);
  useEffect(() => onValue(iRef("users"), snap => setUsers(snap.val() || {}), () => {}), []);
  useEffect(() => { get(iRef("admin_settings/profile/slug")).then(sn => setSlug(sn.val() || "")).catch(() => {}); }, []);

  // Пороги кольорів календаря (години за день): до r — червоний, до y — жовтий, більше — зелений
  const [calTiers, setCalTiers] = useState({ r: 3, y: 6 });
  const [tiersEdit, setTiersEdit] = useState(false);
  const saveTiers = (t) => { setCalTiers(t); update(iRef("admin_settings"), { calTiers: t }).catch(() => {}); };
  useEffect(() => {
    get(iRef( "admin_settings/incomeGoal")).then(s => { if (s.exists()) setIncomeGoal(s.val() || 0); }).catch(() => {});
    get(iRef("admin_settings/calTiers")).then(s => { const v = s.val(); if (v && v.r > 0 && v.y > v.r) setCalTiers({ r: v.r, y: v.y }); }).catch(() => {});
  }, []);

  // Салон: фільтр по майстру (записи без masterId — власника)
  const ownerUid = (staff.find(m => m.owner) || {}).id || auth.currentUser?.uid || "";
  const svcsOf = b => mergeMasterServices(services, masterSet[masterOf(b, ownerUid)]);
  const bookings = masterFilter ? bookingsRaw.filter(b => masterOf(b, ownerUid) === masterFilter) : bookingsRaw;
  const periodData = (list) => period === "week"   ? computeWeekData(list, 0, svcsOf)
                 : period === "year"   ? computeYearData(list, 0, svcsOf)
                 : period === "day"    ? computeDayData(list, 0, svcsOf)
                 : period === "custom" ? computeSelectedDaysData(list, selectedDays, svcsOf)
                 :                       computeMonthData(list, 0, svcsOf);
  // Записи тих, кого вже прибрали зі складу, — окремим рядком: інакше сума майстрів менша за загальний дохід
  const staffIds = new Set(staff.map(m => m.id));
  const midOf    = b => { const id = masterOf(b, ownerUid); return staffIds.has(id) ? id : "__former"; };
  const statRows = staff.length > 1 && bookingsRaw.some(b => midOf(b) === "__former") ? [...staff, { id:"__former", name:"Колишні майстри", color:"#94a3b8" }] : staff;
  const perMaster = staff.length > 1 ? statRows.map(m => ({ m, ...periodSum(periodData(bookingsRaw.filter(b => midOf(b) === m.id))) })).filter(r => r.m.id !== "__former" || r.lessons || r.noshow) : [];

  const data     = periodData(bookings);

  const prevData = period === "custom" ? data
                 : period === "week"   ? computeWeekData(bookings, -1, svcsOf)
                 : period === "year"   ? computeYearData(bookings, -1, svcsOf)
                 : period === "day"    ? computeDayData(bookings, -1, svcsOf)
                 :                       computeMonthData(bookings, -1, svcsOf);

  const cur  = periodSum(data);
  const prev = periodSum(prevData);

  const totalIncome  = cur.income;
  const totalLessons = cur.lessons;
  const totalHours   = Math.round(data.reduce((s, d) => s + (d.hours||0), 0) * 10) / 10;
  const prevHours    = Math.round(prevData.reduce((s, d) => s + (d.hours||0), 0) * 10) / 10;

  const todayStr = getDateStr(new Date());
  const curMonthStr = todayStr.slice(0,7);
  // Поточний — дохід за вже минулі/сьогоднішні дні місяця (реально відбулось).
  // Прогнозований — + вже заброньовані майбутні записи цього місяця (не
  // статистична екстраполяція, а реальні записи, що йдуть наперед).
  // Ціль — одна на салон, тож і дохід рахуємо по всіх майстрах, незалежно від фільтра.
  const curMonthCurrent = bookingsRaw
    .filter(b => (b.status === "confirmed" || b.status === "pending") && (b.date||"").startsWith(curMonthStr) && (b.date||"") <= todayStr)
    .reduce((s, b) => s + bkIncome(b, svcsOf), 0);
  const curMonthForecast = bookingsRaw
    .filter(b => (b.status === "confirmed" || b.status === "pending") && (b.date||"").startsWith(curMonthStr))
    .reduce((s, b) => s + bkIncome(b, svcsOf), 0);

  const periodBookings = filterByPeriod(bookings, data, period);
  const topStudents  = computeTopStudents(periodBookings, topBy, svcsOf);
  const popularSlots = computePopularSlots(periodBookings, svcsOf);
  const byPeriodLabel= period === "day" ? "По годинах" : period === "year" ? "По місяцях" : "По днях";

  // ── Вкладки статистики (етап 1): додаткові показники ──
  const secEff   = sec === "masters" && staff.length <= 1 ? "overview" : sec;
  const incomeOf = b => bkIncome(b, svcsOf);
  const pDates   = periodDates(data, period);
  const cancels  = cancelStats(periodBookings, incomeOf);
  const prevCancels = period === "custom" ? null : cancelStats(filterByPeriod(bookings, prevData, period), incomeOf);
  const src      = sources(periodBookings);
  // Напрямок послуг: набір показників (слова підміняє terms.js)
  const dir      = normDirection(direction);
  const sleepDays = dir === "education" ? 14 : dir === "consult" ? 30 : 60;
  const clients  = clientStats(bookings, periodBookings, todayStr, sleepDays);
  // «Давно не були» — за записами всього салону: хто вчора був в іншого майстра, той не «сплячий»
  const seenHere = masterFilter ? new Set(bookings.map(b => b._uid)) : null;
  const sleeping = seenHere ? clientStats(bookingsRaw, periodBookings, todayStr, sleepDays).sleeping.filter(c => seenHere.has(c.uid)) : clients.sleeping;
  const sleepList = dir === "consult" ? sleeping.filter(c => c.visits >= 2) : sleeping;
  const showName = (n) => dir === "consult" ? String(n || "").split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase() + ".").join("") || "—" : n;
  const att      = attendance(periodBookings, todayStr);
  const coh      = dir === "education" ? cohorts(bookings, todayStr) : null;
  const course   = dir === "consult" ? courseStats(bookings, todayStr) : null;
  const pk       = packageStats(users, pDates);
  const svcRows  = serviceStats(periodBookings, services, incomeOf).sort((a, b) => svcBy === "n" ? b.n - a.n : b.sum - a.sum).slice(0, 6);
  const avgCheck = totalLessons ? Math.round(totalIncome / totalLessons) : 0;
  const prevAvg  = prev.lessons ? Math.round(prev.income / prev.lessons) : 0;
  const weekOf   = (mid) => hasOwnSchedule(masterSet[mid]) ? masterSet[mid].weekSchedule : weekSchedule;
  const prevPeriodData = (list) => period === "custom" ? null
                 : period === "week"   ? computeWeekData(list, -1, svcsOf)
                 : period === "year"   ? computeYearData(list, -1, svcsOf)
                 : period === "day"    ? computeDayData(list, -1, svcsOf)
                 :                       computeMonthData(list, -1, svcsOf);
  const masterRows = perMaster.map(r => {
    const list = bookingsRaw.filter(b => midOf(b) === r.m.id);
    const c = cancelStats(filterByPeriod(list, data, period), incomeOf);
    const pv = prevPeriodData(list);
    return { ...r, avg: r.lessons ? Math.round(r.income / r.lessons) : 0, load: r.m.id === "__former" ? null : utilization(list, pDates, weekOf(r.m.id), dateOver),
      lost: c.cancelled + c.noshow, trend: pv ? trendPct(r.income, periodSum(pv).income) : null };
  }).sort((a, b) => b.income - a.income);
  const maxMasterIncome = Math.max(1, ...masterRows.map(r => r.income));
  const loadOne  = staff.length > 1 && !masterFilter ? null : utilization(bookings, pDates, masterFilter ? weekOf(masterFilter) : weekSchedule, dateOver);
  const onDays   = ((masterFilter ? weekOf(masterFilter) : weekSchedule) || []).filter(d => d && d.enabled && d.start != null && d.end != null);
  // Межі — графік, розширений фактичними записами (власний графік майстра, запис поза годинами)
  const bkHours  = periodBookings.filter(b => (b.status || "confirmed") === "confirmed" || b.status === "pending").map(b => { const h = parseInt(b.time || "", 10); return Number.isFinite(h) ? [h, Math.min(24, Math.ceil(h + (b.durMin || 60) / 60))] : null; }).filter(Boolean);
  const hmFrom   = Math.min(onDays.length ? Math.floor(Math.min(...onDays.map(d => d.start))) : 8, ...bkHours.map(x => x[0]));
  const hmTo     = Math.max(onDays.length ? Math.ceil(Math.max(...onDays.map(d => d.end))) : 20, ...bkHours.map(x => x[1]));
  const hm       = heatmap(periodBookings, hmFrom, hmTo);
  const hmHasData = hm.grid.some(row => row.some(v => v > 0));
  const quiet    = period !== "day" && hmHasData ? quietestSlot(hm, masterFilter ? weekOf(masterFilter) : weekSchedule, pDates) : null;
  const DOW      = ["Пн","Вт","Ср","Чт","Пт","Сб","Нд"];
  const DOW_LONG = ["понеділок","вівторок","середу","четвер","пʼятницю","суботу","неділю"];
  const secTitle = { fontSize:11, color:DIM, letterSpacing:1, textTransform:"uppercase", fontWeight:700 };
  const fmtDate  = (ds) => { const d = new Date(ds + "T00:00:00"); return `${d.getDate()}.${String(d.getMonth()+1).padStart(2,"0")}.${String(d.getFullYear()).slice(2)}`; };
  const miniTile = (value, label, color) => (
    <div style={{background:BG_DEEP,borderRadius:10,boxShadow:SI,padding:"7px 4px",textAlign:"center",minWidth:0}}>
      <div style={{fontSize:14,fontWeight:900,color:color||TEXT,whiteSpace:"nowrap"}}>{value}</div>
      <div style={{fontSize:11,color:DIM,marginTop:1}}>{label}</div>
    </div>
  );

  // Календар завжди на екрані (замість модалки/полів дат) — швидкий вибір
  // місяця (тап на назву місяця), тижня чи конкретного дня (тап на день).
  const calMonthData = computeCalendarMonthData(bookings, calViewY, calViewM, svcsOf);
  const calFirstDow  = (new Date(calViewY, calViewM, 1).getDay() + 6) % 7;
  const calDaysInMonth = new Date(calViewY, calViewM + 1, 0).getDate();
  const calMonthLabel = new Date(calViewY, calViewM, 1).toLocaleDateString(dateLoc(), { month: "long", year: "numeric" }).replace(/\s*р\.?$/i, "");
  const calGoMonth = (delta) => {
    let m = calViewM + delta, y = calViewY;
    if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
    setCalViewM(m); setCalViewY(y);
  };
  // Одна синя шкала (світлий → насичений): читається при дальтонізмі, на відміну від червоний/жовтий/зелений
  const CAL_SCALE = [`${TREND_UP}38`, `${TREND_UP}70`, `${TREND_UP}c0`];
  const calTierIdx = (h) => h <= calTiers.r ? 0 : h <= calTiers.y ? 1 : 2;

  // Швидкий тап на день — перемикає ЛИШЕ цей день (додає/прибирає з вибору),
  // інші раніше обрані дні залишаються — скинути все можна кнопкою "✕ Скинути".
  const calPickDay = (dateStr) => {
    setSelectedDays(prev => {
      const next = new Set(prev);
      if (next.has(dateStr)) next.delete(dateStr); else next.add(dateStr);
      return next;
    });
    setPeriod("custom");
  };
  // Тап на назву місяця — додає весь видимий місяць до вибору; повторний
  // тап (коли місяць вже повністю обрано) прибирає ці дні назад.
  const calPickMonth = () => {
    const monthDates = Array.from({length: calDaysInMonth}, (_, i) => getDateStr(new Date(calViewY, calViewM, i + 1)));
    const allSelected = monthDates.every(d => selectedDays.has(d));
    setSelectedDays(prev => {
      const next = new Set(prev);
      monthDates.forEach(d => allSelected ? next.delete(d) : next.add(d));
      return next;
    });
    setPeriod("custom");
  };
  // Довгий тап + протяжка додає ЦІЛУ смугу днів до вже обраних (не замінює —
  // так можна зібрати кілька окремих смуг за кілька жестів поспіль).
  const calCommitDragRange = (startDay, endDay) => {
    const lo = Math.min(startDay, endDay), hi = Math.max(startDay, endDay);
    setSelectedDays(prev => {
      const next = new Set(prev);
      for (let d = lo; d <= hi; d++) next.add(getDateStr(new Date(calViewY, calViewM, d)));
      return next;
    });
    setPeriod("custom");
  };
  const calClearSelection = () => setSelectedDays(new Set());

  const CAL_HOLD_MS = 380, CAL_MOVE_TOL = 10, CAL_SWIPE_MIN = 44;
  const calDayFromPoint = (x, y) => {
    const el = document.elementFromPoint(x, y)?.closest('[data-cal-day]');
    return el ? parseInt(el.getAttribute('data-cal-day'), 10) : null;
  };
  const calOnPointerDown = (e) => {
    const el = e.target.closest('[data-cal-day]');
    if (!el) return;
    const day = parseInt(el.getAttribute('data-cal-day'), 10);
    calPressRef.current = { day, startX: e.clientX, startY: e.clientY, longPressed: false, swiping: false };
    calHoldTimerRef.current = setTimeout(() => {
      const p = calPressRef.current;
      if (!p || p.swiping) return;
      p.longPressed = true;
      setCalDragPreview({ start: p.day, end: p.day });
    }, CAL_HOLD_MS);
  };
  const calOnPointerMove = (e) => {
    const p = calPressRef.current;
    if (!p) return;
    const dx = e.clientX - p.startX, dy = e.clientY - p.startY;
    if (p.longPressed) {
      const day = calDayFromPoint(e.clientX, e.clientY);
      if (day != null) setCalDragPreview(prev => prev ? { ...prev, end: day } : { start: p.day, end: day });
      return;
    }
    if (!p.swiping && (Math.abs(dx) > CAL_MOVE_TOL || Math.abs(dy) > CAL_MOVE_TOL)) {
      if (Math.abs(dx) > Math.abs(dy) * 1.4) { p.swiping = true; clearTimeout(calHoldTimerRef.current); }
      else { calPressRef.current = null; clearTimeout(calHoldTimerRef.current); }
    }
  };
  const calEndGesture = (e) => {
    clearTimeout(calHoldTimerRef.current);
    const p = calPressRef.current;
    calPressRef.current = null;
    if (!p) { setCalDragPreview(null); return; }
    if (p.longPressed) {
      const preview = calDragPreview;
      setCalDragPreview(null);
      if (preview) calCommitDragRange(preview.start, preview.end);
      return;
    }
    if (p.swiping) {
      const dx = (e.clientX ?? p.startX) - p.startX;
      if (dx <= -CAL_SWIPE_MIN) calGoMonth(1);
      else if (dx >= CAL_SWIPE_MIN) calGoMonth(-1);
      return;
    }
    const day = calDayFromPoint(e.clientX ?? p.startX, e.clientY ?? p.startY) ?? p.day;
    calPickDay(getDateStr(new Date(calViewY, calViewM, day)));
  };
  const calOnPointerCancel = () => {
    clearTimeout(calHoldTimerRef.current);
    calPressRef.current = null;
    setCalDragPreview(null);
  };

  const selectedStrips = (() => {
    if (!selectedDays.size) return [];
    const sorted = [...selectedDays].sort();
    const strips = [];
    let curStart = sorted[0], curEnd = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const diff = Math.round((new Date(sorted[i]+"T00:00:00") - new Date(curEnd+"T00:00:00")) / 86400000);
      if (diff === 1) { curEnd = sorted[i]; }
      else { strips.push([curStart, curEnd]); curStart = sorted[i]; curEnd = sorted[i]; }
    }
    strips.push([curStart, curEnd]);
    return strips;
  })();
  const fmtDM = (dateStr) => { const d = new Date(dateStr+"T00:00:00"); return `${d.getDate()}.${String(d.getMonth()+1).padStart(2,'0')}`; };

  const bookingLink = slug ? `https://aldemi.com.ua/junoclient/i/${slug}` : "";
  const shareLink = async () => {
    if (!bookingLink) { toast("Спершу задайте адресу сторінки в Налаштуваннях", true); return; }
    if (navigator.share) { navigator.share({ title: "Запис онлайн", url: bookingLink }).catch(() => {}); return; }
    try { await navigator.clipboard.writeText(bookingLink); toast("Посилання скопійовано"); } catch { toast(bookingLink); }
  };
  // «Давно не були» → нагадування в чат клієнта (сервер надішле push). Не частіше ніж раз на 7 днів.
  const REMIND_GAP = 7 * 86400000;
  const remindedAt = (uid) => Number(users?.[uid]?.remindedAt) || 0;
  const remind = async (c) => {
    const first = String(c.name || "").trim().split(/\s+/)[0] || "";
    const text = missYouText(users?.[c.uid]?.lang, first, bookingLink); // мовою клієнта, а не майстра
    if (!(await confirm({ title: `Нагадати: ${showName(c.name)}?`, text, okLabel: "Надіслати" }))) return;
    const ts = Date.now(), time = new Date(ts).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
    try {
      await push(iRef(`chats/${c.uid}`), { from: "admin", text, time, ts, reminder: true });
      await update(iRef(`chatMeta/${c.uid}`), { unreadForStudent: increment(1), lastMsg: text, lastTs: ts });
      await update(iRef(`users/${c.uid}`), { remindedAt: ts });
      toast("Нагадування надіслано");
    } catch { toast("Не вдалося надіслати", true); }
  };
  // CSV за обраний період (Excel: «;» і BOM, щоб кирилиця відкрилась правильно)
  const csvRows = periodBookings.filter(b => b._uid !== "personal" && b.type !== "personal" && b.type !== "block");
  const exportCsv = () => {
    const STATUS = { confirmed: "підтверджено", pending: "очікує", cancelled: "скасовано", done: "відбувся", noshow: "не прийшов" };
    const mName = (b) => (staff.find(m => m.id === masterOf(b, ownerUid)) || {}).name || "";
    // Текст, що починається з = + - @, Excel виконав би як формулу (ім'я вводить клієнт)
    const esc = (v) => { const s = String(v ?? ""); const t = typeof v === "string" && /^[=+\-@\t]/.test(s) ? "'" + s : s; return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ["Дата", "Час", "Клієнт", "Телефон", "Послуга", ...(staff.length > 1 ? ["Майстер"] : []), "Сума", "Статус"];
    const rows = csvRows.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).map(b => [
      b.date, b.time, b.studentName || b.name || "", b.phone || "", (services.find(x => x.id === b.serviceId) || {}).name || b.serviceName || "", ...(staff.length > 1 ? [mName(b)] : []),
      b.status === "cancelled" || b.status === "noshow" ? 0 : incomeOf(b), STATUS[b.status] || b.status || "",
    ]);
    const csv = "\ufeff" + [head, ...rows].map(r => r.map(esc).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `juno-${period}-${todayStr}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <>
      {toastNode}{confirmNode}
      <UICss/>
      <style>{css}</style>
      <div style={{display:"flex",flexDirection:"column",gap:8,fontFamily:"ui-sans-serif,-apple-system,system-ui,sans-serif",color:TEXT}}>

        {/* ── PERIOD ── */}
        <div style={{display:"flex",gap:0,background:SURFACE,padding:3,borderRadius:14,border:`1px solid ${BORDER}`,backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
          {[["day","День"],["week",t('st2.week')],["month",t('st2.month')],["year",t('st2.year')],["custom","Період"]].map(([k,l])=>(
            <Chip key={k} label={l} active={period===k} onClick={()=>setPeriod(k)}/>
          ))}
        </div>

        {/* ── САЛОН: фільтр по майстру ── */}
        {staff.length > 1 && (
          <ScrollChips activeKey={masterFilter}>
            {[{ id:"", name:"Усі майстри", color:ACCENT }, ...staff].map(m => {
              const on = masterFilter === m.id;
              return (
                <button key={m.id || "all"} onClick={()=>setMasterFilter(m.id)} style={{
                  flex:"1 0 auto",justifyContent:"center",display:"flex",alignItems:"center",gap:7,padding:"8px 13px",borderRadius:99,cursor:"pointer",fontFamily:"inherit",fontSize:12.5,fontWeight:600,whiteSpace:"nowrap",
                  border:`1px solid ${on ? m.color : BORDER}`,background:on?`color-mix(in srgb,${m.color} 26%,transparent)`:SURFACE,color:on?TEXT:DIM,
                }}>
                  {m.id && <span style={{width:10,height:10,borderRadius:"50%",background:m.color}}/>}{m.name}
                </button>
              );
            })}
          </ScrollChips>
        )}

        {/* ── ВКЛАДКИ СТАТИСТИКИ ── */}
        <div style={{display:"flex",gap:0,background:SURFACE,padding:3,borderRadius:14,border:`1px solid ${BORDER}`,backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
          {[["overview","Огляд"], ...(staff.length > 1 ? [["masters","Майстри"]] : []), ["clients","Клієнти"], ["load","Зайнятість"]].map(([k,l])=>(
            <Chip key={k} label={l} active={secEff===k} onClick={()=>setSec(k)}/>
          ))}
        </div>

        {secEff === "overview" && period !== "custom" && (
          <div style={{fontSize:11,color:DIM,margin:"0 2px -2px"}}>
            {period === "day" ? "Зміна у % — порівняно з попереднім днем" : period === "week" ? "Зміна у % — порівняно з попереднім тижнем" : period === "year" ? "Зміна у % — порівняно з попереднім роком" : "Зміна у % — порівняно з попереднім місяцем"}
          </div>
        )}
        {/* ── KPI 3 ── */}
        {secEff === "overview" && <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:7}}>
          {[
            {label:"Дохід",        value:fmtK(totalIncome),               color:GOLD,  trend:trendPct(cur.income,  prev.income)},
            {label:"Записів",       value:totalLessons,                    color:BLUE,  trend:trendPct(cur.lessons, prev.lessons)},
            {label:"Години",       value:String(totalHours).replace(".", ","),                      color:GREEN, trend:trendPct(totalHours, prevHours)},
          ].map((k, i) => (
            <Card key={i} className="fu" style={{padding:"10px 5px",textAlign:"center"}}>
              <div style={{fontSize:"min(11px, calc(3.3vw / var(--uiz, 1)))",color:DIM,letterSpacing:0.4,textTransform:"uppercase",fontWeight:600,marginBottom:6,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{k.label}</div>
              <div style={{fontSize:String(k.value).length > 8 ? "min(18px,3.7vw)" : "min(21px,4.5vw)",fontWeight:800,color:TEXT,letterSpacing:-0.3,lineHeight:1.05,whiteSpace:"nowrap"}}>{k.value}</div>
              {(k.extra || (k.trend != null && k.trend !== 0)) && (
                <div style={{display:"flex",justifyContent:"center",alignItems:"center",gap:5,marginTop:5,flexWrap:"wrap"}}>
                  {k.extra && <span style={{fontSize:11,color:"rgba(255,255,255,0.74)",fontWeight:600}}>{k.extra}</span>}
                  {k.trend != null && k.trend !== 0 && (
                    <span style={{
                      fontSize:11, fontWeight:700, padding:"2px 7px", borderRadius:99, whiteSpace:"nowrap", letterSpacing:Math.abs(k.trend) >= 1000 ? -0.4 : 0,
                      color:`color-mix(in srgb,${k.trend>=0?TREND_UP:TREND_DN} 70%,#fff)`,
                      background:k.trend>=0?`${TREND_UP}24`:`${TREND_DN}24`,
                    }}>{k.trend>=0?"▲ +":"▼ "}{k.trend}%</span>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>}

        {/* ── KPI: середній чек, нові клієнти, скасування ── */}
        {secEff === "overview" && (
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:7}}>
            {(() => {
              const kAvg   = {label:"Сер. чек", value:fmtK(avgCheck), trend:trendPct(avgCheck, prevAvg), good:true};
              const kNew   = {label:"Нові", value:clients.fresh, sub:`з ${clients.total} клієнтів`};
              const kCanc  = {label:"Скасовано", value:`${cancels.pct}%`, trend:prevCancels && prevCancels.total ? cancels.pct - prevCancels.pct : null, good:false, pp:true};
              const noshowPct = cancels.total ? Math.round((cancels.noshow / cancels.total) * 100) : 0;
              const prevNoshowPct = prevCancels && prevCancels.total ? Math.round((prevCancels.noshow / prevCancels.total) * 100) : null;
              if (dir === "education") return [
                {label:"Явка", value:att.pct == null ? "—" : `${att.pct}%`, sub:att.missed ? `пропусків ${att.missed}` : null},
                kNew,
                kAvg,
              ];
              if (dir === "consult") return [
                {label:"Неявки", value:`${noshowPct}%`, trend:prevNoshowPct == null ? null : noshowPct - prevNoshowPct, good:false, pp:true},
                kNew,
                kAvg,
              ];
              return [kAvg, kNew, kCanc];
            })().map((k, i) => (
              <Card key={i} className="fu" style={{padding:"10px 5px",textAlign:"center"}}>
                <div style={{fontSize:"min(10.5px, calc(3.2vw / var(--uiz, 1)))",color:DIM,letterSpacing:0.3,textTransform:"uppercase",fontWeight:600,marginBottom:6,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{k.label}</div>
                <div style={{fontSize:"min(19px,4.3vw)",fontWeight:800,color:TEXT,lineHeight:1.05,whiteSpace:"nowrap"}}>{k.value}</div>
                {k.sub && <div style={{fontSize:11,color:DIM,marginTop:5}}>{k.sub}</div>}
                {k.trend != null && k.trend !== 0 && (() => {
                  const ok = k.good ? k.trend > 0 : k.trend < 0;
                  return <div style={{marginTop:5}}><span style={{fontSize:11,fontWeight:700,padding:"2px 7px",borderRadius:99,whiteSpace:"nowrap",color:`color-mix(in srgb,${ok?TREND_UP:TREND_DN} 70%,#fff)`,background:ok?`${TREND_UP}24`:`${TREND_DN}24`}}>{k.trend>0?"▲ +":"▼ "}{k.trend}{k.pp?" п.п.":"%"}</span></div>;
                })()}
              </Card>
            ))}
          </div>
        )}

        {/* ── CALENDAR (завжди відкритий — швидкий вибір місяця/тижня/дня) ── */}
        {secEff === "overview" && <Card className="fu" style={{padding:"12px"}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:11}}>
            <button onClick={()=>calGoMonth(-1)} aria-label="Попередній місяць" style={{
              width:36,height:36,borderRadius:99,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",
              background:SURF_HI,color:DIM,fontSize:18,fontWeight:700,lineHeight:1,
            }}>‹</button>
            <button onClick={calPickMonth} title="Обрати весь місяць" style={{
              border:"none",cursor:"pointer",fontFamily:"inherit",background:"transparent",
              fontSize:13,fontWeight:800,color:TEXT,padding:"0 10px",minHeight:36,borderRadius:8,
            }}>{calMonthLabel ? calMonthLabel.charAt(0).toUpperCase() + calMonthLabel.slice(1) : ""}</button>
            <button onClick={()=>calGoMonth(1)} aria-label="Наступний місяць" style={{
              width:36,height:36,borderRadius:99,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",
              background:SURF_HI,color:DIM,fontSize:18,fontWeight:700,lineHeight:1,
            }}>›</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3,marginBottom:4}}>
            {["Пн","Вт","Ср","Чт","Пт","Сб","Нд"].map(d=>(
              <div key={d} style={{textAlign:"center",fontSize:11,color:DIM,fontWeight:700,textTransform:"uppercase"}}>{d}</div>
            ))}
          </div>
          <div
            ref={calGridRef}
            onPointerDown={calOnPointerDown}
            onPointerMove={calOnPointerMove}
            onPointerUp={calEndGesture}
            onPointerCancel={calOnPointerCancel}
            onPointerLeave={(e)=>{ if (calPressRef.current && !calPressRef.current.longPressed && !calPressRef.current.swiping) calOnPointerCancel(); }}
            style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3,touchAction:"pan-y",userSelect:"none"}}
          >
            {Array.from({length:calFirstDow}, (_,i)=><div key={`b${i}`}/>)}
            {Array.from({length:calDaysInMonth}, (_,i)=>{
              const day = i+1;
              const dateStr = getDateStr(new Date(calViewY, calViewM, day));
              const bucket = calMonthData[i];
              const n = bucket ? bucket.lessons : 0;
              const isToday = dateStr === todayStr;
              const isFuture = dateStr > todayStr; // заплановані, ще не відбулись — бліді, з пунктирною рамкою
              const isSel = period === "custom" && selectedDays.has(dateStr);
              const inPreview = calDragPreview && day >= Math.min(calDragPreview.start,calDragPreview.end) && day <= Math.max(calDragPreview.start,calDragPreview.end);
              let bg = SURF_HI, color = DIM;
              if (n > 0) { const ti = calTierIdx(bucket.hours || 0); bg = isFuture ? `color-mix(in srgb,${CAL_SCALE[ti]} 60%,transparent)` : CAL_SCALE[ti]; color = ti === 2 && !isFuture ? "#06182e" : "#eaf2ff"; }
              if (inPreview) { bg = `${ACCENT}45`; color = ACCENT; }
              return (
                <button key={day} data-cal-day={day} style={{
                  height:34, borderRadius:11, cursor:"pointer", fontFamily:"inherit",
                  border: isToday ? `1.5px solid ${ACCENT}` : inPreview ? `1px solid ${ACCENT}` : isFuture && n > 0 ? `1px dashed color-mix(in srgb,${color} 70%,transparent)` : `1px solid ${BORDER}`,
                  background: isSel ? `linear-gradient(145deg,${ACC_HI},${ACCENT})` : bg,
                  color: isSel ? "#04231f" : color,
                  opacity: isFuture && n === 0 && !isSel && !inPreview ? 0.75 : 1,
                  fontSize:12, fontWeight:700,
                }}>{day}</button>
              );
            })}
          </div>
          {/* Легенда: рівні плитки (сітка заповнює ширину) + помітна кнопка налаштування кольорів праворуч */}
          <div style={{display:"flex",alignItems:"stretch",gap:6,marginTop:10}}>
            <div className="cal-leg" style={{flex:1,minWidth:0,display:"grid",gap:6}}>
              {[[CAL_SCALE[0],`до ${hoursGen(calTiers.r)}`,false],[CAL_SCALE[1],`до ${hoursGen(calTiers.y)}`,false],[CAL_SCALE[2],`понад ${hoursText(calTiers.y)}`,false],[null,"заплановано",true]].map(([c,l,dash])=>(
                <button key={l} type="button" onClick={dash?undefined:()=>setTiersEdit(v=>!v)} style={{
                  display:"flex",alignItems:"center",justifyContent:"center",gap:5,minHeight:32,minWidth:0,padding:"4px 4px",borderRadius:10,
                  border:`1px solid ${BORDER}`,background:"rgba(127,127,127,0.08)",color:DIM,fontSize:"min(12px, 3.3vw)",fontWeight:700,
                  cursor:dash?"default":"pointer",fontFamily:"inherit",whiteSpace:"nowrap",overflow:"hidden",
                }}>
                  <i style={{width:9,height:9,borderRadius:3,flexShrink:0,display:"inline-block",...(dash?{border:`1px dashed ${DIM}`}:{background:c})}}/>{l}
                </button>
              ))}
            </div>
            <button type="button" onClick={()=>setTiersEdit(v=>!v)} aria-label="Налаштувати кольори" style={{
              flexShrink:0,width:42,borderRadius:10,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",
              border:`1px solid ${tiersEdit?ACCENT:BORDER}`,background:tiersEdit?`${ACCENT}22`:"rgba(127,127,127,0.08)",
            }}><MetalIcon name="gear" size={24}/></button>
          </div>
          {tiersEdit && (() => {
            const stepper = (label, color, val, set, min, max) => (
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <i style={{width:10,height:10,borderRadius:3,background:color,flexShrink:0}}/>
                <span style={{flex:1,fontSize:12.5,color:TEXT,fontWeight:600}}>{label}</span>
                <button type="button" disabled={val<=min} onClick={()=>set(val-1)} style={{width:32,height:30,borderRadius:8,border:`1px solid ${BORDER}`,background:SURF_HI,color:TEXT,fontSize:16,cursor:"pointer",opacity:val<=min?0.4:1}}>−</button>
                <span style={{minWidth:64,textAlign:"center",fontSize:13,fontWeight:800,color:TEXT}}>{hoursText(val)}</span>
                <button type="button" disabled={val>=max} onClick={()=>set(val+1)} style={{width:32,height:30,borderRadius:8,border:`1px solid ${BORDER}`,background:SURF_HI,color:TEXT,fontSize:16,cursor:"pointer",opacity:val>=max?0.4:1}}>+</button>
              </div>
            );
            return (
              <div style={{marginTop:9,padding:"10px 11px",borderRadius:12,border:`1px solid ${BORDER}`,background:"rgba(255,255,255,0.03)",display:"flex",flexDirection:"column",gap:8}}>
                <div style={{fontSize:11,color:DIM,fontWeight:700,letterSpacing:0.5,textTransform:"uppercase"}}>Кольори днів за годинами роботи</div>
                {stepper("Світлий — до, годин", CAL_SCALE[0], calTiers.r, v=>saveTiers({ r:v, y:Math.max(calTiers.y, v+1) }), 1, 23)}
                {stepper("Середній — до, годин", CAL_SCALE[1], calTiers.y, v=>saveTiers({ r:Math.min(calTiers.r, v-1), y:v }), 2, 24)}
                <div style={{fontSize:11.5,color:DIM}}>{`Насичений — понад ${hoursAcc(calTiers.y)}`}</div>
              </div>
            );
          })()}
          {period === "custom" && selectedStrips.length > 0 && (
            <div style={{marginTop:9,display:"flex",alignItems:"center",gap:6}}>
              <div style={{flex:1,textAlign:"center",fontSize:11,fontWeight:700,color:ACCENT,background:`${ACCENT}1a`,borderRadius:8,padding:"6px 8px",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                {selectedStrips.map(([s,e])=> s===e ? fmtDM(s) : `${fmtDM(s)}–${fmtDM(e)}`).join(", ")}
              </div>
              <button onClick={calClearSelection} title="Скинути вибір" style={{
                flexShrink:0, padding:"6px 9px", borderRadius:8, border:"none", cursor:"pointer", fontFamily:"inherit",
                background:SURF_HI, color:FAINT, fontSize:11, fontWeight:700,
              }}>✕</button>
            </div>
          )}
        </Card>}

        {/* ── МАЙСТРИ (салон) ── */}
        {secEff === "masters" && (masterFilter ? masterRows.filter(r => r.m.id === masterFilter) : masterRows).map(r => (
          <Card key={r.m.id} className="fu" style={{padding:"12px 13px"}}>
            <div style={{display:"flex",alignItems:"center",gap:10}}>
              <span style={{width:12,height:12,borderRadius:"50%",background:r.m.color,flexShrink:0}}/>
              <span style={{flex:1,minWidth:0,fontSize:14,fontWeight:700,color:TEXT,overflowWrap:"anywhere"}}>{r.m.name}</span>
              <div style={{textAlign:"right",flexShrink:0}}>
                <div style={{fontSize:15,fontWeight:800,color:TEXT}}>{fmtK(r.income)}</div>
                {r.trend != null && r.trend !== 0 && <div style={{fontSize:11,fontWeight:700,color:`color-mix(in srgb,${r.trend>0?GREEN:RED} 55%,#fff)`}}>{r.trend>0?"+":""}{r.trend}%</div>}
              </div>
            </div>
            <div style={{height:6,borderRadius:3,background:BG_DEEP,boxShadow:SI,margin:"8px 0 9px",overflow:"hidden"}}>
              <div style={{height:"100%",width:`${(r.income/maxMasterIncome)*100}%`,borderRadius:3,background:r.m.color}}/>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:6}}>
              {miniTile(r.lessons, "записів")}
              {miniTile(fmtK(r.avg), "середній чек")}
              {miniTile(r.load == null ? "—" : `${r.load}%`, "зайнятість", r.load == null ? DIM : r.load >= 75 ? GREEN : r.load >= 40 ? GOLD : RED)}
              {miniTile(r.lost, "скас./неявки", r.lost ? GOLD : TEXT)}
            </div>
          </Card>
        ))}
        {secEff === "masters" && <Hint>Зайнятість — заброньовані години від робочих за графіком</Hint>}

        {/* ── INCOME GOAL ── */}
        {secEff === "overview" && <Card className="fu" style={{padding:"12px 13px"}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:editingGoal?10:incomeGoal?9:4}}>
            <div style={{fontSize:11,color:DIM,letterSpacing:1,textTransform:"uppercase",fontWeight:700,display:"flex",alignItems:"center",gap:6}}><MetalIcon name="star" size={18}/>Ціль місяця</div>
            {!editingGoal && (
              <button aria-label={incomeGoal?"Змінити ціль":undefined} onClick={()=>{setGoalInput(String(incomeGoal||""));setEditingGoal(true);}} style={{
                padding:"7px 11px",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,fontFamily:"inherit",
                background:`${GOLD}22`,color:GOLD,
              }}>{incomeGoal?<MetalIcon name="edit" size={18}/>:"+ Задати ціль"}</button>
            )}
          </div>
          {editingGoal ? (
            <div style={{display:"flex",gap:7}}>
              <input autoFocus type="number" value={goalInput} onChange={e=>setGoalInput(e.target.value)} placeholder="напр. 30000"
                style={{flex:1,minWidth:0,background:BG_DEEP,border:`1px solid ${BORDER}`,borderRadius:8,padding:"8px 12px",color:TEXT,fontSize:14,fontFamily:"inherit",outline:"none",colorScheme:"dark"}}/>
              <button onClick={()=>{
                const val=Math.max(0,parseInt(goalInput,10)||0);
                setIncomeGoal(val);
                update(iRef( "admin_settings"),{incomeGoal:val}).catch(()=>{});
                setEditingGoal(false);
              }} style={{
                padding:"8px 14px",borderRadius:8,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:13,fontWeight:700,
                background:`linear-gradient(145deg,${GOLD}44,${GOLD}22)`,color:GOLD,
              }}>OK</button>
              <button aria-label="Скасувати" onClick={()=>setEditingGoal(false)} style={{
                padding:"8px 10px",borderRadius:8,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:13,
                background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,color:FAINT,
              }}>✕</button>
            </div>
          ) : incomeGoal > 0 ? (
            <>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",marginBottom:curMonthForecast>curMonthCurrent?7:11}}>
                <div>
                  <div style={{fontSize:24,fontWeight:900,color:GOLD,lineHeight:1}}>{fmtK(incomeGoal)}</div>
                  <div style={{fontSize:11,color:FAINT,marginTop:3}}>ціль місяця</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:16,fontWeight:800,color:curMonthCurrent>=incomeGoal?GREEN:TEXT,lineHeight:1}}>{fmtK(curMonthCurrent)}</div>
                  <div style={{fontSize:11,color:FAINT,marginTop:3}}>вже зароблено</div>
                </div>
              </div>
              {curMonthForecast > curMonthCurrent && (
                <div style={{fontSize:11,color:ACCENT,fontWeight:700,marginBottom:7}}>
                  прогноз із записами наперед: {fmtK(curMonthForecast)}
                </div>
              )}
              <div style={{height:8,background:BG_DEEP,borderRadius:5,boxShadow:SI,overflow:"hidden",marginBottom:6,position:"relative"}}>
                {curMonthForecast > curMonthCurrent && (
                  <div style={{
                    position:"absolute", inset:0, borderRadius:5,
                    width:`${Math.min(100,Math.round((curMonthForecast/incomeGoal)*100))}%`,
                    background:`${ACCENT}40`,
                  }}/>
                )}
                <div style={{
                  position:"relative", height:"100%",
                  width:`${Math.min(100,Math.round((curMonthCurrent/incomeGoal)*100))}%`,
                  borderRadius:5,
                  background:curMonthCurrent>=incomeGoal?`linear-gradient(90deg,${GREEN},#22c55e)`:`linear-gradient(90deg,${GOLD},${GREEN})`,
                  transition:"width .6s ease",
                }}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between"}}>
                <span style={{fontSize:11,fontWeight:800,color:curMonthCurrent>=incomeGoal?GREEN:FAINT}}>
                  {Math.min(100,Math.round((curMonthCurrent/incomeGoal)*100))}%
                </span>
                {curMonthCurrent<incomeGoal
                  ? <span style={{fontSize:11,color:FAINT}}>залишилось {fmtK(incomeGoal-curMonthCurrent)}</span>
                  : <span style={{fontSize:11,color:GREEN,fontWeight:700,display:"inline-flex",alignItems:"center",gap:5}}><MetalIcon name="medal" size={16}/>Ціль досягнута!</span>
                }
              </div>
            </>
          ) : (
            <>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,margin:"6px 0 8px"}}>
                {miniTile(fmtK(curMonthCurrent), "вже зароблено", GOLD)}
                {miniTile(fmtK(curMonthForecast), "прогноз із записами", ACCENT)}
              </div>
              <div style={{fontSize:11,color:DIM}}>Встановіть ціль доходу на місяць</div>
            </>
          )}
        </Card>}

        {/* ── РОЗПОДІЛ ЗА ПОСЛУГАМИ (реальні назви послуг; понад 4 — «Інші») ── */}
        {secEff === "overview" && (() => {
          const all = serviceStats(periodBookings, services, incomeOf).sort((x, y) => y.n - x.n);
          const total = all.reduce((t, r) => t + r.n, 0);
          if (!total) return null;
          const COLORS = [GREEN, GOLD, BLUE, PURPLE];
          const rows = all.slice(0, 4).map((r, i) => ({ ...r, c: COLORS[i] }));
          const rest = all.slice(4).reduce((t, r) => t + r.n, 0);
          if (rest) rows.push({ name: "Інші", n: rest, c: FAINT });
          let acc = 0;
          const pcts = rows.map((r, i) => { const p = i === rows.length - 1 ? Math.max(0, 100 - acc) : Math.round((r.n / total) * 100); acc += p; return p; });
          return (
            <Card className="fu" style={{padding:"12px 13px"}}>
              <div style={{...secTitle,marginBottom:8}}>Розподіл за послугами</div>
              <div style={{display:"flex",height:8,borderRadius:99,overflow:"hidden",marginBottom:8,gap:2}}>
                {rows.map((r, i) => <div key={r.name} style={{width:`${pcts[i]}%`,background:r.c,transition:"width .5s ease"}}/>)}
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                {rows.map((r, i) => (
                  <div key={r.name} style={{display:"flex",alignItems:"center",gap:6,minWidth:0}}>
                    <i style={{width:8,height:8,borderRadius:2,background:r.c,flexShrink:0}}/>
                    <span style={{fontSize:12,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>{r.name}</span>
                    <span style={{marginLeft:"auto",fontSize:12,fontWeight:800,color:TEXT,whiteSpace:"nowrap"}}>{`${r.n} · ${pcts[i]}%`}</span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })()}

        {/* ── ДОХІД ПО ДНЯХ / МІСЯЦЯХ / ГОДИНАХ ── */}
        {secEff === "overview" && data.length > 0 && (
          <IncomeBars data={data} title={`Дохід · ${byPeriodLabel.toLowerCase()}`} todayKey={getDateStr(new Date())} c={{ DIM, GOLD, GREEN, TEXT }}
            detail={(key) => {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(key || "")) return null;
              const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
              const list = bookings.filter(b => b.date === key && ["confirmed", "pending"].includes(b.status || "confirmed") && b.type !== "block" && b.type !== "personal" && b.type !== "vip-slot");
              const bySalon = staff.length > 1 && !masterFilter;
              const map = new Map();
              list.forEach(b => {
                const mid = bySalon ? masterOf(b, ownerUid) : "_";
                if (!map.has(mid)) { const m = bySalon ? staff.find(x => x.id === mid) : null; map.set(mid, { id: mid, name: bySalon ? (m?.name || "Майстер") : "", color: m?.color, n: 0, mins: 0, sum: 0, svcMap: {}, rows: [] }); }
                const g = map.get(mid);
                const price = bkIncome(b, svcsOf);
                const dur = b.durMin || (b.durationHours ? b.durationHours * 60 : 60);
                const st = b.startMin != null ? b.startMin : (b.time ? (+b.time.slice(0, 2)) * 60 + (+b.time.slice(3, 5)) : 0);
                const svc = (services || []).find(x => x.id === b.serviceId)?.name || b.serviceName || (bkType(b) === "school" ? "Стандарт" : "Індивідуальний");
                g.n++; g.mins += dur; g.sum += price;
                (g.svcMap[svc] ||= { name: svc, n: 0, sum: 0 }); g.svcMap[svc].n++; g.svcMap[svc].sum += price;
                g.rows.push({ st, time: `${hm(st)}–${hm(st + dur)}`, name: b.name || b.studentName || "Клієнт", svc, price });
              });
              const groups = [...map.values()].map(g => ({ ...g, hours: Math.round(g.mins / 6) / 10, svcs: Object.values(g.svcMap).sort((x, y) => y.sum - x.sum), rows: g.rows.sort((x, y) => x.st - y.st) })).sort((x, y) => y.sum - x.sum);
              return <DayDetail key={key} groups={groups} c={{ DIM, GOLD, TEXT, BORDER }}/>;
            }}/>
        )}

        {/* ── ЗВІДКИ ЗАПИСИ ── */}
        {secEff === "overview" && src.total > 0 && (() => {
          const on = Math.round((src.online / src.total) * 100);
          return (
            <Card className="fu" style={{padding:"12px 13px"}}>
              <div style={{...secTitle,marginBottom:9}}>Звідки записи</div>
              <div style={{display:"flex",height:10,borderRadius:99,overflow:"hidden",gap:2}}>
                {src.online > 0 && <div style={{width:`${on}%`,background:BLUE}}/>}
                {src.manual > 0 && <div style={{width:`${100-on}%`,background:GOLD}}/>}
              </div>
              <div style={{display:"flex",justifyContent:"space-between",gap:8,marginTop:8,fontSize:12,color:DIM,flexWrap:"wrap"}}>
                <span><i style={{display:"inline-block",width:8,height:8,borderRadius:3,background:BLUE,marginRight:5}}/>Онлайн {src.online} · {on}%</span>
                <span><i style={{display:"inline-block",width:8,height:8,borderRadius:3,background:GOLD,marginRight:5}}/>Вручну {src.manual} · {100-on}%</span>
              </div>
              <button onClick={shareLink} style={{width:"100%",marginTop:10,minHeight:40,borderRadius:10,border:`1px solid ${BLUE}66`,background:`${BLUE}1f`,color:`color-mix(in srgb,${BLUE} 60%,#fff)`,fontFamily:"inherit",fontSize:12.5,fontWeight:800,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
                <MetalIcon name="link" size={18}/>Поділитися посиланням на запис
              </button>
              {on < 30 && <div style={{fontSize:11,color:DIM,marginTop:6,textAlign:"center"}}>Більше онлайн-записів — менше дзвінків і переписки</div>}
            </Card>
          );
        })()}

        {/* ── ЗАЙНЯТІСТЬ: теплокарта день × година ── */}
        {secEff === "load" && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:9}}>
              <div style={secTitle}>Зайнятість по годинах</div>
              {loadOne != null && <div style={{fontSize:12,fontWeight:800,color:loadOne >= 75 ? GREEN : loadOne >= 40 ? GOLD : RED}}>{loadOne}% годин зайнято</div>}
            </div>
            <div style={{display:"grid",gridTemplateColumns:`22px repeat(${hm.hours.length},minmax(0,1fr))`,gap:2,fontSize:10,color:DIM,marginBottom:2}}>
              <span/>
              {hm.hours.map((h, i) => <span key={h} style={{textAlign:"center"}}>{i % 2 === 0 ? h : ""}</span>)}
            </div>
            {hm.grid.map((row, d) => (
              <div key={d} style={{display:"grid",gridTemplateColumns:`22px repeat(${hm.hours.length},minmax(0,1fr))`,gap:2,marginTop:2,alignItems:"center"}}>
                <span style={{fontSize:11,color:DIM,fontWeight:700}}>{DOW[d]}</span>
                {row.map((v, i) => (
                  <div key={i} title={`${DOW[d]} ${hm.hours[i]}:00 — ${v}`} style={{height:16,borderRadius:3,
                    background: v ? `color-mix(in srgb,${ACCENT} ${Math.round(15 + (v / hm.max) * 80)}%,transparent)` : BG_DEEP}}/>
                ))}
              </div>
            ))}
            {hmHasData && (
              <div style={{display:"flex",alignItems:"center",justifyContent:"flex-end",gap:4,marginTop:7,fontSize:10.5,color:DIM}}>
                <span>менше</span>
                {[0, 0.33, 0.66, 1].map(f => <i key={f} style={{width:12,height:10,borderRadius:2,background:f ? `color-mix(in srgb,${ACCENT} ${Math.round(15 + f * 80)}%,transparent)` : BG_DEEP}}/>)}
                <span>більше записів</span>
              </div>
            )}
            {!hmHasData && <div style={{fontSize:12,color:DIM,marginTop:9,textAlign:"center"}}>За цей період записів немає</div>}
            {loadOne != null && <Hint style={{marginTop:10}}>Зайнятість — заброньовані години від робочих за графіком</Hint>}
            {quiet && (
              <div style={{marginTop:10,padding:"8px 10px",borderRadius:10,background:`${GOLD}1a`,fontSize:12,color:`color-mix(in srgb,${GOLD} 60%,#fff)`,lineHeight:1.4}}>
                {`Найбільше вільного часу в ${DOW_LONG[quiet.d]} з ${quiet.h}:00 до ${quiet.h + 2}:00 — можна дати знижку на ці години.`}
              </div>
            )}
          </Card>
        )}

        {/* ── ПОПУЛЯРНІ СЛОТИ ── */}
        {secEff === "load" && popularSlots.length > 0 && (
          <Card className="fu" style={{
            padding:"12px 13px",
            background:`color-mix(in srgb,${GOLD} 18%,transparent)`,backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)",
            border:`1px solid color-mix(in srgb,${GOLD} 24%,transparent)`,
          }}>
            <div style={{fontSize:11,color:"rgba(255,255,255,0.74)",letterSpacing:1,textTransform:"uppercase",fontWeight:700,marginBottom:10}}>Популярні слоти</div>
            {popularSlots.map((s, i) => {
              const maxCount = popularSlots[0].count;
              const pct = s.count / maxCount;
              return (
                <div key={s.hour} style={{display:"flex",alignItems:"center",gap:8,marginBottom:7}}>
                  <span style={{fontSize:11,color:i===0?GOLD:FAINT,fontWeight:700,width:36,flexShrink:0}}>{s.hour}</span>
                  <div style={{flex:1,height:8,background:"rgba(255,255,255,.1)",borderRadius:99,overflow:"hidden"}}>
                    <div style={{height:"100%",width:`${pct*100}%`,borderRadius:3,
                      background:i===0?`linear-gradient(90deg,${GOLD},${GREEN})`:`linear-gradient(90deg,${PURPLE},${ACCENT})`,
                      transition:"width .5s ease"}}/>
                  </div>
                  <span style={{fontSize:11,color:`color-mix(in srgb,${i===0?GOLD:PURPLE} 55%,#fff)`,fontWeight:800,width:74,textAlign:"right",flexShrink:0,whiteSpace:"nowrap"}}>
                    {zapysiv(s.count)}
                  </span>
                </div>
              );
            })}
          </Card>
        )}

        {/* ── СКАСУВАННЯ І НЕЯВКИ (консультації — ще й в огляді: неявки там головний показник) ── */}
        {(secEff === "load" || (secEff === "overview" && dir === "consult")) && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:8,marginBottom:9}}>
              <div style={secTitle}>Скасування і неявки · {cancels.cancelled + cancels.noshow}</div>
              {cancels.lost > 0 && <div style={{fontSize:12,fontWeight:800,color:RED,whiteSpace:"nowrap"}}>−{fmtK(cancels.lost)}</div>}
            </div>
            {cancels.cancelled + cancels.noshow === 0
              ? <div style={{fontSize:12,color:DIM}}>Скасувань за цей період немає</div>
              : (() => {
                  const rows = [["Скасовано клієнтом", cancels.client], ["Скасовано салоном", cancels.salon], ["Не прийшов", cancels.noshow], ["Система (оплата, ліцензія)", cancels.system]].filter(([, n]) => n > 0);
                  const mx = Math.max(...rows.map(([, n]) => n));
                  return rows.map(([l, n]) => (
                    <div key={l} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0"}}>
                      <span style={{flex:1,minWidth:0,fontSize:12.5,color:TEXT}}>{l}</span>
                      <div style={{width:"34%",height:6,borderRadius:3,background:BG_DEEP,boxShadow:SI,overflow:"hidden"}}><div style={{height:"100%",width:`${(n/mx)*100}%`,background:GOLD,borderRadius:3}}/></div>
                      <span style={{width:22,textAlign:"right",fontSize:12.5,fontWeight:800,color:TEXT}}>{n}</span>
                    </div>
                  ));
                })()}
          </Card>
        )}

        {/* ── КЛІЄНТИ: нові / постійні / інтервал ── */}
        {secEff === "clients" && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{...secTitle,marginBottom:9}}>Клієнти за період · {clients.total}</div>
            {clients.total > 0 && (
              <>
                <div style={{display:"flex",height:10,borderRadius:99,overflow:"hidden",gap:2}}>
                  {clients.fresh > 0 && <div style={{width:`${(clients.fresh/clients.total)*100}%`,background:GREEN}}/>}
                  {clients.regular > 0 && <div style={{width:`${(clients.regular/clients.total)*100}%`,background:BLUE}}/>}
                </div>
                <div style={{display:"flex",justifyContent:"space-between",marginTop:8,fontSize:12,color:DIM}}>
                  <span><i style={{display:"inline-block",width:8,height:8,borderRadius:3,background:GREEN,marginRight:5}}/>Нові {clients.fresh}</span>
                  <span><i style={{display:"inline-block",width:8,height:8,borderRadius:3,background:BLUE,marginRight:5}}/>Постійні {clients.regular}</span>
                </div>
              </>
            )}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,marginTop:10}}>
              {miniTile(clients.avgGap == null ? "—" : `${clients.avgGap} дн.`, "між записами")}
              {miniTile(sleepList.length, dir === "consult" ? "перервали курс" : "давно не були", sleepList.length ? GOLD : TEXT)}
            </div>
            <Hint style={{marginTop:9}}>{dir === "consult"
              ? `«Між записами» — середня кількість днів між візитами одного клієнта. «Перервали курс» — останній візит понад ${sleepDays} днів тому і нового запису немає.`
              : `«Між записами» — середня кількість днів між візитами одного клієнта. «Давно не були» — останній візит понад ${sleepDays} днів тому і нового запису немає.`}</Hint>
          </Card>
        )}

        {/* ── «СПЛЯЧІ» КЛІЄНТИ ── */}
        {secEff === "clients" && sleepList.length > 0 && (
          <Card className="fu" style={{padding:"12px 13px 6px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:8}}>
              <div style={secTitle}>{dir === "consult" ? "Перервали курс" : "Давно не були"}</div>
              {sleepList.length > 5 && (
                <button onClick={()=>setSleepAll(v=>!v)} style={{border:"none",background:"transparent",color:BLUE,fontFamily:"inherit",fontSize:12,fontWeight:700,cursor:"pointer",minHeight:32}}>
                  {sleepAll ? "Згорнути" : `Усі ${sleepList.length}`}
                </button>
              )}
            </div>
            <div style={{fontSize:11,color:DIM,margin:"2px 0 6px"}}>{dir === "consult" ? `Мали 2+ записи, нових немає понад ${sleepDays} днів` : `Останній запис понад ${sleepDays} днів тому, нових немає`}</div>
            {(sleepAll ? sleepList : sleepList.slice(0, 5)).map(c => (
              <div key={c.uid} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",borderTop:`1px solid ${BORDER}`}}>
                <div style={{flex:1,minWidth:0}}>
                  <div data-notrans={dir === "consult" ? "1" : undefined} style={{fontSize:13,fontWeight:700,color:TEXT,overflowWrap:"anywhere"}}>{showName(c.name)}</div>
                  <div style={{fontSize:11,color:DIM}}>{`${c.days} дн. тому · записів ${c.visits} · ${fmtDate(c.last)}`}</div>
                </div>
                {!String(c.uid).startsWith("guest_") && (Date.now() - remindedAt(c.uid) < REMIND_GAP
                  ? <span style={{flexShrink:0,fontSize:11,color:GREEN,fontWeight:700}}>{`нагадано ${fmtDate(getDateStr(new Date(remindedAt(c.uid))))}`}</span>
                  : <button onClick={()=>remind(c)} style={{flexShrink:0,minHeight:36,padding:"0 12px",borderRadius:10,border:`1px solid ${GOLD}66`,background:`${GOLD}1f`,color:`color-mix(in srgb,${GOLD} 60%,#fff)`,fontFamily:"inherit",fontSize:12,fontWeight:800,cursor:"pointer"}}>Нагадати</button>)}
                {onViewStudent && (
                  <button onClick={()=>onViewStudent(c.uid)} style={{flexShrink:0,minHeight:36,padding:"0 12px",borderRadius:10,border:`1px solid ${BLUE}66`,background:`${BLUE}1f`,color:`color-mix(in srgb,${BLUE} 60%,#fff)`,fontFamily:"inherit",fontSize:12,fontWeight:800,cursor:"pointer"}}>Відкрити</button>
                )}
              </div>
            ))}
          </Card>
        )}

        {/* ── НАВЧАННЯ: утримання по місяцях ── */}
        {secEff === "clients" && coh && coh.some(c => c.total > 0) && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={secTitle}>Утримання</div>
            <Hint style={{margin:"2px 0 8px"}}>Нові клієнти місяця, які ходять досі</Hint>
            {coh.map(c => (
              <div key={c.month} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0"}}>
                <span style={{width:72,flexShrink:0,fontSize:12,color:DIM,fontWeight:700}}>{UK_MONTHS[c.month]}</span>
                <div style={{flex:1,height:8,borderRadius:4,background:BG_DEEP,boxShadow:SI,overflow:"hidden"}}><div style={{height:"100%",width:`${c.pct || 0}%`,background:TEAL_C,borderRadius:4}}/></div>
                <span style={{width:40,textAlign:"right",fontSize:12,fontWeight:800,color:TEXT}}>{c.pct == null ? "—" : `${c.pct}%`}</span>
                <span style={{width:38,textAlign:"right",fontSize:11,color:DIM}}>{c.total ? `${c.kept}/${c.total}` : ""}</span>
              </div>
            ))}
          </Card>
        )}

        {/* ── КОНСУЛЬТАЦІЇ: тривалість курсу ── */}
        {secEff === "clients" && course && course.total > 0 && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{...secTitle,marginBottom:9}}>Тривалість курсу</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,marginBottom:10}}>
              {miniTile(course.avg, "записів на клієнта", PURPLE)}
              {miniTile(`${course.returned}%`, "повернулись після першого", course.returned >= 60 ? GREEN : GOLD)}
            </div>
            {(() => { const mx = Math.max(1, ...course.buckets.map(b => b.n)); return course.buckets.map(b => (
              <div key={b.label} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0"}}>
                <span style={{width:40,fontSize:12,color:DIM,fontWeight:700}}>{b.label}</span>
                <div style={{flex:1,height:8,borderRadius:4,background:BG_DEEP,boxShadow:SI,overflow:"hidden"}}><div style={{height:"100%",width:`${(b.n/mx)*100}%`,background:PURPLE,borderRadius:4}}/></div>
                <span style={{width:26,textAlign:"right",fontSize:12,fontWeight:800,color:TEXT}}>{b.n}</span>
              </div>
            )); })()}
          </Card>
        )}

        {/* ── ПАКЕТИ (абонементи) ── */}
        {secEff === "clients" && (pk.active > 0 || pk.sold > 0) && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{...secTitle,marginBottom:9}}>Пакети</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:6}}>
              {miniTile(pk.active, "активних")}
              {miniTile(pk.sold, "продано", pk.sold ? GREEN : TEXT)}
              {miniTile(pk.ending.length, "закінчуються", pk.ending.length ? GOLD : TEXT)}
            </div>
            {pk.soldSum > 0 && <div style={{fontSize:12,color:DIM,marginTop:8}}>{`Продано пакетів на ${fmtK(pk.soldSum)}`}</div>}
            {pk.ending.slice(0, 5).map(e => (
              <div key={e.uid + e.pkName} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",borderTop:`1px solid ${BORDER}`,marginTop:6}}>
                <div style={{flex:1,minWidth:0}}>
                  <div data-notrans={dir === "consult" ? "1" : undefined} style={{fontSize:13,fontWeight:700,color:TEXT,overflowWrap:"anywhere"}}>{showName(e.name)}</div>
                  <div style={{fontSize:11,color:DIM}}>{`${e.pkName}: лишилось ${e.left} з ${e.total}`}</div>
                </div>
                {onViewStudent && (
                  <button onClick={()=>onViewStudent(e.uid)} style={{flexShrink:0,minHeight:36,padding:"0 12px",borderRadius:10,border:`1px solid ${GOLD}66`,background:`${GOLD}1f`,color:`color-mix(in srgb,${GOLD} 60%,#fff)`,fontFamily:"inherit",fontSize:12,fontWeight:800,cursor:"pointer"}}>Відкрити</button>
                )}
              </div>
            ))}
          </Card>
        )}

        {/* ── ТОП-5 ── */}
        {secEff === "clients" && topStudents.length > 0 && (
          <Card className="fu" style={{padding:"12px 13px 8px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
              <div style={{fontSize:11,color:FAINT,letterSpacing:1,textTransform:"uppercase",fontWeight:700}}>Топ-5 клієнтів</div>
              <div style={{display:"flex",gap:5}}>
                {[["paid",curSym()],["lessons","години"]].map(([k,l])=>(
                  <button key={k} onClick={()=>setTopBy(k)} style={{
                    minWidth:36, padding:"7px 11px", borderRadius:8, border:"none", cursor:"pointer", fontSize:11, fontWeight:700, fontFamily:"inherit",
                    background:topBy===k?GOLD:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,
                    color:topBy===k?"#1a1a1a":TEXT, boxShadow:SO,
                  }}>{l}</button>
                ))}
              </div>
            </div>
            {topStudents.map((s, i) => {
              const maxH = topStudents[0][topBy === 'lessons' ? 'hours' : 'paid'];
              const barVal = topBy === 'lessons' ? s.hours : s.paid;
              const medals = [GOLD,"#c7ccd1","#c9814f"];
              return (
                <div key={i} style={{
                  display:"flex", alignItems:"center", gap:9,
                  padding:"9px 8px",
                  marginBottom: i < topStudents.length-1 ? 4 : 0,
                  borderRadius:10,
                  background: BG_DEEP,
                  border: `1px solid ${BORDER}`,
                }}>
                  <div style={{
                    width:24, height:24, borderRadius:7, flexShrink:0,
                    background: i<3 ? `linear-gradient(145deg,${medals[i]},${medals[i]}dd)` : `linear-gradient(145deg,${SURF_HI},${SURFACE})`,
                    display:"flex", alignItems:"center", justifyContent:"center",
                    fontSize:11, fontWeight:900, color:i<3?"#1a1a1a":"#fff", boxShadow:SO,
                  }}>{i+1}</div>
                  <div style={{
                    width:32, height:32, borderRadius:9, flexShrink:0,
                    background:`linear-gradient(145deg,hsl(${s.hue},60%,27%),hsl(${(s.hue+35)%360},70%,18%))`,
                    display:"flex", alignItems:"center", justifyContent:"center",
                    fontSize:11, fontWeight:800, color:"#fff", boxShadow:`0 2px 8px hsla(${s.hue},50%,30%,.5)`,
                  }}>{s.name.split(" ").map(w=>w[0]).join("")}</div>
                  <div style={{flex:1,minWidth:0}}>
                    <div data-notrans="1" style={{fontSize:12,fontWeight:700,color:TEXT,marginBottom:4,overflowWrap:"anywhere"}}>{showName(s.name)}</div>
                    <div style={{height:4,background:BG_DEEP,borderRadius:3,boxShadow:SI,overflow:"hidden"}}>
                      <div style={{
                        height:"100%", width:`${(barVal/maxH)*100}%`, borderRadius:3,
                        background: topBy === 'lessons' ? `linear-gradient(90deg,${ACCENT},${BLUE})` : `linear-gradient(90deg,${GOLD},${GREEN})`,
                      }}/>
                    </div>
                  </div>
                  <div style={{flexShrink:0,textAlign:"right"}}>
                    {topBy === 'lessons'
                      ? <><div style={{fontSize:12,fontWeight:800,color:BLUE}}>{durHoursText(s.hours)}</div><div style={{fontSize:11,color:FAINT}}>{fmtK(s.paid)}</div></>
                      : <><div style={{fontSize:12,fontWeight:800,color:GOLD}}>{fmtK(s.paid)}</div><div style={{fontSize:11,color:FAINT}}>{durHoursText(s.hours)}</div></>
                    }
                  </div>
                </div>
              );
            })}
          </Card>
        )}

        {/* ── ПОСЛУГИ ── */}
        {secEff === "clients" && svcRows.length > 0 && (
          <Card className="fu" style={{padding:"12px 13px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <div style={secTitle}>Послуги</div>
              <div style={{display:"flex",gap:5}}>
                {[["sum",curSym()],["n","к-сть"]].map(([k,l])=>(
                  <button key={k} onClick={()=>setSvcBy(k)} style={{
                    minWidth:36, padding:"7px 11px", borderRadius:8, border:"none", cursor:"pointer", fontSize:11, fontWeight:700, fontFamily:"inherit",
                    background:svcBy===k?GOLD:`linear-gradient(145deg,${SURF_HI},${SURFACE})`, color:svcBy===k?"#1a1a1a":TEXT, boxShadow:SO,
                  }}>{l}</button>
                ))}
              </div>
            </div>
            {svcRows.map(v => {
              const mx = svcBy === "n" ? svcRows[0].n : svcRows[0].sum;
              const val = svcBy === "n" ? v.n : v.sum;
              return (
                <div key={v.name} style={{padding:"5px 0"}}>
                  <div style={{display:"flex",gap:8,fontSize:12.5}}>
                    <span style={{flex:1,minWidth:0,color:TEXT,overflowWrap:"anywhere"}}>{v.name}</span>
                    <span style={{color:DIM}}>{v.n}×</span>
                    <span style={{fontWeight:800,color:TEXT,minWidth:58,textAlign:"right"}}>{fmtK(v.sum)}</span>
                  </div>
                  <div style={{height:4,borderRadius:2,background:BG_DEEP,marginTop:4,overflow:"hidden"}}><div style={{height:"100%",width:`${mx ? (val/mx)*100 : 0}%`,background:ACCENT,borderRadius:2}}/></div>
                </div>
              );
            })}
          </Card>
        )}

        {csvRows.length > 0 && (
          <button onClick={exportCsv} style={{minHeight:40,borderRadius:12,border:`1px solid ${BORDER}`,background:SURFACE,color:TEXT,fontFamily:"inherit",fontSize:12.5,fontWeight:700,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>
            <MetalIcon name="download" size={18}/>Вивантажити записи за період (CSV)
          </button>
        )}
        <div style={{height:8}}/>
      </div>
    </>
  );
}
