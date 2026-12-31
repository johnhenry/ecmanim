// Many renders at once in one process: no warning, and the end of the process still stops every ffmpeg (#347).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const node = JSON.stringify(new URL("../src/node.ts", import.meta.url).href);
const run = (code: string) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 100_000 });

test("12 renders at once", { timeout: 240_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-347-"));
  // Each render waits after its first animation until all 12 have an encoder open.
  const start = (then: string) => `
import { render, Square } from ${node};
const before = process.listenerCount("exit");
let waiting = 0, go;
const all = new Promise((done) => { go = done; });
const scene = async (scene) => {
  const square = new Square();
  scene.add(square);
  await scene.play(square.animate.shift([1, 0, 0]), { runTime: 0.4 });
  if (++waiting === 12) go();
  await all;
  ${then}
  await scene.play(square.animate.shift([1, 0, 0]), { runTime: 0.4 });
};
const files = Array.from({ length: 12 }, (_, i) => ${JSON.stringify(dir)} + "/" + i + "/v.mp4");
`;
  const renders = `files.map((output, i) => render(scene, { output, pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, disableCaching: i % 2 === 0 }))`;
  try {
    const done = run(start("") + `await Promise.all(${renders}); console.log("listeners left:", process.listenerCount("exit") - before);`);
    assert.equal(done.status, 0, done.stderr);
    assert.equal(done.stdout.trim(), "listeners left: 0");
    assert.doesNotMatch(done.stderr, /MaxListeners/);
    for (let i = 0; i < 12; i++) assert.ok(existsSync(join(dir, `${i}`, "v.mp4")));
    rmSync(dir, { recursive: true, force: true });

    const exits = run(start(`await new Promise((r) => setTimeout(r, 200)); process.exit(3);`) + `await Promise.all(${renders});`);
    assert.equal(exits.status, 3, exits.stderr);
    // Killed or not, an ffmpeg ends with the process; one that is not killed leaves its unfinished file.
    const left = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tmp-/.test(f));
    assert.deepEqual(left, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
