// #146, slice 2: `ecmanim cache list|clear [dir]`, and --clear-cache as another name for --flush_cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd });

/** A folder with an output directory `name`: two partials, a file being written, another file, and a video. */
function project(name = "media") {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ecm-cache-"))), out = join(cwd, name), partial = join(out, "partial");
  mkdirSync(partial, { recursive: true });
  for (const [file, size, day] of [["new.mp4", 500_000, 3], ["old.webm", 1_000_000, 1], ["x.tmp-1.mp4", 7, 2], ["notes.txt", 7, 2]] as const) {
    writeFileSync(join(partial, file), Buffer.alloc(size));
    const when = new Date(Date.UTC(2026, 0, day));
    utimesSync(join(partial, file), when, when);
  }
  writeFileSync(join(out, "Scene.mp4"), "video");
  return { cwd, out, partial };
}

test("cache list: the least recently used first, and nothing is deleted", () => {
  const { cwd, out, partial } = project();
  const expected = `2026-01-01T00:00:00.000Z     1000000  old.webm\n2026-01-03T00:00:00.000Z      500000  new.mp4\n2 files, 1.5 MB in ${partial}\n`;
  for (const args of [[], ["media"], [out], [partial]]) {
    const r = run(cwd, "cache", "list", ...args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, `${args}`);
  }
  assert.equal(readdirSync(partial).length, 4);
});

test("cache clear deletes the partials only, and a second time there are none", () => {
  const { cwd, out, partial } = project();
  const r = run(cwd, "cache", "clear");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `Deleted 2 files, 1.5 MB from ${partial}\n`);
  assert.deepEqual(readdirSync(partial).sort(), ["notes.txt", "x.tmp-1.mp4"]);
  assert.ok(existsSync(join(out, "Scene.mp4")));
  assert.equal(run(cwd, "cache", "clear").stdout, `Deleted 0 files, 0.0 MB from ${partial}\n`);
});

test("cache clear leaves the movies of a directory that has no cache", () => {
  const { cwd } = project();
  writeFileSync(join(cwd, "holiday.mp4"), "mine");
  const r = run(cwd, "cache", "clear", ".");
  assert.equal(r.stdout, `Deleted 0 files, 0.0 MB from ${join(cwd, "partial")}\n`);
  assert.ok(existsSync(join(cwd, "holiday.mp4")));
});

test("cache takes output_dir from the config file, and refuses what it does not know", () => {
  const { cwd, partial } = project("out");
  writeFileSync(join(cwd, "c.json"), JSON.stringify({ output_dir: "out" }));
  assert.match(run(cwd, "cache", "list", "-c", "c.json").stdout, new RegExp(`2 files, 1.5 MB in ${partial}`));
  for (const args of [[], ["purge"], ["clear", "out", "media"], ["clear", "nowhere"]]) {
    const r = run(cwd, "cache", ...args);
    assert.equal(r.status, 1, `${args}`);
    assert.match(r.stderr, /Usage: ecmanim cache|No such directory/);
  }
  assert.equal(readdirSync(partial).length, 4);
});

test("render --clear-cache empties the cache, as --flush_cache does, and does not take the next word", () => {
  for (const flag of ["--clear-cache", "--flush_cache"]) {
    const { cwd, partial } = project();
    const scene = join(cwd, "scene.mjs");
    writeFileSync(scene, `export default async (s) => { await s.wait(0.2); };`);
    const r = run(cwd, "render", flag, scene, "-o", join(cwd, "media", "a.mp4"), "-r", "64x36", "--fps", "5");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Flushed cache for/);
    assert.ok(!existsSync(join(partial, "old.webm")), flag);
  }
});
