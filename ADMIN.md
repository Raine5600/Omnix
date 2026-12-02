# Omnix admin dashboard (Vercel)

Private dashboard at `/admin`: visitors graph, pages and clicks, leads, messages,
the change queue, and refund requests. It runs as Vercel functions in `api/` and
stores data in a Neon Postgres database. Nothing here talks to Stripe to move money.

## What is where

| Path | What |
| --- | --- |
| `/admin` | Login, then the dashboard (rewritten to `api/admin-page.mjs`) |
| `/admin/hash-tool.html` | Makes the password hash in your browser. No network. |
| `/api/t` | Cookieless tracker endpoint used by `/track.js` |
| `/api/admin/*` | Dashboard API (needs a session; changes need a CSRF token) |
| `/api/cron/hubspot` | Optional HubSpot sync, POST with `Authorization: Bearer $CRON_SECRET` |
| `api/_lib/` | Shared code (not served as routes) |

## Setup (about five minutes)

1. **Database.** Vercel > the project > Storage > Create > Neon (Postgres) > connect to
   Preview and Production. This sets `DATABASE_URL`. Tables are created on the first request.
2. **Password.** Open `/admin/hash-tool.html`, type a password, copy the hash line.
   Add it as the environment variable `ADMIN_PASSWORD_HASH` (Production and Preview).
   Do not put the password or the hash in git.
3. **Redeploy** so the new variables load.
4. Sign in at `/admin` with `raine5600@gmail.com` and your password.

Optional: set `DEMO_MODE=1` for the **Preview** environment only to see sample data
on preview links. It is ignored on production, on `omnixgenerational.com`, and on any
custom domain, and the page shows a "Sample data" banner when it is on.

## How analytics work

- No cookies and no raw IPs. A visitor is a daily-salted hash; the salt changes each day.
- Bots are dropped. Each visitor is limited to 40 events a minute.
- Traffic from preview deployments is stored as test traffic and never counted in real numbers.
- Only the production deployment writes real numbers. They begin when the tracker
  ships on the production site.

## Local run

```
npm install
OMNIX_ADMIN_HASH="$(ADMIN_PASSWORD='something' node scripts/hash-password.mjs)" DEMO_MODE=1 npm run dev
npm test            # unit and database tests (in-memory Postgres)
npm run test:http   # needs the dev server running and OMNIX_TEST_PASSWORD set
```

The dev server uses a throwaway in-memory Postgres (PGlite), so nothing leaves your computer.
