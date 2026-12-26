// Видалення акаунтів і passkey.
// Частина Cloud Functions (точка входу — functions/index.js).
const { VENDOR_EMAIL, admin, db, iRef, localDateKey, fmtDateLong, onRequest, onValueCreated, onValueWritten, t, tzOf } = require("./base");
const { freeBookingSlots } = require("./slotOps");
const { inviteForFreed } = require("./queueCore");
const { pushBookingStaff } = require("./notify");
const { BACKUP_BUCKET } = require("./ops");

const STUDENT_NODES = ["bookings", "bookings_archive", "chats", "chatMeta", "notifications", "userQueue", "users"];

// tell — клієнт видалив акаунт сам: кажемо майстру про зняті майбутні записи
async function deleteStudentData(iid, uid, { tell = false } = {}) {
  // 1) скасовуємо майбутні записи й звільняємо слоти
  const today = localDateKey(Date.now(), await tzOf(iid));
  const bookings = (await iRef(iid, `bookings/${uid}`).get()).val() || {};
  const freed = [];
  for (const [bId, b] of Object.entries(bookings)) {
    if (!b || b.status === "cancelled" || b.cancelledBy || !b.date || b.date < today) continue;
    if (await freeBookingSlots(iid, uid, bId, b, (u) => u === uid).catch(() => false)) freed.push(b);
    else if (b.groupKey) freed.push({ ...b, stillGroup: true });
  }
  const chatId = (await iRef(iid, `users/${uid}/telegram/chatId`).get().catch(() => null))?.val();
  if (chatId) await db.ref(`tg_chats/${chatId}/${iid}~${uid}`).remove().catch(() => {});
  // 2) видаляємо вузли клієнта
  const updates = {};
  STUDENT_NODES.forEach((n) => { updates[n + "/" + uid] = null; });
  updates[`activeStudents/${uid}`] = null;
  updates[`recentStudents/${uid}`] = null;
  updates[`studentColors/${uid}`] = null;
  updates[`studentTokens/${uid}`] = null;
  updates[`templatePush/${uid}`] = null;
  updates[`rescheduleQueue/${uid}`] = null;
  updates[`sentReminders/${uid}`] = null;
  updates[`rate/${uid}`] = null;
  updates[`chats/general/members/${uid}`] = null;
  updates[`reviews/${uid}`] = null; // відгуки підписані іменем клієнта — персональні дані
  // треди з майстрами салону (chats_m/{mid}/{uid}) — за індексом masterClients
  const mcAll = (await iRef(iid, "masterClients").get()).val() || {};
  Object.keys(mcAll).forEach((mid) => {
    if (!mcAll[mid]?.[uid]) return;
    updates[`chats_m/${mid}/${uid}`] = null;
    updates[`chatMeta_m/${mid}/${uid}`] = null;
    updates[`masterClients/${mid}/${uid}`] = null;
  });
  await iRef(iid).update(updates);
  // 3) прибираємо з черг очікування
  const queue = (await iRef(iid, "queue").get()).val() || {};
  const qUpd = {};
  Object.keys(queue).forEach((k) => { if (queue[k]?.entries?.[uid]) qUpd[`queue/${k}/entries/${uid}`] = null; });
  if (Object.keys(qUpd).length) await iRef(iid).update(qUpd);
  // 4) час звільнився — кличемо чергу, майстру кажемо про зняті записи
  for (const b of freed) {
    if (!b.stillGroup) await inviteForFreed(iid, b, [uid]).catch(() => {});
    if (tell) await pushBookingStaff(iid, b, (L) => t(L, "❌ Запис скасовано"), (L) => t(L, "{name} · {date} о {time}", { name: b.studentName || t(L, "Клієнт"), date: fmtDateLong(L, b.date), time: b.time || "" }), {}).catch(() => {});
  }
}

// Клієнт відключив Telegram або його дані видалено — прибираємо й дозвіл писати в цей чат
exports.onTelegramUnlink = onValueWritten({ ref: "instructors/{iid}/users/{uid}/telegram", region: "europe-west1" }, async (event) => {
  const { iid, uid } = event.params;
  const old = event.data.before.val()?.chatId;
  if (!old) return;
  const cur = (await iRef(iid, `users/${uid}/telegram/chatId`).get()).val();
  if (String(cur || "") !== String(old)) await db.ref(`tg_chats/${old}/${iid}~${uid}`).remove().catch(() => {});
});

// Чи є за цим входом кабінет майстра (власний або в салоні): тоді видалення клієнтських даних сам вхід не чіпає
async function isMasterLogin(uid) {
  const [a, b, c] = await Promise.all([db.ref(`instructor_index/${uid}`).get(), iRef(uid, "admin_settings/profile").get(), db.ref(`staff_index/${uid}`).get()]);
  return a.exists() || b.exists() || c.exists();
}

// Записи, слоти, черги видаляємо частинами: один запис у базу, що зачіпає понад 1000 тригерів, вона відхиляє (TOO_MANY_TRIGGERS)
async function dropBig(iid, inst) {
  const paths = [];
  const walk = (node, val, depth) => {
    if (val == null) return;
    if (depth === 0 || typeof val !== "object") { paths.push(node); return; }
    for (const k of Object.keys(val)) walk(`${node}/${k}`, val[k], depth - 1);
  };
  walk("timeslots", inst?.timeslots, 2); walk("timeslots_m", inst?.timeslots_m, 3); walk("queue", inst?.queue, 3);
  walk("bookings", inst?.bookings, 2); walk("reviews", inst?.reviews, 2); walk("users", inst?.users, 1);
  for (let i = 0; i < paths.length; i += 400) await iRef(iid).update(Object.fromEntries(paths.slice(i, i + 400).map((p) => [p, null])));
}

// Спільна сторінка салону: без власника нею ніхто не зміг би керувати — передаємо наступному майстру або прибираємо
async function releaseSalons(iid) {
  const upd = {};
  const mine = (await db.ref("salons").orderByChild("ownerIid").equalTo(iid).get()).val() || {};
  for (const [slug, s] of Object.entries(mine)) {
    const next = Object.keys(s?.masters || {}).find((m) => m !== iid);
    if (!next) { upd[`salons/${slug}`] = null; continue; }
    upd[`salons/${slug}/masters/${iid}`] = null;
    upd[`salons/${slug}/masters/${next}`] = "owner";
    upd[`salons/${slug}/ownerIid`] = next;
  }
  return upd;
}

// Скарги й пропозиції людини (system/contactMessages) — разом з її акаунтом
async function deleteFeedback(uid) {
  const all = db.ref("system/contactMessages");
  const own = (await all.orderByChild("uid").equalTo(uid).get().catch(() => all.get())).val() || {}; // без індексу (старі правила) — читаємо все й відбираємо
  const upd = { [`system/feedbackRate/${uid}`]: null, [`feedback_replies/${uid}`]: null };
  for (const [k, m] of Object.entries(own)) if (m?.uid === uid) upd[`system/contactMessages/${k}`] = null;
  await db.ref().update(upd);
}

// Вхід за Face ID / відбитком (WebAuthn passkeys) — див. passkey.js
exports.passkey = onRequest({ region: "europe-west1", cors: true, invoker: "public" }, (req, res) => require("../passkey").handler(req, res));

exports.deleteAccount = onRequest({ region: "europe-west1", cors: true, timeoutSeconds: 300, memory: "512MiB" }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }
  try {
    const idToken = (req.get("Authorization") || "").replace(/^Bearer /, "");
    if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
    const caller = await admin.auth().verifyIdToken(idToken);
    const isVendor = caller.email === VENDOR_EMAIL && caller.email_verified === true;
    const { type, iid, uid } = req.body || {};
    if (!iid || typeof iid !== "string" || /[.#$[\]/]/.test(iid)) { res.status(400).json({ error: "bad iid" }); return; }

    if (type === "instructor") {
      if (!isVendor && caller.uid !== iid) { res.status(403).json({ error: "forbidden" }); return; }
      if (iid === caller.uid && isVendor) { res.status(400).json({ error: "vendor account" }); return; }
      const inst = (await db.ref(`instructors/${iid}`).get()).val();
      // архів перед видаленням
      try {
        const bucket = admin.storage().bucket(BACKUP_BUCKET);
        await bucket.file(`backups/deleted/${iid}-${Date.now()}.json`).save(
          JSON.stringify({ iid, deletedAt: Date.now(), deletedBy: caller.uid, data: inst || null }),
          { contentType: "application/json", resumable: false });
      } catch (e) { console.error("deleteAccount: archive failed", e); res.status(500).json({ error: "archive" }); return; }
      const upd = { [`instructors/${iid}`]: null, [`instructor_index/${iid}`]: null };
      // Звільняємо лише адреси, що справді належать цьому акаунту (slugs/{slug}/iid === iid). Адресу з профілю не беремо на віру:
      // майстер міг вписати туди чужу адресу і, видаливши себе, звільнити її для перехоплення.
      const own = (await db.ref("slugs").orderByChild("iid").equalTo(iid).get()).val() || {};
      for (const s of Object.keys(own)) upd[`slugs/${s}`] = null;
      upd[`payment_test/${iid}`] = null;
      // Майстрів його салону більше нікуди пускати; сам зникає зі спільної сторінки салону
      for (const mid of Object.keys(inst?.staff || {})) {
        if (mid !== iid && (await db.ref(`staff_index/${mid}/iid`).get()).val() === iid) upd[`staff_index/${mid}`] = null;
      }
      const salon = inst?.admin_settings?.salonSlug;
      if (typeof salon === "string" && /^[a-z0-9-]+$/.test(salon)) upd[`salons/${salon}/masters/${iid}`] = null;
      Object.assign(upd, await releaseSalons(iid));
      for (const k of Object.keys(upd)) { const root = /^salons\/[^/]+$/.exec(k); if (root && upd[k] === null) for (const x of Object.keys(upd)) if (x.startsWith(k + "/")) delete upd[x]; }
      upd[`passkeys/${iid}`] = null;
      await dropBig(iid, inst);
      await db.ref().update(upd);
      await deleteFeedback(iid).catch((e) => console.warn("deleteAccount: feedback", e.message));
      // файли Storage майстра (фото, галерея)
      try { await admin.storage().bucket(BACKUP_BUCKET).deleteFiles({ prefix: `instructors/${iid}/` }); } catch (e) { console.warn("deleteAccount: storage", e.message); }
      // сам обліковий запис
      try { await admin.auth().deleteUser(iid); } catch (e) { console.warn("deleteAccount: auth", e.code); }
      console.log(`deleteAccount: instructor ${iid} deleted by ${caller.uid}`);
      res.json({ ok: true }); return;
    }

    if (type === "student") {
      const target = typeof uid === "string" ? uid : null;
      if (!target || /[.#$[\]/]/.test(target)) { res.status(400).json({ error: "bad uid" }); return; }
      const self = caller.uid === target;
      if (!self && !isVendor && caller.uid !== iid) { res.status(403).json({ error: "forbidden" }); return; }
      if (self) {
        // самовидалення: прибираємо дані в усіх майстрів, де є цей клієнт, і сам обліковий запис
        const idx = Object.keys((await db.ref("instructor_index").get()).val() || {});
        // Перевіряємо майстрів пачками паралельно (по одному — повільно, коли майстрів тисячі)
        const has = async (id) => (await iRef(id, `users/${target}`).get()).exists() || (await iRef(id, `bookings/${target}`).get()).exists();
        for (let i = 0; i < idx.length; i += 25) {
          const part = idx.slice(i, i + 25);
          const hits = await Promise.all(part.map((id) => has(id).catch(() => false)));
          for (let j = 0; j < part.length; j++) if (hits[j]) await deleteStudentData(part[j], target, { tell: true });
        }
        // Та сама людина — майстер: її вхід, ключі й звернення лишаються, інакше вона втратила б свій кабінет майстра
        if (await isMasterLogin(target)) { console.log(`deleteAccount: student ${target} is also a master, login kept`); res.json({ ok: true, loginKept: true }); return; }
        await deleteFeedback(target).catch((e) => console.warn("deleteAccount: feedback", e.message));
        await db.ref(`system/tgPhone/${target}`).remove().catch(() => {});
        await db.ref(`passkeys/${target}`).remove().catch(() => {}); // ключі входу за Face ID / відбитком
        try { await admin.auth().deleteUser(target); } catch (e) { console.warn("deleteAccount: auth", e.code); }
      } else {
        await deleteStudentData(iid, target);
      }
      console.log(`deleteAccount: student ${target} (iid=${iid}) deleted by ${caller.uid}`);
      res.json({ ok: true }); return;
    }
    res.status(400).json({ error: "type" });
  } catch (e) {
    console.error("deleteAccount error:", e);
    res.status(500).json({ error: "server" });
  }
});

// Антисквотинг адрес: slugs/{slug} і salons/{slug} резервує сам користувач (правила дозволяють лише «на себе»),
// але кількість правилами не обмежити. Понад ліміт на акаунт нову адресу прибираємо (звичайно — 1 адреса; запас на повторні спроби).
const SLUGS_PER_ACCOUNT = 3, SALONS_PER_ACCOUNT = 5;
async function limitOwned(event, root, field, max) {
  const owner = event.data.val()?.[field];
  if (typeof owner !== "string" || !owner) return;
  const own = (await db.ref(root).orderByChild(field).equalTo(owner).get()).val() || {};
  if (Object.keys(own).length <= max) return;
  await event.data.ref.remove();
  console.warn(`limitOwned: ${root}/${event.params.slug} removed, ${field}=${owner} owns ${Object.keys(own).length}`);
}
exports.limitSlugs = onValueCreated({ ref: "slugs/{slug}", region: "europe-west1" }, (event) => limitOwned(event, "slugs", "iid", SLUGS_PER_ACCOUNT));
exports.limitSalons = onValueCreated({ ref: "salons/{slug}", region: "europe-west1" }, (event) => limitOwned(event, "salons", "ownerIid", SALONS_PER_ACCOUNT));
