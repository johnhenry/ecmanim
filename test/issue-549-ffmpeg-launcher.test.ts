// On Windows the ffmpeg in the PATH is often a launcher that starts the real one (Chocolatey). Ending the launcher alone
// left the real ffmpeg running, and it wrote its unfinished segment after the folder had been cleaned up (#549).
// Here that is certain and not a matter of time: this "ffmpeg" makes its file only some time after its input has closed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFfmpegEncoder, killFfmpeg } from "../src/renderer/ffmpeg.ts";
import { renderParallel } from "../src/node-parallel.ts";

const skip = process.platform !== "win32" && "a launcher that stays between is a matter of Windows";
const LATE = 1500;
process.env.ECMANIM_WAIT_NOTE_SECONDS = "1"; // a worker that waits is given up after this time, instead of 30 seconds

// The launcher, as Chocolatey's: a program that starts another one with its own input, and waits for it.
const LAUNCHER = `using System; using System.Diagnostics;
class Launcher { static int Main() {
  string line = Environment.CommandLine;
  int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
  var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("REAL_NODE"),
    "\\"" + Environment.GetEnvironmentVariable("REAL_FFMPEG") + "\\" " + line.Substring(end));
  start.UseShellExecute = false;
  using (var p = Process.Start(start)) { p.WaitForExit(); return p.ExitCode; }
} }`;
const REAL = `import { appendFileSync, writeFileSync } from "node:fs";
appendFileSync(process.env.REAL_STARTED, "started\\n");
process.stdin.on("error", () => {}).on("close", () => setTimeout(() => writeFileSync(process.argv.at(-1), "unfinished"), ${LATE})).resume();
`;

let dir = "", path: string | undefined, started = "";
before(() => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), "ecm-549-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(dir, "launcher.cs"), LAUNCHER);
  writeFileSync(join(dir, "real.mjs"), REAL);
  // The C# compiler that is a part of Windows.
  const csc = join(process.env.SystemRoot!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  execFileSync(csc, ["/nologo", `/out:${join(bin, "ffmpeg.exe")}`, join(dir, "launcher.cs")], { stdio: "inherit" });
  path = process.env.PATH;
  process.env.PATH = bin + delimiter + path;
  process.env.REAL_NODE = process.execPath;
  process.env.REAL_FFMPEG = join(dir, "real.mjs");
  process.env.REAL_STARTED = started = join(dir, "started.txt");
});
after(() => {
  if (skip) return;
  process.env.PATH = path;
  for (const name of ["REAL_NODE", "REAL_FFMPEG", "REAL_STARTED"]) delete process.env[name];
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function realOneRuns(): Promise<void> {
  for (let i = 0; i < 200 && !existsSync(started); i++) await wait(50);
  assert.ok(existsSync(started), "the launcher has started the real ffmpeg");
}

test("an ffmpeg that has ended is not ended again: its number can belong to another program", async () => {
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await once(other, "spawn");
  try {
    let kills = 0;
    const kill = () => { kills++; return true; };
    killFfmpeg({ pid: other.pid, exitCode: 0, signalCode: null, kill });
    killFfmpeg({ pid: other.pid, exitCode: null, signalCode: "SIGKILL", kill });
    await wait(300);
    assert.deepEqual([kills, other.exitCode, other.signalCode], [0, null, null]);
    // One that runs is.
    killFfmpeg(other);
    await once(other, "exit");
  } finally { other.kill("SIGKILL"); }
});

test("abort() ends the real ffmpeg behind a launcher too", { skip }, async () => {
  const out = join(dir, "one", "video.mp4");
  const encoder = createFfmpegEncoder({ outPath: out, fps: 10, pixelWidth: 16, pixelHeight: 16, format: "mp4", inputFormat: "rgba" });
  await realOneRuns();
  await encoder.abort();
  await wait(LATE + 1500);
  assert.deepEqual(readdirSync(dirname(out)), []);
});

test("no unfinished segment comes after a worker that ended early", { skip }, async () => {
  rmSync(started, { force: true });
  const scenes = fileURLToPath(new URL("fixtures/workers-exit-scene.ts", import.meta.url));
  // Its workers wait for something that never comes, with an ffmpeg open.
  await assert.rejects(
    renderParallel(scenes, "Waits", { outPath: join(dir, "two", "video.mp4"), workers: 2, fps: 10, pixelWidth: 160, pixelHeight: 90, verbose: false }),
    /a worker ended before its segments were done/,
  );
  await wait(LATE + 1500);
  assert.deepEqual(readdirSync(join(dir, "two", "partial")).filter((f) => f.includes(".tmp-")), []);
});
