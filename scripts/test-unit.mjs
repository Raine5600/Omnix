import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { demoAllowed, sampleAnalytics } from "../api/_lib/demo.mjs";
import { hashPassword, verifyPassword } from "../api/_lib/password.mjs";
import { validateIntake } from "../api/_lib/intake-validate.mjs";
import {
  assertRefundNotAutoApproved,
  daysSinceGoLive,
  refundFlags,
  refundOffer,
  presentRefund,
  shouldAutoApprove,
} from "../api/_lib/refunds.mjs";
import { isBot, deviceClass, visitorHash, cleanReferrer, recordEvent } from "../api/_lib/analytics.mjs";
import { toPostgres } from "../api/_lib/db.mjs";
import { ensureSchema } from "../api/_lib/schema.mjs";
import { analyticsReport } from "../api/_lib/stats.mjs";
import { createRefundRequest, decideRequest, listQueue } from "../api/_lib/refunds.mjs";
import { ensureDemoContent } from "../api/_lib/demo.mjs";
import { leadsSnapshot, messagesSnapshot } from "../api/_lib/hubspot.mjs";
import { handleAdmin } from "../api/_lib/admin-api.mjs";
import { pgliteDb } from "./pglite-db.mjs";

const require = createRequire(import.meta.url);
const vercelIntake = require("../api/intake.js");
const vercelCheckout = require("../api/create-checkout-session.js");

let failed = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log("ok", name))
    .catch((err) => {
      failed += 1;
      console.error("FAIL", name, err && err.message ? err.message : err);
    });
}

function request(url, env) {
  return demoAllowed(new Request(url), env || {});
}

await check("demo stays off without the flag", () => {
  assert.equal(request("http://localhost/admin", {}), false);
  assert.equal(request("http://localhost/admin", { DEMO_MODE: "0" }), false);
  assert.equal(request("http://127.0.0.1/admin", { DEMO_MODE: "1" }), true);
});

await check("demo works on localhost and Vercel previews only", () => {
  const preview = { DEMO_MODE: "1", VERCEL: "1", VERCEL_ENV: "preview" };
  assert.equal(request("http://localhost:8788/admin", { DEMO_MODE: "1" }), true);
  assert.equal(request("https://omnix-git-feature-raine5600-4071s-projects.vercel.app/admin", preview), true);
  assert.equal(request("https://omnix-abc123-raine5600-4071s-projects.vercel.app/admin", preview), true);
  // Never on production, whatever the flag says.
  assert.equal(request("https://omnixgenerational.com/admin", preview), false);
  assert.equal(request("https://www.omnixgenerational.com/admin", preview), false);
  assert.equal(request("https://omnix-beta.vercel.app/admin", preview), false);
  assert.equal(request("https://omnix-beta.vercel.app/admin", { DEMO_MODE: "1", VERCEL: "1", VERCEL_ENV: "production" }), false);
  assert.equal(request("https://omnix-abc.vercel.app/admin", { DEMO_MODE: "1", VERCEL: "1", VERCEL_ENV: "production" }), false);
  // Custom domains are never demo, even on a preview deployment.
  assert.equal(request("https://staging.example.com/admin", preview), false);
  // Without VERCEL_ENV on Vercel we fail safe: treated as a preview, never production.
  assert.equal(request("https://omnixgenerational.com/admin", { DEMO_MODE: "1", VERCEL: "1" }), false);
});

await check("sample chart is labeled and has points", () => {
  const stamp = 1_700_000_000;
  const week = sampleAnalytics("week", stamp);
  assert.equal(week.sample, true);
  assert.equal(week.series.t.length, 7);
  for (let i = 1; i < week.series.t.length; i += 1) {
    assert.equal(week.series.t[i] - week.series.t[i - 1], 86400);
  }
  const month = sampleAnalytics("month", stamp);
  assert.equal(month.series.t.length, 30);
  for (let i = 1; i < month.series.t.length; i += 1) {
    assert.equal(month.series.t[i] - month.series.t[i - 1], 86400);
  }
  const day = sampleAnalytics("day", stamp);
  assert.equal(day.series.t.length, 24);
  for (let i = 1; i < day.series.t.length; i += 1) {
    assert.equal(day.series.t[i] - day.series.t[i - 1], 3600);
  }
  assert.ok(week.totals.pageviews > 0);
});

await check("password hash round trip", async () => {
  const stored = await hashPassword("correct horse battery", 10000);
  assert.match(stored, /^pbkdf2\$10000\$[^$]+\$[^$]+$/);
  assert.equal(await verifyPassword("correct horse battery", stored), true);
  assert.equal(await verifyPassword("wrong horse battery", stored), false);
  assert.equal(await verifyPassword("correct horse battery", "nope"), false);
});

await check("refund flags and amount", () => {
  const now = new Date("2026-11-24T00:00:00Z");
  const early = refundFlags({ go_live_date: "2026-11-20", first_tracked_customer_at: null }, now);
  assert.equal(early.flagged, true);
  assert.equal(early.days, 4);
  assert.equal(refundOffer("never-miss-a-job").cents, 19700);
  assert.equal(refundOffer("answer-the-call").cents, 9700);
  assert.equal(refundOffer("custom-ai").covered, false);
  assert.equal(refundOffer("custom-ai").cents, null);
  const shown = presentRefund({ id: 1, client_name: "East", package_id: "answer-the-call", amount_cents: 1, go_live_date: "2026-10-01" }, now);
  assert.equal(shown.amount_cents, 9700);
  assert.equal(shown.covered, true);
  const uncovered = presentRefund({ id: 2, client_name: "North", package_id: "custom-ai", go_live_date: "2026-10-01" }, now);
  assert.equal(uncovered.covered, false);
  assert.equal(uncovered.flagged, true);
  assert.match(uncovered.reasons[0], /not covered/);
  const customer = refundFlags({ go_live_date: "2026-10-01", first_tracked_customer_at: "2026-11-01T00:00:00Z" }, now);
  assert.equal(customer.flagged, true);
  assert.equal(customer.hasCustomer, true);
  const clear = refundFlags({ go_live_date: "2026-10-01", first_tracked_customer_at: null }, now);
  assert.equal(clear.flagged, false);
  assert.equal(clear.days, daysSinceGoLive("2026-10-01", now));
  assert.equal(shouldAutoApprove("refund", { enabled: 1 }), false);
  assert.equal(shouldAutoApprove("hours", { enabled: 1 }), false);
  assert.throws(() => assertRefundNotAutoApproved("refund"), /never auto-approved/);
});

await check("the existing Vercel checkout route is untouched and keeps the prices", async () => {
  assert.equal(vercelCheckout.PACKAGES["never-miss-a-job"].monthlyCents, 19700);
  assert.equal(vercelCheckout.PACKAGES["never-miss-a-job"].setupCents, 50000);
  assert.equal(vercelCheckout.PACKAGES["answer-the-call"].monthlyCents, 9700);
  assert.equal(vercelCheckout.PACKAGES["answer-the-call"].setupCents, 35000);
  assert.equal(vercelCheckout.PACKAGES["custom-ai"], undefined);
});

await check("intake validation matches the Vercel function", () => {
  const cases = [
    {},
    { name: "A" },
    { name: "A", phone: "123" },
    { name: "A", email: "not-an-email" },
    { business_name: "Co", email: "a@b.co" },
    { name: "A", phone: "3175550100", password: "nope" },
  ];
  for (const body of cases) {
    assert.equal(validateIntake(body), vercelIntake.validateIntake(body));
  }
});

await check("analytics does not keep the raw ip", async () => {
  assert.equal(isBot("curl/8.0"), true);
  assert.equal(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"), false);
  assert.equal(deviceClass("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148"), "mobile");
  const hash = await visitorHash("203.0.113.10", "Mozilla/5.0", "salt");
  assert.equal(hash.includes("203.0.113.10"), false);
  assert.equal(cleanReferrer("https://www.google.com/search?q=secret"), "https://www.google.com/search");
});

await check("public files hide admin and the tracker stays small", () => {
  const track = readFileSync(new URL("../track.js", import.meta.url));
  assert.ok(track.length < 1024, `track.js is ${track.length} bytes`);
  const robots = readFileSync(new URL("../robots.txt", import.meta.url), "utf8");
  assert.match(robots, /Disallow:\s+\/admin/);
  const sitemap = readFileSync(new URL("../sitemap.xml", import.meta.url), "utf8");
  assert.equal(sitemap.includes("/admin"), false);
  const privacy = readFileSync(new URL("../privacy.html", import.meta.url), "utf8");
  assert.equal(privacy.includes("This site uses cookieless first-party analytics (no cookies, no third-party trackers, no raw IP stored)."), true);
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/admin" && r.destination === "/api/admin-page"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/start"));
  assert.ok(vercel.headers.some((h) => h.source === "/admin" && h.headers.some((x) => x.key === "X-Frame-Options")));
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.dependencies["@neondatabase/serverless"]);
  assert.equal(pkg.dependencies.wrangler || (pkg.devDependencies || {}).wrangler, undefined);
  for (const page of ["index", "about", "contact", "faq", "pricing", "privacy", "terms", "success", "start", "intake"]) {
    const html = readFileSync(new URL(`../${page}.html`, import.meta.url), "utf8");
    assert.match(html, /<script src="\/track\.js" defer><\/script>/, `${page}.html loads the tracker`);
  }
  const tool = readFileSync(new URL("../admin/hash-tool.html", import.meta.url), "utf8");
  assert.match(tool, /noindex, nofollow/);
  assert.match(tool, /does not send your password anywhere/);
  assert.match(tool, /window\.fetch = blocked/);
  const adminApi = readFileSync(new URL("../api/_lib/admin-api.mjs", import.meta.url), "utf8");
  const refunds = readFileSync(new URL("../api/_lib/refunds.mjs", import.meta.url), "utf8");
  assert.equal(adminApi.includes("api.stripe.com"), false);
  assert.equal(refunds.includes("api.stripe.com"), false);
  assert.equal(refunds.includes("STRIPE"), false);
});

const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
function track(body, ip = "203.0.113.7") {
  return new Request("https://omnixgenerational.com/api/t", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": BROWSER, "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

await check("sql placeholders become Postgres placeholders", () => {
  assert.equal(toPostgres("SELECT * FROM t WHERE a = ? AND b = ?"), "SELECT * FROM t WHERE a = $1 AND b = $2");
  assert.equal(toPostgres("SELECT (ts / ?1) * ?1 WHERE ts >= ?2"), "SELECT (ts / $1) * $1 WHERE ts >= $2");
  assert.equal(toPostgres("SELECT '?' AS q, 'it''s ?' AS r WHERE a = ?"), "SELECT '?' AS q, 'it''s ?' AS r WHERE a = $1");
});

const db = await pgliteDb();
await check("tables are created once and can be created again", async () => {
  await ensureSchema(db);
  await ensureSchema(db);
  const other = await pgliteDb();
  await Promise.all([ensureSchema(other), ensureSchema(other)]);
  const row = await other.prepare("SELECT COUNT(*) AS n FROM auto_approve_settings").first();
  assert.equal(row.n, 5);
  assert.equal(typeof row.n, "number");
});

await check("tracker writes real numbers only on the production deployment", async () => {
  const live = { DB: db, VERCEL: "1", VERCEL_ENV: "production" };
  const preview = { DB: db, VERCEL: "1", VERCEL_ENV: "preview" };
  assert.equal((await recordEvent(track({ t: "view", p: "/pricing", r: "https://www.google.com/search?q=x", us: "google" }), live)).status, 204);
  assert.equal((await recordEvent(track({ t: "click", p: "/pricing", e: "cta:buy" }), live)).status, 204);
  assert.equal((await recordEvent(track({ t: "view", p: "/preview-only-page" }, "203.0.113.99"), preview)).status, 204);
  assert.equal((await recordEvent(new Request("https://omnixgenerational.com/api/t", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "curl/8.0" },
    body: JSON.stringify({ t: "view", p: "/bot-page" }),
  }), live)).status, 204);
  assert.equal((await recordEvent(track({ t: "view", p: "/admin/secret" }), live)).status, 204);
  const all = await db.prepare("SELECT path, is_demo FROM pageviews ORDER BY id").all();
  assert.deepEqual(all.results.map((r) => [r.path, r.is_demo]), [["/pricing", 0], ["/preview-only-page", 1]]);
  const report = await analyticsReport(db, "week");
  assert.equal(report.totals.pageviews, 1);
  assert.equal(report.totals.visitors, 1);
  assert.equal(report.totals.clicks, 1);
  assert.deepEqual(report.top_pages.map((r) => r.path), ["/pricing"]);
  assert.equal(report.referrers[0].referrer, "https://www.google.com/search");
  assert.equal(report.clicks_by_element[0].element, "cta:buy");
  assert.equal(report.entry_pages[0].path, "/pricing");
  assert.equal(report.series.pageviews.reduce((a, b) => a + b, 0), 1);
  const raw = JSON.stringify(await db.prepare("SELECT * FROM pageviews").all());
  assert.equal(raw.includes("203.0.113"), false);
});

await check("tracker rate limit holds at 40 events a minute", async () => {
  const live = { DB: db, VERCEL: "1", VERCEL_ENV: "production" };
  for (let i = 0; i < 45; i += 1) await recordEvent(track({ t: "view", p: `/spam-${i}` }, "198.51.100.5"), live);
  const row = await db.prepare("SELECT COUNT(*) AS n FROM pageviews WHERE path LIKE '/spam-%'").first();
  assert.equal(row.n, 40);
});

await check("refund requests are decided once and Stripe is never called", async () => {
  const created = await createRefundRequest(db, { client_name: "DB Test HVAC", email: "db-test@example.com", package: "answer-the-call", go_live_date: "2026-01-01", amount_cents: 1 });
  assert.equal(created.amount_cents, 9700);
  const queue = await listQueue(db, new Date("2026-11-24T00:00:00Z"));
  const mine = queue.refunds.find((r) => r.id === created.id);
  assert.equal(mine.amount_cents, 9700);
  assert.equal(mine.status, "pending");
  const done = await decideRequest(db, "refund", created.id, { status: "approved", note: "ok" });
  assert.equal(done.stripe, "not_called");
  await assert.rejects(() => decideRequest(db, "refund", created.id, { status: "rejected" }), /not waiting/);
  await assert.rejects(() => createRefundRequest(db, { client_name: "X", package: "bogus" }), /no refund amount/);
});

await check("sample rows seed once and stay out of the real views", async () => {
  await Promise.all([ensureDemoContent(db), ensureDemoContent(db)]);
  await ensureDemoContent(db);
  const clients = await db.prepare("SELECT COUNT(*) AS n FROM clients WHERE is_demo = 1").first();
  assert.equal(clients.n, 5);
  const real = await leadsSnapshot(db, { demo: false });
  assert.equal(real.contacts.length, 0);
  const sample = await leadsSnapshot(db, { demo: true });
  assert.equal(sample.contacts.length, 3);
  assert.equal((await messagesSnapshot(db, {}, { demo: false })).chat.length, 0);
  assert.equal((await messagesSnapshot(db, {}, { demo: true })).chat.length, 1);
  const queue = await listQueue(db, new Date(), { demo: false });
  assert.equal(queue.changes.length, 0);
  assert.equal((await listQueue(db, new Date(), { demo: true })).changes.length, 3);
});

await check("admin API needs a session and says so when setup is missing", async () => {
  const noDb = await handleAdmin(new Request("https://x.vercel.app/api/admin/queue"), {});
  assert.equal(noDb.status, 500);
  assert.match((await noDb.json()).error, /Database is not connected/);
  const anon = await handleAdmin(new Request("https://x.vercel.app/api/admin/queue"), { DB: db });
  assert.equal(anon.status, 401);
  const nohash = await handleAdmin(new Request("https://x.vercel.app/api/admin/login", { method: "POST", body: JSON.stringify({ email: "a@b.co", password: "x" }) }), { DB: db });
  assert.equal(nohash.status, 500);
  assert.match((await nohash.json()).error, /ADMIN_PASSWORD_HASH/);
});

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("unit tests passed");
