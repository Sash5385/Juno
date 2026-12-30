import { useEffect, useState } from 'react'

// Оновлення робить src/updateGuard.inline.js — тихо, коли людина не працює.
// Тут лише смужка на випадок, коли тихої миті немає кілька годин.
export function useAppUpdate() {
  const [needRefresh, setNeedRefresh] = useState(() => !!window.__upd?.late)
  const [isUpdating, setIsUpdating] = useState(false)
  useEffect(() => {
    const on = () => setNeedRefresh(true)
    window.addEventListener('upd-late', on)
    return () => window.removeEventListener('upd-late', on)
  }, [])
  const updateServiceWorker = () => { setIsUpdating(true); window.__upd?.apply() }
  return { needRefresh, updateServiceWorker, isUpdating }
}

// Поки active — застосунок сам не перезавантажується (чекаємо код, обрано час запису тощо)
export function useUpdateHold(active) {
  useEffect(() => {
    if (!active) return undefined
    window.__updHold = (window.__updHold || 0) + 1
    return () => { window.__updHold -= 1 }
  }, [active])
}
