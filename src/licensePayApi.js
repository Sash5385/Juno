import { auth } from "./firebase";

// LiqPay тимчасово вимкнено — лише Monobank. Повернути: true тут і LIQPAY_ENABLED=1 у functions.
export const LIQPAY_ENABLED = false;

// Тарифи й ціни — у plans.js (Соло, Салон, Про + доплата за Telegram-бот до Соло); сервер бере суму з functions/src/plans.js.
// order = { plan: "month"|"year", tier: "solo"|"salon"|"pro", tg: true|false }
async function postPlan(url, order) {
  const idToken = await auth.currentUser.getIdToken();
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Authorization": `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(order),
  });
  if (!resp.ok) throw new Error("server error");
  return resp.json();
}

export async function startLicensePayment(provider, order) {
  if (provider === "liqpay") {
    const { data, signature, action } = await postPlan(import.meta.env.BASE_URL + "api/liqpay-order", order);
    const form = document.createElement("form");
    form.method = "POST";
    form.action = action;
    form.target = "_blank";
    [["data", data], ["signature", signature]].forEach(([n, v]) => {
      const inp = document.createElement("input");
      inp.type = "hidden"; inp.name = n; inp.value = v;
      form.appendChild(inp);
    });
    document.body.appendChild(form);
    form.submit();
    document.body.removeChild(form);
  } else {
    const { pageUrl } = await postPlan(import.meta.env.BASE_URL + "api/monobank-invoice", order);
    // Safari може не відкрити нове вікно після запиту — тоді переходимо в цьому ж (після оплати банк поверне назад)
    if (!window.open(pageUrl, "_blank")) window.location.href = pageUrl;
  }
}
