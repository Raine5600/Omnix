// Preview-only noindex header. Production (VERCEL_ENV === 'production') is
// untouched, so indexing there is not affected when this ships.
// The matching <meta name="robots" content="noindex"> is added to the HTML
// by scripts/build.mjs on non-production builds.
import { next } from '@vercel/functions';

export default function middleware() {
  if (process.env.VERCEL_ENV === 'production') return next();
  return next({ headers: { 'X-Robots-Tag': 'noindex' } });
}
