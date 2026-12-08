// Вікна розкладу (блокування, меню слота, VIP-слот, особиста подія…) — винесено з ScheduleView.jsx без змін логіки.
// Кожне вікно отримує стан і дії розкладу через пропси; тема вікон — «Туман» (FOG_STYLE).
import { useContext } from "react";
import { hoursText, minutesText, durClock } from "../../units.js";
import { MetalIcon } from "../../MetalIcon";
import { update } from "firebase/database";
import { iRef, slotRoot } from "../../firebase";
import { ThemeContext, GOLD } from "../../theme.js";
import { useFX } from "../../ui";
import { FOG_STYLE } from "../../uiStyles";
import { cur as curSym, money } from "../../currency";
import { getDayInfo, fmtTime, fmtDur } from "./shared.jsx";

// Модалка блокування часу
export function BlockModal({ blockModal, blockModalClosing, setBlockModal, setBlockModalClosing, setBookings }) {
  const { glow, ink, shade } = useFX();
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => {
      const _closeBlock = () => setBlockModalClosing(true);
      return (
        <>
          <style>{`
            @keyframes _bl-up{from{transform:translateY(100%)}to{transform:translateY(0)}}
            @keyframes _bl-down{from{transform:translateY(0);opacity:1}to{transform:translateY(100%);opacity:0}}
            @keyframes _bl-bg-in{from{opacity:0}to{opacity:1}}
            @keyframes _bl-bg-out{from{opacity:1}to{opacity:0}}
          `}</style>
          <div onClick={blockModalClosing ? undefined : _closeBlock} style={{
            position:"fixed",inset:0,zIndex:200,background:shade(0.55),
            display:"flex",alignItems:"flex-end",justifyContent:"center",
            backdropFilter:"blur(8px)",
            animation: blockModalClosing ? `_bl-bg-out 0.26s ease-in forwards` : `_bl-bg-in 0.2s ease-out`,
          }}>
            <div onClick={e=>e.stopPropagation()}
              onAnimationEnd={blockModalClosing ? ()=>{ setBlockModalClosing(false); setBlockModal(null); } : undefined}
              style={{
                position:"relative",
                width:"100%",background:BG_DEEP,
                borderRadius:"24px 24px 0 0",
                boxShadow:`0 -2px 0 ${glow(0.08)}, 0 -16px 60px ${shade(0.8)}`,
                display:"flex",flexDirection:"column",overflow:"hidden",
                pointerEvents: blockModalClosing ? "none" : undefined,
                animation: blockModalClosing ? `_bl-down 0.26s ease-in forwards` : `_bl-up 0.38s cubic-bezier(0.34,1.56,0.64,1)`,
              }}>
              <button aria-label="Закрити" onClick={_closeBlock} style={{
                position:"absolute", top:10, right:12, zIndex:5,
                width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
                background:"none", color:"#ef4444",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:13, fontWeight:800, lineHeight:1,
              }}><MetalIcon name="cross" size={32}/></button>
              {/* Hero */}
              <div style={{
                padding:"14px 16px 18px",
                background:`repeating-linear-gradient(45deg,${STRIPE_A},${STRIPE_A} 8px,${STRIPE_B} 8px,${STRIPE_B} 16px)`,
                position:"relative",
              }}>
                <div style={{width:38,height:4,borderRadius:2,background:`${ink(0.1)}`,margin:"0 auto 14px"}}/>
                <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8,padding:"0 36px",textAlign:"center"}}>
                  <div style={{
                    width:50,height:50,borderRadius:25,flexShrink:0,
                    background:`${ink(0.06)}`,border:`1.5px solid ${ink(0.1)}`,
                    display:"flex",alignItems:"center",justifyContent:"center",
                  }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={ink(0.35)} strokeWidth="2" strokeLinecap="round">
                      <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                  </div>
                  <div>
                    <div style={{fontSize:18,fontWeight:900,color:`${ink(0.5)}`,letterSpacing:-0.4}}>Заблоковано</div>
                    <div style={{fontSize:12,color:`${ink(0.25)}`,marginTop:3}}>
                      {getDayInfo(blockModal.day).fullLabel} · {fmtTime(blockModal.startMin)} · {fmtDur(blockModal.durMin)}
                    </div>
                  </div>
                </div>
              </div>
              {/* Buttons */}
              <div className="modal-footer" style={{padding:"14px 16px 28px",gap:10}}>
                <button onClick={_closeBlock} style={{
                  padding:"14px 8px",borderRadius:18,border:"none",cursor:"pointer",fontFamily:"inherit",
                  background:`linear-gradient(135deg,${SURF_HI},${SURFACE})`,
                  color:DIM,fontSize:14,fontWeight:800,boxShadow:SO,
                }}>Закрити</button>
                <button onClick={()=>{
                  setBookings(bs=>bs.filter(x=>x.id!==blockModal.id));
                  _closeBlock();
                }} style={{
                  padding:"14px 8px",borderRadius:18,border:"none",cursor:"pointer",fontFamily:"inherit",
                  background:`linear-gradient(160deg,${GREEN},#4ade80)`,
                  color:"#fff",fontSize:14,fontWeight:800,
                  boxShadow:`0 6px 20px ${GREEN}55`,
                }}>Розблокувати</button>
              </div>
            </div>
          </div>
        </>
      );
    };
  return view(FOG_STYLE.theme);
}

// Меню «+» на порожньому місці
export function AddSlotMenu({ addSlotPos, setAddSlotPos }) {

  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => (
      <div onClick={()=>setAddSlotPos(null)} style={{position:"fixed",inset:0,zIndex:150}}>
        <div onClick={e=>e.stopPropagation()} style={{
          position:"absolute",
          top: Math.max(60, Math.min(addSlotPos.clientY - 50, window.innerHeight - 110)),
          left: Math.max(10, Math.min(addSlotPos.clientX - 10, window.innerWidth - 180)),
          width:168, maxWidth:"calc(100vw - 24px)",
          background:`linear-gradient(135deg,${SURFACE},${BG_DEEP})`,
          borderRadius:14, padding:"10px 12px",
          boxShadow:"0 8px 32px rgba(0,0,0,0.65),inset 1px 1px 0 rgba(255,255,255,0.08)",
          border:`1px solid ${BORDER}`
        }}>
          <div style={{fontSize:18,fontWeight:900,color:TEXT,marginBottom:8,letterSpacing:0.5}}>
            {fmtTime(addSlotPos.startMin)}
          </div>
          <button onClick={()=>{
            const hh = String(Math.floor(addSlotPos.startMin/60)).padStart(2,'0');
            const mm = String(addSlotPos.startMin%60).padStart(2,'0');
            update(iRef( `${slotRoot()}/${addSlotPos.dateStr}/slot${hh}${mm}`), {
              available: true, time: `${hh}:${mm}`, lunchOverride: true // ручне відкриття: клієнт не ховає слот фільтром обіду/шаблону
            }).catch(()=>{});
            setAddSlotPos(null);
          }} style={{
            width:"100%",padding:"9px 12px",borderRadius:10,border:"none",cursor:"pointer",
            background:`linear-gradient(165deg,rgba(99,211,120,0.9),rgba(34,197,94,0.85))`,
            color:"#fff",fontSize:12,fontWeight:800,
            boxShadow:`0 4px 12px rgba(99,211,120,0.35)`,
          }}>+ Вільний слот</button>
        </div>
      </div>
    );
  return view(FOG_STYLE.theme);
}

// Бульбашка вибору: запис / особиста подія
export function BubbleMenu({ absDayToDateStr, bubbleData, setBubbleData, setFormData, setPersonalEventData }) {
  const { glow, shade } = useFX();
  const { DIM: TEXT_DIM } = useContext(ThemeContext);
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => (
      <div onClick={()=>setBubbleData(null)} style={{position:"fixed",inset:"0 0 80px 0",zIndex:100}}>
        <div onClick={e=>e.stopPropagation()} style={{
          position:"absolute",
          top: Math.max(60, Math.min(bubbleData.clientY - 50, window.innerHeight - 120)),
          left: Math.max(10, Math.min(bubbleData.clientX - 10, window.innerWidth - 180)),
          width:168, maxWidth:"calc(100vw - 24px)",
          background:`linear-gradient(135deg,${SURFACE},${BG_DEEP})`,
          borderRadius:14, padding:"10px 12px",
          boxShadow:`0 8px 32px ${shade(0.65)},inset 1px 1px 0 ${glow(0.08)}`,
          border:`1px solid ${BORDER}`
        }}>
          <div style={{fontSize:18,fontWeight:900,color:TEXT,marginBottom:8,letterSpacing:0.5}}>
            {fmtTime(bubbleData.startMin)}
            <span style={{fontSize:10,fontWeight:600,color:TEXT_DIM,marginLeft:6}}>
              {getDayInfo(bubbleData.day).label} {getDayInfo(bubbleData.day).num}
            </span>
          </div>
          <button onClick={()=>{setFormData({...bubbleData, fromSlot:true});setBubbleData(null);}} style={{
            width:"100%",padding:"9px 12px",borderRadius:10,border:"none",cursor:"pointer",
            background:`linear-gradient(165deg,#f59e0b,#d97706)`,
            color:"#fff",fontSize:12,fontWeight:800,
            boxShadow:`0 4px 12px rgba(245,158,11,0.4)`,
          }}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="user" size={20}/>Записати клієнта</span></button>
          <button onClick={()=>{
            const sh = String(Math.floor(bubbleData.startMin/60)).padStart(2,'0');
            const sn = String(bubbleData.startMin%60).padStart(2,'0');
            setPersonalEventData({ dateStr: bubbleData.dateStr || absDayToDateStr(bubbleData.day), time: `${sh}:${sn}` });
            setBubbleData(null);
          }} style={{
            marginTop:8, width:"100%",padding:"9px 12px",borderRadius:10,cursor:"pointer",
            background:"rgba(45,212,191,0.12)",
            color:"#2dd4bf",fontSize:12,fontWeight:800,
            border:"1px solid rgba(45,212,191,0.3)",
          }}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="pushpin" size={20}/>Особиста подія</span></button>
        </div>
      </div>
    );
  return view(FOG_STYLE.theme);
}

// Меню довгого тапу по дню
export function LongTapMenu({ longTapMenu, ltmClosing, ltmScatter, overlayOpenedAtRef, setFormData, setLongTapMenu, setLtmClosing, setLtmScatter, setPersonalEventData, toggleDayBlocked }) {
  const { glow, ink, shade } = useFX();
  const { DIM: TEXT_DIM } = useContext(ThemeContext);
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => {
      const _menu = longTapMenu || {};
      const _closeLtm = () => setLtmClosing(true);
      const _scatterLtm = (cb) => {
        setLtmScatter(true);
        setTimeout(() => { setLtmScatter(false); setLongTapMenu(null); if(cb) cb(); }, 400);
      };
      const _ltmD = _menu.dateStr ? new Date(_menu.dateStr + "T12:00:00") : new Date();
      const _ltmLabel = _ltmD.toLocaleDateString("uk", { weekday:"long", day:"numeric", month:"long" });
      const _anyClose = ltmClosing || ltmScatter;
      return (
      <>
        <style>{`
          @keyframes _ltm-up{from{transform:translateY(100%)}to{transform:translateY(0)}}
          @keyframes _ltm-down{from{transform:translateY(0);opacity:1}to{transform:translateY(100%);opacity:0}}
          @keyframes _ltm-bg-in{from{opacity:0}to{opacity:1}}
          @keyframes _ltm-bg-out{from{opacity:1}to{opacity:0}}
          @keyframes _ltm-sc-sheet{from{opacity:1}to{opacity:0}}
          @keyframes _ltm-sc-l{from{transform:translate(0,0) rotate(0);opacity:1}to{transform:translate(-180px,70px) rotate(-22deg);opacity:0}}
          @keyframes _ltm-sc-c{from{transform:translate(0,0) scale(1);opacity:1}to{transform:translate(0,-90px) scale(0.3);opacity:0}}
          @keyframes _ltm-sc-r{from{transform:translate(0,0) rotate(0);opacity:1}to{transform:translate(180px,70px) rotate(22deg);opacity:0}}
          @keyframes _ltm-sc-chips{from{transform:translateY(0);opacity:1}to{transform:translateY(-50px);opacity:0}}
          .ltm-btns{display:flex;gap:10px}
          .ltm-btns>button{min-width:0}
          @media (max-width:379px){.ltm-btns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}}
        `}</style>
        <div onClick={_anyClose ? undefined : ()=>{ if (Date.now() - overlayOpenedAtRef.current < 700) return; _closeLtm(); }} style={{
          position:"fixed",inset:0,zIndex:200,
          background:`${shade(0.55)}`,
          backdropFilter:"blur(6px)", WebkitBackdropFilter:"blur(6px)",
          display:"flex",alignItems:"flex-end",
          animation: _anyClose ? `_ltm-bg-out 0.38s ease-in forwards` : `_ltm-bg-in 0.2s ease-out`,
        }}>
          <div onClick={e=>e.stopPropagation()}
            onAnimationEnd={ltmClosing ? ()=>{ setLtmClosing(false); setLongTapMenu(null); } : undefined}
            style={{
              position:"relative",
              width:"100%",
              // непрозорий фон: SURFACE у темній темі напівпрозорий, і розклад проступав крізь шторку
              background:`linear-gradient(180deg,${SURFACE},${BG_DEEP}),${BG_DEEP}`,
              borderRadius:"20px 20px 0 0",
              padding:"10px 16px 32px",
              maxHeight:"100dvh", overflowY:"auto", WebkitOverflowScrolling:"touch", overscrollBehavior:"contain", boxSizing:"border-box",
              boxShadow:`0 -8px 40px ${shade(0.6)},inset 0 1px 0 ${glow(0.08)}`,
              border:`1px solid ${BORDER}`,borderBottom:"none",
              pointerEvents: _anyClose ? "none" : undefined,
              animation: ltmClosing
                ? `_ltm-down 0.26s ease-in forwards`
                : ltmScatter
                  ? `_ltm-sc-sheet 0.38s ease-in forwards`
                  : `_ltm-up 0.38s cubic-bezier(0.34,1.56,0.64,1)`,
            }}>
            {!_anyClose && (
              <button aria-label="Закрити" onClick={_closeLtm} style={{
                position:"absolute", top:8, right:12, zIndex:5,
                width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
                background:"none", color:"#ef4444",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:13, fontWeight:800, lineHeight:1,
              }}><MetalIcon name="cross" size={32}/></button>
            )}
            {/* handle */}
            <div style={{width:36,height:4,borderRadius:2,background:ink(0.18),margin:"0 auto 14px"}}/>
            {/* header — time chips */}
            {!ltmClosing && <div style={{marginBottom:16,
              ...(ltmScatter ? {animation:`_ltm-sc-chips 0.25s ease-in forwards`} : {}),
            }}>
              <div style={{fontSize:12,color:TEXT_DIM,fontWeight:700,marginBottom:10,textAlign:"center",margin:"0 40px 10px"}}>{_ltmLabel}</div>
              <div style={{display:"flex",gap:4,alignItems:"stretch"}}>
                {[-60,-30,0,30,60].map(delta=>{
                  const _cm = _menu.startMin + delta;
                  if (_cm < 0 || _cm > 23*60+30) return null;
                  const _isActive = _cm === (_menu.selectedMin ?? _menu.startMin);
                  return (
                    <button key={delta} onClick={()=>setLongTapMenu(prev=>({...prev,selectedMin:_cm}))} style={{
                      flex:1,padding:"8px 2px",borderRadius:20,cursor:"pointer",fontFamily:"inherit",
                      background: _isActive ? ink(0.14) : "transparent",
                      color: _isActive ? TEXT : TEXT_DIM,
                      fontSize: _isActive ? 18 : 13,
                      fontWeight: _isActive ? 900 : 500,
                      letterSpacing: _isActive ? 0.3 : 0,
                      border: _isActive ? `1px solid ${ink(0.22)}` : `1px solid ${ink(0.07)}`,
                      transition: ltmScatter ? "none" : "all 0.15s",
                      textAlign:"center",
                    }}>
                      {fmtTime(_cm)}
                    </button>
                  );
                })}
              </div>
            </div>}
            {/* buttons row */}
            {!ltmClosing && <div className="ltm-btns">
              {/* "Вільний слот" доступна і на закритому дні — адмін може вручну
                  відкрити окремий слот, не відкриваючи весь день: клієнт бачить
                  слоти напряму з timeslots/{date} незалежно від статусу дня. */}
              <button onClick={()=>{
                  const _sm = _menu.selectedMin ?? _menu.startMin;
                  const _hh = String(Math.floor(_sm/60)).padStart(2,'0');
                  const _mm = String(_sm%60).padStart(2,'0');
                  // lunchOverride — сигнал клієнтському застосунку не ховати
                  // цей слот своїм окремим фільтром обідньої перерви (він
                  // фільтрує за часом незалежно від того, чи слот реально
                  // існує в базі) — адмін відкрив його вручну саме на цей час.
                  update(iRef( `${slotRoot()}/${_menu.dateStr}/slot${_hh}${_mm}`), { available: true, time: `${_hh}:${_mm}`, lunchOverride: true }).catch(()=>{});
                  _closeLtm();
                }} style={{
                  flex:1,padding:"16px 8px",borderRadius:16,cursor:"pointer",fontFamily:"inherit",
                  background:`linear-gradient(160deg,rgba(99,211,120,0.22),rgba(34,197,94,0.14))`,
                  color:GREEN,fontSize:12,fontWeight:800,
                  display:"flex",flexDirection:"column",alignItems:"center",gap:6,
                  border:`1px solid rgba(99,211,120,0.28)`,
                  ...(ltmScatter ? {animation:`_ltm-sc-l 0.32s ease-in forwards`} : {}),
                }}>
                  <span style={{display:"inline-flex"}}><MetalIcon name="clock" size={28}/></span>
                  Вільний слот
                </button>
              <button onClick={()=>{
                setPersonalEventData({ dateStr: _menu.dateStr, time: fmtTime(_menu.selectedMin ?? _menu.startMin) });
                _scatterLtm();
              }} style={{
                flex:1,padding:"16px 8px",borderRadius:16,cursor:"pointer",fontFamily:"inherit",
                background:"rgba(45,212,191,0.1)",
                color:"#2dd4bf",fontSize:12,fontWeight:800,
                display:"flex",flexDirection:"column",alignItems:"center",gap:6,
                border:"1px solid rgba(45,212,191,0.22)",
                ...(ltmScatter ? {animation:`_ltm-sc-c 0.28s ease-in forwards`} : {}),
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="pushpin" size={28}/></span>
                Особиста подія
              </button>
              <button onClick={()=>{
                const _sm = _menu.selectedMin ?? _menu.startMin;
                const today = new Date(); today.setHours(0,0,0,0);
                const dayOffset = Math.floor((new Date(_menu.dateStr + "T12:00:00") - today) / 86400000);
                setFormData({ day: Math.max(0, dayOffset), startMin: _sm, fromSlot: true });
                _scatterLtm();
              }} style={{
                flex:1,padding:"16px 8px",borderRadius:16,cursor:"pointer",fontFamily:"inherit",
                background:"rgba(99,102,241,0.1)",
                color:"#818cf8",fontSize:12,fontWeight:800,
                display:"flex",flexDirection:"column",alignItems:"center",gap:6,
                border:"1px solid rgba(99,102,241,0.22)",
                ...(ltmScatter ? {animation:`_ltm-sc-c 0.28s ease-in forwards`} : {}),
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="note" size={28}/></span>
                Додати запис
              </button>
              <button onClick={()=>{
                toggleDayBlocked(_menu.dateStr);
                _closeLtm();
              }} style={{
                flex:1,padding:"16px 8px",borderRadius:16,cursor:"pointer",fontFamily:"inherit",
                background:"rgba(239,68,68,0.09)",
                color:"#f87171",fontSize:12,fontWeight:800,
                display:"flex",flexDirection:"column",alignItems:"center",gap:6,
                border:"1px solid rgba(239,68,68,0.2)",
                ...(ltmScatter ? {animation:`_ltm-sc-r 0.32s ease-in forwards`} : {}),
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="lock" size={28}/></span>
                {_menu.isClosedDay ? "Відкрити" : "Закрити"} день
              </button>
            </div>}
          </div>
        </div>
      </>
      );
    };
  return view(FOG_STYLE.theme);
}

// Опції вільного слота (довгий тап)
export function SlotOptionsSheet({ applySlotOption, deleteSlot, fixedPriceEditing, fixedPriceInput, overlayOpenedAtRef, setBroadcastInit, setFixedPriceEditing, setFixedPriceInput, setFormData, setPersonalEventData, setSlotClosing, setSlotOptions, setSurchargeEditing, settings, slotClosing, slotOptions, surchargeEditing, toggleSlotFree }) {
  const { ink, shade } = useFX();
  const { DIM: TEXT_DIM, FAINT: TEXT_FAINT } = useContext(ThemeContext);
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => {
      const _so = slotOptions || {};
      const _closeSO = () => { setFixedPriceEditing(false); setSlotClosing(true); };
      const _soStartMin = _so.startTime
        ? (([h,m]) => h*60+m)(_so.startTime.split(":").map(Number))
        : 0;
      const _soSelMin = _so.selectedMin ?? _soStartMin;
      return (
      <>
        <style>{`
          @keyframes _so-up{from{transform:translateY(100%)}to{transform:translateY(0)}}
          @keyframes _so-down{from{transform:translateY(0);opacity:1}to{transform:translateY(100%);opacity:0}}
          @keyframes _so-bg-in{from{opacity:0}to{opacity:1}}
          @keyframes _so-bg-out{from{opacity:1}to{opacity:0}}
        `}</style>
        <div onClick={slotClosing ? undefined : ()=>{ if (Date.now() - overlayOpenedAtRef.current < 700) return; _closeSO(); }} style={{
          position:"fixed",inset:0,zIndex:200,
          background:`${shade(0.55)}`,
          display:"flex",alignItems:"flex-end",justifyContent:"center",
          backdropFilter:"blur(8px)",
          animation: slotClosing ? `_so-bg-out 0.26s ease-in forwards` : `_so-bg-in 0.2s ease-out`,
        }}>
          <div onClick={e=>e.stopPropagation()}
            onAnimationEnd={slotClosing ? ()=>{ setSlotClosing(false); setSlotOptions(null); } : undefined}
            style={{
              position:"relative",
              width:"100%",
              background:BG_DEEP,
              borderRadius:"24px 24px 0 0",
              boxShadow:`0 -2px 0 rgba(34,197,94,0.3), 0 -16px 60px ${shade(0.6)}`,
              maxHeight:"85vh",overflowY:"auto",
              WebkitOverflowScrolling:"touch",scrollbarWidth:"none",
              pointerEvents: slotClosing ? "none" : undefined,
              animation: slotClosing
                ? `_so-down 0.26s ease-in forwards`
                : `_so-up 0.38s cubic-bezier(0.34,1.56,0.64,1)`,
            }}>
            <button aria-label="Закрити" onClick={_closeSO} style={{
              position:"absolute", top:10, right:12, zIndex:5,
              width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
              background:"none", color:"#ef4444",
              display:"flex", alignItems:"center", justifyContent:"center",
              fontSize:13, fontWeight:800, lineHeight:1,
            }}><MetalIcon name="cross" size={32}/></button>
            {/* header (includes handle) */}
            <div style={{
              padding:"10px 18px 14px",
              background:"linear-gradient(145deg,rgba(34,197,94,0.12),rgba(22,163,74,0.05))",
              borderBottom:"1px solid rgba(34,197,94,0.15)",
              borderRadius:"24px 24px 0 0",
            }}>
              <div style={{width:36,height:4,borderRadius:2,background:"rgba(34,197,94,0.35)",margin:"0 auto 12px"}}/>
              <div style={{textAlign:"center",padding:"0 36px"}}>
              <div style={{fontSize:18,fontWeight:800,color:"#22c55e"}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="plusCircle" size={28}/>Вільний слот</span></div>
              <div style={{fontSize:12,color:TEXT_FAINT,marginTop:2}}>{_so.dateStr} · {fmtTime(_soSelMin)}</div>
              </div>
            </div>
            {/* time chips */}
            <div style={{padding:"12px 16px 4px"}}>
              <div style={{fontSize:11,color:TEXT_FAINT,fontWeight:600,marginBottom:8,textAlign:"center"}}>Оберіть час</div>
              <div style={{display:"flex",gap:4,alignItems:"center"}}>
                {[-60,-30,0,30,60].map(delta=>{
                  const _cm = _soStartMin + delta;
                  if (_cm < 0 || _cm > 23*60+59) return null;
                  const _isActive = _cm === _soSelMin;
                  return (
                    <button key={delta} onClick={()=>setSlotOptions(prev=>({...prev, selectedMin:_cm}))} style={{
                      flex:1,padding:"8px 2px",borderRadius:20,cursor:"pointer",fontFamily:"inherit",
                      background: _isActive ? ink(0.14) : "transparent",
                      color: _isActive ? TEXT : TEXT_DIM,
                      fontSize: _isActive ? 18 : 13,
                      fontWeight: _isActive ? 900 : 500,
                      border: _isActive ? `1px solid ${ink(0.22)}` : `1px solid ${ink(0.07)}`,
                      transition:"all 0.15s",
                      textAlign:"center",
                    }}>
                      {fmtTime(_cm)}
                    </button>
                  );
                })}
              </div>
            </div>
            {/* actions */}
            <div className="win-cols win-gap" style={{padding:"8px 10px 12px",gap:5}}>
              {/* Додати запис */}
              <button onClick={()=>{
                const today = new Date(); today.setHours(0,0,0,0);
                const slotDate = new Date(_so.dateStr + "T00:00:00");
                const day = Math.round((slotDate - today) / (1000 * 60 * 60 * 24));
                setFormData({ startMin: _soSelMin, day, fromSlot: true });
                setSlotOptions(null);
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(245,158,11,0.09)",borderRadius:14,
                color:"#f59e0b",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="user" size={26}/></span> Додати запис
              </button>
              {/* Особиста подія */}
              <button onClick={()=>{
                setPersonalEventData({ dateStr: _so.dateStr, time: fmtTime(_soSelMin), slot: _so.slot });
                setSlotOptions(null);
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(45,212,191,0.09)",borderRadius:14,
                color:"#2dd4bf",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="pushpin" size={26}/></span> Особиста подія
              </button>
              {/* Розіслати клієнтам */}
              <button onClick={()=>{
                setBroadcastInit({ date: _so.dateStr, slot: fmtTime(_soSelMin) });
                setSlotOptions(null);
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(129,140,248,0.09)",borderRadius:14,
                color:"#818cf8",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="mega" size={26}/></span> Розіслати клієнтам
              </button>
              {/* VIP слот */}
              <button onClick={()=>applySlotOption(_so.dateStr, fmtTime(_soSelMin), "vip")} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(192,132,252,0.09)",borderRadius:14,
                color:"#c084fc",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="crown" size={26}/></span> VIP слот
                {_so.slot?.vipOnly && <span style={{marginLeft:"auto",fontSize:11,color:"#c084fc",opacity:0.7}}>✓ активний</span>}
              </button>
              {/* Індивідуальний слот */}
              <button onClick={()=>applySlotOption(_so.dateStr, fmtTime(_soSelMin), "private")} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(234,179,8,0.09)",borderRadius:14,
                color:"#eab308",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="user" size={26}/></span> Індивідуальний слот
                {_so.slot?.privateOnly && <span style={{marginLeft:"auto",fontSize:11,color:"#eab308",opacity:0.7}}>✓ активний</span>}
              </button>
              {/* Фіксована ціна — повністю замінює тарифну ціну послуги для цього слота */}
              <button onClick={()=>{
                setFixedPriceInput(_so.slot?.fixedPrice != null ? String(_so.slot.fixedPrice) : "");
                setFixedPriceEditing(v=>!v);
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(74,222,128,0.09)",borderRadius:14,
                color:GREEN,fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="coin" size={26}/></span> Фіксована ціна
                {_so.slot?.fixedPrice != null && <span style={{marginLeft:"auto",fontSize:11,color:GREEN,opacity:0.8}}>{money(_so.slot.fixedPrice)}</span>}
              </button>
              {fixedPriceEditing && (
                <div style={{display:"flex",gap:8,padding:"2px 2px 6px"}}>
                  <input type="number" min={0} step={50} autoFocus value={fixedPriceInput}
                    onChange={e=>setFixedPriceInput(e.target.value)}
                    placeholder={`Сума, ${curSym()}`}
                    style={{flex:1,minWidth:0,width:0,padding:"10px 12px",borderRadius:10,border:`1px solid ${ink(0.12)}`,background:BG_DEEP,color:TEXT,fontSize:14,fontWeight:700,fontFamily:"inherit"}}/>
                  {_so.slot?.fixedPrice != null && (
                    <button onClick={()=>{ applySlotOption(_so.dateStr, fmtTime(_soSelMin), "fixedPrice_remove"); setFixedPriceEditing(false); }} style={{
                      flexShrink:0,padding:"10px 14px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",
                      background:"rgba(239,68,68,0.12)",color:"#f87171",fontSize:13,fontWeight:700,
                    }}>Скинути</button>
                  )}
                  <button onClick={()=>{
                    const n = Math.max(0, parseInt(fixedPriceInput, 10) || 0);
                    if (!fixedPriceInput || n <= 0) return;
                    applySlotOption(_so.dateStr, fmtTime(_soSelMin), { fixedPrice: n });
                    setFixedPriceEditing(false);
                  }} style={{
                    flexShrink:0,padding:"10px 16px",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"inherit",
                    background:GREEN,color:"#062910",fontSize:13,fontWeight:800,
                  }}>Застосувати</button>
                </div>
              )}
              {/* Надбавка — фіксована сума з налаштувань (Settings → Надбавки) */}
              <button onClick={()=>setSurchargeEditing(v=>!v)} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(245,158,11,0.09)",borderRadius:14,
                color:GOLD,fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="bolt" size={26}/></span> Надбавка
                {_so.slot?.surcharge ? <span style={{marginLeft:"auto",fontSize:11,color:GOLD,opacity:0.8}}>+{money(_so.slot.surcharge)}</span> : null}
              </button>
              {surchargeEditing && (
                <div style={{display:"flex",gap:6,padding:"2px 2px 6px"}}>
                  {(settings.surcharges || []).map(amt=>{
                    const _isActive = _so.slot?.surcharge === amt;
                    return (
                      <button key={amt} onClick={()=>{ applySlotOption(_so.dateStr, fmtTime(_soSelMin), amt); setSurchargeEditing(false); }} style={{
                        flex:1,padding:"9px 4px",borderRadius:20,cursor:"pointer",fontFamily:"inherit",
                        background: _isActive ? "rgba(245,158,11,0.22)" : "transparent",
                        color: _isActive ? "#f59e0b" : GOLD,
                        fontSize:14,fontWeight:700,
                        border: _isActive ? `1px solid rgba(245,158,11,0.5)` : `1px solid ${ink(0.1)}`,
                        textAlign:"center",
                      }}>+{money(amt)}</button>
                    );
                  })}
                  {_so.slot?.surcharge != null && (
                    <button aria-label="Прибрати надбавку" onClick={()=>{ applySlotOption(_so.dateStr, fmtTime(_soSelMin), "surcharge_remove"); setSurchargeEditing(false); }} style={{
                      padding:"9px 12px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit",
                      background:"rgba(239,68,68,0.12)",color:"#f87171",fontSize:13,fontWeight:700,
                    }}>×</button>
                  )}
                </div>
              )}
              {/* Заблокувати / Розблокувати слот */}
              <button onClick={()=>{
                toggleSlotFree(_so.dateStr, fmtTime(_soSelMin), _so.slot);
                _closeSO();
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background: _so.slot?.adminBlocked ? "rgba(34,197,94,0.09)" : "rgba(239,68,68,0.09)",
                borderRadius:14,
                color: _so.slot?.adminBlocked ? GREEN : "#f87171",
                fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}>{<MetalIcon name="ban" size={26}/>}</span>
                {_so.slot?.adminBlocked ? "Розблокувати слот" : "Заблокувати слот"}
              </button>
              {/* Видалити слот повністю */}
              <button onClick={()=>{
                deleteSlot(_so.dateStr, fmtTime(_soSelMin));
                _closeSO();
              }} style={{
                width:"100%",padding:"13px 14px",border:"none",cursor:"pointer",
                background:"rgba(239,68,68,0.09)",borderRadius:14,
                color:"#f87171",fontSize:15,fontWeight:700,
                display:"flex",alignItems:"center",gap:10,
              }}>
                <span style={{display:"inline-flex"}}><MetalIcon name="trash" size={26}/></span> Видалити слот
              </button>
            </div>
            {/* Скинути — тільки якщо є що скидати */}
            {(_so.slot?.vipOnly || _so.slot?.privateOnly || _so.slot?.surcharge || _so.slot?.fixedPrice) && (
              <div style={{padding:"4px 16px 32px"}}>
                <button onClick={()=>applySlotOption(_so.dateStr, fmtTime(_soSelMin), "reset")} style={{
                  width:"100%",padding:"12px 0 0",border:"none",cursor:"pointer",
                  background:"none",color:TEXT_FAINT,fontSize:13,fontWeight:600,
                }}>Скинути</button>
              </div>
            )}
          </div>
        </div>
      </>
      );
    };
  return view(FOG_STYLE.theme);
}

// VIP-слот
export function VipSlotModal({ absDayToDateStr, setVipSlotModal, setVipSlotModalClosing, vipSlotModal, vipSlotModalClosing }) {
  const { ink, shade } = useFX();
  const { SO: SHADOW_OUT, SURF_HI: SURFACE_HI, DIM: TEXT_DIM, FAINT: TEXT_FAINT } = useContext(ThemeContext);
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => {
      const _closeVip = () => setVipSlotModalClosing(true);
      return (
        <>
          <style>{`
            @keyframes _vip-up{from{transform:translateY(100%)}to{transform:translateY(0)}}
            @keyframes _vip-down{from{transform:translateY(0);opacity:1}to{transform:translateY(100%);opacity:0}}
            @keyframes _vip-bg-in{from{opacity:0}to{opacity:1}}
            @keyframes _vip-bg-out{from{opacity:1}to{opacity:0}}
          `}</style>
          <div onClick={vipSlotModalClosing ? undefined : _closeVip} style={{
            position:"fixed",inset:0,zIndex:200,background:shade(0.55),
            display:"flex",alignItems:"flex-end",justifyContent:"center",
            backdropFilter:"blur(8px)",
            animation: vipSlotModalClosing ? `_vip-bg-out 0.26s ease-in forwards` : `_vip-bg-in 0.2s ease-out`,
          }}>
            <div onClick={e=>e.stopPropagation()}
              onAnimationEnd={vipSlotModalClosing ? ()=>{ setVipSlotModalClosing(false); setVipSlotModal(null); } : undefined}
              style={{
                position:"relative",
                width:"100%",background:BG_DEEP,
                borderRadius:"24px 24px 0 0",
                boxShadow:`0 -2px 0 rgba(168,85,247,0.4), 0 -16px 60px ${shade(0.8)}`,
                display:"flex",flexDirection:"column",overflow:"hidden",
                pointerEvents: vipSlotModalClosing ? "none" : undefined,
                animation: vipSlotModalClosing ? `_vip-down 0.26s ease-in forwards` : `_vip-up 0.38s cubic-bezier(0.34,1.56,0.64,1)`,
              }}>
              <button aria-label="Закрити" onClick={_closeVip} style={{
                position:"absolute", top:10, right:12, zIndex:5,
                width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
                background:"none", color:"#ef4444",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:13, fontWeight:800, lineHeight:1,
              }}><MetalIcon name="cross" size={32}/></button>
              <div style={{
                padding:"16px 16px 18px",
                background:"linear-gradient(145deg,rgba(168,85,247,0.18),rgba(124,58,237,0.08))",
                borderBottom:"1px solid rgba(168,85,247,0.2)",
              }}>
                <div style={{width:38,height:4,borderRadius:2,background:`${ink(0.1)}`,margin:"0 auto 14px"}}/>
                <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8,padding:"0 36px",textAlign:"center"}}>
                  <div style={{
                    width:52,height:52,borderRadius:26,flexShrink:0,
                    background:"linear-gradient(145deg,#a855f7,#7c3aed)",
                    boxShadow:"0 0 0 3px rgba(168,85,247,0.3), 0 6px 20px rgba(168,85,247,0.4)",
                    display:"flex",alignItems:"center",justifyContent:"center",fontSize:24,
                  }}><MetalIcon name="crown" size={34}/></div>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:18,fontWeight:900,color:PURPLE}}>VIP Слот</div>
                    <div style={{fontSize:12,color:TEXT_DIM,marginTop:3}}>
                      {getDayInfo(vipSlotModal.day).fullLabel} · {fmtTime(vipSlotModal.startMin)} · {fmtDur(vipSlotModal.durMin)}
                    </div>
                    <div style={{fontSize:11,color:TEXT_FAINT,marginTop:4}}>
                      Тільки для клієнтів категорії VIP
                    </div>
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{padding:"14px 16px 32px",gap:10}}>
                <button onClick={_closeVip} style={{
                  padding:"14px 8px",borderRadius:18,border:"none",cursor:"pointer",fontFamily:"inherit",
                  background:`linear-gradient(135deg,${SURFACE_HI},${SURFACE})`,
                  color:TEXT_DIM,fontSize:14,fontWeight:800,boxShadow:SHADOW_OUT,
                }}>Закрити</button>
                <button onClick={()=>{
                  const v = vipSlotModal;
                  const dateStr = v._dateStr || absDayToDateStr(v.day);
                  const hh = String(Math.floor(v.startMin / 60)).padStart(2, "0");
                  const mm = String(v.startMin % 60).padStart(2, "0");
                  update(iRef( `${slotRoot()}/${dateStr}/slot${hh}${mm}`), { vipOnly: false }).catch(() => {});
                  _closeVip();
                }} style={{
                  padding:"14px 8px",borderRadius:18,border:"none",cursor:"pointer",fontFamily:"inherit",
                  background:"linear-gradient(160deg,#ef4444,#dc2626)",
                  color:"#fff",fontSize:14,fontWeight:800,
                  boxShadow:"0 6px 20px rgba(239,68,68,0.35)",
                }}>Видалити</button>
              </div>
            </div>
          </div>
        </>
      );
    };
  return view(FOG_STYLE.theme);
}

// Перегляд і редагування особистої події
export function PersonalEventSheet({ deletePersonalEvent, peEditDate, peEditDur, peEditNote, peEditReminderHours, peEditTime, peEditTitle, personalEventView, savePersonalEventEdit, setPeEditDate, setPeEditDur, setPeEditNote, setPeEditReminderHours, setPeEditTime, setPeEditTitle, setPersonalEventView }) {
  const { ink, shade } = useFX();
  const view = ({BG,BG_DEEP,SURFACE,SURF_HI,SURF_LO,BORDER,TEXT,DIM,FAINT,ACCENT,ACC_HI,GREEN,BLUE,PURPLE,GOLD,RED,TEAL,SO,SI,GLOW,SHADE,INK,STRIPE_A,STRIPE_B,BTN_R,CARD_R,MODAL_R,BTN_TX,BTN_GRAD,BTN_SH}) => (
      <div onClick={()=>setPersonalEventView(null)} style={{
        position:"fixed",inset:0,zIndex:200,background:`${shade(0.6)}`,
        display:"flex",alignItems:"center",justifyContent:"center",
        backdropFilter:"blur(8px)",
      }}>
        <div onClick={e=>e.stopPropagation()} style={{
          position:"relative",width:"calc(100vw - 24px)", maxWidth:720,maxHeight:"92vh",overflowY:"auto",background:BG_DEEP,
          borderRadius:20,
          boxShadow:`0 8px 40px ${shade(0.7)}, 0 0 0 1.5px rgba(45,212,191,0.3)`,
        }}>
          <button aria-label="Закрити" onClick={()=>setPersonalEventView(null)} style={{
            position:"absolute", top:12, right:14, zIndex:5,
            width:32,padding:0, height:32, borderRadius:"50%", border:"none", cursor:"pointer",
            background:"none", color:"#ef4444",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:13, fontWeight:800, lineHeight:1,
          }}><MetalIcon name="cross" size={32}/></button>
          <div style={{
            padding:"14px 44px 12px",textAlign:"center",
            background:"rgba(45,212,191,0.1)",
            borderBottom:"1px solid rgba(45,212,191,0.15)",
            borderRadius:"20px 20px 0 0",
          }}>
            <div style={{fontSize:15,fontWeight:800,color:"#2dd4bf"}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="pushpin" size={28}/>Особиста подія</span></div>
          </div>
          <div className="win-cols win-gap" style={{padding:"14px 16px",gap:12}}>
            <div>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}>Назва</div>
              <input
                value={peEditTitle}
                onChange={e=>setPeEditTitle(e.target.value)}
                style={{
                  width:"100%",padding:"9px 11px",borderRadius:10,
                  background:SURF_LO,border:`1px solid ${BORDER}`,
                  color:TEXT,fontSize:14,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                }}
              />
            </div>
            <div style={{display:"flex",gap:8}}>
              <div style={{flex:1}}>
                <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}>Дата</div>
                <input
                  type="date"
                  value={peEditDate}
                  onChange={e=>setPeEditDate(e.target.value)}
                  style={{
                    width:"100%",padding:"9px 11px",borderRadius:10,
                    background:SURF_LO,border:`1px solid ${BORDER}`,
                    color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                  }}
                />
              </div>
              <div style={{flex:1}}>
                <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}>Час</div>
                <div style={{display:"flex",gap:6}}>
                  <select
                    value={peEditTime.split(":")[0] || "09"}
                    onChange={e=>setPeEditTime(`${e.target.value}:${peEditTime.split(":")[1] || "00"}`)}
                    style={{
                      flex:1,padding:"9px 4px",borderRadius:10,
                      background:SURF_LO,border:`1px solid ${BORDER}`,
                      color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                    }}
                  >
                    {Array.from({length:24},(_,h)=>String(h).padStart(2,"0")).map(h=>(
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                  <select
                    value={peEditTime.split(":")[1] || "00"}
                    onChange={e=>setPeEditTime(`${peEditTime.split(":")[0] || "09"}:${e.target.value}`)}
                    style={{
                      flex:1,padding:"9px 4px",borderRadius:10,
                      background:SURF_LO,border:`1px solid ${BORDER}`,
                      color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                    }}
                  >
                    {["00","05","10","15","20","25","30","35","40","45","50","55"].map(m=>(
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <div>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}>Тривалість</div>
              <div style={{display:"flex",gap:6}}>
                <select
                  value={String(Math.floor(peEditDur/60))}
                  onChange={e=>setPeEditDur(Math.max(15, Number(e.target.value)*60 + (peEditDur%60)))}
                  style={{
                    flex:1,padding:"9px 4px",borderRadius:10,
                    background:SURF_LO,border:`1px solid ${BORDER}`,
                    color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                  }}
                >
                  {[0,1,2,3,4,5].map(h=>(
                    <option key={h} value={h}>{hoursText(h)}</option>
                  ))}
                </select>
                <select
                  value={String(peEditDur%60).padStart(2,"0")}
                  onChange={e=>setPeEditDur(Math.max(15, Math.floor(peEditDur/60)*60 + Number(e.target.value)))}
                  style={{
                    flex:1,padding:"9px 4px",borderRadius:10,
                    background:SURF_LO,border:`1px solid ${BORDER}`,
                    color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                  }}
                >
                  {["00","15","30","45"].map(m=>(
                    <option key={m} value={m}>{minutesText(+m)}</option>
                  ))}
                </select>
              </div>
              <div style={{display:"flex",gap:4,marginTop:6}}>
                {[1,2,3,4,5].map(h=>(
                  <button key={h} onClick={()=>setPeEditDur(h*60)} style={{
                    flex:1,padding:"5px 0",borderRadius:8,border:"none",cursor:"pointer",fontSize:11,fontWeight:700,fontFamily:"inherit",
                    background: peEditDur===h*60 ? "rgba(45,212,191,0.2)" : SURFACE,
                    color: peEditDur===h*60 ? "#2dd4bf" : DIM,
                  }}>{durClock(h*60)}</button>
                ))}
              </div>
            </div>
            <div>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}>Нотатка</div>
              <textarea
                value={peEditNote}
                onChange={e=>setPeEditNote(e.target.value)}
                rows={2}
                style={{
                  width:"100%",padding:"9px 11px",borderRadius:10,resize:"none",
                  background:SURF_LO,border:`1px solid ${BORDER}`,
                  color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                }}
              />
            </div>
            <div>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1.2,color:FAINT,textTransform:"uppercase",marginBottom:6}}><span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="clock" size={16}/>Нагадування з будильником</span></div>
              <select
                value={peEditReminderHours ?? ""}
                onChange={e=>setPeEditReminderHours(e.target.value === "" ? null : Number(e.target.value))}
                style={{
                  width:"100%",padding:"9px 11px",borderRadius:10,
                  background:SURF_LO,border:`1px solid ${BORDER}`,
                  color:TEXT,fontSize:13,outline:"none",boxSizing:"border-box",fontFamily:"inherit",
                }}
              >
                <option value="">Без нагадування</option>
                <option value="0.25">За 15 хвилин</option>
                <option value="0.5">За 30 хвилин</option>
                <option value="1">За 1 годину</option>
                <option value="2">За 2 години</option>
                <option value="4">За 4 години</option>
                <option value="24">За 1 день</option>
              </select>
            </div>
            <div className="modal-footer" style={{gap:10,breakInside:"avoid"}}>
            <button onClick={()=>setPersonalEventView(null)} style={{
                padding:"12px 8px",borderRadius:14,border:`1px solid ${BORDER}`,cursor:"pointer",fontFamily:"inherit",
                background:"transparent",color:DIM,fontSize:14,fontWeight:800,
              }}>Скасувати</button>
            <button
              disabled={!peEditTitle.trim()}
              onClick={savePersonalEventEdit}
              style={{
                padding:"12px 8px",borderRadius:14,border:"none",cursor:"pointer",fontFamily:"inherit",
                background: peEditTitle.trim() ? "linear-gradient(145deg,#2dd4bf,#14b8a6)" : ink(0.07),
                color: peEditTitle.trim() ? "#fff" : FAINT,
                fontSize:14,fontWeight:800,
              }}
            >Зберегти</button>
            </div>
          </div>
          <button
            onClick={deletePersonalEvent}
            style={{
              width:"100%",padding:"12px",border:"none",cursor:"pointer",
              borderTop:`1px solid ${ink(0.06)}`,borderRadius:"0 0 20px 20px",
              background:"none",color:"#f87171",fontSize:13,fontWeight:700,
            }}
          >
            Видалити
          </button>
        </div>
      </div>
    );
  return view(FOG_STYLE.theme);
}
