// «Перші кроки» нового акаунта: картка над розкладом із чотирма пунктами. Галочки ставляться самі
// (послуги, фото — за даними; графік і посилання — позначкою admin_settings/firstSteps, коли майстер їх відкрив/надіслав).
// Зникає, коли все зроблено, коли вже є записи клієнтів (акаунт працює) або коли майстер її сховав.
import { useEffect, useState } from "react";
import { onValue, update } from "firebase/database";
import { iRef, isMasterSession } from "./firebase";
import { MetalIcon } from "./MetalIcon";
import { DEMO } from "./demo/demoMode";

// Позначити крок виконаним (графік переглянуто, посилання скопійовано чи надіслано)
const marked = new Set();
export function markFirstStep(key) {
  if (DEMO || isMasterSession() || marked.has(key)) return;
  marked.add(key);
  update(iRef("admin_settings/firstSteps"), { [key]: true }).catch(() => marked.delete(key));
}

// Перехід у потрібний розділ «Налаштувань» (читає id4drive-settings.jsx при відкритті)
export const openSettingsSection = (id) => { window.__settingsSection = id; };

const COLLAPSE_KEY = "dp_first_steps_min";

export default function FirstSteps({ settings, bookings, onNav }) {
  const [fs, setFs] = useState(undefined);
  const [min, setMin] = useState(() => { try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; } });
  const master = isMasterSession();
  useEffect(() => {
    if (master) return undefined;
    return onValue(iRef("admin_settings/firstSteps"), (s) => setFs(s.val() || {}), () => setFs({ hidden: true }));
  }, [master]);

  const demoShow = DEMO && /[?&]steps=1/.test(window.location.search); // перегляд картки в демо
  if (master || (DEMO && !demoShow) || fs === undefined || fs.hidden) return null;
  const live = !demoShow && (bookings || []).some((b) => b && b.userId && b.userId !== "admin" && b.type !== "personal" && b.type !== "block");
  if (live) return null;

  const svcOk = (settings?.services || []).some((s) => s && s.active !== false && !s.archived);
  const steps = [
    { k: "svc", done: !demoShow && svcOk, icon: "coin", t: "Додайте послуги", s: "Назва, тривалість і ціна — клієнт обирає з них", go: () => onNav("services") },
    { k: "plan", done: !!fs.plan, icon: "clock", t: "Перевірте робочий графік", s: "Дні й години, коли до вас можна записатись", go: () => { openSettingsSection("plan"); onNav("settings"); } },
    { k: "photo", done: !demoShow && !!settings?.profile?.photoUrl, icon: "user", t: "Додайте фото профілю", s: "Клієнти бачать його на сторінці запису", go: () => { openSettingsSection("profile"); onNav("settings"); } },
    { k: "link", done: !!fs.link, icon: "link", t: "Надішліть посилання клієнтам", s: "Скопіюйте або поділіться — і клієнти записуються самі", go: () => { openSettingsSection("profile"); onNav("settings"); } },
  ];
  const left = steps.filter((x) => !x.done).length;
  if (!left) return null;
  const toggle = () => { const v = !min; setMin(v); try { localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0"); } catch { /* приватний режим */ } };
  const hide = () => { setFs({ ...fs, hidden: true }); update(iRef("admin_settings/firstSteps"), { hidden: true }).catch(() => {}); };

  return (
    <div style={{
      flexShrink: 0, margin: "8px 10px 6px", borderRadius: 14, color: "#fff",
      background: "linear-gradient(135deg,rgba(91,155,255,0.20),rgba(45,212,191,0.12))", border: "1px solid rgba(91,155,255,0.45)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 8px 8px 12px" }}>
        <button onClick={toggle} aria-expanded={!min} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", color: "inherit", padding: 0, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
          <MetalIcon name="sparkle" size={20}/>
          <span style={{ fontSize: 13, fontWeight: 800 }}>Перші кроки</span>
          <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>{`${4 - left} з 4`}</span>
          <span style={{ marginLeft: "auto", fontSize: 12, opacity: 0.8, transform: min ? "none" : "rotate(180deg)" }}>▼</span>
        </button>
        <button onClick={hide} aria-label="Сховати" title="Сховати" style={{ flexShrink: 0, width: 32, height: 32, borderRadius: 9, border: "none", background: "rgba(255,255,255,0.10)", color: "#fff", fontSize: 16, cursor: "pointer" }}>×</button>
      </div>
      {!min && (
        <div style={{ padding: "0 8px 8px", display: "flex", flexDirection: "column", gap: 6 }}>
          {steps.map((x) => (
            <button key={x.k} onClick={x.go} style={{
              display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 11, cursor: "pointer", fontFamily: "inherit", textAlign: "left",
              background: x.done ? "rgba(74,222,128,0.10)" : "rgba(0,0,0,0.22)", border: `1px solid ${x.done ? "rgba(74,222,128,0.35)" : "rgba(255,255,255,0.12)"}`, color: "#fff",
            }}>
              <span style={{ flexShrink: 0, width: 24, height: 24, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 900,
                background: x.done ? "#4ade80" : "rgba(255,255,255,0.12)", color: x.done ? "#0a2e1a" : "#fff" }}>{x.done ? "✓" : steps.indexOf(x) + 1}</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ display: "block", fontSize: 13, fontWeight: 800, textDecoration: x.done ? "line-through" : "none", opacity: x.done ? 0.7 : 1 }}>{x.t}</span>
                {!x.done && <span style={{ display: "block", fontSize: 11, opacity: 0.8, lineHeight: 1.35, marginTop: 1 }}>{x.s}</span>}
              </span>
              {!x.done && <span style={{ flexShrink: 0, fontSize: 16, opacity: 0.7 }}>›</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
