// Інструкція: телефон із підсвіченим місцем. Натиснув туди, куди треба, — відкрився наступний екран.
// Місця натискань — data-t="x y w h" (відсотки екрана) у кроках, їх пише scripts/guide/shoot.mjs
(function () {
  document.querySelectorAll("[data-guide]").forEach(function (root) {
    var steps = [].slice.call(root.querySelectorAll(".g-steps li"));
    var view = root.querySelector(".g-view"), shot = root.querySelector(".g-shot"), first = shot.querySelector("img");
    var prev = root.querySelector("[data-prev]"), next = root.querySelector("[data-next]"), play = root.querySelector("[data-play]");
    var cur = 0, playing = null, press = null, held = false, L = { play: play.textContent, next: next.textContent };

    var imgs = steps.map(function (li, i) {
      var im = i ? first.cloneNode() : first;
      if (i) { im.removeAttribute("src"); shot.appendChild(im); }
      im.alt = li.querySelector("h2").textContent;
      return im;
    });
    function load(i) { if (imgs[i] && !imgs[i].getAttribute("src")) imgs[i].src = root.getAttribute("data-img") + (i + 1) + ".webp"; }

    var hit = document.createElement("button");
    hit.type = "button"; hit.className = "g-hit"; hit.appendChild(document.createElement("i"));
    shot.appendChild(hit);

    // Екран вищий за віконце — під'їжджаємо так, щоб потрібне місце було видно
    function pan() {
      var t = steps[cur].getAttribute("data-t").split(" ").map(Number), H = shot.offsetHeight, V = view.clientHeight;
      var c = (t[1] + t[3] / 2) / 100 * H, y = Math.max(0, Math.min(H - V, c - V / 2));
      shot.style.transform = "translateY(" + -y + "px)"; view.scrollTop = 0;
      // Перетягування: «палець» їде від попереднього місця до нового
      var f = steps[cur].getAttribute("data-from");
      if (f) {
        f = f.split(" ").map(Number);
        hit.style.setProperty("--dx", (f[0] - t[0] - t[2] / 2) / 100 * shot.offsetWidth + "px");
        hit.style.setProperty("--dy", (f[1] - t[1] - t[3] / 2) / 100 * H + "px");
      }
    }
    function go(i) {
      cur = Math.max(0, Math.min(steps.length - 1, i));
      load(cur); load(cur + 1);
      steps.forEach(function (li, k) {
        li.classList.toggle("on", k === cur); li.classList.toggle("past", k < cur);
        if (k === cur) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      });
      imgs.forEach(function (im, k) { im.classList.toggle("on", k === cur); im.setAttribute("aria-hidden", k !== cur); });
      var li = steps[cur], t = li.getAttribute("data-t").split(" "), done = li.hasAttribute("data-done");
      ["x", "y", "w", "h"].forEach(function (k, n) { hit.style.setProperty("--" + k, t[n] + "%"); });
      hit.className = "g-hit" + (li.hasAttribute("data-hold") ? " hold" : "") + (li.hasAttribute("data-grab") ? " grab" : "") + (li.hasAttribute("data-from") ? " drag" : "") + (li.hasAttribute("data-row") ? " row" : "") + (done ? " done" : "");
      hit.setAttribute("aria-label", li.querySelector("h2").textContent); hit.disabled = done;
      prev.disabled = cur === 0;
      next.textContent = done ? root.getAttribute("data-again") : L.next;
      pan();
    }
    function stop() { clearTimeout(playing); playing = null; play.textContent = L.play; }
    function tick() {
      if (cur === steps.length - 1) return stop();
      hit.classList.add("press");
      playing = setTimeout(function () { go(cur + 1); playing = setTimeout(tick, 2600); }, 700);
    }
    // На телефоні крок має лишатись над екраном: підкручуємо сторінку, якщо його не видно
    var list = steps[0].parentNode, small = window.matchMedia("(max-width:900px)");
    function manual(i) { stop(); go(i); show(); }
    function show() {
      if (!small.matches) return;
      var r = list.getBoundingClientRect(), b = play.getBoundingClientRect();
      if (r.top < 70 || b.bottom > innerHeight) list.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    function fit() { root.style.setProperty("--cap", list.offsetHeight + "px"); pan(); }

    play.addEventListener("click", function () {
      if (playing) return stop();
      if (cur === steps.length - 1) go(0);
      show(); play.textContent = root.getAttribute("data-pause"); playing = setTimeout(tick, 1400);
    });
    prev.addEventListener("click", function () { manual(cur - 1); });
    next.addEventListener("click", function () { manual(cur === steps.length - 1 ? 0 : cur + 1); });
    steps.forEach(function (li, i) { li.addEventListener("click", function () { manual(i); }); });

    // Утримання: треба потримати, як у застосунку. З клавіатури досить натиснути
    hit.addEventListener("pointerdown", function () {
      if (!steps[cur].hasAttribute("data-hold")) return;
      stop(); hit.classList.add("press");
      press = setTimeout(function () { press = null; held = true; go(cur + 1); show(); }, 700);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(function (e) {
      hit.addEventListener(e, function () { if (press) { clearTimeout(press); press = null; hit.classList.remove("press"); nudge(); } });
    });
    // Утримали запис і повели далі, не відпускаючи, — зараховуємо, якщо відпустили на підсвіченому місці
    window.addEventListener("pointerup", function (e) {
      if (!held || !steps[cur].hasAttribute("data-from")) return;
      var r = hit.getBoundingClientRect();
      if (e.clientX > r.left - 12 && e.clientX < r.right + 12 && e.clientY > r.top - 12 && e.clientY < r.bottom + 12) manual(cur + 1);
    });
    ["pointerup", "pointercancel"].forEach(function (e) { window.addEventListener(e, function () { setTimeout(function () { held = false; }, 120); }); });
    // Палець відпустили після утримання: сторінка могла під'їхати, і під ним уже інша кнопка — це не натискання
    window.addEventListener("click", function (e) { if (held) { e.stopPropagation(); e.preventDefault(); } }, true);
    hit.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    hit.addEventListener("click", function (e) {
      e.stopPropagation();
      if (steps[cur].hasAttribute("data-hold") && e.detail) return; // коротке натискання мишею чи пальцем
      manual(cur + 1);
    });
    function nudge() { hit.classList.remove("nudge"); void hit.offsetWidth; hit.classList.add("nudge"); }
    view.addEventListener("click", function () { if (!hit.disabled) nudge(); });
    window.addEventListener("resize", fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    go(0); fit();
  });
})();
