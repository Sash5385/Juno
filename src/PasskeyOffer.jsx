import { useState, useEffect } from "react";
import { passkeyEnabledHere, passkeyOffered, markPasskeyOffered, platformPasskeyAvailable, passkeyErrorText } from "./passkeys";
import { PK_DEMO, useHostToast } from "./passkeyHost";
import { usePasskeyRegister, PK } from "./passkeyUi";

// Одноразова пропозиція після входу: «Увімкнути вхід за Face ID / відбитком?». Відмова — більше не питаємо (є Налаштування → Профіль).
export default function PasskeyOffer() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const { toast, node: toastNode } = useHostToast();
  const { register, node: regNode } = usePasskeyRegister();
  useEffect(() => {
    if (PK_DEMO || passkeyEnabledHere() || passkeyOffered()) return;
    let off = false;
    const t = setTimeout(async () => { if (!off && await platformPasskeyAvailable() && !off) setShow(true); }, 2500);
    return () => { off = true; clearTimeout(t); };
  }, []);
  const later = () => { markPasskeyOffered(); setShow(false); };
  const enable = async () => {
    setBusy(true);
    try { await register(); markPasskeyOffered(); setShow(false); toast("Вхід за Face ID / відбитком увімкнено"); }
    catch (e) {
      const m = passkeyErrorText(e);
      if (m) { toast(m, true); if (e.code === "reauth_manual") later(); } else if (e.code === "cancelled") { /* лишаємо картку, людина може спробувати ще */ }
    }
    finally { setBusy(false); }
  };
  return (<>
    {toastNode}{regNode}
    {show && (
      <div role="dialog" aria-label="Вхід за Face ID / відбитком" style={{
        position:"fixed", left:12, right:12, top:"calc(env(safe-area-inset-top,0px) + 12px)", zIndex:9400, maxWidth:420, margin:"0 auto",
        padding:"14px", borderRadius:20, color:PK.text, background:PK.glass, border:`1px solid ${PK.line}`,
        WebkitBackdropFilter:"blur(22px)", backdropFilter:"blur(22px)", boxShadow:"inset 0 1px 0 rgba(255,255,255,0.22),0 10px 34px rgba(0,0,0,0.45)",
      }}>
        <div style={{display:"flex", gap:12, alignItems:"center"}}>
          <div style={{width:44, height:44, borderRadius:14, flex:"none", display:"grid", placeItems:"center", color:"#fff", background:"linear-gradient(135deg,#8b5cf6,#6d3dff)"}}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 11a7 7 0 0 1 14 0v2"/><path d="M8 11a4 4 0 0 1 8 0v3a10 10 0 0 1-2 6"/><path d="M12 11v4a6 6 0 0 1-1 3"/><path d="M5 14v2a10 10 0 0 0 1 4"/></svg>
          </div>
          <div style={{minWidth:0}}>
            <div style={{fontSize:14, fontWeight:800}}>Вхід за Face ID / відбитком</div>
            <div style={{fontSize:12, color:PK.dim, marginTop:2}}>Без пароля: підтвердіть себе на цьому пристрої.</div>
          </div>
        </div>
        <div style={{display:"flex", gap:8, marginTop:12}}>
          <button onClick={later} disabled={busy} style={{flex:1, padding:"10px", borderRadius:12, cursor:"pointer", font:"inherit", fontSize:13, fontWeight:800, color:PK.text, background:"transparent", border:`1px solid ${PK.line}`}}>Не зараз</button>
          <button onClick={enable} disabled={busy} style={{flex:1, padding:"10px", borderRadius:12, cursor:"pointer", font:"inherit", fontSize:13, fontWeight:800, color:"#fff", border:"1px solid transparent", background:PK.grad, boxShadow:"0 6px 16px rgba(255,90,60,0.3)"}}>{busy ? "Зачекайте..." : "Увімкнути"}</button>
        </div>
      </div>
    )}
  </>);
}
