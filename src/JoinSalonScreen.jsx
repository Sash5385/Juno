import FeedbackButton from "./FeedbackButton";
import { useState, useEffect, lazy, Suspense } from "react";
import { Hint } from "./ui";
import { useConfirm } from "./ConfirmModal";
const MasterOverrides = lazy(() => import("./views/MasterOverrides"));
import { ref, get, set, remove } from "firebase/database";
import { signOut } from "firebase/auth";
import { db, auth, dropAdminPush } from "./firebase";
import { FOG_STYLE } from "./uiStyles";
// Стиль «Туман» — як у решті застосунку
const { BG_DEEP, SURFACE, BORDER, TEXT, DIM, ACCENT, ACC_HI, SO, BTN_TX } = FOG_STYLE.theme;
import { masterRow, colorForUid, forgetWorkspaceInvite } from "./workspace";

const wrap = { minHeight: "100vh", background: FOG_STYLE.wrap, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, paddingTop: "calc(20px + env(safe-area-inset-top, 0px))", boxSizing: "border-box" };
const card = { background: SURFACE, backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)", borderRadius: 20, padding: "32px 28px", width: "100%", maxWidth: 400, boxShadow: SO, border: `1px solid ${BORDER}`, color: TEXT, fontFamily: "Inter,ui-sans-serif,system-ui,sans-serif" };
const inp = { width: "100%", boxSizing: "border-box", padding: "12px 14px", borderRadius: 12, border: `1px solid ${BORDER}`, background: "rgba(255,255,255,0.06)", color: TEXT, fontSize: 15, fontFamily: "inherit", outline: "none" };
const primary = (off) => ({ width: "100%", padding: 13, borderRadius: 12, border: "none", cursor: off ? "default" : "pointer", fontFamily: "inherit", fontSize: 15, fontWeight: 800, color: BTN_TX, background: off ? "rgba(96,165,250,0.3)" : `linear-gradient(145deg,${ACC_HI},${ACCENT})` });
const ghost = { background: "none", border: "none", color: DIM, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: "0 0 16px", fontFamily: "inherit" };

// Приєднатися до салону за запрошенням: майстер вписує СЕБЕ в склад простору й у staff_index.
export function JoinSalonScreen({ token, onDone, onCancel }) {
  const [info, setInfo] = useState(undefined); // undefined — вантажимо, null — запрошення недійсне, { iid, salonName }
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const inv = (await get(ref(db, `workspace_invites/${token}`))).val();
        if (!inv || !inv.iid || (inv.usedBy && inv.usedBy !== auth.currentUser?.uid) || !(inv.expiresAt > Date.now())) return null;
        const salonName = (await get(ref(db, `instructors/${inv.iid}/admin_settings/profile/name`)).catch(() => null))?.val() || "салон";
        return { iid: inv.iid, salonName };
      } catch { return "net"; } // збій мережі — не «недійсне запрошення»
    })().then((r) => { if (alive) setInfo(r); });
    return () => { alive = false; };
  }, [token, tick]);

  const join = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid || !info || !name.trim()) return;
    setBusy(true); setErr("");
    try {
      // Посилання одноразове: спершу забираємо запрошення (вдається лише першому), потім правила пускають у склад
      // Повторна спроба після обриву: своє запрошення й свій рядок у складі вдруге не пишемо
      const used = (await get(ref(db, `workspace_invites/${token}/usedBy`))).val();
      if (used !== uid) await set(ref(db, `workspace_invites/${token}/usedBy`), uid);
      const row = (await get(ref(db, `instructors/${info.iid}/staff/${uid}`)).catch(() => null))?.val();
      if (!row) await set(ref(db, `instructors/${info.iid}/staff/${uid}`), { ...masterRow(name, colorForUid(uid)), inviteToken: token });
      await set(ref(db, `staff_index/${uid}`), { iid: info.iid, at: Date.now() });
      forgetWorkspaceInvite();
      onDone({ iid: info.iid, name: name.trim(), salonName: info.salonName });
    } catch { setErr("Не вдалося приєднатися. Перевірте з'єднання або попросіть нове запрошення."); }
    finally { setBusy(false); }
  };

  return (
    <div style={wrap}><div style={card}>
      <button onClick={() => signOut(auth).catch(() => {})} disabled={busy} style={ghost}>← Вийти</button>
      {info === undefined && <div style={{ textAlign: "center", color: DIM }}>Перевіряємо запрошення…</div>}
      {info === null && (
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Запрошення недійсне</div>
          <Hint tone="warn" style={{marginBottom: 18}}>Запрошення недійсне — попросіть власника салону про нове</Hint>
          <button onClick={() => { forgetWorkspaceInvite(); onCancel(); }} style={primary(false)}>Налаштувати власний акаунт</button>
        </div>
      )}
      {info === "net" && (
        <div style={{ textAlign: "center" }}>
          <Hint tone="warn" style={{marginBottom: 18}}>Немає зв'язку. Спробуйте ще раз.</Hint>
          <button onClick={() => { setInfo(undefined); setTick((t) => t + 1); }} style={primary(false)}>Повторити</button>
        </div>
      )}
      {info && info !== "net" && (
        <div>
          <div style={{ textAlign: "center", marginBottom: 22 }}>
            <div style={{ fontSize: 13, color: DIM }}>Вас запросили в салон</div>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{info.salonName}</div>
          </div>
          <div style={{ fontSize: 11, color: DIM, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, marginBottom: 8 }}>Ваше ім'я для клієнтів *</div>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Анна Коваленко" style={inp} />
          {err && <div role="alert" style={{ fontSize: 12, color: "#f87171", textAlign: "center", margin: "12px 0 0", padding: 8, borderRadius: 8, background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.25)" }}>{err}</div>}
          <button onClick={join} disabled={busy || !name.trim()} style={{ ...primary(busy || !name.trim()), marginTop: 18 }}>{busy ? "Приєднуємо…" : "Приєднатися до салону"}</button>
        </div>
      )}
    </div></div>
  );
}

// Вкладка «Налаштування» для майстра салону: хто я, вихід з акаунта й вихід із салону (власник бачить майстрів у розділі «Майстри»).
export function MasterProfileView({ ws, onLeft }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirm, confirmNode] = useConfirm();
  const leave = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    setErr("");
    // Клієнти з майбутніми записами все одно прийдуть — попереджаємо
    const today = new Date().toLocaleDateString("sv-SE");
    const all = (await get(ref(db, `instructors/${ws.iid}/bookings`)).catch(() => null))?.val() || {};
    const n = Object.values(all).flatMap((x) => Object.values(x || {})).filter((b) => b && b.masterId === uid && b.date >= today && b.status !== "cancelled" && b.status !== "noshow" && b.type !== "personal").length;
    if (!(await confirm({ title: "Вийти із салону?", text: n ? `У вас ще є записи (${n}), від сьогодні й далі. Попередьте власника: ви їх більше не побачите.` : "Ваші записи лишаться в салоні, але ви більше не зможете їх бачити.", okLabel: "Так, вийти", danger: true, icon: "logout" }))) return;
    setBusy(true);
    try {
      await remove(ref(db, `staff_index/${uid}`));
      await remove(ref(db, `instructors/${ws.iid}/staff/${uid}`));
      onLeft();
    } catch { setBusy(false); setErr("Не вдалося вийти із салону. Спробуйте ще раз."); }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ borderRadius: 18, border: `1px solid ${BORDER}`, background: SURFACE, backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)", padding: 20, color: TEXT, fontFamily: "Inter,ui-sans-serif,system-ui,sans-serif" }}>
      <div style={{ fontSize: 13, color: DIM }}>Ви майстер салону</div>
      <div style={{ fontSize: 22, fontWeight: 800, margin: "4px 0 2px" }}>{ws.salonName || "салон"}</div>
      <div style={{ fontSize: 14, color: DIM, marginBottom: 20 }}>{ws.name}</div>
      <Hint style={{marginBottom: 20}}>Тут ваш календар і клієнти, решту налаштовує власник салону</Hint>
      <button onClick={async () => { await dropAdminPush(); signOut(auth).catch(() => {}); }} style={primary(false)}>Вийти з акаунта</button>
      <button onClick={leave} disabled={busy} style={{ ...ghost, display: "block", margin: "14px auto 0", paddingBottom: 0 }}>{busy ? "…" : "Вийти із салону"}</button>
      {err && <div role="alert" style={{ fontSize: 12.5, color: "#f87171", textAlign: "center", marginTop: 10 }}>{err}</div>}
      {confirmNode}
    </div>
    <Suspense fallback={null}><MasterOverrides mid={auth.currentUser?.uid} /></Suspense>
    <FeedbackButton iid={ws.iid} />
    </div>
  );
}
