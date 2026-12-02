import { handleAdmin } from "../_lib/admin-api.mjs";
import { appEnv } from "../_lib/env.mjs";

// Every /api/admin/... call (login, analytics, leads, messages, queue, ...).
export default {
  async fetch(request) {
    const env = await appEnv().catch(() => ({ DB: null }));
    return handleAdmin(request, env);
  },
};
