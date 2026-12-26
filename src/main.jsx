import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'
import { initErrorReporter } from './errorReporter.js'
import { initWatchdog } from './watchdog.js'
import { initI18n } from './i18n/index.js'
import { startLangSync } from './i18n/syncLang.js'

initErrorReporter()
// Подія встановлення приходить один раз, ще до відкриття налаштувань, — зберігаємо для кнопки «Встановити»
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__junoInstallPrompt = e; })
window.addEventListener('appinstalled', () => { window.__junoInstallPrompt = null; })
// Мертві кліки й сторож критичних дій → журнал «Помилки» (src/watchdog.js)
initWatchdog({ toastStyle: { background: "linear-gradient(145deg,#f87171,#b91c1c)", color: "#fff", boxShadow: "0 4px 14px rgba(0,0,0,0.45)", borderRadius: "14px" } })
initI18n()
startLangSync()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>,
)
