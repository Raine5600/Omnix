import { getDb } from "./db.mjs";

// Everything the handlers need: the environment variables plus the database.
export async function appEnv() {
  const base = typeof process !== "undefined" ? process.env : {};
  const db = await getDb(base);
  return { ...base, DB: db };
}

// "production" is the live site. "preview" is any other Vercel deployment.
// "local" is a developer machine. If Vercel sets nothing we fail safe and
// treat it as a preview, never as production.
export function deployKind(env) {
  const vercelEnv = String((env && env.VERCEL_ENV) || "").trim().toLowerCase();
  if (vercelEnv === "production") return "production";
  if (vercelEnv === "preview" || vercelEnv === "development") return "preview";
  if (env && (env.VERCEL || env.VERCEL_URL)) return "preview";
  return "local";
}
