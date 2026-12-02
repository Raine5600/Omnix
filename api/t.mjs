import { recordEvent } from "./_lib/analytics.mjs";
import { appEnv } from "./_lib/env.mjs";
import { ensureSchema } from "./_lib/schema.mjs";

// The visitor tracker posts here (see /track.js). It answers 204 and never
// throws, so a database problem can never break a public page.
export default {
  async fetch(request) {
    const env = await appEnv().catch(() => ({ DB: null }));
    if (env.DB) {
      try {
        await ensureSchema(env.DB);
      } catch {
        console.error("analytics schema failed");
      }
    }
    return recordEvent(request, env);
  },
};
