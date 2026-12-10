// Launch price swap for offer cards. build.mjs inlines this after the offer cards.
// Pages ship the regular price; only a confirmed {launch: true} from /api/offer within 800ms swaps in
// the launch price and reveals the launch line (already in the layout, so nothing moves).
// Works for any element with data-launch-amount and data-launch-note, so other pages can reuse it.
(function () {
  var amounts = document.querySelectorAll('[data-launch-amount]');
  if (!amounts.length || !window.fetch || !window.AbortController) return;
  var TIMEOUT_MS = 800;
  var FADE_MS = 150;
  var settled = false;
  var controller = new AbortController();
  var timer = setTimeout(function () {
    settled = true;
    controller.abort();
  }, TIMEOUT_MS);
  function each(list, fn) {
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }
  function showLaunch() {
    var instant = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var notes = document.querySelectorAll('[data-launch-note]');
    each(amounts, function (el) { el.classList.add('is-fading'); });
    setTimeout(function () {
      each(amounts, function (el) {
        el.textContent = el.getAttribute('data-launch-amount');
        el.classList.remove('is-fading');
      });
      each(notes, function (el) { el.classList.add('is-on'); });
    }, instant ? 0 : FADE_MS);
  }
  fetch('/api/offer', { signal: controller.signal, headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (d && d.launch === true) showLaunch();
    })
    .catch(function () {});
})();
