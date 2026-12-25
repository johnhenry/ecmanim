// A scene that is only the default export is found by its class name, with
// --workers and in inspect too (#330).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderParallel } from "../src/node-parallel.ts";
import { sceneExport } from "../src/scene/orchestrate.ts";
import { Scene } from "../src/scene/Scene.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const scene = join(root, "test/fixtures/default-scene.ts");
const cli = (...args: string[]) => spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), ...args], { encoding: "utf8" });
const pixels = (file: string) => createHash("md5").update(execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 })).digest("hex");

test("which export a name asks for", () => {
  class Demo extends Scene {}
  class Other extends Scene {}
  function draw() {}
  assert.equal(sceneExport({ default: Demo }, "Demo"), Demo);
  assert.equal(sceneExport({ default: Demo }, "default"), Demo);
  assert.equal(sceneExport({ default: Demo, Demo: Other }, "Demo"), Other, "an export of that name comes first");
  assert.equal(sceneExport({ default: Demo }, "Nope"), undefined);
  assert.equal(sceneExport({ default: draw }, "draw"), undefined, "scene classes only");
  assert.equal(sceneExport({ Demo }, "default"), undefined);
});

test("with workers, from code and from the command line", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-330-"));
  try {
    const res = await renderParallel(scene, "Demo", { pixelWidth: 160, pixelHeight: 90, fps: 10, workers: 2, output: join(dir, "code", "v.mp4") });
    assert.deepEqual([res.workers, res.segments], [2, 4]);
    await assert.rejects(renderParallel(scene, "Nope", { output: join(dir, "x.mp4") }), /Scene export "Nope" not found/);

    const small = ["-r", "160x90", "--fps", "10"], plain = join(dir, "plain", "v.mp4");
    assert.equal(cli("render", scene, "Demo", ...small, "-o", plain).status, 0);
    // A name that nothing has renders the default export, as without workers.
    for (const name of [["Demo"], ["Nope"], []]) {
      const output = join(dir, `cli${name}`, "v.mp4"), r = cli("render", scene, ...name, ...small, "--workers", "2", "-o", output);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /4 segments, 2 workers/);
      assert.equal(r.stderr.includes("warning"), name[0] === "Nope");
      assert.ok(existsSync(output));
      assert.equal(pixels(output), pixels(plain));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("inspect", () => {
  const found = cli("inspect", scene, "Demo");
  assert.notEqual(found.status, 2, found.stderr);
  const missing = cli("inspect", scene, "Nope");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /No scene named Nope .*found: default/);
});

test("render warns when it draws another scene than the one asked for", { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-330-"));
  const stderr = (file: string, ...args: string[]) => {
    const r = cli("render", file, ...args, "-r", "160x90", "--fps", "10", "-s", "-o", join(dir, "v.png"));
    assert.equal(r.status, 0, r.stderr);
    return r.stderr.trim();
  };
  const named = join(root, "test/fixtures/workers-warmup-scene.ts");
  try {
    assert.equal(stderr(scene, "Nope"), `warning: no scene named Nope in ${scene} (found: default); rendering the default export instead`);
    assert.equal(stderr(named, "--scene", "Nope"), `warning: no scene named Nope in ${named} (found: Formulas); rendering Formulas instead`);
    for (const args of [[scene, "Demo"], [scene], [scene, "default"], [named, "Formulas"], [named], [scene, "Nope", "-a"]] as const) assert.equal(stderr(args[0], ...args.slice(1)), "", args.slice(1).join(" "));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
