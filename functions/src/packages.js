// Пакети (абонементи): списання і повернення.
// Частина Cloud Functions (точка входу — functions/index.js).
const { iRef } = require("./base");
const { pushAdmin } = require("./notify");

// ── Пакети (абонементи) клієнта: users/{uid}/packages/{pid} = { name, total, expiresAt, serviceIds, uses: {ключ: ts} }.
// Залишок = total − кількість uses; запис за пакетом списує ключ (id запису, а при перенесенні — ключ старого запису,
// packageUseId), скасування його прибирає. Пише лише сервер (клієнт пакети читає, але змінити не може) — ідемпотентно.
const kyivDay = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });

async function consumePackage(iid, uid, bookingId, b) {
  let wantKey = b.rescheduledFrom && b.packageUseId ? String(b.packageUseId) : bookingId;
  // Перенесення переймає ключ списання старого запису. Захист від «безкоштовного» запису з підставленим
  // packageUseId: ключ віддає лише запис цього ж пакета з тими самими датою й часом, що в rescheduledFrom,
  // і лише одному новому запису. Якщо старий ще активний — скасовуємо його як перенесений (так і робить клієнт).
  if (wantKey !== bookingId) {
    const all = (await iRef(iid, `bookings/${uid}`).get()).val() || {};
    const keyOf = (id, x) => String(x.packageUseKey || x.packageUseId || id);
    const holders = Object.entries(all).filter(([id, x]) => id !== bookingId && x && x.packageId === b.packageId && keyOf(id, x) === wantKey);
    const old = holders.find(([, x]) => `${x.date} ${x.time}` === b.rescheduledFrom && (x.status !== "cancelled" || x.cancelledBy === "reschedule"));
    const otherActive = holders.some(([id, x]) => x.status !== "cancelled" && (!old || id !== old[0]));
    if (!old || otherActive) {
      console.warn(`consumePackage: недійсне перенесення пакета iid=${iid} uid=${uid} booking=${bookingId} key=${wantKey}`);
      wantKey = bookingId;
    } else if (old[1].status !== "cancelled") {
      await iRef(iid, `bookings/${uid}/${old[0]}`).update({ status: "cancelled", cancelledBy: "reschedule", cancelledAt: Date.now() }).catch(() => {});
    }
  }
  const pRef = iRef(iid, `users/${uid}/packages/${b.packageId}`);
  let reason = null;
  const useKey = wantKey;
  const res = await pRef.transaction((cur) => {
    reason = null;
    if (cur === null) return cur; // ще не в кеші — SDK повторить зі справжнім значенням
    const uses = cur.uses || {};
    const used = Object.keys(uses).filter((k) => k !== useKey).length;
    if (cur.expiresAt && b.date && b.date > kyivDay(cur.expiresAt)) reason = "термін пакета минув";
    else if (used >= (Number(cur.total) || 0)) reason = "у пакеті не лишилось записів";
    else if (Array.isArray(cur.serviceIds) && cur.serviceIds.length && !cur.serviceIds.includes(b.serviceId)) reason = "пакет не діє на цю послугу";
    if (reason) return undefined;
    return { ...cur, uses: { ...uses, [useKey]: Date.now() } };
  });
  const bRef = iRef(iid, `bookings/${uid}/${bookingId}`);
  if (!res.snapshot.exists()) reason = "пакет не знайдено";
  if (reason) {
    console.warn(`consumePackage: ${reason} iid=${iid} uid=${uid} booking=${bookingId}`);
    await bRef.update({ packageError: reason }).catch(() => {});
    await pushAdmin(iid, "⚠️ Пакет не списано", `${b.studentName || "Клієнт"} · ${b.date || ""} о ${b.time || ""}: ${reason}`).catch(() => {});
    return false;
  }
  await bRef.update({ packageUsed: true, packageUseKey: useKey }).catch(() => {});
  return true;
}

async function releasePackage(iid, uid, bookingId, b) {
  if (!b?.packageId || b.packageError) return;
  // packageUseKey — фактичний ключ списання (пише лише сервер); старі записи без нього — як раніше
  const useKey = b.packageUseKey ? String(b.packageUseKey) : b.packageUseId ? String(b.packageUseId) : bookingId;
  await iRef(iid, `users/${uid}/packages/${b.packageId}`).transaction((cur) => {
    if (cur === null) return cur;
    if (!cur.uses || !cur.uses[useKey]) return undefined;
    const uses = { ...cur.uses };
    delete uses[useKey];
    return { ...cur, uses: Object.keys(uses).length ? uses : null };
  }).catch(() => {});
}

// Для інших модулів functions/src
Object.assign(exports, { consumePackage, kyivDay, releasePackage });
