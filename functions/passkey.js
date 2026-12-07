// Passkeys (WebAuthn): вхід за Face ID / Touch ID / відбитком / ключем доступу.
// Один endpoint, дії в body.action:
//   regOptions / regVerify  — додати passkey (потрібен Authorization: Bearer <ID token>)
//   authOptions / authVerify — увійти без пароля (повертає custom token Firebase)
//   list / remove           — перелік і видалення passkey поточного користувача (Bearer)
// ВАЖЛИВО (одноразово, Google Cloud → IAM): сервісному акаунту функції (Default compute / App Engine default SA проєкту juno-booking)
// потрібна роль «Service Account Token Creator» (roles/iam.serviceAccountTokenCreator) — без неї createCustomToken падає (відповідь 503 iam).
// Публічні ключі лежать у passkeys/{uid}/{credId} (клієнти не мають доступу — правила БД його не відкривають).
const admin = require("firebase-admin");
const {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} = require("@simplewebauthn/server");

const RP_NAME = "Juno";
// Дозволені origin → rpID (registrable domain, до якого прив'язується passkey).
const ORIGINS = {
  "https://aldemi.com.ua": "aldemi.com.ua",
  "https://www.aldemi.com.ua": "aldemi.com.ua",
  "https://juno-booking-admin.web.app": "juno-booking-admin.web.app",
  "https://juno-booking-admin.firebaseapp.com": "juno-booking-admin.firebaseapp.com",
  "https://juno-booking-client.web.app": "juno-booking-client.web.app", // клієнтський застосунок
};
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PASSKEYS = 10;
const REAUTH_SEC = 300; // додати passkey можна лише після свіжого входу (auth_time ≤ 5 хв)
const BAD_KEY = /[.#$[\]/]/;

const fromB64u = (s) => new Uint8Array(Buffer.from(String(s), "base64url"));
const toB64u = (buf) => Buffer.from(buf).toString("base64url");

function challengeOf(response) {
  const cd = JSON.parse(Buffer.from(String(response?.response?.clientDataJSON || ""), "base64url").toString("utf8"));
  return typeof cd.challenge === "string" ? cd.challenge : "";
}

// Одноразовий виклик: читаємо й одразу видаляємо; прострочені/чужі відхиляємо.
async function takeChallenge(db, challenge, type, origin) {
  if (!challenge || BAD_KEY.test(challenge)) return null;
  const r = db.ref(`passkey_challenges/${challenge}`);
  const v = (await r.get()).val();
  if (!v) return null;
  await r.remove();
  if (v.type !== type || v.origin !== origin || Date.now() - v.at > CHALLENGE_TTL_MS) return null;
  return v;
}

async function bearerUser(req) {
  const idToken = (req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!idToken) return null;
  try { return await admin.auth().verifyIdToken(idToken); } catch { return null; }
}

exports.ORIGINS = ORIGINS; // для тестів
exports.handler = async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  const origin = req.get("Origin") || "";
  const rpID = ORIGINS[origin];
  if (!rpID) { res.status(403).json({ error: "origin" }); return; }
  const body = req.body || {};
  const action = body.action;
  const db = admin.database();
  try {
    // ----- без авторизації: вхід -----
    if (action === "authOptions") {
      // Без входу — тож ліміт за IP: не більше 30 челенджів за хвилину (інакше бот роздуває базу)
      const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
      const ipHash = require("crypto").createHash("sha256").update(ip).digest("hex").slice(0, 16);
      const now = Date.now();
      const rate = await db.ref(`system/passkeyRate/${ipHash}`).transaction((c) => {
        c = c || { w: now, n: 0 };
        if (now - c.w > 60000) { c.w = now; c.n = 0; }
        if (c.n >= 30) return; // ліміт — скасовуємо транзакцію
        c.n += 1;
        return c;
      });
      if (!rate.committed) { res.status(429).json({ error: "rate" }); return; }
      const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
      await db.ref(`passkey_challenges/${options.challenge}`).set({ type: "auth", origin, at: Date.now() });
      res.json({ options }); return;
    }
    if (action === "authVerify") {
      const response = body.response;
      let challenge = "";
      try { challenge = challengeOf(response); } catch { /* нижче відмовимо */ }
      const ch = await takeChallenge(db, challenge, "auth", origin);
      const uid = (() => { try { return Buffer.from(String(response?.response?.userHandle || ""), "base64url").toString("utf8"); } catch { return ""; } })();
      const credId = typeof response?.id === "string" ? response.id : "";
      if (!ch || !uid || uid.length > 128 || BAD_KEY.test(uid) || !credId || BAD_KEY.test(credId)) { res.status(401).json({ error: "auth" }); return; }
      const cred = (await db.ref(`passkeys/${uid}/${credId}`).get()).val();
      if (!cred) { res.status(401).json({ error: "auth" }); return; }
      let v;
      try {
        v = await verifyAuthenticationResponse({
          response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
          credential: { id: credId, publicKey: fromB64u(cred.publicKey), counter: Number(cred.counter) || 0, transports: cred.transports || undefined },
        });
      } catch (e) { console.warn("passkey authVerify:", e.message); res.status(401).json({ error: "auth" }); return; }
      if (!v.verified) { res.status(401).json({ error: "auth" }); return; }
      await db.ref(`passkeys/${uid}/${credId}`).update({ counter: v.authenticationInfo.newCounter, lastUsedAt: Date.now() });
      let user;
      try { user = await admin.auth().getUser(uid); } catch { res.status(401).json({ error: "auth" }); return; }
      if (user.disabled) { res.status(403).json({ error: "disabled" }); return; }
      try {
        // email-клейми потрібні правилам БД (auth.token.email); беремо лише з підтвердженого email
        const claims = user.email && user.emailVerified ? { email: user.email, email_verified: true } : {};
        const token = await admin.auth().createCustomToken(uid, claims);
        res.json({ token });
      } catch (e) {
        console.error("passkey createCustomToken:", e.message);
        res.status(503).json({ error: "iam" });
      }
      return;
    }

    // ----- з авторизацією (Bearer) -----
    const caller = await bearerUser(req);
    if (!caller) { res.status(401).json({ error: "unauthorized" }); return; }
    const uid = caller.uid;

    if (action === "list") {
      const all = (await db.ref(`passkeys/${uid}`).get()).val() || {};
      res.json({ items: Object.entries(all).map(([id, c]) => ({ id, name: c.name || "", createdAt: c.createdAt || 0, lastUsedAt: c.lastUsedAt || 0, backedUp: !!c.backedUp })) });
      return;
    }
    if (action === "remove") {
      const id = String(body.id || "");
      if (!id || BAD_KEY.test(id)) { res.status(400).json({ error: "bad id" }); return; }
      await db.ref(`passkeys/${uid}/${id}`).remove();
      res.json({ ok: true }); return;
    }
    if (action === "regOptions") {
      if (!caller.auth_time || Date.now() / 1000 - caller.auth_time > REAUTH_SEC) { res.status(401).json({ error: "reauth" }); return; }
      const existing = Object.keys((await db.ref(`passkeys/${uid}`).get()).val() || {});
      if (existing.length >= MAX_PASSKEYS) { res.status(400).json({ error: "limit" }); return; }
      const options = await generateRegistrationOptions({
        rpName: RP_NAME, rpID, userName: caller.email || uid, userDisplayName: caller.name || caller.email || "Juno",
        userID: new TextEncoder().encode(uid), attestationType: "none",
        excludeCredentials: existing.map((id) => ({ id })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      await db.ref(`passkey_challenges/${options.challenge}`).set({ type: "reg", uid, origin, at: Date.now() });
      res.json({ options }); return;
    }
    if (action === "regVerify") {
      const response = body.response;
      let challenge = "";
      try { challenge = challengeOf(response); } catch { /* нижче відмовимо */ }
      const ch = await takeChallenge(db, challenge, "reg", origin);
      if (!ch || ch.uid !== uid) { res.status(400).json({ error: "challenge" }); return; }
      let v;
      try {
        v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
      } catch (e) { console.warn("passkey regVerify:", e.message); res.status(400).json({ error: "verify" }); return; }
      if (!v.verified || !v.registrationInfo) { res.status(400).json({ error: "verify" }); return; }
      const { credential, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
      if (BAD_KEY.test(credential.id)) { res.status(400).json({ error: "verify" }); return; }
      await db.ref(`passkeys/${uid}/${credential.id}`).set({
        publicKey: toB64u(credential.publicKey), counter: credential.counter || 0, transports: credential.transports || [],
        name: String(body.name || "").slice(0, 40), deviceType: credentialDeviceType || "", backedUp: !!credentialBackedUp,
        createdAt: Date.now(), lastUsedAt: 0,
      });
      res.json({ ok: true }); return;
    }
    res.status(400).json({ error: "action" });
  } catch (e) {
    console.error("passkey:", e);
    res.status(500).json({ error: "server" });
  }
};
