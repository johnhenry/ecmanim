// Runs the ecmanim CLI in a child process with a fixed argv, a scrubbed environment, a hard timeout and capped output.
// This is the ONLY place the MCP server executes scene code, and it never forwards agent-supplied argv: callers build
// the argv from validated fields. Node-only; imports nothing from the MCP SDK.
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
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

/** Scene runs (on POSIX their process groups) that are still going. They are killed when the server exits, so a client that
 *  disconnects mid-run cannot leave a runaway scene behind (the per-run timeout dies with the server). */
const live = new Set<number>();
let hooked = false;
const WINDOWS = process.platform === "win32";
/** Kill a scene process and everything it started. */
function killTree(pid: number): void {
  if (!WINDOWS) {
    try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
    return;
  }
  // Windows has no process groups. The full path, because a bare name is looked up in the current folder first.
  const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  spawnSync(taskkill, ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}
function killAllLive(): void {
  for (const pid of live) killTree(pid);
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
      // POSIX: its own process group, so the timeout can kill ffmpeg and any other grandchild too. Not on Windows:
      // there Node ends the children it did not detach when it ends itself, even when it is killed, and so on down
      // to ffmpeg. A detached one would live on.
      detached: !WINDOWS,
      windowsHide: true,
    });
    hookExit();
    if (child.pid !== undefined) live.add(child.pid);
    let out = Buffer.alloc(0);
    let outTruncated = false;
    let err = Buffer.alloc(0);
    let errCut = false;
    let timedOut = false;
    child.stdout!.on("data", (d: Buffer) => {
      if (out.length >= maxOut) { outTruncated = true; return; }
      out = Buffer.concat([out, d.subarray(0, maxOut - out.length)]);
      if (out.length >= maxOut) outTruncated = true;
    });
    child.stderr!.on("data", (d: Buffer) => {
      err = Buffer.concat([err, d]);
      if (err.length > maxErr) { err = err.subarray(err.length - maxErr); errCut = true; }
    });
    let ended = false;
    const kill = (): void => {
      // On Windows the number of a process that has ended can be the one of another program by now.
      if (child.pid !== undefined && !(WINDOWS && ended)) killTree(child.pid);
    };
    // Something the scene started and that is out of reach can hold the pipes open. Do not wait for it.
    const letGo = (): void => { child.stdout!.destroy(); child.stderr!.destroy(); };
    let grace: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => { timedOut = true; kill(); grace = setTimeout(letGo, 2000); }, opts.timeoutMs);
    child.on("exit", () => {
      ended = true;
      // Its number is free again, also while something holds the output open. On POSIX it still names the group.
      if (WINDOWS && child.pid !== undefined) live.delete(child.pid);
    });
    child.on("error", (e) => { clearTimeout(timer); if (child.pid !== undefined) live.delete(child.pid); reject(e); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(grace);
      kill();
      if (child.pid !== undefined) live.delete(child.pid); // anything the scene left running in the group goes with it
      let text = err.toString("utf8");
      if (errCut) {
        // It began in the middle of a line. When there is no other line, say so: an empty message helps nobody.
        const line = err.indexOf("\n");
        text = line < 0 ? "" : err.subarray(line + 1).toString("utf8");
        if (!text.trim()) text = `(one line of more than ${maxErr} bytes, left out)\n`;
      }
      resolveRun({ code, signal, timedOut, stdout: out.toString("utf8"), stdoutTruncated: outTruncated, stderr: text });
    });
  });
}
