import { Component } from "react";
import { reportError } from "./errorReporter.js";

// Перехоплює падіння під час рендеру: замість білого екрана — коротке повідомлення і кнопка «Оновити».
// Застарілий файл після деплою («Failed to fetch dynamically imported module») — одне тихе автооновлення.
const CHUNK_RX = /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i;
const RELOAD_KEY = "eb_reloaded_at";

export default class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    const msg = String(error?.message || error);
    if (CHUNK_RX.test(msg)) {
      const last = +sessionStorage.getItem(RELOAD_KEY) || 0;
      if (Date.now() - last > 60000) { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); location.reload(); return; }
    }
    try { reportError(error, "render: " + String(info?.componentStack || "").trim().split("\n").slice(0, 3).join(" | ")); } catch { /* звіт не критичний */ }
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "#0f1115", color: "#e8eaf0", fontFamily: "system-ui, -apple-system, sans-serif", boxSizing: "border-box" }}>
        <div style={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
          <div style={{ fontSize: 40, lineHeight: 1, marginBottom: 14 }}>⚠️</div>
          <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Щось пішло не так</div>
          <div style={{ fontSize: 14, opacity: 0.75, lineHeight: 1.45, marginBottom: 20 }}>Сторінку не вдалося показати. Звіт про помилку вже надіслано — ми її виправимо.</div>
          <button onClick={() => location.reload()} style={{ width: "100%", padding: "13px 16px", borderRadius: 12, border: "none", background: "#3b82f6", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>Оновити сторінку</button>
        </div>
      </div>
    );
  }
}
