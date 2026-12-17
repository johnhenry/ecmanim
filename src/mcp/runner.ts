// Runs the ecmanim CLI in a child process with a fixed argv, a scrubbed environment, a hard timeout and capped output.
// This is the ONLY place the MCP server executes scene code, and it never forwards agent-supplied argv: callers build
// the argv from validated fields. Node-only; imports nothing from the MCP SDK.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Environment variables a scene process may inherit. Everything else (tokens, API keys, coordinator URL) is dropped. */
const ENV_ALLOW = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "LANG", "TZ", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT",
  "FONTCONFIG_PATH", "FONTCONFIG_FILE", "LD_LIBRARY_PATH", "NIX_LD", "NIX_LD_LIBRARY_PATH",
]);
const ENV_ALLOW_PREFIX = ["LC_", "XDG_"];

export function childEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parent)) {
    if (typeof v !== "string") continue;
    if (ENV_ALLOW.has(k) || ENV_ALLOW_PREFIX.some((p) => k.startsWith(p))) out[k] = v;
  }
  return out;
}

/** The CLI entry next to this module: bin/ecmanim.ts in a checkout, dist/bin/ecmanim.js when published. */
export function cliEntry(): string {
  const dev = import.meta.url.endsWith(".ts");
  return fileURLToPath(new URL(dev ? "../../bin/ecmanim.ts" : "../bin/ecmanim.js", import.meta.url));
}

/** The render child next to this module (src/mcp/render-child.ts in a checkout, dist/mcp/render-child.js when published). */
export function renderChildEntry(): string {
  return fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./render-child.ts" : "./render-child.js", import.meta.url));
}

/** Process groups of scene runs that are still going. They are killed when the server exits, so a client that
 *  disconnects mid-run cannot leave a runaway scene behind (the per-run timeout dies with the server). */
const live = new Set<number>();
let hooked = false;
function killAllLive(): void {
  for (const pgid of live) {
    try { process.kill(-pgid, "SIGKILL"); } catch { /* already gone */ }
  }
  live.clear();
}
function hookExit(): void {
  if (hooked) return;
  hooked = true;
  process.on("exit", killAllLive);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(sig, () => {
      killAllLive();
      // Re-raise the default behaviour only when nothing else listens; the server's own handlers still run.
      if (process.listenerCount(sig) <= 1) process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })[sig]);
    });
  }
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stdoutTruncated: boolean;
  /** The last part of stderr (capped). */
  stderr: string;
}

/** Run the CLI entry (or another fixed script, `opts.script`) as `node <script> ...argv`. */
export function runCli(argv: string[], opts: RunOptions & { script?: string }): Promise<RunResult> {
  const maxOut = opts.maxStdoutBytes ?? 4 * 1024 * 1024;
  const maxErr = opts.maxStderrBytes ?? 16 * 1024;
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=2048", opts.script ?? cliEntry(), ...argv], {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true, // own process group, so the timeout can kill ffmpeg and any other grandchild too
    });
    hookExit();
    if (child.pid !== undefined) live.add(child.pid);
    let out = Buffer.alloc(0);
    let outTruncated = false;
    let err = Buffer.alloc(0);
    let timedOut = false;
    child.stdout!.on("data", (d: Buffer) => {
      if (out.length >= maxOut) { outTruncated = true; return; }
      out = Buffer.concat([out, d.subarray(0, maxOut - out.length)]);
      if (out.length >= maxOut) outTruncated = true;
    });
    child.stderr!.on("data", (d: Buffer) => {
      err = Buffer.concat([err, d]);
      if (err.length > maxErr) err = err.subarray(err.length - maxErr);
    });
    const killGroup = (): void => {
      try { process.kill(-child.pid!, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* already gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, opts.timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); if (child.pid !== undefined) live.delete(child.pid); reject(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      killGroup();
      if (child.pid !== undefined) live.delete(child.pid); // anything the scene left running in the group goes with it
      resolveRun({ code, signal, timedOut, stdout: out.toString("utf8"), stdoutTruncated: outTruncated, stderr: err.toString("utf8") });
    });
  });
}
