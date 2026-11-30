// Вхід за Face ID / Touch ID / відбитком (passkeys, WebAuthn). Сервер — Cloud Function `passkey` (functions/passkey.js).
import { startRegistration, startAuthentication, browserSupportsWebAuthn, platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { signInWithCustomToken } from "firebase/auth";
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
  if (!resp.ok) throw fail(j.error === "iam" ? "iam" : resp.status === 401 || resp.status === 403 ? "denied" : "server", j.error);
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
  const { token } = await call({ action: "authVerify", response });
  await signInWithCustomToken(auth, token);
  ls.set(FLAG, "1");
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
    case "exists": return "Цей пристрій уже додано";
    case "device": return "Не вдалося скористатися Face ID / відбитком на цьому пристрої";
    default: return "Не вдалося виконати дію. Спробуйте ще раз";
  }
}
