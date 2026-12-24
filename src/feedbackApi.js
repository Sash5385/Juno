import { auth } from "./firebase";
import { DEMO } from "./demo/demoMode";
import { APP_VERSION } from "./version.js";

// Відповідь на звернення з панелі суперадміна → function replyFeedback. Повертає { ok, pushed } або { ok:false, error }.
export async function replyFeedback(id, text) {
  try {
    const token = await auth.currentUser.getIdToken();
    const r = await fetch("https://europe-west1-juno-booking.cloudfunctions.net/replyFeedback", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id, text }),
    });
    return await r.json();
  } catch { return { ok: false }; }
}

// Скарга / ідея / помилка → function submitFeedback → вкладка «Звернення» суперадміна. Повертає "ok" | "rate" | "error".
export async function sendFeedback({ kind, message, iid }) {
  if (DEMO) return "ok"; // демо нічого не надсилає
  try {
    const token = await auth.currentUser.getIdToken();
    const r = await fetch("https://europe-west1-juno-booking.cloudfunctions.net/submitFeedback", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ app: "admin", kind, message, iid, version: APP_VERSION }),
    });
    return r.ok ? "ok" : r.status === 429 ? "rate" : "error";
  } catch { return "error"; }
}
