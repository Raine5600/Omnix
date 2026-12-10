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
// After a session exists we send checkout_start to the notifier (no IP, no session ID). Never logs.

const { REBUILD_CHECKOUT, OFFERS } = require('../config/offers.js');
const { allowedOrigin, region, notify } = require('./_lib/forward.js');
const { stripe, stripeConfigured } = require('./_lib/stripe.js');

const MAX_BODY_BYTES = 1024;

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

const createSession = (origin, withCoupon) => stripe('POST', 'checkout/sessions', sessionParams(origin, withCoupon));
const couponMissing = (r) => !r.ok && r.error && r.error.code === 'resource_missing';

async function startCheckout(origin) {
  let r = await createSession(origin, true);
  if (r.ok) return r.data;
  if (couponMissing(r)) {
    const created = await stripe('POST', 'coupons', couponParams());
    const exists = created.ok || (created.error && created.error.code === 'resource_already_exists');
    if (exists) {
      r = await createSession(origin, true);
      if (r.ok) return r.data;
    }
  }
  r = await createSession(origin, false);
  return r.ok ? r.data : null;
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
  let offer = null;
  try {
    offer = readOffer(req);
  } catch (e) {
    offer = null;
  }
  if (offer !== REBUILD_CHECKOUT.offer) return plain(res, 400, 'Unknown offer.');
  if (!stripeConfigured()) return redirect(res, origin + '/pricing');

  let session = null;
  try {
    session = await startCheckout(origin);
  } catch (e) {
    session = null;
  }
  if (!session || typeof session.url !== 'string' || !session.url.startsWith('https://')) {
    return redirect(res, origin + '/pricing');
  }
  await notify({ event: 'checkout_start', path: '/pricing', ...region(req) });
  return redirect(res, session.url);
};
