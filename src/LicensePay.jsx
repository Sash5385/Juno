import { useState, useContext, useEffect } from "react";
import { Modal } from "./ui";
import { LIQPAY_ENABLED, startLicensePayment } from "./licensePayApi";
import { TIERS, PERIODS, PLAN_INFO, PLAN_FEATURES, TG_ADDON, FEATURE_LABEL, featureTier, licenseTier, planPrice, untilAfterPay, validTier } from "./plans";
import { usePlanLicense } from "./hooks/usePlan";
import { ThemeContext } from "./theme.js";
import { MetalIcon } from "./MetalIcon";
import { useToast } from "./Toast";
import { getLang } from "./i18n";

// Вибір тарифу (Соло / Салон / Про), періоду, доплати за бот + кнопки LiqPay/Monobank
// (використовується в Налаштуваннях, у модалці банера і в замку функції PlanLock)
export function LicensePayPanel({ initialTier, salon }) {
  const lic = usePlanLicense();
  const curTier = licenseTier(lic);
  const [tier, setTier] = useState(() => (validTier(initialTier) ? initialTier : curTier || (salon ? "salon" : "solo")));
  const [period, setPeriod] = useState(() => (lic?.plan === "yearly" ? "year" : "month"));
  const [tg, setTg] = useState(() => lic?.addons?.tgbot === true);
  const [paying, setPaying] = useState(null);
  const [toast, toastNode] = useToast();
  const withTg = tier === "solo" && tg;
  const total = planPrice(tier, period, withTg);
  // Строк після оплати (та сама формула, що на сервері): при зміні тарифу оплачений залишок перераховується
  const until = untilAfterPay(lic, tier, period, withTg);
  // Оплата до тарифів (без tier) рахується як Соло — так само, як на сервері
  const paidTier = curTier || "solo";
  const recalc = lic?.status !== "trial" && lic?.expiresAt > Date.now() && (tier !== paidTier || withTg !== (paidTier === "solo" && lic.addons?.tgbot === true));
  // Дата мовою інтерфейсу (DOM-переклад не перекладає «8 березня 2028 р.» цілком)
  const untilText = new Date(until).toLocaleDateString({ en: "en-GB", pl: "pl-PL", de: "de-DE", es: "es-ES", fr: "fr-FR" }[getLang()] || "uk-UA", { day: "numeric", month: "long", year: "numeric" });

  const pay = async (provider) => {
    setPaying(provider);
    try { await startLicensePayment(provider, { plan: period, tier, tg: withTg }); }
    catch { toast(`Не вдалося відкрити оплату ${provider === "liqpay" ? "LiqPay" : "Monobank"}. Спробуйте пізніше.`, true); }
    finally { setPaying(null); }
  };

  const chip = (on) => ({
    padding: "9px 6px", borderRadius: 12, cursor: "pointer", fontFamily: "inherit", textAlign: "left",
    border: `1.5px solid ${on ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.15)"}`,
    background: on ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.18)", color: "#fff",
  });

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {PERIODS.map((p) => (
          <button key={p} onClick={() => setPeriod(p)} style={{ ...chip(period === p), flex: 1, textAlign: "center", fontSize: 13, fontWeight: 800 }}>
            {p === "year" ? "Рік · 2 міс. у подарунок" : "Місяць"}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
        {TIERS.map((id) => {
          const info = PLAN_INFO[id];
          return (
            <button key={id} onClick={() => setTier(id)} style={{ ...chip(tier === id), padding: "10px 12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 800 }}>{info.label}{curTier === id ? <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.75 }}> · ваш тариф</span> : null}</span>
                <span style={{ fontSize: 15, fontWeight: 800, whiteSpace: "nowrap" }}>{info[period]}₴<span style={{ fontSize: 11, opacity: 0.7 }}>/{period === "year" ? "рік" : "міс"}</span></span>
              </div>
              <div style={{ fontSize: 11, opacity: 0.8, marginTop: 3, lineHeight: 1.35 }}>{PLAN_FEATURES[id].join(" · ")}</div>
            </button>
          );
        })}
      </div>
      {tier === "solo" && (
        <label style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, padding: "9px 12px", borderRadius: 12, cursor: "pointer", background: "rgba(0,0,0,0.18)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff", fontSize: 13, fontWeight: 700 }}>
          <input type="checkbox" checked={tg} onChange={(e) => setTg(e.target.checked)} style={{ width: 18, height: 18 }}/>
          <span style={{ flex: 1 }}>Telegram-бот для нагадувань клієнтам</span>
          <span style={{ whiteSpace: "nowrap" }}>+{TG_ADDON[period]}₴</span>
        </label>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", color: "#fff", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
        <span>До сплати</span>
        <span style={{ fontSize: 17, fontWeight: 800 }}>{total}₴</span>
      </div>
      <div style={{ color: "rgba(255,255,255,0.85)", fontSize: 12, marginBottom: 8, lineHeight: 1.4 }}>
        {`Діятиме до ${untilText}`}{recalc ? <div style={{ opacity: 0.8 }}>Оплачені дні, що лишились, перераховано за ціною нового тарифу</div> : null}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {LIQPAY_ENABLED && <button onClick={() => pay("liqpay")} disabled={!!paying} style={{
          flex: 1, padding: "11px", borderRadius: 12, border: "none", cursor: paying ? "default" : "pointer",
          background: paying === "liqpay" ? "rgba(52,211,153,0.3)" : "linear-gradient(135deg,#4ade80,#34d399)",
          color: "#0a2e1a", fontSize: 13, fontWeight: 800,
        }}>{paying === "liqpay" ? "..." : "LiqPay"}</button>}
        <button onClick={() => pay("monobank")} disabled={!!paying} style={{
          flex: 1, padding: "11px", borderRadius: 12, border: "none", cursor: paying ? "default" : "pointer",
          background: paying === "monobank" ? "rgba(0,0,0,0.2)" : "linear-gradient(135deg,#3a3a3a,#1a1a1a)",
          color: "#fff", fontSize: 13, fontWeight: 800,
        }}>{paying === "monobank" ? "..." : "Monobank"}</button>
      </div>
      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.82)", marginTop: 8, lineHeight: 1.4 }}>
        {period === "year" ? "366 днів доступу" : (LIQPAY_ENABLED ? "Автосписання щомісяця (LiqPay)" : "31 день доступу")}. Новий тариф діє одразу після оплати. Apple Pay / Google Pay / картка.{LIQPAY_ENABLED ? " Monobank — разовий платіж (без автосписання)." : " Разовий платіж, без автосписання."}
      </div>
      {toastNode}
    </div>
  );
}

// Замок функції, якої немає в тарифі: назва, з якого тарифу доступна, кнопка зміни тарифу
export function PlanLock({ feature, compact = false }) {
  const { GOLD, TEXT, DIM, BORDER, SURFACE } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const need = featureTier(feature);
  return (
    <div style={{ margin: compact ? 0 : "16px 14px", padding: compact ? "10px 12px" : "18px 16px", borderRadius: 14, border: `1px solid ${BORDER}`, background: SURFACE, color: TEXT }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: compact ? 13 : 15, fontWeight: 800 }}>
        <MetalIcon name="lock" size={compact ? 18 : 22}/>{FEATURE_LABEL[feature] || "Функція"}
      </div>
      <div style={{ fontSize: 12.5, color: DIM, marginTop: 4, lineHeight: 1.45 }}>
        {feature === "tgbot" ? `Доступно в тарифі ${PLAN_INFO[need].label} або як доплата до Соло.` : `Доступно в тарифі ${PLAN_INFO[need].label}.`}
      </div>
      <button onClick={() => setOpen(true)} style={{ marginTop: 10, padding: "9px 14px", borderRadius: 12, border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 800, background: GOLD, color: "#1a1200" }}>
        Змінити тариф
      </button>
      {open && <LicensePayModal onClose={() => setOpen(false)} tier={need}/>}
    </div>
  );
}

export function LicensePayModal({ onClose, tier }) {
  const { GOLD, BG_DEEP } = useContext(ThemeContext);
  return (
    <Modal open onClose={onClose} sheet size="md" z={9000} title="Оплата підписки" icon={<MetalIcon name="card" size={28}/>}>
      <div style={{
        padding: "12px 14px", borderRadius: 14, border: `1px solid ${GOLD}55`,
        background: `linear-gradient(135deg,color-mix(in srgb,${GOLD} 38%,${BG_DEEP}) 0%,${BG_DEEP} 100%)`,
      }}>
        <LicensePayPanel initialTier={tier}/>
      </div>
    </Modal>
  );
}

const fmtDate = ts => ts ? new Date(ts).toLocaleDateString("uk", { day: "numeric", month: "long" }) : "";

// Смуга над контентом адмінки: попередження за 3 дні, пільгова доба, режим читання.
// canPay=false — майстер салону: підписку оплачує власник (рахунок майстра її не продовжив би)
export function LicenseBanner({ state, canPay = true }) {
  const { GOLD, RED } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [flash, setFlash] = useState(false);

  // Спроба змінити дані в режимі читання (див. firebaseDbGuard.js) — підсвічуємо смугу
  useEffect(() => {
    let t;
    const on = () => { setFlash(true); clearTimeout(t); t = setTimeout(() => setFlash(false), 2200); };
    window.addEventListener("dp-license-readonly", on);
    return () => { window.removeEventListener("dp-license-readonly", on); clearTimeout(t); };
  }, []);

  if (!state || state.level === "ok") return null;
  const { level, until, daysLeft } = state;
  const cfg = level === "readonly"
    ? { color: RED, icon: "lock", text: flash ? "Режим читання — зміни недоступні, підписку не оплачено" : "Режим читання · підписку не оплачено" }
    : level === "grace"
    ? { color: "#f59e0b", icon: "warn", text: "Підписку не оплачено · сьогодні остання доба" }
    : { color: GOLD, icon: "hourglass", text: `Підписка до ${fmtDate(until)} · ${daysLeft <= 1 ? "залишилась доба" : `ще ${daysLeft} дн.`}` };

  return (
    <>
      <div onClick={canPay ? () => setOpen(true) : undefined} style={{
        flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
        margin: "8px 10px 6px", padding: "6px 10px", borderRadius: 10, cursor: canPay ? "pointer" : "default",
        background: `${cfg.color}${flash ? "44" : "22"}`, border: `1px solid ${cfg.color}88`,
        color: "#fff", fontSize: 12, fontWeight: 700, lineHeight: 1.25,
        transition: "background .2s",
      }}>
        <span style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}><MetalIcon name={cfg.icon} size={18}/><span style={{ minWidth: 0 }}>{cfg.text}</span></span>
        {canPay ? <span style={{
          flexShrink: 0, padding: "3px 9px", borderRadius: 8, fontSize: 11, fontWeight: 800,
          background: level === "readonly" ? "#dc2626" : cfg.color, color: level === "readonly" ? "#fff" : "#1a1200",
        }}>Оплатити</span> : <span style={{ flexShrink: 0, fontSize: 11, opacity: 0.85 }}>Оплачує власник</span>}
      </div>
      {open && <LicensePayModal onClose={() => setOpen(false)}/>}
    </>
  );
}
