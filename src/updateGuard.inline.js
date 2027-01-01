// Тихе оновлення застосунку. ЗВИЧАЙНИЙ скрипт без залежностей: vite.config.js вставляє його в index.html
// (після updateOverlay.inline.js), тому він працює навіть зі «застряглим» старим бандлом.
// Файл однаковий в адмінці й клієнті.
//
// 1. Раз на хвилину і при поверненні в застосунок звіряємо version.json.
// 2. Є нова версія — новий Service Worker тихо завантажує файли у фоні й чекає. Екран не чіпаємо.
// 3. Вмикаємо її в тиху мить: застосунок згорнуто або ним довго не користуються, і людина не «зайнята»
//    (немає відкритого вікна, набраного тексту, очікування коду, є інтернет). Без анімації.
// 4. Тихої миті немає кілька годин — подія «upd-late»: застосунок показує смужку «Доступне оновлення».
// 5. Термінове (URGENT у src/version.js більший, ніж у відкритій сторінці) — не чекаємо довгої паузи: досить кількох
//    секунд без дотиків. «Зайнята» людина однаково захищена, але смужку бачить уже за хвилину. На екрані — анімація.
//
// API (window.__upd): apply() — оновити зараз з анімацією; busy() — чи зайнята людина; late — чи час показати смужку.
// window.__updHold > 0 — застосунок просить не перезавантажувати (див. useUpdateHold).
(function () {
  if (window.__upd) return;
  var B = window.__VER, U = window.__URG || 0, BASE = window.__BASE || '/', MIN = 60000;
  var T = window.__updTimes || {}; // для тестів
  var CHECK = T.check || MIN, AWAY = T.away || 2 * MIN, IDLE = T.idle || 5 * MIN, LATE = T.late || 4 * 60 * MIN, RETRY = T.retry || 10 * MIN, DRAFT = T.draft || 30 * MIN;
  var U_IDLE = T.uIdle || 5000, U_LATE = T.uLate || MIN;
  var SW = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  var pending = '', since = 0, applying = false, ready = false, urgent = false, typed = [];
  var lastTouch = Date.now(), hiddenAt = document.hidden ? Date.now() : 0;
  var upd = window.__upd = { late: false, busy: busy, apply: function () { return apply(true); } };

  function mine() { // лише наш головний SW: не пуші й не сусідній застосунок на цій адресі
    if (!SW) return Promise.resolve(null);
    return SW.getRegistrations().then(function (rs) {
      return rs.filter(function (r) { return new URL(r.scope).pathname === BASE; })[0] || null;
    }).catch(function () { return null; });
  }

  ['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(function (e) {
    window.addEventListener(e, function () { lastTouch = Date.now(); }, { capture: true, passive: true });
  });
  window.addEventListener('input', function (e) {
    var el = e.target; lastTouch = Date.now();
    if (!editable(el)) return;
    typed = typed.filter(function (x) { return x.el !== el && x.el.isConnected; });
    typed.push({ el: el, t: Date.now() });
  }, true);

  function editable(el) {
    return !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
      (el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file)$/.test(el.type)));
  }
  // Поверх екрана відкрите вікно, меню чи шторка
  function sheet() {
    if (document.querySelector('[aria-modal="true"]')) return true;
    var W = window.innerWidth, H = window.innerHeight;
    return document.elementsFromPoint(W / 2, H / 2).concat(document.elementsFromPoint(W / 2, H - 4)).some(function (n) {
      var s = getComputedStyle(n);
      if (s.position !== 'fixed' || !(+s.zIndex >= 30)) return false;
      var r = n.getBoundingClientRect();
      return r.width * r.height > W * H * 0.7;
    });
  }
  function busy() {
    if (window.__updHold > 0 || navigator.onLine === false) return true;
    if (editable(document.activeElement)) return true;
    var now = Date.now();
    if (typed.some(function (x) { return x.el.isConnected && now - x.t < DRAFT && (x.el.value || x.el.textContent); })) return true;
    return sheet();
  }

  function apply(manual) {
    if (applying) return;
    applying = true;
    var k = 'vreset_' + pending, again = false;
    try { again = !!sessionStorage.getItem(k); sessionStorage.setItem(k, String(Date.now())); } catch (e) {/* приватний режим */}
    var anim = manual && window.__updOverlay ? window.__updOverlay.show(pending) : Promise.resolve();
    var gone = false;
    function go() { if (gone) return; gone = true; function rl() { location.reload(); } anim.then(rl, rl); }
    setTimeout(go, 8000); // щось зависло — однаково перезавантажуємо
    if (!SW) return go();
    mine().then(function (reg) {
      // Минулого разу не допомогло — знімаємо SW і його кеш повністю
      if (again || !reg) return reset(reg).then(go, go);
      if (!reg.waiting) return go(); // сторінка й так береться з мережі
      SW.addEventListener('controllerchange', go);
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(go, 3000);
    });
  }
  function reset(reg) {
    return Promise.resolve(reg && reg.unregister()).then(function () {
      return window.caches ? caches.keys().then(function (ks) {
        return Promise.all(ks.filter(function (x) { return x.indexOf(BASE) >= 0; }).map(function (x) { return caches.delete(x); }));
      }) : null;
    });
  }

  // Чи можна вмикати нову версію просто зараз
  function tryNow(back) {
    if (!pending || !ready || applying) return;
    var now = Date.now(), last = 0;
    try { last = +sessionStorage.getItem('vreset_' + pending) || 0; } catch (e) {/* приватний режим */}
    if (now - last < RETRY) return; // щойно пробували — не зациклюємось
    var root = document.getElementById('root');
    var dead = document.readyState === 'complete' && root && !root.firstElementChild && performance.now() > 15000; // застосунок не запустився
    var quiet = document.hidden ? now - hiddenAt >= (urgent ? U_IDLE : AWAY) : back || now - lastTouch >= (urgent ? U_IDLE : IDLE);
    if (dead || (quiet && !busy())) return apply(urgent && !document.hidden); // термінове видно на екрані — пояснюємо анімацією
    if (!upd.late && now - since >= (urgent ? U_LATE : LATE)) { upd.late = true; window.dispatchEvent(new Event('upd-late')); }
  }

  function check(back) {
    return fetch(BASE + 'version.json?_=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d || !d.version) return;
      if (d.version === B) {
        pending = ''; ready = false; urgent = false;
        // Сторінка вже нова, а новий SW ще чекає — вмикаємо його без перезавантаження
        return mine().then(function (reg) {
          if (!reg) return;
          if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' }); else return reg.update();
        });
      }
      if (+d.urgent > U && !urgent) { urgent = true; since = Date.now(); }
      if (pending !== d.version) { pending = d.version; since = since || Date.now(); ready = false; }
      return mine().then(function (reg) {
        if (!reg) { ready = true; return; }
        return Promise.resolve(reg.waiting || reg.update()).catch(function () {}).then(function () {
          // Чекаємо, доки файли завантажаться; довше ніж 2 хв — не чекаємо
          if (reg.waiting || !reg.installing || Date.now() - since > 2 * MIN) ready = true;
          else reg.installing.addEventListener('statechange', function () { if (reg.waiting) ready = true; });
        });
      }).then(function () { tryNow(back); });
    }).catch(function () {/* немає зв'язку — наступного разу */});
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    var back = Date.now() - hiddenAt >= AWAY; // повернулись після перерви — як новий запуск
    lastTouch = Date.now();
    if (back) tryNow(true);
    check(back);
  });
  check(); setInterval(check, CHECK); setInterval(function () { tryNow(); }, T.tick || 5000);
})();
