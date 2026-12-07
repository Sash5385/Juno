// Черга: ключі слотів черги і запрошення наступного в черзі.
// Частина Cloud Functions (точка входу — functions/index.js).
const { iRef } = require("./base");

// Ключ черги: власник/«Один майстер» — "2026-06-10_09:00", календар майстра салону — "{masterId}~2026-06-10_09:00"
const queueKeyOf = (iid, master, date, time) => `${master && master !== iid ? master + "~" : ""}${date}_${time}`;
function parseSlotKey(key) {
  const s = String(key || "");
  const i = s.indexOf("~");
  const master = i > 0 ? s.slice(0, i) : null;
  const rest = i > 0 ? s.slice(i + 1) : s;
  const sep = rest.lastIndexOf("_");
  return { master, date: rest.slice(0, sep), time: rest.slice(sep + 1) };
}

// Хелпер: запросити наступного в черзі для слота.
// freedDurationHours — тривалість щойно скасованого запису: якщо відома,
// саме на неї треба записати клієнта з черги, а не на його власний вибір при
// вступі в чергу (інакше 2-годинний запис звільняється, а бронюється лише 1 год).
async function inviteNextInQueue(iid, slotKey, excludeUids = [], freedDurationHours = null) {
  const entriesSnap = await iRef(iid, `queue/${slotKey}/entries`).get();
  if (!entriesSnap.exists()) return;
  const entries = Object.entries(entriesSnap.val())
    .map(([uid, e]) => ({ uid, ...e }))
    .filter(e => e.status === "waiting" && !excludeUids.includes(e.uid))
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!entries.length) return;
  const next = entries[0];
  const upd = { status: "offered" };
  if (freedDurationHours) upd.offerDurationHours = freedDurationHours;
  await iRef(iid, `queue/${slotKey}/entries/${next.uid}`).update(upd);
  // onQueueInvite спрацює автоматично
}

// Для інших модулів functions/src
Object.assign(exports, { inviteNextInQueue, parseSlotKey, queueKeyOf });
