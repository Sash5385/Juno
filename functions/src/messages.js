// Чати й розсилки шаблонів.
// Частина Cloud Functions (точка входу — functions/index.js).
const { iRef, onValueCreated, t } = require("./base");
const { getInstructorName, pushAdmin, pushMaster, pushStudent, saveNotification, studentMsgVerdict } = require("./notify");
const clip = (v) => (typeof v === "string" ? v.trim().slice(0, 40) : "");

// Зайве повідомлення прибираємо разом із лічильником непрочитаних, який уже збільшив клієнт
async function dropMsg(msgRef, unreadRef) {
  await msgRef.remove().catch(() => {});
  await unreadRef.transaction((n) => (n === null ? n : Math.max(0, (Number(n) || 0) - 1))).catch(() => {});
}

// Студент надіслав повідомлення → пуш адміну
exports.onStudentMessage = onValueCreated(
  { ref: "instructors/{iid}/chats/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "student") return;

    const { iid, uid } = event.params;
    const verdict = uid === "general" ? "push" : await studentMsgVerdict(iid, uid);
    if (verdict === "drop") { await dropMsg(event.data.ref, iRef(iid, `chatMeta/${uid}/unreadForAdmin`)); return; } // флуд — не зберігаємо
    if (verdict !== "push") return;
    // Ім'я — з анкети клієнта (поле name у повідомленні клієнт може підмінити); загальний чат (uid="general")
    // кладе ім'я прямо в повідомлення — users/general/profile не існує.
    let name = uid === "general" ? msg.name : null;
    if (!name) name = (await iRef(iid, `users/${uid}/profile`).get()).val()?.name || clip(msg.name);

    const text = msg.text || "";
    await pushAdmin(iid, (L) => `💬 ${name || t(L, "Клієнт")}`, text.length > 100 ? text.slice(0, 100) + "…" : text);
  }
);

// Адмін надіслав повідомлення (ручний чат, розсилка, ручна відправка
// шаблону з вкладки "Шаблони") → пуш клієнту. Раніше такого тригера не було
// взагалі — ці повідомлення лише записувались у chats/{uid}, а push
// студенту ніколи не йшов. auto:true пропускаємо — ті повідомлення вже
// отримали власний push з sendActiveTemplates (auto_confirm/auto_cancel),
// інакше клієнт отримав би два пуші на одне й те саме повідомлення.
exports.onInstructorMessage = onValueCreated(
  { ref: "instructors/{iid}/chats/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "admin" || msg.auto) return;

    const { iid, uid } = event.params;
    if (uid === "general" || uid === "__broadcast__") return; // історія розсилок — не чат клієнта

    const text = msg.text || "";
    if (!text) return;
    const name = (typeof msg.senderName === "string" && msg.senderName.trim()) || await getInstructorName(iid);
    const chatTitle = (L) => `💬 ${name || t(L, "Майстер")}`, chatBody = text.length > 100 ? text.slice(0, 100) + "…" : text;
    await pushStudent(iid, uid, chatTitle, chatBody, {
      url: "https://aldemi.com.ua/junoclient/cabinet/chat",
    });
    // «Події» клієнта: відповідь у чаті видно й без push (немає токена / вимкнено)
    await saveNotification(iid, uid, chatTitle, chatBody, "admin_message").catch(() => {});
  }
);

// Салон: окремі треди клієнта з майстром — chats_m/{mid}/{uid}. Непрочитані й push — по треду (chatMeta_m/{mid}/{uid}).
// Клієнт написав майстру → push саме цьому майстру (власник бачить тред в адмінці й без push)
exports.onStudentMasterMessage = onValueCreated(
  { ref: "instructors/{iid}/chats_m/{mid}/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "student") return;
    const { iid, mid, uid } = event.params;
    const verdict = await studentMsgVerdict(iid, uid);
    if (verdict === "drop") { await dropMsg(event.data.ref, iRef(iid, `chatMeta_m/${mid}/${uid}/unreadForAdmin`)); return; } // флуд — не зберігаємо
    if (verdict !== "push") return;
    const name = (await iRef(iid, `users/${uid}/profile`).get()).val()?.name || clip(msg.name);
    const text = msg.text || "";
    await pushMaster(iid, mid, (L) => `💬 ${name || t(L, "Клієнт")}`, text.length > 100 ? text.slice(0, 100) + "…" : text);
  }
);

// Майстер (або власник) написав у тред з майстром → push клієнту з посиланням на цей тред
exports.onMasterThreadMessage = onValueCreated(
  { ref: "instructors/{iid}/chats_m/{mid}/{uid}/{msgId}", region: "europe-west1" },
  async (event) => {
    const msg = event.data.val();
    if (!msg || msg.from !== "admin" || msg.auto) return;
    const { iid, mid, uid } = event.params;
    const text = msg.text || "";
    if (!text) return;
    let name = typeof msg.senderName === "string" && msg.senderName.trim();
    if (!name) name = (await iRef(iid, `staff/${mid}/name`).get()).val() || (await getInstructorName(iid));
    const chatTitle = (L) => `💬 ${name || t(L, "Майстер")}`, chatBody = text.length > 100 ? text.slice(0, 100) + "…" : text;
    await pushStudent(iid, uid, chatTitle, chatBody, {
      url: `https://aldemi.com.ua/junoclient/cabinet/chat?m=${encodeURIComponent(mid)}`,
    });
    await saveNotification(iid, uid, chatTitle, chatBody, "admin_message").catch(() => {});
  }
);

// Ручна відправка шаблону з каналом "push" (вкладка "Шаблони") — клієнт
// отримує лише push-сповіщення, без запису повідомлення в чат. Клієнт
// пише в цей тимчасовий вузол, функція шле push і одразу прибирає запис.
exports.onTemplatePush = onValueCreated(
  { ref: "instructors/{iid}/templatePush/{uid}/{pushId}", region: "europe-west1" },
  async (event) => {
    const req = event.data.val();
    const { iid, uid, pushId } = event.params;
    if (req && req.title) {
      const title = (L) => t(L, req.title); // типові заголовки шаблонів — мовою клієнта
      await pushStudent(iid, uid, title, req.body || "", {});
      await saveNotification(iid, uid, title, req.body || "", "template").catch(() => {});
    }
    await iRef(iid, `templatePush/${uid}/${pushId}`).remove().catch(() => {});
  }
);

// «Надіслати тест собі» з вкладки «Шаблони»: майстер бачить, як прийде сповіщення клієнту
exports.onTemplateTest = onValueCreated(
  { ref: "instructors/{iid}/templateTest/{id}", region: "europe-west1" },
  async (event) => {
    const { iid, id } = event.params;
    const req = event.data.val();
    if (req && typeof req.title === "string" && typeof req.body === "string") {
      await pushAdmin(iid, `🧪 ${req.title.slice(0, 100)}`, req.body.slice(0, 1000), {}).catch(() => false);
    }
    await iRef(iid, `templateTest/${id}`).remove().catch(() => {});
  }
);
