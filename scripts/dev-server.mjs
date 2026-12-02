#!/usr/bin/env node
// Runs the site and the admin API on your own computer, close to how Vercel
// serves it: static files, clean URLs, the vercel.json rewrites and headers,
// and the api/ functions. The database is a throwaway Postgres (PGlite).
//
//   OMNIX_ADMIN_HASH=... DEMO_MODE=1 node scripts/dev-server.mjs
//
// PORT (default 8788) and OMNIX_PGLITE_DIR (keep data between runs) are optional.

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { useDatabase } from "../api/_lib/db.mjs";
import { pgliteDb } from "./pglite-db.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const require = createRequire(import.meta.url);
const config = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
const port = Number(process.env.PORT || 8788);

if (process.env.OMNIX_ADMIN_HASH && !process.env.ADMIN_PASSWORD_HASH) {
  process.env.ADMIN_PASSWORD_HASH = process.env.OMNIX_ADMIN_HASH;
}
const db = await pgliteDb(process.env.OMNIX_PGLITE_DIR || undefined);
useDatabase(db);

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp", ".avif": "image/avif",
  ".mp4": "video/mp4", ".webm": "video/webm", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
};

async function loadFetchHandler(file) {
  const mod = await import(pathToFileURL(join(root, file)).href);
  return mod.default && mod.default.fetch ? (req) => mod.default.fetch(req) : null;
}

function matchApi(pathname) {
  if (pathname === "/api/t") return "api/t.mjs";
  if (pathname === "/api/admin-page") return "api/admin-page.mjs";
  if (pathname === "/api/cron/hubspot") return "api/cron/hubspot.mjs";
  if (pathname.startsWith("/api/admin/")) return "api/admin/[...path].mjs";
  return null;
}

function sourceToRegExp(source) {
  const parts = source.split("(.*)").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp("^" + parts.join(".*") + "$");
}

function applyHeaders(pathname, headers) {
  for (const rule of config.headers || []) {
    if (sourceToRegExp(rule.source).test(pathname)) {
      for (const h of rule.headers) headers[h.key.toLowerCase()] = h.value;
    }
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function runCommonJs(file, req, res, body) {
  const handler = require(join(root, file));
  let parsed = {};
  try { parsed = body.length ? JSON.parse(body.toString("utf8")) : {}; } catch { parsed = {}; }
  req.body = parsed;
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify(data));
  };
  await handler(req, res);
}

const server = createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${port}`;
    const url = new URL(req.url, `http://${host}`);
    let pathname = decodeURIComponent(url.pathname);
    const body = req.method === "GET" || req.method === "HEAD" ? Buffer.alloc(0) : await readBody(req);

    for (const r of config.redirects || []) {
      if (r.source === pathname) {
        res.writeHead(r.permanent ? 308 : 307, { location: r.destination });
        return res.end();
      }
    }
    if (pathname !== "/" && pathname.endsWith("/")) {
      res.writeHead(308, { location: pathname.slice(0, -1) + url.search });
      return res.end();
    }
    if (pathname.endsWith(".html")) {
      const clean = pathname === "/index.html" ? "/" : pathname.slice(0, -5);
      res.writeHead(308, { location: clean + url.search });
      return res.end();
    }

    const hdrs = {};
    applyHeaders(pathname, hdrs);

    const apiFile = matchApi(pathname);
    const cjs = pathname === "/api/intake" ? "api/intake.js" : pathname === "/api/create-checkout-session" ? "api/create-checkout-session.js" : null;
    let target = pathname;
    for (const r of config.rewrites || []) if (r.source === pathname) target = r.destination;
    const rewrittenApi = matchApi(target);

    if (cjs) {
      for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
      return await runCommonJs(cjs, req, res, body);
    }
    const apiTarget = apiFile || rewrittenApi;
    if (apiTarget) {
      const handler = await loadFetchHandler(apiTarget);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const request = new Request(url.href, {
        method: req.method,
        headers,
        body: body.length ? body : undefined,
      });
      const response = await handler(request);
      const out = {};
      response.headers.forEach((value, key) => { if (key !== "set-cookie") out[key] = value; });
      Object.assign(out, hdrs, out);
      const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      if (cookies.length) out["set-cookie"] = cookies;
      res.writeHead(response.status, out);
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    let file = target === "/" ? "/index.html" : target;
    const safe = normalize(join(root, file));
    if (!safe.startsWith(root)) { res.writeHead(403); return res.end(); }
    let path = safe;
    if (!existsSync(path) || statSync(path).isDirectory()) {
      if (existsSync(path + ".html")) path += ".html";
      else if (existsSync(join(path, "index.html"))) path = join(path, "index.html");
      else { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found"); }
    }
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream", ...hdrs });
    return res.end(req.method === "HEAD" ? undefined : readFileSync(path));
  } catch (err) {
    console.error("dev server error", err && err.message ? err.message : err);
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("Server error");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Omnix dev server on http://127.0.0.1:${port}  (demo mode: ${process.env.DEMO_MODE === "1" ? "on" : "off"})`);
});
