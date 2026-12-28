import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getDatabase, connectDatabaseEmulator, goOffline, ref, set, onValue, get, query, orderByChild, equalTo } from "firebase/database";
import { DEMO } from "./demo/demoMode.js";
import { markArchived } from "./firebaseDbGuard.js";
import { detectLang } from "./i18n/index.js";

// Multi-tenant: iid — це uid майстра, що зараз залогінений. Кожен
// майстер бачить і пише тільки у свій instructors/{iid}/... (rules).
let _iid = null;
export const setCurrentIid = (id) => { _iid = id; };
export const getCurrentIid = () => _iid;
// Салон: календар одного майстра за раз. Слоти власника (або акаунта «Один майстер») — instructors/{iid}/timeslots (як завжди),
// слоти іншого майстра — instructors/{iid}/timeslots_m/{masterId}. slotRoot()/slotBookingsRoot() повертають потрібний корінь.
let _master = null;
export const setActiveMaster = (id) => { _master = id && id !== _iid ? id : null; };
export const getActiveMaster = () => _master || _iid;
export const slotRoot = () => (_master ? `timeslots_m/${_master}` : "timeslots");
export const slotBookingsRoot = () => (_master ? `slotBookings_m/${_master}` : "slotBookings");
// Поля нового запису від імені активного майстра (для власника/«Один майстер» порожньо — masterOf дає власника)
export const newBookingMasterFields = () => (_master ? { masterId: _master } : {});
// Майстер салону зберігає push-токен у staffTokens/{uid}/{deviceId} (власний вузол fcmTokens йому не дозволений)
let _masterToken = null;
export const setMasterTokenUid = (uid) => { _masterToken = uid || null; };
export const iRef = (path) => ref(db, path ? `instructors/${_iid}/${path}` : `instructors/${_iid}`);
export const isMasterSession = () => !!_masterToken;

// Записи простору у вигляді { uid: { bookingId: запис } }. Власник читає вузол bookings цілком; майстер салону — ні (правила БД):
// він запитує у кожного клієнта лише свої записи (masterId = його uid), клієнти беруться з users (+ "personal" — особисті події).
const masterBookingsQuery = (uid) => query(iRef(`bookings/${uid}`), orderByChild("masterId"), equalTo(_masterToken));
export function watchBookings(cb) {
  if (!_masterToken) return onValue(iRef("bookings"), snap => cb(snap.val()));
  const data = {}, subs = new Map();
  let timer = null;
  const flush = () => { clearTimeout(timer); timer = setTimeout(() => cb({ ...data }), 30); };
  const watchUid = (uid) => {
    if (subs.has(uid)) return;
    subs.set(uid, onValue(masterBookingsQuery(uid), snap => {
      const v = snap.val();
      if (v) data[uid] = v; else delete data[uid];
      flush();
    }, () => {}));
  };
  const unUsers = onValue(iRef("users"), snap => {
    ["personal", ...Object.keys(snap.val() || {})].forEach(watchUid);
    flush();
  }, () => {});
  return () => { unUsers(); subs.forEach(u => u()); clearTimeout(timer); };
}
// Архів записів, старших за рік (bookings_archive, переносить сервер щоночі). Живої підписки на нього немає:
// читається один раз за сесію, коли потрібна історія (статистика, картка клієнта, шаблони). Вигляд — як у bookings.
let _archiveP = null, _archiveIid = null;
const archiveQuery = (uid) => _masterToken ? query(iRef(`bookings_archive/${uid}`), orderByChild("masterId"), equalTo(_masterToken)) : iRef(`bookings_archive/${uid}`);
const noteArchived = (data) => { markArchived(Object.entries(data || {}).flatMap(([uid, bs]) => Object.keys(bs || {}).map(id => `${uid}/${id}`))); return data || {}; };
export function loadBookingsArchive() {
  if (DEMO) return Promise.resolve({});
  if (_archiveP && _archiveIid === _iid) return _archiveP;
  _archiveIid = _iid;
  _archiveP = (async () => {
    if (!_masterToken) return noteArchived((await get(iRef("bookings_archive"))).val());
    const uids = ["personal", ...Object.keys((await get(iRef("users"))).val() || {})];
    const out = {};
    await Promise.all(uids.map(async uid => { const v = (await get(archiveQuery(uid)).catch(() => null))?.val(); if (v) out[uid] = v; }));
    return noteArchived(out);
  })().catch(() => { _archiveP = null; return {}; });
  return _archiveP;
}
// Живі записи + архів (для історії). Архівні ключі не перетинаються з живими.
export const withArchive = (live, arch) => {
  if (!arch || !Object.keys(arch).length) return live;
  const out = { ...(live || {}) };
  for (const [uid, bs] of Object.entries(arch)) out[uid] = { ...bs, ...(out[uid] || {}) };
  return out;
};
// Записи одного клієнта (власник — усі, майстер — лише свої), разом з архівом
export async function getUserBookings(uid) {
  const live = (await get(_masterToken ? masterBookingsQuery(uid) : iRef(`bookings/${uid}`))).val() || {};
  if (DEMO) return live;
  const arch = (await get(archiveQuery(uid)).catch(() => null))?.val();
  if (arch) markArchived(Object.keys(arch).map(id => `${uid}/${id}`));
  return arch ? { ...arch, ...live } : live;
}

// chatMeta: тред «Салон» (chats/{uid}) — лише власник; майстер сюди доступу не має (його треди — chatMeta_m)
export function watchChatMeta(cb, onErr) {
  if (_masterToken) { cb({}); return () => {}; }
  return onValue(iRef("chatMeta"), snap => cb(snap.val() || {}), onErr);
}

// chatMeta_m: треди клієнтів із майстрами. Віддає пласку мапу { "{mid}/{uid}": meta }.
// Власник читає вузол цілком; майстер — лише chatMeta_m/{його uid} (правила БД).
export function watchChatMetaM(cb, onErr) {
  const flat = (v, only) => {
    const out = {};
    Object.entries(v || {}).forEach(([mid, byUid]) => {
      if (only && mid !== only) return;
      Object.entries(byUid || {}).forEach(([uid, m]) => { out[`${mid}/${uid}`] = m || {}; });
    });
    return out;
  };
  if (_masterToken) return onValue(iRef(`chatMeta_m/${_masterToken}`), snap => cb(flat({ [_masterToken]: snap.val() })), onErr);
  return onValue(iRef("chatMeta_m"), snap => cb(flat(snap.val())), onErr);
}

const firebaseConfig = {
  apiKey: "AIzaSyDu4tWzXFZWWlaJGuhlibDKz1U96Uk3Q74",
  authDomain: "juno-booking.firebaseapp.com",
  databaseURL: "https://juno-booking-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "juno-booking",
  storageBucket: "juno-booking.firebasestorage.app",
  messagingSenderId: "852885730629",
  appId: "1:852885730629:web:9a8f34b87d2538541cba2c",
};

// VAPID-ключ навмисно НЕ задаємо: раніше тут стояв ключ іншого проєкту,
// а цей застосунок працює на іншому проєкті (juno-booking) — Firebase відхиляв getToken, токен
// ніколи не зберігався ("no tokens"), пуші не приходили. Без vapidKey SDK бере ключ за
// замовчуванням, який працює для будь-якого проєкту.

// Під-шлях (/junoadmin/): іменований застосунок → власна auth-персистенція, окрема від /junoclient/.
// На '/' лишається default-застосунок, щоб наявні сесії не злетіли.
const BASE = import.meta.env.BASE_URL;
const app = BASE === '/' ? initializeApp(firebaseConfig) : initializeApp(firebaseConfig, 'juno-admin');
export const auth = getAuth(app);
auth.languageCode = detectLang(); // листи Firebase (відновлення пароля) — мовою інтерфейсу
export const db = getDatabase(app);
// Тестова збірка (VITE_EMULATOR=1, див. tests/e2e): вхід і база — локальні емулятори Firebase.
// У звичайній збірці умова завжди хибна, і цей блок вирізається.
if (import.meta.env.VITE_EMULATOR === "1") {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectDatabaseEmulator(db, "127.0.0.1", 9000);
}
if (DEMO) goOffline(db); // демо: жодних з'єднань зі справжньою базою
// App Check (захист бази/функцій від запитів не з нашого застосунку). Ключ сайту reCAPTCHA Enterprise — публічний
// (Firebase Console → App Check → Fraud Defense). Режим у консолі — лише моніторинг, доки не ввімкнуто Enforce.
// Ключ сайту публічний (як apiKey). Без App Check: e2e на емуляторах і Android (у WebView домен не проходить перевірку).
const APPCHECK_KEY = import.meta.env.VITE_EMULATOR === "1" || (typeof window !== "undefined" && window.Capacitor?.isNativePlatform?.()) ? ""
  : (import.meta.env.VITE_APPCHECK_KEY || "6LeHfUcuAAAAAFiSJlq-tMIHYcaYqMogapvsF4kC");
if (APPCHECK_KEY && !DEMO) {
  import("firebase/app-check").then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) => {
    try { initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(APPCHECK_KEY), isTokenAutoRefreshEnabled: true }); }
    catch (e) { console.warn("AppCheck:", e?.message); }
  }).catch(() => {});
}
// Storage і Messaging вантажимо ліниво (лише коли треба фото / push) — не тягнемо ~250 КБ у стартовий файл.
const loadStorage = () => import("firebase/storage");
// Фото майстра: instructors/{iid}/profile.jpg (одне фото на майстра,
// перезаписується при новому завантаженні — без сміття зі старих версій).
export const iStorageRef = async () => { const { getStorage, ref } = await loadStorage(); return ref(getStorage(app), `instructors/${getCurrentIid()}/profile.jpg`); };
// Фотоколаж лендингу: до 10 фото, кожне — свій файл (на відміну від
// profile.jpg, тут не потрібне перезаписування — фото додаються/видаляються
// незалежно одне від одного).
export const iGalleryStorageRef = async (fileName) => { const { getStorage, ref } = await loadStorage(); return ref(getStorage(app), `instructors/${getCurrentIid()}/gallery/${fileName}`); };
// Портфоліо майстра салону: instructors/{iid}/works/{mid}/{file}
export const iWorksStorageRef = async (mid, fileName) => { const { getStorage, ref } = await loadStorage(); return ref(getStorage(app), `instructors/${getCurrentIid()}/works/${mid}/${fileName}`); };

// Стабільний id цього браузера/пристрою — щоб токени з різних пристроїв
// (ПК і телефон адміна) не перезаписували один одного в БД.
function getDeviceId() {
  const KEY = "id4_admin_device_id";
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
}

export async function registerAdminFCM() {
  if (DEMO) return; // демо-режим: без запиту дозволу на сповіщення й без токенів
  if (!("Notification" in window)) { console.warn("FCM: Notification API not supported"); return; }
  try {
    const permission = await Notification.requestPermission();
    console.log("FCM permission:", permission);
    if (permission !== "granted") return;

    let swReg
    try {
      // Firebase push SW must live on its OWN scope so it never replaces the
      // PWA app SW at "/" (that conflict broke the "update available" flow).
      // "/firebase-cloud-messaging-push-scope" is FCM's default scope.
      const FCM_SCOPE = BASE + 'firebase-cloud-messaging-push-scope'
      const regs = await navigator.serviceWorker.getRegistrations()
      const isFbSw = r => (r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || '').includes(BASE + 'firebase-messaging-sw')
      // Migration: remove any legacy firebase SW registered at the root scope.
      for (const r of regs) {
        if (isFbSw(r) && new URL(r.scope).pathname === BASE) {
          await r.unregister().catch(() => {})
        }
      }
      const fresh = await navigator.serviceWorker.getRegistrations()
      swReg = fresh.find(isFbSw)
        || await navigator.serviceWorker.register(BASE + 'firebase-messaging-sw.js', { scope: FCM_SCOPE })
      // Wait for the SW to become active before FCM tries to subscribe
      if (swReg && !swReg.active) {
        await new Promise(resolve => {
          const sw = swReg.installing || swReg.waiting
          if (!sw) { resolve(); return; }
          sw.addEventListener('statechange', function handler() {
            if (this.state === 'activated') { sw.removeEventListener('statechange', handler); resolve(); }
          })
        })
      }
    } catch (_) {
      swReg = undefined
    }
    console.log("FCM SW scope:", swReg?.scope);

    const { getMessaging, getToken } = await import("firebase/messaging");
    const messaging = getMessaging(app);
    const token = await getToken(messaging, { serviceWorkerRegistration: swReg });
    console.log("FCM token obtained:", !!token, token?.slice(0, 20));

    if (token) {
      const deviceId = getDeviceId();
      await set(iRef(_masterToken ? `staffTokens/${_masterToken}/${deviceId}` : `fcmTokens/${deviceId}`), token);
      console.log("FCM token saved to instructors/" + _iid + "/fcmTokens/" + deviceId);
    } else {
      console.warn("FCM: empty token returned");
    }
  } catch (e) {
    console.error("Admin FCM error:", e.code, e.message);
  }
}

// Перед виходом з акаунта прибираємо токен цього пристрою — інакше push про чужих клієнтів приходили б і після виходу
export async function dropAdminPush() {
  if (DEMO || !_iid) return;
  const id = getDeviceId();
  await Promise.race([
    set(iRef(_masterToken ? `staffTokens/${_masterToken}/${id}` : `fcmTokens/${id}`), null).catch(() => {}),
    new Promise(ok => setTimeout(ok, 2000)), // без мережі вихід не затримуємо
  ]);
}

export function onAdminForegroundMessage(callback) {
  if (DEMO) return () => {};
  let unsub = null, cancelled = false;
  import("firebase/messaging").then(({ getMessaging, onMessage }) => {
    if (cancelled) return;
    try { unsub = onMessage(getMessaging(app), callback); } catch { /* немає підтримки */ }
  }).catch(() => {});
  return () => { cancelled = true; if (typeof unsub === "function") unsub(); };
}
