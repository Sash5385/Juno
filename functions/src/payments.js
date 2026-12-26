// Оплата підписки: LiqPay і Monobank.
// Частина Cloud Functions (точка входу — functions/index.js).
const { admin, crypto, db, defineSecret, iRef, onRequest, t } = require("./base");
const { pushAdmin } = require("./notify");
const { PLAN_INFO, planPrice, validTier } = require("./plans");

// ─── Оплата підписки: LiqPay + Monobank ───────────────────────────
// Обидва провайдери дають готовий hosted-чекаут з Apple Pay/Google Pay/карткою.
// LiqPay action:"subscribe" — справжнє автосписання щомісяця (вебхук сам
// продовжує ліцензію, без участі вендора). Monobank Acquiring — рахунок
// (invoice), не підписка: автосписання карткою Monobank Acquiring не дає,
// тому майстру доведеться раз на місяць самому натиснути оплату —
// але вендору (нам) все одно нічого перемикати вручну, вебхук робить усе сам.

const LIQPAY_PUBLIC_KEY  = defineSecret("LIQPAY_PUBLIC_KEY");
const LIQPAY_PRIVATE_KEY = defineSecret("LIQPAY_PRIVATE_KEY");
const MONOBANK_TOKEN     = defineSecret("MONOBANK_TOKEN");

// Ціни тарифів — у ./plans.js (Соло, Салон, Про + доплата за Telegram-бот до Соло)
const LICENSE_PERIOD_MS      = 31  * 24 * 3600 * 1000; // трохи більше місяця — запас на затримку вебхука
const LICENSE_YEAR_PERIOD_MS = 366 * 24 * 3600 * 1000;

// LiqPay: signature = base64( sha1_binary(private_key + data + private_key) )
function liqpaySign(privateKey, data) {
  return crypto.createHash("sha1").update(privateKey + data + privateKey, "utf8").digest("base64");
}

// Продовжує ліцензію конкретного майстра на місяць від сьогодні, а якщо
// вона ще активна — від дати закінчення поточного періоду (щоб оплата
// заздалегідь не "згоряла").
// dedupeKey — унікальний ID саме цієї транзакції (LiqPay payment_id,
// Monobank invoiceId), а НЕ order_id/reference (той повторюється щомісяця
// для однієї підписки). Провайдери повторюють вебхук, якщо не отримали 200
// вчасно, тому без цієї перевірки один і той самий платіж продовжував би
// ліцензію по кілька разів. Транзакція на вузлі дедуплікації — щоб два
// майже одночасні повтори вебхука не проскочили обидва.
// tier — тариф (solo|salon|pro) і tg — доплата за бот; tier = null у старих посиланнях (до появи тарифів):
// тоді тариф ліцензії не змінюється (такі оплати зберігають повний доступ).
async function extendLicense(iid, provider, dedupeKey, ...rest) {
  try { return await doExtend(iid, provider, dedupeKey, ...rest); }
  catch (e) { // не дописали ліцензію — знімаємо мітку, щоб повтор вебхука зарахував платіж, а не відкинув як дубль
    if (dedupeKey) await db.ref(`system/payDone/${iid}/${dedupeKey}`).remove().catch(() => {});
    throw e;
  }
}
async function doExtend(iid, provider, dedupeKey, extra = {}, plan = "month", tier = null, tg = false) {
  const now = Date.now();
  if (dedupeKey) {
    // Мітка оброблених платежів — у system (майстер її не бачить і не змінить); license/processedPayments — старі платежі
    const old = (await iRef(iid, `license/processedPayments/${dedupeKey}`).get()).val();
    const result = old ? { committed: false } : await db.ref(`system/payDone/${iid}/${dedupeKey}`).transaction(current => current === null ? now : undefined);
    if (!result.committed) {
      console.log(`extendLicense: duplicate webhook, skipped (iid=${iid}, provider=${provider}, key=${dedupeKey})`);
      return false;
    }
  }
  const snap = await iRef(iid, "license").get();
  const lic = snap.val() || {};
  // Оплачений період починається після поточного: активної підписки або невикористаного пробного періоду
  // (призупинили вручну, а оплачений строк ще не минув — залишок теж не згорає)
  const curUntil = lic.status === "trial" ? lic.trialEndsAt : lic.expiresAt || (lic.status === "suspended" ? lic.trialEndsAt : null);
  const base = curUntil > now ? curUntil : now;
  const periodMs = plan === "year" ? LICENSE_YEAR_PERIOD_MS : LICENSE_PERIOD_MS;
  const newExpiresAt = base + periodMs;
  const patch = {
    status: "active",
    plan: plan === "year" ? "yearly" : "monthly",
    provider,
    expiresAt: newExpiresAt,
    lastPaymentAt: now,
    ...extra,
  };
  if (validTier(tier)) {
    patch.tier = tier;
    patch.addons = { tgbot: tier === "solo" && !!tg };
  }
  // Журнал платежу — щоб за поверненням коштів точно відкотити саме цей період
  if (dedupeKey) {
    patch[`paymentLog/${dedupeKey}`] = {
      at: now, provider, periodMs, newExpiresAt,
      prevStatus: lic.status || null,
      prevExpiresAt: lic.expiresAt || null,
      prevPlan: lic.plan || null,
      prevTier: lic.tier || null,
      prevTgbot: lic.addons?.tgbot === true,
      // Тариф цього платежу — для журналу оплат у суперадмінці (ціна тарифу, не фактична сума тестової оплати)
      tier: validTier(tier) ? tier : null,
      tgbot: tier === "solo" && !!tg,
      price: planPrice(validTier(tier) ? tier : "solo", plan, tier === "solo" && !!tg),
    };
  }
  // Журнал у system — головний (за ним рахуємо повернення); копія в license — для суперадмінки
  if (dedupeKey) await db.ref(payLogPath(iid, dedupeKey)).set(patch[`paymentLog/${dedupeKey}`]);
  await iRef(iid, "license").update(patch);
  return true;
}

// За чий простір платить людина: майстер салону бачить підписку салону, тож і платіж іде салону, а не його власному uid
async function payerIid(uid) {
  const iid = (await db.ref(`staff_index/${uid}/iid`).get()).val();
  if (!iid || iid === uid || typeof iid !== "string") return uid;
  return (await iRef(iid, `staff/${uid}/role`).get()).val() === "master" ? iid : uid;
}
const payLogPath = (iid, key) => `system/payLog/${iid}/${key}`;
// Старі платежі (журнал лише в license) переносимо в system; стерті майстром рядки повертаємо в license. Викликає checkLicenseExpiry.
async function syncPayLog(iid, license) {
  const pub = license.paymentLog || {};
  const own = (await db.ref(`system/payLog/${iid}`).get()).val() || {};
  const upd = {};
  for (const [k, v] of Object.entries(pub)) if (!own[k]) upd[`system/payLog/${iid}/${k}`] = v;
  for (const [k, v] of Object.entries(own)) if (!pub[k]) upd[`instructors/${iid}/license/paymentLog/${k}`] = v;
  if (Object.keys(upd).length) await db.ref().update(upd);
}

// Повернення коштів (статус "reversed" у вебхуку): знімаємо період, який дав цей платіж.
// Якщо після нього нових оплат не було — повертаємо ліцензію до стану ДО платежу
// (trial лишається trial, active — з попередньою датою, а якщо раніше її не було —
// suspended). Інакше просто віднімаємо тривалість цього платежу. Повторний вебхук
// ігнорується (прапорець reversedAt). Повертає "active" — доступ іще діє, "off" — підписку знято, false — нічого не змінено.
async function reverseLicense(iid, provider, dedupeKey) {
  if (!dedupeKey) return false;
  const sysRef = db.ref(payLogPath(iid, dedupeKey));
  let log = (await sysRef.get()).val();
  if (!log) { // платіж до появи system/payLog
    log = (await iRef(iid, `license/paymentLog/${dedupeKey}`).get()).val();
    if (log) await sysRef.set(log);
  }
  if (!log) { console.warn(`reverseLicense: no payment log (iid=${iid}, key=${dedupeKey})`); return false; }
  const claim = await sysRef.child("reversedAt").transaction(cur => cur === null ? Date.now() : undefined);
  if (!claim.committed) { console.log(`reverseLicense: already reversed (key=${dedupeKey})`); return false; }

  try { return await undoPayment(iid, dedupeKey, log); }
  catch (e) { await sysRef.child("reversedAt").remove().catch(() => {}); throw e; } // не дописали — повтор вебхука має спрацювати
}
async function undoPayment(iid, dedupeKey, log) {
  const lic = (await iRef(iid, "license").get()).val() || {};
  const now = Date.now();
  let patch;
  if (lic.expiresAt === log.newExpiresAt) {
    // нових оплат після цієї не було — повний відкат
    patch = log.prevStatus === "active" && log.prevExpiresAt
      ? { status: "active", expiresAt: log.prevExpiresAt, plan: log.prevPlan || "monthly" }
      : log.prevStatus === "trial"
        ? { status: "trial", expiresAt: null, plan: null }
        : { status: "suspended", expiresAt: null, plan: null };
    // Тариф і доплату за бот — як до платежу
    patch.tier = log.prevTier || null;
    patch.addons = log.prevTier ? { tgbot: log.prevTgbot === true } : null;
    if (lic.status === "suspended") delete patch.status; // призупинено вручну — повернення коштів цього не знімає
  } else {
    // були й пізніші оплати — віднімаємо лише цей період
    patch = { expiresAt: Math.max(now, (lic.expiresAt || now) - (log.periodMs || 0)) };
  }
  await iRef(iid, "license").update({ ...patch, lastRefundAt: now, [`paymentLog/${dedupeKey}`]: { ...log, reversedAt: now } });
  const after = { ...lic, ...patch };
  const until = after.status === "active" ? after.expiresAt : after.status === "trial" ? after.trialEndsAt : 0;
  return until > now ? "active" : "off";
}

// order_id/reference провайдера несе iid майстра, щоб вебхук (без
// Firebase Auth контексту) знав, кому продовжувати ліцензію. UID Firebase
// Auth ніколи не містить дефіс, тож розбір безпечний.
// Код тарифу: перша літера тарифу (s|c|p — Соло, Салон, Про) + період (m|y) + "t" — доплата за бот,
// напр. "cy" = Салон на рік, "smt" = Соло на місяць із ботом. LiqPay повторює order_id при автосписанні,
// тож тариф зберігається й у наступних місяцях. Старі посилання: без коду = місяць, "-y-" = рік (без тарифу).
const TIER_CODE = { solo: "s", salon: "c", pro: "p" };
const CODE_TIER = { s: "solo", c: "salon", p: "pro" };
function buildPaymentRef(iid, plan, tier, tg) {
  const code = `${TIER_CODE[tier] || "s"}${plan === "year" ? "y" : "m"}${tier === "solo" && tg ? "t" : ""}`;
  return `drivepad-${iid}-${code}-${Date.now()}`;
}
function parsePaymentRef(ref) {
  const m = /^drivepad-([^-]+)(?:-(y|[scp][my]t?))?-\d+$/.exec(ref || "");
  if (!m) return null;
  const code = m[2] || "";
  if (code.length < 2) return { iid: m[1], plan: code === "y" ? "year" : "month", tier: null, tg: false };
  return { iid: m[1], plan: code[1] === "y" ? "year" : "month", tier: CODE_TIER[code[0]], tg: code[2] === "t" };
}

// Тариф із запиту фронту: { plan: month|year, tier: solo|salon|pro, tg: true|false }
function orderFromBody(body) {
  const plan = body?.plan === "year" ? "year" : "month";
  const tier = validTier(body?.tier) ? body.tier : "solo";
  const tg = tier === "solo" && body?.tg === true;
  return { plan, tier, tg, amount: planPrice(tier, plan, tg) };
}
function orderDescription({ plan, tier, tg }, testPay) {
  const name = `Juno ${PLAN_INFO[tier].label}${tg ? " + Telegram-бот" : ""}`;
  return `${name} — ${plan === "year" ? "річна" : "місячна"} підписка${testPay ? " (ТЕСТ 1₴)" : ""}`;
}
const periodWord = (plan) => (plan === "year" ? "рік" : "місяць");

module.exports.syncPayLog = syncPayLog;
module.exports._test = { buildPaymentRef, parsePaymentRef, orderFromBody };

// Тестова оплата 1₴: сума береться на СЕРВЕРІ, якщо в БД є payment_test/{iid} = true.
// Вузол payment_test закритий правилами (за замовчуванням — заборона для клієнтів),
// тож вмикається лише вручну в Firebase Console (Realtime Database) для тестового
// майстра — майстер сам собі знижку виставити не може. Тариф/термін не
// змінюються: тестова оплата "рік" все одно продовжує ліцензію на рік.
async function isTestPayment(iid) {
  try { return (await db.ref(`payment_test/${iid}`).get()).val() === true; }
  catch { return false; }
}

// Створення LiqPay-замовлення на підписку. Викликається з фронту (кнопка
// оплати в Налаштуваннях), авторизований запит — Bearer ID-токен адміна.
exports.createLiqPayOrder = onRequest(
  { region: "europe-west1", secrets: [LIQPAY_PUBLIC_KEY, LIQPAY_PRIVATE_KEY], cors: true },
  async (req, res) => {
    if (req.method !== "POST") { res.status(405).send("Method not allowed"); return; }
    // LiqPay тимчасово вимкнено (приймаємо лише Monobank). Колбек liqpayCallback працює далі —
    // існуючі підписки з автосписанням продовжуються. Повернути: змінна середовища LIQPAY_ENABLED=1.
    if (process.env.LIQPAY_ENABLED !== "1") { res.status(503).json({ error: "liqpay disabled" }); return; }
    try {
      const authHeader = req.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
      const decoded = await admin.auth().verifyIdToken(idToken);
      const iid = await payerIid(decoded.uid);
      const order = orderFromBody(req.body);
      const { plan } = order;
      const testPay = await isTestPayment(iid);

      const publicKey  = LIQPAY_PUBLIC_KEY.value();
      const privateKey = LIQPAY_PRIVATE_KEY.value();
      const now = new Date();
      const pad = n => String(n).padStart(2, "0");
      const subscribeDateStart = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      const payload = {
        version: 3,
        public_key: publicKey,
        action: "subscribe",
        amount: testPay ? 1 : order.amount,
        currency: "UAH",
        description: orderDescription(order, testPay),
        order_id: buildPaymentRef(iid, plan, order.tier, order.tg),
        subscribe: 1,
        subscribe_date_start: subscribeDateStart,
        subscribe_periodicity: plan === "year" ? "year" : "month",
        server_url: "https://europe-west1-juno-booking.cloudfunctions.net/liqpayCallback",
        result_url: "https://aldemi.com.ua/junoadmin/",
        language: "uk",
      };
      const data = Buffer.from(JSON.stringify(payload)).toString("base64");
      const signature = liqpaySign(privateKey, data);
      res.json({ data, signature, action: "https://www.liqpay.ua/api/3/checkout" });
    } catch (e) {
      console.error("createLiqPayOrder error:", e);
      res.status(500).json({ error: "server error" });
    }
  }
);

// Серверний колбек LiqPay — приходить POST з полями data+signature напряму
// від LiqPay (без Firebase Auth, підпис — єдиний захист, тому перевіряємо
// його завжди перед тим, як довіряти вмісту).
exports.liqpayCallback = onRequest(
  { region: "europe-west1", secrets: [LIQPAY_PRIVATE_KEY] },
  async (req, res) => {
    try {
      const { data, signature } = req.body || {};
      if (!data || !signature) { res.status(400).send("bad request"); return; }
      const privateKey = LIQPAY_PRIVATE_KEY.value();
      const expected = liqpaySign(privateKey, data);
      // Порівняння за сталий час (не видає довжину збігу префікса через таймінг)
      const a = Buffer.from(String(expected)), b = Buffer.from(String(signature));
      if (a.length !== b.length || !require("crypto").timingSafeEqual(a, b)) {
        console.error("liqpayCallback: invalid signature");
        res.status(400).send("invalid signature");
        return;
      }
      const payload = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
      console.log(`liqpayCallback: order=${payload.order_id} status=${payload.status}`);
      const parsed = parsePaymentRef(payload.order_id);
      const iid = parsed?.iid;
      if (!iid) {
        console.error(`liqpayCallback: cannot parse iid from order_id=${payload.order_id}`);
        res.status(200).send("ok");
        return;
      }
      if (payload.status === "reversed") {
        const key = payload.payment_id != null ? String(payload.payment_id) : payload.order_id;
        const done = await reverseLicense(iid, "liqpay", key);
        if (done) await pushAdmin(iid, (L) => t(L, "↩️ Платіж повернено ({provider})", { provider: "LiqPay" }), (L) => t(L, done === "active" ? "Кошти повернено — термін підписки зменшено." : "Кошти повернено — підписку Juno знято."), {}).catch(() => {});
      } else if (["subscribed", "success"].includes(payload.status) || (payload.status === "sandbox" && process.env.FUNCTIONS_EMULATOR === "true")) {
        // "sandbox" — тестові оплати LiqPay; у проді їх не зараховуємо (лише в емуляторі для тестів)
        const dedupeKey = payload.payment_id != null ? String(payload.payment_id) : payload.order_id;
        const paid = await extendLicense(iid, "liqpay", dedupeKey, { liqpayOrderId: payload.order_id }, parsed.plan, parsed.tier, parsed.tg);
        if (paid) await pushAdmin(iid, (L) => t(L, "✅ Оплата отримана ({provider})", { provider: "LiqPay" }), (L) => t(L, "Підписку Juno продовжено на {period}.", { period: t(L, periodWord(parsed.plan)) }), {}).catch(() => {});
      } else {
        console.warn(`liqpayCallback: non-success status "${payload.status}" for order=${payload.order_id}`);
      }
      res.status(200).send("ok");
    } catch (e) {
      console.error("liqpayCallback error:", e);
      res.status(500).send("error");
    }
  }
);

const MONOBANK_API = "https://api.monobank.ua/api/merchant";
let cachedMonoPubKeyPem = null, monoKeyAt = 0;

async function getMonobankPubKey(token) {
  if (cachedMonoPubKeyPem) return cachedMonoPubKeyPem;
  const resp = await fetch(`${MONOBANK_API}/pubkey`, { headers: { "X-Token": token } });
  const json = await resp.json();
  cachedMonoPubKeyPem = Buffer.from(json.key, "base64").toString("utf8");
  monoKeyAt = Date.now();
  return cachedMonoPubKeyPem;
}

// Створення рахунку Monobank Acquiring (hosted-сторінка з Apple/Google Pay).
exports.createMonobankInvoice = onRequest(
  { region: "europe-west1", secrets: [MONOBANK_TOKEN], cors: true },
  async (req, res) => {
    if (req.method !== "POST") { res.status(405).send("Method not allowed"); return; }
    try {
      const authHeader = req.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!idToken) { res.status(401).json({ error: "unauthorized" }); return; }
      const decoded = await admin.auth().verifyIdToken(idToken);
      const iid = await payerIid(decoded.uid);
      const order = orderFromBody(req.body);
      const { plan } = order;
      const testPay = await isTestPayment(iid);

      const token = MONOBANK_TOKEN.value();
      const resp = await fetch(`${MONOBANK_API}/invoice/create`, {
        method: "POST",
        headers: { "X-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: (testPay ? 1 : order.amount) * 100,
          ccy: 980,
          merchantPaymInfo: {
            reference: buildPaymentRef(iid, plan, order.tier, order.tg),
            destination: orderDescription(order, testPay),
          },
          redirectUrl: "https://aldemi.com.ua/junoadmin/",
          webHookUrl: "https://europe-west1-juno-booking.cloudfunctions.net/monobankCallback",
          validity: 3600,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        console.error("createMonobankInvoice: monobank error", json);
        res.status(502).json({ error: "monobank error" });
        return;
      }
      res.json({ pageUrl: json.pageUrl, invoiceId: json.invoiceId });
    } catch (e) {
      console.error("createMonobankInvoice error:", e);
      res.status(500).json({ error: "server error" });
    }
  }
);

// Вебхук Monobank — підпис перевіряємо публічним ключем мерчанта (ECDSA
// P-256 над сирим тілом запиту). ВАЖЛИВО: формат X-Sign (base64 DER) звірено
// з відкритою документацією без прямого доступу до офіційних докс (мережевий
// проксі блокував api.monobank.ua) — перед першим реальним запуском
// обов'язково перевірити на тестовому вебхуку від Monobank.
exports.monobankCallback = onRequest(
  { region: "europe-west1", secrets: [MONOBANK_TOKEN] },
  async (req, res) => {
    try {
      const signatureB64 = req.get("X-Sign");
      const rawBody = req.rawBody;
      if (!signatureB64 || !rawBody) { res.status(400).send("bad request"); return; }

      const token = MONOBANK_TOKEN.value();
      const verify = async () => {
        const pubKeyPem = await getMonobankPubKey(token);
        const verifier = crypto.createVerify("SHA256");
        verifier.update(rawBody);
        return verifier.verify(pubKeyPem, Buffer.from(signatureB64, "base64"));
      };
      let valid = await verify();
      // Monobank міг замінити ключ — перечитуємо (не частіше ніж раз на 5 хв) і звіряємо ще раз
      if (!valid && Date.now() - monoKeyAt > 300000) { cachedMonoPubKeyPem = null; valid = await verify(); }
      if (!valid) {
        console.error("monobankCallback: invalid signature");
        res.status(400).send("invalid signature");
        return;
      }

      const payload = req.body || {};
      console.log(`monobankCallback: invoice=${payload.invoiceId} status=${payload.status}`);
      const parsed = parsePaymentRef(payload.merchantPaymInfo?.reference || payload.reference);
      const iid = parsed?.iid;
      if (!iid) {
        console.error(`monobankCallback: cannot parse iid from reference`);
        res.status(200).send("ok");
        return;
      }
      if (payload.status === "reversed") {
        const done = await reverseLicense(iid, "monobank", payload.invoiceId);
        if (done) await pushAdmin(iid, (L) => t(L, "↩️ Платіж повернено ({provider})", { provider: "Monobank" }), (L) => t(L, done === "active" ? "Кошти повернено — термін підписки зменшено." : "Кошти повернено — підписку Juno знято."), {}).catch(() => {});
      }
      if (payload.status === "success") {
        const paid = await extendLicense(iid, "monobank", payload.invoiceId, { monobankInvoiceId: payload.invoiceId }, parsed.plan, parsed.tier, parsed.tg);
        if (paid) await pushAdmin(iid, (L) => t(L, "✅ Оплата отримана ({provider})", { provider: "Monobank" }), (L) => t(L, "Підписку Juno продовжено на {period}.", { period: t(L, periodWord(parsed.plan)) }), {}).catch(() => {});
      }
      res.status(200).send("ok");
    } catch (e) {
      console.error("monobankCallback error:", e);
      res.status(500).send("error");
    }
  }
);
