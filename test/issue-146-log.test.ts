// #146: verbosity, progress_bar, log_to_file and log_dir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { render, renderStill } from "../src/node.ts";
import { loadConfigFile, renderConfig, resetConfig, withConfig } from "../src/_config.ts";
import { logMessage } from "../src/core/log.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { showProgress } from "../src/renderer/progress_bar.ts";
import { FadeIn, Scene, Square } from "../src/index.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const dirs: string[] = [];
const folder = (): string => { const d = mkdtempSync(join(tmpdir(), "ecm-log-")); dirs.push(d); return d; };
test.after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const small = { pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false };
const scene = async (s: any) => { await s.wait(0.4); s.logger.info("half"); s.logger.warn("careful"); await s.wait(0.6); };
const lines = (path: string): any[] => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));

/** What `run` prints, with the console method it uses. */
async function printed(run: () => unknown): Promise<string[]> {
  const out: string[] = [], was = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ["log", "warn", "error"] as const) console[name] = (...a: any[]) => void out.push(`${name}: ${a.join(" ")}`);
  try { await run(); } finally { Object.assign(console, was); }
  return out;
}

test("verbosity: what is printed, and where", async () => {
  const all = () => { for (const l of ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] as const) logMessage(l, l); logMessage("INFO", "quiet", false); };
  const normal = ["log: INFO", "warn: WARNING", "error: ERROR", "error: CRITICAL"];
  assert.deepEqual(await printed(all), normal);
  for (const [verbosity, seen] of [["DEBUG", ["log: DEBUG", ...normal, "log: quiet"]], ["info", normal], ["WARNING", normal.slice(1)], ["ERROR", normal.slice(2)], ["CRITICAL", normal.slice(3)]] as Array<[string, string[]]>) {
    await withConfig({ verbosity }, async () => assert.deepEqual(await printed(all), seen, verbosity));
  }
});

test("a render prints the same as before, and more with DEBUG", async () => {
  const output = join(folder(), "a.mp4");
  assert.deepEqual(await printed(() => render(scene, { ...small, output })), ["warn: careful"]);
  assert.deepEqual(await printed(() => render(scene, { ...small, output, verbose: undefined, disableCaching: true })), ["warn: careful", `log: ✓ Rendered 10 frames @ 10fps -> ${output}`]);
  const debug = await withConfig({ verbosity: "DEBUG" }, () => printed(() => render(scene, { ...small, output })));
  assert.ok(debug.some((l) => /^log: segment 0 \(wait\): from the cache/.test(l)), debug.join("\n"));
  assert.ok(debug.includes("log: half"));
});

test("a value that is none is an error that names the key", async () => {
  const output = join(folder(), "a.mp4");
  for (const [settings, message] of [[{ verbosity: "loud" }, /config: verbosity must be one of DEBUG, .*, got "loud"/], [{ progress_bar: "yes" }, /config: progress_bar must be "none", "display" or "leave"/], [{ log_to_file: 1 }, /config: log_to_file must be true or false/]] as Array<[object, RegExp]>) {
    await withConfig(settings, () => assert.rejects(render(scene, { ...small, output }), message));
  }
});

test("log_to_file: one JSON object a line, for each render its own file", async () => {
  const cwd = folder();
  await withConfig({ log_to_file: true }, () => printed(() => Promise.all(["a", "b"].map((n) => render(async (s: any) => { await s.wait(0.3); s.logger.info(n); await s.wait(0.3); }, { ...small, output: join(cwd, `${n}.mp4`) })))));
  for (const n of ["a", "b"]) {
    const log = lines(join(cwd, "logs", `${n}.log`));
    assert.deepEqual(log.map((l) => [l.levelname, l.message.replace(cwd, "").replace(/ \(\d.*/, "")]), [["INFO", n], ["INFO", `✓ Rendered 6 frames @ 10fps -> ${sep}${n}.mp4`]]);
    assert.ok(!Number.isNaN(Date.parse(log[0].time)));
  }
  // Another directory, less in it, and the error of a scene that fails.
  await withConfig({ logToFile: true, logDir: join(cwd, "x"), verbosity: "WARNING" }, async () => {
    await printed(() => assert.rejects(render(async (s: any) => { await scene(s); throw new Error("broken"); }, { ...small, output: join(cwd, "c.mp4") }), /broken/));
    await printed(() => renderStill(scene, { ...small, output: join(cwd, "s.png") }));
  });
  const failed = lines(join(cwd, "x", "c.log"));
  assert.deepEqual(failed.map((l) => l.levelname), ["WARNING", "ERROR"]);
  assert.match(failed[1].message, /broken/);
  assert.deepEqual(lines(join(cwd, "x", "s.log")).map((l) => l.message), ["careful"]);
  // Nothing without it, and nothing for a dry run.
  await printed(() => render(scene, { ...small, output: join(cwd, "d.mp4") }));
  await withConfig({ log_to_file: true }, () => printed(() => render(scene, { ...small, output: join(cwd, "d.mp4"), dryRun: true })));
  assert.deepEqual(readdirSync(join(cwd, "logs")).sort(), ["a.log", "b.log"]);
});

test("log_to_file with workers, also when it falls back to one", async () => {
  const cwd = folder(), file = join(cwd, "scene.mjs");
  writeFileSync(file, `export default async (s) => { for (let i = 0; i < 6; i++) { await s.wait(0.2 + i / 10); } };`);
  await withConfig({ log_to_file: true }, async () => {
    const r = await renderParallel(file, "default", { ...small, outPath: join(cwd, "p.mp4"), workers: 2 });
    assert.equal(r.workers, 2);
    await renderParallel(file, "default", { ...small, outPath: join(cwd, "q.mp4"), workers: 1 });
  });
  assert.deepEqual(lines(join(cwd, "logs", "p.log")).map((l) => l.message.slice(0, 24)), ["✓ [parallel] 6 segment(s"]);
  assert.deepEqual(lines(join(cwd, "logs", "q.log")).map((l) => l.message.slice(0, 10)), ["[parallel]", "✓ Rendered"]);
});

test("progress_bar: a bar for each play() and wait(), in a terminal only", async () => {
  const run = async (progress_bar: string, isTTY = true) => {
    let out = "";
    const s = new Scene({ fps: 10 });
    await withConfig({ progress_bar }, async () => {
      const hide = showProgress(s, { isTTY, columns: 80, write: (t) => { out += t; } });
      await s.play(new FadeIn(new Square()), { runTime: 0.4 });
      let n = 0;
      await s.wait(5, { stopCondition: () => ++n > 2 });
      hide();
    });
    await s.wait(0.1);
    return out;
  };
  const shown = (out: string) => out.split("\r\x1b[K").filter(Boolean);
  const display = shown(await run("display")), leave = await run("leave");
  assert.equal(display[0], `Animation 0: FadeIn   0% ${"░".repeat(24)} 0/4`);
  assert.equal(display.filter((l) => l === `Animation 0: FadeIn 100% ${"█".repeat(24)} 4/4`).length, 1);
  assert.ok(display.includes(`Animation 1: wait 100% ${"█".repeat(24)} 50/50`));
  assert.equal(leave.split("\n").length, 3);
  assert.ok(leave.endsWith("50/50\n"));
  assert.equal(await run("none"), "");
  assert.equal(await run("display", false), "");
});

test("the settings in a manim.cfg", async () => {
  const cfg = join(folder(), "manim.cfg");
  writeFileSync(cfg, "[CLI]\nverbosity = WARNING\nprogress_bar = leave\nlog_to_file = True\nlog_dir = {media_dir}/logs\n");
  try {
    assert.deepEqual(await printed(() => loadConfigFile(cfg)), [`warn: [ecmanim] ${cfg}: not used: log_dir`]);
    const { verbosity, progress_bar, log_to_file, log_dir } = renderConfig();
    assert.deepEqual({ verbosity, progress_bar, log_to_file, log_dir }, { verbosity: "WARNING", progress_bar: "leave", log_to_file: true, log_dir: undefined });
  } finally { resetConfig(); }
});

test("the command line", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "scene.mjs"), `export default async (s) => { await s.wait(0.4); };`);
  const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, "render", "scene.mjs", "-r", "64x36", "--fps", "5", ...args], { encoding: "utf8", cwd });
  const plain = run("--progress_bar", "display", "--log_to_file");
  assert.deepEqual([plain.status, plain.stdout, plain.stderr], [0, "", ""]);
  assert.equal(lines(join(cwd, "media", "logs", "scene.log")).length, 1);
  assert.match(run("--verbosity", "debug").stdout, /^segment 0 \(wait\): from the cache/m);
  assert.match(run("default", "extra").stderr, /^warning: not used: extra/);
  assert.equal(run("default", "extra", "--verbosity", "ERROR").stderr, "");
  assert.equal(run("--log-dir", "l", "--log-to-file").status, 0);
  assert.ok(existsSync(join(cwd, "l", "scene.log")));
  for (const [args, message] of [[["--verbosity", "loud"], /^render: config: verbosity must be one of/], [["--progress_bar"], /^render: --progress_bar needs a value/]] as Array<[string[], RegExp]>) {
    const r = run(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, message);
  }
  writeFileSync(join(cwd, "taken"), "");
  const taken = run("--log_to_file", "--log_dir", "taken");
  assert.deepEqual([taken.status, taken.stderr], [1, "render: log_dir: taken is not a folder\n"]);
});

test("inspect, plan and cfg: stdout is only the result, whatever the scene prints", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "scene.mjs"), `import { config } from ${JSON.stringify(new URL("../src/node.ts", import.meta.url).href)};
config.verbosity = "DEBUG";
console.log("loading");
export default async (s) => { console.info("here"); s.logger.info("half"); await s.wait(0.4); };`);
  writeFileSync(join(cwd, "c.mjs"), `console.log("settings"); export default { fps: 12 };`);
  const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd });
  for (const [args, said] of [[["inspect", "scene.mjs", "--json"], ["loading", "here", "half", "wait: 0.4s"]], [["plan", "scene.mjs"], ["loading", "here", "half"]], [["cfg", "-c", "c.mjs"], ["settings"]]] as string[][][]) {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotThrow(() => JSON.parse(r.stdout), r.stdout);
    for (const text of said) assert.match(r.stderr, new RegExp(`^${text}`, "m"), args[0]);
  }
});
