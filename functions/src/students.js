// Клієнти: реєстрація, злиття з карткою гостя, пробна ліцензія.
// Частина Cloud Functions (точка входу — functions/index.js).
const { admin, bookingRange, iRef, localDateKey, localToMs, onValueCreated, onValueWritten, t, tzOf } = require("./base");
const { buildAdminLink, pushAdmin, sendActiveTemplates } = require("./notify");
const { seatKeyOf } = require("./slotOps");

// Нормалізує телефон до самих цифр для порівняння (+380 67 123-45-67 -> 380671234567)
// Старі картки з номером без коду («067 123 45 67», «8067…») — як український +380
function normPhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (/^0\d{9}$/.test(d)) return "38" + d;
  if (/^80\d{9}$/.test(d)) return "3" + d;
  return d;
}

// Клієнт, доданий вручну адміном (картка клієнта без .profile), запросив
// себе через посилання ("🔗 Запросити" в картці клієнта) або просто
// самостійно зареєструвався з тим самим номером телефону — зливаємо
// операційні поля (знижку/фікс.ціну/нотатки/години/VIP/медалі) в щойно
// зареєстрований акаунт. Записи від сьогодні й далі теж переносимо (movedBookings), щоб клієнт бачив їх у кабінеті
// й отримував нагадування. Минулі записи й чати лишаються під старим ключем.
// Картка, яку створив майстер: ключ push() («-O…») або guest_<телефон>, а не uid. Після правки імені в неї з'являється profile — вона
// все одно лишається карткою майстра, а не зареєстрованим клієнтом.
const ownCard = (key) => /^(-|guest_)/.test(String(key));
const isStub = (key, u) => !u?.profile || ownCard(key);

// Зміни для перенесення активних записів (від сьогодні) з картки майстра на акаунт клієнта. Ключ запису той самий.
// movedFrom — познака для onBookingChanged: це не новий запис (без сповіщень, слоти вже зайняті); клієнт це поле писати не може.
async function movedBookings(iid, oldKey, uid) {
  const patch = {};
  const today = localDateKey(Date.now(), await tzOf(iid));
  const all = (await iRef(iid, `bookings/${oldKey}`).orderByChild("date").startAt(today).get()).val() || {};
  for (const [id, b] of Object.entries(all)) {
    if (!b || b.status === "cancelled" || b.cancelledBy || b.status === "noshow" || b.status === "personal") continue;
    patch[`bookings/${uid}/${id}`] = { ...b, movedFrom: `${oldKey}~${id}` };
    patch[`bookings/${oldKey}/${id}`] = null;
    patch[`sentReminders/${oldKey}/${id}`] = null; // картка сповіщень не отримувала — клієнту нагадуємо з нуля
    patch[`rescheduleQueue/${oldKey}/${id}`] = null;
    if (b.groupKey) {
      const seat = `groupSeats/${b.date}/${seatKeyOf(iid, b)}/seats/${id}`;
      if ((await iRef(iid, seat).get()).exists()) patch[seat] = uid;
    }
    if (b.masterId && b.masterId !== iid) patch[`masterClients/${b.masterId}/${uid}`] = true;
    patch[`activeStudents/${uid}`] = true;
    patch[`recentStudents/${uid}`] = Date.now();
  }
  return patch;
}

async function mergeInvitedStudentRecord(iid, uid, profile) {
  try {
    let oldKey = null;
    const token = profile?.inviteToken;
    if (token) {
      const invite = (await iRef(iid, `invites/${token}`).get()).val();
      if (invite?.studentKey) oldKey = invite.studentKey;
    }
    if (!oldKey) {
      // Без запрошення зливаємо лише за ПІДТВЕРДЖЕНИМ телефоном акаунта (вхід за SMS):
      // номер з анкети може ввести будь-хто і так забрати чужу картку (знижку, VIP, нотатки).
      const authPhone = await admin.auth().getUser(uid).then((u) => normPhone(u.phoneNumber)).catch(() => null);
      const phone = authPhone && authPhone === normPhone(profile?.phone) ? authPhone : null;
      if (phone) {
        const usersVal = (await iRef(iid, "users").get()).val() || {};
        const matches = Object.entries(usersVal).filter(([key, u]) =>
          key !== uid && isStub(key, u) && normPhone(u?.phone) === phone
        );
        if (matches.length === 1) oldKey = matches[0][0];
      }
    }
    if (token) await iRef(iid, `invites/${token}`).remove().catch(() => {});
    if (!oldKey || oldKey === uid) return;

    const old = (await iRef(iid, `users/${oldKey}`).get()).val();
    // Захист: зливаємо тільки із "заглушки" адміна (без .profile) —
    // ніколи не чіпаємо чужий реальний зареєстрований акаунт.
    if (!old || !isStub(oldKey, old)) return;

    const patch = {};
    [
      "discount", "customPrice", "notes", "hours", "hoursOffset",
      "isVip", "noIntervalLimit", "blocked", "badges",
      "maneuverCounts", "maneuverSuccessCounts", "createdAt", "packages",
    ].forEach((f) => { if (old[f] !== undefined) patch[`users/${uid}/${f}`] = old[f]; });
    Object.assign(patch, await movedBookings(iid, oldKey, uid));
    const color = (await iRef(iid, `studentColors/${oldKey}`).get()).val();
    if (color) { patch[`studentColors/${uid}`] = color; patch[`studentColors/${oldKey}`] = null; }
    patch[`users/${oldKey}`] = null;
    patch[`users/${uid}/profile/inviteToken`] = null;
    await iRef(iid).update(patch);
    console.log(`mergeInvitedStudentRecord: iid=${iid} merged ${oldKey} -> ${uid}`);
  } catch (e) {
    console.error("mergeInvitedStudentRecord failed:", e);
  }
}

// Новий майстер/салон (створено профіль) — гарантуємо пробний період на сервері.
// Інакше, обійшовши екран налаштування (прямий запис у БД), можна лишитись без вузла license,
// а без нього обмеження підписки не діють. Наявну ліцензію не чіпаємо; старі простори без license — теж (тригер лише на створення).
const SERVER_TRIAL_DAYS = 14;
exports.ensureTrialLicense = onValueCreated(
  { ref: "instructors/{iid}/admin_settings/profile", region: "europe-west1" },
  async (event) => {
    const { iid } = event.params;
    const res = await iRef(iid, "license").transaction((cur) => {
      // Пробний період без дати кінця (або вузол без статусу) — це безстрокова ліцензія в обхід екрана реєстрації: ставимо дату
      if (cur && cur.status && !(cur.status === "trial" && !cur.trialEndsAt)) return; // уже є — нічого не міняємо
      return { ...(cur || {}), status: "trial", trialEndsAt: Date.now() + SERVER_TRIAL_DAYS * 24 * 3600 * 1000, createdBy: "server" };
    }).catch((e) => { console.error("ensureTrialLicense failed", e); return null; });
    if (res?.committed) console.log(`ensureTrialLicense: trial created by server iid=${iid}`);
  }
);

// Новий клієнт зареєструвався (заповнив анкету) — сповіщаємо адміна
exports.onNewStudentRegistered = onValueCreated(
  { ref: "instructors/{iid}/users/{uid}/profile", region: "europe-west1" },
  async (event) => {
    const profile = event.data.val();
    const { iid, uid } = event.params;
    if (ownCard(uid)) return; // майстер змінив ім'я у своїй картці — це не реєстрація
    await mergeInvitedStudentRecord(iid, uid, profile);
    const name  = profile?.name  || "Новий клієнт";
    const phone = profile?.phone || "";
    console.log(`onNewStudentRegistered: iid=${iid} uid=${uid} name="${name}"`);
    const nameFor = (L) => profile?.name || t(L, "Новий клієнт");
    await pushAdmin(iid, (L) => t(L, "🎉 Новий клієнт"), (L) => (phone ? `${nameFor(L)} · ${phone}` : nameFor(L)), {
      url: buildAdminLink("https://aldemi.com.ua/junoadmin", { uid }),
    });
    await sendActiveTemplates(iid, uid, "auto_welcome", (L) => ({ "ім'я": nameFor(L) })).catch(() => {});
  }
);

// Відгук клієнта (reviews/{uid}/{bookingId}) — лише після візиту. Правила бази перевіряють статус запису, але не час
// (дату в правилах не порахувати), тож відгук до ще не завершеного запису (бот: записався → одразу 5★) прибираємо.
// Запису вже немає в bookings (архів) — не чіпаємо: клієнт туди писати не може, а майстер міг лише показати/сховати старий відгук.
exports.guardStudentReview = onValueWritten(
  { ref: "instructors/{iid}/reviews/{uid}/{rid}", region: "europe-west1" },
  async (event) => {
    const rv = event.data.after.val();
    if (!rv || rv.status !== "approved") return;
    const { iid, uid, rid } = event.params;
    const r = bookingRange((await iRef(iid, `bookings/${uid}/${rid}`).get()).val());
    if (!r) return;
    const end = localToMs(r.date, `${Math.floor(r.start / 60)}:${r.start % 60}`, await tzOf(iid)) + r.dur * 60000;
    if (!(end > Date.now())) return;
    await event.data.after.ref.remove();
    console.warn(`guardStudentReview: removed early review iid=${iid} uid=${uid} rid=${rid}`);
  }
);
