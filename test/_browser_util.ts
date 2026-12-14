// Real-browser test helpers: a throwaway static server that serves the repo's
// TypeScript sources to Chromium unbundled (types stripped on the fly, `.ts`
// specifiers kept), and a launcher that reports WHY a browser is unavailable
// instead of failing. Tests using it skip with that reason, so a machine or CI
// job with no browser says so rather than passing silently.
//
// `playwright-core` (a pinned devDependency; it downloads no browser) drives
// the page. The browser is the first of: $ECMANIM_CHROME, Playwright's own
// install, or any `chromium-*` build in the Playwright cache.

import { createServer } from "node:http";
import type { Server } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface StaticServer { url: string; close(): Promise<void> }

/** Serve `/src/**` (type-stripped), selected `/node_modules` files and extra in-memory routes. */
export async function startSourceServer(extra: Record<string, { body: string | Buffer; type: string }> = {}): Promise<StaticServer> {
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const hit = extra[path];
    if (hit) { res.writeHead(200, { "content-type": hit.type }); res.end(hit.body); return; }
    const file = normalize(join(ROOT, path));
    if (!(file.startsWith(join(ROOT, "src") + "/") || file.startsWith(join(ROOT, "node_modules") + "/")) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404); res.end("not found"); return;
    }
    const ext = extname(file);
    if (ext === ".ts") {
      try {
        const js = stripTypeScriptTypes(readFileSync(file, "utf8"));
        res.writeHead(200, { "content-type": "text/javascript" }); res.end(js);
      } catch (e: any) { res.writeHead(500); res.end(String(e?.message ?? e)); }
      return;
    }
    res.writeHead(200, { "content-type": ext === ".mjs" || ext === ".js" ? "text/javascript" : "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((ok) => { server.close(() => ok()); server.closeAllConnections?.(); }) };
}

export type BrowserHandle =
  | { ok: true; browser: any; close(): Promise<void> }
  | { ok: false; reason: string };

function cachedChromium(): string | null {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(base)) return null;
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const d of dirs) {
    const exe = join(base, d, "chrome-linux64", "chrome");
    if (existsSync(exe)) return exe;
  }
  return null;
}

export async function launchBrowser(): Promise<BrowserHandle> {
  let pw: any;
  try { pw = await import("playwright-core"); } catch (e: any) { return { ok: false, reason: `playwright-core is not installed (${e?.code ?? e?.message})` }; }
  const chromium = pw.chromium ?? pw.default?.chromium;
  const attempts: Array<{ label: string; opts: any }> = [];
  if (process.env.ECMANIM_CHROME) attempts.push({ label: "$ECMANIM_CHROME", opts: { executablePath: process.env.ECMANIM_CHROME } });
  attempts.push({ label: "playwright's chromium", opts: {} });
  const cached = cachedChromium();
  if (cached) attempts.push({ label: cached, opts: { executablePath: cached } });
  const errors: string[] = [];
  for (const a of attempts) {
    try {
      const browser = await chromium.launch({ ...a.opts, args: ["--no-sandbox"] });
      return { ok: true, browser, close: () => browser.close() };
    } catch (e: any) { errors.push(`${a.label}: ${String(e?.message ?? e).split("\n")[0]}`); }
  }
  return { ok: false, reason: `no launchable Chromium (${errors.join("; ")})` };
}
