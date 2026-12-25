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

// Режим черги (Налаштування → Записи): fifo — першому, broadcast — усім одразу, manual — система сама не запрошує.
// «Пропозиція з черги» у Сповіщеннях вимкнена — те саме, що manual. Нічого не вибрано — fifo.
function queueModeOf(st) {
  if (st?.autoQueueOffer?.enabled === false) return "manual";
  if (st?.queueAutoFifo !== false) return "fifo";
  return st.queueBroadcast === true ? "broadcast" : "manual";
}

// Хелпер: АВТОМАТИЧНО запросити з черги на слот (кнопка майстра «Запросити» пише статус напряму, повз режим).
// freedDurationHours — тривалість щойно скасованого запису: якщо відома,
// саме на неї треба записати клієнта з черги, а не на його власний вибір при
// вступі в чергу (інакше 2-годинний запис звільняється, а бронюється лише 1 год).
async function inviteNextInQueue(iid, slotKey, excludeUids = [], freedDurationHours = null) {
  const read = async (k) => (await iRef(iid, `admin_settings/${k}`).get()).val();
  const [queueAutoFifo, queueBroadcast, autoQueueOffer] = await Promise.all(["queueAutoFifo", "queueBroadcast", "autoQueueOffer"].map(read));
  const mode = queueModeOf({ queueAutoFifo, queueBroadcast, autoQueueOffer });
  if (mode === "manual") return;
  const entriesSnap = await iRef(iid, `queue/${slotKey}/entries`).get();
  if (!entriesSnap.exists()) return;
  const entries = Object.entries(entriesSnap.val())
    .map(([uid, e]) => ({ uid, ...e }))
    .filter(e => e.status === "waiting" && !excludeUids.includes(e.uid))
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  if (!entries.length) return;
  const upd = { status: "offered", offeredAt: Date.now() }; // offeredAt — відлік 30 хв на вкладці «Черга»
  if (freedDurationHours) upd.offerDurationHours = freedDurationHours;
  for (const e of mode === "broadcast" ? entries : entries.slice(0, 1)) await iRef(iid, `queue/${slotKey}/entries/${e.uid}`).update(upd);
  // onQueueInvite спрацює автоматично
}

// Для інших модулів functions/src
Object.assign(exports, { inviteNextInQueue, queueModeOf, parseSlotKey, queueKeyOf });
