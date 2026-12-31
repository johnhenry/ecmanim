// renderParallel() runs construct() in the main thread first, to find the
// segments, and has to load MathJax and the font for it as render() does (#327).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Not through a helper that loads MathJax: this file must be the first to need it.
import { renderParallel } from "../src/node-parallel.ts";

test("a scene with MathTex and VText that loads nothing itself renders with workers", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-warmup-"));
  const path = fileURLToPath(new URL("./fixtures/workers-warmup-scene.ts", import.meta.url));
  const options = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };
  const pixels = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
  try {
    const parallel = join(dir, "parallel", "v.mp4"), sequential = join(dir, "sequential", "v.mp4");
    const first = await renderParallel(path, "Formulas", { ...options, output: parallel, workers: 2 });
    assert.deepEqual([first.workers, first.segments, first.reused], [2, 4, 0]);
    // The main thread and the workers agree on the cache keys.
    assert.equal((await renderParallel(path, "Formulas", { ...options, output: parallel, workers: 2 })).reused, 4);

    const { render } = await import("../src/node.ts");
    const { Formulas } = await import("./fixtures/workers-warmup-scene.ts");
    await render(Formulas, { ...options, output: sequential });
    assert.ok(new Set(pixels(sequential)).size > 2, "something is drawn");
    assert.deepEqual(pixels(parallel), pixels(sequential));
    // They share the cache of a render without workers.
    assert.equal(((await render(Formulas, { ...options, output: parallel })) as any).reusedPartials, 4);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
