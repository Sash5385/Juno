import { useState, useEffect, useContext, useRef } from "react";
import { onValue, set, remove } from "firebase/database";
import { iRef, iWorksStorageRef } from "../firebase";
import { ThemeContext } from "../theme.js";

// Портфоліо майстра салону: master_settings/{mid}/works/{id} = { url, ts }.
// Клієнт бачить стрічку робіт під майстром на кроці «Оберіть майстра».
export const WORKS_MAX = 12;

// Стискаємо на пристрої: довша сторона ≤1080px, JPEG ~0.82 — фото ~150–300 КБ замість кількох МБ
async function compress(file) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const k = Math.min(1, 1080 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
}

export default function MasterWorks({ mid }) {
  const { BORDER, TEXT, DIM, RED, SURF_HI } = useContext(ThemeContext);
  const [works, setWorks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inp = useRef(null);

  useEffect(() => onValue(iRef(`master_settings/${mid}/works`), (s) => {
    const v = s.val() || {};
    setWorks(Object.entries(v).map(([id, w]) => ({ id, ...w })).sort((a, b) => b.ts - a.ts));
  }, () => setWorks([])), [mid]);

  const add = async (e) => {
    const files = [...(e.target.files || [])].slice(0, WORKS_MAX - works.length);
    e.target.value = "";
    if (!files.length) return;
    setBusy(true); setErr("");
    try {
      const { uploadBytes, getDownloadURL } = await import("firebase/storage");
      for (const f of files) {
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const r = await iWorksStorageRef(mid, `${id}.jpg`);
        await uploadBytes(r, await compress(f), { contentType: "image/jpeg" });
        await set(iRef(`master_settings/${mid}/works/${id}`), { url: await getDownloadURL(r), ts: Date.now() });
      }
    } catch {
      setErr("Не вдалося завантажити фото. Перевірте з'єднання і спробуйте ще раз.");
    } finally { setBusy(false); }
  };

  const del = async (w) => {
    setErr("");
    try { await remove(iRef(`master_settings/${mid}/works/${w.id}`)); }
    catch { setErr("Не вдалося видалити фото"); return; } // файл не чіпаємо — інакше в клієнта лишилась би бита картинка
    try { const { deleteObject } = await import("firebase/storage"); await deleteObject(await iWorksStorageRef(mid, `${w.id}.jpg`)); } catch { /* файл міг бути вже видалений */ }
  };

  return (
    <div>
      <div style={{ fontSize: 12, color: DIM, marginBottom: 8, lineHeight: 1.45 }}>
        Роботи майстра ({works.length}/{WORKS_MAX}). Клієнти бачать їх, коли обирають майстра. Публікуйте фото з обличчям клієнта лише з його згоди.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(72px,1fr))", gap: 6 }}>
        {works.map((w) => (
          <div key={w.id} style={{ position: "relative", aspectRatio: "1", borderRadius: 10, overflow: "hidden", background: SURF_HI }}>
            <img src={w.url} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            <button aria-label="Видалити фото" onClick={() => del(w)} style={{ position: "absolute", top: 3, right: 3, width: 24, height: 24, borderRadius: "50%", border: "none", cursor: "pointer", background: "rgba(0,0,0,0.6)", color: "#fff", fontSize: 12, lineHeight: 1 }}>✕</button>
          </div>
        ))}
        {works.length < WORKS_MAX && (
          <button disabled={busy} onClick={() => inp.current?.click()} style={{ aspectRatio: "1", borderRadius: 10, border: `1.5px dashed ${BORDER}`, background: "transparent", color: DIM, cursor: busy ? "default" : "pointer", fontFamily: "inherit", fontSize: 11, fontWeight: 700, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2 }}>
            <span style={{ fontSize: 20 }}>{busy ? "⏳" : "📷"}</span>{busy ? "Завантаження" : "Додати"}
          </button>
        )}
      </div>
      <input ref={inp} type="file" accept="image/*" multiple hidden onChange={add} />
      {err && <div style={{ fontSize: 12, color: RED, marginTop: 8 }}>{err}</div>}
      {!works.length && !busy && <div style={{ fontSize: 11.5, color: TEXT, opacity: 0.6, marginTop: 8 }}>Ще немає робіт</div>}
    </div>
  );
}
