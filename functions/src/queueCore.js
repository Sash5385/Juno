// Черга: ключі слотів черги і запрошення наступного в черзі.
// Частина Cloud Functions (точка входу — functions/index.js).
const { OFFER_WINDOW_MS, bookingRange, iRef, localToMs, tzOf } = require("./base");
const { slotsRootOf } = require("./slotOps");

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
// Повертає, скільком надіслано запрошення.
async function inviteNextInQueue(iid, slotKey, excludeUids = [], freedDurationHours = null) {
  const read = async (k) => (await iRef(iid, `admin_settings/${k}`).get()).val();
  const [queueAutoFifo, queueBroadcast, autoQueueOffer] = await Promise.all(["queueAutoFifo", "queueBroadcast", "autoQueueOffer"].map(read));
  const mode = queueModeOf({ queueAutoFifo, queueBroadcast, autoQueueOffer });
  if (mode === "manual") return 0;
  const { master, date, time } = parseSlotKey(slotKey);
  if (!(localToMs(date, time, await tzOf(iid)) > Date.now())) return 0; // час уже минув
  // Запрошуємо лише на справді вільний слот, який зараз не тримається за кимось іншим
  const slot = (await iRef(iid, `${slotsRootOf(iid, master)}/${date}/slot${time.replace(":", "")}`).get()).val();
  if (!slot || slot.available !== true || slot.adminBlocked) return 0;
  if (Object.entries(slot.offeredTo || {}).some(([u, o]) => !excludeUids.includes(u) && Number(o?.until) > Date.now())) return 0;
  const entriesSnap = await iRef(iid, `queue/${slotKey}/entries`).get();
  if (!entriesSnap.exists()) return 0;
  // Хто колись не скористався запрошенням (offered, 30 хв минули), лишається в черзі — після тих, хто ще чекає
  const missed = (e) => e.status === "offered" && (e.offeredAt || 0) + OFFER_WINDOW_MS < Date.now();
  const entries = Object.entries(entriesSnap.val())
    .map(([uid, e]) => ({ uid, ...e }))
    .filter(e => (e.status === "waiting" || missed(e)) && !excludeUids.includes(e.uid))
    .sort((a, b) => missed(a) - missed(b) || (a.addedAt || 0) - (b.addedAt || 0));
  if (!entries.length) return 0;
  const upd = { status: "offered", offeredAt: Date.now() }; // offeredAt — відлік 30 хв на вкладці «Черга»
  if (freedDurationHours) upd.offerDurationHours = freedDurationHours;
  const list = mode === "broadcast" ? entries : entries.slice(0, 1);
  for (const e of list) await iRef(iid, `queue/${slotKey}/entries/${e.uid}`).update(upd);
  // onQueueInvite спрацює автоматично
  return list.length;
}

// Запис зник із часу (скасовано або перенесено): кличемо чергу на його початок, а якщо там нікого — на наступні години,
// які він займав (у чергу можна стати на будь-яку з них).
async function inviteForFreed(iid, b, excludeUids = []) {
  const r = bookingRange(b);
  if (!r) return;
  const prefix = queueKeyOf(iid, r.master, r.date, "");
  const q = (await iRef(iid, "queue").orderByKey().startAt(prefix).endAt(prefix + "\uf8ff").get()).val() || {};
  const times = Object.keys(q).map((k) => { const [h, m] = parseSlotKey(k).time.split(":").map(Number); return { k, min: h * 60 + (m || 0) }; })
    .filter((x) => x.min >= r.start && x.min < r.start + r.dur).sort((a, b2) => a.min - b2.min);
  for (const { k, min } of times) if (await inviteNextInQueue(iid, k, excludeUids, (r.start + r.dur - min) / 60)) return;
}

// Для інших модулів functions/src
Object.assign(exports, { inviteForFreed, inviteNextInQueue, queueModeOf, parseSlotKey, queueKeyOf });
