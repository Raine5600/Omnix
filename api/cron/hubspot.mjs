import { timingSafeEqualStr } from "../_lib/bytes.mjs";
import { demoAllowed } from "../_lib/demo.mjs";
import { appEnv } from "../_lib/env.mjs";
import { json } from "../_lib/http.mjs";
import { syncHubspot } from "../_lib/hubspot.mjs";
import { ensureSchema } from "../_lib/schema.mjs";

// POST with `Authorization: Bearer <CRON_SECRET>`. Nothing calls this yet.
// A Vercel Cron job (which sends that header for you) or the Refresh button
// in the dashboard can be used later.
export default {
  async fetch(request) {
    const quiet = { "x-robots-tag": "noindex, nofollow" };
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405, { Allow: "POST", ...quiet });
    }
    const env = await appEnv().catch(() => ({ DB: null }));
    const secret = String(env.CRON_SECRET || "");
    const header = request.headers.get("authorization") || "";
    const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!secret) return json({ error: "Cron is not configured." }, 503, quiet);
    if (!timingSafeEqualStr(provided, secret)) return json({ error: "Forbidden." }, 401, quiet);
    if (env.DB) await ensureSchema(env.DB);
    if (demoAllowed(request, env)) {
      return json({ ok: true, sample: true, message: "Sample preview. HubSpot is not contacted." }, 200, quiet);
    }
    return json(await syncHubspot(env), 200, quiet);
  },
};
