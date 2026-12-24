import { useState, useEffect } from "react";
import { ref, onValue, update } from "firebase/database";
import { auth, db } from "./firebase";
import { DEMO, DEMO_USER } from "./demo/demoMode";

// Відповіді команди Juno на звернення людини: feedback_replies/{uid}/{id} (пише function replyFeedback)
const APP = "admin";
let unreadNow = 0;
export const hasUnreadReplies = () => unreadNow > 0; // налаштування одразу відкривають «Профіль»
export const myFeedbackUid = () => (DEMO ? DEMO_USER.uid : auth.currentUser?.uid);

export function useFeedbackReplies(uid) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!uid) { setList([]); unreadNow = 0; return undefined; }
    return onValue(ref(db, `feedback_replies/${uid}`), (snap) => {
      const rows = Object.entries(snap.val() || {}).map(([id, r]) => ({ id, ...r })).filter((r) => r.reply && r.app === APP).sort((a, b) => b.at - a.at);
      unreadNow = rows.filter((r) => !r.read).length;
      setList(rows);
    }, () => {});
  }, [uid]);
  return list;
}

export function markRepliesRead(uid, list) {
  const upd = Object.fromEntries(list.filter((r) => !r.read).map((r) => [`${r.id}/read`, true]));
  if (uid && Object.keys(upd).length) update(ref(db, `feedback_replies/${uid}`), upd).catch(() => {});
}
