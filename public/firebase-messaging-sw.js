importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js')

const BASE = new URL('./', self.location).pathname
const ROOT = self.location.origin + BASE

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', () => self.clients.claim())

firebase.initializeApp({
  apiKey: "AIzaSyDu4tWzXFZWWlaJGuhlibDKz1U96Uk3Q74",
  authDomain: "juno-booking.firebaseapp.com",
  databaseURL: "https://juno-booking-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "juno-booking",
  storageBucket: "juno-booking.firebasestorage.app",
  messagingSenderId: "852885730629",
  appId: "1:852885730629:web:9a8f34b87d2538541cba2c"
})

const messaging = firebase.messaging()

messaging.onBackgroundMessage((payload) => {
  // Data-only push (без top-level/webpush "notification") — payload.notification
  // тут завжди undefined, тому title/body й досі бралися з нього ніколи не
  // існуюче поле, і фонове сповіщення завжди показувалось порожнім ("Juno"
  // без тексту) — саме тому пуші виглядали як "нічого не прийшло".
  const title = payload.data?.title || 'Juno'
  const isAlarm = payload.data?.alarm === '1'
  const options = {
    body: payload.data?.body || '',
    // favicon.svg — це фіолетова блискавка: Android малював її значком праворуч у сповіщенні.
    // Велика іконка — логотип Juno; маленький монохромний значок у шторці/рядку стану — «DP».
    icon: BASE + 'icon-192.png',
    badge: BASE + 'badge-dp.png',
    // Без унікального tag кожне наступне сповіщення з тим самим tag (напр.
    // друге повідомлення в чаті поспіль) тихо ЗАМІНЮЄ попереднє на деяких
    // Android/Chrome без нового звуку/вібрації — виглядає, ніби пуш не прийшов.
    tag: payload.data?.tag || ('admin-' + Date.now()),
    data: payload.data || {},
    requireInteraction: isAlarm,
    vibrate: isAlarm ? [400, 200, 400, 200, 400, 200, 400] : undefined,
  }
  self.registration.showNotification(title, options)
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const data = e.notification.data || {}
  const target = data.url || ROOT
  const fullUrl = target.startsWith('http') ? target : (ROOT + target.replace(/^\/+/, ''))
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(ROOT) && 'focus' in c) {
          c.focus()
          // Вкладкою керує інший service worker (sw.js) — тоді navigate недоступний, просимо перейти сам застосунок
          return c.navigate(fullUrl).catch(() => c.postMessage({ type: 'dp-open', url: fullUrl }))
        }
      }
      if (clients.openWindow) return clients.openWindow(fullUrl)
    })
  )
})
