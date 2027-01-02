// #146, slice 2: `ecmanim cache list|clear [dir]`, and --clear-cache as another name for --flush_cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { partialFiles, partialNames, prunePartialCache } from "../src/renderer/partial_cache.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd });

const OLD = "after2-c786f6a8-vceaadee9-1b2c3d4e.webm", NEW = "0ef71d78-c786f6a8-vceaadee9.mp4", TEMP = "0ef71d78-c786f6a8-vceaadee9.tmp-1.mp4";
/** What somebody could keep in a folder named `partial`. */
const MINE = ["IMG_1.MOV", "my film.mp4", "notes.txt"];

/** A folder with an output directory `name`: two partials, a file being written, files of the user's, and a video. */
function project(name = "media") {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ecm-cache-"))), out = join(cwd, name), partial = join(out, "partial");
  mkdirSync(partial, { recursive: true });
  for (const [file, size, day] of [[NEW, 500_000, 3], [OLD, 1_000_000, 1], ...[TEMP, ...MINE].map((name) => [name, 7, 2] as const)] as const) {
    writeFileSync(join(partial, file), Buffer.alloc(size));
    const when = new Date(Date.UTC(2026, 0, day));
    utimesSync(join(partial, file), when, when);
  }
  writeFileSync(join(out, "Scene.mp4"), "video");
  return { cwd, out, partial };
}

test("cache list: the least recently used first, and nothing is deleted", () => {
  const { cwd, out, partial } = project();
  const expected = `2026-01-01T00:00:00.000Z     1000000  ${OLD}\n2026-01-03T00:00:00.000Z      500000  ${NEW}\n2 files, 1.5 MB in ${partial}\n`;
  for (const args of [[], ["media"], [out], [partial]]) {
    const r = run(cwd, "cache", "list", ...args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, `${args}`);
  }
  assert.equal(readdirSync(partial).length, 6);
});

test("cache clear deletes the partials only, and a second time there are none", () => {
  const { cwd, out, partial } = project();
  const r = run(cwd, "cache", "clear");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `Deleted 2 files, 1.5 MB from ${partial}\n`);
  assert.deepEqual(readdirSync(partial).sort(), [TEMP, ...MINE].sort());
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
  const list = run(cwd, "cache", "list", "-c", "c.json").stdout;
  assert.ok(list.includes(`2 files, 1.5 MB in ${partial}`), list);
  for (const args of [[], ["purge"], ["clear", "out", "media"], ["clear", "nowhere"]]) {
    const r = run(cwd, "cache", ...args);
    assert.equal(r.status, 1, `${args}`);
    assert.match(r.stderr, /Usage: ecmanim cache|No such directory/);
  }
  assert.equal(readdirSync(partial).length, 6);
});

test("an option that cache does not have, and a config file that is not there, stop it before it deletes", () => {
  const { cwd, partial } = project();
  mkdirSync(join(cwd, "out"));
  for (const args of [["--output_dir", "out"], ["-o", "out"], ["--dry-run", "out"], ["--dry-run"], ["-v"], ["--config=c.json"], ["-c", "nothere.json"], ["-c", "out"], ["-c"], ["--config"], [""]]) {
    for (const action of ["clear", "list"]) {
      const r = run(cwd, "cache", action, ...args);
      assert.equal(r.status, 1, `${action} ${args}: ${r.stdout}`);
      assert.match(r.stderr, /there is no option|needs a value|config file|No such directory/, `${args}`);
      assert.equal(r.stdout, "");
    }
  }
  assert.equal(readdirSync(partial).length, 6);
});

test("a `partial` that is a link to a folder: only the partials in there go", () => {
  const { cwd, partial } = project(), films = join(cwd, "films");
  renameSync(partial, films);
  symlinkSync(films, partial, "junction");
  const r = run(cwd, "cache", "clear");
  assert.equal(r.stdout, `Deleted 2 files, 1.5 MB from ${partial}\n`);
  assert.deepEqual(readdirSync(films).sort(), [TEMP, ...MINE].sort());
  assert.ok(lstatSync(partial).isSymbolicLink());
});

test("every name that a render gives a partial is found, and only those", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-names-"));
  const key = "c786f6a8", record = { index: 12, hash: "0ef71d78" };
  // The parts that node.ts adds to the key: parameters, encoder, format, fonts.
  for (const config of [key, `${key}-p1b2c3d4e`, `${key}-enc-ultrafast-23.5-gif`, `${key}-p1b2c3d4e-enc-veryfast-28-flat-f0a1b2c3d-o0a1b2c3d`, `${key}-rgba`]) {
    for (const ext of ["mp4", "webm", "mov"]) for (const every of [false, true]) {
      const names = partialNames(dir, config, ext, "a.mp4", every);
      for (const file of [names.segment(record), names.segment({ ...record, uncached: true }), names.loose(-1), names.loose(0), names.loose(12)]) {
        writeFileSync(file, "");
        assert.deepEqual(partialFiles(dir).map((f) => f.path), [file]);
        assert.deepEqual(prunePartialCache(dir, 0).removed, [file]);
      }
    }
  }
  const others = [...MINE, "a.mp4", "init.mp4", "20261230.mp4", "20261230-12345678.mp4", "after.mp4", "0ef71d78-c786f6a8.mp4", "0ef71d78-c786f6a8-vceaadee9.mp4.mp4", "my 0ef71d78-c786f6a8-vceaadee9.mp4", "0ef71d78-c786f6a8-vceaadee9 copy.mp4", TEMP];
  for (const name of others) writeFileSync(join(dir, name), "");
  assert.deepEqual(prunePartialCache(dir, 0), { total: 0, removed: [] });
  assert.equal(readdirSync(dir).length, others.length);
});

test("render --clear-cache empties the cache, as --flush_cache does, and does not take the next word", () => {
  for (const flag of ["--clear-cache", "--flush_cache"]) {
    const { cwd, partial } = project();
    const scene = join(cwd, "scene.mjs");
    writeFileSync(scene, `export default async (s) => { await s.wait(0.2); };`);
    const r = run(cwd, "render", flag, scene, "-o", join(cwd, "media", "a.mp4"), "-r", "64x36", "--fps", "5");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Flushed cache for/);
    assert.ok(!existsSync(join(partial, OLD)), flag);
  }
});
