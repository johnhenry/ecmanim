// #146, points 3 to 5: dry_run and zero_pad, --media_dir, --open, and `cfg show|export`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, renderStill, withConfig } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-146-")));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let count = 0;
function folder(): string {
  const cwd = join(dir, String(++count));
  mkdirSync(cwd);
  writeFileSync(join(cwd, "scene.mjs"), `export default async (s) => { await s.wait(0.4); await s.wait(0.6); };`);
  writeFileSync(join(cwd, "bad.mjs"), `export default async (s) => { await s.wait(0.4); throw new Error("this scene is broken"); };`);
  return cwd;
}
const START = ["bad.mjs", "scene.mjs"];
const run = (cwd: string, args: string[], env = {}) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd, env: { ...process.env, ...env } });
const small = ["-r", "64x36", "--fps", "5"], options = { pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false };
const scene = async (s: any) => { await s.wait(0.4); await s.wait(0.6); };

test("--dry_run draws every frame and writes nothing, whatever else is asked for", () => {
  for (const args of [[], ["-f", "gif"], ["-f", "png"], ["-f", "apng", "--encoder", "js"], ["-s"], ["--timeline", "--save_sections"], ["--workers", "2"], ["--open"], ["-o", "x/a.mp4"]]) {
    const cwd = folder(), r = run(cwd, ["render", "--dry_run", "scene.mjs", ...small, ...args]);
    assert.equal(r.status, 0, `${args}: ${r.stderr}`);
    assert.match(r.stdout, /5 frames drawn, nothing written/, `${args}`);
    assert.deepEqual(readdirSync(cwd).sort(), START, `${args}`);
  }
  const cwd = folder(), r = run(cwd, ["render", "bad.mjs", "--dry_run", ...small]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /this scene is broken/);
});

test("--dry_run leaves the cache that is there", () => {
  const cwd = folder();
  assert.equal(run(cwd, ["render", "scene.mjs", ...small]).status, 0);
  const files = () => readdirSync(cwd, { recursive: true }).map(String).sort(), before = files();
  assert.ok(before.some((f) => /partial/.test(f)));
  assert.equal(run(cwd, ["render", "scene.mjs", "--dry_run", "--flush_cache", ...small]).status, 0);
  assert.deepEqual(files(), before);
});

test("dryRun in code: render, renderStill, renderParallel, and from the config", async () => {
  const cwd = folder(), output = join(cwd, "out", "a.mp4");
  const r: any = await render(scene, { ...options, output, dryRun: true });
  assert.equal(r.frames, 5);
  assert.equal(r.dryRun, true);
  assert.equal(((await render(scene, { ...options, output: join(cwd, "a.svg"), format: "svg", dryRun: true })) as any).frames, 5);
  await renderStill(scene, { ...options, frame: 1, output: join(cwd, "s.png"), dryRun: true } as any);
  await renderParallel(join(cwd, "scene.mjs"), "default", { ...options, outPath: output, workers: 2, dryRun: true });
  await withConfig({ dry_run: true }, () => render(scene, { ...options, output }));
  assert.deepEqual(readdirSync(cwd).sort(), START);
  // An option wins over the config.
  await withConfig({ dry_run: true }, () => render(scene, { ...options, output, dryRun: false }));
  assert.ok(existsSync(output));
});

test("zero_pad: the digits in the names of a sequence", async () => {
  const names = (cwd: string) => (readdirSync(cwd, { recursive: true }) as string[]).filter((f) => /frame_\d+\.(png|svg)$/.test(f)).map((f) => f.replace(/^.*frame_/, "")).sort();
  for (const format of ["png-sequence", "svg"]) {
    const ext = format === "svg" ? "svg" : "png";
    for (const [zeroPad, first] of [[undefined, "000000"], [4, "0000"], [0, "0"]] as const) {
      const cwd = folder();
      await render(scene, { ...options, format, output: join(cwd, `a.${ext}`), ...(zeroPad === undefined ? {} : { zeroPad }) });
      assert.equal(names(cwd)[0], `${first}.${ext}`);
      assert.equal(names(cwd).length, 5);
    }
  }
  const cwd = folder();
  await withConfig({ zeroPad: 3 }, () => render(scene, { ...options, format: "svg", output: join(cwd, "a.svg") }));
  assert.equal(names(cwd)[0], "000.svg");
  assert.equal(run(cwd, ["render", "scene.mjs", "-f", "png", "--zero_pad", "2", ...small]).status, 0);
  assert.ok(names(join(cwd, "media")).includes("00.png"));
  for (const bad of ["-1", "2.5", "21", "many"]) assert.match(run(cwd, ["render", "scene.mjs", `--zero_pad`, bad]).stderr, /--zero_pad needs a/, bad);
});

test("--media_dir: where the videos go without -o; it wins over the config file", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "c.json"), JSON.stringify({ output_dir: "configured" }));
  assert.equal(run(cwd, ["render", "scene.mjs", "-c", "c.json", "--media_dir", "mine/deep", ...small]).status, 0);
  assert.ok(!existsSync(join(cwd, "configured")) && !existsSync(join(cwd, "media")));
  assert.equal(readdirSync(join(cwd, "mine/deep")).filter((f) => f.endsWith(".mp4")).length, 1);
  assert.equal(run(cwd, ["render", "scene.mjs", "--media_dir", "no", "-o", "b.mp4", ...small]).status, 0);
  assert.ok(existsSync(join(cwd, "b.mp4")) && !existsSync(join(cwd, "no")));
  const r = run(cwd, ["render", "scene.mjs", "--media_dir"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--media_dir needs a value/);
});

test("--open gives the file to the program, and a program that is missing is only a note", { skip: process.platform === "win32" && "the opener here is a POSIX shell script" }, async () => {
  const cwd = folder(), opener = join(cwd, "opener.sh"), said = join(cwd, "said.txt");
  writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${said}.tmp" && mv "${said}.tmp" "${said}"\n`);
  chmodSync(opener, 0o755);
  assert.equal(run(cwd, ["render", "scene.mjs", "--open", "-o", "a b.mp4", ...small], { ECMANIM_OPENER: opener }).status, 0);
  for (let i = 0; i < 100 && !existsSync(said); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(readFileSync(said, "utf8"), join(cwd, "a b.mp4"));
  const r = run(cwd, ["render", "scene.mjs", "--open", "-o", "c.mp4", ...small], { ECMANIM_OPENER: join(cwd, "nothere") });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /note: could not open/);
});

test("cfg show and cfg export", () => {
  const cwd = folder(), plain = run(cwd, ["cfg"]);
  assert.equal(plain.status, 0);
  assert.equal(run(cwd, ["cfg", "show"]).stdout, plain.stdout);
  assert.ok(!/dry_run|zero_pad/.test(plain.stdout), "a setting that is not set is not printed");
  assert.equal(run(cwd, ["cfg", "export", "sub/dir", "-q", "low"]).status, 0);
  const written = JSON.parse(readFileSync(join(cwd, "sub/dir/manim.config.json"), "utf8"));
  assert.deepEqual(written, JSON.parse(run(cwd, ["cfg", "-q", "low"]).stdout));
  for (const args of [["export"], ["--write"]]) {
    assert.equal(run(cwd, ["cfg", ...args]).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, "manim.config.json"), "utf8")), JSON.parse(plain.stdout));
    rmSync(join(cwd, "manim.config.json"));
  }
  for (const args of [["purge"], ["show", "x"], ["export", "a", "b"]]) assert.equal(run(cwd, ["cfg", ...args]).status, 1, `${args}`);
});

test("cfg export keeps a file that is there, and says why it cannot write", () => {
  const cwd = folder(), file = join(cwd, "manim.config.json");
  writeFileSync(file, "mine");
  const r = run(cwd, ["cfg", "export"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is there already; give --force to replace it/);
  assert.equal(readFileSync(file, "utf8"), "mine");
  assert.equal(run(cwd, ["cfg", "export", "--force", "."]).status, 0);
  assert.notEqual(readFileSync(file, "utf8"), "mine");
  for (const args of [["scene.mjs"], ["scene.mjs", "--force"], ["scene.mjs/deeper"]]) {
    const failed = run(cwd, ["cfg", "export", ...args]);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /^cfg: cannot write /, `${args}`);
    assert.doesNotMatch(failed.stderr, /\n\s+at /, "no stack trace");
  }
});

test("a long flag of two words can have a hyphen", () => {
  const cwd = folder(), dry = run(cwd, ["render", "--dry-run", "scene.mjs", ...small]);
  assert.match(dry.stdout, /5 frames drawn, nothing written/);
  assert.deepEqual(readdirSync(cwd).sort(), START);
  assert.equal(run(cwd, ["render", "scene.mjs", "-f", "png", "--zero-pad", "2", "--media-dir", "mine", ...small]).status, 0);
  assert.ok((readdirSync(join(cwd, "mine"), { recursive: true }) as string[]).some((f) => /frame_00\.png$/.test(f)));
  assert.equal(run(cwd, ["render", "--save-last-frame", "scene.mjs", "-o", "last.png", ...small]).status, 0);
  assert.ok(existsSync(join(cwd, "last.png")));
});

test("a wrong zero_pad in the config file matters for a sequence only, and gives a short message", () => {
  const cwd = folder();
  writeFileSync(join(cwd, "c.json"), JSON.stringify({ zero_pad: "many" }));
  assert.equal(run(cwd, ["render", "scene.mjs", "-c", "c.json", "-o", "a.mp4", ...small]).status, 0);
  const r = run(cwd, ["render", "scene.mjs", "-c", "c.json", "-f", "png", ...small]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'render: config: zero_pad must be a whole number from 0 to 20, got "many"\n');
  assert.equal(run(cwd, ["render", "scene.mjs", "-c", "c.json", "-f", "png", "--zero_pad", "3", ...small]).status, 0);
});

test("an empty ECMANIM_OPENER is a note", () => {
  const cwd = folder(), r = run(cwd, ["render", "scene.mjs", "--open", "-o", "a.mp4", ...small], { ECMANIM_OPENER: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /note: could not open .*a\.mp4: ECMANIM_OPENER is empty/);
});

test("--name=value is the same as --name value, and never ignored", () => {
  const cwd = folder(), size = ["-r=64x36", "--fps=5"];
  const r = run(cwd, ["render", "scene.mjs", ...size, "--media-dir=m", "--dry-run=false", "--save_last_frame=true"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(cwd, "m")).filter((f) => /\./.test(f)), ["scene.png"]);
  assert.match(run(cwd, ["render", "scene.mjs", ...size, "--dry_run=true"]).stdout, /5 frames drawn/);
  for (const [arg, message] of [["--dry_run=maybe", "--dry_run takes true or false, not maybe\n"], ["--output=", "--output= needs a value\n"]]) {
    const bad = run(cwd, ["render", "scene.mjs", ...size, arg]);
    assert.deepEqual([bad.status, bad.stderr], [1, message]);
  }
  const report = JSON.parse(run(cwd, ["inspect", "scene.mjs", "--json=true", "--times=0.2,end", "--fps=5"]).stdout);
  assert.deepEqual([report.fps, report.samples.length], [5, 2]);
});
