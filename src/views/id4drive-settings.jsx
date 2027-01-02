import { useState, useContext, useEffect, useRef } from "react";
import { durHoursText, minutesText, plural, HOURS } from "../units.js";
import { MetalIcon } from "../MetalIcon";
import { tr } from "../i18n";
import { TAG_COLORS, TAG_ICONS, DEFAULT_TAGS, AUTO_TAG_IDS, normalizeTags } from "../tags";
import { FIELD_TYPES, MAX_FIELDS, MAX_OPTIONS } from "../intake";
import { MAX_TEMPLATES } from "../packages";
import SalonSection from "./SalonSection";
import StaffSection from "./StaffSection";
import { accountTypeOf, ACCOUNT_SALON } from "../workspace";
import { useConfirm } from "../ConfirmModal";
import { useToast } from "../Toast";
import { DIRECTIONS, DIRECTION_IDS, normDirection } from "../terms";
import PhoneField from "../PhoneField.jsx";
import { createPortal } from "react-dom";
import { get, set, update, onValue, off } from "firebase/database";
import { uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";
import { signOut } from "firebase/auth";
import PasskeySettings from "../PasskeySettings";
import FeedbackButton from "../FeedbackButton";
import { hasUnreadReplies } from "../feedbackReplies";
import { skipAutoPasskeyOnce } from "../passkeys";
import { deleteAccountRequest } from "../deleteAccountApi";
import { UI_SCALES, readUiScale, setUiScale } from "../uiScale.js";
import { TAB_IDS, TAB_ICON, NAV_PRIMARY_MAX, navPrimaryOf, navVisibleOf, navPlusOf, NAV_ACCENTS, navAccentOf, useNavLocal, writeNavLocal, pickNav } from "../navTabs";
import { iRef, iStorageRef, iGalleryStorageRef, auth, dropAdminPush } from "../firebase";
import { getRetry } from "../getRetry";
import { LangContext } from "../App";
import { ThemeContext } from "../theme.js";
import { UICss, useFX, ScrollChips, Hint } from "../ui";
import { createT } from "../lang";
import { useLicense, licenseState } from "../hooks/useLicense";
import { LicensePayPanel, PlanLock } from "../LicensePay";
import { useFeature } from "../hooks/usePlan";
import { licensePlanLabel } from "../plans";
import { useMosaicSwitch, MosaicOverlay } from "../mosaic";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { cur as curSym, CURRENCIES, currencyName } from "../currency";
import { normTz, deviceTz, tzCity, tzList, tzOffsetLabel, tzOffsetMin } from "../tz";
import { getLang } from "../i18n";
import { HELP_URL } from "../ScreenHelp";
import { LEGAL_READY } from "../legal.js";
import { markFirstStep } from "../FirstSteps";
import { dateLoc } from "../i18n";

const DAY_NAMES = ["Пн","Вт","Ср","Чт","Пт","Сб","Нд"];
// Стартові послуги й мітки для напрямків (додаються до наявних, нічого не замінюють)
const DIRECTION_PRESETS = {
  beauty: {
    services: [
      { name:"Стрижка", duration:60, price:500, colorId:"green" },
      { name:"Манікюр", duration:90, price:600, colorId:"purple" },
      { name:"Манікюр з покриттям", duration:120, price:800, colorId:"yellow" },
      { name:"Брови", duration:60, price:400, colorId:"blue" },
    ],
    tags: [{ icon:"🔁", label:"Постійний клієнт", colorId:"green" }, { icon:"🎁", label:"Знижка", colorId:"gold" }],
  },
  education: {
    services: [
      { name:"Пробний урок", duration:30, price:0, colorId:"teal" },
      { name:"Урок 60 хвилин", duration:60, price:400, colorId:"green" },
      { name:"Урок 90 хвилин", duration:90, price:550, colorId:"yellow" },
    ],
    tags: [{ icon:"📝", label:"Домашнє завдання", colorId:"blue" }, { icon:"🎯", label:"Пробний", colorId:"purple" }],
  },
  consult: {
    services: [
      { name:"Експрес-консультація 30 хвилин", duration:30, price:300, colorId:"teal" },
      { name:"Первинна консультація", duration:60, price:700, colorId:"green" },
      { name:"Повторний сеанс", duration:60, price:600, colorId:"blue" },
    ],
    tags: [{ icon:"📋", label:"Анкета", colorId:"purple" }, { icon:"💬", label:"Онлайн", colorId:"teal" }],
  },
};

// ─── Іконки розділів: id → ім'я в MetalIcon (+ свій колір, якщо відрізняється) ───
const SEC_ICON = {
  plan:"clock", rules:"lock", catalog:"coin", clients:"clipboard", push:["bell","#16a34a"], team:["users","#2563eb"], profile:"user", look:"paint",
  wk_cal:"calendar", wk_day:"clock", wk_cup:"cup", sh_gear:"gear", sh_timer:"timer", sh_pin:"pin", sh_check:"checkCircle", sh_star:"star",
  sh_ticket:"ticketDash", sh_tag:"tag", sh_paint:"paint", sh_build:"building", wk_grid:"grid",
};
function MetalIc({ id, size = 28 }) {
  const m = SEC_ICON[id] || SEC_ICON.profile;
  return Array.isArray(m) ? <MetalIcon name={m[0]} color={m[1]} size={size}/> : <MetalIcon name={m} size={size}/>;
}

// ─── MODULE-LEVEL ATOMS (stable references → no remount on settings change) ───

export function Toggle({ on, onChange, color }) {
  const { ACCENT, SURF_LO, BG_DEEP, SI, FOG, SURF_HI, BORDER, DIM, BTN_GRAD } = useContext(ThemeContext);
  const { shade } = useFX();
  const c = color || ACCENT;
  if (FOG) return (
    <div onClick={()=>onChange(!on)} style={{width:44,height:26,borderRadius:99,cursor:"pointer",position:"relative",flexShrink:0,transition:"background .2s",
      background:on?(BTN_GRAD||ACCENT):SURF_HI,border:`1px solid ${on?"transparent":BORDER}`}}>
      <div style={{position:"absolute",top:3,left:on?21:3,width:18,height:18,borderRadius:"50%",background:on?"#fff":DIM,transition:"left .2s"}}/>
    </div>
  );
  return (
    <div onClick={()=>onChange(!on)} style={{
      width:44,height:24,borderRadius:12,cursor:"pointer",position:"relative",
      background:on?`linear-gradient(145deg,color-mix(in srgb,${c} 85%,#fff),${c})`:`linear-gradient(145deg,${SURF_LO},${BG_DEEP})`,
      boxShadow:on?`0 0 8px ${c}44`:SI,transition:"background .2s",flexShrink:0,
    }}>
      <div style={{
        position:"absolute",top:3,left:on?21:3,width:18,height:18,borderRadius:9,
        background:"linear-gradient(135deg,#fff,#ddd)",
        boxShadow:`0 1px 4px ${shade(0.4)}`,transition:"left .2s",
      }}/>
    </div>
  );
}

function SmallToggle({ on, onChange, color }) {
  const { ACCENT, SURF_LO, BG_DEEP, SI, FOG, SURF_HI, BORDER, DIM, BTN_GRAD } = useContext(ThemeContext);
  const { shade } = useFX();
  const c = color || ACCENT;
  if (FOG) return (
    <div onClick={()=>onChange(!on)} style={{width:38,height:22,borderRadius:99,cursor:"pointer",position:"relative",flexShrink:0,transition:"background .2s",
      background:on?(BTN_GRAD||ACCENT):SURF_HI,border:`1px solid ${on?"transparent":BORDER}`}}>
      <div style={{position:"absolute",top:2,left:on?18:2,width:16,height:16,borderRadius:"50%",background:on?"#fff":DIM,transition:"left .2s"}}/>
    </div>
  );
  return (
    <div onClick={()=>onChange(!on)} style={{
      width:32,height:18,borderRadius:9,cursor:"pointer",position:"relative",
      background:on?`linear-gradient(145deg,color-mix(in srgb,${c} 85%,#fff),${c})`:`linear-gradient(145deg,${SURF_LO},${BG_DEEP})`,
      boxShadow:on?`0 0 6px ${c}44`:SI,transition:"background .2s",flexShrink:0,
    }}>
      <div style={{
        position:"absolute",top:2,left:on?16:2,width:14,height:14,borderRadius:7,
        background:"linear-gradient(135deg,#fff,#ddd)",
        boxShadow:`0 1px 3px ${shade(0.4)}`,transition:"left .2s",
      }}/>
    </div>
  );
}

// Число можна вписати (крок −/+ незручний для великих цін); зберігаємо, коли поле залишили
function NumTyped({ value, onChange, min, max, suffix, style }) {
  const [txt, setTxt] = useState(null); // null — не редагується
  const commit = () => {
    if (txt === null) return;
    const n = Math.round(Number(txt.replace(",", ".")));
    if (txt.trim() !== "" && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
    setTxt(null);
  };
  return (
    <span style={{...style,display:"inline-flex",alignItems:"baseline",justifyContent:"center"}}>
      <input inputMode="numeric" value={txt ?? String(value)} onFocus={e=>{setTxt(String(value));e.target.select();}} onChange={e=>setTxt(e.target.value.replace(/[^\d.,]/g,""))}
        onBlur={commit} onKeyDown={e=>{if(e.key==="Enter")e.target.blur();}}
        style={{width:`${Math.max(2,(txt ?? String(value)).length)+0.5}ch`,background:"transparent",border:"none",outline:"none",color:"inherit",font:"inherit",textAlign:"right",padding:0}}/>{suffix}
    </span>
  );
}

export function NumInput({ value, onChange, min=0, max=999, suffix="", step=1, compact, input }) {
  const { BG_DEEP, SURF_HI, SURFACE, TEXT, SO, SI, FOG, ACC_HI } = useContext(ThemeContext);
  const bs = compact ? 22 : 26;
  if (FOG) {
    const fb = { width:36,height:36,border:"none",cursor:"pointer",background:"transparent",color:ACC_HI,fontSize:18,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,padding:0 };
    return (
      <div style={{display:"flex",alignItems:"center",background:SURF_HI,borderRadius:14}}>
        <button onClick={()=>onChange(Math.max(min,value-step))} aria-label="Зменшити" style={fb}>−</button>
        {input ? <NumTyped value={value} onChange={onChange} min={min} max={max} suffix={suffix} style={{fontSize:14,fontWeight:700,color:TEXT,minWidth:54}}/>
          : <span style={{fontSize:14,fontWeight:700,color:TEXT,minWidth:54,textAlign:"center"}}>{value}{suffix}</span>}
        <button onClick={()=>onChange(Math.min(max,value+step))} aria-label="Збільшити" style={fb}>+</button>
      </div>
    );
  }
  return (
    <div style={{display:"flex",alignItems:"center",gap:4,background:BG_DEEP,borderRadius:9,boxShadow:SI,padding: compact ? "3px 5px" : "4px 6px"}}>
      <button onClick={()=>onChange(Math.max(min,value-step))} aria-label="Зменшити" style={{
        width:bs,height:bs,borderRadius:7,border:"none",cursor:"pointer",
        background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,color:TEXT,fontSize:compact?12:14,
        display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,boxShadow:SO,
      }}>−</button>
      {input ? <NumTyped value={value} onChange={onChange} min={min} max={max} suffix={suffix} style={{fontSize:13,fontWeight:700,color:TEXT,minWidth:32}}/>
        : <span style={{fontSize:compact?11:13,fontWeight:700,color:TEXT,minWidth:compact?26:32,textAlign:"center"}}>
        {value}{suffix}
      </span>}
      <button onClick={()=>onChange(Math.min(max,value+step))} aria-label="Збільшити" style={{
        width:bs,height:bs,borderRadius:7,border:"none",cursor:"pointer",
        background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,color:TEXT,fontSize:compact?12:14,
        display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,boxShadow:SO,
      }}>+</button>
    </div>
  );
}

function Radio({ on, onChange }) {
  const { ACCENT, FAINT } = useContext(ThemeContext);
  return (
    <div onClick={onChange} style={{
      width:20,height:20,borderRadius:10,cursor:"pointer",flexShrink:0,
      border:`2px solid ${on?ACCENT:FAINT}`,
      background:on?ACCENT:"transparent",
      boxShadow:on?`0 0 8px ${ACCENT}55`:"none",
      transition:"all .15s",
    }}/>
  );
}

function Row({ label, hint, children, last, color, compact }) {
  const { BG_DEEP, ACCENT, FOG, TEXT, DIM } = useContext(ThemeContext);
  const c = color || ACCENT;
  if (FOG) return (
    <div className="fog-row" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,minHeight:56,padding:"9px 0"}}>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:14,fontWeight:600,color:TEXT}}>{label}</div>
        {hint && <div style={{fontSize:11.5,color:DIM,marginTop:2,lineHeight:1.35}}>{hint}</div>}
      </div>
      <div style={{flexShrink:0}}>{children}</div>
    </div>
  );
  return (
    <div style={{
      display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,
      padding: compact ? "6px 10px" : "9px 12px",
      borderRadius:11,
      background:`linear-gradient(135deg,color-mix(in srgb,${c} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
      border:`1px solid color-mix(in srgb,${c} 35%,transparent)`,
      marginBottom: last ? 0 : (compact ? 4 : 6),
    }}>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:compact?12:13,fontWeight:700,color:TEXT}}>{label}</div>
        {hint && <div style={{fontSize:compact?11:11,color:DIM,marginTop:compact?1:2,lineHeight:1.35}}>{hint}</div>}
      </div>
      <div style={{flexShrink:0}}>{children}</div>
    </div>
  );
}

// Кольорова картка-групувальник для «Профілю» — той самий градієнт-тінт
// і бордер, що в Row (Сповіщення/Ліміти), тільки як контейнер на кілька полів.
const DIR_GLYPH = { "🧩":"grid", "💅":"sparkle", "🎓":"school", "💬":"chat" };
function ProfileCard({ color, icon, title, children }) {
  const { BG_DEEP, FOG, SURFACE, BORDER, TEXT } = useContext(ThemeContext);
  if (FOG) return (
    <div style={{borderRadius:18,padding:"12px 14px",marginBottom:12,background:SURFACE,border:`1px solid ${BORDER}`}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
        <MetalIcon name={icon} size={28}/>
        <span style={{fontSize:13,fontWeight:700,color:TEXT}}>{title}</span>
      </div>
      {children}
    </div>
  );
  return (
    <div style={{
      borderRadius:14,padding:"12px 14px",marginBottom:12,
      background:`linear-gradient(135deg,color-mix(in srgb,${color} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
      border:`1px solid color-mix(in srgb,${color} 35%,transparent)`,
    }}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
        <MetalIcon name={icon} size={28}/>
        <span style={{fontSize:12,fontWeight:800,color:TEXT}}>{title}</span>
      </div>
      {children}
    </div>
  );
}

// Кнопка «Заповнити зараз»: одразу запускає автовідкриття слотів (AutoSlots слухає подію) і показує підсумок
function AutoSlotsRunButton() {
  const { BORDER, TEXT, DIM } = useContext(ThemeContext);
  const [state, setState] = useState("idle"); // idle | busy | msg
  const [msg, setMsg] = useState("");
  const run = () => {
    setState("busy");
    let answered = false, sum = null;
    const done = (res) => {
      answered = true;
      // Салон, режим «Усі»: відповідає автовідкриття кожного майстра — показуємо суму
      if (res?.days != null && sum && !res.error && !res.busy) sum = { days: sum.days + res.days, removed: (sum.removed || 0) + (res.removed || 0) };
      else if (!sum || !res || res.error) sum = res;
      const r = sum;
      setMsg(!r ? "Немає відповіді — оновіть сторінку й повторіть" : r.error ? `Помилка: ${r.error}` : r.busy ? "Вже виконується — зачекайте кілька секунд" : r.days || r.removed ? `Готово: оновлено днів — ${r.days}, прибрано вільних слотів — ${r.removed}` : "Усе вже заповнено — нових днів немає");
      setState("msg");
      setTimeout(() => setState("idle"), 6000);
    };
    window.dispatchEvent(new CustomEvent("autoslots-run", { detail: { cb: done } }));
    setTimeout(() => { if (!answered) done(null); }, 15000);
  };
  return (
    <div style={{marginBottom:6}}>
      <button onClick={run} disabled={state==="busy"} style={{width:"100%",minHeight:44,padding:"10px",borderRadius:14,cursor:state==="busy"?"default":"pointer",background:"transparent",border:`1px solid ${BORDER}`,color:TEXT,fontSize:13,fontWeight:700,fontFamily:"inherit",opacity:state==="busy"?0.6:1}}>
        {state==="busy" ? "Заповнюю…" : <span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="bolt" size={20}/>Заповнити зараз</span>}
      </button>
      {state==="msg" && <div style={{fontSize:11,color:DIM,marginTop:4,textAlign:"center"}}>{msg}</div>}
    </div>
  );
}

function RowBlock({ label, hint, children, last, color }) {
  const { BG_DEEP, ACCENT, TEXT, DIM } = useContext(ThemeContext);
  const c = color || ACCENT;
  return (
    <div style={{
      padding:"9px 12px", borderRadius:10,
      background:`linear-gradient(135deg,color-mix(in srgb,${c} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
      border:`1px solid color-mix(in srgb,${c} 55%,transparent)`,
      backgroundClip:"padding-box",
      marginBottom: last ? 0 : 6,
    }}>
      <div style={{fontSize:13,fontWeight:700,color:TEXT,marginBottom:hint?2:8}}>{label}</div>
      {hint && <div style={{fontSize:11,color:DIM,marginBottom:8,lineHeight:1.35}}>{hint}</div>}
      {children}
    </div>
  );
}

function Chip({ label, active, onClick, equal, ariaLabel }) {
  const eq = equal ? {flex:"1 1 0",minWidth:0} : null;
  const { ACC_HI, ACCENT, SURF_HI, SURFACE, DIM, SO, FOG, BORDER, BTN_TX } = useContext(ThemeContext);
  if (FOG) return (
    <button onClick={onClick} aria-label={ariaLabel} style={{flex:"1 1 auto",padding:"9px 13px",borderRadius:99,cursor:"pointer",fontSize:12,fontWeight:600,fontFamily:"inherit",
      border:`1px solid ${active?"transparent":BORDER}`,background:active?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:SURFACE,color:active?BTN_TX:DIM}}>{label}</button>
  );
  return (
    <button onClick={onClick} aria-label={ariaLabel} style={{
      ...eq,padding:"6px 12px",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,
      background:active?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,
      color:active?"#fff":DIM,boxShadow:active?"none":SO,
    }}>{label}</button>
  );
}

// Нижня панель: які вкладки видно, їх порядок (↑↓) і 3 вкладки на панелі телефона
function NavBarEditor({ settings: accSettings, setSettings: setAccSettings }) {
  const { TEXT, DIM, FAINT, BORDER, ACCENT, BLUE } = useContext(ThemeContext);
  // «Лише цей пристрій»: правки йдуть у localStorage, спільні налаштування акаунта не змінюються
  const navLocal = useNavLocal();
  const settings = navLocal ? { ...accSettings, ...navLocal } : accSettings;
  const setSettings = navLocal ? fn => writeNavLocal(fn(settings)) : setAccSettings;
  const toggleLocal = on => writeNavLocal(on ? pickNav(accSettings) : null);
  const tl = createT(useContext(LangContext));
  const shownIds = navVisibleOf(settings).map(t => t.id);
  const shown = new Set(shownIds);
  const prim = navPrimaryOf(settings).filter(id => shown.has(id));
  const order = settings.navCustom && Array.isArray(settings.navTabs)
    ? [...shownIds, ...TAB_IDS.map(t => t.id).filter(id => !shown.has(id))]
    : TAB_IDS.map(t => t.id);
  const save = (ord, sh, pr) => setSettings(s => ({ ...s, navCustom: true,
    navTabs: ord.filter(id => sh.has(id)), navPrimary: ord.filter(id => sh.has(id) && pr.includes(id)) }));
  const move = (i, d) => { const o = [...order]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; save(o, shown, prim); };
  const toggleShow = id => { if (id === "settings") return; const sh = new Set(shown); sh.has(id) ? sh.delete(id) : sh.add(id); save(order, sh, prim); };
  const togglePrim = id => { if (!shown.has(id)) return; const on = prim.includes(id); if (on && prim.length === 1) return; if (!on && prim.length >= NAV_PRIMARY_MAX) return; save(order, shown, on ? prim.filter(x => x !== id) : [...prim, id]); };
  const reset = () => setSettings(s => ({ ...s, navCustom: null, navPlus: null, navAccent: null, navTabs: TAB_IDS.map(t => t.id).filter(id => id !== "queue"), navPrimary: null }));
  const phone = order.filter(id => shown.has(id) && prim.includes(id)).map(id => tl(TAB_IDS.find(t => t.id === id).lk));
  const btn = (dis) => ({ width:30,height:30,borderRadius:8,border:`1px solid ${BORDER}`,background:"rgba(255,255,255,0.05)",color:dis?FAINT:TEXT,cursor:dis?"default":"pointer",fontSize:14,fontFamily:"inherit",padding:0,flexShrink:0,opacity:dis?0.4:1 });
  return (
    <div>
      <Row compact color={BLUE} label="Лише цей пристрій" hint="Своя панель на цьому телефоні чи ПК; інші пристрої лишаються зі спільними налаштуваннями">
        <Toggle color={BLUE} on={!!navLocal} onChange={toggleLocal}/>
      </Row>
      <div style={{height:8}}/>
      <Hint style={{marginBottom:8}}>До трьох кнопок — на панелі телефона, решта — в меню «Ще»</Hint>
      <RowBlock color={navAccentOf(settings)[0]} label="Колір панелі" hint="Активна вкладка, кнопка «+» і «Ще»">
        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
          {Object.entries(NAV_ACCENTS).map(([id,[c,hi]]) => {
            const on = navAccentOf(settings) === NAV_ACCENTS[id];
            return <button key={id} aria-label={{blue:"Синій",violet:"Фіолетовий",teal:"Бірюзовий",orange:"Помаранчевий",pink:"Рожевий"}[id]} aria-pressed={on} onClick={()=>setSettings(s=>({...s,navAccent:id}))}
              style={{width:34,height:34,borderRadius:"50%",cursor:"pointer",padding:0,background:`linear-gradient(145deg,${hi},${c})`,
                border:on?"2px solid #fff":"2px solid transparent",boxShadow:on?`0 0 0 2px ${c},0 0 12px ${c}99`:"0 2px 6px rgba(0,0,0,0.35)"}}/>;
          })}
        </div>
      </RowBlock>
      <RowBlock color={BLUE} label="Кнопка «+»" hint="Що відкриває кругла кнопка посередині панелі телефона. Довге натискання — меню всіх дій">
        <div style={{display:"flex",gap:6}}>
          {[["booking","Новий запис"],["student","Новий клієнт"],["off","Сховати"]].map(([id,lb])=>(
            <Chip equal key={id} label={lb} active={navPlusOf(settings)===id} onClick={()=>setSettings(s=>({...s,navPlus:id}))}/>
          ))}
        </div>
      </RowBlock>
      <div style={{fontSize:12,color:DIM,margin:"10px 0"}}>Телефон: <b style={{color:TEXT}}>{[...phone.slice(0,2), ...(navPlusOf(settings)==="off"?[]:["+"]), ...phone.slice(2), "Ще"].join(" · ")}</b></div>
      {order.map((id, i) => {
        const t = TAB_IDS.find(x => x.id === id); const on = shown.has(id); const pr = prim.includes(id);
        const prDis = !on || (!pr && prim.length >= NAV_PRIMARY_MAX);
        return (
          <div key={id} style={{display:"flex",alignItems:"center",gap:6,padding:"6px 0",borderTop:i?`1px solid ${BORDER}`:"none"}}>
            <button aria-label="Вгору" style={btn(i===0)} onClick={()=>move(i,-1)}>↑</button>
            <button aria-label="Вниз" style={btn(i===order.length-1)} onClick={()=>move(i,1)}>↓</button>
            <MetalIcon name={TAB_ICON[id][0]} size={26} color={on ? TAB_ICON[id][1] : `color-mix(in srgb,${TAB_ICON[id][1]} 40%,#6b7280)`} style={{flexShrink:0,opacity:on?1:0.6}}/>
            <span style={{flex:1,minWidth:0,fontSize:13,fontWeight:700,color:on?TEXT:FAINT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{tl(t.lk)}</span>
            <button aria-label="На панелі телефона" aria-pressed={pr} onClick={()=>togglePrim(id)} style={{...btn(prDis && !pr),width:36,borderColor:pr?BLUE:BORDER,background:pr?`color-mix(in srgb,${BLUE} 25%,transparent)`:"rgba(255,255,255,0.05)"}}>📱</button>
            <div style={{opacity:id==="settings"?0.4:1,pointerEvents:id==="settings"?"none":"auto"}}><Toggle color={ACCENT} on={on} onChange={()=>toggleShow(id)}/></div>
          </div>
        );
      })}
      <button onClick={reset} style={{marginTop:8,padding:"7px 12px",borderRadius:8,border:`1px solid ${BORDER}`,background:"transparent",color:DIM,cursor:"pointer",fontSize:12,fontFamily:"inherit"}}>Скинути</button>
    </div>
  );
}

// Слово-підтвердження: приймаємо і українське, і переклад на поточну мову (placeholder перекладається автоматично)
const okWord = (typed, word) => [word, tr(word).toUpperCase()].includes(String(typed).trim().toUpperCase());

function Info({ title, text, color }) {
  const { BLUE, DIM } = useContext(ThemeContext);
  const c = color || BLUE;
  return (
    <div style={{
      background:`linear-gradient(145deg,${c}0d,${c}05)`,
      border:`1px solid ${c}30`,
      borderRadius:10,padding:"10px 12px",marginTop:2,marginBottom:10,
    }}>
      <div style={{fontSize:11,fontWeight:700,color:c,marginBottom:4,display:"flex",alignItems:"center",gap:6}}><MetalIcon name="info" size={16}/>{title}</div>
      <div style={{fontSize:11,color:DIM,lineHeight:1.6}}>{String(text||"").split("\n").map((ln,i)=>ln ? <div key={i}>{ln}</div> : <div key={i} style={{height:8}}/>)}</div>
    </div>
  );
}

// Список часу: тап по часу відкриває вибір зі списку (крок — з налаштувань)
function TimeListSheet({ loM, hiM, sm, curM, onPick, onClose }) {
  const { TEXT, FAINT, GREEN, BG_DEEP, SURF_HI, SHEET } = useContext(ThemeContext);
  const selRef = useRef(null);
  const items = [];
  const st = (hiM - loM) / sm > 300 ? 5 : sm;              // дрібний крок (1 хв) → список по 5 хв, щоб не роздувати його
  for (let m = Math.ceil(loM / st) * st; m <= hiM; m += st) items.push(m);
  if (!items.includes(curM)) { items.push(curM); items.sort((a, b) => a - b); }
  useEffect(() => { selRef.current?.scrollIntoView({ block: "center" }); }, []);
  const fm = m => `${String(Math.floor(m / 60)).padStart(2,"0")}:${String(m % 60).padStart(2,"0")}`;
  return createPortal(
    <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:2000,background:"rgba(0,0,0,.55)",backdropFilter:"blur(8px)",WebkitBackdropFilter:"blur(8px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxHeight:"55vh",overflowY:"auto",background:SHEET||BG_DEEP,borderRadius:"18px 18px 0 0",padding:"8px 10px calc(12px + env(safe-area-inset-bottom))",boxShadow:"0 -8px 30px rgba(0,0,0,.5)"}}>
        {items.map(m => {
          const on = m === curM;
          return (
            <button key={m} ref={on ? selRef : null} onClick={()=>{ onPick(m); onClose(); }} style={{
              display:"block",width:"100%",height:44,border:"none",cursor:"pointer",borderRadius:10,marginBottom:2,
              fontSize:on?20:17,fontWeight:on?800:600,fontVariantNumeric:"tabular-nums",
              background:on?`color-mix(in srgb,${GREEN} 28%,${SURF_HI||BG_DEEP})`:"transparent",color:on?TEXT:FAINT,
            }}>{fm(m)}</button>
          );
        })}
      </div>
    </div>,
    document.body
  );
}

function TimeInput({ value, onChange, min=0, max=24, step=1/60, compact=false, block=false }) {
  const [open, setOpen] = useState(false);
  const { BG_DEEP, TEXT, FAINT, SI, FOG, SURF_HI } = useContext(ThemeContext);
  const tm = Math.round((Number(value) || 0) * 60);        // хвилини від півночі — точність 1 хв
  const minM = Math.round(min * 60), maxM = Math.round(max * 60);
  const disp = `${String(Math.floor(tm / 60)).padStart(2,"0")}:${String(tm % 60).padStart(2,"0")}`;
  const setM = (n) => onChange(Math.min(maxM, Math.max(minM, n)) / 60);
  // Утримання ‹ › повторює крок із прискоренням: по одній хвилині тапати довго
  const sm = Math.max(1, Math.round(step * 60));            // крок ‹ › у хвилинах (налаштовується в «Графіку»)
  const hold = useRef(null);
  const stop = () => { clearTimeout(hold.current); hold.current = null; };
  const start = (dir) => {
    let cur = sm > 1 ? Math.round(tm / sm) * sm : tm, n = 0;
    const step = () => { cur = Math.min(maxM, Math.max(minM, cur + dir * sm)); onChange(cur / 60); };
    const loop = () => { step(); n++; hold.current = setTimeout(loop, n > 12 ? 40 : 120); };
    step(); hold.current = setTimeout(loop, 400); // перший крок одразу, повтор — лише при утриманні
  };
  useEffect(() => stop, []);
  const bW = compact ? 14 : 32;
  const bH = compact ? 20 : 38;
  const fS = compact ? 11 : 22;
  const dW = compact ? 28 : 64;
  const dS = compact ? 9 : 18;
  const btn = (dir, ch) => (
    <button aria-label={dir<0?"Зменшити час":"Збільшити час"} onPointerDown={e=>{ e.preventDefault(); start(dir); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      style={{width:bW,height:bH,border:"none",cursor:"pointer",background:"transparent",color:FAINT,fontSize:fS,padding:0,lineHeight:1,touchAction:"none"}}>{ch}</button>
  );
  return (
    <>
    <div style={{display:"flex",alignItems:"center",background:FOG?SURF_HI:BG_DEEP,borderRadius:FOG?12:7,boxShadow:FOG?"none":SI,overflow:"hidden",...(block?{width:"100%",justifyContent:"space-between"}:{})}}>
      {btn(-1,"‹")}
      <button onClick={()=>setOpen(true)} style={{fontSize:dS,fontWeight:700,color:TEXT,minWidth:dW,...(block?{flex:1}:{}),textAlign:"center",cursor:"pointer",border:"none",background:"transparent",padding:0,alignSelf:"stretch"}}>{disp}</button>
      {btn(1,"›")}
    </div>
    {open && <TimeListSheet loM={minM} hiM={maxM} sm={sm} curM={tm} onPick={m=>setM(m)} onClose={()=>setOpen(false)}/>}
    </>
  );
}

// Старти слотів дня — та сама логіка, що й у генерації слотів (id4drive-admin):
// крок 60 хв, слот, що перетинає обід, пропускається, після обіду сітка йде від його кінця.
function daySlotStarts(d) {
  const lS = (d.lunchStart ?? 12) * 60, lE = (d.lunchEnd ?? 13) * 60;
  const useL = !!d.lunchEnabled && lE > lS;
  const out = [];
  for (let m = Math.round(d.start * 60); m < Math.round(d.end * 60); m += 60) {
    if (useL && m < lE && m + 60 > lS) { m = lE - 60; continue; }
    if (m + 60 > Math.round(d.end * 60)) break; // як у генераторі: слот, що не вміщається до кінця дня, не створюється
    out.push(m);
  }
  return out;
}

// Скорочення «годин» для вузьких плиток днів (українською — повне слово)
const HRS_SHORT = { en: "hrs", pl: "godz.", de: "Std.", es: "h", fr: "h" };
export function WeekScheduleEditor({ weekSchedule, updDay: updDay0, setWeek: setWeek0, step = 30, setStep }) {
  // «Перші кроки»: графік змінив сам майстер (не довантаження з бази) — крок виконано
  const updDay = (...a) => { markFirstStep("plan"); return updDay0(...a); };
  const setWeek = (...a) => { markFirstStep("plan"); return setWeek0(...a); };
  const { BG_DEEP, SURF_HI, SURFACE, TEXT, DIM, FAINT, GREEN, RED, GOLD, ACCENT, SI, SO, BTN_TX, INK } = useContext(ThemeContext);
  const [sel, setSel] = useState(0);
  // «Скло» (варіант 1): напівпрозорі картки з розмиттям і підписом з металевою іконкою
  const glass = {borderRadius:18,padding:"12px 10px",background:`rgba(${INK},0.06)`,backdropFilter:"blur(14px)",WebkitBackdropFilter:"blur(14px)",border:`1px solid rgba(${INK},0.12)`};
  const boxLbl = (icon, text) => (
    <div style={{display:"flex",alignItems:"center",gap:8,fontSize:11,fontWeight:800,letterSpacing:1.2,color:DIM,textTransform:"uppercase",marginBottom:10,padding:"0 2px"}}>
      <MetalIc id={icon} size={22}/>{text}
    </div>
  );
  const day = weekSchedule[sel];
  const lS = day.lunchStart ?? 12, lE = day.lunchEnd ?? 13;
  const fmt = x => { const m = Math.round(x * 60); return `${String(Math.floor(m / 60)).padStart(2,"0")}:${String(m % 60).padStart(2,"0")}`; };
  const fmtHM = durHoursText;
  const hrs = d => d.enabled ? Math.max(0, d.end - d.start - (d.lunchEnabled ? Math.max(0, Math.min(d.end, d.lunchEnd ?? 13) - Math.max(d.start, d.lunchStart ?? 12)) : 0)) : 0;
  const total = weekSchedule.reduce((s, d) => s + hrs(d), 0);
  const slots = day.enabled ? daySlotStarts(day) : [];
  const gaps = [];
  slots.forEach((m, i) => {
    const nx = slots[i + 1];
    if (nx == null) return;
    const g0 = m + 60;
    // сам обід — не «прогалина»: вільним лишається лише відрізок до початку обіду
    const g1 = day.lunchEnabled && lS * 60 >= g0 && lS * 60 < nx ? lS * 60 : nx;
    if (g1 - g0 >= 30) gaps.push([g0, g1]);
  });
  const copyAll = () => setWeek(weekSchedule.map(d => d.enabled
    ? {...d, start: day.start, end: day.end, lunchEnabled: !!day.lunchEnabled, lunchStart: lS, lunchEnd: lE}
    : d));
  return (
    <div style={{paddingTop:10,display:"flex",flexDirection:"column",gap:10}}>
      <div style={glass}>
      <div style={{display:"flex",gap:5}}>
        {DAY_NAMES.map((n, i) => {
          const d = weekSchedule[i];
          const col = i === sel ? ACCENT : GREEN;
          const on = i === sel;
          return (
            <button key={i} onClick={()=>setSel(i)} style={{
              flex:1,minWidth:0,padding:"9px 0 8px",borderRadius:14,cursor:"pointer",
              display:"flex",flexDirection:"column",alignItems:"center",gap:2,
              background:on
                ?`linear-gradient(160deg,color-mix(in srgb,${col} 70%,#fff),${col})`
                :d.enabled?`color-mix(in srgb,${col} 18%,transparent)`:`rgba(${INK},0.05)`,
              border:on?"1px solid transparent":d.enabled?`1px solid color-mix(in srgb,${col} 45%,transparent)`:`1px solid rgba(${INK},0.08)`,
              opacity:!on&&!d.enabled?0.85:1,
              boxShadow:on?`0 4px 14px color-mix(in srgb,${col} 45%,transparent)`:"none",
              transform:on?"translateY(-2px)":"none",transition:"all .15s",
            }}>
              <span style={{fontSize:14,fontWeight:800,color:on?"#0b1a08":d.enabled?"#fff":FAINT}}>{n}</span>
              {/* вузька плитка: число й слово окремими рядками — без скорочення «г» */}
              <span style={{fontSize:11,fontWeight:700,color:on?"#0b1a08":d.enabled?"rgba(255,255,255,0.85)":FAINT,lineHeight:1.05,textAlign:"center"}}>{d.enabled ? <>{String(Math.round(hrs(d) * 10) / 10).replace(".", ",")}<br/>{HRS_SHORT[getLang()]
                ? <span data-no-i18n style={{fontSize:9}}>{HRS_SHORT[getLang()]}</span> /* «Stunden» не влазить у плитку 320px */
                : <span style={{fontSize:9}}>{plural(Math.round(hrs(d) * 10) / 10, HOURS)}</span>}</> : "—"}</span>
            </button>
          );
        })}
      </div>
      </div>
      {/* Картки-близнюки «Робота» і «Перерва»: однаковий вигляд — іконка, назва, підсумок, перемикач, пара степерів */}
      {(() => {
        const twin = (icon, title, sub, on, onToggle, cols) => (
          <div style={glass}>
            <div style={{display:"flex",alignItems:"center",gap:10,padding:"0 2px"}}>
              <MetalIc id={icon} size={30}/>
              <div style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",lineHeight:1.2}}>
                <span style={{fontSize:16,fontWeight:800,color:on?TEXT:FAINT}}>{title}</span>
                <span style={{fontSize:12,fontWeight:700,color:DIM,fontVariantNumeric:"tabular-nums",lineHeight:1.25}}>{sub}</span>
              </div>
              <Toggle color={on?GREEN:RED} on={on} onChange={onToggle}/>
            </div>
            {on && (
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginTop:12}}>
                {cols.map(([lbl, el]) => (
                  <div key={lbl} style={{minWidth:0}}>
                    <div style={{fontSize:11,fontWeight:800,letterSpacing:1.2,color:DIM,textTransform:"uppercase",textAlign:"center",marginBottom:6}}>{lbl}</div>
                    {el}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
        return (<>
          {twin("wk_day", DAY_NAMES[sel],
            day.enabled ? `${fmt(day.start)}–${fmt(day.end)} · ${fmtHM(hrs(day))} роботи` : "Вихідний день",
            day.enabled, v=>updDay(sel,{enabled:v}), [
              ["Початок", <TimeInput block value={day.start} onChange={v=>updDay(sel,{start:v})} min={0} max={day.end-step/60} step={step/60}/>],
              ["Кінець",  <TimeInput block value={day.end} onChange={v=>updDay(sel,{end:v})} min={day.start+step/60} max={24} step={step/60}/>],
            ])}
          {day.enabled && twin("wk_cup", "Перерва",
            day.lunchEnabled ? `${fmt(lS)}–${fmt(lE)}` : "Без перерви",
            !!day.lunchEnabled, v=>updDay(sel,{lunchEnabled:v}), [
              ["З",  <TimeInput block value={lS} onChange={v=>updDay(sel,{lunchStart:v})} min={0} max={lE-step/60} step={step/60}/>],
              ["До", <TimeInput block value={lE} onChange={v=>updDay(sel,{lunchEnd:v})} min={lS+step/60} max={24} step={step/60}/>],
            ])}
        </>);
      })()}
      {day.enabled && (
          <div style={glass}>
            {boxLbl("wk_grid",<>СЛОТИ ДНЯ · {slots.length}</>)}
            {(() => {
              // Рядки по ≤4 слоти, розподілені порівну; кожен рядок на всю ширину
              const rows = Math.max(1, Math.ceil(slots.length / 4));
              const out = []; let from = 0;
              for (let r = 0; r < rows; r++) {
                const n = Math.ceil((slots.length - from) / (rows - r));
                out.push(slots.slice(from, from + n)); from += n;
              }
              return out.map((row, ri) => (
                <div key={ri} style={{display:"flex",gap:5,marginTop:ri?5:0}}>
                  {row.map(m => (
                    <span key={m} style={{flex:"1 1 0",minWidth:0,textAlign:"center",fontSize:12,fontWeight:800,padding:"6px 4px",borderRadius:8,color:TEXT,
                      background:`color-mix(in srgb,${GREEN} 18%,${BG_DEEP})`,border:`1px solid color-mix(in srgb,${GREEN} 35%,transparent)`}}>{fmt(m/60)}</span>
                  ))}
                </div>
              ));
            })()}
            {gaps.map((g, i) => (
              <div key={i} style={{fontSize:11,color:GOLD,marginTop:6,display:"flex",alignItems:"flex-start",gap:5}}><MetalIcon name="warn" size={16}/><span>{fmt(g[0]/60)}–{fmt(g[1]/60)} без слота (не вміщається запис на 1 годину)</span></div>
            ))}
          </div>
      )}
      {day.enabled && (
        <button onClick={copyAll} style={{width:"100%",padding:"13px",borderRadius:14,cursor:"pointer",fontSize:13,fontWeight:800,
          color:BTN_TX||"#fff",background:`linear-gradient(135deg,color-mix(in srgb,${ACCENT} 80%,#000),${ACCENT})`,border:"none",
          boxShadow:`0 4px 14px color-mix(in srgb,${ACCENT} 35%,transparent)`}}>
          Копіювати {DAY_NAMES[sel]} на всі робочі дні
        </button>
      )}
      <div style={{textAlign:"center",fontSize:12,color:DIM}}>Усього <b style={{color:TEXT}}>{fmtHM(total)}</b> на тиждень</div>
    </div>
  );
}

// Стискаємо фото до maxSize по довшій стороні перед завантаженням у Storage —
// прямий телефонний JPG може важити 5-10 МБ, а на публічному лендингу таке
// вантажити марно.
// ─── КАДРУВАННЯ ФОТО ПЕРЕД ЗАВАНТАЖЕННЯМ ─────────────────────────
// Перетягніть фото пальцем і збільште щипком (або повзунком / кнопками +/−), щоб обличчя
// не обрізалось. Що видно в рамці — те й збережеться (квадрат; для аватара рамка кругла).
function PhotoCropModal({ file, round, outSize, title, onCancel, onDone }) {
  const { BG_DEEP, SURF_HI, SURFACE, TEXT, DIM, FAINT, GOLD, BORDER } = useContext(ThemeContext);
  const [img, setImg] = useState(null);
  const [err, setErr] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const F = Math.min(340, (typeof window !== "undefined" ? window.innerWidth : 360) - 84);
  const ptrs = useRef(new Map());
  const gest = useRef(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => setImg(im);
    im.onerror = () => setErr(true);
    im.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const s0 = img ? F / Math.min(img.width, img.height) : 1; // масштаб «заповнити рамку»
  const sc = s0 * zoom;
  const dw = img ? img.width * sc : F, dh = img ? img.height * sc : F;
  const clamp = (o, z = zoom) => {
    if (!img) return o;
    const w = img.width * s0 * z, h = img.height * s0 * z;
    const mx = Math.max(0, (w - F) / 2), my = Math.max(0, (h - F) / 2);
    return { x: Math.min(mx, Math.max(-mx, o.x)), y: Math.min(my, Math.max(-my, o.y)) };
  };
  const setZ = (z) => { const nz = Math.min(4, Math.max(1, z)); setZoom(nz); setOff(o => clamp(o, nz)); };

  const onDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      gest.current = { type: "pinch", d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
    } else {
      gest.current = { type: "drag", x: e.clientX, y: e.clientY, o: off };
    }
  };
  const onMove = (e) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gest.current;
    if (!g) return;
    if (g.type === "pinch" && ptrs.current.size >= 2) {
      const [a, b] = [...ptrs.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.d > 0) setZ(g.z * (d / g.d));
    } else if (g.type === "drag" && ptrs.current.size === 1) {
      setOff(clamp({ x: g.o.x + (e.clientX - g.x), y: g.o.y + (e.clientY - g.y) }));
    }
  };
  const onUp = (e) => {
    ptrs.current.delete(e.pointerId);
    gest.current = ptrs.current.size === 1
      ? { type: "drag", x: [...ptrs.current.values()][0].x, y: [...ptrs.current.values()][0].y, o: off }
      : null;
  };

  const save = () => {
    if (!img || saving) return;
    setSaving(true);
    const canvas = document.createElement("canvas");
    canvas.width = outSize; canvas.height = outSize;
    const left = F / 2 - dw / 2 + off.x, top = F / 2 - dh / 2 + off.y; // положення фото відносно рамки (px екрана)
    canvas.getContext("2d").drawImage(img, -left / sc, -top / sc, F / sc, F / sc, 0, 0, outSize, outSize);
    canvas.toBlob((blob) => { if (blob) onDone(blob); else { setSaving(false); setErr(true); } }, "image/jpeg", 0.88);
  };

  const circBtn = { width:48, height:48, borderRadius:14, border:"none", cursor:"pointer", fontFamily:"inherit", fontSize:24, fontWeight:800, color:TEXT, background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`, display:"flex", alignItems:"center", justifyContent:"center", padding:0, flexShrink:0 };
  return createPortal(
    <div style={{ position:"fixed", inset:0, zIndex:9700, background:"rgba(0,0,0,0.88)", display:"flex", alignItems:"center", justifyContent:"center", padding:16, boxSizing:"border-box" }}>
      <div style={{ width:"100%", maxWidth:400, background:BG_DEEP, borderRadius:20, border:`1px solid ${BORDER}`, padding:"16px 16px 18px", boxSizing:"border-box", maxHeight:"96dvh", overflowY:"auto" }}>
        <div style={{ fontSize:16, fontWeight:800, color:TEXT, textAlign:"center", marginBottom:4 }}>{title}</div>
        <Hint style={{ marginBottom:14 }}>Перетягніть і збільште фото — клієнти бачать те, що в рамці</Hint>
        {err ? (
          <div style={{ color:"#fca5a5", fontSize:13, textAlign:"center", padding:"30px 0" }}>Не вдалося відкрити фото. Спробуйте інший файл.</div>
        ) : (
          <div
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onWheel={(e) => setZ(zoom * (e.deltaY < 0 ? 1.1 : 0.9))}
            style={{ width:F, height:F, margin:"0 auto 14px", position:"relative", overflow:"hidden", borderRadius: round ? "50%" : 16, background:"#000", touchAction:"none", cursor:"grab", border:`2px solid ${GOLD}`, boxSizing:"content-box", userSelect:"none" }}>
            {img && <img src={img.src} alt="" draggable={false} style={{ position:"absolute", left: F/2 - dw/2 + off.x, top: F/2 - dh/2 + off.y, width:dw, height:dh, maxWidth:"none", pointerEvents:"none", userSelect:"none" }}/>}
            {!img && <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center", color:FAINT, fontSize:13 }}>Завантаження…</div>}
          </div>
        )}
        {!err && (
          <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:16 }}>
            <button onClick={() => setZ(zoom - 0.25)} aria-label="Зменшити" style={circBtn}>−</button>
            <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZ(Number(e.target.value))} style={{ flex:1, height:32 }}/>
            <button onClick={() => setZ(zoom + 0.25)} aria-label="Збільшити" style={circBtn}>+</button>
          </div>
        )}
        <div className="modal-footer" style={{ gap:10 }}>
          <button onClick={onCancel} disabled={saving} style={{ padding:"14px", borderRadius:14, border:`1px solid ${BORDER}`, background:"rgba(255,255,255,0.05)", color:TEXT, fontSize:15, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>Скасувати</button>
          <button onClick={save} disabled={!img || saving || err} style={{ padding:"14px", borderRadius:14, border:"none", background:`linear-gradient(145deg,${GOLD}cc,${GOLD}88)`, color:"#1a1a1a", fontSize:15, fontWeight:800, cursor:"pointer", fontFamily:"inherit", opacity:(!img||err)?0.5:1 }}>{saving ? "Зберігаю…" : "Зберегти"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Leaflet — імперативно, без react-leaflet: карта створюється один раз у
// useEffect на порожньому div, маркер перетягується/ставиться кліком.
function LocationMap({ lat, lng, onPick, flyTo }) {
  const { ACCENT } = useContext(ThemeContext);
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const start = [lat || 50.4501, lng || 30.5234];
    const map = L.map(mapEl.current, { attributionControl: false }).setView(start, (lat && lng) ? 15 : 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
    const icon = L.divIcon({
      className: "",
      html: `<div style="width:26px;height:26px;border-radius:50% 50% 50% 0;background:${ACCENT};transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.5)"></div>`,
      iconSize: [26, 26], iconAnchor: [13, 26],
    });
    const marker = L.marker(start, { draggable: true, icon }).addTo(map);
    marker.getElement()?.setAttribute("aria-label", "Позначка на карті");
    marker.on("dragend", () => { const p = marker.getLatLng(); onPick(p.lat, p.lng); });
    map.on("click", (e) => { marker.setLatLng(e.latlng); onPick(e.latlng.lat, e.latlng.lng); });
    mapRef.current = map; markerRef.current = marker;
    return () => { map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- карта створюється один раз; зміни lat/lng ззовні (після drag/click) ігноруємо навмисно
  }, []);

  // Пошук адреси (окремий блок нижче) не чіпає lat/lng-пропси напряму (вони
  // навмисно ігноруються вище) — тому переліт мапи на знайдену точку йде
  // через окремий тригер flyTo {lat,lng,ts}, щоб спрацьовувало навіть коли
  // координати знайденої адреси збігаються з попередніми (ts завжди новий).
  useEffect(() => {
    if (!flyTo || !mapRef.current || !markerRef.current) return;
    const ll = [flyTo.lat, flyTo.lng];
    markerRef.current.setLatLng(ll);
    mapRef.current.setView(ll, 15);
  }, [flyTo]);

  return <div ref={mapEl} style={{ width: "100%", height: 220, borderRadius: 14, overflow: "hidden" }} />;
}

// Повноекранний перегляд фото (портал) — пінч-зум двома пальцями, подвійний
// тап для швидкого зуму, свайп вліво/вправо для гортання між усіма фото
// (коли не наближено). Без сторонніх бібліотек, чисті touch-події.
function PhotoViewer({ photos, index, onClose }) {
  const [i, setI] = useState(index);
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const g = useRef({ mode: null, startDist: 0, startScale: 1, startX: 0, startY: 0, startTx: 0, startTy: 0, lastTap: 0 });

  useEffect(() => { setScale(1); setTx(0); setTy(0); }, [i]);

  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  const onTouchStart = (e) => {
    if (e.touches.length === 2) {
      g.current.mode = "pinch";
      g.current.startDist = dist(e.touches[0], e.touches[1]);
      g.current.startScale = scale;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - g.current.lastTap < 280) {
        setScale(s => s > 1 ? 1 : 2.5); setTx(0); setTy(0);
        g.current.mode = null; g.current.lastTap = 0;
        return;
      }
      g.current.lastTap = now;
      g.current.mode = scale > 1 ? "pan" : "swipe";
      g.current.startX = e.touches[0].clientX;
      g.current.startY = e.touches[0].clientY;
      g.current.startTx = tx; g.current.startTy = ty;
    }
  };
  const onTouchMove = (e) => {
    if (g.current.mode === "pinch" && e.touches.length === 2) {
      const d = dist(e.touches[0], e.touches[1]);
      setScale(Math.min(4, Math.max(1, g.current.startScale * (d / g.current.startDist))));
    } else if (g.current.mode === "pan" && e.touches.length === 1) {
      setTx(g.current.startTx + (e.touches[0].clientX - g.current.startX));
      setTy(g.current.startTy + (e.touches[0].clientY - g.current.startY));
    } else if (g.current.mode === "swipe" && e.touches.length === 1) {
      setTx(e.touches[0].clientX - g.current.startX);
    }
  };
  const onTouchEnd = () => {
    if (g.current.mode === "swipe") {
      if (tx > 60 && i > 0) setI(v => v - 1);
      else if (tx < -60 && i < photos.length - 1) setI(v => v + 1);
      setTx(0);
    } else if (scale < 1.05) { setScale(1); setTx(0); setTy(0); }
    g.current.mode = null;
  };

  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.94)", touchAction: "none" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <button onClick={onClose} aria-label="Закрити" style={{
        position: "absolute", top: "calc(14px + env(safe-area-inset-top,0px))", right: 14, zIndex: 1,
        width: 36, height: 36, borderRadius: "50%", border: "none", background: "rgba(255,255,255,0.14)",
        color: "#fff", fontSize: 18, cursor: "pointer",
      }}>×</button>
      {photos.length > 1 && (
        <div style={{
          position: "absolute", top: "calc(18px + env(safe-area-inset-top,0px))", left: 0, right: 0,
          textAlign: "center", color: "rgba(255,255,255,0.7)", fontSize: 12, fontWeight: 700,
        }}>{i + 1} / {photos.length}</div>
      )}
      <div
        style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
      >
        <img src={photos[i]} alt="" draggable={false} style={{
          maxWidth: "92%", maxHeight: "85vh", objectFit: "contain", userSelect: "none",
          transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
          transition: g.current.mode ? "none" : "transform .2s",
        }} />
      </div>
    </div>,
    document.body
  );
}

// ─── MAIN ────────────────────────────────────────────────────────
// Вузли instructors/{iid}, що стираються при повному скиданні. НЕ чіпаємо: license, users (зв'язок з клієнтами), fcmTokens, invites.
const RESET_PATHS = ["bookings","bookings_archive","remind_idx","remindIdxReady","bookings_by_phone","timeslots","timeslots_m","slotBookings","slotBookings_m","autoSlotsDone","autoSlotsDone_m","masterClients","queue","admin_settings","admin_data","chats","chatMeta","chats_m","chatMeta_m","dayNotes","studentColors","reviews","pushTemplates","adminPush","templatePush","push_tasks","pushLog"];

export default function SettingsView({ settings, setSettings }) {
  const [confirm, confirmNode] = useConfirm();
  const [toast, toastNode] = useToast();
  const [uiScale, setUiScaleLocal] = useState(readUiScale);
  const { BG_DEEP, SURF_HI, SURFACE, SURF_LO, BORDER, TEXT, DIM, FAINT, ACCENT, ACC_HI, GREEN, BLUE, PURPLE, GOLD, RED, TEAL, SO, SI, BTN_TX } = useContext(ThemeContext);
  const lang = useContext(LangContext);
  const t = createT(lang);

  const css = `
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:4px;border-radius:2px;background:${BG_DEEP};outline:none;box-shadow:${SI}}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:9px;background:linear-gradient(145deg,${ACC_HI},${ACCENT});cursor:pointer;box-shadow:0 2px 6px rgba(255,90,60,0.5)}
select{color-scheme:dark}
.fog-row + .fog-row{border-top:1px solid ${BORDER}}
.pk-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:8px}
@media (max-width:479px){.pk-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.pk-grid>:last-child{grid-column:1/-1}}
`;
  const upd = (k, v) => setSettings(s=>({...s,[k]:v}));

  // ── weekSchedule helpers ──────────────────────────────────────
  const weekSchedule = settings.weekSchedule || DAY_NAMES.map((_,i) => ({
    enabled: i < 6, start: i===5?10:9, end: i===5?15:18,
    lunchEnabled: i<5 && !!settings.lunchEnabled, lunchStart:12, lunchEnd:13, // шаблон дня — за загальним налаштуванням обіду
  }));
  const updDay = (i, patch) => upd("weekSchedule", weekSchedule.map((d,idx) => idx===i ? {...d,...patch} : d));

  const queueMode = settings.queueAutoFifo ? "fifo" : settings.queueBroadcast ? "broadcast" : "manual";
  const setQueueMode = m => setSettings(s=>({
    ...s,
    queueAutoFifo:    m==="fifo",
    queueBroadcast:   m==="broadcast",
    queueManual:      m==="manual",
  }));


  const [active, setActive] = useState(() => { const s = window.__settingsSection; window.__settingsSection = null; return s || (hasUnreadReplies() ? "profile" : "plan"); }); // є непрочитана відповідь — одразу «Профіль»
  const [showHint, setShowHint] = useState(false);
  const [curSheet, setCurSheet] = useState(false); // вікно «Інша валюта» з пошуком
  const [curQ, setCurQ] = useState("");
  const [tzSheet, setTzSheet] = useState(false); // вікно «Часовий пояс» з пошуком
  const [tzQ, setTzQ] = useState("");
  const switchSection = (id) => { setActive(id); setShowHint(false); };
  const license = useLicense(auth.currentUser?.uid);
  const canPackages = useFeature("packages"); // пакети записів — тариф Про

  // slug для посилання-запису клієнтів (задається один раз при онбордингу,
  // AdminAuth.jsx → InstructorSetupScreen) — тут лише читаємо для показу
  const [bookingSlug, setBookingSlug] = useState(null);
  const [delOpen, setDelOpen] = useState(false);
  const [delText, setDelText] = useState("");
  const [rstOpen, setRstOpen] = useState(false);
  const [rstText, setRstText] = useState("");
  const [rstBusy, setRstBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [slugCopied,  setSlugCopied]  = useState(false);
  useEffect(() => {
    get(iRef("admin_settings/profile/slug")).then(snap => setBookingSlug(snap.val() || "")).catch(() => {});
  }, []);
  const bookingLink = bookingSlug ? `https://aldemi.com.ua/junoclient/i/${bookingSlug}` : "";
  // QR-код посилання (qrcode підвантажується лише за потреби)
  const [qrUrl, setQrUrl] = useState("");
  useEffect(() => {
    if (!bookingLink) return undefined;
    let alive = true;
    import("qrcode").then(m => m.default.toDataURL(bookingLink, { width: 320, margin: 1 }))
      .then(u => { if (alive) setQrUrl(u); }).catch(() => {});
    return () => { alive = false; };
  }, [bookingLink]);
  const shareBookingLink = () => {
    markFirstStep("link");
    if (navigator.share) navigator.share({ title: "Запис онлайн", url: bookingLink }).catch(() => {});
  };
  const copyBookingLink = () => {
    if (!bookingLink) return;
    (navigator.clipboard ? navigator.clipboard.writeText(bookingLink) : Promise.reject()).then(() => {
      setSlugCopied(true); markFirstStep("link");
      setTimeout(() => setSlugCopied(false), 1500);
    }, () => toast("Не вдалося скопіювати. Виділіть посилання й скопіюйте вручну.", true));
  };


  // ── відгуки клієнтів ────────────────────────────────────────────
  const [reviews, setReviews] = useState([]);
  useEffect(() => {
    const r = iRef( "reviews");
    const handler = onValue(r, snap => {
      const data = snap.val() || {};
      const list = [];
      Object.entries(data).forEach(([uid, userReviews]) => {
        Object.entries(userReviews || {}).forEach(([id, v]) => list.push({ id, uid, ...v }));
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setReviews(list);
    });
    return () => off(r, "value", handler);
  }, []);
  // Відгук прив'язаний до запису: masterId із запису (без нього — власник). Фільтр за майстром у салоні.
  const [revMasters, setRevMasters] = useState({});
  const [revMaster, setRevMaster] = useState("");
  useEffect(() => {
    const r = iRef("masters");
    const handler = onValue(r, snap => setRevMasters(snap.val() || {}));
    return () => off(r, "value", handler);
  }, []);
  const revOwnerId = Object.keys(revMasters).find(id => revMasters[id]?.owner) || "";
  const revMasterOf = (rv) => rv.masterId || revOwnerId;
  const shownReviews = revMaster ? reviews.filter(rv => revMasterOf(rv) === revMaster) : reviews;
  const toggleReviewHidden = (review) => {
    update(iRef( `reviews/${review.uid}/${review.id}`), { status: review.status === "hidden" ? "approved" : "hidden" }).catch(() => toast("Не вдалося зберегти", true));
  };

  // ── профіль майстра (фото, умови, telegram, точка зустрічі) ──
  // На відміну від `settings` (автозберігається дебаунсом вище), тут окрема
  // локальна копія admin_settings/profile — вантажимо раз, зберігаємо кнопкою.
  const [profile, setProfile] = useState(null);
  useEffect(() => {
    // Збій мережі — повторюємо, а не показуємо порожній профіль: перша ж правка затерла б фото й тексти
    let alive = true;
    getRetry(iRef("admin_settings/profile"), () => alive).then(snap => { if (alive && snap) setProfile(profileRef.current = snap.val() || {}); });
    return () => { alive = false; };
  }, []);
  const profileRef = useRef(null);      // найсвіжіший профіль (без очікування рендера)
  const dirtyRef = useRef(new Set());   // змінені поля: пишемо лише їх, щоб стара копія на іншому пристрої не затирала решту
  const updProfile = (k, v, dirty = true) => {
    if (!profileRef.current) return; // ще не завантажено
    if (dirty) dirtyRef.current.add(k);
    profileRef.current = { ...profileRef.current, [k]: v };
    setProfile(profileRef.current);
  };
  const allProfilePhotos = [profile?.photoUrl, ...((profile?.galleryPhotos||[]).map(p=>p.url))].filter(Boolean);

  // ── пошук адреси для мітки на карті (Nominatim/OSM — той самий провайдер,
  // що й тайли карти вище, ключ не потрібен) ─────────────────────────────
  const [addressQuery, setAddressQuery] = useState("");
  const [addressSearching, setAddressSearching] = useState(false);
  const [addressError, setAddressError] = useState(null);
  const [mapFlyTo, setMapFlyTo] = useState(null);
  const [addressSuggestions, setAddressSuggestions] = useState([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const addressDebounceRef = useRef(null);
  const profileLoadedRef = useRef(false);
  useEffect(() => {
    if (profile && !profileLoadedRef.current) {
      profileLoadedRef.current = true;
      if (profile.address) setAddressQuery(profile.address);
    }
  }, [profile]);
  useEffect(() => () => clearTimeout(addressDebounceRef.current), []);

  const pickAddressSuggestion = (r) => {
    const lat = parseFloat(r.lat), lng = parseFloat(r.lon);
    clearTimeout(addressDebounceRef.current);
    addrReqRef.current++;
    updProfile("meetLat", lat);
    updProfile("meetLng", lng);
    updProfile("address", r.display_name);
    setAddressQuery(r.display_name);
    setAddressSuggestions([]);
    setSuggestionsOpen(false);
    setMapFlyTo({ lat, lng, ts: Date.now() });
  };

  // Підказки з'являються поки набирають текст (дебаунс 450мс, від 3 символів) —
  // клік по варіанту одразу ставить мітку. Enter/кнопка "Знайти" лишились як
  // запасний варіант, якщо підказки ще не встигли підвантажитись.
  const addrReqRef = useRef(0); // відповіді попередніх запитів відкидаємо
  const fetchAddressSuggestions = async (q) => {
    const my = ++addrReqRef.current;
    setAddressSearching(true);
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=uk&q=${encodeURIComponent(q)}`);
      const results = await resp.json();
      if (my !== addrReqRef.current) return;
      setAddressSuggestions(results || []);
      setSuggestionsOpen((results || []).length > 0);
    } catch {
      // мовчки — підказки не критичні, лишається ручний пошук
    } finally {
      setAddressSearching(false);
    }
  };

  const onAddressInputChange = (val) => {
    setAddressQuery(val);
    setAddressError(null);
    setAddressSuggestions([]); // підказки попереднього тексту: Enter не має взяти стару адресу
    addrReqRef.current++;
    clearTimeout(addressDebounceRef.current);
    const q = val.trim();
    if (q.length < 3) { setAddressSuggestions([]); setSuggestionsOpen(false); return; }
    addressDebounceRef.current = setTimeout(() => fetchAddressSuggestions(q), 450);
  };

  const searchAddress = async () => {
    const q = addressQuery.trim();
    if (!q || addressSearching) return;
    clearTimeout(addressDebounceRef.current);
    if (addressSuggestions.length > 0) { pickAddressSuggestion(addressSuggestions[0]); return; }
    setAddressSearching(true); setAddressError(null);
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=uk&q=${encodeURIComponent(q)}`);
      const results = await resp.json();
      if (!results?.length) { setAddressError("Адресу не знайдено. Спробуйте уточнити запит."); return; }
      pickAddressSuggestion(results[0]);
    } catch {
      setAddressError("Не вдалося виконати пошук. Перевірте з'єднання.");
    } finally {
      setAddressSearching(false);
    }
  };

  // Зворотне геокодування — коли мітку ставлять/тягнуть прямо на карті,
  // адреса під картою на лендингу (Landing.jsx: instructorAddress) теж
  // повинна оновитись, а не лишатись від попереднього пошуку чи порожньою.
  const reverseGeocodeAddress = async (lat, lng) => {
    const my = ++addrReqRef.current;
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&accept-language=uk&lat=${lat}&lon=${lng}`);
      const data = await resp.json();
      if (data?.display_name && my === addrReqRef.current) { updProfile("address", data.display_name); setAddressQuery(data.display_name); }
    } catch { /* ignore */ }
  };

  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileErr, setProfileErr] = useState(false);
  const savingRef = useRef(false), aliveRef = useRef(true);
  const saveProfile = async () => {
    if (savingRef.current || !dirtyRef.current.size) return; // після поточного запису збережемо й нові зміни (нижче)
    const keys = [...dirtyRef.current];
    dirtyRef.current.clear();
    savingRef.current = true; setProfileSaving(true);
    let ok = true;
    await update(iRef("admin_settings/profile"), Object.fromEntries(keys.map(k => [k, profileRef.current[k] ?? null])))
      .catch(() => { ok = false; keys.forEach(k => dirtyRef.current.add(k)); });
    savingRef.current = false;
    if (!aliveRef.current) return;
    setProfileSaving(false); setProfileErr(!ok); setProfileSaved(ok);
    if (ok) { setTimeout(() => setProfileSaved(false), 1500); saveProfile(); }
  };
  // Автозбереження профілю: через 1 с після останньої зміни (як і решта налаштувань — без кнопки «Зберегти»)
  useEffect(() => {
    if (!dirtyRef.current.size || !profile) return;
    const tm = setTimeout(saveProfile, 1000);
    return () => clearTimeout(tm);
  }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps
  // Пішли з налаштувань раніше, ніж минула секунда, — дописуємо одразу
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; saveProfile(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState(null);
  const photoInputRef = useRef(null);
  const [cropFile, setCropFile] = useState(null); // { file, kind: "avatar" | "gallery" } — фото, що кадрується
  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !profileRef.current) return;
    setCropFile({ file, kind: "avatar" });
  };
  const uploadAvatarBlob = async (blob) => {
    setPhotoUploading(true); setPhotoError(null);
    try {
      const sref = await iStorageRef();
      await uploadBytes(sref, blob, { contentType: "image/jpeg" });
      const url = await getDownloadURL(sref);
      const withBuster = `${url}${url.includes("?") ? "&" : "?"}v=${Date.now()}`;
      await update(iRef("admin_settings/profile"), { photoUrl: withBuster });
      updProfile("photoUrl", withBuster, false);
    } catch {
      setPhotoError("Не вдалося завантажити фото. Перевірте з'єднання і спробуйте ще раз.");
    } finally {
      setPhotoUploading(false);
    }
  };

  // Фотоколаж лендингу (до 10 фото) — profile.galleryPhotos: масив URL,
  // кожне фото свій файл у Storage (instructors/{iid}/gallery/{id}.jpg),
  // тому додавання/видалення одного не чіпає решту.
  // Перегляд фото профілю (аватар + фотоколаж) на весь екран з пінч-зумом
  // і свайпом між усіма фото — відкривається тапом по будь-якій мініатюрі.
  const [viewerOpen, setViewerOpen] = useState(null); // { photos, index } | null
  const openViewer = (photos, index) => setViewerOpen({ photos, index });

  const GALLERY_MAX = 9;
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [galleryError, setGalleryError] = useState(null);
  const galleryInputRef = useRef(null);
  const handleGalleryAdd = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !profileRef.current) return;
    if ((profile?.galleryPhotos || []).length >= GALLERY_MAX) return;
    setCropFile({ file, kind: "gallery" });
  };
  const uploadGalleryBlob = async (blob) => {
    if ((profileRef.current?.galleryPhotos || []).length >= GALLERY_MAX) return;
    setGalleryUploading(true); setGalleryError(null);
    try {
      const name = `${Date.now()}.jpg`;
      const gref = await iGalleryStorageRef(name);
      await uploadBytes(gref, blob, { contentType: "image/jpeg" });
      const url = await getDownloadURL(gref);
      const next = [...(profileRef.current?.galleryPhotos || []), { url, name }]; // свіжий список: поки вантажилось, могли видалити інше фото
      await update(iRef("admin_settings/profile"), { galleryPhotos: next });
      updProfile("galleryPhotos", next, false);
    } catch {
      setGalleryError("Не вдалося завантажити фото. Перевірте з'єднання і спробуйте ще раз.");
    } finally {
      setGalleryUploading(false);
    }
  };
  const handleGalleryDelete = async (name) => {
    const next = (profileRef.current?.galleryPhotos || []).filter(p => p.name !== name);
    try { await update(iRef("admin_settings/profile"), { galleryPhotos: next }); }
    catch { toast("Не вдалося видалити фото", true); return; } // список не змінився — файл лишаємо
    updProfile("galleryPhotos", next, false);
    try { await deleteObject(await iGalleryStorageRef(name)); } catch { /* ignore */ }
  };

  const [installPrompt, setInstallPrompt] = useState(() => window.__junoInstallPrompt || null); // подія приходить один раз, ще до відкриття налаштувань
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);
    const handleBeforeInstall = (e) => { e.preventDefault(); setInstallPrompt(e); };
    const handleInstalled = () => { setInstallPrompt(null); setInstalled(true); };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);
  const handleInstallClick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const uk = lang !== "en";
  const [tagIconOpen, setTagIconOpen] = useState(null);
  const SECTIONS = [
    { id:"plan",    icon:"🕐", color:BLUE,   title:"Розклад",           label:"Розклад",    sub:"Графік, перерви, автоматика" },
    { id:"rules",   icon:"🔒", color:RED,    title:"Записи клієнтів",   label:"Записи",     sub:"Правила запису, черга" },
    { id:"catalog", icon:"💰", color:GOLD,   title:"Послуги й ціни",    label:"Ціни",       sub:"Послуги, пакети, мітки" },
    { id:"clients", icon:"📋", color:PURPLE, title:"Клієнти",           label:"Клієнти",    sub:"Анкета, відгуки" },
    { id:"push",    icon:"🔔", color:GREEN,  title:"Сповіщення",        label:"Сповіщення", sub:"Нагадування, push" },
    { id:"team",    icon:"👥", color:BLUE,   title:"Майстри й салон",   label:"Майстри",    sub:"Склад, запрошення, салон" },
    { id:"profile", icon:"👤", color:BLUE,   title:"Профіль",           label:"Профіль",    sub:"Сторінка запису, посилання, QR" },
    { id:"look",    icon:"🎨", color:PURPLE, title:"Вигляд і мова",     label:"Вигляд",     sub:"Тема, мова, панель, масштаб" },
  ];

  // Верхній рівень: 7 вкладок, кожна збирає потрібні частини
  // емодзі підзаголовків → металеві іконки
  const SUB_IC = { "🗓":"wk_cal", "⚙️":"sh_gear", "⏱":"sh_timer", "📌":"sh_pin", "✅":"sh_check", "💰":"catalog", "🎫":"sh_ticket", "🏷️":"sh_tag", "📋":"clients", "⭐":"sh_star", "🎨":"sh_paint", "🏢":"sh_build" };
  const SubHead = ({ icon, children, first }) => (
    <div style={{fontSize:11.5,fontWeight:800,letterSpacing:1,textTransform:"uppercase",color:DIM,margin:first?"4px 2px 8px":"22px 2px 8px",paddingTop:first?0:14,borderTop:first?"none":`1px solid ${BORDER}`,display:"flex",alignItems:"center",gap:8}}>{SUB_IC[icon] ? <MetalIc id={SUB_IC[icon]} size={24}/> : icon}<span>{children}</span></div>
  );
  function renderSection(id) {
    const P = renderPart;
    switch (id) {
      case "plan": return (<div><SubHead first icon="🗓">Тижневий графік</SubHead>{P("schedule")}<SubHead icon="⚙️">Автоматика й захист</SubHead>{P("scheduleAuto")}<SubHead icon="⏱">Крок часу</SubHead>{P("snap")}<SubHead icon="📌">Вільні слоти поряд із записом</SubHead>{P("sticky")}</div>);
      case "rules": return (<div>{P("restr")}<SubHead icon="✅">Черга очікування</SubHead>{P("queue")}</div>);
      case "catalog": return (<div><button onClick={()=>window.dispatchEvent(new CustomEvent("id4drive-nav",{detail:"services"}))} style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"12px 14px",marginBottom:4,borderRadius:14,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",textAlign:"left",background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,color:TEXT}}><span style={{minWidth:0}}><span style={{display:"block",fontSize:14,fontWeight:700}}>Послуги та їх ціни</span><span style={{display:"block",fontSize:11.5,color:DIM,marginTop:2}}>Назви, тривалість і ціни — у розділі «Послуги»</span></span><span style={{fontSize:20,color:DIM}}>›</span></button><SubHead icon="💰">Надбавки</SubHead>{P("surcharges")}<SubHead icon="🎫">Пакети записів</SubHead>{canPackages ? P("packages") : <PlanLock feature="packages" compact/>}<SubHead icon="🏷️">Мітки записів</SubHead>{P("tags")}</div>);
      case "clients": return (<div><SubHead first icon="📋">Анкета клієнта</SubHead>{P("intake")}<SubHead icon="⭐">Відгуки клієнтів</SubHead>{P("reviews")}</div>);
      case "push": return P("push");
      case "team": return (<div>{P("staff")}{accountTypeOf(settings) !== ACCOUNT_SALON && <><SubHead icon="🏢">Спільна сторінка з іншими майстрами</SubHead>{P("salon")}</>}</div>);
      case "profile": return P("profile");
      case "look": return (<div>{P("appearance")}<SubHead icon="📌">Нижня панель</SubHead><NavBarEditor settings={settings} setSettings={setSettings}/><SubHead icon="⏱">Масштаб записів (тест)</SubHead>{P("slotScale")}</div>);
      default: return null;
    }
  }

  function renderPart(id) {
    const svColor = (on) => on ? GREEN : RED;
    switch(id) {

      case "schedule": return (
        <div>
          {showHint && <Info color={BLUE} title={t('set.schedule.info_t')} text={t('set.schedule.info')}/>}
          <WeekScheduleEditor weekSchedule={weekSchedule} updDay={updDay} setWeek={v=>upd("weekSchedule",v)} step={settings.slotCreateStep ?? 30}/>
        </div>
      );

      case "scheduleAuto": return (
        <div>
          <Row compact color={svColor(!!settings.autoSlots)} label="Автовідкриття слотів" hint="Дні без слотів заповнюються за тижневим шаблоном самі. Слоти, видалені вручну, не повертаються">
            <Toggle color={svColor(!!settings.autoSlots)} on={!!settings.autoSlots} onChange={v=>upd("autoSlots",v)}/>
          </Row>
          {!!settings.autoSlots && <AutoSlotsRunButton/>}
          <Row compact color={svColor(settings.lockPastBookings)} label="Блокувати минулі записи" hint="Заборонити редагувати, переносити й скасовувати записи, що вже минули — вони підсвічуються тьмяніше">
            <Toggle color={svColor(settings.lockPastBookings)} on={!!settings.lockPastBookings} onChange={v=>upd("lockPastBookings",v)}/>
          </Row>
        </div>
      );

      case "snap": return (
        <div>
          {showHint && <Info color={TEAL} title={t('set.snap.info_t')} text={t('set.snap.info')}/>}
          <div style={{borderRadius:14,padding:"12px 14px",marginBottom:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
              <span style={{fontSize:14,fontWeight:600,color:TEXT}}>{t('set.snap.label')}</span>
              <span style={{fontSize:15,fontWeight:800,color:ACC_HI}}>{minutesText(settings.snapMin)}</span>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(6,minmax(0,1fr))",gap:5}}>
              {[1,5,10,15,30,60].map(v=>(<button key={v} onClick={()=>upd("snapMin",v)} style={{padding:"9px 0",borderRadius:10,border:`1px solid ${settings.snapMin===v?"transparent":BORDER}`,cursor:"pointer",fontSize:14,fontWeight:700,fontFamily:"inherit",whiteSpace:"nowrap",minWidth:0,background:settings.snapMin===v?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:SURFACE,color:settings.snapMin===v?(BTN_TX||"#fff"):DIM}}>{v}</button>))}
            </div>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:8}}>
              <span style={{fontSize:14,fontWeight:600,color:TEXT}}>Крок слота (довгий тап)</span>
              <span style={{fontSize:15,fontWeight:800,color:TEAL}}>{minutesText(settings.slotCreateStep ?? 30)}</span>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(5,minmax(0,1fr))",gap:5}}>
              {[5,10,15,30,60].map(v=>(<button key={v} onClick={()=>upd("slotCreateStep",v)} style={{padding:"9px 0",borderRadius:10,border:`1px solid ${(settings.slotCreateStep??30)===v?"transparent":BORDER}`,cursor:"pointer",fontSize:14,fontWeight:700,fontFamily:"inherit",whiteSpace:"nowrap",minWidth:0,background:(settings.slotCreateStep??30)===v?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:SURFACE,color:(settings.slotCreateStep??30)===v?(BTN_TX||"#fff"):DIM}}>{v}</button>))}
            </div>
          </div>
        </div>
      );

      case "restr": return (
        <div>
          {showHint && <Info color={RED} title={t('set.restr.info_t')} text={t('set.restr.info')}/>}
          <Row compact color={svColor(settings.studentCanReschedule)} label={t('set.restr.reschedule')}>
            <Toggle color={svColor(settings.studentCanReschedule)} on={settings.studentCanReschedule} onChange={v=>upd("studentCanReschedule",v)}/>
          </Row>
          <Row compact color={svColor(settings.studentCanCancel)} label={t('set.restr.cancel')}>
            <Toggle color={svColor(settings.studentCanCancel)} on={settings.studentCanCancel} onChange={v=>upd("studentCanCancel",v)}/>
          </Row>
          <Row compact label={t('set.restr.cutoff')} hint={t('set.restr.cutoff_h')}>
            <NumInput compact value={settings.bookCutoffHours} onChange={v=>upd("bookCutoffHours",v)} min={0} max={48} suffix={` ${t('hr')}`}/>
          </Row>
          <Row compact label={t('set.restr.slotGen')} hint={
            <>
              {t('set.restr.slotGen_h')}{" "}
              <MetalIcon name="grid" size={18} square color={GREEN}/>
            </>
          }>
            <NumInput compact value={settings.slotGenDays ?? 30} onChange={v=>upd("slotGenDays",v)} min={1} max={365} suffix={` ${t('days')}`}/>
          </Row>
          <Row compact label={t('set.restr.calendar')} hint={t('set.restr.calendar_h')}>
            <NumInput compact value={settings.calendarOpenDays} onChange={v=>upd("calendarOpenDays",v)} min={1} max={365} suffix={` ${t('days')}`}/>
          </Row>
          <Row compact label={t('set.restr.schoolCalendar')} hint={t('set.restr.schoolCalendar_h')}>
            <NumInput compact value={settings.schoolCalendarOpenDays ?? 14} onChange={v=>upd("schoolCalendarOpenDays",v)} min={1} max={365} suffix={` ${t('days')}`}/>
          </Row>
          <Row compact label={lang==="en"?"Min interval between bookings":"Пауза між записами клієнта"} hint={lang==="en"?"Minimum days between any two bookings for one client. 0 — disabled.":"Не частіше ніж раз на N днів. 0 — без обмеження"}>
            <NumInput compact value={settings.minBookingIntervalDays ?? 0} onChange={v=>upd("minBookingIntervalDays",v)} min={0} max={30} suffix={` ${t('days')}`}/>
          </Row>
          <Row compact color={svColor(settings.prepayEnabled)} label="Передоплата 50%" hint="Клієнт оплачує половину ціни за вашим посиланням. Неоплачений запис знімається сам" last={!settings.prepayEnabled}>
            <Toggle color={svColor(settings.prepayEnabled)} on={!!settings.prepayEnabled} onChange={v=>upd("prepayEnabled",v)}/>
          </Row>
          {settings.prepayEnabled && (() => {
            const link = settings.prepayLink || "";
            const bad = link && !/^https:\/\/[^\s]{4,}$/.test(link);
            return (
              <div style={{padding:"4px 2px 2px"}}>
                <input value={link} maxLength={300} inputMode="url" placeholder="https://send.monobank.ua/…" onChange={e=>upd("prepayLink",e.target.value.trim())}
                  style={{padding:"10px 12px",borderRadius:10,border:`1px solid ${bad?RED:BORDER}`,background:"rgba(0,0,0,0.18)",color:TEXT,fontSize:16,fontFamily:"inherit",width:"100%",boxSizing:"border-box"}}/>
                <div style={{fontSize:11,color:bad?RED:FAINT,margin:"5px 2px 0",lineHeight:1.35}}>{bad ? "Посилання має починатися з https://" : !link ? "Без посилання передоплата не діє. Вставте посилання на оплату (Monobank, LiqPay)" : "Посилання на оплату (Monobank, LiqPay). Оплату позначаєте в записі; повернення — самі"}</div>
              </div>
            );
          })()}
        </div>
      );

      case "queue": return (
        <div>
          {showHint && <Info color={GREEN} title={t('set.queue.info_t')} text={t('set.queue.info')}/>}
          <div style={{paddingTop:2}}>
            <div style={{fontSize:11,color:DIM,letterSpacing:1,textTransform:"uppercase",marginBottom:8,fontWeight:700}}>{t('set.queue.mode')}</div>
            {(() => {
              const modes = [
                {k:"fifo",      label:t('set.queue.fifo'),   hint:t('set.queue.fifo_h')   },
                {k:"broadcast", label:t('set.queue.bc'),     hint:t('set.queue.bc_h')     },
                {k:"manual",    label:t('set.queue.manual'), hint:t('set.queue.manual_h') },
              ];
              const cur = modes.find(o=>o.k===queueMode) || modes[2];
              return (<>
                <div style={{display:"flex",background:SURF_HI,padding:3,borderRadius:14,border:`1px solid ${BORDER}`}}>
                  {modes.map(o=>(
                    <button key={o.k} onClick={()=>setQueueMode(o.k)} style={{flex:"1 1 0",minWidth:0,padding:"11px 0",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:600,
                      background:queueMode===o.k?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:"transparent",color:queueMode===o.k?"#06182e":DIM}}>{o.label}</button>
                  ))}
                </div>
                <div style={{marginTop:12,padding:"12px 14px",borderRadius:14,background:SURF_HI,fontSize:13,color:TEXT,lineHeight:1.5}}>{cur.hint}</div>
              </>);
            })()}
          </div>
        </div>
      );

      case "slotScale": return (
        <div>
          {[
            ["slotMinH", "Авто за найкоротшим записом", "У режимі «Авто» висота години така, щоб найкоротший запис був не нижче 44px. Якщо день не влазить — розклад гортається."],
            ["slotSmart", "Розумний вміст картки", "Мало місця — показується головне: ім'я → ціна → послуга. Один рядок — «Ф. Шевченко»."],
            ["slotShortName", "Коротке ім'я у вузьких колонках", "Колонка вужча 70px: «Ф. Шевченко» одним рядком, ціна прихована."],
            ["slotPeek", "Деталі по тапу на малий запис", "Тап по маленькій картці показує міні-картку з усією інформацією і кнопкою «Відкрити запис»."],
          ].map(([k, l, h]) => (
            <div key={k} style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
              <div style={{minWidth:0}}>
                <div style={{fontSize:14,fontWeight:600,color:TEXT}}>{l}</div>
                <div style={{fontSize:11.5,color:DIM,marginTop:2}}>{h}</div>
              </div>
              <Toggle color={svColor(!!settings[k])} on={!!settings[k]} onChange={v=>upd(k,v)}/>
            </div>
          ))}
          <div style={{fontSize:11.5,color:DIM,lineHeight:1.5,padding:"10px 4px 0"}}>Щипок двома пальцями на розкладі змінює висоту години (на ПК — Ctrl + коліщатко).</div>
        </div>
      );

      case "sticky": return (
        <div>
          {showHint && <Info color={BLUE} title={t('set.sticky.info_t')} text={t('set.sticky.info')}/>}
          <Row color={svColor(settings.stickyTimeEnabled === true)} label={lang==="en"?"Enable feature":"Увімкнути"} hint={lang==="en"?"When off — all adjacent free slots are shown":"Вимкнено — всі вільні слоти видно завжди"}>
            <Toggle color={svColor(settings.stickyTimeEnabled === true)} on={settings.stickyTimeEnabled === true} onChange={v=>upd("stickyTimeEnabled",v)}/>
          </Row>
          {settings.stickyTimeEnabled === true && (
            <div>
              {[
                {v:"before", l:t('set.sticky.before')},
                {v:"after",  l:t('set.sticky.after') },
                {v:"both",   l:t('set.sticky.both')  },
              ].map((o,i,arr)=>(
                <Row color={svColor(settings.stickyTime===o.v)} key={o.v} label={o.l} last={i===arr.length-1}>
                  <Radio on={settings.stickyTime===o.v} onChange={()=>upd("stickyTime",o.v)}/>
                </Row>
              ))}
            </div>
          )}
          <Row compact last color={svColor(settings.calClip !== false)} label="Слот починається після запису" hint="Запис 10:00–11:30, сітка по годині: вільний слот буде з 11:30, а не з 11:00. Вимкніть — слот піде за сіткою і заповзе під запис.">
            <Toggle color={svColor(settings.calClip !== false)} on={settings.calClip !== false} onChange={v=>upd("calClip",v)}/>
          </Row>
        </div>
      );

      case "surcharges": return (
        <div>
          {showHint && <Info color={GOLD}
            title={lang==="en"?"Surcharges":"Надбавки"}
            text={lang==="en"
              ? "A surcharge is an extra paid option for a lesson, for example «driving range trip» or «harder route».\n\n• Each surcharge is a fixed amount in UAH. Add as many options as you need; remove one with the «×» button.\n• How to use: open the slot menu in the schedule and add the surcharge to a booking.\n• The client immediately sees the total price including the surcharge."
              : "Надбавка — це додаткова платна опція до запису. Наприклад, «виїзд до клієнта» або «складніше завдання».\n\n• Кожна надбавка — це фіксована сума в обраній валюті. Додайте стільки варіантів, скільки потрібно; зайвий можна видалити кнопкою «×».\n• Як користуватись: у розкладі відкрийте меню слота й додайте потрібну надбавку до запису.\n• Клієнт одразу бачить підсумкову ціну вже з надбавкою."}
          />}
          {showHint && <Hint style={{marginBottom:12}}>
            Суми видно в меню слота, коли обираєте надбавку до ціни
          </Hint>}
          {(settings.surcharges || []).map((amt, i) => (
            <div key={i} style={{
              display:"flex",alignItems:"center",gap:6,marginBottom:5,
              padding:"10px 8px 10px 12px",borderRadius:10,
              background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,
            }}>
              <span style={{fontSize:13,color:GOLD,fontWeight:700,flex:1}}>Надбавка {i+1}</span>
              <NumInput
                value={amt}
                onChange={v=>upd("surcharges", (settings.surcharges||[]).map((x,j)=>j===i?v:x))}
                min={0} max={99999} suffix={curSym()} step={10}
              />
              <button onClick={()=>upd("surcharges", (settings.surcharges||[]).filter((_,j)=>j!==i))} style={{
                background:"none",border:"none",cursor:"pointer",
                color:"#f87171",fontSize:22,lineHeight:1,padding:0,minWidth:32,minHeight:32,
              }} aria-label="Видалити">×</button>
            </div>
          ))}
          {(settings.surcharges||[]).length < 5 ? (
            <button onClick={()=>upd("surcharges", [...(settings.surcharges||[]), 0])} style={{
              width:"100%",padding:"11px",borderRadius:14,border:`1px dashed ${GREEN}88`,cursor:"pointer",
              background:"transparent",color:GREEN,fontSize:13,fontWeight:700,marginTop:2,
            }}>+ Додати надбавку</button>
          ) : (
            <div style={{textAlign:"center",fontSize:12,color:DIM,padding:"6px 0"}}>
              Максимум 5 надбавок
            </div>
          )}
        </div>
      );

      case "tags": {
        const tags = normalizeTags(settings.tags, true);
        const setTagList = (list) => upd("tags", list);
        const patch = (id, p) => setTagList(tags.map(t => t.id === id ? { ...t, ...p } : t));
        return (
          <div>
            <div style={{fontSize:12,color:FAINT,marginBottom:12,lineHeight:1.5}}>
              {uk ? "Мітки показуються на картках записів у розкладі. Оберіть значок, напишіть текст і колір. «1-й запис» і «Борг» ставляться автоматично — їх можна лише перейменувати." : "Tags appear on booking cards. Pick an icon, text and colour. “1st booking” and “Debt” are automatic — you can only rename them."}
            </div>
            {tags.map(t => (
              <div key={t.id} style={{marginBottom:7,padding:"10px 12px",borderRadius:14,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
                <div style={{display:"flex",alignItems:"center",gap:8}}>
                  <button onClick={()=>setTagIconOpen(tagIconOpen===t.id?null:t.id)} aria-label="Змінити іконку" style={{width:40,height:40,borderRadius:11,border:`1.5px solid ${TAG_COLORS[t.colorId]}`,background:"rgba(0,0,0,0.2)",fontSize:20,cursor:"pointer",flexShrink:0}}>{t.icon}</button>
                  <input value={tr(t.label)} maxLength={20} onChange={e=>patch(t.id,{label:e.target.value})} onBlur={e=>{ if(!e.target.value.trim()) patch(t.id,{label:"Мітка"}); }}
                    style={{flex:1,minWidth:0,alignSelf:"stretch",padding:"10px 12px",borderRadius:10,border:`1px solid ${BORDER}`,background:"rgba(0,0,0,0.18)",color:TEXT,fontSize:14,fontFamily:"inherit"}}/>
                  {!AUTO_TAG_IDS.includes(t.id) && (
                    <button onClick={()=>setTagList(tags.filter(x=>x.id!==t.id))} title="Видалити" aria-label="Видалити" style={{background:"none",border:"none",cursor:"pointer",color:"#f87171",padding:0,minWidth:32,minHeight:32,alignSelf:"stretch",display:"flex",alignItems:"center",justifyContent:"center"}}><MetalIcon name="cross" size={28}/></button>
                  )}
                </div>
                <div style={{display:"flex",gap:8,marginTop:9,alignItems:"center",justifyContent:"space-between"}}>
                  {Object.entries(TAG_COLORS).map(([cid,col])=>(
                    <button key={cid} onClick={()=>patch(t.id,{colorId:cid})} aria-label={cid} style={{width:28,height:28,borderRadius:"50%",background:col,cursor:"pointer",border:t.colorId===cid?"2.5px solid #fff":"2px solid transparent",boxShadow:t.colorId===cid?`0 0 8px ${col}`:"none"}}/>
                  ))}
                </div>
                {tagIconOpen===t.id && (
                  <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:10}}>
                    {TAG_ICONS.map(ic=>(
                      <button key={ic} onClick={()=>{patch(t.id,{icon:ic});setTagIconOpen(null);}} aria-label={`Іконка ${ic}`} style={{width:38,height:38,borderRadius:10,fontSize:19,cursor:"pointer",border:t.icon===ic?`1.5px solid ${TEAL}`:`1px solid ${BORDER}`,background:t.icon===ic?"rgba(45,212,191,0.15)":"rgba(0,0,0,0.15)"}}>{ic}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {tags.length < 12 ? (
              <button onClick={()=>setTagList([...tags,{id:"t"+Date.now().toString(36),icon:"🏷️",label:uk?"Нова мітка":"New tag",colorId:"purple"}])} style={{width:"100%",padding:"11px",borderRadius:14,border:`1px dashed ${GREEN}88`,cursor:"pointer",background:"transparent",color:GREEN,fontSize:13,fontWeight:700,marginTop:2}}>+ {uk?"Додати мітку":"Add tag"}</button>
            ) : (
              <div style={{textAlign:"center",fontSize:12,color:FAINT,padding:"6px 0"}}>{uk?"Максимум 12 міток":"Max 12 tags"}</div>
            )}
            <button onClick={()=>setTagList(DEFAULT_TAGS)} style={{width:"100%",padding:"9px",borderRadius:14,border:"none",cursor:"pointer",background:"transparent",color:FAINT,fontSize:12,marginTop:6,textDecoration:"underline"}}>{uk?"Скинути до стандартних":"Reset to defaults"}</button>
          </div>
        );
      }

      case "staff": return <StaffSection settings={settings} upd={upd}/>;

      case "salon": return <SalonSection settings={settings} upd={upd}/>;

      case "packages": {
        const pkgs = Array.isArray(settings.packages) ? settings.packages : [];
        const allSvcs = settings.services || [];
        const svcs = allSvcs.filter(sv => !sv.archived);
        const setPk = (list) => upd("packages", list);
        const patchPk = (i, p) => setPk(pkgs.map((x, j) => j === i ? { ...x, ...p } : x));
        const box = { padding:"10px 12px", borderRadius:10, border:`1px solid ${BORDER}`, background:"rgba(0,0,0,0.18)", color:TEXT, fontSize:14, fontFamily:"inherit", boxSizing:"border-box", minWidth:0, width:"100%" };
        const lbl = { fontSize:11, letterSpacing:0.6, color:DIM, textTransform:"uppercase", marginBottom:3, minHeight:"2.6em", display:"flex", alignItems:"flex-end", lineHeight:1.25 };
        return (
          <div>
            {showHint && <Hint style={{marginBottom:12}}>
              Пакет — записи, термін і послуги; видати — в картці клієнта
            </Hint>}
            {pkgs.map((pk, i) => (
              <div key={pk.id || i} style={{marginBottom:8,padding:"10px 12px",borderRadius:14,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
                <div style={{display:"flex",alignItems:"center",gap:6}}>
                  <input value={pk.name || ""} maxLength={40} placeholder="Назва, напр. «5 записів»" onChange={e=>patchPk(i,{name:e.target.value})} style={{...box,flex:1,width:"auto",minWidth:0,alignSelf:"stretch"}}/>
                  <button onClick={()=>setPk(pkgs.filter((_, j) => j !== i))} aria-label="Видалити" style={{background:"none",border:"none",cursor:"pointer",color:"#f87171",padding:0,minWidth:32,minHeight:32,alignSelf:"stretch",display:"flex",alignItems:"center",justifyContent:"center"}}><MetalIcon name="cross" size={28}/></button>
                </div>
                <div className="pk-grid">
                  <div><div style={lbl}>Записів</div><input type="number" min={1} max={200} value={pk.count ?? ""} onChange={e=>patchPk(i,{count:e.target.value===""?"":+e.target.value})} style={box}/></div>
                  <div><div style={lbl}>Діє, днів</div><input type="number" min={0} max={1095} placeholder="0 — безстроково" value={pk.days ?? ""} onChange={e=>patchPk(i,{days:e.target.value===""?"":+e.target.value})} style={box}/></div>
                  <div><div style={lbl}>{`Ціна, ${curSym()}`}</div><input type="number" min={0} value={pk.price ?? ""} onChange={e=>patchPk(i,{price:e.target.value===""?"":+e.target.value})} style={box}/></div>
                </div>
                <div style={{...lbl,marginTop:9,minHeight:0}}>Діє на послуги {(!pk.serviceIds || !pk.serviceIds.length) && <span style={{textTransform:"none",letterSpacing:0,marginLeft:5}}>— на всі</span>}</div>
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {/* Архівна послуга, до якої прив'язано пакет, теж тут — інакше прив'язку не зняти */}
                  {[...svcs, ...allSvcs.filter(sv => sv.archived && (pk.serviceIds || []).includes(sv.id))].map(sv => { const on = (pk.serviceIds || []).includes(sv.id); return (
                    <button key={sv.id} onClick={()=>patchPk(i,{serviceIds:on?(pk.serviceIds||[]).filter(x=>x!==sv.id):[...(pk.serviceIds||[]),sv.id]})} style={{flex:"1 1 auto",padding:"8px 10px",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,fontFamily:"inherit",
                      background:on?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:`linear-gradient(135deg,${SURF_HI},${SURFACE})`,color:on?(BTN_TX||"#fff"):TEXT,boxShadow:SO}}>{on?"✓ ":""}{sv.name}</button>
                  ); })}
                </div>
              </div>
            ))}
            {pkgs.length < MAX_TEMPLATES ? (
              <button onClick={()=>setPk([...pkgs,{id:"pk"+Date.now().toString(36),name:"",count:5,days:90,price:0,serviceIds:[]}])} style={{width:"100%",padding:"11px",borderRadius:14,border:`1px dashed ${GREEN}`,background:"transparent",color:GREEN,fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>+ Додати пакет</button>
            ) : (
              <div style={{textAlign:"center",fontSize:12,color:FAINT,padding:"6px 0"}}>Максимум {MAX_TEMPLATES} пакетів</div>
            )}
          </div>
        );
      }

      case "intake": {
        const intake = settings.intake || { enabled: true, fields: [] };
        const fields = Array.isArray(intake.fields) ? intake.fields : [];
        const setIntake = (patch) => upd("intake", { ...intake, fields, ...patch });
        const patchField = (i, p) => setIntake({ fields: fields.map((f, j) => j === i ? { ...f, ...p } : f) });
        const move = (i, d) => { const n = [...fields]; const k = i + d; if (k < 0 || k >= n.length) return; [n[i], n[k]] = [n[k], n[i]]; setIntake({ fields: n }); };
        const box = { padding:"10px 12px", borderRadius:10, border:`1px solid ${BORDER}`, background:"rgba(0,0,0,0.18)", color:TEXT, fontSize:14, fontFamily:"inherit", width:"100%", boxSizing:"border-box" };
        return (
          <div>
            <div style={{fontSize:12,color:FAINT,marginBottom:12,lineHeight:1.5}}>
              {uk ? "Питання, на які клієнт відповідає один раз перед першим записом. Відповіді видно в картці клієнта. Якщо додасте нове обов'язкове питання — клієнти відповідять на нього перед наступним записом."
                  : "Questions a client answers once before their first booking. Answers appear in the client card."}
            </div>
            <Row color={intake.enabled !== false ? GREEN : RED} label={uk ? "Анкета увімкнена" : "Questionnaire on"}>
              <Toggle color={intake.enabled !== false ? GREEN : RED} on={intake.enabled !== false} onChange={v=>setIntake({ enabled: v })}/>
            </Row>
            {fields.map((f, i) => (
              <div key={f.id || i} style={{marginTop:8,padding:"10px 12px",borderRadius:14,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
                <div style={{display:"flex",alignItems:"center",gap:6}}>
                  <textarea rows={2} ref={el=>{ if (el) { el.style.height="auto"; el.style.height=`${el.scrollHeight+2}px`; } }} value={f.label || ""} maxLength={80} placeholder={uk ? "Питання, напр. «Алергії»" : "Question"} onChange={e=>patchField(i,{label:e.target.value})} style={{...box,flex:1,width:"auto",minWidth:0,alignSelf:"stretch",resize:"none",lineHeight:1.35}}/>
                  <button onClick={()=>move(i,-1)} disabled={i===0} aria-label="Вгору" style={{background:"none",border:"none",color:i===0?FAINT:DIM,cursor:"pointer",fontSize:15,padding:0,minWidth:32,minHeight:32,alignSelf:"stretch"}}>▲</button>
                  <button onClick={()=>move(i,1)} disabled={i===fields.length-1} aria-label="Вниз" style={{background:"none",border:"none",color:i===fields.length-1?FAINT:DIM,cursor:"pointer",fontSize:15,padding:0,minWidth:32,minHeight:32,alignSelf:"stretch"}}>▼</button>
                  <button onClick={()=>setIntake({ fields: fields.filter((_, j) => j !== i) })} aria-label="Видалити" style={{background:"none",border:"none",cursor:"pointer",color:"#f87171",padding:0,minWidth:32,minHeight:32,alignSelf:"stretch",display:"flex",alignItems:"center",justifyContent:"center"}}><MetalIcon name="cross" size={28}/></button>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:6,marginTop:8}}>
                  {FIELD_TYPES.map(ft => (
                    <button key={ft.id} onClick={()=>patchField(i,{type:ft.id})} style={{flex:"1 1 auto",padding:"8px 10px",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,fontFamily:"inherit",
                      background:f.type===ft.id?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:`linear-gradient(135deg,${SURF_HI},${SURFACE})`,color:f.type===ft.id?(BTN_TX||"#fff"):TEXT,boxShadow:SO}}>{ft.label}</button>
                  ))}
                </div>
                {f.type === "select" && (
                  <input value={f.optionsRaw ?? (Array.isArray(f.options) ? f.options.join(", ") : "")} maxLength={300} placeholder={uk ? "Варіанти через кому: Суха, Жирна, Комбінована" : "Options, comma separated"}
                    onChange={e=>patchField(i,{optionsRaw:e.target.value,options:e.target.value.split(",").map(x=>x.trim()).filter(Boolean)})} style={{...box,marginTop:8}}/>
                )}
                {f.type === "select" && (f.options || []).length > MAX_OPTIONS && <div style={{fontSize:11.5,color:RED,marginTop:5}}>{uk ? `Максимум ${MAX_OPTIONS} варіантів, решта не збережеться` : `Max ${MAX_OPTIONS} options`}</div>}
                <div style={{display:"flex",alignItems:"center",gap:8,marginTop:8}}>
                  <Toggle color={f.required ? GREEN : DIM} on={!!f.required} onChange={v=>patchField(i,{required:v})}/>
                  <span style={{fontSize:12,color:DIM}}>{uk ? "Обов'язкове" : "Required"}</span>
                </div>
              </div>
            ))}
            {fields.length < MAX_FIELDS ? (
              <button onClick={()=>setIntake({ fields: [...fields, { id:"f"+Date.now().toString(36), label:"", type:"text", required:false }] })} style={{width:"100%",padding:"11px",marginTop:8,borderRadius:14,border:`1px dashed ${GREEN}`,background:"transparent",color:GREEN,fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>{uk ? "+ Додати питання" : "+ Add question"}</button>
            ) : (
              <div style={{textAlign:"center",fontSize:12,color:FAINT,padding:"6px 0"}}>{uk ? "Максимум 12 питань" : "Max 12 questions"}</div>
            )}
          </div>
        );
      }

      case "push": return (
        <div>
          {showHint && <Info color={GREEN}
            title={lang==="en"?"Client notifications":"Сповіщення клієнтам"}
            text={lang==="en"
              ? "These are messages the system sends to clients by itself, without you. You can change the texts on the «Templates» tab.\n\n• Reminders — how many hours before a lesson the client gets a reminder. The time and the text are set on the «Templates» tab. Reminders reduce missed lessons.\n• Cancellation message — the client gets a message if their booking was cancelled.\n• Queue offer — when a place frees up, a client from the queue automatically gets an offer to book (the first one or everyone, depending on the queue mode).\n• Slot freed notification — when a place frees up in the next 10 days, all clients find out at once."
              : "Це повідомлення, які система надсилає клієнтам сама, без вашої участі. Самі тексти повідомлень можна змінити на вкладці «Шаблони».\n\n• Нагадування — за скільки годин до запису клієнт отримає нагадування. Час і текст — у розділі «Шаблони». Нагадування зменшують кількість пропущених записів.\n• Повідомлення про скасування — клієнт отримає повідомлення, якщо його запис скасували.\n• Пропозиція з черги — коли звільняється місце, клієнт із черги автоматично отримує пропозицію записатись (першому або всім, залежно від режиму черги).\n• Сповіщення при звільненні слоту — коли в найближчі 10 днів звільняється місце, про це одразу дізнаються всі клієнти."}
          />}
          {/* Нагадування клієнтам надсилаються за шаблонами (Шаблони → «Нагадування перед записом») — там і час, і текст */}
          <button onClick={()=>window.dispatchEvent(new CustomEvent("id4drive-nav",{detail:"templates"}))} style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"12px 14px",margin:"10px 0 6px",borderRadius:14,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",textAlign:"left",background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,color:TEXT}}><span style={{minWidth:0}}><span style={{display:"block",fontSize:14,fontWeight:700}}>Нагадування перед записом</span><span style={{display:"block",fontSize:11.5,color:DIM,marginTop:2}}>Коли і що отримує клієнт — у розділі «Шаблони»</span></span><span style={{fontSize:20,color:DIM}}>›</span></button>
          <Row color={svColor(!!settings.autoCancel?.enabled)} label={t('set.auto.cancel')}>
            <Toggle color={svColor(!!settings.autoCancel?.enabled)} on={!!settings.autoCancel?.enabled} onChange={v=>setSettings(s=>({...s,autoCancel:{...(s.autoCancel||{}),enabled:v}}))}/>
          </Row>
          <Row color={svColor(!!settings.autoQueueOffer?.enabled)} label={t('set.auto.queue')}>
            <Toggle color={svColor(!!settings.autoQueueOffer?.enabled)} on={!!settings.autoQueueOffer?.enabled} onChange={v=>setSettings(s=>({...s,autoQueueOffer:{...(s.autoQueueOffer||{}),enabled:v}}))}/>
          </Row>
          <Row color={svColor(settings.slotFreedPushEnabled !== false)} label={lang==="en"?"Notify on freed slot":"Сповіщення при звільненні слоту"} hint={lang==="en"?"Notify all clients when a slot within the next 10 days becomes free":"Сповіщення усім клієнтам, коли в найближчі 10 днів звільняється слот"} last>
            <Toggle color={svColor(settings.slotFreedPushEnabled !== false)} on={settings.slotFreedPushEnabled !== false} onChange={v=>upd("slotFreedPushEnabled",v)}/>
          </Row>
          <button onClick={()=>window.dispatchEvent(new CustomEvent("id4drive-nav",{detail:"templates"}))} style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"12px 14px",marginTop:10,borderRadius:14,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",textAlign:"left",background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,color:TEXT}}><span style={{minWidth:0}}><span style={{display:"block",fontSize:14,fontWeight:700}}>Тексти повідомлень</span><span style={{display:"block",fontSize:11.5,color:DIM,marginTop:2}}>Що саме отримує клієнт — у розділі «Шаблони»</span></span><span style={{fontSize:20,color:DIM}}>›</span></button>
        </div>
      );

      case "reviews": return (
        <div>
          {showHint && <Info color={GOLD} title="Відгуки клієнтів" text={"Клієнти лишають відгук самі після завершеного запису. Відгук одразу з’являється на вашій сторінці запису, його бачать усі відвідувачі.\n\nВидалити або змінити відгук не можна. Але його можна сховати кнопкою «Сховати» — тоді його не буде видно на сайті. Передумали — натисніть «Показати»."}/>}
          {Object.keys(revMasters).length > 1 && (
            <ScrollChips activeKey={revMaster || "all"}>
              {[["", "Усі", null], ...Object.entries(revMasters).map(([id, m]) => [id, m?.name || "Майстер", m?.color])].map(([id, name, color]) => {
                const on = revMaster === id;
                const n = id ? reviews.filter(rv => revMasterOf(rv) === id).length : reviews.length;
                return (
                  <button key={id || "all"} data-active={on ? "1" : "0"} onClick={() => setRevMaster(id)} style={{
                    flexShrink:0,whiteSpace:"nowrap",fontSize:12,fontWeight:600,fontFamily:"inherit",cursor:"pointer",padding:"7px 12px",borderRadius:99,
                    border:`1px solid ${on ? "transparent" : "rgba(255,255,255,0.1)"}`,display:"flex",alignItems:"center",gap:6,
                    background:on ? `linear-gradient(145deg,${SURF_HI},${SURFACE})` : "transparent",color:on ? TEXT : DIM,boxShadow:on ? SO : "none",
                  }}>{color && <span style={{width:8,height:8,borderRadius:"50%",background:color}}/>}{`${name} · ${n}`}</button>
                );
              })}
            </ScrollChips>
          )}
          {shownReviews.length === 0 ? (
            <div style={{textAlign:"center",padding:"24px 12px",color:DIM,fontSize:12}}>Поки що немає відгуків</div>
          ) : shownReviews.map(rv => (
            <div key={`${rv.uid}_${rv.id}`} style={{
              padding:"10px 12px",borderRadius:10,marginBottom:6,
              background:SURF_LO,boxShadow:SI,opacity:rv.status==="hidden"?0.5:1,
            }}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
                <div style={{fontSize:13,fontWeight:800,color:TEXT}}>{rv.studentName || "Клієнт"}</div>
                <div style={{color:GOLD,fontSize:12,letterSpacing:1}}>{"★".repeat(rv.rating||0)}{"☆".repeat(5-(rv.rating||0))}</div>
              </div>
              {Object.keys(revMasters).length > 1 && revMasters[revMasterOf(rv)] && (
                <div style={{fontSize:11,color:FAINT,marginBottom:4,display:"flex",alignItems:"center",gap:5}}>
                  <span style={{width:7,height:7,borderRadius:"50%",background:revMasters[revMasterOf(rv)].color}}/>
                  {`Майстер: ${revMasters[revMasterOf(rv)].name}`}{rv.serviceName ? ` · ${rv.serviceName}` : ""}
                </div>
              )}
              {rv.text && <div style={{fontSize:12,color:DIM,lineHeight:1.5,marginBottom:6}}>{rv.text}</div>}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div style={{fontSize:11,color:FAINT}}>{rv.createdAt ? new Date(rv.createdAt).toLocaleDateString("uk-UA") : ""}</div>
                <button onClick={()=>toggleReviewHidden(rv)} style={{
                  padding:"8px 14px",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,
                  background:rv.status==="hidden"?`linear-gradient(145deg,${GREEN},${GREEN})`:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,
                  color:rv.status==="hidden"?"#06220f":DIM,boxShadow:rv.status==="hidden"?"none":SO,
                }}>{rv.status==="hidden"?"Показати":"Сховати"}</button>
              </div>
            </div>
          ))}
        </div>
      );

      case "appearance": return (
        <div>
          <div style={{marginTop:4}}>
            <RowBlock color={BLUE} label="Розмір інтерфейсу" hint="Усі розділи, крім розкладу">
              <div style={{display:"flex",gap:6}}>
                {UI_SCALES.map(sc=>(
                  <Chip equal key={sc.id} label={sc.name} active={uiScale===sc.id} onClick={()=>{setUiScale(sc.id);setUiScaleLocal(sc.id);}}/>
                ))}
              </div>
            </RowBlock>
            <RowBlock color={GOLD} label="Валюта цін" hint="Лише символ біля цін — суми не перераховуються. Доступні всі валюти світу">
              {(() => {
                const cur = settings.currency || "UAH";
                const popular = CURRENCIES.slice(0, 4);
                const isPop = popular.some(([c]) => c === cur);
                const curSymNow = (CURRENCIES.find(([c]) => c === cur) || [])[1] || cur;
                return (
                  <div style={{display:"flex",gap:6}}>
                    {popular.map(([code,sym])=>(
                      <Chip equal key={code} label={sym} ariaLabel={code} active={cur===code} onClick={()=>upd("currency",code)}/>
                    ))}
                    <Chip equal label={isPop ? "Інша ▾" : `${curSymNow} ${cur} ▾`} ariaLabel="Інша валюта" active={!isPop} onClick={()=>{ setCurQ(""); setCurSheet(true); }}/>
                  </div>
                );
              })()}
            </RowBlock>
            <RowBlock color={BLUE} label="Часовий пояс" hint="За ним надходять нагадування клієнтам і рахується строк передоплати">
              {(() => {
                const tz = normTz(settings.timeZone), dev = deviceTz();
                const differs = tzOffsetMin(dev) !== tzOffsetMin(tz);
                return (
                  <>
                    <div style={{display:"flex",gap:6}}>
                      <Chip equal label={`${tzCity(tz, getLang())} · ${tzOffsetLabel(tz)} ▾`} ariaLabel="Змінити часовий пояс" active onClick={()=>{ setTzQ(""); setTzSheet(true); }}/>
                      {differs && <Chip equal label={`${tzCity(dev, getLang())} · ${tzOffsetLabel(dev)}`} ariaLabel="Вибрати пояс телефону" onClick={()=>upd("timeZone", dev)}/>}
                    </div>
                    {differs && <div style={{fontSize:11,color:GOLD,marginTop:7,lineHeight:1.35}}>Телефон в іншому часовому поясі. Якщо салон там само — виберіть другу кнопку.</div>}
                  </>
                );
              })()}
            </RowBlock>
          </div>
          <Row compact last color={svColor(settings.showHelpBtn !== false)} label="Кнопка підказок «і»" hint="Кругла кнопка з довідкою на розкладі. Її можна перетягнути">
            <Toggle color={svColor(settings.showHelpBtn !== false)} on={settings.showHelpBtn !== false} onChange={v=>upd("showHelpBtn",v)}/>
          </Row>
          <div style={{height:10}}/>
          <div data-notrans="1" style={{marginBottom:14,padding:"12px 12px 10px",borderRadius:14,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
            <div style={{fontSize:12,fontWeight:800,letterSpacing:1,color:`color-mix(in srgb,${TEAL} 60%,#fff)`,textTransform:"uppercase",marginBottom:4,display:"flex",alignItems:"center",gap:7}}><MetalIcon name="globe" size={20}/>Напрямок послуг</div>
            <Hint style={{marginBottom:10}}>Змінює слова «майстер», «клієнт», «запис» в усьому застосунку</Hint>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              {DIRECTION_IDS.map(id => {
                const dir = DIRECTIONS[id]; const on = normDirection(settings.direction) === id;
                return (
                  <button key={id} onClick={async ()=>{
                    if (on) return;
                    upd("direction", id);
                    try { await update(iRef("admin_settings"), { direction: id }); } catch { /* ignore */ }
                    setTimeout(()=>window.location.reload(), 300);
                  }} style={{textAlign:"left",padding:"10px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",
                    border:on?`1.5px solid ${TEAL}`:`1px solid ${BORDER}`,background:on?"rgba(45,212,191,0.12)":"rgba(0,0,0,0.15)",color:TEXT}}>
                    <div style={{fontSize:14,fontWeight:800,display:"flex",alignItems:"center",gap:7}}><MetalIcon name={DIR_GLYPH[dir.icon]||"globe"} size={22}/>{dir.name}</div>
                    <div style={{fontSize:11,color:DIM,marginTop:3,lineHeight:1.35}}>{dir.desc}</div>
                  </button>
                );
              })}
            </div>
            {DIRECTION_PRESETS[normDirection(settings.direction)] && (
              <button onClick={async ()=>{
                const pr = DIRECTION_PRESETS[normDirection(settings.direction)];
                if (!(await confirm({ title: "Додати стартові послуги й мітки?", text: "Для вибраного напрямку з'являться готові послуги й мітки. Наявні не зміняться.", okLabel: "Додати", icon: "sparkle" }))) return;
                try {
                  const cur = (await get(iRef("admin_data/services"))).val();
                  const arr = Array.isArray(cur) ? cur : [];
                  const stamp = Date.now().toString(36);
                  const add = pr.services.map((sv,i)=>({ id:`sv_${stamp}${i}`, name:sv.name, type:"private", duration:sv.duration, price:sv.price, colorId:sv.colorId, active:true, archived:false, description:"", accessCats:["cat-all"], lessons:0, income:0, instructions:"" }));
                  await set(iRef("admin_data/services"), [...arr, ...add]);
                  const tags = normalizeTags(settings.tags);
                  const newTags = pr.tags.filter(t=>!tags.some(x=>x.label===t.label)).map((t,i)=>({ id:`t${stamp}${i}`, ...t }));
                  upd("tags", [...tags, ...newTags]);
                  toast("Готово: послуги — вкладка «Послуги», мітки — Налаштування → Послуги й ціни → Мітки.");
                } catch { toast("Не вдалося додати. Спробуйте ще раз.", true); }
              }} style={{marginTop:10,width:"100%",padding:"10px",borderRadius:14,border:`1px dashed ${GREEN}88`,cursor:"pointer",background:"transparent",color:GREEN,fontSize:13,fontWeight:700}}>+ Додати стартові послуги й мітки</button>
            )}
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Час у слоті</div>
              <div style={{fontSize:11.5,color:DIM,marginTop:2}}>Показувати "з–до" всередині слотів у графіку</div>
            </div>
            <Toggle color={svColor(settings.showSlotTimes !== false)} on={settings.showSlotTimes !== false} onChange={v=>upd("showSlotTimes",v)}/>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Автокольори клієнтів</div>
              <div style={{fontSize:11.5,color:DIM,marginTop:2}}>Увімкнено — кольори слотів розподіляються автоматично. Колір, обраний у картці клієнта, завжди має пріоритет.</div>
            </div>
            <Toggle color={svColor(settings.autoStudentColors !== false)} on={settings.autoStudentColors !== false} onChange={v=>upd("autoStudentColors",v)}/>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Порядковий номер запису</div>
              <div style={{fontSize:11.5,color:DIM,marginTop:2}}>Кружечок з номером візиту клієнта на плитці запису</div>
            </div>
            <Toggle color={svColor(settings.showVisitNo === true)} on={settings.showVisitNo === true} onChange={v=>upd("showVisitNo",v)}/>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Ховати майстрів без записів</div>
              <div style={{fontSize:11.5,color:DIM,marginTop:2}}>В огляді «Усі майстри» показувати лише тих, у кого є записи цього дня</div>
            </div>
            <Toggle color={svColor(settings.amHideEmpty === true)} on={settings.amHideEmpty === true} onChange={v=>upd("amHideEmpty",v)}/>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
            <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Вид плиток</div>
            <div style={{fontSize:11.5,color:DIM,marginTop:2}}>Авто і Плоский — заливка кольором, чітка рамка, текст зліва. Гель — глянцевий напівпрозорий, текст по центру.</div>
            <div style={{display:"flex",gap:4,marginTop:8}}>
              {[["auto","Авто"],["gel","Гель"],["flat","Плоский"]].map(([v,l])=>{ const on=(settings.tileStyle||"auto")===v; return (
                <button key={v} onClick={()=>upd("tileStyle",v)} style={{flex:1,minWidth:0,padding:"8px 6px",borderRadius:10,border:`1px solid ${on?ACCENT:"rgba(255,255,255,0.12)"}`,background:on?`color-mix(in srgb, ${ACCENT} 22%, transparent)`:"transparent",color:on?TEXT:DIM,fontFamily:"inherit",fontSize:12.5,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{l}</button>
              ); })}
            </div>
          </div>
          <div style={{borderRadius:14,padding:"12px 14px",marginTop:5,background:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,boxShadow:SO}}>
            <div style={{fontSize:14,fontWeight:600,color:TEXT}}>Колір плиток</div>
            <div style={{fontSize:11.5,color:DIM,marginTop:2}}>Авто — колір клієнта в розкладі майстра, колір майстра в огляді «Усі майстри». Також можна завжди від клієнта, майстра або послуги (колір із розділу «Послуги»).</div>
            <div style={{display:"flex",gap:4,marginTop:8}}>
              {[["auto","Авто"],["client","Клієнта"],["master","Майстра"],["service","Послуги"]].map(([v,l])=>{ const on=(settings.tileColor||"auto")===v; return (
                <button key={v} onClick={()=>upd("tileColor",v)} style={{flex:1,minWidth:0,padding:"8px 6px",borderRadius:10,border:`1px solid ${on?ACCENT:"rgba(255,255,255,0.12)"}`,background:on?`color-mix(in srgb, ${ACCENT} 22%, transparent)`:"transparent",color:on?TEXT:DIM,fontFamily:"inherit",fontSize:12.5,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{l}</button>
              ); })}
            </div>
          </div>
        </div>
      );

      case "profile": return (
        <div>
          {showHint && <Info color={BLUE} title="Профіль майстра" text={"Це ваша візитка. Усе, що тут заповнено, клієнти бачать на сторінці запису.\n\n• Фото профілю — ваше фото (JPG або PNG, до 5 МБ).\n• Портфоліо — розповідь про себе та свої переваги (до 1500 символів). Показується угорі сторінки запису, довгий текст згортається кнопкою «Читати далі».\n• Фотоколаж — до 9 фото (ваші роботи, результати, робоче місце). На сторінці запису вони змінюються одне за одним у колажі.\n• Телефон — на нього працюють кнопки дзвінка, Viber, WhatsApp і Telegram на сторінці запису. Вводьте номер у форматі +380XXXXXXXXX.\n• Умови відвідування — ваші правила (наприклад, про скасування, запізнення, документи). Порожнє поле — блок на сайті просто не показується.\n• Локація на карті — знайдіть адресу або поставте мітку на карті: клієнти побачать, де вас знайти.\n• Посилання для запису — надішліть його клієнтам, щоб вони записувались самі. Кнопка «Встановити додаток» додає Juno на головний екран телефону."}/>}

          <ProfileCard color={ACCENT} icon="user" title="ФОТО ПРОФІЛЮ">
            {/* PHOTO */}
            <div style={{display:"flex",alignItems:"center",gap:14,marginBottom:14}}>
              <div
                onClick={()=>profile?.photoUrl && openViewer(allProfilePhotos, 0)}
                style={{width:64,height:64,borderRadius:"50%",overflow:"hidden",background:BG_DEEP,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:SO,cursor:profile?.photoUrl?"pointer":"default"}}
              >
                {profile?.photoUrl
                  ? <img src={profile.photoUrl} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/>
                  : <MetalIcon name="user" size={40}/>}
              </div>
              <div style={{flex:1,minWidth:0}}>
                <button onClick={()=>photoInputRef.current?.click()} disabled={photoUploading} style={{
                  padding:"9px 14px",borderRadius:10,border:"none",cursor:photoUploading?"default":"pointer",fontSize:12,fontWeight:700,
                  background:`linear-gradient(145deg,${ACC_HI},${ACCENT})`,color:BTN_TX||"#fff",boxShadow:SO,opacity:photoUploading?0.6:1,
                }}>{photoUploading?"Завантаження…":"Завантажити фото"}</button>
                <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhotoChange} style={{display:"none"}}/>
                {showHint && <Hint style={{marginTop:6}}>JPG чи PNG до 5 МБ — це фото побачать на сторінці запису</Hint>}
                {photoError && <div style={{fontSize:11,color:RED,marginTop:4}}>{photoError}</div>}
              </div>
            </div>

            {/* GALLERY — фотоколаж на сторінці запису (Landing.jsx), до 9 фото */}
            <div style={{fontSize:11,fontWeight:800,color:DIM,letterSpacing:0.5,marginBottom:6}}>ФОТОКОЛАЖ НА СТОРІНЦІ ЗАПИСУ ({(profile?.galleryPhotos||[]).length}/{GALLERY_MAX})</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(3, minmax(0,160px))",gap:8,marginBottom:6}}>
              {(profile?.galleryPhotos||[]).map((p, idx) => (
                <div key={p.name} onClick={()=>openViewer(allProfilePhotos, (profile?.photoUrl?1:0)+idx)} style={{position:"relative",width:"100%",aspectRatio:"1",borderRadius:10,overflow:"hidden",boxShadow:SO,cursor:"pointer"}}>
                  <img src={p.url} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/>
                  <button aria-label="Видалити фото" onClick={(e)=>{e.stopPropagation();handleGalleryDelete(p.name);}} style={{
                    position:"absolute",top:3,right:3,width:20,height:20,borderRadius:"50%",border:"none",cursor:"pointer",
                    background:"rgba(0,0,0,0.6)",color:"#fff",fontSize:12,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",lineHeight:1,
                  }}>×</button>
                </div>
              ))}
              {(profile?.galleryPhotos||[]).length < GALLERY_MAX && (
                <button aria-label="Додати фото" onClick={()=>galleryInputRef.current?.click()} disabled={galleryUploading} style={{
                  width:"100%",aspectRatio:"1",borderRadius:10,border:`1px dashed rgba(255,255,255,0.25)`,cursor:galleryUploading?"default":"pointer",
                  background:"transparent",color:DIM,fontSize:11,fontWeight:700,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:2,
                }}>
                  <span style={{fontSize:20,lineHeight:1}}>{galleryUploading?"…":"+"}</span>
                  {!galleryUploading && "Додати"}
                </button>
              )}
              <input ref={galleryInputRef} type="file" accept="image/*" onChange={handleGalleryAdd} style={{display:"none"}}/>
            </div>
            {showHint && <Hint>Фото ваших робіт покажуться колажем на сторінці запису</Hint>}
            {galleryError && <div style={{fontSize:11,color:RED,marginTop:6}}>{galleryError}</div>}
          </ProfileCard>

          {/* ПОРТФОЛІО — текст про себе й переваги, показується на сторінці запису угорі */}
          <ProfileCard color={GOLD} icon="star" title="ПОРТФОЛІО">
            <textarea
              value={profile?.about ?? ""}
              onChange={e=>updProfile("about", e.target.value.slice(0, 1500))}
              maxLength={1500}
              rows={7}
              placeholder="Розкажіть про себе: досвід, підхід до роботи, чим ви кращі за інших, чому варто обрати саме вас…"
              style={{width:"100%",boxSizing:"border-box",background:BG_DEEP,border:"none",outline:"none",color:TEXT,fontSize:12,padding:"10px 12px",borderRadius:10,boxShadow:SI,resize:"vertical",fontFamily:"inherit",lineHeight:1.5,marginBottom:6}}
            />
            <div style={{display:"flex",justifyContent:"space-between",gap:10,fontSize:11,color:DIM}}>
              <span>Це бачать клієнти угорі сторінки запису. Довгий текст згортається кнопкою «Читати далі». Порожнє поле — блок не показується.</span>
              <span style={{flexShrink:0}}>{(profile?.about ?? "").length}/1500</span>
            </div>
          </ProfileCard>

          {/* КОНТАКТИ — телефон, джерело для кнопок дзвінка/Viber/WhatsApp/Telegram на лендингу */}
          <ProfileCard color={BLUE} icon="phone" title="КОНТАКТИ">
            <div style={{fontSize:11,fontWeight:800,color:DIM,letterSpacing:0.5,marginBottom:5}}>ТЕЛЕФОН</div>
            <PhoneField value={profile?.phone ?? ""} onChange={v=>updProfile("phone", v)}
              inputStyle={{width:"100%",boxSizing:"border-box",background:BG_DEEP,border:"none",outline:"none",color:TEXT,fontSize:13,padding:"10px 12px",borderRadius:10,boxShadow:SI,fontFamily:"inherit",marginBottom:0}} style={{marginBottom:6}}
            />
            {showHint && <Hint>Дзвінок, Viber, WhatsApp і Telegram ідуть на цей номер</Hint>}
          </ProfileCard>

          {/* УМОВИ */}
          <ProfileCard color={PURPLE} icon="note" title="УМОВИ ВІДВІДУВАННЯ">
            <textarea
              value={profile?.terms ?? ""}
              onChange={e=>updProfile("terms", e.target.value)}
              rows={7}
              placeholder="Наприклад: скасування пізніше ніж за 24 години оплачується повністю; запізнення не продовжує запис; при собі мати документ, що посвідчує особу…"
              style={{width:"100%",boxSizing:"border-box",background:BG_DEEP,border:"none",outline:"none",color:TEXT,fontSize:12,padding:"10px 12px",borderRadius:10,boxShadow:SI,resize:"vertical",fontFamily:"inherit",lineHeight:1.5,marginBottom:6}}
            />
            {showHint && <Hint>Порожнє поле — блок «Умови відвідування» не покажеться</Hint>}
          </ProfileCard>

          {/* ЛОКАЦІЯ */}
          <ProfileCard color={TEAL} icon="pin" title="ЛОКАЦІЯ НА КАРТІ">
            {profile && <LocationMap
              lat={profile?.meetLat}
              lng={profile?.meetLng}
              flyTo={mapFlyTo}
              onPick={(lat,lng)=>{ updProfile("meetLat", lat); updProfile("meetLng", lng); reverseGeocodeAddress(lat, lng); }}
            />}
            <div style={{position:"relative",marginTop:8}}>
              <div style={{display:"flex",gap:8}}>
                <div style={{position:"relative",flex:1,minWidth:0}}>
                  <input
                    value={addressQuery}
                    onChange={e=>onAddressInputChange(e.target.value)}
                    onFocus={()=>{ if(addressSuggestions.length) setSuggestionsOpen(true); }}
                    onBlur={()=>setTimeout(()=>setSuggestionsOpen(false),150)}
                    onKeyDown={e=>{ if(e.key==="Enter"){ e.preventDefault(); searchAddress(); } }}
                    placeholder="Пошук адреси…"
                    style={{width:"100%",boxSizing:"border-box",background:BG_DEEP,border:"none",outline:"none",color:TEXT,fontSize:13,padding:"10px 30px 10px 12px",borderRadius:10,boxShadow:SI,fontFamily:"inherit"}}
                  />
                  {addressQuery && (
                    <button
                      onMouseDown={e=>e.preventDefault()}
                      onClick={()=>{ setAddressQuery(""); setAddressSuggestions([]); setSuggestionsOpen(false); setAddressError(null);
                        updProfile("address", null); updProfile("meetLat", null); updProfile("meetLng", null); }} // прибираємо й опубліковану точку
                      aria-label="Очистити"
                      style={{
                        position:"absolute",right:4,top:"50%",transform:"translateY(-50%)",
                        width:28,height:28,borderRadius:"50%",border:"none",cursor:"pointer",
                        background:"rgba(255,255,255,0.12)",color:"rgba(255,255,255,0.75)",
                        fontSize:12,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",
                      }}
                    >×</button>
                  )}
                </div>
                <button onClick={searchAddress} disabled={addressSearching} style={{
                  padding:"0 16px",borderRadius:10,border:"none",cursor:addressSearching?"default":"pointer",fontSize:13,fontWeight:800,flexShrink:0,
                  background:`linear-gradient(145deg,${ACC_HI},${ACCENT})`,color:BTN_TX||"#fff",
                }}>{addressSearching?"…":"Знайти"}</button>
              </div>
              {suggestionsOpen && addressSuggestions.length > 0 && (
                <div style={{position:"absolute",top:"calc(100% + 4px)",left:0,right:0,zIndex:20,background:SURFACE,borderRadius:10,boxShadow:SO,overflow:"hidden",maxHeight:240,overflowY:"auto"}}>
                  {addressSuggestions.map((r,idx)=>(
                    <div
                      key={r.place_id ?? idx}
                      onMouseDown={e=>{ e.preventDefault(); pickAddressSuggestion(r); }}
                      style={{padding:"12px",fontSize:15,color:"#fff",cursor:"pointer",borderBottom:idx<addressSuggestions.length-1?`1px solid ${BORDER}`:"none"}}
                    >{r.display_name}</div>
                  ))}
                </div>
              )}
            </div>
            {addressError && <div style={{fontSize:11,color:RED,marginTop:8}}>{addressError}</div>}
            {showHint && <Hint style={{marginTop:8}}>Знайдіть адресу чи перетягніть мітку — цю точку бачать клієнти</Hint>}
          </ProfileCard>

          <div style={{textAlign:"center",fontSize:12,fontWeight:700,color:profileErr?RED:profileSaved?GREEN:DIM,minHeight:18}}>{profile===null?"Завантаження…":profileSaving?"Зберігаємо…":profileErr?"Не вдалося зберегти. Перевірте з'єднання.":profileSaved?"✓ Збережено":"Зміни зберігаються автоматично"}</div>

          {cropFile && (
            <PhotoCropModal
              file={cropFile.file}
              round={cropFile.kind === "avatar"}
              outSize={cropFile.kind === "avatar" ? 800 : 1000}
              title={cropFile.kind === "avatar" ? "Фото профілю" : "Фото для колажу"}
              onCancel={() => setCropFile(null)}
              onDone={(blob) => { const k = cropFile.kind; setCropFile(null); (k === "avatar" ? uploadAvatarBlob : uploadGalleryBlob)(blob); }}
            />
          )}
          {viewerOpen && (
            <PhotoViewer photos={viewerOpen.photos} index={viewerOpen.index} onClose={()=>setViewerOpen(null)}/>
          )}
        </div>
      );

      default: return null;
    }
  }

  const [displayedSection, mosaicPhase] = useMosaicSwitch(active);
  // Планшет/ПК: розділи — колонкою зліва, вміст праворуч
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.innerWidth >= 768);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 768);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  // ПК (≥1024): меню розділів займає місце бічного меню застосунку (те ховається в index.css за data-tab="settings")
  const [sideNav, setSideNav] = useState(() => typeof window !== "undefined" && window.innerWidth >= 1024);
  useEffect(() => {
    const on = () => setSideNav(window.innerWidth >= 1024);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const shellEl = typeof document !== "undefined" ? document.getElementById("app-shell") : null;
  const backToMenu = () => {
    // Є попередня вкладка в історії — повертаємось на неї, інакше на розклад
    if (window.history.state && window.history.state.ui4Tab > 0) window.history.back();
    else window.dispatchEvent(new CustomEvent("id4drive-nav", { detail: "schedule" }));
  };
  const activeSec = SECTIONS.find(s => s.id === displayedSection);

  return (
    <>
      <UICss/>
      <style>{css}</style>
      {confirmNode}{toastNode}
      <div style={{
        display:"flex", flexDirection:wide?"row":"column", alignItems:wide?"flex-start":"stretch", gap:wide?14:10,
        fontFamily:"Inter,ui-sans-serif,-apple-system,system-ui,sans-serif", color:TEXT,
        minHeight:"calc(100dvh - 190px)", position:"relative", isolation:"isolate",
      }}>
        {/* Профіль: фон — розмитий скриншот клієнтського застосунку (те, що бачать клієнти) */}
        {active === "profile" && (
          <div aria-hidden="true" style={{position:"absolute", left:-14, right:-14, top:-8, height:"min(100%, 900px)", zIndex:-1, pointerEvents:"none", overflow:"hidden",
            WebkitMaskImage:"linear-gradient(#000 55%,transparent)", maskImage:"linear-gradient(#000 55%,transparent)"}}>
            <img src={import.meta.env.BASE_URL + "profile-bg.jpg"} alt="" style={{width:"100%", height:"100%", objectFit:"cover", objectPosition:"center top", filter:"blur(12px) saturate(1.35)", transform:"scale(1.12)", opacity:0.9}}/>
            <div style={{position:"absolute", inset:0, background:`linear-gradient(180deg,color-mix(in srgb,${BG_DEEP} 8%,transparent),color-mix(in srgb,${BG_DEEP} 50%,transparent) 65%,${BG_DEEP})`}}/>
          </div>
        )}

        {/* SECTION GRID — 8 розділів сіткою 4×2: усі видно одразу, без гортання вбік */}
        {sideNav && shellEl && createPortal(
          <nav id="settings-side" aria-label="Розділи налаштувань">
            <button type="button" className="ss-back" onClick={backToMenu}>‹ Назад до меню</button>
            <div className="ss-title">Налаштування</div>
            {SECTIONS.map(sec => (
              <button key={sec.id} type="button" className="ss-item" aria-current={active === sec.id ? "page" : undefined} onClick={()=>switchSection(sec.id)}>
                <MetalIc id={sec.id} size={30}/>
                <span className="ss-txt"><b>{sec.title}</b><span>{sec.sub}</span></span>
              </button>
            ))}
          </nav>, shellEl)}
        {!sideNav && <div style={wide
          ? {display:"flex",flexDirection:"column",gap:6,width:200,flexShrink:0,position:"sticky",top:0,alignSelf:"flex-start",
             minHeight:"calc(100dvh - 190px)",boxSizing:"border-box",padding:8,borderRadius:16,background:SURFACE,border:`1px solid ${BORDER}`}
          // Телефон: сітка розділів стоїть на місці, гортається лише вміст розділу. top/margin −14 — верхній відступ
          // контейнера прокрутки (.tab-anim, App.jsx): фон закриває й його, тож вміст не просвічує ні над плитками, ні між ними
          : {display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:5,position:"sticky",top:-14,zIndex:5,
             margin:"-14px -6px 0",padding:"14px 6px 6px",borderRadius:"0 0 16px 16px",
             background:"rgba(20,23,36,0.85)",borderBottom:"1px solid rgba(255,255,255,0.12)",backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
          {SECTIONS.map(sec => {
            const isActive = active === sec.id;
            if (wide) return (
              <button key={sec.id} data-active={isActive?"1":"0"} onClick={()=>switchSection(sec.id)} style={{
                display:"flex",alignItems:"center",gap:10,padding:"7px 12px 7px 8px",borderRadius:14,fontSize:13.5,fontWeight:700,fontFamily:"inherit",cursor:"pointer",textAlign:"left",
                border:`1px solid ${isActive?"transparent":BORDER}`,backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)",
                background:isActive?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:SURFACE,color:isActive?"#06182e":DIM,
                boxShadow:isActive?`0 6px 16px ${ACCENT}59`:"none",
              }}><MetalIc id={sec.id} size={28}/><span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{sec.label}</span></button>
            );
            return (
              <button key={sec.id} data-active={isActive?"1":"0"} onClick={()=>switchSection(sec.id)} style={{
                minWidth:0,fontSize:"min(12px, calc(3.3vw / var(--uiz, 1)))",fontWeight:700,fontFamily:"inherit",cursor:"pointer",padding:"5px 1px 6px",minHeight:48,borderRadius:12,lineHeight:1.15,
                display:"flex",flexDirection:"column",alignItems:"center",gap:0,
                // як плитки панелі «Ще» (App.jsx): легкий відтінок акценту, без суцільної заливки
                border:`1px solid ${isActive?`color-mix(in srgb,${ACCENT} 60%,transparent)`:"rgba(255,255,255,0.08)"}`,
                background:isActive?`color-mix(in srgb,${ACCENT} 20%,transparent)`:"rgba(255,255,255,0.05)",color:isActive?"#eef0f7":DIM,
              }}><MetalIc id={sec.id} size={22}/><span data-menu="" style={{maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{sec.label}</span></button>
            );
          })}
        </div>}

        {/* PANEL — section content (розтягується на всю висоту) */}
        <div style={{minWidth:0,flex:1,display:"flex",flexDirection:"column"}}>
          {active === "profile" && bookingSlug && (
          <div style={{
            padding:"12px 14px", borderRadius:14, marginBottom:10,
            background:`linear-gradient(135deg,color-mix(in srgb,${ACCENT} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
            border:`1px solid color-mix(in srgb,${ACCENT} 35%,transparent)`,
          }}>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
              <MetalIcon name="link" size={24}/>
              <span style={{fontSize:12, fontWeight:800, color:"#fff"}}>ПОСИЛАННЯ ДЛЯ ЗАПИСУ КЛІЄНТІВ</span>
            </div>
            <div style={{background:BG_DEEP, border:`1px solid ${BORDER}`, borderRadius:10, padding:"9px 12px", fontSize:12, color:TEXT, wordBreak:"break-all"}}>{bookingLink}</div>
            <button onClick={copyBookingLink} style={{
              marginTop:8, width:"100%", padding:"10px", borderRadius:10, border:"none", cursor:"pointer",
              background: slugCopied ? "linear-gradient(135deg,#4ade80,#34d399)" : `linear-gradient(145deg,${ACC_HI},${ACCENT})`,
              color: slugCopied ? "#0a2e1a" : (BTN_TX||"#fff"), fontSize:13, fontWeight:800,
            }}>{slugCopied ? "✓ Скопійовано" : "Копіювати"}</button>
            {typeof navigator !== "undefined" && navigator.share && (
              <button onClick={shareBookingLink} style={{marginTop:6,width:"100%",padding:"10px",borderRadius:10,cursor:"pointer",background:"transparent",border:`1px solid ${BORDER}`,color:TEXT,fontSize:13,fontWeight:700,fontFamily:"inherit"}}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="share" size={20}/>Поділитись</span></button>
            )}
            {qrUrl && (
              <div style={{display:"flex",justifyContent:"center",marginTop:10}}>
                <img src={qrUrl} alt="QR-код посилання для запису" width={160} height={160} style={{borderRadius:10,background:"#fff",padding:6,maxWidth:"100%"}}/>
              </div>
            )}
          </div>
        )}
          <div style={{
            position:"relative", flex:active==="team"?"0 0 auto":1, // «Майстри» — коротка картка: без розтягування на весь екран
            borderRadius:18,
            border:`1px solid ${BORDER}`,
            boxShadow:SO,
            background:SURFACE, backdropFilter:"blur(16px)", WebkitBackdropFilter:"blur(16px)",
            padding:"12px 14px 14px",
            overflow:"hidden",
          }}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              {activeSec && (
                <div style={{fontSize:16,fontWeight:700,color:TEXT,display:"flex",alignItems:"center",gap:8,minWidth:0,flex:"0 1 auto"}}>
                  <MetalIc id={activeSec.id} size={30}/>
                  <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{activeSec.title}</span>
                </div>
              )}
              <button onClick={()=>setShowHint(v=>!v)} aria-label="Підказка" style={{
                width:36,height:36,borderRadius:12,border:"none",cursor:"pointer",flexShrink:0,
                background:showHint?`${GOLD}33`:`linear-gradient(145deg,${SURF_HI},${SURFACE})`,
                fontSize:15,display:"flex",alignItems:"center",justifyContent:"center",
                boxShadow:SO,transition:"all .15s",
              }}><MetalIcon name="info" size={24}/></button>
            </div>
            {renderSection(displayedSection)}
            <MosaicOverlay phase={mosaicPhase} tileColor={SURFACE}/>
          </div>
        </div>

      </div>

      {curSheet && createPortal(
        <div onClick={()=>setCurSheet(false)} style={{position:"fixed",inset:0,zIndex:3000,background:"rgba(0,0,0,0.55)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
          <div onClick={e=>e.stopPropagation()} role="dialog" aria-label="Валюта цін" style={{width:"100%",maxWidth:520,maxHeight:"78vh",display:"flex",flexDirection:"column",padding:"14px 14px calc(14px + env(safe-area-inset-bottom, 0px))",borderRadius:"22px 22px 0 0",background:"rgba(22,26,40,0.98)",border:"1px solid rgba(255,255,255,0.14)",boxShadow:"0 -12px 30px rgba(0,0,0,0.5)"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div style={{fontSize:12,fontWeight:800,letterSpacing:1,color:"rgba(255,255,255,0.55)",textTransform:"uppercase"}}>Валюта цін</div>
              <button onClick={()=>setCurSheet(false)} aria-label="Закрити" style={{width:32,height:32,padding:0,border:"none",background:"none",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}><MetalIcon name="cross" size={28}/></button>
            </div>
            <input autoFocus value={curQ} onChange={e=>setCurQ(e.target.value)} placeholder="Пошук: долар, CHF, злотий…"
              style={{width:"100%",boxSizing:"border-box",padding:"11px 13px",borderRadius:12,border:"1px solid rgba(255,255,255,0.14)",background:"rgba(0,0,0,0.25)",color:"#fff",fontSize:14,fontFamily:"inherit",outline:"none",marginBottom:10}}/>
            <div style={{overflowY:"auto",display:"flex",flexDirection:"column",gap:4}}>
              {CURRENCIES.map(([code,sym]) => ({ code, sym, name: currencyName(code, getLang()) }))
                .filter(c => { const q = curQ.trim().toLowerCase(); return !q || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.sym.toLowerCase().includes(q); })
                .map(c => {
                  const on = (settings.currency || "UAH") === c.code;
                  return (
                    <button key={c.code} onClick={()=>{ upd("currency", c.code); setCurSheet(false); }} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:12,cursor:"pointer",fontFamily:"inherit",textAlign:"left",color:"#eef0f7",
                      background:on?"rgba(96,165,250,0.18)":"rgba(255,255,255,0.04)",border:`1px solid ${on?"rgba(96,165,250,0.55)":"rgba(255,255,255,0.08)"}`}}>
                      <span style={{width:46,flexShrink:0,fontSize:15,fontWeight:900,textAlign:"center"}}>{c.sym}</span>
                      <span style={{flex:1,minWidth:0}}>
                        <span style={{display:"block",fontSize:13.5,fontWeight:700,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.name}</span>
                        <span style={{display:"block",fontSize:11.5,color:"rgba(255,255,255,0.55)"}}>{c.code}</span>
                      </span>
                      {on && <span style={{color:"#60a5fa",fontWeight:900}}>✓</span>}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>, document.body)}
      {tzSheet && createPortal(
        <div onClick={()=>setTzSheet(false)} style={{position:"fixed",inset:0,zIndex:3000,background:"rgba(0,0,0,0.55)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
          <div onClick={e=>e.stopPropagation()} role="dialog" aria-label="Часовий пояс" style={{width:"100%",maxWidth:520,maxHeight:"78vh",display:"flex",flexDirection:"column",padding:"14px 14px calc(14px + env(safe-area-inset-bottom, 0px))",borderRadius:"22px 22px 0 0",background:"rgba(22,26,40,0.98)",border:"1px solid rgba(255,255,255,0.14)",boxShadow:"0 -12px 30px rgba(0,0,0,0.5)"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div style={{fontSize:12,fontWeight:800,letterSpacing:1,color:"rgba(255,255,255,0.55)",textTransform:"uppercase"}}>Часовий пояс</div>
              <button onClick={()=>setTzSheet(false)} aria-label="Закрити" style={{width:32,height:32,padding:0,border:"none",background:"none",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}><MetalIcon name="cross" size={28}/></button>
            </div>
            <input autoFocus value={tzQ} onChange={e=>setTzQ(e.target.value)} placeholder="Пошук: Варшава, Berlin, GMT+1…"
              style={{width:"100%",boxSizing:"border-box",padding:"11px 13px",borderRadius:12,border:"1px solid rgba(255,255,255,0.14)",background:"rgba(0,0,0,0.25)",color:"#fff",fontSize:14,fontFamily:"inherit",outline:"none",marginBottom:10}}/>
            <div style={{overflowY:"auto",display:"flex",flexDirection:"column",gap:4}}>
              {tzList().map(tz => ({ tz, name: tzCity(tz, getLang()), off: tzOffsetLabel(tz) }))
                .filter(c => { const q = tzQ.trim().toLowerCase(); return !q || c.tz.toLowerCase().replace(/_/g," ").includes(q) || c.name.toLowerCase().includes(q) || c.off.toLowerCase().includes(q); })
                .map(c => {
                  const on = normTz(settings.timeZone) === c.tz;
                  return (
                    <button key={c.tz} onClick={()=>{ upd("timeZone", c.tz); setTzSheet(false); }} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:12,cursor:"pointer",fontFamily:"inherit",textAlign:"left",color:"#eef0f7",
                      background:on?"rgba(96,165,250,0.18)":"rgba(255,255,255,0.04)",border:`1px solid ${on?"rgba(96,165,250,0.55)":"rgba(255,255,255,0.08)"}`}}>
                      <span style={{width:70,flexShrink:0,fontSize:12.5,fontWeight:900,textAlign:"center"}}>{c.off}</span>
                      <span style={{flex:1,minWidth:0}}>
                        <span style={{display:"block",fontSize:13.5,fontWeight:700,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.name}</span>
                        <span style={{display:"block",fontSize:11.5,color:"rgba(255,255,255,0.55)"}}>{c.tz}</span>
                      </span>
                      {on && <span style={{color:"#60a5fa",fontWeight:900}}>✓</span>}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>, document.body)}
      {installPrompt && !installed && (
        <button onClick={handleInstallClick} style={{
          display:"block", margin:"12px auto 0", background:"rgba(255,255,255,0.05)",
          border:`1px solid ${BORDER}`, color:TEXT, cursor:"pointer",
          padding:"10px 24px", borderRadius:14, fontSize:13, fontWeight:700,
        }}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="download" size={20}/>Встановити додаток</span></button>
      )}
      {active === "profile" && (
      <div style={{
        margin:"10px 14px 0", padding:"12px 14px", borderRadius:14,
        background:`linear-gradient(135deg,color-mix(in srgb,${GOLD} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
        border:`1px solid color-mix(in srgb,${GOLD} 35%,transparent)`,
      }}>
        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
          <MetalIcon name="card" size={24}/>
          <span style={{fontSize:12, fontWeight:800, color:"#fff"}}>ОПЛАТА ПІДПИСКИ</span>
        </div>
        <LicensePayPanel salon={accountTypeOf(settings) === ACCOUNT_SALON}/>
      </div>
      )}
      {active === "profile" && license && (() => {
        // eslint-disable-next-line react-hooks/purity -- лише для відображення "днів залишилось", не впливає на логіку
        const now = Date.now();
        const untilTs = license.status === "trial" ? license.trialEndsAt : license.expiresAt;
        const daysLeft = untilTs ? Math.ceil((untilTs - now) / 86400000) : null;
        const lvl = licenseState(license).level;
        const blocked = lvl === "readonly";
        const statusColor = blocked ? RED : (lvl === "grace" || lvl === "warning" ? GOLD : GREEN);
        const statusLabel = blocked ? "Режим читання" : lvl === "grace" ? "Пільгова доба — оплатіть" : license.status === "trial" ? "Пробний період" : "Активна";
        const fmtDate = ts => ts ? new Date(ts).toLocaleDateString(dateLoc(), { day:"numeric", month:"long", year:"numeric" }) : "—";
        const providerLabel = { liqpay:"LiqPay", monobank:"Monobank", manual:"вручну (підтримка)" }[license.provider] || null;
        const rows = [
          ["Ім'я",  profile?.name || "—"],
          ["Телефон", profile?.phone || "—"],
          ["Email входу", auth.currentUser?.email || "—"],
        ];
        if (license.status === "trial") {
          rows.push(["Пробний період до", fmtDate(license.trialEndsAt)]);
          if (daysLeft != null) rows.push(["Залишилось днів", blocked ? "0 (сплив)" : String(daysLeft)]);
        } else {
          if (license.expiresAt) rows.push(["Оплачено до", fmtDate(license.expiresAt)]);
          else if (license.trialEndsAt) rows.push(["Пробний період до", fmtDate(license.trialEndsAt)]); // ще не платили
          if (daysLeft != null) rows.push(["Залишилось днів", blocked ? "0 (сплив)" : String(daysLeft)]);
          if (license.lastPaymentAt) rows.push(["Востаннє оплачено", fmtDate(license.lastPaymentAt)]);
          if (providerLabel) rows.push(["Спосіб оплати", providerLabel]);
          if (license.expiresAt) rows.push(["Тариф", licensePlanLabel(license)]);
        }
        return (
          <div style={{
            margin:"10px 14px 0", padding:"12px 14px", borderRadius:14,
            background:`linear-gradient(135deg,color-mix(in srgb,${GREEN} 42%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
            border:`1px solid color-mix(in srgb,${GREEN} 35%,transparent)`,
          }}>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:6}}>
              <MetalIcon name="bell" size={24}/>
              <span style={{fontSize:12, fontWeight:800, color:"#fff"}}>ПІДПИСКА</span>
            </div>
            <div style={{fontSize:14, fontWeight:700, color:statusColor}}>{statusLabel}</div>
            {blocked && (
              <Hint tone="warn" style={{marginTop:2}}>Акаунт лише для читання — оплатіть підписку вище, щоб працювати</Hint>
            )}
            <div style={{marginTop:10, paddingTop:10, borderTop:"1px solid rgba(255,255,255,0.1)", display:"flex", flexDirection:"column", gap:5}}>
              {rows.map(([label, value]) => (
                <div key={label} style={{display:"flex", justifyContent:"space-between", gap:10, fontSize:12}}>
                  <span style={{color:DIM}}>{label}</span>
                  <span style={{color:"#fff", fontWeight:700, textAlign:"right"}}>{value}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
      {active === "profile" && <PasskeySettings/>}
      {active === "profile" && (
        <div style={{margin:"10px 14px 0"}}>
          <a href={HELP_URL()} target="_blank" rel="noopener noreferrer" style={{ width:"100%", boxSizing:"border-box", padding:"10px 12px", borderRadius:14, marginBottom:10, background:SURFACE, border:`1px solid ${BORDER}`, color:TEXT,
            fontSize:14, fontWeight:700, display:"flex", alignItems:"center", justifyContent:"center", gap:8, textDecoration:"none" }}><MetalIcon name="info" size={24}/>Інструкція з користування</a>
          <FeedbackButton iid={auth.currentUser?.uid} style={{marginBottom:10}}/>
          <button onClick={async () => { if (await confirm({ title: "Вийти з акаунта?", okLabel: "Вийти", danger: true, icon: "logout" })) { skipAutoPasskeyOnce(); await dropAdminPush(); signOut(auth).catch(() => {}); } }} style={{
            width:"100%", padding:"12px", borderRadius:14, cursor:"pointer", fontFamily:"inherit",
            background:"rgba(239,68,68,0.10)", border:"1px solid rgba(239,68,68,0.35)",
            color:"#f87171", fontSize:13, fontWeight:800,
          }}>Вийти з акаунта</button>
          <div style={{fontSize:11, color:DIM, textAlign:"center", marginTop:6}}>{auth.currentUser?.email || ""}</div>
          {/* Повне скидання — лише для локальної розробки: у живій збірці майстер міг би стерти всі свої дані */}
          {import.meta.env.DEV && <div style={{marginTop:14, textAlign:"center"}}>
            {!rstOpen ? (
              <button onClick={() => setRstOpen(true)} style={{background:"none",border:"none",color:"#f87171",fontSize:12,fontWeight:700,cursor:"pointer",textDecoration:"underline",padding:"8px 6px"}}>Повне скидання даних (тест)</button>
            ) : (
              <div style={{padding:"14px",borderRadius:14,border:"1px solid rgba(239,68,68,0.4)",background:"rgba(239,68,68,0.08)",textAlign:"left"}}>
                <div style={{fontSize:13,fontWeight:800,color:"#f87171",marginBottom:6}}>Скинути все до початкового стану?</div>
                <div style={{fontSize:12,color:DIM,lineHeight:1.5,marginBottom:10}}>
                  Буде видалено розклад і слоти, усі записи, чергу, чати, нотатки, налаштування та послуги. Акаунт, підписка і зв'язок з клієнтами залишаються. Після скидання все як у нового майстра. Щоб підтвердити, введіть слово <b style={{color:"#fff"}}>СКИНУТИ</b>.
                </div>
                <input value={rstText} onChange={e=>setRstText(e.target.value)} placeholder="СКИНУТИ"
                  style={{width:"100%",boxSizing:"border-box",padding:"10px 12px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"rgba(0,0,0,0.3)",color:"#fff",fontSize:14,outline:"none",marginBottom:10}}/>
                <div style={{display:"flex",gap:8}}>
                  <button disabled={rstBusy || !okWord(rstText,"СКИНУТИ")} onClick={async()=>{
                    setRstBusy(true);
                    try {
                      const wipe = {};
                      RESET_PATHS.forEach(k => { wipe[k] = null; });
                      await update(iRef(""), wipe);
                      window.location.reload();
                    } catch { setRstBusy(false); toast("Не вдалося скинути дані. Спробуйте пізніше.", true); }
                  }} style={{flex:1,padding:"10px",borderRadius:10,border:"none",cursor:"pointer",background:(rstBusy||!okWord(rstText,"СКИНУТИ"))?"rgba(239,68,68,0.25)":"#ef4444",color:"#fff",fontWeight:800,fontSize:13,fontFamily:"inherit"}}>{rstBusy?"Скидання…":"Скинути все"}</button>
                  <button disabled={rstBusy} onClick={()=>{setRstOpen(false);setRstText("");}} style={{flex:1,padding:"10px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"transparent",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>Скасувати</button>
                </div>
              </div>
            )}
          </div>}
          {LEGAL_READY && <div style={{marginTop:14, textAlign:"center", fontSize:12, display:"flex", gap:14, justifyContent:"center", flexWrap:"wrap"}}>
            <a href={import.meta.env.BASE_URL + "legal/offer.html"} target="_blank" rel="noopener noreferrer" style={{color:"inherit",opacity:0.7}}>Публічна оферта</a>
            <a href={import.meta.env.BASE_URL + "legal/privacy.html"} target="_blank" rel="noopener noreferrer" style={{color:"inherit",opacity:0.7}}>Політика конфіденційності</a>
          </div>}
          <div style={{marginTop:14, textAlign:"center"}}>
            {!delOpen ? (
              <button onClick={() => setDelOpen(true)} style={{background:"none",border:"none",color:"#f87171",fontSize:12,fontWeight:700,cursor:"pointer",textDecoration:"underline",padding:"8px 6px"}}>Видалити акаунт</button>
            ) : (
              <div style={{padding:"14px",borderRadius:14,border:"1px solid rgba(239,68,68,0.4)",background:"rgba(239,68,68,0.08)",textAlign:"left"}}>
                <div style={{fontSize:13,fontWeight:800,color:"#f87171",marginBottom:6}}>Видалити акаунт назавжди?</div>
                <div style={{fontSize:12,color:DIM,lineHeight:1.5,marginBottom:10}}>
                  Буде видалено ваш профіль, розклад, усіх клієнтів, записи, чати та сторінку запису. Оплачена підписка не повертається, а автосписання LiqPay (якщо є) потрібно скасувати окремо. Неможливо скасувати.
                  Щоб підтвердити, введіть слово <b style={{color:"#fff"}}>ВИДАЛИТИ</b>.
                </div>
                <input value={delText} onChange={e=>setDelText(e.target.value)} placeholder="ВИДАЛИТИ"
                  style={{width:"100%",boxSizing:"border-box",padding:"10px 12px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"rgba(0,0,0,0.3)",color:"#fff",fontSize:14,outline:"none",marginBottom:10}}/>
                <div style={{display:"flex",gap:8}}>
                  <button disabled={deleting || !okWord(delText,"ВИДАЛИТИ")} onClick={async()=>{
                    setDeleting(true);
                    window.__junoDeleting = true; // налаштування більше не синхронізуємо (App.jsx)
                    try { await deleteAccountRequest({ type:"instructor", iid:auth.currentUser.uid }); try{localStorage.clear();}catch{/* ignore */} await signOut(auth).catch(()=>{}); window.location.href=import.meta.env.BASE_URL; }
                    catch { window.__junoDeleting = false; setDeleting(false); toast("Не вдалося видалити акаунт. Спробуйте пізніше.", true); }
                  }} style={{flex:1,padding:"10px",borderRadius:10,border:"none",cursor:"pointer",background:(deleting||!okWord(delText,"ВИДАЛИТИ"))?"rgba(239,68,68,0.25)":"#ef4444",color:"#fff",fontWeight:800,fontSize:13,fontFamily:"inherit"}}>{deleting?"Видалення…":"Видалити"}</button>
                  <button disabled={deleting} onClick={()=>{setDelOpen(false);setDelText("");}} style={{flex:1,padding:"10px",borderRadius:10,border:"1px solid rgba(255,255,255,0.18)",background:"transparent",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer",fontFamily:"inherit"}}>Скасувати</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <div style={{height:16}}/>
    </>
  );
}

