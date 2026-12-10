// Website Rebuild checkout: a plain HTML form on the offer card posts offer=website_rebuild here,
// and we answer 303 to Stripe's hosted Checkout page (works with no JavaScript).
//
// The price never comes from the browser: it is config/offers.js regularPriceCents as inline
// price_data. The launch discount is the Stripe coupon REBUILD_COUPON_ID (amount_off = regular -
// launch price, max_redemptions = launch client limit, duration once):
//   1. create the session with the coupon;
//   2. coupon missing (resource_missing) -> create it, retry once with it;
//   3. coupon used up / invalid, or any coupon call failed -> retry once with no discount (regular price).
// If Stripe is unavailable or STRIPE_SECRET_KEY is missing, the buyer goes back to /pricing.
// checkout_start goes to the notifier in parallel with Stripe (no IP, no session ID). Never logs.

const { REBUILD_CHECKOUT, OFFERS } = require('../config/offers.js');
const { createRateLimiter } = require('./_lib/rate-limit.js');
const { allowedOrigin, region, notify } = require('./_lib/forward.js');
const { stripe, stripeConfigured } = require('./_lib/stripe.js');

const MAX_BODY_BYTES = 1024;
const isLimited = createRateLimiter({ limit: 5, windowMs: 60 * 1000 });
// Whole Stripe sequence must finish well inside the function limit (10s on Hobby), so a slow
// Stripe sends the buyer back to /pricing instead of a 504. Timeouts (status 0) are not retried.
const STRIPE_BUDGET_MS = 7000;
const STRIPE_CALL_MS = 3000;
const NOTIFY_TIMEOUT_MS = 1000;

function rebuildPrice() {
  return OFFERS.find((o) => o.id === REBUILD_CHECKOUT.offerId).price;
}

function readOffer(req) {
  const declared = Number(req.headers['content-length']);
  if (declared > MAX_BODY_BYTES) return null;
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (body.length > MAX_BODY_BYTES) return null;
    body = Object.fromEntries(new URLSearchParams(body));
  }
  return body && typeof body === 'object' && typeof body.offer === 'string' ? body.offer : null;
}

function sessionParams(origin, withCoupon) {
  const price = rebuildPrice();
  return {
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: REBUILD_CHECKOUT.currency,
        unit_amount: price.regularPriceCents,
        product_data: { name: REBUILD_CHECKOUT.productName },
      },
    }],
    discounts: withCoupon ? [{ coupon: REBUILD_CHECKOUT.couponId }] : undefined,
    success_url: origin + '/success?session_id={CHECKOUT_SESSION_ID}',
    cancel_url: origin + '/pricing',
  };
}

function couponParams() {
  const price = rebuildPrice();
  return {
    id: REBUILD_CHECKOUT.couponId,
    name: 'Website Rebuild launch price',
    amount_off: price.regularPriceCents - price.launchPriceCents,
    currency: REBUILD_CHECKOUT.currency,
    duration: 'once',
    max_redemptions: price.launchClientLimit,
  };
}

const couponMissing = (r) => !r.ok && r.error && r.error.code === 'resource_missing';

async function startCheckout(origin) {
  const deadline = Date.now() + STRIPE_BUDGET_MS;
  // Each call gets at most STRIPE_CALL_MS and never runs past the deadline; null once out of time.
  const call = (method, path, params) => {
    const left = Math.min(STRIPE_CALL_MS, deadline - Date.now());
    return left < 500 ? null : stripe(method, path, params, left);
  };
  const createSession = (withCoupon) => call('POST', 'checkout/sessions', sessionParams(origin, withCoupon));

  let r = await createSession(true);
  if (!r || r.status === 0) return null;
  if (r.ok) return r.data;
  if (couponMissing(r)) {
    const created = await call('POST', 'coupons', couponParams());
    if (!created || created.status === 0) return null;
    if (created.ok || (created.error && created.error.code === 'resource_already_exists')) {
      r = await createSession(true);
      if (!r || r.status === 0) return null;
      if (r.ok) return r.data;
    }
  }
  r = await createSession(false);
  return r && r.ok ? r.data : null;
}

function redirect(res, location) {
  res.statusCode = 303;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  return res.end();
}

function plain(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.end(message);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return plain(res, 405, 'Method not allowed.');
  }
  const origin = allowedOrigin(req.headers.origin);
  if (!origin) return plain(res, 403, 'Please start checkout from omnixgenerational.com.');
  // At most 5 checkout attempts per minute per IP (per instance), checked before any Stripe call.
  if (isLimited(req)) return redirect(res, origin + '/pricing');
  let offer = null;
  try {
    offer = readOffer(req);
  } catch (e) {
    offer = null;
  }
  if (offer !== REBUILD_CHECKOUT.offer) return plain(res, 400, 'Unknown offer.');
  if (!stripeConfigured()) return redirect(res, origin + '/pricing');

  // checkout_start goes out alongside the Stripe call, so a slow notifier adds no wait for the buyer.
  const notified = notify({ event: 'checkout_start', path: '/pricing', ...region(req) }, NOTIFY_TIMEOUT_MS);
  let session = null;
  try {
    session = await startCheckout(origin);
  } catch (e) {
    session = null;
  }
  await notified;
  if (!session || typeof session.url !== 'string' || !session.url.startsWith('https://')) {
    return redirect(res, origin + '/pricing');
  }
  return redirect(res, session.url);
};
