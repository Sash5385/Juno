// Точка входу Cloud Functions: лише реекспорт функцій. Код розкладено за темами в functions/src/:
//   src/base.js — Спільне: Firebase, iRef, мови й переклад, дати за Києвом, читання даних майстрів, ліміти, ліцензія
//   src/notify.js — Сповіщення: push клієнту/майстру/персоналу, тексти сповіщень, шаблони повідомлень
//   src/queueCore.js — Черга: ключі слотів черги і запрошення наступного в черзі
//   src/slotOps.js — Слоти запису: діапазон, блокування/звільнення, групові місця
//   src/packages.js — Пакети (абонементи): списання і повернення
//   src/bookingRules.js — Перевірка нового запису клієнта: ціна, підробки, ліміти
//   src/bookings.js — Тригер записів: новий, скасування, підтвердження, перенесення
//   src/students.js — Клієнти: реєстрація, злиття з карткою гостя, пробна ліцензія
//   src/queue.js — Черга: запрошення, лічильники для клієнтів, каскад, відкриття слота
//   src/slots.js — Розклад: VIP, автовідкриття, слоти без запису, звільнені слоти
//   src/messages.js — Чати й розсилки шаблонів
//   src/reminders.js — Нагадування: візити, повторний запис, особисті події, push-задачі, нотатки дня
//   src/license.js — Ліцензія: попередження про закінчення, дзеркало тарифу, ліміт майстрів
//   src/plans.js — Тарифи: ціни й функції Соло, Салон, Про
//   src/ops.js — Службове: форма зв'язку, журнал помилок, архів, резервні копії, Telegram
//   src/accounts.js — Видалення акаунтів і passkey
//   src/calendar.js — Підписка клієнта на календар (.ics за секретним посиланням)
//   src/payments.js — Оплата підписки: LiqPay і Monobank
// Спільні помічники модулі беруть один в одного через require (шари: base → notify → … → payments), без циклів.

const bookings = require("./src/bookings");
exports.onBookingChanged = bookings.onBookingChanged;
exports.cancelUnpaidBookings = require("./src/prepay").cancelUnpaidBookings;

const students = require("./src/students");
exports.ensureTrialLicense = students.ensureTrialLicense;
exports.onNewStudentRegistered = students.onNewStudentRegistered;
exports.guardStudentReview = students.guardStudentReview;

const queue = require("./src/queue");
exports.onQueueInvite = queue.onQueueInvite;
exports.onQueueEntryChanged = queue.onQueueEntryChanged;
exports.rebuildQueueMirrors = queue.rebuildQueueMirrors;
exports.cascadeQueueInvites = queue.cascadeQueueInvites;
exports.onAdminSlotOpened = queue.onAdminSlotOpened;
exports.onMasterSlotOpened = queue.onMasterSlotOpened;

const slots = require("./src/slots");
exports.unlockVipSlots = slots.unlockVipSlots;
exports.autoOpenSlots = slots.autoOpenSlots;
exports.releaseOrphanSlots = slots.releaseOrphanSlots;
exports.onSlotFreed = slots.onSlotFreed;
exports.onMasterSlotFreed = slots.onMasterSlotFreed;
exports.flushSlotFreedQueue = slots.flushSlotFreedQueue;
exports.flushRescheduleQueue = slots.flushRescheduleQueue;

const messages = require("./src/messages");
exports.onStudentMessage = messages.onStudentMessage;
exports.onInstructorMessage = messages.onInstructorMessage;
exports.onStudentMasterMessage = messages.onStudentMasterMessage;
exports.onMasterThreadMessage = messages.onMasterThreadMessage;
exports.onTemplatePush = messages.onTemplatePush;
exports.onTemplateTest = messages.onTemplateTest;

const reminders = require("./src/reminders");
exports.sendLessonReminders = reminders.sendLessonReminders;
exports.sendRebookReminders = reminders.sendRebookReminders;
exports.sendPersonalEventReminders = reminders.sendPersonalEventReminders;
exports.onPushTask = reminders.onPushTask;
exports.flushDayNoteReminders = reminders.flushDayNoteReminders;

const license = require("./src/license");
exports.checkLicenseExpiry = license.checkLicenseExpiry;
exports.syncPlanMirror = license.syncPlanMirror;
exports.enforceMastersLimit = license.enforceMastersLimit;

const ops = require("./src/ops");
exports.submitContact = ops.submitContact;
exports.submitFeedback = ops.submitFeedback;
exports.replyFeedback = ops.replyFeedback;
exports.reportError = ops.reportError;
exports.cleanupErrorLog = ops.cleanupErrorLog;
exports.archiveOldBookings = ops.archiveOldBookings;
exports.nightlyBackup = ops.nightlyBackup;
exports.manualBackup = ops.manualBackup;
exports.telegramWebhook = ops.telegramWebhook;
exports.onTelegramConfig = ops.onTelegramConfig;
exports.telegramLogin = ops.telegramLogin;

const accounts = require("./src/accounts");
exports.passkey = accounts.passkey;
exports.deleteAccount = accounts.deleteAccount;
exports.limitSlugs = accounts.limitSlugs;
exports.limitSalons = accounts.limitSalons;
exports.onTelegramUnlink = accounts.onTelegramUnlink;

const calendar = require("./src/calendar");
exports.calendarFeed = calendar.calendarFeed;

const payments = require("./src/payments");
exports.createLiqPayOrder = payments.createLiqPayOrder;
exports.liqpayCallback = payments.liqpayCallback;
exports.createMonobankInvoice = payments.createMonobankInvoice;
exports.monobankCallback = payments.monobankCallback;
