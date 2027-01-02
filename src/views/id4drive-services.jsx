import { useState, useRef, useEffect, useContext } from "react";
import { durText, unabbrev } from "../units.js";
import { MetalIcon } from "../MetalIcon";
import { set } from "firebase/database";
import { getRetry } from "../getRetry";
import { iRef } from "../firebase";

import { useToast } from "../Toast";
import { ThemeContext } from "../theme.js";
import { UICss, Modal, Chip, Btn, Toggle, Pill, useFX, Hint } from "../ui";
import { capacityOf, MAX_CAPACITY } from "../groups";
import { useFeature } from "../hooks/usePlan";
import { PlanLock } from "../LicensePay";
import ServicesFog from "./ServicesFog";
import { rawAddons, normAddons, bufferOf, ADDON_MINUTES, BUFFER_OPTIONS, MAX_ADDONS } from "../addons";
import { cur, money } from "../currency";

export { makePalette } from "../svcPalette";
import { makePalette } from "../svcPalette";

const makeCategories = ({TEXT, PURPLE, BLUE, TEAL}) => ({
  "cat-all": { name:"Всі клієнти", color:TEXT   },
  "cat-vip": { name:"VIP",      color:PURPLE },
  "cat-std": { name:"Стандарт", color:BLUE   },
  "cat-new": { name:"Новачок",  color:TEAL   },
});

// Готових послуг немає: майстер створює свої. Колишні «Стандарт» (sv1) та «Індивідуальний» (sv2) — звичайні, їх можна видалити.
const PROTECTED_SERVICE_IDS = [];
const isProtectedService = svc => PROTECTED_SERVICE_IDS.includes(svc?.id);

const INIT_SERVICES = [];

const REBOOK_OPTIONS = [0,14,21,30,45,60,90];
const rebookOf = svc => { const d = Math.round(Number(svc?.rebookDays)); return d > 0 ? Math.min(365, d) : 0; };
const fmtDur = durText;

// ─── ICONS ──────────────────────────────────────────────────────
const makeIc = () => ({
  school:  s=><MetalIcon name="calendar" size={s}/>,
  car:     s=><MetalIcon name="user" size={s}/>,
  plus:    s=><MetalIcon name="plus" size={s}/>,
  edit:    s=><MetalIcon name="edit" size={s}/>,
  archive: s=><MetalIcon name="download" size={s}/>,
  trash:   s=><MetalIcon name="trash" size={s}/>,
  drag:    s=><MetalIcon name="list" size={s}/>,
});

// ─── SLOT PREVIEW ────────────────────────────────────────────────
function SlotPreview({ svc, height=80 }) {
  const theme = useContext(ThemeContext);
  const { shade } = useFX();
  const PALETTE = makePalette(theme);
  const c = PALETTE.find(p=>p.id===svc.colorId)?.color || theme.GREEN;
  return (
    <div className="slot-preview" style={{
      height,padding:"8px 10px",
      background:`linear-gradient(180deg,color-mix(in srgb,${c} 50%,transparent) 0%,color-mix(in srgb,${c} 18%,transparent) 100%)`,
      border:`1px solid color-mix(in srgb,${c} 65%,transparent)`,
      boxShadow:`inset 0 -2px 0 ${shade(0.2)},0 10px 20px -8px color-mix(in srgb,${c} 70%,transparent)`,
      display:"flex",flexDirection:"column",justifyContent:"space-between",
    }}>
      <div style={{fontSize:12,fontWeight:800,color:"#fff",textShadow:`0 1px 2px ${shade(0.5)}`,position:"relative",zIndex:3,lineHeight:1.2,overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflowWrap:"anywhere"}}>{svc.name}</div>
      <div style={{fontSize:11,color:"rgba(255,255,255,0.94)",fontWeight:700,lineHeight:1.2,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",position:"relative",zIndex:3}}>{fmtDur(svc.duration)} · {money(svc.price||0, ' ')}</div>
    </div>
  );
}

// ─── INSET ───────────────────────────────────────────────────────

// ─── Елементи вікна послуги — як у картці клієнта: картка з іконкою й підписом, поле без рамки, рівні кнопки-варіанти
const capStyle = (t) => ({display:"block",fontSize:11,fontWeight:700,letterSpacing:1,textTransform:"uppercase",color:t.FAINT});
const INP_SVC = (TEXT) => ({display:"block",background:"transparent",border:"none",outline:"none",color:TEXT,fontWeight:800,fontFamily:"inherit",boxSizing:"border-box",width:"100%",padding:0});
function Sec({ icon, title, area, order, children }) {
  const theme = useContext(ThemeContext);
  const { glow } = useFX();
  return (
    <div style={{gridArea:area,order,background:glow(0.04),border:`1px solid ${theme.BORDER}`,borderRadius:12,padding:"10px 12px 12px",boxSizing:"border-box",minWidth:0}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}><MetalIcon name={icon} size={20}/><span style={capStyle(theme)}>{title}</span></div>
      {children}
    </div>
  );
}
function Note({ children }) {
  const { FAINT } = useContext(ThemeContext);
  return <div style={{fontSize:11.5,color:FAINT,lineHeight:1.45,marginTop:8}}>{children}</div>;
}
function Opts({ list, val, set, label, style, basis=56 }) {
  const { ACC_HI, ACCENT, SURF_HI, SURFACE, TEXT, BTN_TX, SO } = useContext(ThemeContext);
  return (
    <div style={{display:"flex",gap:6,flexWrap:"wrap",...style}}>
      {list.map(v=>(
        <button key={v} onClick={()=>set(v)} style={{
          flex:`1 0 ${basis}px`,minHeight:36,padding:"6px 8px",borderRadius:9,border:"none",cursor:"pointer",fontSize:12,fontWeight:700,fontFamily:"inherit",
          background:val===v?`linear-gradient(145deg,${ACC_HI},${ACCENT})`:`linear-gradient(135deg,${SURF_HI},${SURFACE})`,
          color:val===v?(BTN_TX||"#fff"):TEXT,boxShadow:SO,
        }}>{label(v)}</button>
      ))}
    </div>
  );
}

// ─── SERVICE FORM MODAL ──────────────────────────────────────────
function ServiceFormModal({ svc, onSave, onClose, onDelete }) {
  const theme = useContext(ThemeContext);
  const { SURF_HI, SURFACE, BG_DEEP, TEXT, DIM, ACCENT, ACC_HI, GOLD, SO, BTN_TX } = theme;
  const PALETTE = makePalette(theme);
  const { glow, shade } = useFX();
  const isNew = !svc;
  const canGroups = useFeature("groups"); // групові записи — тариф Про
  const [form, setForm] = useState(svc ? {...svc, accessCats:svc.accessCats||["cat-all"], addons:rawAddons(svc.addons), bufferMin:bufferOf(svc), capacity:capacityOf(svc), rebookDays:rebookOf(svc)} : {
    id:`sv-${Date.now()}`,name:"",type:"school",duration:60,price:0,
    colorId:"green",active:true,archived:false,description:"",instructions:"",
    accessCats:["cat-all"],lessons:0,income:0,addons:[],bufferMin:0,capacity:1,rebookDays:0,
  });
  const upd = (k,v) => setForm(f=>({...f,[k]:v}));
  // Допуслуги: назва, ціна (₴ додається до запису) і додатковий час (хв додаються до тривалості)
  const addons = rawAddons(form.addons);
  const setAddon = (i,patch) => upd("addons", addons.map((a,j)=>j===i?{...a,...patch}:a));
  const addAddon = () => addons.length < MAX_ADDONS && upd("addons", [...addons, {id:`ad-${Date.now().toString(36)}${Math.random().toString(36).slice(2,5)}`,name:"",price:0,minutes:0}]);
  const delAddon = i => upd("addons", addons.filter((_,j)=>j!==i));
  const durOk = Number(form.duration) >= 5 && Number(form.duration) <= 480;
  const valid = form.name.trim() && form.accessCats.length > 0 && durOk;
  const accentColor = PALETTE.find(p=>p.id===form.colorId)?.color || theme.GREEN;
  const { BORDER } = theme;
  const CAP = capStyle(theme);
  const INP = INP_SVC(TEXT);
  return (
    <Modal open onClose={onClose} sheet size="lg" title={isNew?"Нова послуга":"Послуга"} subtitle={isNew?null:form.name}
      footer={<>
        {!isNew && onDelete && <Btn variant="ghost" aria-label="Видалити послугу" onClick={()=>onDelete(svc)} style={{flex:"0 0 48px",padding:0}}><MetalIcon name="trash" size={22}/></Btn>}
        <Btn variant="ghost" flex={1} onClick={onClose}>Скасувати</Btn>
        <Btn variant="primary" flex={1} disabled={!valid} onClick={()=>valid&&onSave({...form,duration:Math.round(Number(form.duration)),price:Math.max(0,Number(form.price)||0),nextPrice:form.nextPrice==null?null:Math.max(0,Math.round(Number(form.nextPrice)||0)),addons:capacityOf(form)>1?[]:normAddons(form.addons),bufferMin:bufferOf(form),capacity:capacityOf(form),rebookDays:rebookOf(form)})}>
          {isNew?"Створити":"Зберегти"}
        </Btn>
      </>}>
      <div style={{
        margin:"-14px -20px 0",padding:"16px 20px 20px",transition:"background .2s",
        background:`linear-gradient(165deg,color-mix(in srgb,${accentColor} 26%,${BG_DEEP}) 0%,${BG_DEEP} 65%)`,
      }}>
      {/* Секції-картки у стилі картки клієнта; ПК — рівна сітка 2 колонки (рядки однакової висоти), мобільний — стовпчик */}
      <div className="svc-form">
      <Sec icon="eye" title="Вигляд у розкладі" area="prev" order={0}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
          <SlotPreview svc={form} height={72}/>
          <SlotPreview svc={{...form,duration:form.duration*2,price:(Number(form.price)||0)*2}} height={72}/>
        </div>
        <Note>1 слот · 2 слоти (подвійний)</Note>
      </Sec>

      <Sec icon="paint" title="Колір слоту" area="color" order={8}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:8}}>
          {PALETTE.map(p=>(
            <button key={p.id} title={p.name} onClick={()=>upd("colorId",p.id)} style={{
              width:"100%",height:34,borderRadius:10,cursor:"pointer",
              background:`linear-gradient(155deg,${p.color}bb,${p.color}44)`,
              border:form.colorId===p.id?`2.5px solid #fff`:"2px solid transparent",
              boxShadow:form.colorId===p.id?`0 0 12px ${p.color}88,inset 1px 1px 0 ${glow(0.4)}`:`inset 1px 1px 0 ${glow(0.2)},0 2px 6px ${shade(0.3)}`,
              transition:"box-shadow .12s",
            }}/>
          ))}
        </div>
      </Sec>

      <Sec icon="tag" title="Назва" area="name" order={1}>
        <input value={form.name} onChange={e=>upd("name",e.target.value)} placeholder="Назва послуги..." style={{...INP,fontSize:16,padding:"4px 0 10px",borderBottom:`1px solid ${BORDER}`}}/>
      </Sec>

      <Sec icon="timer" title="Тривалість і ціна" area="dur" order={2}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,paddingBottom:10,borderBottom:`1px solid ${BORDER}`}}>
          <label style={{display:"flex",alignItems:"baseline",gap:6,cursor:"text"}}>
            <input type="number" value={form.duration} min={5} max={480} onChange={e=>upd("duration",e.target.value===""?"":+e.target.value)} style={{...INP,fontSize:20,width:"4.5ch",flex:"none"}}/>
            <span style={{color:DIM,fontSize:12}}>хвилин</span>
          </label>
          <label style={{display:"flex",alignItems:"baseline",gap:6,cursor:"text",borderLeft:`1px solid ${BORDER}`,paddingLeft:10}}>
            <input type="number" value={form.price} min={0} onChange={e=>upd("price",e.target.value===""?"":+e.target.value)} style={{...INP,fontSize:20,color:GOLD,width:"6ch",flex:"none"}}/>
            <span style={{color:GOLD,fontSize:14,fontWeight:700}}>{cur()}</span>
          </label>
        </div>
        <Opts list={[30,60,90,120,180]} val={form.duration} set={v=>upd("duration",v)} label={v=>`${v}`} basis={40} style={{marginTop:10}}/>
        {!durOk && <Note>Тривалість — від 5 до 480 хвилин</Note>}
      </Sec>

      <Sec icon="refresh" title="Нагадати про повторний запис" area="rebook" order={4}>
        <Opts list={REBOOK_OPTIONS} val={rebookOf(form)} set={v=>upd("rebookDays",v)} label={v=>v===0?"Вимк.":`${v} дн.`}/>
        <Note>{rebookOf(form)>0 ? `Через ${rebookOf(form)} дн. після візиту клієнт отримає пуш «Час записатись знову» (лише якщо в нього немає майбутнього запису; раз за візит).` : "Клієнтам не нагадується."}</Note>
      </Sec>

      <Sec icon="hourglass" title="Перерва після запису" area="buffer" order={7}>
        <Opts list={BUFFER_OPTIONS} val={bufferOf(form)} set={v=>upd("bufferMin",v)} label={v=>v===0?"Ні":`${v} хв`}/>
        <Note>Перерва займає слот після запису, не входить у ціну й час</Note>
      </Sec>

      <Sec icon="users" title="Місць у групі" area="group" order={5}>
        <Opts list={[1,2,3,4,6,8,10,12,20].filter(v=>canGroups||v===1||v===capacityOf(svc||{}))} val={capacityOf(form)} set={v=>upd("capacity",v)} label={v=>`${v}`} basis={36}/>
        <Note>{capacityOf(form)>1
          ? `Група до ${Math.min(capacityOf(form),MAX_CAPACITY)} клієнтів на один час: поки є місця, клієнти приєднуються до наявної групи. Ціна — за кожного учасника. Допуслуги для групових послуг не діють.`
          : canGroups ? "Один клієнт на час. Оберіть більше місць, щоб послуга стала груповою." : "Один клієнт на час."}</Note>
        {!canGroups && <div style={{marginTop:8}}><PlanLock feature="groups" compact/></div>}
      </Sec>

      <Sec icon="calendar" title="Нова ціна з дати" area="next" order={3}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr auto",gap:10,alignItems:"center"}}>
          <label style={{position:"relative",display:"block",cursor:"pointer"}}><span style={{...INP,display:"block",fontSize:14,fontWeight:600,color:form.nextPriceFrom?TEXT:DIM}}>{form.nextPriceFrom ? form.nextPriceFrom.split("-").reverse().join(".") : "дд.мм.рррр"}</span><input type="date" aria-label="Дата нової ціни" value={form.nextPriceFrom||""} onClick={e=>{try{e.currentTarget.showPicker?.()}catch{/* старі браузери */}}} onChange={e=>upd("nextPriceFrom", e.target.value||null)} style={{position:"absolute",inset:0,width:"100%",height:"100%",opacity:0,cursor:"pointer",fontSize:16}}/></label>
          <label style={{display:"flex",alignItems:"baseline",gap:6,cursor:"text",borderLeft:`1px solid ${BORDER}`,paddingLeft:10}}>
            <input type="number" value={form.nextPrice ?? ""} min={0} placeholder="ціна" onChange={e=>upd("nextPrice", e.target.value===""?null:+e.target.value)} style={{...INP,fontSize:16,color:GOLD,width:"100%",flex:1}}/>
            <span style={{color:GOLD,fontSize:12,fontWeight:700}}>{cur()}</span>
          </label>
          {(form.nextPrice != null || form.nextPriceFrom) && (
            <button aria-label="Скасувати нову ціну" onClick={()=>{upd("nextPrice",null);upd("nextPriceFrom",null);}} style={{
              width:32,height:32,borderRadius:9,border:"none",cursor:"pointer",background:`${ACCENT}1f`,color:ACCENT,fontSize:14,fontWeight:800,
            }}>✕</button>
          )}
        </div>
        <Note>{form.nextPrice != null && form.nextPriceFrom ? `З ${form.nextPriceFrom} ціна автоматично стане ${money(form.nextPrice)} для записів з цією датою й пізніше.` : "Заплануйте зміну ціни наперед — вона спрацює сама."}</Note>
      </Sec>

      {capacityOf(form)<=1 && <Sec icon="plusCircle" title="Допуслуги" area="addons" order={6}>
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {addons.map((a,i)=>(
            <div key={a.id||i} style={{borderRadius:10,border:`1px solid ${BORDER}`,padding:"8px 12px",background:shade(0.12)}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <input value={a.name||""} maxLength={40} onChange={e=>setAddon(i,{name:e.target.value})} placeholder="Назва допуслуги..." style={{...INP,flex:1,minWidth:0,fontSize:14,padding:"6px 0"}}/>
                <button onClick={()=>delAddon(i)} aria-label="Видалити допуслугу" style={{width:28,height:28,borderRadius:8,border:"none",cursor:"pointer",flexShrink:0,background:`${ACCENT}1f`,color:ACCENT,fontSize:13,fontWeight:800}}>✕</button>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) minmax(0,1fr)",gap:10,marginTop:4}}>
                <label style={{cursor:"text"}}>
                  <span style={CAP}>+ до ціни</span>
                  <span style={{display:"flex",alignItems:"baseline",gap:5}}>
                    <input type="number" value={a.price ?? ""} min={0} onChange={e=>setAddon(i,{price:e.target.value===""?"":+e.target.value})} style={{...INP,flex:1,minWidth:0,width:"100%",color:GOLD,fontSize:15}}/>
                    <span style={{color:GOLD,fontSize:12,fontWeight:700}}>{cur()}</span>
                  </span>
                </label>
                <label style={{cursor:"text"}}>
                  <span style={CAP}>+ хвилин</span>
                  <span style={{display:"flex",alignItems:"baseline",gap:5}}>
                    <input type="number" value={a.minutes ?? ""} min={0} max={240} step={5} onChange={e=>setAddon(i,{minutes:e.target.value===""?"":+e.target.value})} style={{...INP,flex:1,minWidth:0,width:"100%",fontSize:15}}/>
                    <span style={{color:DIM,fontSize:11}}>хвилин</span>
                  </span>
                </label>
              </div>
              <Opts list={[0,...ADDON_MINUTES.filter(v=>v>0&&v<=60)]} val={Number(a.minutes||0)} set={v=>setAddon(i,{minutes:v})} label={v=>v===0?"без часу":`+${v}`} style={{marginTop:6}}/>
            </div>
          ))}
          {addons.length < MAX_ADDONS && (
            <button onClick={addAddon} style={{minHeight:40,borderRadius:10,border:`1px dashed ${BORDER}`,background:"transparent",color:TEXT,fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit"}}>＋ Додати допуслугу</button>
          )}
        </div>
        <Note>Ціна й хвилини допуслуг самі додаються до запису</Note>
      </Sec>}
      </div>
      </div>
    </Modal>
  );
}

// ─── DELETE CONFIRM MODAL ────────────────────────────────────────
function DeleteConfirm({ svc, onConfirm, onArchive, onClose }) {
  const theme = useContext(ThemeContext);
  const { TEXT, DIM } = theme;
  return (
    <Modal open onClose={onClose} sheet size="md">
      <div style={{textAlign:"center",marginBottom:20}}>
        <div style={{marginBottom:8,display:"flex",justifyContent:"center"}}><MetalIcon name="warn" size={36}/></div>
        <div style={{fontSize:16,fontWeight:800,color:TEXT,marginBottom:6}}>Видалити «{svc.name}»?</div>
        <div style={{fontSize:13,color:DIM}}>Записи з цією послугою лишаться. Виберіть дію:</div>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10}}>
        <button onClick={()=>{onArchive(svc.id);onClose();}} style={{
          padding:"14px",borderRadius:theme.BTN_R??14,border:"none",cursor:"pointer",fontFamily:"inherit",
          background:`linear-gradient(165deg,#c2570c,#9a3f06)`,color:"#fff",fontSize:13,fontWeight:700,
          boxShadow:`-2px 5px 14px rgba(251,146,60,0.4),inset 1px 1px 0 rgba(255,255,255,0.3)`,
        }}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="download" size={20}/>Архівувати (зберегти статистику)</span></button>
        <button onClick={()=>{onConfirm(svc.id);onClose();}} style={{
          padding:"14px",borderRadius:theme.BTN_R??14,border:"none",cursor:"pointer",fontFamily:"inherit",
          background:`linear-gradient(165deg,#dc2626,#b91c1c)`,color:"#fff",fontSize:13,fontWeight:700,
          boxShadow:`-2px 5px 14px rgba(239,68,68,0.4),inset 1px 1px 0 rgba(255,255,255,0.3)`,
        }}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="trash" size={20}/>Видалити назавжди</span></button>
        <Btn variant="ghost" onClick={onClose}>Скасувати</Btn>
      </div>
    </Modal>
  );
}

// ─── SERVICE CARD (grid mode) ────────────────────────────────────
function ServiceCard({ svc, isDragging, onEdit, onToggle, onDelete, dragHandleProps }) {
  const theme = useContext(ThemeContext);
  const { SURF_HI, SURFACE, BORDER, TEXT, DIM, FAINT, GREEN, BLUE, GOLD, RED, SO } = theme;
  const { shade, glow } = useFX();
  const Ic = makeIc(theme);
  const PALETTE = makePalette(theme);
  const CATEGORIES = makeCategories(theme);
  const c = PALETTE.find(p=>p.id===svc.colorId)?.color || theme.GREEN;
  return (
    <div className={`fade-in drag-item ${isDragging?"dragging":""}`}
      style={{background:`linear-gradient(155deg,${SURF_HI},${SURFACE})`,border:`1px solid ${BORDER}`,borderRadius:13,overflow:"hidden",boxShadow:SO,marginBottom:10,opacity:svc.archived?0.5:svc.active?1:0.7}}>

      {/* ROW 1 */}
      <div style={{display:"flex",alignItems:"center",gap:10,padding:"14px 14px 12px"}}>
        <div style={{width:46,height:46,borderRadius:13,flexShrink:0,background:`linear-gradient(155deg,${c}cc,${c}44)`,border:`1.5px solid ${c}55`,
          display:"flex",alignItems:"center",justifyContent:"center",
          boxShadow:`-2px 4px 10px ${shade(0.4)},inset 1px 1px 0 ${glow(0.2)}`}}>
          {svc.type==="school"?Ic.school(28):Ic.car(28)}
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:15,fontWeight:800,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",marginBottom:3}}>{svc.name}</div>
          <div style={{display:"flex",gap:5,alignItems:"center",flexWrap:"wrap"}}>
            <Pill label={svc.type==="school"?"Стандарт":"Індивідуальний"} color={svc.type==="school"?GREEN:GOLD} bg={svc.type==="school"?`${GREEN}1f`:`${GOLD}1f`}/>
            {!svc.active&&!svc.archived && <Pill label="Вимкнена" color={DIM} bg={`${DIM}1a`}/>}
            {svc.archived && <Pill label="Архів" color="#fb923c" bg="rgba(251,146,60,0.15)"/>}
          </div>
        </div>
        <Toggle on={svc.active&&!svc.archived} onChange={v=>onToggle(svc.id,v)}/>
        <div {...dragHandleProps} style={{cursor:"grab",touchAction:"none",opacity:0.3,flexShrink:0,paddingLeft:4}}>{Ic.drag(22)}</div>
      </div>

      {/* ROW 2: metrics */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",borderTop:`1px solid ${BORDER}`,borderBottom:`1px solid ${BORDER}`}}>
        {[{val:fmtDur(svc.duration),label:"Тривалість",c:BLUE},{val:`${money(svc.price, ' ')}`,label:"Ціна",c:GOLD},{val:svc.lessons,label:"Записів",c:TEXT},{val:`${(svc.income/1000).toFixed(0)}к ₴`,label:"Дохід",c:GREEN}]
          .map((m,i,arr)=>(
          <div key={m.label} style={{padding:"10px 0",textAlign:"center",borderRight:i<arr.length-1?`1px solid ${BORDER}`:"none"}}>
            <div style={{fontSize:13,fontWeight:800,color:m.c}}>{m.val}</div>
            <div style={{fontSize:11,color:FAINT,marginTop:2,letterSpacing:0.5,textTransform:"uppercase"}}>{m.label}</div>
          </div>
        ))}
      </div>

      {/* ROW 3: description + access */}
      {(svc.description||svc.accessCats.length>0) && (
        <div style={{padding:"10px 14px",display:"flex",flexDirection:"column",gap:6,borderBottom:`1px solid ${BORDER}`}}>
          {svc.description && <div style={{fontSize:12,color:DIM,fontStyle:"italic"}}>"{svc.description}"</div>}
          {svc.accessCats.length>0 && (
            <div style={{display:"flex",gap:5,alignItems:"center",flexWrap:"wrap"}}>
              <span style={{fontSize:11,color:FAINT,flexShrink:0}}>Доступ:</span>
              {svc.accessCats.map(id=>{const cc=CATEGORIES[id];return cc?<Pill key={id} label={cc.name} color={cc.color} bg={`${cc.color}22`}/>:null;})}
            </div>
          )}
        </div>
      )}

      {/* ROW 4: actions */}
      <div style={{display:"grid",gridTemplateColumns:isProtectedService(svc)?"1fr":"1fr 1fr"}}>
        <button onClick={()=>onEdit(svc)} style={{padding:"11px 0",border:"none",borderRight:`1px solid ${BORDER}`,cursor:"pointer",background:"transparent",color:BLUE,fontSize:12,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",gap:6,borderRadius:"0 0 0 13px",fontFamily:"inherit"}}>
          {Ic.edit(20)} Редагувати
        </button>
        {!isProtectedService(svc) && (
        <button onClick={()=>onDelete(svc)} style={{padding:"11px 0",border:"none",cursor:"pointer",background:"transparent",color:RED,fontSize:12,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",gap:6,borderRadius:"0 0 13px 0",fontFamily:"inherit"}}>
          {Ic.trash(20)} Видалити
        </button>
        )}
      </div>
    </div>
  );
}

// ─── DRAG REORDER ────────────────────────────────────────────────
function useDragReorder(items, setItems) {
  const dragIdx = useRef(null);
  const overIdx = useRef(null);
  const getHandlers = idx => ({
    onPointerDown: e => { e.stopPropagation(); e.currentTarget.setPointerCapture?.(e.pointerId); dragIdx.current=idx; overIdx.current=idx; },
    onPointerMove: e => {
      if (dragIdx.current===null) return;
      if (e.buttons===0) { dragIdx.current=null; overIdx.current=null; return; } // кнопку відпустили поза ручкою
      const el=document.elementFromPoint(e.clientX,e.clientY);
      const card=el?.closest("[data-drag-idx]");
      if (card) {
        const newIdx=parseInt(card.dataset.dragIdx);
        if (newIdx!==overIdx.current) {
          const fromIdx = dragIdx.current;
          overIdx.current = newIdx;
          dragIdx.current = newIdx;
          setItems(prev=>{const arr=[...prev];const[moved]=arr.splice(fromIdx,1);arr.splice(newIdx,0,moved);return arr;});
        }
      }
    },
    onPointerUp: () => { dragIdx.current=null; overIdx.current=null; },
    onPointerCancel: () => { dragIdx.current=null; overIdx.current=null; },
  });
  return { getHandlers };
}

// ─── MAIN ────────────────────────────────────────────────────────
export default function ServicesView() {
  return <ServicesBody/>;
}

function ServicesBody() {
  const theme = useContext(ThemeContext);
  const css = `
.slot-preview{position:relative;overflow:hidden;border-radius:14px}
.slot-preview::before{content:'';position:absolute;pointer-events:none;top:3px;left:7%;right:7%;height:44%;max-height:26px;border-radius:12px 12px 45% 45%;background:linear-gradient(180deg,rgba(255,255,255,0.2),rgba(255,255,255,0));z-index:2}
.drag-item{transition:transform .15s,box-shadow .15s;touch-action:none}
.drag-item.dragging{opacity:0.85;z-index:50;transform:scale(1.02)}
@keyframes fade-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.fade-in{animation:fade-in .2s ease both}
`;
  const [services,     setServices]     = useState(INIT_SERVICES);
  const [loaded,       setLoaded]       = useState(false);
  const [editSvc,      setEditSvc]      = useState(null);
  const [deleteSvc,    setDeleteSvc]    = useState(null);
  const [toast, toastNode] = useToast();
  const saveTimer = useRef(null);
  const savedRef = useRef(null); // те, що вже лежить у базі, — без змін назад не пишемо
  const { getHandlers } = useDragReorder(services, setServices);

  // старі назви зі скороченнями («1 год», «+30 хв») → повні; зберігаються автоматично
  const fixSvcNames = (x) => {
    if (!x || typeof x !== "object") return x;
    let y = x;
    if (typeof x.name === "string" && unabbrev(x.name) !== x.name) y = { ...y, name: unabbrev(x.name) };
    if (Array.isArray(x.addons) && x.addons.some(a => a && unabbrev(a.name) !== a.name)) y = { ...y, addons: x.addons.map(a => a && typeof a.name === "string" ? { ...a, name: unabbrev(a.name) } : a) };
    return y;
  };
  useEffect(() => {
    let alive = true;
    getRetry(iRef('admin_data/services'), () => alive).then(snap => {
      if (!alive || !snap) return;
      const d = snap.val();
      const raw = Array.isArray(d) ? d : Object.values(d || {});
      const list = raw.filter(Boolean).map(fixSvcNames);
      if (list.length === raw.length && list.every((x, i) => x === raw[i])) savedRef.current = list;
      setServices(list);
      setLoaded(true);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!loaded || services === savedRef.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current=setTimeout(()=>set(iRef('admin_data/services'),services).catch(()=>toast("Не вдалося зберегти. Перевірте з'єднання.", true)),800);
  }, [services, loaded]);

  const onToggle  = (id,val) => { setServices(ss=>ss.map(s=>s.id===id?{...s,active:val,archived:false}:s)); };
  const onSave    = form => { setServices(ss=>{const idx=ss.findIndex(s=>s.id===form.id);if(idx>=0){const n=[...ss];n[idx]=form;return n;}return[...ss,form];}); setEditSvc(null); };
  const onArchive = id => { if (PROTECTED_SERVICE_IDS.includes(id)) return; setServices(ss=>ss.map(s=>s.id===id?{...s,archived:true,active:false}:s)); };
  const onDelete  = id => { if (PROTECTED_SERVICE_IDS.includes(id)) return; setServices(ss=>ss.filter(s=>s.id!==id)); };

  // Список показуємо лише завантаженим: інакше додана послуга замінила б собою всі наявні
  if (!loaded) return <div style={{padding:"40px 0",textAlign:"center",color:theme.DIM,fontSize:13}}>Завантаження…</div>;
  const fogColor = svc => (makePalette(theme).find(p=>p.id===svc.colorId)?.color || theme.GREEN);
  return (
    <>
      <UICss/>
      {toastNode}
      <style>{css}</style>
      <ServicesFog services={services} colorOf={fogColor} fmt={fmtDur} capOf={capacityOf} isProtected={isProtectedService} onEdit={setEditSvc} onToggle={onToggle} onDelete={setDeleteSvc} onAdd={()=>setEditSvc(false)} getHandlers={getHandlers}/>

      {editSvc!==null && <ServiceFormModal svc={editSvc||null} onSave={onSave} onClose={()=>setEditSvc(null)} onDelete={isProtectedService(editSvc||{}) ? null : (x)=>{ setEditSvc(null); setDeleteSvc(x); }}/>}
      {deleteSvc && <DeleteConfirm svc={deleteSvc} onConfirm={onDelete} onArchive={onArchive} onClose={()=>setDeleteSvc(null)}/>}
    </>
  );
}
