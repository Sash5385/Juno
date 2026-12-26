import React, { useState, useEffect, lazy, Suspense, createContext, useContext, startTransition } from "react";
import { hoursText, plural, HOURS, MASTERS } from "./units.js";
import { useAllCols, setAllCols, allColsEffective, DAY_OPTS, COL_OPTS, clampDays } from "./allCols";
import { tr as trI18n } from "./i18n";
import { MetalIcon } from "./MetalIcon";
import { ref, onValue, update, remove, get, set } from "firebase/database";
import { iRef, db, auth, watchBookings, watchChatMeta, watchChatMetaM, slotRoot, setActiveMaster, setMasterTokenUid, setCurrentIid, registerAdminFCM, onAdminForegroundMessage } from "./firebase";
import PasskeyOffer from "./PasskeyOffer";
import { useAdminAuth, LoginScreen, InstructorSetupScreen, isVendor, SuperAdminScreen } from "./AdminAuth";
import { useAppUpdate } from "./hooks/useAppUpdate"
import { useLicense, useLicenseState } from "./hooks/useLicense"
import { setLicenseReadOnly } from "./firebaseDbGuard"
import { LicenseBanner, PlanLock } from "./LicensePay"
import { setPlanLicense, useFeature } from "./hooks/usePlan"
import { setGlobalLang, createT } from "./lang";
import { readUiScale, uiScaleZoom, UI_SCALE_EVENT } from "./uiScale.js";
import { ThemeContext, getTheme } from "./theme.js";
import { FOG_STYLE } from "./uiStyles";
import FogScope from "./FogScope";
import { useMosaicSwitch, MosaicOverlay } from "./mosaic";
import { APP_VERSION } from "./version.js";
import LangSwitch from "./i18n/LangSwitch";
import { setTags } from "./tags";
import { getRetry } from "./getRetry";
import { startTerms } from "./terms";
import { bufferOf, bookingAddonTotals, rangeSurcharge } from "./addons";
import { tariffPrice } from "./pricing.js";
import { setClientTerms, termsOf } from "./clientTerms.js";
import { watchBooking, isCancelledCheck, isAtCheck } from "./bookingWatch.js";
import { rememberSalonInvite } from "./salon";
import { ScrollChips, Modal, Btn, Hint } from "./ui";
import { signOut } from "firebase/auth";
import { applyMasterSettings } from "./masterSettings";
import { rememberWorkspaceInvite, storedWorkspaceInvite, forgetWorkspaceInvite, isSalon, normStaff, masterOf } from "./workspace";
import { JoinSalonScreen, MasterProfileView } from "./JoinSalonScreen";
import { useFeedbackReplies } from "./feedbackReplies";

export const LangContext = createContext('uk');

// ─── LAZY VIEWS
const ScheduleView  = lazy(()=>import("./views/id4drive-admin-v5").then(m=>({default:m.ScheduleView})))
const AutoSlots     = lazy(()=>import("./views/id4drive-admin-v5").then(m=>({default:m.AutoSlots})))
const SettingsView  = lazy(()=>import("./views/id4drive-settings"))
const StudentsView  = lazy(()=>import("./views/id4drive-students"))
const AllMastersView = lazy(()=>import("./views/AllMastersView"))
const ServicesView  = lazy(()=>import("./views/id4drive-services"))
const ChatsView     = lazy(()=>import("./views/id4drive-chats"))
const TemplatesView = lazy(()=>import("./views/id4drive-templates"))
const StatsView     = lazy(()=>import("./views/id4drive-stats"))
const QueueView     = lazy(()=>import("./views/id4drive-queue"))
const JournalView   = lazy(()=>import("./views/id4drive-journal"))

const Loader = () => (
  <ThemeContext.Consumer>
    {(theme) => <div style={{color: theme.TEXT, padding: "20px"}}>Завантаження...</div>}
  </ThemeContext.Consumer>
);

import { setCurrency } from "./currency";
import { deviceTz } from "./tz";
import { TAB_IDS, TAB_ICON, navAccentOf, navPrimaryOf, navVisibleOf, navPlusOf, useNavLocal } from "./navTabs";
import { BG, BG_DEEP, SURFACE, SURF_HI, SURF_LO, BORDER, TEXT, DIM, FAINT, ACCENT, ACC_HI, GREEN, BLUE, GOLD, SO } from "./theme.js";

// ─── CSS ────────────────────────────────────────────────────────
const makeCSS = (theme) => {
  const scrollThumb = `rgba(255,255,255,0.1)`;
  const spinnerBorder = `rgba(255,255,255,0.06)`;
  return `
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body,html{margin:0;padding:0;background:${theme.BG}}
::-webkit-scrollbar{width:5px;height:5px}
::-webkit-scrollbar-thumb{background:${scrollThumb};border-radius:3px}
/* підказка в полі — відтінок власного кольору тексту поля (читається і на темному, і на світлому тлі) */
input::placeholder,textarea::placeholder{color:color-mix(in srgb,currentColor 68%,transparent);opacity:1}
@keyframes spin{to{transform:rotate(360deg)}}
.spinner{width:32px;height:32px;border:3px solid ${spinnerBorder};border-top-color:${theme.ACCENT};border-radius:50%;animation:spin .8s linear infinite}
/* transform:none, а НЕ translateY(0) — критично.
   .tab-anim має fill-mode "both", тому кінцевий кадр залишається на елементі
   назавжди. Будь-який transform (навіть нульовий) робить елемент containing
   block для position:fixed нащадків. А .tab-anim — це ще й скрол-контейнер
   вкладки, тож усі шторки (місячний календар тощо) прив'язувались до нього
   і "з'їжджали" разом зі скролом замість того, щоб триматись вікна:
   після автоскролу до дати календар відкривався за межами екрана.
   transform:none знімає containing block — fixed знову рахується від вікна. */
@keyframes fade-tab{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.tab-anim{animation:fade-tab .22s ease backwards}
/* Нижні шторки й панелі, прикріплені до низу екрана, не заходять під системну панель Android / жест-смужку (усі вікна й вкладки) */
div[style*="position: fixed"][style*="align-items: flex-end"]{padding-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box}
div[style*="position: fixed"][style*="bottom: 0px"][style*="left: 0px"]{padding-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box}
`;
};

// ─── PWA INSTALL PROMPT (пропонуємо зберегти застосунок лише при
// першому вході — раз показали (banner з'явився), більше не пропонуємо,
// незалежно від того, встановив користувач чи закрив). Android/Chrome —
// нативний beforeinstallprompt; iOS Safari його не підтримує, тож для
// iPhone показуємо власну підказку "Поділитися → На екран Домівка".
const IOS_UA_RE = /iphone|ipad|ipod/i;
function useInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(() => window.__junoInstallPrompt || null);
  const [installed, setInstalled] = useState(() =>
    window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
  );
  useEffect(() => {
    const onBeforeInstall = (e) => { e.preventDefault(); setDeferredPrompt(e); };
    const onInstalled = () => { setInstalled(true); setDeferredPrompt(null); };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  return { deferredPrompt, installed };
}

function InstallBanner({ theme }) {
  const { deferredPrompt, installed } = useInstallPrompt();
  const ios = IOS_UA_RE.test(window.navigator.userAgent);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem((import.meta.env.BASE_URL === '/' ? 'pwa_install_offered' : 'pwa_install_offered_admin')) === '1');
  const eligible = !installed && !dismissed && (deferredPrompt || ios);

  useEffect(() => {
    if (eligible) localStorage.setItem((import.meta.env.BASE_URL === '/' ? 'pwa_install_offered' : 'pwa_install_offered_admin'), '1');
  }, [eligible]);

  if (!eligible) return null;

  const handleInstall = async () => {
    if (deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice; }
    setDismissed(true);
  };

  return (
    <div style={{
      position:"fixed", left:12, right:12, bottom:"calc(env(safe-area-inset-bottom,0px) + 76px)", zIndex:200,
      background:`linear-gradient(145deg,${theme.SURF_HI},${theme.SURFACE})`,
      border:`1px solid ${theme.BORDER}`, borderRadius:16, padding:"12px 14px",
      boxShadow:"0 10px 30px rgba(0,0,0,0.4)",
      display:"flex", alignItems:"center", gap:10,
    }}>
      <MetalIcon name="download" size={32}/>
      <div style={{flex:1, minWidth:0}}>
        <div style={{fontSize:13, fontWeight:800, color:theme.TEXT}}>Встановіть застосунок</div>
        <div style={{fontSize:11, color:theme.DIM, marginTop:2}}>
          {ios && !deferredPrompt ? 'Поділитися → «На екран Домівка»' : 'Швидкий доступ з головного екрана, без браузера'}
        </div>
      </div>
      {deferredPrompt && (
        <button onClick={handleInstall} style={{
          padding:"8px 14px", borderRadius:10, border:"none", cursor:"pointer",
          fontSize:12, fontWeight:800, color:"#fff", flexShrink:0,
          background:`linear-gradient(145deg,${theme.ACC_HI},${theme.ACCENT})`,
        }}>Встановити</button>
      )}
      <button onClick={()=>setDismissed(true)} aria-label="Закрити" style={{
        width:26, height:26, borderRadius:8, border:"none", cursor:"pointer", flexShrink:0,
        background:"rgba(255,255,255,0.06)", color:theme.DIM, fontSize:14,
      }}>✕</button>
    </div>
  );
}

// ─── ICONS ───────────────────────────────────────────────────────
// Плитка нижнього меню — MetalIcon (кругла). Колір гліфа — акцент вкладки;
// активна — яскравий гліф, кольоровий обідок і світіння; неактивна — приглушений гліф.
const tabIcon = (id) => (s, active) => {
  const [name, c] = TAB_ICON[id];
  return <MetalIcon name={name} size={s} color={active ? c : `color-mix(in srgb,${c} 50%,#6b7280)`}
    style={{ boxShadow: active
      ? `0 0 0 2px ${c},0 0 12px ${c}99,0 3px 7px rgba(0,0,0,0.45),inset 0 1px 0 #fff,inset 0 -2px 3px rgba(0,0,0,0.2)`
      : "0 2px 5px rgba(0,0,0,0.4),inset 0 1px 0 #fff,inset 0 -2px 3px rgba(0,0,0,0.2)" }}/>;
};
const TabIcons = Object.fromEntries(Object.keys(TAB_ICON).map(id => [id, tabIcon(id)]));

// ─── TABS CONFIG ─────────────────────────────────────────────────

const TAB_TITLES = {
  schedule:"Розклад", bookings:"Букінги", queue:"Черга", students:"Клієнти",
  services:"Послуги", chats:"Чати", templates:"Шаблони",
  stats:"Статистика", journal:"Журнал", settings:"Налаштування"
};


// ─── BOTTOM NAV ──────────────────────────────────────────────────
// Салон: перемикач календарів майстрів над розкладом (власник бачить усіх, обраний майстер — свій календар)
const ALL_MASTERS = "__all";
function MasterTabs({ staff, active, onPick, showAll = true }) {
  const theme = useContext(ThemeContext);
  const tabs = [...(showAll ? [{ id: ALL_MASTERS, name: "Усі", color: "#94a3b8" }] : []), ...staff];
  return (
    <ScrollChips activeKey={active} fade="rgba(16,20,28,0.92)" style={{padding:"5px 6px",margin:0}}>
      {tabs.map(m => {
        const on = m.id === active;
        return (
          <button key={m.id} data-active={on?"1":"0"} onClick={() => onPick(m.id)} style={{
            flex:"1 0 auto",justifyContent:"center",display:"flex",alignItems:"center",gap:7,padding:"7px 13px",borderRadius:99,cursor:"pointer",fontFamily:"inherit",fontSize:12.5,fontWeight:600,whiteSpace:"nowrap",
            border:`1px solid ${on ? m.color : theme.BORDER}`,
            background: on ? `color-mix(in srgb,${m.color} 28%,transparent)` : "rgba(255,255,255,0.05)",
            color: on ? theme.TEXT : theme.DIM,
          }}>
            <span style={{width:10,height:10,borderRadius:"50%",background:m.color,flexShrink:0}}/>{m.name}
          </button>
        );
      })}
    </ScrollChips>
  );
}


function BottomNav({ active, onChange, settings: accSettings, chatUnread, journalUnread, feedbackUnread, ws }) {
  const navLocal = useNavLocal();
  const settings = navLocal && !ws ? { ...accSettings, ...navLocal } : accSettings;
  const lang = useContext(LangContext);
  const tl = createT(lang);
  const bdg = FOG_STYLE.theme; // бейдж у стилі «Туман» і на вкладці «Розклад»
  const visible = navVisibleOf(settings);
  // На широких екранах (ПК/планшет) показуємо підписи вкладок поруч з іконкою
  const [wide, setWide] = useState(() => window.innerWidth >= 900);
  useEffect(() => { const f = () => setWide(window.innerWidth >= 900); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);

  // «Плитки» (стиль Туман): окрема скляна плитка на кожну вкладку, активна — градієнтна плитка. Підписи сховані (title/aria-label лишаються).
  const tileBg = "rgba(255,255,255,0.07)";
  const tileBorder = "rgba(255,255,255,0.14)";
  const [acc, accHi, accTx, accMid] = navAccentOf(settings); // колір акценту панелі (Налаштування → Нижня панель)
  const activeGrad = `linear-gradient(145deg,${accHi},${accMid})`;

  // Телефон (варіант C): Записи · Клієнти · [+] · Чати · Ще. Решта видимих вкладок — у шторці «Ще».
  const [moreOpen, setMoreOpen] = useState(false);
  const [plusMenu, setPlusMenu] = useState(false);
  const lpTimer = React.useRef(null), lpFired = React.useRef(false), swipeY = React.useRef(null);
  if (!wide) {
    const PRIMARY = visible.map(t => t.id).filter(id => navPrimaryOf(settings).includes(id)).slice(0, 3);
    const prim = PRIMARY.map(id => visible.find(t => t.id === id));
    const rest = visible.filter(t => !PRIMARY.includes(t.id));
    const badgeOf = id => id === 'chats' ? chatUnread : id === 'journal' ? journalUnread : id === 'settings' ? feedbackUnread : 0;
    const restBadge = rest.reduce((n, t) => n + (badgeOf(t.id) || 0), 0);
    const restActive = rest.some(t => t.id === active);
    const Badge = ({ n }) => n > 0 ? (
      <div data-help="navbadge" style={{position:"absolute",top:-4,right:"calc(50% - 26px)",background:bdg.ACCENT,color:bdg.BTN_TX||"#fff",borderRadius:10,
        padding:"1px 5px",fontSize:10,fontWeight:800,boxShadow:`0 0 8px ${bdg.ACCENT}88`,lineHeight:1.4,zIndex:2}}>{n}</div>) : null;
    // Крапки-джерела непрочитаного на «Ще»: колір вкладки, звідки прийшли (чати, журнал…)
    const restDots = rest.filter(t => badgeOf(t.id) > 0).map(t => `color-mix(in srgb,${TAB_ICON[t.id]?.[1] || bdg.ACCENT} 60%,#fff)`);
    const Item = ({ id, label, on, onClick, icon, badge, dots }) => (
      <button onClick={onClick} aria-label={label} aria-current={on ? "page" : undefined} style={{
        flex:"1 1 0",minWidth:0,background:"transparent",border:"none",padding:"2px 0 0",cursor:"pointer",position:"relative",
        display:"flex",flexDirection:"column",alignItems:"center",gap:3,fontFamily:"inherit"}}>
        <Badge n={badge}/>
        {dots?.length > 0 && <div aria-hidden="true" style={{position:"absolute",top:-2,left:"calc(50% - 26px)",display:"flex",gap:2,zIndex:2}}>
          {dots.map((c, i) => <span key={i} style={{width:7,height:7,borderRadius:"50%",background:c,boxShadow:`0 0 0 1.5px rgba(20,23,36,0.9),0 0 6px ${c}`}}/>)}
        </div>}
        {icon}
        <span style={{fontSize:11,fontWeight:700,whiteSpace:"nowrap",maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",color:on?accTx:"rgba(255,255,255,0.6)"}}>{label}</span>
      </button>
    );
    const plusMode = navPlusOf(settings);
    const runPlus = mode => {
      setMoreOpen(false); setPlusMenu(false);
      window.__junoPendingStudent = null; // «+» — чиста форма, без клієнта від попереднього «Записати»
      if (mode === "personal") {
        window.__junoPendingPersonal = Date.now();
        if (active !== "schedule") onChange("schedule");
        window.dispatchEvent(new CustomEvent("juno:newPersonal"));
        return;
      }
      if (mode === "student") {
        window.__junoPendingNewStudent = Date.now();
        if (active !== "students") onChange("students");
        window.dispatchEvent(new CustomEvent("juno:newStudent"));
        return;
      }
      window.__junoPendingNew = Date.now();
      if (active !== "schedule") onChange("schedule");
      window.dispatchEvent(new CustomEvent("juno:newBooking"));
    };
    const newBooking = () => { if (lpFired.current) { lpFired.current = false; return; } runPlus(plusMode); };
    // Довге натискання на «+» — меню всіх швидких дій
    const lpStart = () => { clearTimeout(lpTimer.current); lpFired.current = false; lpTimer.current = setTimeout(() => { lpFired.current = true; setMoreOpen(false); setPlusMenu(true); try { navigator.vibrate?.(15); } catch { /* ignore */ } }, 500); };
    const lpCancel = () => clearTimeout(lpTimer.current);
    const PLUS_ACTIONS = [["booking","calendar","Новий запис"],["student","user","Новий клієнт"],["personal","pushpin","Особиста подія"]];
    return (
      <div id="app-bottomnav" style={{flexShrink:0,padding:`6px 8px calc(6px + env(safe-area-inset-bottom, 0px))`,zIndex:moreOpen||plusMenu?2000:50,position:"relative"}}>
        {plusMenu && (<>
          <div onClick={()=>setPlusMenu(false)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.45)",zIndex:1}}/>
          <div role="dialog" aria-label="Швидкі дії" style={{position:"absolute",left:0,right:0,bottom:"100%",zIndex:2,
            padding:"14px 14px 12px",borderRadius:"22px 22px 0 0",background:"rgba(22,26,40,0.97)",borderTop:"1px solid rgba(255,255,255,0.14)",
            boxShadow:"0 -12px 30px rgba(0,0,0,0.5)",backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
            <div style={{fontSize:12,fontWeight:800,letterSpacing:1,color:"rgba(255,255,255,0.55)",textTransform:"uppercase",marginBottom:10}}>Швидкі дії</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8}}>
              {PLUS_ACTIONS.map(([id,ic,lb]) => (
                <button key={id} onClick={()=>runPlus(id)} style={{display:"flex",flexDirection:"column",alignItems:"center",gap:6,padding:"10px 4px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:700,color:"#eef0f7",background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.08)"}}>
                  <MetalIcon name={ic} size={40}/>
                  <span style={{maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{lb}</span>
                </button>
              ))}
            </div>
          </div>
        </>)}
        {moreOpen && (<>
          <div onClick={()=>setMoreOpen(false)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.45)",zIndex:1}}/>
          <div role="dialog" aria-label={tl("nav.more") === "nav.more" ? "Ще" : tl("nav.more")} style={{position:"absolute",left:0,right:0,bottom:"100%",zIndex:2,
            padding:"14px 14px 12px",borderRadius:"22px 22px 0 0",background:"rgba(22,26,40,0.97)",borderTop:"1px solid rgba(255,255,255,0.14)",
            boxShadow:"0 -12px 30px rgba(0,0,0,0.5)",backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
            <div style={{fontSize:12,fontWeight:800,letterSpacing:1,color:"rgba(255,255,255,0.55)",textTransform:"uppercase",marginBottom:10}}>Ще</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8}}>
              {rest.map(t => (
                <button key={t.id} onClick={()=>{ setMoreOpen(false); onChange(t.id); }} style={{position:"relative",display:"flex",flexDirection:"column",alignItems:"center",gap:6,
                  padding:"10px 4px",borderRadius:14,cursor:"pointer",fontFamily:"inherit",fontSize:12,fontWeight:700,color:"#eef0f7",
                  background: t.id===active ? `color-mix(in srgb,${acc} 20%,transparent)` : "rgba(255,255,255,0.05)",
                  border:`1px solid ${t.id===active ? `color-mix(in srgb,${acc} 60%,transparent)` : "rgba(255,255,255,0.08)"}`}}>
                  <Badge n={badgeOf(t.id)}/>
                  {TabIcons[t.id]?.(40, t.id===active)}
                  <span style={{maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{tl(t.lk)}</span>
                </button>
              ))}
            </div>
          </div>
        </>)}
        <div onTouchStart={e=>{ swipeY.current = e.touches[0].clientY; }} onTouchEnd={e=>{
            const dy = e.changedTouches[0].clientY - (swipeY.current ?? e.changedTouches[0].clientY); swipeY.current = null;
            if (dy < -40 && rest.length && !plusMenu) setMoreOpen(true);   // свайп угору — «Ще»
            else if (dy > 40) { setMoreOpen(false); setPlusMenu(false); } // свайп вниз — закрити
          }} style={{position:"relative",zIndex:3,display:"flex",alignItems:"flex-end",padding:"8px 4px 6px",borderRadius:20,
          background:"rgba(20,23,36,0.85)",border:"1px solid rgba(255,255,255,0.12)",backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
          {prim.slice(0,2).map(t => <Item key={t.id} label={tl(t.lk)} on={active===t.id} badge={badgeOf(t.id)}
            onClick={()=>{ setMoreOpen(false); onChange(t.id); }} icon={TabIcons[t.id]?.(36, active===t.id)}/>)}
          {plusMode !== "off" && <button onClick={newBooking} aria-label={plusMode === "student" ? "Новий клієнт" : "Новий запис"} onPointerDown={lpStart} onPointerUp={lpCancel} onPointerLeave={lpCancel} onPointerCancel={lpCancel} onContextMenu={e=>e.preventDefault()} style={{WebkitTouchCallout:"none",userSelect:"none",flex:"1 1 0",minWidth:0,background:"transparent",border:"none",cursor:"pointer",display:"flex",justifyContent:"center",padding:0,marginTop:-18}}>
            <MetalIcon name={plusMode === "student" ? "user" : "plus"} size={54} color={acc} style={{boxShadow:"0 6px 16px rgba(0,0,0,0.5),0 0 0 3px rgba(20,23,36,0.9),inset 0 1px 0 #fff,inset 0 -2px 3px rgba(0,0,0,0.2)"}}/>
          </button>}
          {prim.slice(2).map(t => <Item key={t.id} label={tl(t.lk)} on={active===t.id} badge={badgeOf(t.id)}
            onClick={()=>{ setMoreOpen(false); onChange(t.id); }} icon={TabIcons[t.id]?.(36, active===t.id)}/>)}
          {rest.length > 0 && <Item label="Ще" on={restActive || moreOpen} badge={restBadge} dots={restDots} onClick={()=>setMoreOpen(o=>!o)}
            icon={<MetalIcon name="more" size={36} color={restActive||moreOpen ? acc : "color-mix(in srgb,#475569 60%,#6b7280)"}
              style={restActive||moreOpen ? {boxShadow:`0 0 0 2px ${acc},0 0 12px ${acc}99,0 3px 7px rgba(0,0,0,0.45),inset 0 1px 0 #fff`} : undefined}/>}/>}
        </div>
      </div>
    );
  }

  return (
    <div id="app-bottomnav" style={{
      flexShrink:0,
      padding:`6px 12px calc(5px + env(safe-area-inset-bottom, 0px))`,
      background: "transparent",
      borderTop:"1px solid rgba(255,255,255,0.14)",
      borderRadius:"16px 16px 0 0",
      boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
      zIndex:50,
      pointerEvents:"none",
    }}>
      <div style={{display:"flex", gap:5, pointerEvents:"auto"}}>
        {visible.map(t=>{
          const isActive = active===t.id;
          const badgeCount = t.id === 'chats' ? chatUnread : t.id === 'journal' ? journalUnread : t.id === 'settings' ? feedbackUnread : t.badge;
          return (
          <button key={t.id} onClick={()=>onChange(t.id)} title={tl(t.lk)} aria-label={tl(t.lk)} aria-current={isActive ? "page" : undefined} style={{
            flex:"1 1 0",minWidth:0,height:46,padding:0,
            background: isActive ? activeGrad : tileBg,
            border:`1px solid ${isActive ? "transparent" : tileBorder}`,
            backdropFilter:"blur(16px)", WebkitBackdropFilter:"blur(16px)",
            boxShadow: isActive ? `0 6px 14px ${accMid}66` : "none",
            cursor:"pointer",borderRadius:14,
            display:"flex",alignItems:"center",justifyContent:"center",
            position:"relative",
          }}>
            <div style={{position:"relative",display:"flex",alignItems:"center",gap:8,minWidth:0}}>
              {TabIcons[t.id]?.(28,isActive)}
              {wide && <span style={{fontSize:13,fontWeight:700,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",color:isActive?"#06182e":"rgba(255,255,255,0.85)"}}>{tl(t.lk)}</span>}
              {badgeCount > 0 && (
                <div data-help="navbadge" style={{
                  position:"absolute",top:-6,right:-8,
                  background:bdg.ACCENT,color:bdg.BTN_TX||"#fff",borderRadius:10,
                  padding:"1px 5px",fontSize:9,fontWeight:800,
                  boxShadow:`0 0 8px ${bdg.ACCENT}88`,lineHeight:1.4
                }}>{badgeCount}</div>
              )}
            </div>
          </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── QUEUE STRIP ─────────────────────────────────────────────────
function QueueStrip({ tab, onChange }) {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    return onValue(iRef( "queue"), snap => {
      const d = snap.val();
      if (!d) { setWaiting(0); return; }
      setWaiting(Object.values(d).filter(q=>q.status==="waiting").length);
    }, ()=>{});
  }, []);

  if (waiting === 0 && tab === "queue") return null;

  return (
    <div
      onClick={()=>onChange("queue")}
      style={{
        position:"sticky", top:37, zIndex:19,
        display:"flex", alignItems:"center", gap:8,
        padding:"7px 14px",
        background: tab==="queue"
          ? `linear-gradient(90deg,rgba(192,132,252,0.25),rgba(124,58,237,0.15))`
          : `linear-gradient(90deg,rgba(192,132,252,0.18),rgba(124,58,237,0.08))`,
        borderBottom:`1px solid rgba(192,132,252,0.25)`,
        backdropFilter:"blur(12px)",
        cursor:"pointer",
      }}
    >
      <MetalIcon name="hourglass" size={18}/>
      <span style={{fontSize:11,fontWeight:700,color:"#c084fc",flex:1}}>
        Черга очікування
      </span>
      {waiting > 0 && (
        <span style={{
          background:"linear-gradient(145deg,#9333ea,#6d28d9)",
          color:"#fff",borderRadius:8,padding:"1px 8px",
          fontSize:11,fontWeight:800,
          boxShadow:"0 0 8px rgba(192,132,252,0.5)",
        }}>{waiting} очікує</span>
      )}
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="2.5" strokeLinecap="round">
        <polyline points="9 18 15 12 9 6"/>
      </svg>
    </div>
  );
}

// ─── TAB INSTRUCTIONS ───────────────────────────────────────────
const INSTR_ICONS = { "☰": "list", "✏️": "edit", "⚡": "bolt", "➤": "share", "🗑": "trash" };
// Перекладаємо весь рядок ДО розбиття на шматки (переклад шукає точний збіг цілого тексту)
const renderInstruction = (t) => trI18n(t).split(/(☰|✏️|⚡|➤|🗑)/).map((p, i) => INSTR_ICONS[p]
  ? <MetalIcon key={i} name={INSTR_ICONS[p]} size={16} style={{ margin: "0 2px" }}/> : p);
const INSTRUCTIONS = {
  schedule: "Розклад записів. Клік на порожнє місце — записати клієнта, VIP-слот або заблокувати час. Утримати слот — видалити.",
  bookings: "Список записів клієнтів. Натисніть на картку — деталі, телефон, кнопки дій. Черга авто-відкривається якщо є очікуючі.",
  queue:    "Черга очікування. Перетягуй ⠿ для зміни пріоритету. Запросити → статус «Запрошено». Архів зберігає історію.",
  students: "Список клієнтів. Клік на картку — телефон, знижка, прогрес, записи. Пошук і фільтр за типом.",
  services: "Типи записів з ціною і тривалістю. Перемикач — вкл/вимк. ☰ — порядок. ✏️ — редагувати.",
  chats:    "Листування з клієнтами. Клік на контакт — розгортає чат. ⚡ — швидкі відповіді.",
  templates:"Шаблони повідомлень. ➤ надіслати · ✏️ редагувати · 🗑 видалити.",
  stats:    "Статистика записів, доходу і клієнтів за обраний період.",
  journal:  "Журнал змін графіку. Нові записи, скасування, перенесення — з датою та часом події.",
  settings: "Налаштування розкладу, послуг, черги та автоматичних повідомлень.",
};

// ─── TOP BAR ─────────────────────────────────────────────────────
// «день/дні/днів» за правилами української (21 день, 22 дні, 11 днів)
const daysWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? "день" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "дні" : "днів");
function TopBar({ tab, onChange, settings, setSettings, allCount = 0 }) {
  const allPick = useAllCols();
  const lang = useContext(LangContext);
  const tl = createT(lang);
  const tabLabel0 = tl(TAB_IDS.find(x=>x.id===tab)?.lk || tab);
  // У шапці — повна назва замість скорочення з навбару («Налашт.» → «Налаштування»)
  const tabLabel = tabLabel0.endsWith(".") && TAB_TITLES[tab] ? TAB_TITLES[tab] : tabLabel0;
  const [showInfo, setShowInfo] = useState(false);
  const [pick, setPick] = useState(null); // розклад: відкритий вибір «Масштаб» (h) / «Днів» (d)
  const instruction = INSTRUCTIONS[tab];

  // reset when tab changes
  useEffect(() => { setShowInfo(false); }, [tab]);

  // Клік по номеру версії в шапці «Налаштувань» — той самий форс-апдейт,
  // що раніше був знизу списку розділів (settings.jsx), просто переїхав сюди.
  const forceUpdate = async () => {
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
      await Promise.all(regs.map(r => r.unregister()));
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } finally {
      window.location.reload();
    }
  };


  const theme = useContext(ThemeContext);
  const navBg = "rgba(255,255,255,0.04)";
  const btnInactive = `rgba(255,255,255,0.08)`;
  const btnInactiveColor = "rgba(255,255,255,0.55)";

  return (
    <div style={{position:"sticky",top:0,zIndex:20}}>
      <style>{`.tb-metal{flex:1 1 0;min-width:0;width:100%;height:36px;border-radius:10px;cursor:pointer;font-family:inherit;color:${theme.TEXT};display:flex;align-items:center;justify-content:center;gap:6px;padding:0 6px;
        background:${theme.SURFACE};border:none;
        box-shadow:${theme.SO}}
        .tb-metal:active{transform:scale(0.97)}
        @media (max-width:360px){.tb-metal{gap:4px;padding:0 3px}.tb-metal .tb-arrow{display:none}.tb-metal span{font-size:10.5px!important;letter-spacing:-0.2px}}`}</style>
      <div style={{
        padding:`calc(4px + env(safe-area-inset-top, 0px)) 6px 4px`,
        display:"flex",alignItems:"center",
        background:navBg,
        backdropFilter:"blur(20px)",
        borderBottom:`1px solid ${showInfo ? "transparent" : theme.BORDER}`,
        borderRadius: showInfo ? 0 : "0 0 16px 16px",
        minHeight:42,
      }}>
        {tab==="schedule" && settings && setSettings ? (
          <>
            {(() => {
              // Дві кнопки-вибору замість 10 дрібних: «Масштаб ▾» і «Днів ▾» — тап відкриває список варіантів
              const totalH = (settings.workEnd - settings.workStart) * 60;
              const curH = settings.autoHourHeight ? null : [8,10,12,14].find(n => Math.abs(settings.hourHeightPx - Math.round(totalH / n)) < 5) || null;
              const hLabel = settings.autoHourHeight ? "Авто" : curH ? hoursText(curH) : "Свій";
              const isAll = allCount > 1;
              const dCur = isAll ? allColsEffective(allPick, allCount, settings.daysShown, window.innerWidth < 480) : clampDays(settings.daysShown);
              const dLabel = isAll ? `${dCur} ${plural(dCur, MASTERS)}` : `${dCur} ${daysWord(dCur)}`;
              // Три однакові металеві кнопки: «Масштаб ▾» · «Календар» (портал з розкладу) · «Показати ▾»
              const pickBtn = (key, title, label, color) => (
                <button data-help={key === "h" ? "hours" : "days"} aria-label={title} onClick={() => setPick(p => p === key ? null : key)} className="tb-metal" style={{
                  borderColor: pick===key ? color : undefined,
                  boxShadow: pick===key ? `0 0 0 1px ${color}, inset 0 1px 0 rgba(255,255,255,0.35)` : undefined,
                }}>
                  <MetalIcon name={key === "h" ? "clock" : "grid"} size={22}/>
                  <span style={{fontSize:12.5,fontWeight:800,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",minWidth:0}}>{label}</span>
                  <span className="tb-arrow" style={{fontSize:8,opacity:0.6,transform:pick===key?"rotate(180deg)":"none",flexShrink:0}}>▼</span>
                </button>
              );
              return (
                <>
                  <div style={{flex:1,minWidth:0,display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:6}}>
                  {pickBtn("h", "Масштаб", hLabel, "#5b9bff")}
                  {/* Center: портал для кнопки «Ключик» (рендериться з ScheduleView через createPortal) */}
                  <div id="topbar-key-portal" style={{minWidth:0,display:"flex"}}/>
                  {pickBtn("d", isAll ? "На екрані" : "Показати", dLabel, theme.GOLD)}
                  </div>
                  {pick && (() => {
                    const opts = (pick === "h"
                      ? [["auto","Авто","весь день", settings.autoHourHeight, () => setSettings(s=>({...s,autoHourHeight:true}))],
                         ...[8,10,12,14].map(n => [n, `${n}`, plural(n, HOURS), curH === n, () => setSettings(s=>({...s,autoHourHeight:false,hourHeightPx:Math.round((s.workEnd-s.workStart)*60/n)}))])]
                      : isAll
                        ? COL_OPTS().filter(n => n <= allCount).map(n => [n, `${n}`, plural(n, MASTERS), dCur === n, () => setAllCols(n)])
                        : DAY_OPTS().map(n => [n, `${n}`, daysWord(n), dCur === n, () => setSettings(s=>({...s,daysShown:n}))]));
                    const title = pick === "h" ? "Масштаб — скільки годин на екрані" : isAll ? "Скільки майстрів на екрані" : "Скільки днів на екрані";
                    const close = () => setPick(null);
                    // Скляна панель як меню «Ще», плитки металеві (як кнопки шапки)
                    const tile = on => ({ background:"linear-gradient(160deg,rgba(255,255,255,0.20),rgba(255,255,255,0.05) 55%,rgba(0,0,0,0.12))", border:`1px solid ${on ? "#60a5fa" : "rgba(255,255,255,0.22)"}`,
                      boxShadow: on ? "0 0 0 1px #60a5fa, 0 0 12px rgba(96,165,250,0.45), inset 0 1px 0 rgba(255,255,255,0.35)" : "inset 0 1px 0 rgba(255,255,255,0.35), 0 2px 6px rgba(0,0,0,0.35)" });
                    return (<>
                      <div onClick={close} style={{position:"fixed",inset:0,zIndex:30,background:"rgba(0,0,0,0.35)"}}/>
                      <div style={{position:"absolute",top:"100%",left:6,right:6,marginTop:6,zIndex:31,padding:"12px 12px 10px",borderRadius:20,
                        background:"rgba(22,26,40,0.97)",border:"1px solid rgba(255,255,255,0.14)",boxShadow:"0 12px 30px rgba(0,0,0,0.5)",backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)"}}>
                        <div style={{fontSize:11.5,fontWeight:800,letterSpacing:1,color:"rgba(255,255,255,0.55)",textTransform:"uppercase",marginBottom:9}}>{title}</div>
                        <div style={{display:"grid",gridTemplateColumns:`repeat(${Math.min(opts.length, 8)},minmax(0,1fr))`,gap:7}}>
                          {opts.map(([k, big, unit, on, fn]) => (
                            <button key={k} onClick={() => { fn(); close(); }} style={{...tile(on),borderRadius:14,cursor:"pointer",fontFamily:"inherit",padding:"9px 2px 8px",color:"#eef0f7",
                              display:"flex",flexDirection:"column",alignItems:"center",gap:2,minWidth:0}}>
                              <span style={{fontSize:big.length > 2 ? 14 : 18,fontWeight:900,lineHeight:1.1,color: on ? "#93c5fd" : "#eef0f7"}}>{big}</span>
                              <span style={{fontSize:10.5,fontWeight:700,color:"rgba(255,255,255,0.55)",whiteSpace:"nowrap"}}>{unit}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </>);
                  })()}
                </>
              );
            })()}
          </>
        ) : (
          <div style={{display:"flex",alignItems:"center",gap:6,flex:1}}>
            <img src={import.meta.env.BASE_URL + "icon-192.png"} alt="Juno" style={{width:22,height:22,borderRadius:"50%",flexShrink:0,boxShadow:"-2px 3px 8px rgba(0,0,0,0.45)"}}/>
            <div style={{fontSize:13,fontWeight:800,letterSpacing:-0.3,color:theme.TEXT,flex:1}}>{tabLabel}</div>
            {tab==="settings" && (
              <>
                <LangSwitch />
                <div onClick={forceUpdate} style={{fontSize:11,fontWeight:700,color:btnInactiveColor,cursor:"pointer",flexShrink:0}}>{APP_VERSION}</div>
              </>
            )}
            {/* Портал для кнопки «Місячний календар» — рендериться з Journal/Bookings через createPortal, той самий слот що і в Розкладі */}
            <div id="topbar-key-portal" style={{flex:"0 0 auto",display:"flex",justifyContent:"center",alignItems:"center",minWidth:0}}/>
          </div>
        )}
      </div>
      {showInfo && instruction && (
        <div style={{
          padding:"8px 14px 10px",
          background:navBg,
          backdropFilter:"blur(20px)",
          borderBottom:`1px solid ${theme.BORDER}`,
          borderRadius:"0 0 16px 16px",
          fontSize:12,color:theme.DIM,lineHeight:1.55,
        }}>
          <span style={{color:theme.GOLD,fontWeight:700,marginRight:6,display:"inline-flex",verticalAlign:"middle"}}><MetalIcon name="info" size={18}/></span>{renderInstruction(instruction)}
        </div>
      )}
    </div>
  );
}

const INITIAL_BOOKINGS = [];

// Новий майстер починає з чистого аркуша: ні обіду, ні робочих днів, ні слотів — усе виставляє сам
// (Налаштування → Робочий графік, потім «ключик» створює слоти). Застосовується лише до акаунта, який ще
// жодного разу не синхронізував налаштування (workStart у базі з'являється після першого входу).
const EMPTY_WEEK_DAY = { enabled:false, start:9, end:18, lunchEnabled:false, lunchStart:12, lunchEnd:13 };
const CLEAN_START_SETTINGS = {
  lunchEnabled: false,
  weekSchedule: Array.from({ length: 7 }, () => ({ ...EMPTY_WEEK_DAY })),
  dateOverrides: [],
  weekends: [],
  services: [], // без готових послуг — майстер створює свої

};

const DEFAULT_SETTINGS = {
  profile: { name:"Майстер", phone:"", address:"", experience:0, photo:null },
  workStart:7, workEnd:20, weekends:[6], daysShown:3, snapMin:30, slotCreateStep:30, hourHeightPx:60, autoHourHeight:false,
  lunchEnabled:true, lunchStart:12, lunchEnd:13, customBlocks:[], pendingEnabled:false, lockPastBookings:false, autoSlots:false, showHelpBtn:true, calStyle:"neon", calBg:"fog", calClip:true,
  theme:"dark", language:"uk", queueAutoFifo:true, queueBroadcast:false, queueManual:false,
  studentCanReschedule:true, studentCanCancel:true, bookCutoffHours:2, calendarOpenDays:30, schoolCalendarOpenDays:14, slotGenDays:30,
  stickyTimeEnabled:false, stickyTime:"both", notifLocation:"topbar", showCompleteBtn:true, showSlotTimes:true, autoStudentColors:true,
  navTabs:["schedule","journal","bookings","students","services","chats","templates","stats","settings"],
  autoReminders:[
    {enabled:true,  hoursBefore:24},
    {enabled:false, hoursBefore:2},
    {enabled:false, hoursBefore:1},
  ],
  autoWelcome:{enabled:true}, autoConfirm:{enabled:true},
  autoCancel:{enabled:true}, autoQueueOffer:{enabled:true},
  surcharges:[],
  services: [], // без готових послуг — майстер створює свої

  categories: [
    { id:"cat-vip", name:"VIP",      colorId:"purple" },
    { id:"cat-std", name:"Стандарт", colorId:"blue" },
  ],
};

// ─── VIEW RENDERER ───────────────────────────────────────────────
// Автовідкриття слотів одного майстра салону без вибору його вкладки (режим «Усі»): власний графік з master_settings/{id}
function AllModeAutoSlots({ master, ownerIid, settings, bookings }) {
  const isOwner = master.id === ownerIid;
  const [ms, setMs] = useState(isOwner ? {} : undefined);
  useEffect(() => {
    if (isOwner) return undefined;
    return onValue(iRef(`master_settings/${master.id}`), snap => setMs(snap.val() || {}), () => setMs({}));
  }, [master.id, isOwner]);
  const mSettings = React.useMemo(() => (isOwner || !ms || !Object.keys(ms).length ? settings : applyMasterSettings(settings, ms)), [settings, ms, isOwner]);
  const mBookings = React.useMemo(() => bookings.filter(b => masterOf(b, ownerIid) === master.id), [bookings, master.id, ownerIid]);
  if (ms === undefined) return null; // графік майстра ще не прочитано
  return <Suspense fallback={null}><AutoSlots masterId={master.id} settings={mSettings} bookings={mBookings}/></Suspense>;
}

// Огляд «Усі майстри»: тап по запису відкриває картку клієнта поверх розкладу (вкладка не змінюється)
function AllMastersCards({ bookings, staff, settings, onPick }) {
  const [cardJump, setCardJump] = useState(null);
  return (<>
    <AllMastersView bookings={bookings} staff={staff} settings={settings} onPick={onPick} onViewStudent={(uid) => setCardJump({ uid, ts: Date.now() })}/>
    <Suspense fallback={null}><StudentsView overlayOnly studentJump={cardJump} onStudentJumpHandled={() => setCardJump(null)} bookings={bookings} settings={settings}/></Suspense>
  </>);
}

function ViewRenderer({ allMode, staffList, onPickMaster, ws, onWs, masterKey, scheduleSettings, scheduleBookings, scheduleSetBookings, tab, settings, setSettings, bookings, setBookings, onSlotClick, onEmptySlotClick, openInfos, toggleInfo, activeDragIds, navTo, slotExistsRef, openSlotsRef, jumpTarget, setJumpTarget, onViewStudent, studentJump, onStudentJumpHandled }) {
  // Функції тарифу: «Усі майстри» — з Салону, статистика — з Про
  const canAll = useFeature("allMasters");
  const canStats = useFeature("stats");
  if (tab === "schedule" && allMode && !canAll) return <PlanLock feature="allMasters"/>;
  if (tab === "stats" && !canStats) return <PlanLock feature="stats"/>;
  if (tab === "schedule" && allMode) return <FogScope><AllMastersCards bookings={bookings} staff={staffList} settings={settings} onPick={onPickMaster}/></FogScope>;
  if (tab === "schedule")  return <ScheduleView key={masterKey} settings={scheduleSettings || settings} setSettings={setSettings} bookings={scheduleBookings || bookings} setBookings={scheduleSetBookings || setBookings} onSlotClick={onSlotClick} onEmptySlotClick={onEmptySlotClick} activeDragIds={activeDragIds} navTo={navTo} slotExistsRef={slotExistsRef} openSlotsRef={openSlotsRef} jumpTarget={jumpTarget} setJumpTarget={setJumpTarget} onViewStudent={onViewStudent} masterColor={staffList.find(m => m.id === masterKey)?.color}/>;
  if (tab === "settings")  return ws ? <MasterProfileView ws={ws} onLeft={() => onWs(null)}/> : <SettingsView settings={settings} setSettings={setSettings}/>;
  if (tab === "bookings")  return <QueueView settings={settings}/>; // «Черга» в меню — та сама черга за слотами (старий екран «Записи + Черга» більше не показуємо)
  if (tab === "queue")     return <QueueView settings={settings}/>;
  if (tab === "students")  return <StudentsView studentJump={studentJump} onStudentJumpHandled={onStudentJumpHandled} bookings={bookings} settings={settings}/>;
  if (tab === "services")  return <ServicesView/>;
  if (tab === "chats")     return <ChatsView bookings={bookings} onViewStudent={onViewStudent} navTo={navTo}/>;
  if (tab === "templates") return <TemplatesView/>;
  if (tab === "stats")     return <StatsView onViewStudent={onViewStudent} direction={settings.direction}/>;
  if (tab === "journal")   return <JournalView onViewStudent={onViewStudent} navTo={navTo}/>;
  return null;
}

// ─── DATE HELPERS ────────────────────────────────────────────────
// Convert Firebase date string ("2026-05-27") → day index where 0 = today
function dateToDayIdx(dateStr) {
  if (!dateStr) return -1;
  const today = new Date(); today.setHours(0,0,0,0);
  // «T00:00:00» — північ за місцевим часом; без цього в Америці виходив попередній день
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr + "T00:00:00" : dateStr); d.setHours(0,0,0,0);
  return Math.round((d - today) / 86400000);
}
// Convert day index (0=today) → date string "YYYY-MM-DD"
function dayIdxToDate(dayIdx) {
  const d = new Date(); d.setHours(0,0,0,0);
  d.setDate(d.getDate() + dayIdx);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

const MASTER_TABS = ["schedule", "students", "chats", "settings"];

// ─── MAIN APP ────────────────────────────────────────────────────
// Зовнішній шар: до входу в застосунок з'ясовуємо, чий це простір. Майстер салону (staff_index/{uid} → чужий iid + рядок у складі)
// працює в просторі власника (iid = власник) лише зі своїм календарем; решта — у власному просторі. Усе нижче монтується ПІСЛЯ цього,
// тож усі підписки одразу читають потрібний instructors/{iid}.
export default function App() {
  const adminUser = useAdminAuth();
  const vendor = isVendor(adminUser);
  const uid = adminUser?.uid || null;
  const [wsState, setWsState] = useState({ uid: null, ws: undefined }); // ws: undefined — з'ясовуємо, null — власний простір, об'єкт — майстер салону
  useEffect(() => {
    if (!uid || vendor) return undefined;
    let alive = true;
    (async () => {
      let ws = null;
      const lsKey = `juno_ws_${uid}`; // чий простір — з минулого входу, на випадок збою мережі
      for (let wait = 1500; alive; wait = Math.min(wait * 2, 15000)) try {
        ws = null;
        // Без з'єднання get може довго висіти — чекаємо індекс не довше 8 с, далі працюємо як у власному просторі
        const idx = (await Promise.race([get(ref(db, `staff_index/${uid}`)), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))])).val();
        if (idx?.iid && idx.iid !== uid) {
          // Немає доступу — рядка в складі вже немає (власник прибрав майстра), а не збій мережі
          const row = (await get(ref(db, `instructors/${idx.iid}/staff/${uid}`)).catch(e => { if (/permission/i.test(`${e?.code || ""} ${e?.message || ""}`)) return null; throw e; }))?.val();
          if (row?.role === "master") {
            const salonName = (await get(ref(db, `instructors/${idx.iid}/admin_settings/profile/name`)).catch(() => null))?.val() || "";
            ws = { iid: idx.iid, name: row.name, salonName };
          }
        }
        try { localStorage.setItem(lsKey, JSON.stringify({ ws })); } catch { /* приватний режим */ }
        break;
      } catch {
        // Збій — не «власний простір»: майстер салону побачив би реєстрацію нового акаунта
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(lsKey)); } catch { /* немає */ }
        if (saved) { ws = saved.ws || null; break; }
        await new Promise(ok => setTimeout(ok, wait));
      }
      if (!alive) return;
      setCurrentIid(ws ? ws.iid : uid);
      setWsState({ uid, ws });
    })();
    return () => { alive = false; };
  }, [uid, vendor]);
  const setWs = ws => { setCurrentIid(ws ? ws.iid : uid); setWsState({ uid, ws }); };
  if (adminUser === undefined) return null; // вхід ще перевіряється — посилання з push лишається в адресі
  if (uid && !vendor && wsState.uid !== uid) return null; // ще з'ясовуємо простір
  const ws = uid && !vendor ? wsState.ws : null;
  return <AdminApp key={ws ? ws.iid : "own"} adminUser={adminUser} ws={ws} onWs={setWs}/>;
}

function AdminApp({ adminUser, ws, onWs }) {
  const vendor = isVendor(adminUser);
  const license = useLicense(vendor ? null : (ws?.iid || adminUser?.uid));
  const licState = useLicenseState(license);
  // Тариф поточного простору — для замків функцій у будь-якому екрані (hooks/usePlan.js); вендор — без обмежень
  useEffect(() => { setPlanLicense(vendor ? null : license); }, [license, vendor]);
  // Режим читання: guard у firebaseDbGuard.js відхиляє записи в instructors/{iid}/… (крім license/fcmTokens)
  useEffect(() => {
    setLicenseReadOnly(licState.level === "readonly" && !vendor, ws?.iid || adminUser?.uid, ws ? adminUser?.uid : null);
    return () => setLicenseReadOnly(false, null);
  }, [licState.level, vendor, adminUser?.uid, ws]);
  // Відхилений guard-ом запис — не помилка для консолі
  useEffect(() => {
    const h = (e) => { if (e.reason?.code === "license_readonly") e.preventDefault(); };
    window.addEventListener("unhandledrejection", h);
    return () => window.removeEventListener("unhandledrejection", h);
  }, []);
  const [joinToken, setJoinToken] = useState(() => { rememberWorkspaceInvite(); return storedWorkspaceInvite(); });
  const [profileReady, setProfileReady] = useState(null); // null=перевіряємо, false=потрібне налаштування, true=готово
  const { needRefresh, updateServiceWorker, isUpdating } = useAppUpdate()

  // Multi-tenant: iid майстра = його ж auth.uid. Встановлюємо його одразу
  // при вході (до будь-яких інших ефектів, що читають instructors/{iid}/...),
  // і перевіряємо чи вже заповнений профіль (перший вхід → анкета налаштування).
  // Вендор (ви) не має власного тенанта — бачить SuperAdminScreen замість цього.
  useEffect(() => {
    if (!adminUser?.uid || vendor) { setProfileReady(null); return; }
    if (ws) { setProfileReady(true); return undefined; } // майстер салону: власного профілю немає, працює в просторі власника
    let alive = true;
    // Збій мережі — чекаємо, а не показуємо «Нову реєстрацію»: вона перезаписала б наявний профіль
    // (хто вже входив на цьому пристрої — застосунок відкриваємо одразу, дані підтягнуться зі з'єднанням)
    const lsKey = `juno_profile_${adminUser.uid}`;
    const known = setTimeout(() => { try { if (alive && localStorage.getItem(lsKey)) setProfileReady(true); } catch { /* приватний режим */ } }, 4000);
    getRetry(iRef("admin_settings/profile"), () => alive).then(snap => {
      clearTimeout(known);
      if (!alive || !snap) return;
      const ok = !!snap.val()?.name;
      try { if (ok) localStorage.setItem(lsKey, "1"); else localStorage.removeItem(lsKey); } catch { /* приватний режим */ }
      setProfileReady(ok);
    });
    return () => { alive = false; };
  }, [adminUser, vendor, ws]);
  // Deep-link з push-сповіщення (?date=&time=&uid=&bookingId=) — одразу відкриваємо розклад на потрібній даті
  const [jumpTarget, setJumpTarget] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    const date = p.get("date");
    if (!date) return null;
    return { date, time: p.get("time") || null, uid: p.get("uid") || null, bookingId: p.get("bookingId") || null };
  });
  // Deep-link з пушу "Новий клієнт" (?uid=... без date) — одразу відкриваємо картку клієнта
  const [studentJump, setStudentJump] = useState(() => {
    if (jumpTarget) return null;
    const p = new URLSearchParams(window.location.search);
    const uid = p.get("uid");
    if (!uid) return null;
    return { uid, openHistory: false, ts: Date.now() };
  });
  const [tab,        setTab]      = useState(() => {
    const t0 = jumpTarget ? "schedule" : new URLSearchParams(window.location.search).has("feedback") ? "settings" : studentJump ? "students" : (localStorage.getItem("admin_tab") || "schedule");
    return ws && !MASTER_TABS.includes(t0) ? "schedule" : t0; // майстер салону не відкриває чужих розділів
  });
  const [displayedTab, mosaicPhase] = useMosaicSwitch(tab, 0.5);
  const [uiScale, setUiScaleState] = useState(readUiScale);
  useEffect(() => {
    const on = (e) => setUiScaleState(e.detail || readUiScale());
    window.addEventListener(UI_SCALE_EVENT, on);
    return () => window.removeEventListener(UI_SCALE_EVENT, on);
  }, []);
  useEffect(() => {
    if (!adminUser) return; // спершу вхід: після нього посилання ще має спрацювати
    const p = new URLSearchParams(window.location.search);
    if (p.has("date") || p.has("uid") || p.has("feedback")) window.history.replaceState(null, "", window.location.pathname);
  }, [adminUser]);
  // Push «Відповідь на ваше звернення» (?feedback=1) → налаштування, вкладка «Профіль»
  const feedbackUnread = useFeedbackReplies(vendor ? null : adminUser?.uid).filter(r => !r.read).length;
  const [tabVisits,  setTabVisits]= useState({});
  const [openInfos,  setOpenInfos]= useState({});
  const [settings,   setSettings] = useState(DEFAULT_SETTINGS);
  setCurrency(settings.currency); // валюта цін майстра — до рендеру дочірніх компонентів

  // Межі розкладу (workStart/workEnd) беремо з тижневого шаблону: найраніший початок і найпізніший кінець увімкнених днів
  useEffect(() => {
    const on = (settings.weekSchedule || []).filter(d => d && d.enabled && d.start != null && d.end != null);
    if (!on.length) return;
    const workStart = Math.floor(Math.min(...on.map(d => d.start)) + 1e-6);
    const workEnd = Math.ceil(Math.max(...on.map(d => d.end)) - 1e-6);
    if (workStart !== settings.workStart || workEnd !== settings.workEnd) setSettings(s => ({ ...s, workStart, workEnd }));
  }, [settings.weekSchedule]); // eslint-disable-line react-hooks/exhaustive-deps
  setTags(settings.tags); // живий список міток для всіх вкладок (Налаштування → Мітки)
  useEffect(() => { rememberSalonInvite(); rememberWorkspaceInvite(); }, []); // запрошення в салон з посилання (?salon_invite=…)
  useEffect(() => { startTerms(settings.direction); }, [settings.direction]); // слова напрямку (Налаштування → Профіль)
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [bookings,   setBookings] = useState(INITIAL_BOOKINGS);
  const [chatUnread,    setChatUnread]    = useState(0);
  // Розділено на дві частини — записи-події (bookings) і нові реєстрації
  // клієнтів (users) — бо це два незалежні onValue-слухачі, і кожен рахує
  // свою частину бейджа окремо, а бейдж — їхня сума.
  const [journalUnreadBookings, setJournalUnreadBookings] = useState(0);
  const [journalUnreadStudents, setJournalUnreadStudents] = useState(0);
  const journalUnread = journalUnreadBookings + journalUnreadStudents;

  // Системна «назад» = крок назад по вкладках (а не вихід із застосунку): кожен перехід кладе запис в історію
  const tabRef = React.useRef(tab); tabRef.current = tab;
  const tabStackRef = React.useRef([]);
  const switchTab = (t, fromPop) => {
    if (fromPop !== true) {
      if (t === tabRef.current) return;
      tabStackRef.current.push(tabRef.current);
      window.history.pushState({ ui4Tab: tabStackRef.current.length }, "");
    }
    tabRef.current = t;
    setTab(t);
    localStorage.setItem("admin_tab", t);
    setTabVisits(v => ({...v, [t]: (v[t]||0) + 1}));
    setOpenInfos({});
    if (t === 'chats') {
      setChatUnread(0);
      if ('clearAppBadge' in navigator) navigator.clearAppBadge();
    }
    if (t === 'journal') { setJournalUnreadBookings(0); setJournalUnreadStudents(0); }
  };
  useEffect(() => {
    const onPop = (e) => {
      const depth = e.state && e.state.ui4Tab ? e.state.ui4Tab : 0;
      if (depth < tabStackRef.current.length) { // це крок назад по вкладках, а не закриття вікна
        const prev = tabStackRef.current[depth];
        tabStackRef.current.length = depth;
        switchTab(prev, true);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  });

  // Профіль/Історія з модалки запису → відкрити картку клієнта на вкладці "Клієнти"
  const onViewStudent = (uid, openHistory) => {
    if (!uid) return;
    setStudentJump({ uid, openHistory: !!openHistory, ts: Date.now() });
    switchTab("students");
  };
  const toggleInfo = key => setOpenInfos(s => ({...s, [key]: !s[key]}));

  // Initialize journal read timestamp on first ever app load
  useEffect(() => {
    if (!localStorage.getItem("journal_read_at")) {
      localStorage.setItem("journal_read_at", Date.now().toString());
    }
  }, []);

  // Tab navigation via custom event (from child components)
  useEffect(() => {
    const nav = e => switchTab(e.detail);
    window.addEventListener("id4drive-nav", nav);
    return () => window.removeEventListener("id4drive-nav", nav);
  }, []);

  // Network version check — bypasses SW cache. On mismatch, fully reset the
  // service worker + caches so a stuck client can never get wedged on old code.
  useEffect(() => {
    const hardReset = async () => {
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.filter(r => new URL(r.scope).pathname.startsWith(import.meta.env.BASE_URL)).map(r => r.unregister()));
        }
        if (window.caches) {
          const keys = await caches.keys();
          // Клієнтський застосунок живе на тому ж домені — його кеш не чіпаємо
          await Promise.all(keys.filter(k => k.includes(import.meta.env.BASE_URL)).map(k => caches.delete(k)));
        }
      } catch { /* ignore */ }
      window.location.reload();
    };
    const check = async () => {
      try {
        const res = await fetch(import.meta.env.BASE_URL + 'version.json?t=' + Date.now(), { cache: 'no-store' });
        const { version } = await res.json();
        if (version && version !== APP_VERSION) {
          const flag = 'vreset_' + version;
          if (sessionStorage.getItem(flag)) return; // guard against reload loops
          sessionStorage.setItem(flag, '1');
          hardReset();
        }
      } catch { /* ignore */ }
    };
    const t0 = setTimeout(check, 10 * 1000);
    const id = setInterval(check, 60 * 1000);
    return () => { clearTimeout(t0); clearInterval(id); };
  }, []);

  // Subscribe to unread chat count from chatMeta (тред «Салон») + chatMeta_m (треди з майстрами)
  useEffect(() => {
    if (!adminUser || vendor) return;
    let salon = 0, masters = 0;
    const apply = () => {
      const total = salon + masters;
      setChatUnread(total);
      if (total > 0 && 'setAppBadge' in navigator) navigator.setAppBadge(total);
      else if ('clearAppBadge' in navigator) navigator.clearAppBadge();
    };
    const unsub = watchChatMeta(data => {
      salon = Object.values(data).reduce((s, m) => s + (m?.unreadForAdmin || 0), 0);
      apply();
    });
    const unsubM = watchChatMetaM(data => {
      masters = Object.values(data).reduce((s, m) => s + (m?.unreadForAdmin || 0), 0);
      apply();
    }, () => {});
    return () => { unsub(); unsubM(); };
  }, [adminUser]);

  // Clear badge when app comes into focus
  useEffect(() => {
    const onFocus = () => {
      if (tab === 'chats' && 'clearAppBadge' in navigator) navigator.clearAppBadge();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [tab]);

  // Register FCM token on login and every time tab becomes visible (handles token rotation)
  useEffect(() => {
    if (!adminUser || vendor) return;
    registerAdminFCM().catch(() => {});
    const onVisible = () => {
      if (document.visibilityState === "visible") registerAdminFCM().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [adminUser]);

  // Натиснули на push, а вікно вже відкрите: сторінкою керує інший service worker, тож він просить перейти сам застосунок
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined;
    const onMsg = (e) => {
      const url = e.data?.type === "dp-open" && typeof e.data.url === "string" ? e.data.url : "";
      if (url.startsWith(window.location.origin + import.meta.env.BASE_URL)) window.location.assign(url);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);

  // Show foreground push notifications (when admin tab is open)
  useEffect(() => {
    if (!adminUser || vendor) return;
    return onAdminForegroundMessage((payload) => {
      // Data-only push — див. firebase-messaging-sw.js чому без "notification"
      const title = payload.data?.title || "Juno";
      const body  = payload.data?.body  || "";
      const isAlarm = payload.data?.alarm === "1";
      if (Notification.permission === "granted" && "serviceWorker" in navigator) {
        // Показує service worker сповіщень: лише він обробляє натискання (перехід до запису)
        navigator.serviceWorker.getRegistrations().then(rs => rs.find(r => (r.active?.scriptURL || "").includes("firebase-messaging-sw")) || navigator.serviceWorker.ready).then(reg => {
          reg.showNotification(title, {
            body,
            icon: import.meta.env.BASE_URL + "icon-192.png",
            badge: import.meta.env.BASE_URL + "badge-dp.png",
            tag: "admin-" + Date.now(),
            requireInteraction: true,
            vibrate: isAlarm ? [400, 200, 400, 200, 400, 200, 400] : undefined,
            data: payload.data || {},
          });
        });
      }
    });
  }, [adminUser]);

  // Sync services from admin_data/services → settings.services (source of truth for colors)
  useEffect(() => {
    if (!adminUser || vendor) return;
    return onValue(iRef( "admin_data/services"), snap => {
      const arr = snap.val();
      // Порожній список теж застосовуємо: готових послуг більше немає, майстер може видалити всі
      setSettings(s => ({ ...s, services: Array.isArray(arr) ? arr : [] }));
    });
  }, [adminUser]);

  // Load settings from Firebase on login
  useEffect(() => {
    if (!adminUser || vendor) { setSettingsLoaded(false); return; }
    let alive = true;
    getRetry(iRef('admin_settings'), () => alive).then(snap => {
      if (!alive || !snap) return; // не завантажили — нічого й не зберігаємо
      const d = snap.val();
      syncedRef.current = d || {};
      if (d) {
        const { services: _ignoredServices, ...dRest } = d;
        setSettings(s => ({
          ...s,
          ...dRest,
          snapMin: d.interval ?? d.snapMin ?? s.snapMin,
          profile: d.profile ? { ...s.profile, ...d.profile } : s.profile,
          // services come exclusively from admin_data/services listener — do not overwrite here
          categories:  Array.isArray(d.categories)  ? d.categories  : s.categories,
          weekends:    Array.isArray(d.weekends)     ? d.weekends    : s.weekends,
          navTabs: Array.isArray(d.navTabs)
          ? (d.navCustom || d.navTabs.includes('journal') ? d.navTabs : (() => {
              const arr = [...d.navTabs];
              const idx = arr.indexOf('schedule');
              arr.splice(idx >= 0 ? idx + 1 : 0, 0, 'journal');
              return arr;
            })())
          : s.navTabs,
          autoReminders: Array.isArray(d.autoReminders) ? d.autoReminders : s.autoReminders,
          weekSchedule:  Array.isArray(d.weekSchedule)  ? d.weekSchedule  : s.weekSchedule,
          dateOverrides: Array.isArray(d.dateOverrides)  ? d.dateOverrides.filter(o => o?.date) : s.dateOverrides,
        }));
      }
      if (!d || d.workStart === undefined) setSettings(s => ({ ...s, ...CLEAN_START_SETTINGS, timeZone: s.timeZone || deviceTz() })); // новий акаунт — пояс телефону майстра
      setSettingsLoaded(true);
    }).catch(e => console.error('admin_settings', e));
    return () => { alive = false; };
  }, [adminUser]);

  // Sync all settings to Firebase (guarded until load completes to avoid overwriting with defaults)
  const settingsSyncTimer = React.useRef(null);
  // Що вже лежить у базі: пишемо лише змінені поля. Інакше другий пристрій зі старою копією затирав би новий графік чи пакети
  const syncedRef = React.useRef({});
  useEffect(() => {
    if (!adminUser || vendor || !settingsLoaded || ws || window.__junoDeleting) return; // майстер салону не пише налаштування власника
    clearTimeout(settingsSyncTimer.current);
    settingsSyncTimer.current = setTimeout(() => {
      if (window.__junoDeleting) return; // акаунт видаляється — порожні дані назад не пишемо
      const all = {
        slotGenDays:     settings.slotGenDays     ?? 30,
        surcharges:      settings.surcharges      ?? [],
        tileStyle:       settings.tileStyle       ?? null,
        tileColor:       settings.tileColor       ?? null,
        showVisitNo:     settings.showVisitNo     ?? null,
        amHideEmpty:     settings.amHideEmpty     ?? null,
        slotMinH:        settings.slotMinH        ?? null,
        slotSmart:       settings.slotSmart       ?? null,
        slotShortName:   settings.slotShortName   ?? null,
        slotPeek:        settings.slotPeek        ?? null,
        currency:        settings.currency        ?? "UAH",
        ...(settings.timeZone ? { timeZone: settings.timeZone } : {}), // не вибрано — сервер рахує за Києвом
        lunchEnabled:    settings.lunchEnabled    ?? true,
        lunchStart:      settings.lunchStart      ?? 12,
        lunchEnd:        settings.lunchEnd        ?? 13,
        workStart:       settings.workStart       ?? 9,
        workEnd:         settings.workEnd         ?? 18,
        interval:        settings.snapMin         ?? 30,
        snapMin:         settings.snapMin         ?? 30,
        slotCreateStep:  settings.slotCreateStep  ?? 30,
        queueAutoFifo:   settings.queueAutoFifo   ?? true,
        queueBroadcast:  settings.queueBroadcast  ?? false,
        queueManual:     settings.queueManual     ?? false,
        weekSchedule:    settings.weekSchedule    ?? null,
        dateOverrides:   settings.dateOverrides   ?? [],
        services:        settings.services        ?? [],
        categories:      settings.categories      ?? [],
        // profile НЕ синкаємо звідси: id4drive-settings.jsx веде власну
        // локальну копію admin_settings/profile і зберігає її напряму. Ця
        // гілка тримає лише один раз завантажений (застарілий) знімок —
        // якщо писати його сюди, будь-яка непов'язана зміна налаштувань
        // (розклад, години тощо) відкочує щойно збережений профіль назад.
        weekends:        settings.weekends        ?? [],
        daysShown:       settings.daysShown       ?? 3,
        hourHeightPx:    settings.hourHeightPx    ?? 60,
        autoHourHeight:  settings.autoHourHeight   ?? false,
        pendingEnabled:  settings.pendingEnabled  ?? false,
        studentCanReschedule: settings.studentCanReschedule ?? true,
        studentCanCancel:     settings.studentCanCancel     ?? true,
        bookCutoffHours:      settings.bookCutoffHours      ?? 2,
        calendarOpenDays:     settings.calendarOpenDays     ?? 30,
        schoolCalendarOpenDays: settings.schoolCalendarOpenDays ?? 14,
        stickyTime:      settings.stickyTime      ?? "both",
        notifLocation:   settings.notifLocation   ?? "topbar",
        navTabs:         settings.navTabs         ?? [],
        navPrimary:      settings.navPrimary      ?? null,
        navCustom:       settings.navCustom       ?? null,
        navPlus:         settings.navPlus         ?? null,
        navAccent:       settings.navAccent       ?? null,
        autoReminders:   settings.autoReminders   ?? [],
        autoWelcome:     settings.autoWelcome,
        autoConfirm:     settings.autoConfirm,
        autoCancel:      settings.autoCancel,
        autoQueueOffer:  settings.autoQueueOffer,
        language:        settings.language        ?? "uk",
        theme:           settings.theme           ?? "dark",
        customBlocks:    settings.customBlocks    ?? [],
        showCompleteBtn:      settings.showCompleteBtn      ?? true,
        showSlotTimes:        settings.showSlotTimes        ?? true,
        autoStudentColors:    settings.autoStudentColors    ?? true,
        stickyTimeEnabled:    settings.stickyTimeEnabled    ?? false,
        minBookingIntervalDays: settings.minBookingIntervalDays ?? 0,
        tags: settings.tags ?? null,
        direction: settings.direction ?? "universal",
        intake: settings.intake ?? null,
        packages: settings.packages ?? null,
        salonSlug: settings.salonSlug ?? null,
        slotFreedPushEnabled: settings.slotFreedPushEnabled ?? true,
        lockPastBookings: settings.lockPastBookings ?? false,
        showHelpBtn: settings.showHelpBtn ?? true,
        calStyle: settings.calStyle ?? "neon",
        calBg: settings.calBg ?? "fog",
        calClip: settings.calClip ?? true,
        autoSlots: settings.autoSlots ?? false,
        // Передоплата: клієнт бачить кнопку оплати за посиланням майстра; сервер ставить payStatus/payDueAt новим записам
        prepayEnabled: !!(settings.prepayEnabled && /^https:\/\/\S{4,}$/.test(settings.prepayLink || "")),
        prepayLink: /^https:\/\/\S{4,}$/.test(settings.prepayLink || "") ? settings.prepayLink : null,
      };
      const norm = v => (v == null || (Array.isArray(v) && !v.length) ? "" : JSON.stringify(v));
      const before = syncedRef.current;
      const diff = Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== undefined && norm(v) !== norm(before[k])));
      if (!Object.keys(diff).length) return;
      syncedRef.current = { ...before, ...diff };
      update(iRef( 'admin_settings'), diff).catch(() => { // не записалось — спробуємо з наступною зміною
        Object.keys(diff).forEach(k => { if (syncedRef.current[k] === diff[k]) syncedRef.current = { ...syncedRef.current, [k]: before[k] }; });
      });
    }, 800);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, adminUser, settingsLoaded]);

  // ── Салон: склад майстрів і активний календар ──────────────────────────────────────────
  // Власник перемикає календарі майстрів; кожен має свій корінь слотів (timeslots_m/{id}), записи — з masterId.
  // «Один майстер» (accountType solo) цього блоку не торкається: masterId = власник, фільтр не діє.
  const ownerIid = ws?.iid || adminUser?.uid || null;
  const salonOn = !!ws || isSalon(settings);
  const [staffAll, setStaffList] = useState([]);
  const [pickedMaster, setPickedMaster] = useState(ALL_MASTERS); // власник салону відкриває огляд «Усі»
  // Капсула підсвічується одразу, а важкий перемонтаж календаря майстра йде фоном (не блокує тап на слабких телефонах)
  const [pickedUi, setPickedUi] = useState(ALL_MASTERS);
  const pickMaster = (id) => { setPickedUi(id); startTransition(() => setPickedMaster(id)); };
  useEffect(() => {
    if (!adminUser?.uid || vendor || !salonOn) return undefined;
    return onValue(iRef("staff"), snap => setStaffList(normStaff(snap.val(), ownerIid)), () => {});
  }, [adminUser, vendor, salonOn, ownerIid]);
  const staffList = salonOn ? staffAll : [];
  // Публічний список майстрів для сторінки запису клієнта (клієнти склад не читають): власник дзеркалить у instructors/{iid}/masters
  const lastMastersRef = React.useRef("");
  useEffect(() => {
    if (ws || !adminUser?.uid || vendor || !salonOn || staffAll.length === 0) return;
    const pub = Object.fromEntries(staffAll.map(m => [m.id, { name: m.name, color: m.color, owner: m.owner }]));
    const key = JSON.stringify(pub);
    if (key === lastMastersRef.current) return;
    lastMastersRef.current = key;
    set(iRef("masters"), pub).catch(() => { lastMastersRef.current = ""; });
  }, [ws, adminUser, vendor, salonOn, staffAll]);
  // Клієнти майстрів (masterClients/{майстер}/{клієнт}) — за ним правила БД пускають майстра в чат із його клієнтами.
  // Основне джерело — Cloud Function при записі; тут власник дописує й старі записи (лише додає, нічого не видаляє).
  const mirroredClientsRef = React.useRef(new Set());
  useEffect(() => {
    if (ws || !adminUser?.uid || vendor || !salonOn) return;
    const upd = {};
    bookings.forEach(b => {
      const mid = b.masterId, uid = b.userId;
      if (!mid || mid === ownerIid || !uid || uid === "personal" || uid === "admin" || b.status === "personal") return;
      const k = `${mid}/${uid}`;
      if (mirroredClientsRef.current.has(k)) return;
      upd[`masterClients/${k}`] = true;
    });
    const keys = Object.keys(upd);
    if (!keys.length) return;
    keys.forEach(k => mirroredClientsRef.current.add(k.slice("masterClients/".length)));
    update(iRef(""), upd).catch(() => keys.forEach(k => mirroredClientsRef.current.delete(k.slice("masterClients/".length))));
  }, [ws, adminUser, vendor, salonOn, bookings, ownerIid]);
  const masterId = ws ? adminUser.uid : (salonOn && pickedMaster && staffList.some(m => m.id === pickedMaster) ? pickedMaster : ownerIid);
  const canAll = useFeature("allMasters"); // без огляду «Усі» в тарифі власник бачить свій календар, а не замок
  const allMode = canAll && salonOn && !ws && staffList.length > 1 && pickedMaster === ALL_MASTERS; // огляд усіх майстрів (лише перегляд)
  setMasterTokenUid(ws ? adminUser?.uid : null);
  setActiveMaster(masterId); // до дочірніх компонентів, щоб їхні ефекти одразу читали слоти потрібного майстра
  // Власні графік і ціни майстра (master_settings/{id}) — лише для календаря цього майстра
  const [masterMs, setMasterMs] = useState(null);
  const msTarget = salonOn && masterId !== ownerIid ? masterId : null;
  useEffect(() => {
    if (!msTarget || !adminUser?.uid) return undefined;
    return onValue(iRef(`master_settings/${msTarget}`), snap => setMasterMs({ id: msTarget, v: snap.val() }), () => {});
  }, [msTarget, adminUser?.uid]);
  const scheduleSettings = React.useMemo(
    () => (msTarget && masterMs?.id === msTarget && masterMs.v ? applyMasterSettings(settings, masterMs.v) : settings),
    [settings, msTarget, masterMs]);
  // Перехід з push: відкриваємо календар того майстра, чий запис (власник міг бути в огляді «Усі» чи в іншого майстра)
  const jumpMid = React.useMemo(() => {
    if (!jumpTarget || !salonOn || ws || !(jumpTarget.uid || jumpTarget.bookingId)) return masterId;
    const b = bookings.find(x => (!jumpTarget.uid || x.userId === jumpTarget.uid) && (jumpTarget.bookingId ? x.id === jumpTarget.bookingId || x._fbKey === jumpTarget.bookingId
      : x.date === jumpTarget.date && (!jumpTarget.time || x.time === jumpTarget.time)));
    return b ? masterOf(b, ownerIid) : bookings.length ? ownerIid : null; // null — записи ще вантажаться
  }, [jumpTarget, salonOn, ws, bookings, masterId, ownerIid]);
  useEffect(() => {
    if (jumpTarget && jumpMid && (allMode || jumpMid !== masterId) && tab === "schedule") pickMaster(jumpMid);
  }, [jumpTarget, jumpMid, allMode, masterId, tab]);
  // «+» і «Записати» в огляді «Усі»: форма живе в календарі — відкриваємо календар власника, він підхопить запит
  useEffect(() => {
    if (!allMode || tab !== "schedule") return undefined;
    const fresh = t => t && Date.now() - t < 4000;
    const go = () => { if (fresh(window.__junoPendingNew) || fresh(window.__junoPendingPersonal)) pickMaster(ownerIid); };
    go();
    window.addEventListener("juno:newBooking", go);
    window.addEventListener("juno:newPersonal", go);
    return () => { window.removeEventListener("juno:newBooking", go); window.removeEventListener("juno:newPersonal", go); };
  }, [allMode, tab, ownerIid]);
  // Майстер салону бачить лише розклад, клієнтів і свій профіль
  const navSettings = ws ? { ...settings, navTabs: MASTER_TABS, navPrimary: null, navPlus: null, navAccent: null } : settings;
  const inMasterScope = b => !salonOn || masterOf(b, ownerIid) === masterId;
  const scheduleBookings = salonOn ? bookings.filter(inMasterScope) : bookings;
  // Розклад бачить лише записи свого майстра, тож його setBookings не має «видаляти» чужі: зливаємо результат із рештою,
  // а нові записи позначаємо masterId (для власника — без поля).
  const scheduleSetBookings = fn => {
    if (!salonOn) return handleSetBookings(fn); // handleSetBookings оголошено нижче — викликається лише пізніше
    return handleSetBookings(prev => {
      const mine = prev.filter(inMasterScope);
      const nextMine = typeof fn === "function" ? fn(mine) : fn;
      const known = new Set(prev.map(b => b.id));
      const tagged = nextMine.map(b => (known.has(b.id) || masterId === ownerIid ? b : { ...b, masterId }));
      return [...tagged, ...prev.filter(b => !inMasterScope(b))];
    });
  };

  // Load bookings from Firebase
  const processBookingsSnap = React.useCallback((data) => {
    const all = [];
    Object.entries(data || {}).forEach(([uid, userBkgs]) => {
      if (!userBkgs || typeof userBkgs !== 'object') return;
      Object.entries(userBkgs).forEach(([key, raw]) => {
        // «Биті» записи (дата/час не рядком тощо) пропускаємо — інакше один такий запис ламає весь екран
        if (!raw || typeof raw !== 'object' || raw.status === 'cancelled') return;
        if ((raw.date != null && typeof raw.date !== 'string') || (raw.time != null && typeof raw.time !== 'string')) return;
        const b = { ...raw };
        for (const f of ['studentName', 'phone', 'studentNote', 'serviceName', 'serviceType', 'packageName']) {
          if (b[f] != null && typeof b[f] !== 'string') b[f] = typeof b[f] === 'number' ? String(b[f]) : undefined;
        }
        all.push({
          ...b,
          id:        b.id || key,
          _fbKey:    key,
          userId:    uid,
          day:       dateToDayIdx(b.date),
          startMin:  b.startMin ?? (parseInt((b.time||"0:0").split(":")[0])*60 + parseInt((b.time||"0:0").split(":")[1])),
          durMin:    b.durMin   ?? (b.durationHours ? Math.round(b.durationHours*60) : 60),
          name:      b.studentName || b.name || "Без імені",
          type:      b.serviceType || b.type || "private",
        });
      });
    });
    const allIds = new Set(all.map(fb => fb.id));
    setBookings(prev => {
      const prevMap = new Map(prev.map(b => [b.id, b]));
      return all
        .filter(fb => !pendingDeletesRef.current.has(fb.id))
        .map(fb =>
          (moveSaveTimers.current[fb.id] || activeDragIds.current.has(fb.id))
            ? (prevMap.get(fb.id) || fb)
            : fb
        )
        .concat(
          prev.filter(b =>
            !allIds.has(b.id) &&
            !pendingDeletesRef.current.has(b.id) &&
            b.status !== 'cancelled' &&
            (moveSaveTimers.current[b.id] || activeDragIds.current.has(b.id))
          )
        );
    });
  }, []);

  // Застосунок відкритий через північ: day («через скільки днів від сьогодні») рахується при завантаженні й застаріває —
  // записи стояли б під чужою датою, а перенесення записалось би на інший день. Перераховуємо від дати запису;
  // під час перетягування чи незбереженого перенесення чекаємо наступної перевірки.
  useEffect(() => {
    let last = dayIdxToDate(0);
    const check = () => {
      const now = dayIdxToDate(0);
      if (now === last || activeDragIds.current.size > 0 || Object.keys(moveSaveTimers.current).length > 0) return;
      const shift = dateToDayIdx(last); // −1, якщо минула одна північ
      last = now;
      setBookings(bs => bs.map(b => b.date ? { ...b, day: dateToDayIdx(b.date) } : Number.isInteger(b.day) ? { ...b, day: b.day + shift } : b));
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    const id = setInterval(check, 5000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", check); };
  }, []);

  useEffect(() => {
    if (!adminUser || vendor) {
      Object.values(moveSaveTimers.current).forEach(clearTimeout);
      moveSaveTimers.current = {};
      return;
    }
    return watchBookings(data => {
      processBookingsSnap(data);
      const readAt = parseInt(localStorage.getItem("journal_read_at") || "0", 10);
      if (readAt && data) {
        let cnt = 0;
        Object.values(data).forEach(u => { if (u) Object.values(u).forEach(b => {
          if (!b || b.type === "personal" || b.type === "vip-slot") return;
          if (b.createdAt     && b.createdAt     > readAt) cnt++;
          if (b.cancelledAt   && b.cancelledAt   > readAt && b.cancelledBy !== "reschedule") cnt++;
          if (b.rescheduledAt && b.rescheduledAt > readAt) cnt++;
        }); });
        setJournalUnreadBookings(cnt);
      }
    });
  }, [adminUser, processBookingsSnap]);

  // Нові реєстрації клієнтів — окремий лічильник бейджа "Журнал", щоб адмін
  // одразу бачив, коли прийшла нова людина (не поточний клієнт, а саме
  // новий запис у users з createdAt пізніше за останній перегляд журналу).
  useEffect(() => {
    if (!adminUser || vendor) return;
    return onValue(iRef( "users"), snap => {
      const data = snap.val();
      setClientTerms(data); // свої ціни та знижки клієнтів — для ціни при перенесенні й у новому записі
      const readAt = parseInt(localStorage.getItem("journal_read_at") || "0", 10);
      if (!readAt || !data) return;
      let cnt = 0;
      Object.values(data).forEach(u => {
        const ts = u?.profile?.createdAt || u?.createdAt;
        if (ts && ts > readAt) cnt++;
      });
      setJournalUnreadStudents(cnt);
    });
  }, [adminUser]);

  // Debounce map for move/resize saves (avoids Firebase write on every pointermove)
  const moveSaveTimers = React.useRef({});
  // Original positions captured at drag start — used for slot restoration
  const moveOriginals = React.useRef({});
  // Tracks bookings currently being dragged/resized (set at onPointerDown, before first save timer)
  const activeDragIds = React.useRef(new Set());
  // Map of existing Firebase timeslot nodes: { dateStr: Set<"HH:MM"> }
  const slotExistsRef = React.useRef({});
  // Map of open slot data (including surcharge): { dateStr: { "HH:MM": { surcharge, ... } } }
  const openSlotsRef = React.useRef({});
const pendingDeletesRef = React.useRef(new Set());

  const handleSetBookings = fn => {
    setBookings(prev => {
      const next = typeof fn === "function" ? fn(prev) : fn;
      const prevMap = new Map(prev.map(b => [b.id, b]));
      const nextIds  = new Set(next.map(b => b.id));
      const bookingPatches = new Map(); // id → partial fields to merge after forEach

      // Під час drag пропускаємо всю Firebase-логіку крім debounce-таймера позиції.
      // Це запобігає випадковим delete/create операціям під час кожного pointermove.
      const dragging = activeDragIds.current.size > 0;
      const bookingDateOf = (x) => Number.isInteger(x.day) ? dayIdxToDate(x.day) : x.date;
      // Аудит: хто і коли змінив слот — пишемо в сам слот для дебагу
      // (видно, чому слот став доступним/недоступним).
      const auditBy = adminUser?.uid || "admin";

      // Перебираємо 30-хв кроки від фактичного startMin (а не від початку години),
      // щоб слоти з отриманим зі сторони клієнта зсувом (напр. запис о :30)
      // теж коректно блокувались/звільнялись — так само, як markSlotsUnavailable/
      // cancelBooking роблять у клієнтському застосунку.
      // acc !== null → пишемо в спільний об'єкт (атомарний запис разом з бронюванням),
      // інакше робимо самостійний update.
      // bufferMin — перерва після запису: блокуємо лише наявні слоти сітки, не закриті майстром
      const blockSlots = (date, startMin, durMin, onlyExisting = false, acc = null, bufferMin = 0) => {
        if (!date) return;
        const existsForDate = slotExistsRef.current[date];
        const endMin = startMin + durMin;
        const upd = acc || {};
        const now = Date.now();
        for (let cur = startMin; cur < endMin + (bufferMin > 0 ? bufferMin : 0); cur += 30) {
          const h = String(Math.floor(cur / 60)).padStart(2, "0");
          const m = String(cur % 60).padStart(2, "0");
          if (cur >= endMin && (!existsForDate?.has(`${h}:${m}`) || openSlotsRef.current[date]?.[`${h}:${m}`]?.adminBlocked)) continue;
          // При переносі (onlyExisting) позначаємо зайнятими лише вже згенеровані
          // слоти — не створюємо нові вузли в днях без розкладу, інакше
          // перетягування «спавнить» вільні слоти в чужих днях.
          if (onlyExisting && !existsForDate?.has(`${h}:${m}`)) continue;
          const key = `${slotRoot()}/${date}/slot${h}${m}`;
          // Вузол, якого нема в сітці дня, створюється лише під запис —
          // позначаємо phantom, щоб при звільненні видалити, а не оживити.
          if (!existsForDate?.has(`${h}:${m}`)) upd[`${key}/phantom`] = true;
          upd[`${key}/available`] = false;
          upd[`${key}/time`] = `${h}:${m}`;
          upd[`${key}/bookedBy`] = null; // слот займає майстер: чужий bookedBy (клієнта) не лишаємо
          upd[`${key}/lastChangedBy`] = auditBy;
          upd[`${key}/lastChangedAt`] = now;
        }
        if (!acc && Object.keys(upd).length) update(iRef(), upd).catch(() => {});
      };

      const freeSlots = (date, startMin, durMin, acc = null, bufferMin = 0) => {
        if (!date) return;
        const existsForDate = slotExistsRef.current[date];
        const endMin = startMin + durMin;
        const upd = acc || {};
        const now = Date.now();
        for (let i = 0, cur = startMin; cur < endMin + (bufferMin > 0 ? bufferMin : 0); cur += 30, i += 30) {
          const slotEnd = cur + 30;
          // Не звільняємо інтервал, який все ще перекриває інший активний запис
          // (інакше слот, поділений між двома записами, помилково став би вільним).
          // Перерва іншого запису теж тримає слот зайнятим.
          // Лише записи ЦЬОГО календаря: у салоні в кожного майстра свої слоти, тож запис іншого майстра
          // на той самий час не повинен тримати слот зайнятим.
          const stillTaken = next.some(x =>
            x.status !== "cancelled" && bookingDateOf(x) === date && masterOf(x, ownerIid) === masterId &&
            x.startMin < slotEnd && x.startMin + x.durMin + bufferOf(x) > cur);
          if (stillTaken) continue;
          const h = String(Math.floor(cur / 60)).padStart(2, "0");
          const m = String(cur % 60).padStart(2, "0");
          // Перерва після запису: відкриваємо лише справжні слоти сітки, не закриті майстром; нічого не видаляємо
          if (cur >= endMin && (!existsForDate?.has(`${h}:${m}`) || openSlotsRef.current[date]?.[`${h}:${m}`]?.adminBlocked)) continue;
          const key = `${slotRoot()}/${date}/slot${h}${m}`;
          // Слот, що належить сітці дня (:00 та :30 — обидва канонічні),
          // відновлюємо available:true. Вузол поза сіткою (phantom, створений
          // лише на час бронювання) — видаляємо повністю, щоб не спавнились
          // випадкові вільні слоти.
          if (existsForDate?.has(`${h}:${m}`)) {
            upd[`${key}/available`] = true;
            upd[`${key}/bookedBy`] = null; // правила БД: власник зайнятого слота (клієнт) знімається
            upd[`${key}/lastChangedBy`] = auditBy;
            upd[`${key}/lastChangedAt`] = now;
          } else {
            upd[key] = null;
          }
        }
        if (!acc && Object.keys(upd).length) update(iRef(), upd).catch(() => {});
      };

      // 1. Deleted bookings — runs even during drag (drag updates never remove bookings from next)
      prev.forEach(b => {
        if (!nextIds.has(b.id) && b.userId && b.id) {
          // Cancel pending drag-save so doSaveMove won't fire for a deleted booking
          clearTimeout(moveSaveTimers.current[b.id]);
          delete moveSaveTimers.current[b.id];
          // Free original slot (before any drag) if booking was moved before deletion
          const orig = moveOriginals.current[b.id];
          if (orig && orig.date) freeSlots(orig.date, orig.startMin, orig.durMin, null, bufferOf(b));
          delete moveOriginals.current[b.id];
          pendingDeletesRef.current.add(b.id);
          freeSlots(b.date, b.startMin, b.durMin, null, bufferOf(b));
          Promise.resolve().then(() => {
            const fbKey = b._fbKey || b.id;
            const now = Date.now();
            if (b.type === "personal") { // особиста подія зникає повністю — «скасований» уламок потрапив би в журнал
              remove(iRef( `bookings/${b.userId}/${fbKey}`)).catch(() => {}).finally(() => setTimeout(() => pendingDeletesRef.current.delete(b.id), 3000));
              return;
            }
            const p = update(iRef( `bookings/${b.userId}/${fbKey}`), { status:'cancelled', cancelledAt:now, cancelledBy:'admin' }).catch(() =>
              remove(iRef( `bookings/${b.userId}/${fbKey}`))
            );
            // Скасувати не вдалось (режим читання, немає доступу) — повертаємо картку в розклад
            p.catch(() => { pendingDeletesRef.current.delete(b.id); setBookings(bs => bs.some(x => x.id === b.id) ? bs : [...bs, b]); });
            watchBooking("cancel", "Скасування запису", p, b.userId, [fbKey], isCancelledCheck, `${b.date || ""} ${b.time || ""}`);
            p.catch(() => {}).finally(() => setTimeout(() => pendingDeletesRef.current.delete(b.id), 3000));
          });
        }
      });

      next.forEach(b => {
        const p = prevMap.get(b.id);

        if (!dragging) {
          // 2. New admin-created bookings (no userId) → save under admin UID + block timeslots
          if (!p && !b.userId && b.id && adminUser) {
            const hh = String(Math.floor(b.startMin / 60)).padStart(2, "0");
            const mm = String(b.startMin % 60).padStart(2, "0");
            const date = dayIdxToDate(b.day);
            const pNew = update(iRef( `bookings/${adminUser.uid}/${b.id}`), {
              ...b,
              userId: adminUser.uid,
              date,
              time: `${hh}:${mm}`,
              durationHours: b.durMin / 60,
            });
            pNew.catch(() => {});
            watchBooking("create", "Новий запис", pNew, adminUser.uid, [b.id], isAtCheck(date, `${hh}:${mm}`), `${date} ${hh}:${mm}`);
            blockSlots(date, b.startMin, b.durMin, false, null, bufferOf(b));
            bookingPatches.set(b.id, { userId: adminUser.uid, date });
            return;
          }
        }

        if (!b.userId || !b.id || !p) return;

        if (!dragging) {
          // 3. Status change → save immediately
          if (p.status !== b.status) {
            const patch = { status: b.status };
            if (b.status === 'cancelled') {
              patch.cancelledBy = 'admin';
              patch.cancelledAt = Date.now();
              freeSlots(b.date, b.startMin, b.durMin, null, bufferOf(b));
              Promise.resolve().then(() => setBookings(bs => bs.filter(x => x.id !== b.id)));
            }
            const pSt = update(iRef( `bookings/${b.userId}/${b._fbKey || b.id}`), patch);
            pSt.catch(() => {});
            if (b.status === 'cancelled') watchBooking("cancel", "Скасування запису", pSt, b.userId, [b._fbKey || b.id], isCancelledCheck, `${b.date || ""}`);
            else watchBooking("status", `Зміна статусу: ${b.status}`, pSt, b.userId, [b._fbKey || b.id], (v) => !v ? "запису немає" : v.status === b.status || `статус ${v.status}`);
            return;
          }
        }

        // 4. Move/resize → debounce (працює і під час drag, і після)
        if (p.startMin !== b.startMin || p.durMin !== b.durMin || p.day !== b.day) {
          // Capture original position only once (first detection), before any intermediate frames
          if (!moveSaveTimers.current[b.id]) {
            moveOriginals.current[b.id] = { startMin: p.startMin, durMin: p.durMin, day: p.day, date: p.date };
          }
          clearTimeout(moveSaveTimers.current[b.id]);
          const doSaveMove = () => {
            // Defer write until drag is fully released (activeDragIds cleared after 700ms)
            if (activeDragIds.current.has(b.id)) {
              moveSaveTimers.current[b.id] = setTimeout(doSaveMove, 800);
              return;
            }
            const hh = String(Math.floor(b.startMin / 60)).padStart(2, "0");
            const mm = String(b.startMin % 60).padStart(2, "0");
            const newDate = dayIdxToDate(b.day);
            const orig = moveOriginals.current[b.id];
            if (orig && orig.day === b.day && orig.startMin === b.startMin && orig.durMin === b.durMin) { // повернули на місце — писати нічого
              delete moveSaveTimers.current[b.id];
              delete moveOriginals.current[b.id];
              return;
            }
            // Recalculate surcharge for the new slot position
            const newSlotsForDate = openSlotsRef.current[newDate] || {};
            const newFixed = Number(newSlotsForDate[`${hh}:${mm}`]?.fixedPrice) || 0; // фіксована ціна слота замінює тариф і надбавку
            const newSurcharge = newFixed ? 0 : rangeSurcharge((m) => newSlotsForDate[`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`], b.startMin, b.durMin);
            // Допуслуги запису: ціна пакетного запису = лише допуслуги
            const ax = bookingAddonTotals(b);
            // Атомарність: звільнення старих слотів + блокування нових + оновлення
            // запису одним update(). Якщо Firebase відхилить — не запишеться нічого,
            // тож не буде стану «слот вільний, але запис уже там» чи навпаки.
            // Стару дату беремо з orig.day (надійний абсолютний індекс), а не з
            // orig.date — поле date під час drag не оновлюється і при повторному
            // перетягуванні залишається застарілим, через що звільнявся не той день.
            const upd = {};
            const origDate = orig ? dayIdxToDate(orig.day) : null;
            if (orig && origDate && (origDate !== newDate || orig.startMin !== b.startMin || orig.durMin !== b.durMin)) {
              freeSlots(origDate, orig.startMin, orig.durMin, upd, bufferOf(b));
            }
            blockSlots(newDate, b.startMin, b.durMin, true, upd, bufferOf(b));
            const bp = `bookings/${b.userId}/${b._fbKey || b.id}`;
            upd[`${bp}/startMin`]      = b.startMin;
            upd[`${bp}/durMin`]        = b.durMin;
            upd[`${bp}/durationHours`] = b.durMin / 60;
            upd[`${bp}/day`]           = b.day;
            upd[`${bp}/date`]          = newDate;
            upd[`${bp}/time`]          = `${hh}:${mm}`;
            upd[`${bp}/rescheduledAt`] = Date.now();
            // Завжди перераховуємо ціну під нову позицію (навіть якщо price
            // раніше не зберігався) і надбавку саме нового слоту (0, якщо
            // новий слот без надбавки, — стара надбавка не має «прилипати»).
            // Тариф на НОВУ дату (з nextPrice), індивідуальна ціна/знижка клієнта — src/pricing.js
            // scheduleSettings — послуги з цінами цього майстра, termsOf — чинні умови клієнта
            const newPrice = (b.packageId && !b.packageError) ? ax.price : newFixed ? newFixed + ax.price
              : tariffPrice({ ...b, ...termsOf(b.userId) }, scheduleSettings.services, newDate, newSurcharge);
            upd[`${bp}/price`] = newPrice;
            upd[`${bp}/surcharge`] = newSurcharge || null;
            const pMove = update(iRef(), upd);
            watchBooking("move", "Перенесення запису", pMove, b.userId, [b._fbKey || b.id], isAtCheck(newDate, `${hh}:${mm}`), `${origDate || "?"} → ${newDate} ${hh}:${mm}`);
            pMove.then(() => {
              // Мержимо нову ціну/надбавку в локальний стан одразу — не чекаючи
              // наступного onValue з Firebase (без цього UI показував старе,
              // поки сторінку не перезавантажиш).
              setBookings(bs => bs.map(x => x.id === b.id
                ? { ...x, price: newPrice, surcharge: newSurcharge || null, ...(x.day === b.day && x.startMin === b.startMin ? { date: newDate, time: `${hh}:${mm}` } : {}) }
                : x));
            }).catch(() => {
              // Відкат: атомарний запис не пройшов, тож у Firebase нічого не
              // змінилось. Повертаємо картку на старе місце, щоб UI не розходився з БД.
              if (orig) {
                setBookings(bs => bs.map(x => x.id === b.id
                  ? { ...x, startMin: orig.startMin, durMin: orig.durMin, day: orig.day, date: dayIdxToDate(orig.day) }
                  : x));
              }
              console.warn("[move] save failed — reverted booking", b.id);
            }).finally(() => {
              delete moveSaveTimers.current[b.id];
              delete moveOriginals.current[b.id];
            });
          };
          moveSaveTimers.current[b.id] = setTimeout(doSaveMove, 50);
        }
      });

      return bookingPatches.size > 0
        ? next.map(b => { const p = bookingPatches.get(b.id); return p ? { ...b, ...p } : b; })
        : next;
    });
  };

  const lang = settings.language || 'uk';
  useEffect(() => { setGlobalLang(lang); }, [lang]);

  const theme = getTheme(settings.theme);
  const fogOn = displayedTab !== "schedule"; // «Туман» на всіх вкладках, крім «Записи»
  const css = makeCSS(theme);

  if (adminUser === undefined) return null;
  if (adminUser === null) return <LoginScreen/>;
  if (vendor) return <SuperAdminScreen/>;
  if (profileReady === null) return null;
  if (profileReady === false && joinToken) {
    return <JoinSalonScreen token={joinToken} onDone={joined => { setJoinToken(""); onWs(joined); }} onCancel={() => { forgetWorkspaceInvite(); setJoinToken(""); }}/>;
  }
  if (profileReady === false) {
    return <InstructorSetupScreen onDone={(profile, accountType) => {
      setSettings(s => ({ ...s, accountType, profile: { ...s.profile, ...profile } }));
      setProfileReady(true);
    }}/>;
  }
  return (
    <ThemeContext.Provider value={fogOn ? FOG_STYLE.theme : theme}>
    <LangContext.Provider value={lang}>
    <>
      <style>{css}</style>
      <PasskeyOffer/>
      {joinToken && !ws && profileReady && (
        <Modal open size="sm" title="Запрошення в салон" onClose={() => { forgetWorkspaceInvite(); setJoinToken(""); }}
          footer={<><Btn variant="ghost" onClick={() => { forgetWorkspaceInvite(); setJoinToken(""); }}>Закрити</Btn><Btn onClick={() => signOut(auth).catch(() => {})}>Вийти з акаунта</Btn></>}>
          <Hint tone="warn">У вас уже є свій акаунт майстра. Щоб працювати в салоні, вийдіть і ввійдіть з іншою поштою за цим самим посиланням.</Hint>
        </Modal>
      )}
      {fogOn && <div style={{position:"fixed", inset:0, zIndex:0, pointerEvents:"none", background:FOG_STYLE.wrap}}/>}
      {!fogOn && (
        <div style={{
          position:"fixed", inset:0, zIndex:0, pointerEvents:"none",
          background: FOG_STYLE.wrap, // фон розкладу «Туман»
        }}/>
      )}
      {/* position:fixed+inset:0 замість height:100dvh: в Android Chrome із системною панеллю навігації
          100dvh сягає під неї, а fixed-елементи (панель розділів «Налаштувань») — ні; навбар «з'їжджав» вниз. */}
      <div id="app-shell" data-tab={displayedTab} style={{
        position:"fixed", inset:0, background:"transparent",color:fogOn ? FOG_STYLE.theme.TEXT : theme.TEXT,
        fontFamily:fogOn ? "Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,system-ui,sans-serif" : "ui-sans-serif,-apple-system,BlinkMacSystemFont,system-ui,sans-serif",
        display:"flex",flexDirection:"column",
        zIndex:1,
      }}>
        {/* Основна колонка: на ПК (≥1024px) поруч із бічним меню, на телефоні — над нижньою панеллю (index.css) */}
        <div id="app-main" style={{flex:1, minHeight:0, minWidth:0, display:"flex", flexDirection:"column"}}>
        <TopBar tab={tab} onChange={switchTab} settings={navSettings} setSettings={setSettings} allCount={allMode ? staffList.length : 0}/>
        <FogScope><LicenseBanner state={licState} canPay={!ws}/></FogScope>
        <div className="tab-anim" key={`${displayedTab}-${tabVisits[displayedTab]||0}`} style={{
          position:"relative",
          flex:1, minHeight:0,
          overflowY: displayedTab==="schedule" ? "hidden" : "auto",
          overflowX: "hidden", // 1–2px виступу всередині не мають давати горизонтальну смугу над нижньою панеллю
          padding: displayedTab==="schedule" ? "0 3px 11px" : "14px 14px 14px",
          display: displayedTab==="schedule" ? "flex" : "block",
          flexDirection:"column",
          background: "transparent",
        }}>
          {salonOn && !ws && staffList.length > 1 && displayedTab === "schedule" && !allMode && <FogScope><MasterTabs staff={staffList} active={pickedUi !== pickedMaster ? pickedUi : (allMode ? ALL_MASTERS : masterId)} onPick={pickMaster} showAll={canAll}/></FogScope>}
          <div style={displayedTab==="schedule" ? {display:"contents"} : {zoom: uiScaleZoom(uiScale)}}>
          <Suspense fallback={<Loader/>}>
            <div className={displayedTab==="schedule" ? "view-fill" : "pc-wrap"}>
            <ViewRenderer allMode={allMode} staffList={staffList} onPickMaster={pickMaster} ws={ws} onWs={onWs} masterKey={masterId} scheduleSettings={scheduleSettings} scheduleBookings={scheduleBookings} scheduleSetBookings={scheduleSetBookings} tab={displayedTab} settings={settings} setSettings={setSettings} bookings={bookings} setBookings={handleSetBookings} openInfos={openInfos} toggleInfo={toggleInfo} activeDragIds={activeDragIds} navTo={switchTab} slotExistsRef={slotExistsRef} openSlotsRef={openSlotsRef} jumpTarget={jumpMid === masterId ? jumpTarget : null} setJumpTarget={setJumpTarget} onViewStudent={onViewStudent} studentJump={studentJump} onStudentJumpHandled={()=>setStudentJump(null)}/>
            </div>
          </Suspense>
          </div>
          <MosaicOverlay phase={mosaicPhase} tileColor={fogOn ? FOG_STYLE.theme.BG : theme.BG} speed={0.5}/>
        </div>
        </div>
        <BottomNav active={tab} onChange={switchTab} settings={navSettings} ws={!!ws} chatUnread={chatUnread} journalUnread={journalUnread} feedbackUnread={feedbackUnread}/>
      </div>
      {needRefresh && (
        <div className={`update-banner${isUpdating ? ' update-banner--loading' : ''}`} onClick={updateServiceWorker}>
          {isUpdating
            ? <><span className="update-spinner" /> Оновлення...</>
            : <>Доступне оновлення — натисніть, щоб оновити</>
          }
        </div>
      )}
      {settingsLoaded && settings.autoSlots && adminUser && !vendor && !ws && !salonOn && <Suspense fallback={null}><AutoSlots settings={settings} bookings={bookings}/></Suspense>}
      {/* Салон: автовідкриття слотів для активного майстра за його графіком (власник — на вкладці майстра, майстер — у своєму календарі) */}
      {/* Салон, режим «Усі»: автовідкриття для кожного майстра за його графіком (без дублів — одна пара autoSlotsDone_m на майстра) */}
      {settingsLoaded && settings.autoSlots && adminUser && !vendor && !ws && salonOn && allMode && staffList.map(m => <AllModeAutoSlots key={m.id} master={m} ownerIid={ownerIid} settings={settings} bookings={bookings}/>)}
      {settingsLoaded && settings.autoSlots && adminUser && !vendor && salonOn && !allMode && (!msTarget || masterMs?.id === msTarget) && <Suspense fallback={null}><AutoSlots key={masterId} settings={scheduleSettings} bookings={scheduleBookings}/></Suspense>}
      <InstallBanner theme={FOG_STYLE.theme}/>
    </>
    </LangContext.Provider>
    </ThemeContext.Provider>
  );
}
