// --disable_caching / disableCaching with workers (#329): every segment is
// drawn again, and the partial cache is neither read nor written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, withConfig } from "../src/node.ts";
import { renderParallel, renderSegmentRange } from "../src/node-parallel.ts";
import { Formulas } from "./fixtures/workers-warmup-scene.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const scene = join(root, "test/fixtures/workers-warmup-scene.ts");
const options = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false, workers: 2 };
// A hash: assert would spend minutes on the difference of two videos.
const pixels = (file: string) => createHash("md5").update(execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 })).digest("hex");

test("disableCaching with workers", { timeout: 240_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-329-")), cache = join(dir, "partial"), temp = join(dir, "temp");
  const output = join(dir, "v.mp4");
  const env = process.env.TMPDIR;
  mkdirSync(temp);
  process.env.TMPDIR = temp; // to see what is left in it
  const files = () => readdirSync(cache).sort().map((f) => `${f} ${statSync(join(cache, f)).mtimeMs}`);
  try {
    assert.equal((await renderParallel(scene, "Formulas", { ...options, output })).reused, 0);
    const right = pixels(output);
    // Without workers and without the cache the video is encoded in one piece, not joined from segments.
    await render(Formulas, { ...options, output, disableCaching: true });
    const onePiece = pixels(output);
    // Every cached segment is now the first one, so a render that reads the cache is wrong.
    const names = readdirSync(cache).sort();
    for (const f of names.slice(1)) copyFileSync(join(cache, names[0]), join(cache, f));
    const before = files();
    assert.equal(before.length, 4);
    const check = (res: { reused: number }, want = right) => {
      assert.equal(res.reused, 0);
      assert.equal(pixels(output), want);
      assert.deepEqual(files(), before);
      assert.deepEqual(readdirSync(temp), []);
    };

    await t.test("two workers", async () => {
      const res = await renderParallel(scene, "Formulas", { ...options, output, disableCaching: true, maxFilesCached: 1 });
      assert.equal(res.workers, 2);
      check(res);
    });
    await t.test("one worker, which is a render without workers", async () => check(await renderParallel(scene, "Formulas", { ...options, workers: 1, output, disableCaching: true }), onePiece));
    await t.test("from the config, which the option overrides", async () => {
      check(await withConfig({ disable_caching: true }, () => renderParallel(scene, "Formulas", { ...options, output })));
      assert.equal((await withConfig({ disable_caching: true }, () => renderParallel(scene, "Formulas", { ...options, output, disableCaching: false }))).reused, 4);
    });
    await t.test("no directory is left behind when the render fails", async () => {
      await assert.rejects(renderParallel(scene, "NoSuchScene", { ...options, output, disableCaching: true }), /NoSuchScene/);
      assert.deepEqual(readdirSync(temp), []);
    });
    await t.test("the command line: the flag, and the config file with and without workers", () => {
      const config = join(dir, "c.json");
      writeFileSync(config, JSON.stringify({ disable_caching: true }));
      const cli = (...args: string[]) => execFileSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", scene, "Formulas", "-r", "160x90", "--fps", "10", "-o", output, ...args], { encoding: "utf8" });
      assert.match(cli("--workers", "2", "--disable_caching"), /2 workers, 0 reused/);
      check({ reused: 0 });
      assert.match(cli("--workers", "2", "-c", config), /2 workers, 0 reused/);
      cli("-c", config);
      check({ reused: 0 }, onePiece);
      assert.match(cli("--workers", "2"), /4 reused/);
    });
    await t.test("renderSegmentRange() on its own replaces the partials it was given", async () => {
      const res = await renderSegmentRange(scene, "Formulas", [0, 1, 2, 3], { ...options, output, disableCaching: true });
      assert.deepEqual(res, { encoded: 4, reused: 0 });
      assert.equal((await renderParallel(scene, "Formulas", { ...options, output })).reused, 4);
      assert.equal(pixels(output), right);
    });
    assert.ok(existsSync(output));
  } finally {
    if (env === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = env;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("into a folder that does not exist yet, in every format", { timeout: 240_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-329-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const format of ["mp4", "gif", "webm", "mov"]) {
    const output = join(dir, format, "new", `v.${format}`);
    const res = await renderParallel(scene, "Formulas", { ...options, format, output, disableCaching: true });
    assert.deepEqual([res.workers, res.reused], [2, 0], format);
    assert.deepEqual(readdirSync(join(dir, format, "new")), [`v.${format}`]);
    assert.ok(statSync(output).size > 0, format);
  }
  // Numbered PNG files come from the render without workers; this used to stop with an error, with the cache too.
  for (const disableCaching of [true, false]) {
    const res = await renderParallel(scene, "Formulas", { ...options, format: "png", output: join(dir, `png-${disableCaching}`, "v.png"), disableCaching });
    assert.equal(res.workers, 1);
    assert.equal(readdirSync(res.outPath).length, 12);
  }
});

test("the temporary directory does not come back when the workers fail", { timeout: 240_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-329-")), env = process.env.TMPDIR;
  t.after(() => {
    if (env === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = env;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.TMPDIR = join(dir, "temp");
  mkdirSync(process.env.TMPDIR);
  const failing = join(root, "test/fixtures/workers-throw-scene.ts");
  for (let i = 0; i < 5; i++) {
    await assert.rejects(renderParallel(failing, "ThrowsInWorkers", { ...options, workers: 4, output: join(dir, "v.mp4"), disableCaching: true }), /thrown in a worker/);
  }
  await new Promise((done) => setTimeout(done, 1500)); // a worker still starting would make it again
  assert.deepEqual(readdirSync(process.env.TMPDIR), []);
});
