// A number that cannot be used is refused before anything starts. `--fps=-5` ended with "write EPIPE", and a wrong
// size or range was ignored (#546).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, renderStill, renderTimeline, withConfig } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { resolveGLDims } from "../src/node-gl.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-546-")));
test.after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "scene.mjs"), `console.log("the scene was loaded"); export default async (s) => { for (let i = 0; i < 4; i++) await s.wait(0.2); };`);
const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd: dir, timeout: 60_000 });

const FPS = "--fps needs a number above 0", SIZE = "--resolution needs a size in pixels, such as 1920x1080",
  RANGE = "--from_upto needs the numbers of the first and the last play(), such as 2,5 or 2, for all from 2", WORKERS = "--workers needs a whole number from 0";
const wrong: Array<[string[], string]> = [
  [["--fps=-5"], `${FPS}, got "-5"`], [["--fps", "-5"], `${FPS}, got "-5"`], [["--fps", "0"], `${FPS}, got "0"`], [["--fps", "NaN"], `${FPS}, got "NaN"`],
  [["--fps", "Infinity"], `${FPS}, got "Infinity"`], [["--fps", "fast"], `${FPS}, got "fast"`], [["--fps", ""], `${FPS}, got ""`], [["--fps"], FPS],
  [["-r", "0x90"], `${SIZE}, got "0x90"`], [["-r", "1920"], `${SIZE}, got "1920"`], [["--resolution=-160x90"], `${SIZE}, got "-160x90"`], [["-r"], SIZE],
  [["-n", "a,b"], `${RANGE}, got "a,b"`], [["-n", "-1,2"], `${RANGE}, got "-1,2"`], [["-n", "2,-2"], `${RANGE}, got "2,-2"`], [["-n", "1.5"], `${RANGE}, got "1.5"`], [["-n"], RANGE],
  [["--workers", "-2"], `${WORKERS}, got "-2"`], [["--workers", "1.5"], `${WORKERS}, got "1.5"`], [["--workers", "many"], `${WORKERS}, got "many"`], [["--workers"], WORKERS],
];

test("render says which number is wrong, and has not loaded the scene or written anything", () => {
  for (const [args, message] of wrong) {
    const r = run("render", "scene.mjs", "-o", "out/a.mp4", ...args);
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `render: ${message}\n`], args.join(" "));
  }
  assert.deepEqual(readdirSync(dir), ["scene.mjs"]);
});

test("plan, submit and serve too", () => {
  for (const [args, message] of [
    [["plan", "scene.mjs", "--fps", "0"], `plan: ${FPS}, got "0"`],
    [["submit", "scene.mjs", "--fps=-5"], `submit: ${FPS}, got "-5"`],
    [["submit", "scene.mjs", "-r", "big"], `submit: ${SIZE}, got "big"`],
    [["submit", "scene.mjs", "--priority", "high"], 'submit: --priority needs a number, got "high"'],
    [["serve", "--project", ".", "--port", "70000"], 'serve: --port needs a whole number from 0 to 65535, got "70000"'],
  ] as Array<[string[], string]>) {
    const r = run(...args);
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `${message}\n`], args.join(" "));
  }
});

test("numbers that can be used still are", () => {
  for (const args of [["-n", "2"], ["-n", "1,"], ["-n", ",1"], ["-n", "1, 2"], ["-n", "2,-1"], ["-n", ",-1"], ["--workers", "0"], ["--workers", "1"], ["--fps", "12.5"], ["-r", "64,36"]]) {
    const r = run("render", "scene.mjs", "--dry_run", ...(args[0] === "-r" ? [] : ["-r", "64x36"]), ...(args[0] === "--fps" ? [] : ["--fps", "5"]), ...args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  }
});

test("-n 2,-1 renders to the end, as in the config file", async () => {
  const lengths = ["2,-1", "2,", "2"].map((range) => {
    const r = run("render", "scene.mjs", "-o", "range.mp4", "-r", "64x36", "--fps", "10", "-n", range);
    assert.equal(r.status, 0, r.stderr);
    return spawnSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", join(dir, "range.mp4")], { encoding: "utf8" }).stdout.trim();
  });
  assert.deepEqual(lengths, ["4", "4", "4"]);
});

test("the functions name the option as well, and write nothing", async () => {
  const scene = async (s: any) => { throw new Error("the scene ran"); };
  const output = join(dir, "api", "a.mp4"), small = { pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false };
  for (const [option, message] of [
    ...[-5, 0, NaN, Infinity, "fast"].map((fps) => [{ fps }, /^RangeError: fps must be a number above 0, got /]),
    ...[0, -64, 64.5, NaN].map((pixelWidth) => [{ pixelWidth }, /^RangeError: pixelWidth must be a whole number of pixels from 1, got /]),
    [{ resolution: [64, 0] }, /^RangeError: pixelHeight must be a whole number of pixels from 1, got 0/],
    [{ zeroPad: NaN }, /^RangeError: zeroPad must be a whole number from 0 to 20, got NaN/],
    [{ fromAnimationNumber: NaN }, /^TypeError: fromAnimationNumber must be a finite number, got NaN/],
    [{ uptoAnimationNumber: NaN }, /^TypeError: uptoAnimationNumber must be a finite number, got NaN/],
  ] as Array<[any, RegExp]>) {
    const options = { ...small, ...option, output };
    await assert.rejects(render(scene, options), message);
    await assert.rejects(renderStill(scene, { ...options, frame: 0 }), message);
    await assert.rejects(renderTimeline(scene, options), message);
    await assert.rejects(renderParallel(join(dir, "scene.mjs"), "default", { ...options, workers: 2 }), message);
  }
  await assert.rejects(renderParallel(join(dir, "scene.mjs"), "default", { ...small, output, workers: NaN }), /^TypeError: workers must be a finite number, got NaN/);
  await withConfig({ fps: 0 }, async () => { await assert.rejects(render(scene, { ...small, fps: undefined, output }), /^RangeError: fps must be a number above 0, got 0/); });
  assert.throws(() => resolveGLDims({ sceneModule: "s.js", fps: 0 }), /^RangeError: fps must be a number above 0, got 0/);
  assert.ok(!existsSync(join(dir, "api")));
});
