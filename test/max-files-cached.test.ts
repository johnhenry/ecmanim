// max_files_cached (#146, slice 1): opt-in LRU pruning of <output dir>/partial.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync, statSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, withConfig, config, prunePartialCache } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { resolveMaxFilesCached } from "../src/renderer/partial_cache.ts";
import { resolveConfig } from "../src/_config.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { Create } from "../src/animation/Animation.ts";

const freshDir = (name: string) => mkdtempSync(join(tmpdir(), `ecm-maxfiles-${name}-`));
const small = { pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false };
const partials = (dir: string) => (existsSync(join(dir, "partial")) ? readdirSync(join(dir, "partial")).sort() : []);

// n plays -> n partials (no initial-frame bucket: nothing is on screen before the first play).
const plays = (n: number, shape: "circle" | "square" = "circle") => async (s: any) => {
  for (let i = 0; i < n; i++) {
    const m = shape === "circle" ? new Circle({ radius: 0.5 + i * 0.3 }) : new Square({ sideLength: 0.5 + i * 0.3 });
    await s.play(new Create(m), { runTime: 0.2 });
  }
};

test("resolveMaxFilesCached: unset, null, -1 and Infinity mean no limit; other values must be non-negative integers", () => {
  for (const v of [undefined, null, -1, Infinity, "-1"]) assert.equal(resolveMaxFilesCached(v), null);
  assert.equal(resolveMaxFilesCached(0), 0);
  assert.equal(resolveMaxFilesCached(100), 100);
  assert.equal(resolveMaxFilesCached("7"), 7);
  for (const v of [1.5, -2, NaN, "many", {}, true]) assert.throws(() => resolveMaxFilesCached(v), /max_files_cached must be/);
});

test("the default config has no max_files_cached, and the alias resolves", () => {
  assert.equal("max_files_cached" in config, false, "no new key in the default config object");
  assert.equal(resolveConfig().max_files_cached, undefined);
  assert.equal(resolveConfig({ maxFilesCached: 5 }).max_files_cached, 5);
});

test("prunePartialCache: deletes least recently used first, keeps the concat list, ignores other files", () => {
  const dir = freshDir("unit");
  try {
    const [a, b, c, d, e] = ["mp4", "mp4", "webm", "mov", "mp4"].map((ext, i) => `${i}ef71d78-c786f6a8-vceaadee9.${ext}`);
    const names = [a, b, c, d, e], temp = "5ef71d78-c786f6a8-vceaadee9.tmp-123abc.mp4", sub = "6ef71d78-c786f6a8-vceaadee9.mp4";
    names.forEach((n, i) => {
      const p = join(dir, n);
      writeFileSync(p, n);
      const t = new Date(Date.now() - (100 - i) * 60_000); // a oldest ... e newest
      utimesSync(p, t, t);
    });
    writeFileSync(join(dir, temp), "being written");
    writeFileSync(join(dir, "notes.txt"), "not a partial");
    writeFileSync(join(dir, "my film.mp4"), "not a partial either");
    mkdirSync(join(dir, sub));

    const before = statSync(join(dir, b)).mtimeMs;
    const res = prunePartialCache(dir, 3, [join(dir, b)]);
    assert.equal(res.total, 5);
    // a is oldest and goes; b is next oldest but is kept (and refreshed); c goes instead.
    assert.deepEqual(res.removed.map((p) => p.slice(dir.length + 1)), [a, c]);
    assert.deepEqual(readdirSync(dir).sort(), [b, d, e, temp, sub, "my film.mp4", "notes.txt"]);
    assert.ok(statSync(join(dir, b)).mtimeMs > before, "kept files are marked as used now");

    // More kept files than the limit: nothing kept is removed.
    const keepAll = [b, d, e].map((n) => join(dir, n));
    assert.deepEqual(prunePartialCache(dir, 0, keepAll).removed, []);
    assert.equal(prunePartialCache(dir, 0, [join(dir, e)]).removed.length, 2);
    assert.deepEqual(prunePartialCache(join(dir, "missing"), 1), { total: 0, removed: [] });
    assert.throws(() => prunePartialCache(dir, -1), /non-negative integer/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render(): with no limit the cache is never pruned (today's behaviour)", async () => {
  const dir = freshDir("default");
  try {
    await render(plays(3, "square"), { ...small, output: join(dir, "a.mp4") });
    await render(plays(3, "circle"), { ...small, output: join(dir, "b.mp4") });
    assert.equal(partials(dir).length, 6, "both scenes' partials stay");
    // -1 and null are the explicit spellings of no limit.
    await render(plays(3, "circle"), { ...small, output: join(dir, "b.mp4"), maxFilesCached: -1 });
    await render(plays(3, "circle"), { ...small, output: join(dir, "b.mp4"), maxFilesCached: null });
    assert.equal(partials(dir).length, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render({ maxFilesCached }): prunes other scenes' old partials, never its own, and still reuses next time", async () => {
  const dir = freshDir("limit");
  try {
    await render(plays(3, "square"), { ...small, output: join(dir, "a.mp4") });
    const old = partials(dir);
    assert.equal(old.length, 3);
    // Age them so they are unambiguously the least recently used.
    for (const n of old) { const t = new Date(Date.now() - 3_600_000); utimesSync(join(dir, "partial", n), t, t); }

    const res: any = await render(plays(4, "circle"), { ...small, output: join(dir, "b.mp4"), maxFilesCached: 5 });
    assert.equal(res.frames > 0, true);
    const now = partials(dir);
    assert.equal(now.length, 5, "3 + 4 files pruned down to the limit");
    assert.equal(now.filter((n) => old.includes(n)).length, 1, "two of the older scene's partials were removed");

    // A limit smaller than the scene: its own 4 partials all survive and are all reused.
    const again: any = await render(plays(4, "circle"), { ...small, output: join(dir, "b.mp4"), maxFilesCached: 2 });
    assert.equal(partials(dir).length, 4);
    assert.equal(partials(dir).some((n) => old.includes(n)), false);
    assert.equal(again.reusedPartials, 4);
    assert.ok(statSync(join(dir, "b.mp4")).size > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the config key (withConfig) drives pruning, and a bad value fails before rendering", async () => {
  const dir = freshDir("config");
  try {
    await render(plays(3, "square"), { ...small, output: join(dir, "a.mp4") });
    for (const n of partials(dir)) { const t = new Date(Date.now() - 3_600_000); utimesSync(join(dir, "partial", n), t, t); }
    await withConfig({ max_files_cached: 2 }, () => render(plays(2, "circle"), { ...small, output: join(dir, "b.mp4") }));
    assert.equal(partials(dir).length, 2);
    assert.equal("max_files_cached" in config, false, "withConfig restored the default");

    const out = join(dir, "bad.mp4");
    await assert.rejects(render(plays(1), { ...small, output: out, maxFilesCached: 1.5 }), /max_files_cached/);
    assert.equal(existsSync(out), false);
    assert.equal(partials(dir).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const srcUrl = (p: string) => JSON.stringify(fileURLToPath(new URL(p, import.meta.url)));
function writeSceneFile(dir: string, name: string, cls: string, n: number): string {
  const scene = join(dir, name);
  writeFileSync(scene, `import { Scene } from ${srcUrl("../src/scene/Scene.ts")};
import { ${cls} } from ${srcUrl("../src/mobject/geometry.ts")};
import { Create } from ${srcUrl("../src/animation/Animation.ts")};
export default class S extends Scene {
  async construct() {
    for (let i = 0; i < ${n}; i++) await this.play(new Create(new ${cls}(${cls === "Circle" ? "{ radius: 0.5 + i * 0.3 }" : "{ sideLength: 0.5 + i * 0.3 }"})), { runTime: 0.2 });
  }
}
`);
  return scene;
}

test("renderParallel({ maxFilesCached }): prunes once after the concat and keeps every worker's partials", async () => {
  const dir = freshDir("par");
  try {
    const a = writeSceneFile(dir, "a.ts", "Square", 4);
    const b = writeSceneFile(dir, "b.ts", "Circle", 4);
    await renderParallel(a, "default", { ...small, outPath: join(dir, "a.mp4"), workers: 2 });
    const old = partials(dir);
    assert.equal(old.length, 4);
    for (const n of old) { const t = new Date(Date.now() - 3_600_000); utimesSync(join(dir, "partial", n), t, t); }

    const res = await renderParallel(b, "default", { ...small, outPath: join(dir, "b.mp4"), workers: 2, maxFilesCached: 1 });
    assert.equal(res.workers, 2, "the parallel path ran");
    const now = partials(dir);
    assert.equal(now.length, 4, "only this render's 4 partials remain");
    assert.equal(now.some((n) => old.includes(n)), false);
    assert.ok(statSync(join(dir, "b.mp4")).size > 0);
    const again = await renderParallel(b, "default", { ...small, outPath: join(dir, "b.mp4"), workers: 2, maxFilesCached: 1 });
    assert.equal(again.reused, 4);

    // Without the option nothing is pruned.
    await renderParallel(a, "default", { ...small, outPath: join(dir, "a.mp4"), workers: 2 });
    assert.equal(partials(dir).length, 8);
    await assert.rejects(renderParallel(b, "default", { ...small, outPath: join(dir, "b.mp4"), workers: 2, maxFilesCached: -3 }), /max_files_cached/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
