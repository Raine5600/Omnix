// GET /api/offer -> { launch: boolean }: is the Website Rebuild launch price still on?
// One Stripe read of the launch coupon. Valid -> true; not created yet (404) -> true, because
// checkout creates it on first use; used up, any other error, or no key -> false (pages keep the
// regular price they ship with). Never logs.

const { REBUILD_CHECKOUT } = require('../config/offers.js');
const { stripe, stripeConfigured } = require('./_lib/stripe.js');

function reply(res, status, launch) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'public, s-maxage=60');
  return res.end(JSON.stringify({ launch }));
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return reply(res, 405, false);
  }
  if (!stripeConfigured()) return reply(res, 200, false);
  try {
    const r = await stripe('GET', 'coupons/' + encodeURIComponent(REBUILD_CHECKOUT.couponId), null, 3000);
    if (r.ok) return reply(res, 200, Boolean(r.data && r.data.valid === true));
    return reply(res, 200, r.status === 404);
  } catch (e) {
    return reply(res, 200, false);
  }
};
