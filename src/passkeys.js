// Вхід за Face ID / Touch ID / відбитком (passkeys, WebAuthn). Сервер — Cloud Function `passkey` (functions/passkey.js).
import { startRegistration, startAuthentication, browserSupportsWebAuthn, platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { signInWithCustomToken, reauthenticateWithCredential, reauthenticateWithPopup, EmailAuthProvider, GoogleAuthProvider } from "firebase/auth";
import { auth } from "./firebase";

const API = "https://europe-west1-juno-booking.cloudfunctions.net/passkey";
const FLAG = "juno_passkey";            // на цьому пристрої passkey увімкнено
const OFFERED = "juno_passkey_offered"; // пропозицію після входу вже показували

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* сховище недоступне */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* сховище недоступне */ } },
};
export const passkeyEnabledHere = () => ls.get(FLAG) === "1";
export const passkeyOffered = () => ls.get(OFFERED) === "1";
export const markPasskeyOffered = () => ls.set(OFFERED, "1");

const fail = (code, msg) => Object.assign(new Error(msg || code), { code });

async function call(body, withAuth) {
  const headers = { "Content-Type": "application/json" };
  if (withAuth) headers.Authorization = "Bearer " + await auth.currentUser.getIdToken();
  let resp;
  try { resp = await fetch(API, { method: "POST", headers, body: JSON.stringify(body) }); }
  catch { throw fail("network"); }
  let j = {};
  try { j = await resp.json(); } catch { /* порожня відповідь */ }
  if (!resp.ok) throw fail(j.error === "iam" ? "iam" : j.error === "reauth" ? "reauth" : resp.status === 401 || resp.status === 403 ? "denied" : "server", j.error);
  return j;
}

// Чи підтримує браузер passkeys (для кнопки входу)
export const passkeysSupported = () => { try { return browserSupportsWebAuthn(); } catch { return false; } };
// Чи є вбудований біометричний сенсор (для пропозиції увімкнути)
export async function platformPasskeyAvailable() {
  try { return browserSupportsWebAuthn() && await platformAuthenticatorIsAvailable(); } catch { return false; }
}

function deviceLabel() {
  const ua = navigator.userAgent || "";
  const os = /iphone/i.test(ua) ? "iPhone" : /ipad/i.test(ua) ? "iPad" : /android/i.test(ua) ? "Android" : /mac/i.test(ua) ? "Mac" : /windows/i.test(ua) ? "Windows" : /linux/i.test(ua) ? "Linux" : "Пристрій";
  const br = /edg\//i.test(ua) ? "Edge" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "";
  return br ? `${os} · ${br}` : os;
}

const userCancelled = (e) => e?.name === "NotAllowedError" || e?.name === "AbortError";

export async function registerPasskey() {
  const { options } = await call({ action: "regOptions" }, true);
  let response;
  try { response = await startRegistration({ optionsJSON: options }); }
  catch (e) { throw fail(userCancelled(e) ? "cancelled" : e?.name === "InvalidStateError" ? "exists" : "device", e?.message); }
  await call({ action: "regVerify", response, name: deviceLabel() }, true);
  ls.set(FLAG, "1");
}

export async function loginWithPasskey() {
  const { options } = await call({ action: "authOptions" });
  let response;
  try { response = await startAuthentication({ optionsJSON: options }); }
  catch (e) { throw fail(userCancelled(e) ? "cancelled" : "device", e?.message); }
  let token;
  try { ({ token } = await call({ action: "authVerify", response })); }
  catch (e) { if (e.code === "denied") ls.del(FLAG); throw e; } // passkey видалено на сервері — більше не пропонуємо автозапит
  await signInWithCustomToken(auth, token);
  ls.set(FLAG, "1");
}

const FRESH_SEC = 270; // трохи менше за серверні 300 с
// Додавання passkey вимагає свіжого входу. Якщо вхід давній — підтверджуємо особу тим способом, яким людина входила.
export async function ensureFreshAuth(askPassword) {
  const u = auth.currentUser;
  if (!u) throw fail("denied");
  const at = Number((await u.getIdTokenResult()).claims.auth_time) || 0;
  if (Date.now() / 1000 - at < FRESH_SEC) return;
  const pid = u.providerData[0]?.providerId || "custom";
  try {
    if (pid === "password") {
      const pw = await askPassword?.();
      if (!pw) throw fail("cancelled");
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, pw));
    } else if (pid === "google.com") {
      await reauthenticateWithPopup(u, new GoogleAuthProvider());
    } else if (pid === "custom") {
      // Вхід через Telegram або гостем: підтвердити особу можна лише наявним ключем цього ж акаунта
      if (u.isAnonymous || !(await listPasskeys().catch(() => [])).length) throw fail("reauth_manual");
      await loginWithPasskey();
      if (auth.currentUser?.uid !== u.uid) throw fail("denied");
    } else throw fail("reauth_manual");
  } catch (e) {
    if (e.code === "cancelled" || e.code === "reauth_manual") throw e;
    const c = String(e.code || "");
    if (c === "auth/wrong-password" || c === "auth/invalid-credential") throw fail("badpw");
    if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") throw fail("cancelled");
    if (c === "auth/popup-blocked") throw fail("popup");
    throw e;
  }
  await auth.currentUser.getIdToken(true);
}

// Автозапит Face ID при відкритті екрана входу (лише якщо passkey увімкнено на цьому пристрої).
// Після ручного виходу з акаунта пропускаємо один раз, щоб не з'являлося одразу після «Вийти».
const SKIP = "juno_no_autopk";
export const skipAutoPasskeyOnce = () => { try { sessionStorage.setItem(SKIP, "1"); } catch { /* ignore */ } };
export function shouldAutoPasskey() {
  if (!passkeyEnabledHere() || !passkeysSupported()) return false;
  try { if (sessionStorage.getItem(SKIP)) { sessionStorage.removeItem(SKIP); return false; } } catch { /* ignore */ }
  return true;
}

export async function listPasskeys() { return (await call({ action: "list" }, true)).items || []; }
export async function removePasskey(id) { await call({ action: "remove", id }, true); }
export const clearPasskeyFlag = () => ls.del(FLAG);

// Текст помилки для користувача (null — користувач сам скасував, мовчимо)
export function passkeyErrorText(e) {
  switch (e?.code) {
    case "cancelled": return null;
    case "network": return "Помилка мережі — перевірте з'єднання";
    case "iam": return "Вхід за відбитком тимчасово недоступний. Увійдіть паролем або через Google";
    case "denied": return "Passkey не розпізнано. Увійдіть паролем або через Google";
    case "reauth": return "Підтвердіть особу ще раз і повторіть";
    case "badpw": return "Невірний пароль";
    case "popup": return "Браузер заблокував вікно підтвердження. Дозвольте його і повторіть";
    case "reauth_manual": return "Щоб додати пристрій, вийдіть з акаунта, увійдіть знову й додайте його одразу після входу";
    case "exists": return "Цей пристрій уже додано";
    case "device": return "Не вдалося скористатися Face ID / відбитком на цьому пристрої";
    default: return "Не вдалося виконати дію. Спробуйте ще раз";
  }
}
