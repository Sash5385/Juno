import { useState, useCallback } from "react";
import { ensureFreshAuth, registerPasskey } from "./passkeys";

// Стилі на CSS-змінних застосунку з темними запасними значеннями (однакові файли в адмінці й клієнті)
export const PK = {
  text: "var(--text, #e8e8ea)", dim: "#8b8d93",
  glass: "var(--surface, rgba(40,42,48,0.78))", line: "var(--border, rgba(255,255,255,0.18))",
  grad: "linear-gradient(135deg,#ff7a5c,#ff5a3c)",
};

// Додавання passkey: за потреби спершу підтверджує особу (пароль / Google / passkey), потім реєструє пристрій.
export function usePasskeyRegister() {
  const [ask, setAsk] = useState(null);
  const [pw, setPw] = useState("");
  const askPassword = useCallback(() => new Promise(resolve => { setPw(""); setAsk({ resolve }); }), []);
  const close = (v) => { ask?.resolve(v); setAsk(null); setPw(""); };
  const register = useCallback(async () => { await ensureFreshAuth(askPassword); await registerPasskey(); }, [askPassword]);
  const node = ask ? (
    <div onClick={() => close(null)} role="presentation" style={{position:"fixed", inset:0, zIndex:9600, display:"grid", placeItems:"center", padding:16, background:"rgba(0,0,0,0.55)"}}>
      <form onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); if (pw) close(pw); }} role="dialog" aria-modal="true" aria-label="Підтвердіть пароль" style={{
        width:"100%", maxWidth:340, padding:16, borderRadius:20, color:PK.text, background:PK.glass, border:`1px solid ${PK.line}`,
        WebkitBackdropFilter:"blur(22px)", backdropFilter:"blur(22px)", boxShadow:"0 10px 34px rgba(0,0,0,0.5)",
      }}>
        <div style={{fontSize:15, fontWeight:800}}>Підтвердіть пароль</div>
        <div style={{fontSize:12, color:PK.dim, marginTop:4}}>Щоб додати пристрій, введіть пароль від акаунта.</div>
        <input type="password" autoFocus autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} aria-label="Пароль" style={{
          width:"100%", boxSizing:"border-box", marginTop:12, padding:"11px 13px", borderRadius:12, font:"inherit", fontSize:15, color:PK.text,
          background:"rgba(0,0,0,0.25)", border:`1px solid ${PK.line}`, outline:"none",
        }}/>
        <div style={{display:"flex", gap:8, marginTop:12}}>
          <button type="button" onClick={() => close(null)} style={{flex:1, padding:"10px", borderRadius:12, cursor:"pointer", font:"inherit", fontSize:13, fontWeight:700, color:PK.text, background:"transparent", border:`1px solid ${PK.line}`}}>Скасувати</button>
          <button type="submit" disabled={!pw} style={{flex:1.3, padding:"10px", borderRadius:12, cursor:"pointer", font:"inherit", fontSize:13, fontWeight:800, color:"#fff", border:"none", background:PK.grad, opacity:pw ? 1 : 0.5}}>Підтвердити</button>
        </div>
      </form>
    </div>
  ) : null;
  return { register, node };
}
