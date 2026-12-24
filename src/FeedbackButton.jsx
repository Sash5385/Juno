import { useState, useContext } from "react";
import { createPortal } from "react-dom";
import { Modal, Btn, Chip, Field, Hint } from "./ui";
import { ThemeContext } from "./theme.js";
import { MetalIcon } from "./MetalIcon";
import { useToast } from "./Toast";
import { sendFeedback } from "./feedbackApi";

const KINDS = [["complaint", "Скарга", "RED"], ["idea", "Ідея", "GREEN"], ["bug", "Помилка", "GOLD"]];

// Кнопка «Скарги та пропозиції» з формою. iid — акаунт, у якому працює людина (свій або салону).
export default function FeedbackButton({ iid, style }) {
  const theme = useContext(ThemeContext);
  const { TEXT, SURFACE, BORDER } = theme;
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("idea");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, toastNode] = useToast();
  const ready = text.trim().length >= 5 && !busy;
  const send = async () => {
    setBusy(true);
    const r = await sendFeedback({ kind, message: text.trim().slice(0, 2000), iid });
    setBusy(false);
    if (r === "ok") { setOpen(false); setText(""); toast("Дякуємо! Повідомлення надіслано"); }
    else toast(r === "rate" ? "Забагато повідомлень. Спробуйте пізніше" : "Не вдалося надіслати. Спробуйте ще раз", true);
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={{ width: "100%", padding: "10px 12px", borderRadius: 14, cursor: "pointer", fontFamily: "inherit", background: SURFACE, border: `1px solid ${BORDER}`, color: TEXT, fontSize: 13, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, ...style }}>
        <MetalIcon name="mega" size={24} />Скарги та пропозиції
      </button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title="Скарги та пропозиції" z={400} footer={<>
        <Btn variant="ghost" flex={1} disabled={busy} onClick={() => setOpen(false)}>Скасувати</Btn>
        <Btn variant="primary" flex={1} disabled={!ready} onClick={send}>{busy ? "Надсилаємо…" : "Надіслати"}</Btn>
      </>}>
        <div role="group" aria-label="Тип повідомлення" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 8, marginBottom: 12 }}>
          {KINDS.map(([id, label, c]) => <Chip key={id} active={kind === id} color={theme[c]} onClick={() => setKind(id)} style={{ minHeight: 40, padding: "7px 4px" }}>{label}</Chip>)}
        </div>
        <Field textarea rows={5} value={text} onChange={(v) => setText(String(v).slice(0, 2000))} placeholder="Що сталося або що покращити?" />
        <Hint style={{ marginTop: 8 }}>Отримає команда Juno разом із вашим ім'ям і контактом, щоб відповісти</Hint>
      </Modal>
      {toastNode && createPortal(toastNode, document.body)}
    </>
  );
}
