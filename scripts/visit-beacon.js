// Cookieless visit beacon. build.mjs inlines this into every page of a production build.
// One pageview per load, plus one booking_click per click on a booking link. It keeps no state
// between loads and sends only: event, path, referrer (origin + path), utm_source, utm_campaign, device.
(function () {
  var ENDPOINT = '/api/visit';
  var BOOKING_HOST = 'meetings-na2.hubspot.com';
  function device() {
    var ua = navigator.userAgent;
    if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return 'tablet';
    if (/mobi|iphone|android/i.test(ua)) return 'mobile';
    return 'desktop';
  }
  function referrer() {
    try {
      var r = new URL(document.referrer);
      return r.origin === location.origin ? '' : r.origin + r.pathname;
    } catch (e) {
      return '';
    }
  }
  function send(event) {
    var q = new URLSearchParams(location.search);
    var body = JSON.stringify({
      event: event,
      path: location.pathname,
      referrer: referrer(),
      utm_source: q.get('utm_source') || '',
      utm_campaign: q.get('utm_campaign') || '',
      device: device()
    });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
      fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
    } catch (e) {}
  }
  function isBookingLink(a) {
    try {
      var u = new URL(a.href, location.href);
      return u.hostname === BOOKING_HOST || (u.origin === location.origin && u.pathname === '/start' && u.hash === '#book');
    } catch (e) {
      return false;
    }
  }
  send('pageview');
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && isBookingLink(a)) send('booking_click');
  });
})();
