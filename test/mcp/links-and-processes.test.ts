// Links, junctions and process trees where open() has no O_NOFOLLOW and there are no process groups, as on Windows.
// All of it runs on every system: `noFollow: 0` opens a file as Windows does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfinementError, ensureOutputDir, hideFolders, isStillDir, readInRoot, removeQuietly, readRegularFileCapped } from "../../src/mcp/confine.ts";
import { runCli } from "../../src/mcp/runner.ts";
import { createEcmanimMcpServer } from "../../src/mcp/server.ts";
import { call, connect, makeProject, REPO, tinyScene } from "./_util.ts";

const NONE = { noFollow: 0 };
function folder(): { base: string; dir: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ecm-link-")));
  const dir = join(base, "out");
  mkdirSync(dir);
  mkdirSync(join(base, "outside"));
  writeFileSync(join(base, "outside", "a.png"), "TOPSECRET");
  writeFileSync(join(dir, "a.png"), "picture");
  return { base, dir };
}
const link = (target: string, at: string): void => symlinkSync(target, at, "junction"); // on POSIX a plain link

test("a file is read without O_NOFOLLOW, a link in its place is not", () => {
  const { base, dir } = folder();
  assert.equal(readRegularFileCapped(dir, join(dir, "a.png"), 100, NONE).toString(), "picture");
  symlinkSync(join(base, "outside", "a.png"), join(dir, "link.png"), "file");
  assert.throws(() => readRegularFileCapped(dir, join(dir, "link.png"), 100, NONE), ConfinementError);
  symlinkSync(join(dir, "a.png"), join(dir, "sibling.png"), "file");
  assert.throws(() => readRegularFileCapped(dir, join(dir, "sibling.png"), 100, NONE), ConfinementError);
});

test("a link that is there only while the file is opened is seen", () => {
  const { base, dir } = folder(), file = join(dir, "a.png");
  const open = (path: string, flags: number): number => {
    renameSync(file, join(dir, "kept"));
    symlinkSync(join(base, "outside", "a.png"), file, "file");
    const fd = openSync(path, flags);
    rmSync(file);
    renameSync(join(dir, "kept"), file);
    return fd;
  };
  assert.throws(() => readRegularFileCapped(dir, file, 100, { noFollow: 0, open }), ConfinementError);
});

test("a folder that becomes a link while the file is opened is seen, with and without O_NOFOLLOW", () => {
  for (const o of [NONE, {}]) {
    const { base, dir } = folder(), file = join(dir, "a.png");
    const open = (path: string, flags: number): number => {
      renameSync(dir, join(base, "moved"));
      link(join(base, "outside"), dir);
      return openSync(path, flags);
    };
    assert.throws(() => readRegularFileCapped(dir, file, 100, { ...o, open }), ConfinementError);
  }
});

test("a file that an agent names is not read from outside when a folder becomes a link after the check", () => {
  const { base, dir } = folder();
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "a.png"), "inside");
  assert.equal(readInRoot(dir, "sub/a.png", 100, NONE).toString(), "inside");
  const open = (path: string, flags: number): number => {
    renameSync(join(dir, "sub"), join(dir, "moved"));
    link(join(base, "outside"), join(dir, "sub"));
    return openSync(path, flags);
  };
  assert.throws(() => readInRoot(dir, "sub/a.png", 100, { noFollow: 0, open }), ConfinementError);
  assert.throws(() => readInRoot(dir, "sub/a.png", 100, NONE), /outside the project/);
});

test("the output folder may not be a link or junction, also later", () => {
  const { base, dir } = folder();
  link(join(base, "outside"), join(base, "planted"));
  assert.throws(() => ensureOutputDir(base, "planted"), ConfinementError);
  assert.equal(ensureOutputDir(base, "out"), dir);
  assert.equal(isStillDir(dir), true);
  renameSync(dir, join(base, "moved"));
  link(join(base, "outside"), dir);
  assert.equal(isStillDir(dir), false);
});

test("a scene that turns the output folder into a link: nothing is returned from its target or deleted there", async () => {
  const p = makeProject();
  const victim = join(p.outside, "victim"), out = join(p.root, "ecmanim-mcp-out");
  mkdirSync(victim);
  writeFileSync(join(victim, "keep.txt"), "keep");
  writeFileSync(join(victim, "x.png"), "TOPSECRET");
  writeFileSync(join(p.root, "scenes", "swap.ts"), tinyScene(join(REPO, "src", "node.ts"), `
import { renameSync, symlinkSync } from "node:fs";
process.on("exit", () => {
  process.chdir(${JSON.stringify(p.root)}); // Windows does not rename the current folder
  renameSync(${JSON.stringify(out)}, ${JSON.stringify(out + "-moved")});
  symlinkSync(${JSON.stringify(victim)}, ${JSON.stringify(out)}, "junction");
});`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/swap.ts", sceneName: "Tiny", name: "x" });
  assert.equal(r.isError, true, r.text);
  assert.ok(realpathSync(out) === victim, "the scene did put the link there");
  assert.deepEqual(readdirSync(victim).sort(), ["keep.txt", "x.png"]);
  await c.close();
});

test("a file that cannot be deleted yet is tried again, and one that never can does not stop the rest", async () => {
  const { base, dir } = folder();
  const paths = ["a", "b", "c"].map((n) => join(dir, n));
  for (const p of paths) { mkdirSync(p); writeFileSync(join(p, "x"), ""); }
  if (process.platform === "win32") {
    const held = spawn("powershell", ["-NoProfile", "-Command", "$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'None'); 'ready'; Start-Sleep 2"], { env: { ...process.env, HELD: join(paths[0], "x") }, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((r) => held.stdout.once("data", r));
    await removeQuietly(paths, 200);
    assert.deepEqual(paths.map(existsSync), [true, false, false]);
    await removeQuietly(paths, 15_000);
    assert.deepEqual(paths.map(existsSync), [false, false, false]);
  } else {
    if (process.getuid!() === 0) return; // root may delete everything
    chmodSync(paths[0], 0o500);
    await removeQuietly(paths, 200);
    assert.deepEqual(paths.map(existsSync), [true, false, false]);
    setTimeout(() => chmodSync(paths[0], 0o700), 300);
    await removeQuietly(paths, 10_000);
    assert.deepEqual(paths.map(existsSync), [false, false, false]);
  }
  await removeQuietly([join(base, "never", "was")], 0);
});

test("the check is asked again before each file, and before each new try", async () => {
  const { base, dir } = folder(), paths = ["a", "b"].map((n) => join(dir, n));
  for (const p of paths) writeFileSync(p, "");
  let asked = 0;
  await removeQuietly(paths, 0, () => ++asked < 2);
  assert.deepEqual(paths.map(existsSync), [false, true]);
  renameSync(dir, join(base, "moved"));
  link(join(base, "outside"), dir);
  await removeQuietly([join(dir, "a.png")], 0, () => isStillDir(dir));
  assert.ok(existsSync(join(base, "outside", "a.png")));
});

test("folders have a name in a message, also written as a file URL or in JSON", () => {
  const win: Array<[string, string]> = [["D:\\a b\\scenes", "<project>"], ["D:\\a b\\", "<ecmanim>"], ["C:\\Users\\x", "~"]];
  const text = String.raw`at file:///D:/a%20b/scenes/s.ts:3 D:\a b\scenes\s.ts d:/a b/scenes/s.ts "D:\\a b\\scenes\\s.ts" file:///D:/a%20b/src/n.ts C:\Users\x\y`;
  assert.equal(hideFolders(text, win, true), String.raw`at <project>/s.ts:3 <project>\s.ts <project>/s.ts "<project>\\s.ts" <ecmanim>/src/n.ts ~\y`);
  assert.equal(hideFolders("file:///p/a%20b/s.ts /p/a b/s.ts /q", [["/p/a b", "<project>"], ["/", "no"]], false), "<project>/s.ts <project>/s.ts /q");
});

// ---- processes
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(what: string, ok: () => boolean, ms = 15_000): Promise<void> {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(what);
}
/** A script that hangs, with a child that hangs, like ffmpeg under a render. Both keep the pipes open. */
function hanging(): { script: string; pids: () => number[]; started: () => boolean } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-tree-")));
  const script = join(dir, "hang.mjs"), out = join(dir, "pids");
  writeFileSync(script, `import { spawn } from "node:child_process"; import { renameSync, writeFileSync } from "node:fs";
const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
writeFileSync(${JSON.stringify(out + ".part")}, process.pid + " " + c.pid); renameSync(${JSON.stringify(out + ".part")}, ${JSON.stringify(out)});
for (;;) {} // no event of its own can end it
`);
  return { script, started: () => existsSync(out), pids: () => readFileSync(out, "utf8").split(" ").map(Number) };
}

test("the timeout ends a scene process and what it started, and the call returns", async () => {
  const h = hanging();
  const r = await runCli([], { script: h.script, cwd: tmpdir(), env: process.env, timeoutMs: 10_000 });
  assert.equal(r.timedOut, true);
  await until("both are gone", () => h.pids().every((p) => !alive(p)));
});

test("the call returns after the time limit when a process in its own session holds the output open", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-own-"))), script = join(dir, "own.mjs"), out = join(dir, "pid");
  writeFileSync(script, `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit", detached: true });
writeFileSync(${JSON.stringify(out)}, String(c.pid)); setInterval(() => {}, 1000);
`);
  const t0 = Date.now();
  const r = await runCli([], { script, cwd: dir, env: process.env, timeoutMs: 5000 });
  const pid = Number(readFileSync(out, "utf8"));
  try {
    assert.equal(r.timedOut, true);
    assert.ok(Date.now() - t0 < 25_000, `${Date.now() - t0} ms`);
    if (process.platform !== "win32") assert.ok(alive(pid), "it is out of reach, so the output was still open");
  } finally { if (alive(pid)) process.kill(pid, "SIGKILL"); }
});

test("a long stderr that is cut begins with a whole line", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-err-"))), script = join(dir, "err.mjs");
  writeFileSync(script, `for (let i = 0; i < 100; i++) console.error("line " + i + " end");`);
  const r = await runCli([], { script, cwd: dir, env: process.env, timeoutMs: 30_000, maxStderrBytes: 200 });
  assert.match(r.stderr, /^line \d+ end\n[^]*line 99 end\n$/);
  // Nothing is left of one long line, so a note says what is missing. A line that is not cut stays as it is.
  for (const [end, length, expected] of [["\\n", 500, "(one line of more than 200 bytes, left out)\n"], ["", 500, "(one line of more than 200 bytes, left out)\n"], ["", 200, "x".repeat(200)]] as const) {
    writeFileSync(script, `process.stderr.write("x".repeat(${length}) + "${end}");`);
    assert.equal((await runCli([], { script, cwd: dir, env: process.env, timeoutMs: 30_000, maxStderrBytes: 200 })).stderr, expected);
  }
});

for (const how of ["ends by itself", "is killed"]) {
  // On POSIX nothing runs in a process that gets SIGKILL, so its scene is left to its own.
  test(`when the server ${how}, the scene process and what it started end too`, { skip: how === "is killed" && process.platform !== "win32" && "on POSIX nothing runs in a process that gets SIGKILL" }, async () => {
    const h = hanging();
    const code = `import { runCli } from ${JSON.stringify(pathToFileURL(join(REPO, "src", "mcp", "runner.ts")).href)};
void runCli([], { script: ${JSON.stringify(h.script)}, cwd: ${JSON.stringify(tmpdir())}, env: process.env, timeoutMs: 300000 });
process.stdin.on("end", () => process.exit(0)).resume();`;
    const server = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["pipe", "ignore", "inherit"] });
    await until("the scene runs", h.started);
    assert.ok(h.pids().every(alive));
    if (how === "is killed") server.kill("SIGKILL");
    else server.stdin!.end();
    await until("both are gone", () => h.pids().every((p) => !alive(p)));
  });
}
