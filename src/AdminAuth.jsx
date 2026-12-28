import { useState, useEffect } from "react";
import { MetalIcon } from "./MetalIcon";
import { Hint, Modal, Btn } from "./ui";
import { useConfirm } from "./ConfirmModal";
import { useToast } from "./Toast";
import PhoneField from "./PhoneField.jsx";
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signOut } from "firebase/auth";
import { ref, get, onValue, update, set, remove } from "firebase/database";
import { auth, iRef, db } from "./firebase";
import { licenseState } from "./hooks/useLicense";
import { PLAN_INFO, licenseMonthly, licensePlanLabel, validTier } from "./plans";
import { LOGIN_CSS } from "./loginStyles";
import { APP_VERSION } from "./version";
import { DEMO, DEMO_USER } from "./demo/demoMode.js";
import { replyFeedback } from "./feedbackApi";
import { deleteAccountRequest } from "./deleteAccountApi";
import { FOG_STYLE } from "./uiStyles";
import { ACCOUNT_SOLO, ACCOUNT_SALON, ownerRow } from "./workspace";
import { passkeysSupported, loginWithPasskey, passkeyErrorText, shouldAutoPasskey } from "./passkeys";
import { LEGAL_READY } from "./legal.js";
import LangSwitch from "./i18n/LangSwitch";
// Кнопка мови в стилі «Змінити роль»
const LG_LANG = { minHeight: 32, borderRadius: 999, padding: "5px 12px", fontSize: 13, fontWeight: 700, color: "#f1f2f4", background: "rgba(255,255,255,.12)", border: "1px solid rgba(255,255,255,.22)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" };
import { splitPhone } from "./phoneCountries";
import { tariffPrice, computeBookingPrice } from "./pricing.js";

// Відповідь на звернення із застосунку (одна): людина побачить її у профілі й отримає push
function MessageReply({ m, toast }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (m.reply) return (
    <div style={{ marginTop:10, padding:"10px 12px", borderRadius:10, background:"rgba(45,212,191,0.08)", borderLeft:"3px solid #2dd4bf" }}>
      <div style={{ fontSize:11, fontWeight:800, color:"#2dd4bf" }}>{`Ваша відповідь · ${new Date(m.replyAt).toLocaleString("uk")}`}</div>
      <div style={{ fontSize:13, color:TEXT, marginTop:4, whiteSpace:"pre-wrap", wordBreak:"break-word" }}>{m.reply}</div>
    </div>
  );
  if (!m.uid) return null; // форма на лендингу: акаунта немає, відповідь — на пошту
  if (!open) return (
    <button onClick={() => setOpen(true)} style={{ width:"100%", marginTop:12, padding:"10px", borderRadius:8, background:"#2dd4bf", border:"none", color:"#06281f", fontSize:13, fontWeight:800, cursor:"pointer", fontFamily:"inherit" }}>Відповісти</button>
  );
  const send = async () => {
    setBusy(true);
    const r = await replyFeedback(m.id, text.trim());
    setBusy(false);
    if (r.ok) toast(r.pushed ? "Відповідь надіслано, push доставлено" : "Відповідь надіслано. Push не дійшов: людина побачить її в застосунку");
    else toast(r.error === "replied" ? "На це звернення вже відповіли" : r.error === "gone" ? "Звернення вже видалено" : "Не вдалося надіслати. Спробуйте ще раз", true);
  };
  return (
    <div style={{ marginTop:12 }}>
      <textarea autoFocus rows={4} maxLength={2000} value={text} onChange={e => setText(e.target.value)} placeholder="Ваша відповідь" aria-label="Ваша відповідь"
        style={{ width:"100%", boxSizing:"border-box", padding:"10px 12px", borderRadius:10, background:BG_DEEP, border:"1px solid rgba(255,255,255,0.15)", color:TEXT, fontSize:16, fontFamily:"inherit", resize:"vertical" }} />
      <div style={{ display:"flex", gap:8, marginTop:8 }}>
        <button onClick={() => setOpen(false)} disabled={busy} style={{ flex:1, padding:"10px", borderRadius:8, background:"transparent", border:"1px solid rgba(255,255,255,0.2)", color:TEXT, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>Скасувати</button>
        <button onClick={send} disabled={busy || text.trim().length < 2} style={{ flex:1, padding:"10px", borderRadius:8, background:"#2dd4bf", border:"none", color:"#06281f", fontSize:13, fontWeight:800, cursor:"pointer", fontFamily:"inherit", opacity: busy || text.trim().length < 2 ? 0.5 : 1 }}>{busy ? "Надсилаємо…" : "Надіслати"}</button>
      </div>
    </div>
  );
}

// Вендор SaaS (ви) — бачить усіх майстрів замість власного кабінету.
const VENDOR_EMAIL = "sash5385@gmail.com";
export const isVendor = (user) => user?.email === VENDOR_EMAIL;

const TRANSLIT = {
  'а':'a','б':'b','в':'v','г':'g','ґ':'g','д':'d','е':'e','є':'ye',
  'ж':'zh','з':'z','и':'y','і':'i','ї':'yi','й':'y','к':'k','л':'l',
  'м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u',
  'ф':'f','х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ь':'','ю':'yu','я':'ya',
  ' ':'-',
};
const toSlug = (str) => str.toLowerCase().split('').map(c => TRANSLIT[c] ?? c).join('')
  .replace(/[^a-z0-9-]+/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '');

const BG_DEEP = "#161719";
const SURFACE = "#26282c";
const SURF_HI = "#2e3034";
const BORDER  = "rgba(255,255,255,0.05)";
const TEXT    = "#e8e8ea";
const DIM     = "#8b8d93";
const ACCENT  = "#ff5a3c";
const SO = "6px 6px 16px rgba(0,0,0,0.45),-3px -3px 10px rgba(255,255,255,0.025)";

// Multi-tenant: логін дозволений будь-якому зареєстрованому Firebase-користувачу —
// iid майстра = його ж auth.uid. Профіль (є він, чи потрібна анкета
// InstructorSetupScreen) перевіряється окремо в App.jsx.
export function useAdminAuth() {
  const [user, setUser] = useState(DEMO ? DEMO_USER : undefined);
  useEffect(() => {
    if (DEMO) return; // демо-режим (?demo=1): без входу й без Firebase Auth
    // Fallback: if Firebase Auth doesn't resolve within 6s (IndexedDB blocked, slow network),
    // treat as logged-out so the login screen appears instead of blank white screen.
    const fallback = setTimeout(() => setUser(prev => prev === undefined ? null : prev), 6000);
    const unsub = onAuthStateChanged(auth, u => {
      clearTimeout(fallback);
      setUser(u || null);
    });
    return () => { clearTimeout(fallback); unsub(); };
  }, []);
  return user;
}

// iPhone, застосунок запущено з екрана Домой: вхід через Google тут неможливий (iOS відкриває
// Google в окремому вікні Safari з власним сховищем — результат не повертається в застосунок).
const IOS_STANDALONE = /iphone|ipad|ipod/i.test(window.navigator.userAgent)
  && (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches);

export function LoginScreen() {
  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);
  // "login" — вхід, "register" — реєстрація нового майстра (далі — анкета та пробний період)
  const [mode,      setMode]      = useState("login");
  const [password2, setPassword2] = useState("");
  const [info,      setInfo]      = useState("");
  const registering = mode === "register";
  // Крок «хто входить»: адміністратор чи майстер. Вибір запам'ятовується на пристрої; роль у системі
  // визначається акаунтом після входу, тут вибір лише задає підпис і відкриває форму.
  const [loginRole, setLoginRole] = useState(() => { try { const v = localStorage.getItem("juno_login_role"); return v === "admin" || v === "master" ? v : ""; } catch { return ""; } });
  const pickRole = (r) => { try { localStorage.setItem("juno_login_role", r); } catch { /* сховище недоступне */ } setLoginRole(r); setError(""); setInfo(""); };
  // Вхід за Face ID / відбитком (passkey): кнопка з'являється, якщо браузер підтримує WebAuthn
  const [pkAvail, setPkAvail] = useState(false);
  useEffect(() => { setPkAvail(passkeysSupported()); }, []);
  const passkeySignIn = async () => {
    setError(""); setInfo(""); setLoading(true);
    try { await loginWithPasskey(); }
    catch (e) { const m = passkeyErrorText(e); if (m) setError(m); }
    finally { setLoading(false); }
  };
  // Face ID увімкнено на цьому пристрої: одразу пропонуємо його при відкритті екрана входу (відмова — тиха)
  useEffect(() => { if (shouldAutoPasskey()) passkeySignIn(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const resetRole = () => { try { localStorage.removeItem("juno_login_role"); } catch { /* сховище недоступне */ } setLoginRole(""); setMode("login"); setError(""); setInfo(""); setPassword2(""); };

  const [installPrompt, setInstallPrompt] = useState(null);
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

  // Проактивний банер "при першому вході" — той самий localStorage-прапорець
  // pwa_install_offered, що й у авторизованому App.jsx, тому пропозиція
  // показується рівно один раз, з якого б із двох екранів людина не почала
  // (логін тут, або одразу кабінет, якщо сесія вже активна).
  const IOS_UA_RE = /iphone|ipad|ipod/i;
  const ios = IOS_UA_RE.test(window.navigator.userAgent);
  const [bannerDismissed, setBannerDismissed] = useState(() => localStorage.getItem((import.meta.env.BASE_URL === '/' ? 'pwa_install_offered' : 'pwa_install_offered_admin')) === '1');
  const bannerEligible = !installed && !bannerDismissed && (installPrompt || ios);
  useEffect(() => {
    if (bannerEligible) localStorage.setItem((import.meta.env.BASE_URL === '/' ? 'pwa_install_offered' : 'pwa_install_offered_admin'), '1');
  }, [bannerEligible]);

  const login = async () => {
    setError(""); setInfo(""); setLoading(true);
    try {
      if (registering) {
        if (password.length < 6) { setError("Пароль — мінімум 6 символів"); return; }
        if (password !== password2) { setError("Паролі не збігаються"); return; }
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (e) {
      if (e.code === 'auth/network-request-failed') setError("Помилка мережі — перевірте з'єднання");
      else if (e.code === 'auth/too-many-requests') setError("Забагато спроб — спробуйте пізніше");
      else if (e.code === 'auth/email-already-in-use') setError("Цей email уже зареєстрований — натисніть «Увійти»");
      else if (e.code === 'auth/invalid-email') setError("Некоректний email");
      else if (e.code === 'auth/weak-password') setError("Занадто простий пароль — мінімум 6 символів");
      else if (registering) setError("Не вдалося зареєструватись. Спробуйте ще раз");
      else setError("Невірний email або пароль");
    }
    finally { setLoading(false); }
  };

  const googleSignIn = async () => {
    setError(""); setInfo(""); setLoading(true);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
        // Мобільні браузери без popup — повний редірект, результат ловить getRedirectResult нижче
        try { await signInWithRedirect(auth, provider); return; } catch { /* нижче показуємо помилку */ }
      }
      if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') { /* користувач закрив вікно */ }
      else if (e.code === 'auth/network-request-failed') setError("Помилка мережі — перевірте з'єднання");
      else if (e.code === 'auth/unauthorized-domain') setError("Цей домен не дозволено для входу через Google (Firebase → Authentication → Authorized domains)");
      else if (e.code === 'auth/operation-not-allowed') setError("Вхід через Google не увімкнено в Firebase (Authentication → Sign-in method)");
      else setError("Не вдалося увійти через Google" + (e.code ? ` (${e.code})` : ""));
    } finally { setLoading(false); }
  };

  // Повернення з signInWithRedirect: успіх підхоплює onAuthStateChanged, тут — лише помилки
  useEffect(() => {
    getRedirectResult(auth).catch(e => setError("Не вдалося увійти через Google" + (e?.code ? ` (${e.code})` : "")));
  }, []);

  const resetPassword = async () => {
    setError(""); setInfo("");
    if (!email.trim()) { setError("Введіть email, щоб відновити пароль"); return; }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setInfo("Лист для відновлення пароля надіслано на вашу пошту");
    } catch (e) {
      setError(e.code === 'auth/invalid-email' ? "Некоректний email"
        : e.code === 'auth/network-request-failed' ? "Помилка мережі — перевірте з'єднання"
        : e.code === 'auth/too-many-requests' ? "Забагато спроб — спробуйте пізніше" : "Не вдалося надіслати лист. Перевірте email");
    }
  };

  return (
    <div className={"lg-wrap lg-v1" + (loginRole ? "" : " lg-pickscreen")}>
      <style>{LOGIN_CSS}</style>
      <div className="lg-bg" aria-hidden="true"><i/><i/><i/></div>
      {!loginRole ? (
        <>
          <div className="lg-lang-fix"><LangSwitch style={LG_LANG}/></div>
          <div className="lg-sch" aria-hidden="true">
            <img className="s3" src={import.meta.env.BASE_URL + "login-schedule.jpg"} alt=""/>
            <img className="s2" src={import.meta.env.BASE_URL + "login-schedule.jpg"} alt=""/>
            <img className="s1" src={import.meta.env.BASE_URL + "login-schedule.jpg"} alt=""/>
            <div className="lg-fog"/>
          </div>
          <div className="lg-pick">
            <span className="lg-ring"><img className="lg-logo" src={import.meta.env.BASE_URL + "icon-192.png"} alt="Juno"/></span>
            <div className="lg-title">Вхід</div>
            <div className="lg-sub">Оберіть, щоб продовжити</div>
            <button type="button" className="lg-tile" onClick={() => pickRole("admin")}>
              <span className="lg-tile-ic lg-ic-a"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="11" width="8" height="10" rx="2"/><rect x="3" y="14" width="8" height="7" rx="2"/></svg></span>
              <span className="lg-tile-tx"><b>Я адміністратор</b><small>Салон, майстри, звіти</small></span>
              <span className="lg-tile-ar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span>
            </button>
            <button type="button" className="lg-tile" onClick={() => pickRole("master")}>
              <span className="lg-tile-ic lg-ic-m"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 8 20 19M8.5 16 20 5"/></svg></span>
              <span className="lg-tile-tx"><b>Я майстер</b><small>Розклад і клієнти</small></span>
              <span className="lg-tile-ar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span>
            </button>
            <div className="lg-switch">
              Ще немає акаунта?{" "}
              <button onClick={() => { setMode("register"); setLoginRole("master"); setError(""); setInfo(""); }}>Зареєструватись</button>
            </div>
          </div>
        </>
      ) : (
      <div className="lg-card">
        <div className="lg-top">
          <button type="button" className="lg-back" onClick={resetRole}>Змінити роль</button>
          <LangSwitch style={LG_LANG}/>
        </div>
        <div className="lg-head">
          <img className="lg-logo" src={import.meta.env.BASE_URL + "icon-192.png"} alt="Juno"/>
          <div className="lg-title">Juno</div>
          <div className="lg-sub">{registering ? "Реєстрація майстра · 14 днів безкоштовно" : (loginRole === "admin" ? "Вхід для адміністратора" : "Вхід для майстра")}</div>
        </div>
        <div className="lg-body">
          <div className="lg-field">
            <label className="lg-label" htmlFor="lg-email">Email</label>
            <input id="lg-email" className="lg-input" type="email" value={email} onChange={e=>setEmail(e.target.value)} onKeyDown={e=>e.key==="Enter"&&login()} autoComplete="email"/>
          </div>
          <div className="lg-field">
            <label className="lg-label" htmlFor="lg-pass">Пароль</label>
            <input id="lg-pass" className="lg-input" type="password" value={password} onChange={e=>setPassword(e.target.value)} onKeyDown={e=>e.key==="Enter"&&login()} autoComplete={registering ? "new-password" : "current-password"}/>
          </div>
          {registering && (
            <div className="lg-field">
              <label className="lg-label" htmlFor="lg-pass2">Повторіть пароль</label>
              <input id="lg-pass2" className="lg-input" type="password" value={password2} onChange={e=>setPassword2(e.target.value)} onKeyDown={e=>e.key==="Enter"&&login()} autoComplete="new-password"/>
            </div>
          )}
          {!registering && <div className="lg-forgot"><button onClick={resetPassword}>Забули пароль?</button></div>}
          {registering && LEGAL_READY && <div className="lg-note" style={{margin:"6px 0 14px"}}>Реєструючись, ви приймаєте <a href={import.meta.env.BASE_URL + "legal/offer.html"} target="_blank" rel="noopener noreferrer" style={{color:"inherit",textDecoration:"underline"}}>Публічну оферту</a> та <a href={import.meta.env.BASE_URL + "legal/privacy.html"} target="_blank" rel="noopener noreferrer" style={{color:"inherit",textDecoration:"underline"}}>Політику конфіденційності</a></div>}
          {error && <div className="lg-error">{error}</div>}
          {info && <div className="lg-info">{info}</div>}
          <button className="lg-btn" onClick={login} disabled={loading||!email||!password||(registering&&!password2)}>
            {loading ? (registering ? "Реєстрація..." : "Вхід...") : (registering ? "Зареєструватись" : "Увійти")}
          </button>
          {pkAvail && !registering && (
            <button className="lg-google" style={{marginTop:10}} onClick={passkeySignIn} disabled={loading}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 11a7 7 0 0 1 14 0v2"/><path d="M8 11a4 4 0 0 1 8 0v3a10 10 0 0 1-2 6"/><path d="M12 11v4a6 6 0 0 1-1 3"/><path d="M5 14v2a10 10 0 0 0 1 4"/></svg>
              Увійти за Face ID / відбитком
            </button>
          )}
          {IOS_STANDALONE ? (
            <div className="lg-note">Вхід через Google недоступний у встановленому застосунку на iPhone (обмеження iOS). Скористайтесь email і паролем.</div>
          ) : (
            <>
              <div className="lg-or">або</div>
              <button className="lg-google" onClick={googleSignIn} disabled={loading}>
                <svg width="18" height="18" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.2l6.7-6.7C35.7 2.5 30.2 0 24 0 14.7 0 6.7 5.5 2.8 13.5l7.8 6.1C12.5 13.2 17.8 9.5 24 9.5z"/>
                <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8C43.7 37.3 46.5 31.3 46.5 24.5z"/>
                <path fill="#FBBC05" d="M10.6 28.4A14.9 14.9 0 0 1 9.5 24c0-1.5.3-3 .7-4.4l-7.8-6.1A23.9 23.9 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.8-6.1-.1-.3z"/>
                <path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.6 2.2-7.7 2.2-6.2 0-11.5-3.7-13.4-9.1l-7.8 6.1C6.7 42.5 14.7 48 24 48z"/>
              </svg>
                Увійти через Google
              </button>
            </>
          )}
          <div className="lg-switch">
            {registering ? "Уже є акаунт? " : "Ще немає акаунта? "}
            <button onClick={() => { setMode(registering ? "login" : "register"); setError(""); setInfo(""); setPassword2(""); }}>
              {registering ? "Увійти" : "Зареєструватись"}
            </button>
          </div>
          {installPrompt && !installed && (
            <button className="lg-install" onClick={handleInstallClick}><span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="download" size={20}/>Встановити застосунок</span></button>
          )}
        </div>
      </div>
      )}
      {bannerEligible && (
        <div style={{
          position:"fixed", left:12, right:12, bottom:"calc(env(safe-area-inset-bottom,0px) + 12px)", zIndex:200,
          background:`linear-gradient(135deg,${SURF_HI},${SURFACE})`, border:`1px solid ${BORDER}`, borderRadius:16,
          padding:"12px 14px", boxShadow:SO, display:"flex", alignItems:"center", gap:10,
        }}>
          <MetalIcon name="download" size={32}/>
          <div style={{flex:1, minWidth:0}}>
            <div style={{fontSize:13, fontWeight:800, color:TEXT}}>Встановіть застосунок</div>
            <div style={{fontSize:11, color:DIM, marginTop:2}}>
              {ios && !installPrompt ? 'Поділитися → «На екран Домівка»' : 'Швидкий доступ з головного екрана, без браузера'}
            </div>
          </div>
          {installPrompt && (
            <button onClick={handleInstallClick} style={{
              padding:"8px 14px", borderRadius:10, border:"none", cursor:"pointer",
              fontSize:12, fontWeight:800, color:"#fff", flexShrink:0,
              background:"linear-gradient(135deg,#ff7a5c,#ff5a3c)",
            }}>Встановити</button>
          )}
          <button onClick={()=>setBannerDismissed(true)} aria-label="Закрити" style={{
            width:32, height:32, padding:0, border:"none", cursor:"pointer", flexShrink:0, background:"none",
            display:"flex", alignItems:"center", justifyContent:"center",
          }}><MetalIcon name="cross" size={28}/></button>
        </div>
      )}
    </div>
  );
}

const INP = { width:"100%", background:BG_DEEP, border:`1px solid ${BORDER}`, borderRadius:10, padding:"10px 14px", color:TEXT, fontSize:14, outline:"none", boxSizing:"border-box" };
const LBL = { fontSize:12, color:DIM, marginBottom:6 };
const TRIAL_DAYS = 14;
// Адреси, що збігаються з розділами/службовими шляхами застосунку
const RESERVED_SLUGS = ["admin","api","i","book","www","drivepad","juno","login","auth","cabinet","schedule","home","about","settings","support","help","test","demo"];

// Перший вхід нового майстра — заповнює профіль (клієнти бачать його при
// записі) і бронює slug для публічної сторінки /book/{slug}. Заводить license
// в trial на TRIAL_DAYS — той самий вузол, що читає useLicense()/checkLicenseExpiry.
export function InstructorSetupScreen({ onDone }) {
  // Стиль «Туман» — як у решті застосунку (локальні токени перекривають модульні)
  const T = FOG_STYLE.theme;
  const { BG_DEEP, SURFACE, SURF_HI, BORDER, TEXT, DIM, SO } = T;
  const LBL = { fontSize:12, color:DIM, marginBottom:6 };
  // Рядок списку: підпис ліворуч, поле праворуч (прозоре)
  const ROW = { display:"flex", alignItems:"center", gap:12, minHeight:52, padding:"0 14px", borderBottom:`1px solid ${BORDER}`, cursor:"text" };
  const RL = { fontSize:15, color:TEXT, flexShrink:0, whiteSpace:"nowrap", width:104 };
  const RI = { flex:1, minWidth:0, background:"transparent", border:"none", outline:"none", color:TEXT, fontSize:16, padding:"14px 0", fontFamily:"inherit" };
  const BTN = `linear-gradient(145deg,${T.ACC_HI},${T.ACCENT})`;
  const [name,       setName]       = useState("");
  const [phone,      setPhone]      = useState("");
  const [address,    setAddress]    = useState("");
  const [experience, setExperience] = useState("");
  const [accountType, setAccountType] = useState(ACCOUNT_SOLO);
  const [slug,       setSlug]       = useState("");
  const [slugError,  setSlugError]  = useState("");
  const [saving,     setSaving]     = useState(false);
  const [error,      setError]      = useState("");

  const handleNameChange = (v) => {
    setName(v);
    if (!slug || slug === toSlug(name).slice(0, 60)) setSlug(toSlug(v).slice(0, 60)); // межа правил бази — 60
  };

  const handleSlugChange = (v) => {
    setSlug(v.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').slice(0, 60));
    setSlugError('');
  };

  const phoneFull = (() => { const p = splitPhone(phone); return p.national.length >= p.country.min; })();
  const canSave = name.trim() && phoneFull && slug.length >= 3;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(""); setSlugError("");
    try {
      const iid = auth.currentUser.uid;
      if (RESERVED_SLUGS.includes(slug)) {
        setSlugError("Ця адреса зарезервована. Оберіть іншу.");
        setSaving(false); return;
      }
      // Адреса має бути унікальною. Спершу швидка перевірка, а потім САМЕ резервування
      // (правила бази не дають перезаписати чужий slug, тож навіть при одночасній
      // реєстрації двох людей другий отримає відмову). Резервуємо ДО запису профілю —
      // щоб профіль із чужою адресою не міг зберегтися. Свій же slug (повторна спроба
      // після збою) дозволений.
      const slugSnap = await get(ref(db, `slugs/${slug}`));
      if (slugSnap.exists() && slugSnap.val()?.iid !== iid) {
        setSlugError("Цей slug вже зайнятий. Оберіть інший.");
        setSaving(false); return;
      }
      try {
        await set(ref(db, `slugs/${slug}`), { iid });
      } catch {
        setSlugError("Цей slug вже зайнятий. Оберіть інший.");
        setSaving(false); return;
      }
      const profile = {
        name:       name.trim(),
        phone:      phone.trim(),
        address:    address.trim() || "",
        experience: Number(experience) || 0,
        slug,
      };
      // Ліцензія вже може існувати (напр. після скидання даних) — правила дозволяють майстру
      // лише створити trial, а не перезаписати наявну, тому тоді пишемо тільки профіль.
      const licSnap = await get(iRef("license/status"));
      const payload = { "admin_settings/profile": profile, "admin_settings/accountType": accountType };
      // Новий майстер — без обідньої перерви (увімкнути можна в налаштуваннях). Старі акаунти без цього поля не чіпаємо:
      // для них адмінка й клієнт, як і раніше, вважають обід 12–13 увімкненим.
      if (!licSnap.exists()) payload["admin_settings/lunchEnabled"] = false;
      // Салон: власник одразу стає першим майстром у складі простору
      if (accountType === ACCOUNT_SALON) payload[`staff/${iid}`] = ownerRow(profile.name);
      if (!licSnap.exists()) {
        payload["license/status"] = "trial";
        payload["license/trialEndsAt"] = Date.now() + TRIAL_DAYS * 24 * 3600 * 1000;
      }
      await update(iRef(""), payload);
      await set(ref(db, `instructor_index/${iid}`), {
        name: profile.name, phone: profile.phone, slug, createdAt: Date.now(),
      });
      onDone(profile, accountType);
    } catch {
      setError("Помилка збереження. Перевірте з'єднання.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ minHeight:"100vh", background:FOG_STYLE.wrap, display:"flex", alignItems:"center", justifyContent:"center", padding:"20px", paddingTop:"calc(20px + env(safe-area-inset-top, 0px))", paddingBottom:"calc(20px + env(safe-area-inset-bottom, 0px))" }}>
      <div style={{ background:SURFACE, backdropFilter:"blur(16px)", WebkitBackdropFilter:"blur(16px)", borderRadius:20, padding:"32px clamp(16px,5vw,28px)", width:"100%", maxWidth:400, boxShadow:SO, border:`1px solid ${BORDER}` }}>
        <button onClick={() => signOut(auth).catch(() => {})} disabled={saving} style={{ background:"none", border:"none", color:DIM, fontSize:13, fontWeight:700, cursor:"pointer", padding:"0 0 12px", fontFamily:"inherit" }}>← Назад</button>
        <div style={{ textAlign:"center", marginBottom:28 }}>
          <img src={import.meta.env.BASE_URL + "icon-192.png"} alt="Juno" style={{width:64,height:64,borderRadius:"50%",marginBottom:10,boxShadow:"-3px 5px 14px rgba(0,0,0,0.45)"}}/>
          <div style={{ fontSize:20, fontWeight:800, color:TEXT }}>Налаштування профілю</div>
          <Hint style={{marginTop:6}}>Профіль — ваша візитка: його бачить кожен клієнт, який записується до вас</Hint>
        </div>

        <div style={{ marginBottom:14 }}>
          <div style={LBL}>Як ви працюєте *</div>
          <div style={{ display:"flex", background:BG_DEEP, border:`1px solid ${BORDER}`, borderRadius:12, padding:3 }}>
            {[[ACCOUNT_SOLO,"Один майстер"],[ACCOUNT_SALON,"Салон"]].map(([k,l]) => (
              <button key={k} type="button" onClick={()=>setAccountType(k)} disabled={saving} style={{
                flex:1, padding:"10px 6px", borderRadius:10, border:"none", cursor:"pointer", fontFamily:"inherit", fontSize:13, fontWeight:700,
                background: accountType===k ? BTN : "transparent", color: accountType===k ? T.BTN_TX : DIM,
              }}>{l}</button>
            ))}
          </div>
          <div style={{ fontSize:13, lineHeight:1.4, color:DIM, marginTop:8 }}>
            {accountType===ACCOUNT_SALON ? "Кілька майстрів в одному акаунті: у кожного свій календар, клієнти спільні. Майстрів додасте пізніше." : "Ви працюєте самі: один календар, свої клієнти."}
          </div>
        </div>
        {/* Поля — єдиний список у стилі iOS: підпис ліворуч, значення поруч */}
        <div style={{ background:BG_DEEP, border:`1px solid ${slugError?ACCENT:BORDER}`, borderRadius:14, overflow:"hidden" }}>
          <label style={ROW}>
            <span style={RL}>{accountType===ACCOUNT_SALON ? "Назва *" : "Ім'я *"}</span>
            <input value={name} onChange={e=>handleNameChange(e.target.value)} placeholder={accountType===ACCOUNT_SALON ? "Салон Краса" : "Олександр Коваленко"} style={RI}/>
          </label>
          <div style={ROW}>
            <span style={RL}>Телефон *</span>
            <PhoneField value={phone} onChange={setPhone} placeholder="Номер" style={{ flex:1 }} inputStyle={RI}/>
          </div>
          <label style={ROW}>
            <span style={RL}>Посилання *</span>
            <span style={{ display:"flex", alignItems:"center", flex:1, minWidth:0 }}>
              <span style={{ color:DIM, fontSize:16, flexShrink:0, userSelect:"none" }}>i/</span>
              <input value={slug} onChange={e=>handleSlugChange(e.target.value)} placeholder="ivan-marchenko" style={RI}/>
            </span>
          </label>
          <label style={ROW}>
            <span style={RL}>Місто</span>
            <input value={address} onChange={e=>setAddress(e.target.value)} placeholder="Київ, вул. Хрещатик" style={RI}/>
          </label>
          <label style={{ ...ROW, borderBottom:"none" }}>
            <span style={RL}>Досвід, років</span>
            <input value={experience} onChange={e=>setExperience(e.target.value)} placeholder="5" type="number" min="0" max="50" style={RI}/>
          </label>
        </div>
        <div style={{ fontSize:13, color:slugError?ACCENT:DIM, margin:"8px 4px 24px" }}>
          {slugError || (slug.length >= 3 ? `Посилання: /i/${slug}` : "* — обов'язкові поля")}
        </div>

        {error && <div style={{ fontSize:12, color:ACCENT, textAlign:"center", marginBottom:14, padding:"8px", borderRadius:8, background:"rgba(255,90,60,0.1)" }}>{error}</div>}

        <button onClick={save} disabled={saving||!canSave}
          style={{ width:"100%", padding:"13px", borderRadius:12, background: saving||!canSave ? "rgba(96,165,250,0.3)" : BTN, border:"none", color:T.BTN_TX, fontSize:15, fontWeight:700, cursor: saving||!canSave ? "default":"pointer" }}>
          {saving ? "Зберігаємо..." : "Розпочати роботу →"}
        </button>
      </div>
    </div>
  );
}

const LICENSE_PERIOD_MS = 31 * 24 * 3600 * 1000;
const LICENSE_YEAR_PERIOD_MS = 366 * 24 * 3600 * 1000;

const fmtD = (ts) => ts ? new Date(ts).toLocaleDateString("uk", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

// Рівень для сортування/фільтрів: 0 — немає ліцензії, 1 — режим читання, 2 — пільгова доба,
// 3 — скоро закінчується (≤3 дн.), 4 — все гаразд.
function licenseInfo(license) {
  if (!license) return { key: "none", text: "немає ліцензії", color: DIM, sort: 9e15, until: null, daysLeft: null };
  const st = licenseState(license);
  const tag = license.status === "trial" ? "trial" : license.status === "suspended" ? "призупинено" : "active";
  const d = st.daysLeft;
  if (st.level === "readonly") return { key: "readonly", text: license.status === "suspended" ? "режим читання (призупинено)" : "режим читання", color: ACCENT, sort: st.until || 0, ...st };
  if (st.level === "grace")    return { key: "grace",    text: "пільгова доба", color: "#f59e0b", sort: st.until || 0, ...st };
  if (st.level === "warning")  return { key: "warning",  text: `${tag} · ${d} дн.`, color: "#e8c547", sort: st.until || 0, ...st };
  return { key: license.status === "trial" ? "trial" : "active", text: st.until ? `${tag} · ${d} дн.` : tag, color: license.status === "trial" ? "#e8c547" : "#4caf6b", sort: st.until || 9e14, ...st };
}

const planLabel = (lic) => (lic?.status === "trial" || lic?.plan ? licensePlanLabel(lic) : "—");
// Платіж із журналу: ціна тарифу (старі записи без price — 299 / 2999) і підпис
const payPrice = (p) => (Number.isFinite(p.price) ? p.price : p.periodMs > 40 * DAY_MS ? 2999 : 299);
const payLabel = (p) => `${validTier(p.tier) ? `${PLAN_INFO[p.tier].label}${p.tgbot ? " + бот" : ""} · ` : ""}${p.periodMs > 40 * DAY_MS ? "Рік" : "Місяць"} · ${payPrice(p)}₴`;

function bookingStatusLabel(b) {
  if (b.cancelledBy || b.status === "cancelled") return { text: "скасовано", color: ACCENT };
  if (b.status === "noshow") return { text: "неявка", color: ACCENT };
  if (b.status === "confirmed") return { text: "підтверджено", color: "#4caf6b" };
  if (b.status === "pending")   return { text: "очікує", color: "#e8c547" };
  if (b.status === "completed") return { text: "завершено", color: DIM };
  return { text: b.status || "—", color: DIM };
}

// ─── Деталі майстра в суперадмінці: записи, клієнти, суми ──────────
const fmtMoney = (n) => `${Math.round(n).toLocaleString("uk")}₴`;
const isCancelled = (b) => b.status === "cancelled" || !!b.cancelledBy;

// Ціна запису: збережена (price) або оцінка за тарифом послуги (estimated=true)
function bookingPrice(b, services) {
  // Ручна ціна майстра й записи за пакетом — як у статистиці майстра
  if (b.manualPrice != null || (b.packageId && !b.packageError)) return { value: computeBookingPrice(b, services), estimated: false };
  if (b.price != null && b.price !== "") return { value: Number(b.price) || 0, estimated: false };
  const svc = services.find(x => x.id === b.serviceId);
  if (!svc || !svc.duration) return { value: null, estimated: false };
  const durMin = b.durMin || (b.durationHours ? b.durationHours * 60 : svc.duration);
  return { value: tariffPrice({ ...b, durMin }, services, b.date, b.surcharge || 0), estimated: true }; // тариф на дату (src/pricing.js)
}

const DAY_MS = 86400000;
const dayKey = (ts) => new Date(ts).toLocaleDateString("sv-SE");
// Коли запис створено: createdAt або (запасний варіант) дата запису
const bookingCreatedTs = (b) => b.createdAt || (b.date ? new Date(`${b.date}T12:00:00`).getTime() : 0);
const INACTIVE_DAYS = 14;

// Кількість нових записів по днях за останні `days` днів
function bookingsPerDay(lists, days = 30) {
  const buckets = {};
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) buckets[dayKey(now - i * DAY_MS)] = 0;
  lists.forEach(list => list.forEach(b => {
    if (b.uid === "personal" || isCancelled(b)) return;
    const k = dayKey(bookingCreatedTs(b));
    if (k in buckets) buckets[k]++;
  }));
  return Object.entries(buckets).map(([k, v]) => ({ label: k.slice(5).replace("-", "."), value: v }));
}

function BarChart({ data, height = 56 }) {
  const max = Math.max(1, ...data.map(d => d.value));
  return (
    <div>
      <div style={{ display:"flex", alignItems:"flex-end", gap:2, height }}>
        {data.map((d, i) => (
          <div key={i} title={`${d.label}: ${d.value}`} style={{
            flex:1, minWidth:2, height: Math.max(2, (d.value / max) * height), borderRadius:2,
            background: d.value ? "#4caf6b" : "rgba(255,255,255,0.08)",
          }}/>
        ))}
      </div>
      <div style={{ display:"flex", justifyContent:"space-between", fontSize:9, color:DIM, marginTop:3 }}>
        <span>{data[0]?.label}</span><span>макс. {max} за день</span><span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

function InstructorDetail({ loading, data, iid, onStudentDeleted }) {
  const [toast, toastNode] = useToast();
  const [delStudent, setDelStudent] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [tab, setTab] = useState("bookings");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const today = new Date().toLocaleDateString("sv-SE");
  const month = today.slice(0, 7);

  const list = data?.list || [];
  const services = data?.services || [];

  const rows = list.map(b => ({ b, price: bookingPrice(b, services), cancelled: isCancelled(b) }));
  const active = rows.filter(r => !r.cancelled);
  const sum = (arr) => arr.reduce((t, r) => t + (r.b.status === "noshow" ? 0 : r.price.value || 0), 0); // неявка — не дохід
  const monthRows = active.filter(r => (r.b.date || "").startsWith(month));

  // Клієнти — з записів (ім'я/телефон/uid у записах є завжди)
  const studentMap = {};
  rows.forEach(r => {
    const key = r.b.uid || r.b.phone || r.b.studentName;
    if (!key) return;
    const st = studentMap[key] || (studentMap[key] = { key, uid: r.b.uid && r.b.uid !== "personal" ? r.b.uid : null, name: r.b.studentName || "Клієнт", phone: r.b.phone || "", count: 0, cancelled: 0, sum: 0, last: "" });
    if (r.cancelled) st.cancelled++; else { st.count++; st.sum += r.b.status === "noshow" ? 0 : r.price.value || 0; }
    if ((r.b.date || "") > st.last) st.last = r.b.date || "";
    if (!st.phone && r.b.phone) st.phone = r.b.phone;
  });
  const students = Object.values(studentMap).sort((a, b) => b.last.localeCompare(a.last));

  const q = query.trim().toLowerCase();
  const matchQ = (r) => !q || `${r.b.studentName || ""} ${r.b.phone || ""} ${r.b.serviceName || ""}`.toLowerCase().includes(q);
  const shown = rows.filter(r =>
    (filter === "all" ? true
      : filter === "upcoming" ? !r.cancelled && (r.b.date || "") >= today
      : filter === "past" ? !r.cancelled && (r.b.date || "") < today
      : r.cancelled) && matchQ(r));

  const chip = (id, label, cur, set) => (
    <button key={id} onClick={() => set(id)} style={{
      padding:"5px 10px", borderRadius:14, fontSize:11, fontWeight:700, cursor:"pointer",
      border:`1px solid ${cur === id ? ACCENT : BORDER}`,
      background: cur === id ? "rgba(255,90,60,0.15)" : "transparent", color: cur === id ? ACCENT : DIM,
    }}>{label}</button>
  );

  if (loading) return <div style={{ color:DIM, fontSize:12, textAlign:"center", padding:12 }}>Завантаження…</div>;

  return (
    <div style={{ marginTop:12, paddingTop:12, borderTop:`1px solid ${BORDER}` }}>
      <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:12 }}>
        {[["Записів", active.length], ["У цьому місяці", monthRows.length], ["Клієнтів", students.length],
          ["Сума за місяць", fmtMoney(sum(monthRows))], ["Сума всього", fmtMoney(sum(active))]].map(([l, v]) => (
          <div key={l} style={{ flex:"1 1 80px", padding:"8px 10px", borderRadius:10, background:"rgba(255,255,255,0.04)", border:`1px solid ${BORDER}` }}>
            <div style={{ fontSize:10, color:DIM }}>{l}</div>
            <div style={{ fontSize:15, fontWeight:800, color:TEXT }}>{v}</div>
          </div>
        ))}
      </div>

      <div style={{ marginBottom:12 }}>
        <div style={{ fontSize:11, color:DIM, marginBottom:4 }}>Нові записи за 30 днів</div>
        <BarChart data={bookingsPerDay([list], 30)} />
      </div>

      <div style={{ display:"flex", gap:6, marginBottom:10 }}>
        {chip("bookings", `Записи · ${rows.length}`, tab, setTab)}
        {chip("students", `Клієнти · ${students.length}`, tab, setTab)}
      </div>

      <input value={query} onChange={e => { setQuery(e.target.value); setLimit(50); }} placeholder="Пошук: ім'я, телефон, послуга"
        style={{ width:"100%", boxSizing:"border-box", background:BG_DEEP, border:`1px solid ${BORDER}`, borderRadius:10, padding:"8px 12px", color:TEXT, fontSize:13, outline:"none", marginBottom:10 }}/>

      {tab === "bookings" && (
        <>
          <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:8 }}>
            {[["all", "Усі"], ["upcoming", "Майбутні"], ["past", "Минулі"], ["cancelled", "Скасовані"]].map(([id, l]) => chip(id, l, filter, id2 => { setFilter(id2); setLimit(50); }))}
          </div>
          {shown.length === 0 && <div style={{ color:DIM, fontSize:12, textAlign:"center", padding:12 }}>Записів нема</div>}
          {shown.slice(0, limit).map(({ b, price }) => {
            const bs = bookingStatusLabel(b);
            return (
              <div key={`${b.uid}-${b.bookingId}`} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, padding:"8px 0", borderBottom:`1px solid ${BORDER}` }}>
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:13, color:TEXT, fontWeight:600 }}>{b.studentName || "Клієнт"} <span style={{ color:DIM, fontWeight:400 }}>· {b.serviceName || b.serviceType || ""}</span></div>
                  <div style={{ fontSize:11, color:DIM, marginTop:2 }}>{b.date || "—"} о {b.time || "—"}{b.phone ? ` · ${b.phone}` : ""}</div>
                  {b.studentNote && <div style={{ fontSize:11, color:"#e8c547", marginTop:2, display:"flex", alignItems:"flex-start", gap:5 }}><MetalIcon name="chat" size={16}/><span>{b.studentNote}</span></div>}
                </div>
                <div style={{ textAlign:"right", flexShrink:0 }}>
                  <div style={{ fontSize:13, fontWeight:800, color:TEXT }}>{price.value == null ? "—" : `${price.estimated ? "≈" : ""}${fmtMoney(price.value)}`}</div>
                  <div style={{ fontSize:11, fontWeight:700, color:bs.color }}>{bs.text}</div>
                </div>
              </div>
            );
          })}
          {shown.length > limit && (
            <button onClick={() => setLimit(l => l + 50)} style={{ width:"100%", marginTop:8, padding:"8px", borderRadius:8, background:"rgba(255,255,255,0.05)", border:`1px solid ${BORDER}`, color:TEXT, fontSize:12, fontWeight:700, cursor:"pointer" }}>
              Показати ще ({shown.length - limit})
            </button>
          )}
        </>
      )}

      {tab === "students" && (
        <>
          {students.filter(st => !q || `${st.name} ${st.phone}`.toLowerCase().includes(q)).length === 0 && (
            <div style={{ color:DIM, fontSize:12, textAlign:"center", padding:12 }}>Клієнтів нема</div>
          )}
          {students.filter(st => !q || `${st.name} ${st.phone}`.toLowerCase().includes(q)).map(st => (
            <div key={st.key} onClick={() => { setTab("bookings"); setFilter("all"); setQuery(st.name); }}
              style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, padding:"8px 0", borderBottom:`1px solid ${BORDER}`, cursor:"pointer" }}>
              <div style={{ minWidth:0 }}>
                <div style={{ fontSize:13, color:TEXT, fontWeight:600 }}>{st.name}</div>
                <div style={{ fontSize:11, color:DIM, marginTop:2 }}>{st.phone || "—"}{st.last ? ` · останній: ${st.last}` : ""}</div>
              </div>
              <div style={{ textAlign:"right", flexShrink:0 }}>
                <div style={{ fontSize:13, fontWeight:800, color:TEXT }}>{fmtMoney(st.sum)}</div>
                <div style={{ fontSize:11, color:DIM }}>{st.count} зап.{st.cancelled ? ` · скас. ${st.cancelled}` : ""}</div>
              </div>
              {st.uid && (
                <button title="Видалити клієнта" onClick={e => { e.stopPropagation(); setDelStudent({ uid: st.uid, name: st.name }); }}
                  style={{ flexShrink:0, width:32, height:32, borderRadius:8, border:"1px solid rgba(239,68,68,0.4)", background:"rgba(239,68,68,0.1)", color:"#f87171", cursor:"pointer", fontSize:14 }}><MetalIcon name="trash" size={22}/></button>
              )}
            </div>
          ))}
        </>
      )}
      {delStudent && (
        <Modal open onClose={() => !delBusy && setDelStudent(null)} sheet size="md" z={400} footer={<>
          <Btn variant="ghost" flex={1} disabled={delBusy} onClick={() => setDelStudent(null)}>Скасувати</Btn>
          <Btn variant="primary" flex={1} accent="#ef4444" disabled={delBusy} onClick={async () => {
            setDelBusy(true);
            try { await deleteAccountRequest({ type:"student", iid, uid: delStudent.uid }); onStudentDeleted?.(iid, delStudent.uid); setDelStudent(null); }
            catch { toast("Не вдалося видалити клієнта", true); }
            setDelBusy(false);
          }}>{delBusy ? "Видалення…" : "Видалити"}</Btn>
        </>}>
          <div style={{ textAlign:"center" }}>
            <div style={{ marginBottom:8, lineHeight:1 }}><MetalIcon name="trash" size={40}/></div>
            <div style={{ fontSize:16, fontWeight:800, color:TEXT, marginBottom:4 }}>Видалити клієнта?</div>
            <div style={{ fontSize:13, color:DIM, marginBottom:12, overflowWrap:"anywhere" }}>{delStudent.name}</div>
          </div>
          <Hint tone="warn">Профіль, записи, чат і сповіщення клієнта зникнуть назавжди</Hint>
        </Modal>
      )}
      {toastNode}
    </div>
  );
}

// Панель вендора SaaS — список усіх зареєстрованих майстрів (instructor_index)
// з їх поточним статусом ліцензії, і кнопки ручного продовження/призупинення
// (для майстрів, що платять поза автоматичними LiqPay/Monobank вебхуками,
// або для пробного продовження).
export function SuperAdminScreen() {
  const [toast, toastNode] = useToast();
  const [confirm, confirmNode] = useConfirm();
  const [index, setIndex] = useState(null);
  const [licenses, setLicenses] = useState({});
  const [busyIid, setBusyIid] = useState(null);
  const [delInst, setDelInst] = useState(null);
  const [delInstText, setDelInstText] = useState("");
  const [delInstBusy, setDelInstBusy] = useState(false);
  const doDeleteInstructor = async () => {
    setDelInstBusy(true);
    try {
      await deleteAccountRequest({ type: "instructor", iid: delInst.iid });
      setLicenses(prev => { const n = { ...prev }; delete n[delInst.iid]; return n; });
      setDelInst(null); setDelInstText("");
    } catch { toast("Не вдалося видалити майстра", true); }
    setDelInstBusy(false);
  };
  // Нічна резервна копія (functions: nightlyBackup) — вмикається тут
  const [backupOn, setBackupOn] = useState(null);
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupRequestedAt, setBackupRequestedAt] = useState(0);
  // Звернення з форми на лендингу (function submitContact → system/contactMessages)
  const [messages, setMessages] = useState([]);
  useEffect(() => onValue(ref(db, "system/contactMessages"), snap => {
    const v = snap.val() || {};
    setMessages(Object.entries(v).map(([id, m]) => ({ id, ...m })).sort((a, b) => b.at - a.at));
  }), []);
  const newMessages = messages.filter(m => m.status !== "done").length;
  // Журнал помилок з браузерів (function reportError → system/errorLog), групи за відбитком
  const [errorLog, setErrorLog] = useState([]);
  useEffect(() => onValue(ref(db, "system/errorLog"), snap => {
    const v = snap.val() || {};
    setErrorLog(Object.entries(v).map(([id, e]) => ({ id, ...e, fresh: Date.now() - (e.last || 0) < 86400000 })).sort((a, b) => (b.last || 0) - (a.last || 0)));
  }), []);
  const recentErrors = errorLog.filter(e => e.fresh).length;
  // Копія "зараз": чекаємо, поки статус оновиться пізніше за запит (максимум 10 хв)
  const backupPending = backupRequestedAt > (backupStatus?.at || 0) && Date.now() - backupRequestedAt < 10 * 60000;
  const backupNow = () => set(ref(db, "system/backupRequest"), Date.now()).catch(() => toast("Не вдалося запустити копію", true));
  useEffect(() => {
    const u1 = onValue(ref(db, "system/backupEnabled"), snap => setBackupOn(snap.val() === true));
    const u2 = onValue(ref(db, "system/backupStatus"), snap => setBackupStatus(snap.val()));
    const u3 = onValue(ref(db, "system/backupRequest"), snap => setBackupRequestedAt(snap.val() || 0));
    return () => { u1(); u2(); u3(); };
  }, []);
  const toggleBackup = () => set(ref(db, "system/backupEnabled"), !backupOn).catch(() => toast("Не вдалося змінити налаштування резервної копії", true));
  const [expandedIid, setExpandedIid] = useState(null);
  const [bookingsCache, setBookingsCache] = useState({});
  const [loadingBookingsIid, setLoadingBookingsIid] = useState(null);

  useEffect(() => {
    return onValue(ref(db, "instructor_index"), snap => setIndex(snap.val() || {}));
  }, []);

  useEffect(() => {
    if (!index) return;
    const unsubs = Object.keys(index).map(iid =>
      onValue(ref(db, `instructors/${iid}/license`), snap => {
        setLicenses(prev => ({ ...prev, [iid]: snap.val() }));
      })
    );
    return () => unsubs.forEach(u => u());
  }, [index]);

  const licErr = () => toast("Не вдалося змінити підписку", true);
  const extend = async (iid, plan = "month") => {
    setBusyIid(iid);
    const now = Date.now();
    const lic = licenses[iid];
    // Залишок не згорає: ні пробні дні, ні оплачений строк призупиненої підписки
    const until = lic?.status === "trial" ? lic.trialEndsAt : lic?.expiresAt;
    const base = until > now ? until : now;
    await update(ref(db, `instructors/${iid}/license`), {
      status: "active", provider: "manual", lastPaymentAt: now,
      plan: plan === "year" ? "yearly" : "monthly",
      expiresAt: base + (plan === "year" ? LICENSE_YEAR_PERIOD_MS : LICENSE_PERIOD_MS),
    }).catch(licErr);
    setBusyIid(null);
  };

  // Зменшити термін на місяць (скасувати помилково додану оплату). Для trial — trialEndsAt.
  const shrink = async (iid) => {
    const lic = licenses[iid];
    const field = lic?.status === "trial" ? "trialEndsAt" : "expiresAt";
    if (!lic || !lic[field]) return;
    if (!(await confirm({ title: "Зменшити термін підписки на місяць?", okLabel: "Зменшити", danger: true }))) return;
    setBusyIid(iid);
    await update(ref(db, `instructors/${iid}/license`), { [field]: lic[field] - LICENSE_PERIOD_MS }).catch(licErr);
    setBusyIid(null);
  };

  const suspend = async (iid) => {
    if (!(await confirm({ title: "Призупинити підписку?", text: "Майстер перейде в режим читання одразу.", okLabel: "Призупинити", danger: true }))) return;
    setBusyIid(iid);
    await update(ref(db, `instructors/${iid}/license`), { status: "suspended" }).catch(licErr);
    setBusyIid(null);
  };

  // Записи (бронювання) майстра — вантажимо один раз при розгортанні
  // картки і кешуємо, щоб повторний клік не робив зайвий запит.
  const fetchInstructorBookings = async (iid) => {
    try {
      const [snap, svcSnap] = await Promise.all([
        get(ref(db, `instructors/${iid}/bookings`)),
        get(ref(db, `instructors/${iid}/admin_data/services`)).catch(() => null),
      ]);
      const data = snap.val() || {};
      const services = Object.values(svcSnap?.val() || {});
      const list = [];
      Object.entries(data).forEach(([uid, userBookings]) => {
        if (uid === "personal" || !userBookings || typeof userBookings !== "object") return;
        Object.entries(userBookings).forEach(([bookingId, b]) => {
          if (!b) return;
          list.push({ bookingId, uid, ...b });
        });
      });
      list.sort((a, b) => `${b.date || ""}${b.time || ""}`.localeCompare(`${a.date || ""}${a.time || ""}`));
      return { list, services };
    } catch {
      return null; // не прочитали — не «немає записів»
    }
  };

  const toggleBookings = async (iid) => {
    if (expandedIid === iid) { setExpandedIid(null); return; }
    setExpandedIid(iid);
    if (bookingsCache[iid]) return;
    setLoadingBookingsIid(iid);
    const res = await fetchInstructorBookings(iid);
    if (res) setBookingsCache(prev => ({ ...prev, [iid]: res }));
    else { toast("Не вдалося завантажити записи", true); setExpandedIid(cur => cur === iid ? null : cur); }
    setLoadingBookingsIid(cur => cur === iid ? null : cur);
  };

  // Статистика по всіх майстрах: вантажимо записи тих, кого ще нема в кеші (по 5 паралельно)
  const [statsLoading, setStatsLoading] = useState(false);
  const loadAllStats = async () => {
    setStatsLoading(true);
    let failed = false;
    const missing = Object.keys(index || {}).filter(id => !bookingsCache[id]);
    for (let i = 0; i < missing.length; i += 5) {
      const chunk = missing.slice(i, i + 5);
      const results = await Promise.all(chunk.map(id => fetchInstructorBookings(id)));
      failed ||= results.some(r => !r);
      setBookingsCache(prev => { const n = { ...prev }; chunk.forEach((id, k) => { if (results[k]) n[id] = results[k]; }); return n; });
    }
    if (failed) toast("Не вдалося завантажити записи", true);
    setStatsLoading(false);
  };

  const [filter, setFilter] = useState("all");
  const allRows = index
    ? Object.entries(index).map(([iid, info]) => ({ iid, info, li: licenseInfo(licenses[iid]) }))
        // найтерміновіші зверху: режим читання → пільгова доба → скоро закінчується → решта за терміном
        .sort((a, b) => a.li.sort - b.li.sort)
    : [];
  const counts = allRows.reduce((acc, r) => { acc[r.li.key] = (acc[r.li.key] || 0) + 1; return acc; }, {});
  const isPaying = r => licenses[r.iid]?.status === "active" && r.li.key !== "readonly" && r.li.key !== "grace"; // разом із тими, кому лишилось ≤3 дні
  const paying = allRows.filter(isPaying);
  const mrr = paying.reduce((sum, r) => sum + licenseMonthly(licenses[r.iid]), 0);
  const statsReady = allRows.length > 0 && allRows.every(r => bookingsCache[r.iid]);
  // Неактивний: акаунт старший за INACTIVE_DAYS, а нових записів за цей час не було
  const isInactive = (iid, info) => {
    const c = bookingsCache[iid];
    if (!c) return false;
    if ((info?.createdAt || 0) > Date.now() - INACTIVE_DAYS * DAY_MS) return false;
    const last = Math.max(0, ...c.list.filter(b => !isCancelled(b)).map(bookingCreatedTs));
    return last < Date.now() - INACTIVE_DAYS * DAY_MS;
  };
  const inactiveCount = statsReady ? allRows.filter(r => isInactive(r.iid, r.info)).length : null;
  const payments = [];
  Object.entries(licenses).forEach(([iid, lic]) => {
    Object.entries(lic?.paymentLog || {}).forEach(([key, p]) => {
      payments.push({ key, iid, name: index?.[iid]?.name || "—", ...p });
    });
  });
  payments.sort((a, b) => b.at - a.at);
  const FILTERS = [
    ["all", "Усі", allRows.length],
    ["attention", "Потребують уваги", (counts.warning || 0) + (counts.grace || 0) + (counts.readonly || 0)],
    ["active", "Активні", paying.length],
    ["trial", "Trial", counts.trial || 0],
    ["readonly", "Читання", counts.readonly || 0],
    ["inactive", "Неактивні", inactiveCount == null ? "?" : inactiveCount],
  ];
  const rows = allRows.filter(r =>
    filter === "all" ? true
    : filter === "attention" ? ["warning", "grace", "readonly"].includes(r.li.key)
    : filter === "inactive" ? isInactive(r.iid, r.info)
    : filter === "active" ? isPaying(r)
    : r.li.key === filter);

  const TABS = [
    ["overview", "home", "Огляд", "#5b9bff"],
    ["instructors", "users", "Майстри", "#4caf6b"],
    ["payments", "card", "Платежі", "#f7c948"],
    ["messages", "mail", "Звернення", "#2dd4bf"],
    ["errors", "warn", "Помилки", "#ff5a3c"],
    ["service", "gear", "Сервіс", "#c084fc"],
  ];
  const [section, setSection] = useState(() => { try { return sessionStorage.getItem("sa_tab") || "overview"; } catch { return "overview"; } });
  const go = (id, f) => {
    setSection(id);
    if (f) setFilter(f);
    try { sessionStorage.setItem("sa_tab", id); } catch { /* sessionStorage недоступний */ }
    window.scrollTo?.({ top: 0 });
  };
  const tint = (c, pct = 34) => `linear-gradient(135deg,color-mix(in srgb,${c} ${Math.round(pct*0.6)}%,rgba(16,17,19,0.55)) 0%,rgba(16,17,19,0.55) 100%)`;
  const tile = (label, value, color, sub, onClick) => (
    <div key={label} onClick={onClick} style={{
      flex:"1 1 140px", padding:"12px 14px", borderRadius:14, cursor: onClick ? "pointer" : "default",
      background: tint(color), border:`1px solid color-mix(in srgb,${color} 45%,transparent)`, boxShadow:SO,
    }}>
      <div style={{ fontSize:11, color:"rgba(255,255,255,0.65)" }}>{label}</div>
      <div style={{ fontSize:22, fontWeight:800, color }}>{value}</div>
      {sub && <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginTop:2 }}>{sub}</div>}
    </div>
  );
  const panel = (color, children, extra = {}) => (
    <div style={{ background: tint(color, 18), borderRadius:16, padding:"14px 16px", marginBottom:14, border:`1px solid color-mix(in srgb,${color} 30%,transparent)`, boxShadow:SO, ...extra }}>{children}</div>
  );
  const attentionRows = allRows.filter(r => ["warning", "grace", "readonly"].includes(r.li.key));
  const payTotal = payments.filter(p => !p.reversedAt).reduce((t, p) => t + payPrice(p), 0);

  return (
    <div style={{ minHeight:"100vh", background:"#0a0b0d", position:"relative", isolation:"isolate", paddingBottom:"calc(24px + env(safe-area-inset-bottom, 0px))" }}>
      <div aria-hidden="true" style={{ position:"fixed", inset:0, zIndex:-1, pointerEvents:"none",
        background:"radial-gradient(48vmax 48vmax at 4% 2%,rgba(255,90,60,0.7),transparent 68%),radial-gradient(44vmax 44vmax at 98% 84%,rgba(122,77,255,0.7),transparent 68%),radial-gradient(30vmax 30vmax at 40% 104%,rgba(20,184,166,0.65),transparent 68%),#0a0b0d" }}/>
      <div style={{ position:"sticky", top:0, zIndex:30, background:"rgba(10,11,13,0.55)", backdropFilter:"blur(16px)", WebkitBackdropFilter:"blur(16px)", padding:"calc(12px + env(safe-area-inset-top, 0px)) 16px 10px", borderBottom:`1px solid ${BORDER}` }}>
        <div style={{ maxWidth:640, margin:"0 auto" }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
            <div style={{ fontSize:18, fontWeight:800, color:TEXT, display:"flex", alignItems:"center", gap:8 }}><MetalIcon name="globe" size={30}/>Суперадмінка</div>
            <button onClick={() => signOut(auth)} style={{ background:"none", border:`1px solid ${BORDER}`, borderRadius:8, color:DIM, padding:"5px 11px", fontSize:12, cursor:"pointer" }}>Вийти</button>
          </div>
          <div style={{ display:"flex", gap:6, overflowX:"auto", WebkitOverflowScrolling:"touch" }}>
            {TABS.map(([id, icon, label, color]) => {
              const on = section === id;
              const badge = id === "instructors" ? allRows.length : id === "payments" ? payments.length : id === "messages" ? (newMessages || null) : id === "errors" ? (recentErrors || null) : id === "overview" && attentionRows.length ? attentionRows.length : null;
              return (
                <button key={id} onClick={() => go(id)} style={{
                  flex:"1 0 auto", display:"flex", alignItems:"center", justifyContent:"center", gap:6,
                  padding:"8px 12px", borderRadius:12, fontSize:13, fontWeight:800, cursor:"pointer", whiteSpace:"nowrap",
                  border:`1.5px solid ${on ? color : "transparent"}`,
                  background: on ? `color-mix(in srgb,${color} 22%,${BG_DEEP})` : "rgba(255,255,255,0.04)",
                  color: on ? color : DIM,
                }}>
                  <MetalIcon name={icon} size={20}/>{label}
                  {badge != null && <span style={{ fontSize:10, padding:"1px 6px", borderRadius:9, background: on ? color : "rgba(255,255,255,0.12)", color: on ? "#0b0b0d" : TEXT }}>{badge}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div style={{ maxWidth:640, margin:"0 auto", padding:"16px 16px 0" }}>
        {index === null && <div style={{ color:DIM, textAlign:"center", padding:40 }}>Завантаження…</div>}

        {section === "overview" && index !== null && (
          <>
            <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginBottom:14 }}>
              {tile("Майстрів", allRows.length, "#5b9bff", `trial: ${counts.trial || 0}`, () => go("instructors", "all"))}
              {tile("Платних", paying.length, "#4caf6b", "активні підписки", () => go("instructors", "active"))}
              {tile("≈ Дохід / міс", `${Math.round(mrr)}₴`, "#f7c948", "за тарифами Соло, Салон, Про")}
              {tile("Потребують уваги", attentionRows.length, attentionRows.length ? "#ff5a3c" : "#4caf6b", "закінчуються / прострочені", () => go("instructors", "attention"))}
              {tile("Неактивні", inactiveCount == null ? "?" : inactiveCount, "#c084fc", `без записів ${INACTIVE_DAYS}+ дн.`, () => go("instructors", "inactive"))}
              {tile("Платежів", payments.length, "#2dd4bf", payments.length ? `≈ ${payTotal}₴ за тарифами` : "журнал з v01.10.8", () => go("payments"))}
            </div>

            {panel("#4caf6b", <>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:12, marginBottom: statsReady ? 10 : 0 }}>
                <div style={{ fontSize:14, fontWeight:800, color:TEXT, display:"flex", alignItems:"center", gap:7 }}><MetalIcon name="chart" size={22}/>Нові записи за 30 днів</div>
                {!statsReady && (
                  <button onClick={loadAllStats} disabled={statsLoading || !allRows.length}
                    style={{ padding:"6px 12px", borderRadius:8, background:"rgba(76,175,107,0.2)", border:"1px solid rgba(76,175,107,0.45)", color:"#4caf6b", fontSize:12, fontWeight:700, cursor: statsLoading ? "default" : "pointer" }}>
                    {statsLoading ? "Завантаження…" : "Завантажити"}
                  </button>
                )}
              </div>
              {statsReady ? (() => {
                const data = bookingsPerDay(allRows.map(r => bookingsCache[r.iid].list), 30);
                const total30 = data.reduce((t, d) => t + d.value, 0);
                return (<>
                  <div style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginBottom:6 }}>Усього нових записів: <b style={{ color:TEXT }}>{total30}</b></div>
                  <BarChart data={data} height={70} />
                </>);
              })() : <Hint style={{marginTop:6}}>Записи всіх майстрів для графіка і вкладки «Неактивні»</Hint>}
            </>)}

            {panel(attentionRows.length ? "#ff5a3c" : "#4caf6b", <>
              <div style={{ fontSize:14, fontWeight:800, color:TEXT, marginBottom:8, display:"flex", alignItems:"center", gap:7 }}>{attentionRows.length ? <span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="warn" size={22}/>Потребують уваги</span> : <span style={{display:"inline-flex",alignItems:"center",gap:7}}><MetalIcon name="checkCircle" size={22}/>Усе гаразд — нема прострочених підписок</span>}</div>
              {attentionRows.slice(0, 8).map(({ iid, info, li: st }) => (
                <div key={iid} onClick={() => go("instructors", "attention")} style={{ display:"flex", justifyContent:"space-between", gap:8, padding:"7px 0", borderTop:`1px solid ${BORDER}`, cursor:"pointer" }}>
                  <div style={{ fontSize:13, fontWeight:600, color:TEXT }}>{info.name || "—"}</div>
                  <div style={{ fontSize:12, fontWeight:800, color:st.color, textAlign:"right" }}>{st.text}</div>
                </div>
              ))}
            </>)}
          </>
        )}

        {section === "instructors" && index !== null && (
          <>
            {allRows.length === 0 && <div style={{ color:DIM, textAlign:"center", padding:40 }}>Ще немає зареєстрованих майстрів</div>}
            {allRows.length > 0 && (
              <div style={{ display:"flex", gap:6, marginBottom:14, flexWrap:"wrap" }}>
                {FILTERS.map(([id, label, n]) => {
                  const col = { all:"#5b9bff", attention:"#ff5a3c", active:"#4caf6b", trial:"#f7c948", readonly:"#ef4444", inactive:"#c084fc" }[id];
                  const on = filter === id;
                  return (
                    <button key={id} onClick={() => setFilter(id)} style={{
                      padding:"6px 11px", borderRadius:16, fontSize:12, fontWeight:700, cursor:"pointer",
                      border:`1px solid ${on ? col : BORDER}`,
                      background: on ? `color-mix(in srgb,${col} 22%,${BG_DEEP})` : "transparent",
                      color: on ? col : DIM,
                    }}>{label} · {n}</button>
                  );
                })}
              </div>
            )}
        {rows.map(({ iid, info, li: st }) => {
          const lic = licenses[iid];
          const busy = busyIid === iid;
          return (
            <div key={iid} style={{ background:`linear-gradient(135deg,color-mix(in srgb,${st.color} 14%,rgba(38,40,44,0.6)),rgba(30,32,36,0.6))`, backdropFilter:"blur(14px)", WebkitBackdropFilter:"blur(14px)", borderRadius:16, padding:"16px 18px", marginBottom:12, border:`1px solid color-mix(in srgb,${st.color} 28%,transparent)`, borderLeft:`5px solid ${st.color}`, boxShadow:SO }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:12 }}>
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:15, fontWeight:700, color:TEXT }}>{info.name || "—"}</div>
                  <div style={{ fontSize:12, color:DIM, marginTop:2 }}>{info.phone || "—"} · /i/{info.slug || "—"}</div>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ fontSize:12, fontWeight:700, color:st.color }}>{st.text}</div>
                  {isInactive(iid, info) && <div style={{ fontSize:11, color:"#e8c547", marginTop:2, display:"flex", alignItems:"center", gap:4 }}><MetalIcon name="moon" size={16}/>без нових записів {INACTIVE_DAYS}+ дн.</div>}
                </div>
              </div>
              {lic && (
                <div style={{ display:"flex", flexWrap:"wrap", gap:"4px 14px", marginTop:10, fontSize:11, color:DIM }}>
                  <span>{lic.status === "trial" ? "Trial до" : "Оплачено до"}: <b style={{ color:TEXT }}>{fmtD(st.until)}</b></span>
                  <span>Тариф: <b style={{ color:TEXT }}>{planLabel(lic)}</b></span>
                  {lic.lastPaymentAt && <span>Остання оплата: <b style={{ color:TEXT }}>{fmtD(lic.lastPaymentAt)}</b>{lic.provider ? ` (${lic.provider})` : ""}</span>}
                </div>
              )}
              <div style={{ display:"flex", gap:6, marginTop:12, flexWrap:"wrap" }}>
                <button onClick={() => extend(iid, "month")} disabled={busy}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(76,175,107,0.15)", border:`1px solid rgba(76,175,107,0.3)`, color:"#4caf6b", fontSize:12, fontWeight:700, cursor: busy?"default":"pointer" }}>
                  + Місяць
                </button>
                <button onClick={() => extend(iid, "year")} disabled={busy}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(76,175,107,0.15)", border:`1px solid rgba(76,175,107,0.3)`, color:"#4caf6b", fontSize:12, fontWeight:700, cursor: busy?"default":"pointer" }}>
                  + Рік
                </button>
                <button onClick={() => shrink(iid)} disabled={busy || !lic || !(lic.status === "trial" ? lic.trialEndsAt : lic.expiresAt)}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(247,201,72,0.12)", border:"1px solid rgba(247,201,72,0.35)", color:"#f7c948", fontSize:12, fontWeight:700, cursor: busy?"default":"pointer" }}>
                  − Місяць
                </button>
                <button onClick={() => suspend(iid)} disabled={busy || lic?.status === "suspended"}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(255,90,60,0.1)", border:`1px solid rgba(255,90,60,0.25)`, color:ACCENT, fontSize:12, fontWeight:700, cursor: (busy||lic?.status==="suspended")?"default":"pointer", opacity: lic?.status==="suspended"?0.5:1 }}>
                  Призупинити
                </button>
                <button onClick={() => { setDelInst({ iid, name: info.name || "—" }); setDelInstText(""); }}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(239,68,68,0.1)", border:"1px solid rgba(239,68,68,0.4)", color:"#f87171", fontSize:12, fontWeight:700, cursor:"pointer" }}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="trash" size={20}/>Видалити</span>
                </button>
                <button onClick={() => toggleBookings(iid)}
                  style={{ flex:"1 1 70px", padding:"8px", borderRadius:8, background:"rgba(91,155,255,0.15)", border:"1px solid rgba(91,155,255,0.35)", color:"#5b9bff", fontSize:12, fontWeight:700, cursor:"pointer" }}>
                  {expandedIid === iid ? "Сховати записи" : <span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="clipboard" size={20}/>Записи</span>}
                </button>
              </div>

              {expandedIid === iid && (
                <InstructorDetail loading={loadingBookingsIid === iid} data={bookingsCache[iid]} iid={iid} onStudentDeleted={(id, uid) => setBookingsCache(prev => prev[id] ? ({ ...prev, [id]: { ...prev[id], list: prev[id].list.filter(b => b.uid !== uid) } }) : prev)} />
              )}
            </div>
          );
        })}
          </>
        )}

        {section === "payments" && (
          <>
            <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginBottom:14 }}>
              {tile("Платежів", payments.length, "#2dd4bf", "у журналі")}
              {tile("≈ Сума", `${payTotal}₴`, "#f7c948", "за тарифами, без повернених")}
              {tile("Повернень", payments.filter(p => p.reversedAt).length, "#ff5a3c")}
            </div>
            {panel("#f7c948", <>
              {payments.length === 0 && <div style={{ fontSize:12, color:DIM }}>Поки немає платежів у журналі (він ведеться з оновлення v01.10.8).</div>}
              {payments.slice(0, 50).map(p => (
                <div key={`${p.iid}-${p.key}`} style={{ display:"flex", justifyContent:"space-between", gap:8, padding:"8px 0", borderBottom:`1px solid ${BORDER}`, opacity: p.reversedAt ? 0.55 : 1 }}>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13, color:TEXT, fontWeight:700 }}>{p.name}</div>
                    <div style={{ fontSize:11, color:DIM }}>{new Date(p.at).toLocaleString("uk")} · {p.provider}</div>
                  </div>
                  <div style={{ textAlign:"right", flexShrink:0 }}>
                    <div style={{ fontSize:13, fontWeight:800, color:TEXT }}>{payLabel(p)}</div>
                    <div style={{ fontSize:11, fontWeight:700, color: p.reversedAt ? ACCENT : "#4caf6b" }}>{p.reversedAt ? "повернено" : "до " + fmtD(p.newExpiresAt)}</div>
                  </div>
                </div>
              ))}
              <Hint style={{marginTop:8}}>Суми в журналі — за тарифом, тестові платежі по 1₴ теж</Hint>
            </>)}
          </>
        )}

        {section === "messages" && (
          <>
            {messages.length === 0 && panel("#2dd4bf", <div style={{ fontSize:13, color:"rgba(255,255,255,0.65)" }}>Поки немає звернень (форма на лендингу й кнопка «Скарги та пропозиції»).</div>)}
            {messages.slice(0, 100).map(m => (
              <div key={m.id}>{panel(m.status === "done" ? "#5a5c62" : "#2dd4bf", <>
                <div style={{ display:"flex", justifyContent:"space-between", gap:8, alignItems:"flex-start" }}>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:14, fontWeight:800, color:TEXT }}>{m.name}</div>
                    {m.kind && (
                      <div style={{ fontSize:12, fontWeight:800, marginTop:2, color: m.kind === "complaint" ? "#f87171" : m.kind === "bug" ? "#f7c948" : "#4caf6b" }}>
                        {`${m.kind === "complaint" ? "Скарга" : m.kind === "bug" ? "Помилка" : "Ідея"} · ${m.app === "client" ? "клієнт" : "майстер"}${m.version ? ` · ${m.version}` : ""}`}
                      </div>
                    )}
                    {m.iid && m.iid !== m.uid && <div style={{ fontSize:12, color:"rgba(255,255,255,0.6)", marginTop:2 }}>{`Акаунт: ${index?.[m.iid]?.name || m.iid}`}</div>}
                    <div style={{ fontSize:12, color:"rgba(255,255,255,0.6)", marginTop:2, wordBreak:"break-word" }}>
                      {m.email && <><a href={`mailto:${m.email}`} style={{ color:"#2dd4bf" }}>{m.email}</a> · </>}{m.phone && <><a href={`tel:${m.phone}`} style={{ color:"#2dd4bf" }}>{m.phone}</a> · </>}{new Date(m.at).toLocaleString("uk")}
                    </div>
                  </div>
                  <div style={{ fontSize:11, fontWeight:800, color: m.status === "done" ? DIM : "#2dd4bf", flexShrink:0 }}>{m.status === "done" ? "оброблено" : "нове"}</div>
                </div>
                <div style={{ fontSize:13, color:TEXT, marginTop:10, whiteSpace:"pre-wrap", wordBreak:"break-word" }}>{m.message}</div>
                <MessageReply m={m} toast={toast} />
                <div style={{ display:"flex", gap:8, marginTop:12 }}>
                  <button onClick={() => update(ref(db, `system/contactMessages/${m.id}`), { status: m.status === "done" ? "new" : "done" }).catch(() => {})}
                    style={{ flex:1, padding:"8px", borderRadius:8, background:"rgba(45,212,191,0.15)", border:"1px solid rgba(45,212,191,0.4)", color:"#2dd4bf", fontSize:12, fontWeight:700, cursor:"pointer" }}>
                    {m.status === "done" ? "↩ Повернути в нові" : "✓ Оброблено"}
                  </button>
                  <button onClick={async () => { if (await confirm({ title: "Видалити звернення?", okLabel: "Видалити", danger: true })) remove(ref(db, `system/contactMessages/${m.id}`)).catch(() => {}); }}
                    style={{ padding:"8px 14px", borderRadius:8, background:"rgba(239,68,68,0.12)", border:"1px solid rgba(239,68,68,0.4)", color:"#f87171", fontSize:12, fontWeight:700, cursor:"pointer" }}>Видалити</button>
                </div>
              </>, { marginBottom:12 })}</div>
            ))}
          </>
        )}

        {section === "errors" && (
          <>
            {errorLog.length === 0 && panel("#4caf6b", <div style={{ fontSize:13, color:"rgba(255,255,255,0.65)" }}>Помилок немає 🎉 (журнал зберігається 14 днів).</div>)}
            {errorLog.length > 0 && (
              <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:10 }}>
                <button onClick={async () => { if (await confirm({ title: "Очистити журнал помилок?", okLabel: "Очистити", danger: true })) remove(ref(db, "system/errorLog")).catch(() => {}); }}
                  style={{ padding:"7px 14px", borderRadius:8, background:"rgba(239,68,68,0.12)", border:"1px solid rgba(239,68,68,0.4)", color:"#f87171", fontSize:12, fontWeight:700, cursor:"pointer" }}>Очистити все</button>
              </div>
            )}
            {errorLog.slice(0, 100).map(e => (
              <div key={e.id}>{panel(e.fresh ? "#ff5a3c" : "#5a5c62", <>
                <div style={{ display:"flex", justifyContent:"space-between", gap:8, alignItems:"flex-start" }}>
                  <div style={{ minWidth:0, fontSize:13, fontWeight:800, color:TEXT, wordBreak:"break-word" }}>{e.message}</div>
                  <div style={{ fontSize:11, fontWeight:800, color:"#ff5a3c", flexShrink:0 }}>×{e.count || 1}</div>
                </div>
                <div style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginTop:4 }}>
                  {e.app === "client" ? "клієнт" : "адмінка"} · {e.version} · {e.url} · {new Date(e.last).toLocaleString("uk")}
                </div>
                {e.stack && <pre style={{ fontSize:11, color:"rgba(255,255,255,0.5)", whiteSpace:"pre-wrap", wordBreak:"break-all", margin:"8px 0 0", maxHeight:120, overflow:"auto" }}>{e.stack}</pre>}
                <div style={{ fontSize:11, color:"rgba(255,255,255,0.4)", marginTop:6, wordBreak:"break-word" }}>{e.ua}</div>
                <button onClick={() => remove(ref(db, `system/errorLog/${e.id}`)).catch(() => {})}
                  style={{ marginTop:10, padding:"6px 12px", borderRadius:8, background:"rgba(255,255,255,0.06)", border:`1px solid ${BORDER}`, color:DIM, fontSize:11, fontWeight:700, cursor:"pointer" }}>✓ Виправлено</button>
              </>, { marginBottom:12 })}</div>
            ))}
          </>
        )}

        {section === "service" && (
          <>
            {panel("#c084fc", <>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:12 }}>
                <div style={{ minWidth:0 }}>
                  <div style={{ fontSize:14, fontWeight:800, color:TEXT, display:"flex", alignItems:"center", gap:7 }}><MetalIcon name="download" size={22}/>Нічна резервна копія</div>
                  <Hint style={{marginTop:2}}>
                    Щодня о 03:00 — копія бази в Cloud Storage на 30 днів
                  </Hint>
                </div>
                <button aria-label="Нічна резервна копія" onClick={toggleBackup} disabled={backupOn === null} aria-pressed={!!backupOn}
                  style={{ flexShrink:0, width:46, height:26, borderRadius:13, border:"none", cursor:"pointer", position:"relative",
                    background: backupOn ? "#4caf6b" : "rgba(255,255,255,0.15)", transition:"background .2s" }}>
                  <span style={{ position:"absolute", top:3, left: backupOn ? 23 : 3, width:20, height:20, borderRadius:"50%", background:"#fff", transition:"left .2s" }}/>
                </button>
              </div>
              <div style={{ fontSize:11, marginTop:8, color: backupStatus && backupStatus.ok === false ? ACCENT : "rgba(255,255,255,0.6)" }}>
                {backupStatus
                  ? (backupStatus.ok
                      ? `Остання копія: ${new Date(backupStatus.at).toLocaleString("uk")} · майстрів: ${backupStatus.instructors} · ${(backupStatus.bytes/1024).toFixed(0)} КБ`
                      : `Помилка останньої копії (${new Date(backupStatus.at).toLocaleString("uk")}): ${backupStatus.error || "—"}`)
                  : (backupOn ? "Перша копія буде створена найближчої ночі" : "Вимкнено — копії не створюються")}
              </div>
              <button onClick={backupNow} disabled={backupPending}
                style={{ marginTop:12, width:"100%", padding:"11px", borderRadius:12, cursor: backupPending ? "default" : "pointer", fontSize:13, fontWeight:800,
                  background: backupPending ? "rgba(255,255,255,0.08)" : "rgba(192,132,252,0.18)", border:"1px solid rgba(192,132,252,0.5)", color:"#c084fc" }}>
                {backupPending ? <span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="hourglass" size={20}/>Копія створюється…</span> : <span style={{display:"inline-flex",alignItems:"center",gap:6}}><MetalIcon name="download" size={20}/>Зробити копію зараз</span>}
              </button>
              <Hint style={{marginTop:6}}>Працює без тумблера, копії лежать у Storage → backups</Hint>
            </>)}
            {panel("#5b9bff", <>
              <div style={{ fontSize:14, fontWeight:800, color:TEXT, marginBottom:6 }}>ℹ️ Акаунт</div>
              <div style={{ fontSize:12, color:"rgba(255,255,255,0.65)", lineHeight:1.7 }}>
                Вхід: <b style={{ color:TEXT }}>{auth.currentUser?.email || "—"}</b><br/>
                Версія застосунку: <b style={{ color:TEXT }}>{APP_VERSION}</b>
              </div>
              <button onClick={() => signOut(auth)} style={{ marginTop:12, width:"100%", padding:"11px", borderRadius:12, background:"rgba(239,68,68,0.12)", border:"1px solid rgba(239,68,68,0.4)", color:"#f87171", fontSize:13, fontWeight:800, cursor:"pointer" }}>Вийти з акаунта</button>
            </>)}
          </>
        )}
      </div>
      {delInst && (() => {
        const off = delInstBusy || delInstText.trim().toUpperCase() !== "ВИДАЛИТИ";
        return (
        <Modal open onClose={() => !delInstBusy && setDelInst(null)} sheet size="md" z={400} footer={<>
          <Btn variant="ghost" flex={1} disabled={delInstBusy} onClick={() => setDelInst(null)}>Скасувати</Btn>
          <Btn variant="primary" flex={1} accent="#ef4444" disabled={off} onClick={doDeleteInstructor}>{delInstBusy ? "Видалення…" : "Видалити назавжди"}</Btn>
        </>}>
          <div style={{ textAlign:"center" }}>
            <div style={{ marginBottom:8, lineHeight:1 }}><MetalIcon name="warn" size={40}/></div>
            <div style={{ fontSize:16, fontWeight:800, color:TEXT, marginBottom:4 }}>Видалити акаунт майстра?</div>
            <div style={{ fontSize:14, fontWeight:700, color:TEXT, marginBottom:8, overflowWrap:"anywhere" }}>{delInst.name}</div>
          </div>
          <div style={{ fontSize:12, color:DIM, lineHeight:1.55, marginBottom:12 }}>
            Назавжди видаляє майстра, його клієнтів, записи, чати, налаштування, адресу сторінки й обліковий запис входу. Перед видаленням повний архів його даних зберігається в Storage (backups/deleted/). Підписка не повертається; автосписання LiqPay (якщо є) скасуйте окремо.
            Для підтвердження введіть <b style={{ color:TEXT }}>ВИДАЛИТИ</b>.
          </div>
          <input value={delInstText} onChange={e => setDelInstText(e.target.value)} placeholder="ВИДАЛИТИ"
            style={{ width:"100%", boxSizing:"border-box", padding:"10px 12px", borderRadius:10, border:`1px solid ${BORDER}`, background:BG_DEEP, color:TEXT, fontSize:16, outline:"none" }}/>
        </Modal>
        );
      })()}
      {toastNode}
      {confirmNode}
    </div>
  );
}
