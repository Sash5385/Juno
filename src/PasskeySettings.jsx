import { useState, useEffect, useCallback } from "react";
import { DEMO } from "./demo/demoMode.js";
import { passkeysSupported, passkeyEnabledHere, registerPasskey, listPasskeys, removePasskey, clearPasskeyFlag, passkeyErrorText } from "./passkeys";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmModal";

const fmt = (ms) => ms ? new Date(ms).toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";

// Налаштування → Профіль: перелік пристроїв із Face ID / відбитком, додати цей пристрій, видалити.
export default function PasskeySettings() {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toast, toastNode] = useToast();
  const [confirm, confirmNode] = useConfirm();
  const supported = !DEMO && passkeysSupported();
  const load = useCallback(async () => { try { setItems(await listPasskeys()); } catch { setItems([]); } }, []);
  useEffect(() => { if (supported) load(); }, [supported, load]);
  if (!supported) return null;
  const add = async () => {
    setBusy(true);
    try { await registerPasskey(); toast("Пристрій додано"); await load(); }
    catch (e) { const m = passkeyErrorText(e); if (m) toast(m, true); }
    finally { setBusy(false); }
  };
  const del = async (it) => {
    if (!(await confirm({ title: "Видалити цей пристрій зі входу за Face ID / відбитком?", okLabel: "Видалити", danger: true }))) return;
    try { await removePasskey(it.id); if (items.length <= 1) clearPasskeyFlag(); toast("Видалено"); await load(); }
    catch (e) { toast(passkeyErrorText(e) || "Не вдалося видалити", true); }
  };
  const here = passkeyEnabledHere();
  return (
    <div style={{margin:"10px 14px 0", padding:"12px 14px", borderRadius:14, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.1)"}}>
      {toastNode}{confirmNode}
      <div style={{fontSize:13, fontWeight:800, color:"#fff"}}>Вхід за Face ID / відбитком</div>
      <div style={{fontSize:12, color:"#8b8d93", marginTop:3}}>Заходьте без пароля: підтвердіть себе біометрією на пристрої.</div>
      {(items || []).map(it => (
        <div key={it.id} style={{display:"flex", alignItems:"center", gap:8, marginTop:10, paddingTop:10, borderTop:"1px solid rgba(255,255,255,0.08)"}}>
          <div style={{flex:1, minWidth:0}}>
            <div style={{fontSize:13, color:"#e8e8ea", fontWeight:700, overflowWrap:"anywhere"}}>{it.name || "Пристрій"}</div>
            <div style={{fontSize:11, color:"#8b8d93"}}>{it.lastUsedAt ? `Остання дія: ${fmt(it.lastUsedAt)}` : `Додано: ${fmt(it.createdAt)}`}</div>
          </div>
          <button onClick={() => del(it)} aria-label="Видалити" style={{background:"none", border:"1px solid rgba(239,68,68,0.35)", color:"#f87171", borderRadius:10, padding:"6px 10px", font:"inherit", fontSize:12, fontWeight:700, cursor:"pointer"}}>Видалити</button>
        </div>
      ))}
      <button onClick={add} disabled={busy} style={{marginTop:12, width:"100%", padding:"11px", borderRadius:12, cursor:"pointer", font:"inherit", fontSize:13, fontWeight:800, color:"#e8e8ea", background:"rgba(255,255,255,0.08)", border:"1px solid rgba(255,255,255,0.18)"}}>{busy ? "Зачекайте..." : here ? "Додати ще один пристрій" : "Увімкнути на цьому пристрої"}</button>
    </div>
  );
}
