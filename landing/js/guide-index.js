// Пошук в інструкції: слово шукаємо без закінчення, щоб «передоплати» знаходило «передоплату»
(function () {
  var en = document.documentElement.lang === "en", q = document.getElementById("q"), none = document.querySelector(".gi-none");
  var items = [].slice.call(document.querySelectorAll("[data-k]")), groups = [].slice.call(document.querySelectorAll(".gi-group"));
  function norm(s) { return s.toLowerCase().replace(/ł/g, "l").replace(/[à-ž]/g, function (c) { return c.normalize("NFD")[0]; }).replace(/['’ʼ`ь]/g, "").replace(/[иыї]/g, "і").replace(/[єёэ]/g, "е"); } // і російською розкладкою: «клиент»
  function stem(w) {
    if (en && /(ing|ed|es|s)$/.test(w) && w.length > 4) return w.replace(/(ing|ed|es|s)$/, "");
    return w.length > 6 ? w.slice(0, -2) : w.length > 3 ? w.slice(0, -1) : w;
  }
  var hay = items.map(function (a) { return " " + norm(a.getAttribute("data-k")).replace(/[«».,:()]/g, " "); });
  var SKIP = /^(як|що|чи|де|і|й|та|в|у|на|до|з|для|не|мені|потрібно|хочу|можна|зробіті|зробити|как|что|где|how|to|do|a|an|the|my|for|in|of|is|can|want|need|jak|co|czy|gdzie|w|z|na|dla|nie|chce|moge|mozna|sie)$/;
  function find() {
    var words = norm(q.value).split(/[\s.,?!«»"]+/).filter(function (w) { return w && !SKIP.test(w); }).map(stem), any = false;
    items.forEach(function (a, i) {
      var ok = words.every(function (w) { return hay[i].indexOf((en || w.length < 3 ? " " : "") + w) >= 0; });
      a.hidden = !ok; any = any || ok;
    });
    groups.forEach(function (g) { g.hidden = !g.querySelector("[data-k]:not([hidden])"); });
    document.body.classList.toggle("gi-search", !!words.length);
    none.hidden = any;
  }
  q.addEventListener("input", find);
  q.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && q.value) { q.value = ""; find(); }
    if (e.key !== "Enter" || !q.value.trim()) return;
    var first = document.querySelector("[data-k]:not([hidden])");
    if (first) location.href = first.href;
  });
  if (q.value) find(); // повернулись назад — браузер лишив слово в полі
})();
