// With a transparent background every frame starts empty: nothing of the frames before it is left (#339).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { Sized } from "./fixtures/workers-options-scene.ts";

const W = 160, H = 90, FRAMES = 16;
const base = { pixelWidth: W, pixelHeight: H, fps: 10, verbose: false, transparent: true, background: "rgba(0,0,0,0)" };
const module = fileURLToPath(new URL("./fixtures/workers-options-scene.ts", import.meta.url));

/** The alpha of every frame of a video or picture, one array per frame. */
function alpha(file: string): Uint8Array[] {
  const data = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "alphaextract", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28 });
  return Array.from({ length: data.length / (W * H) }, (_, i) => data.subarray(i * W * H, (i + 1) * W * H));
}
/** The largest difference of two frames' alpha; assert on whole frames is slow. */
const difference = (a: Uint8Array, b: Uint8Array) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

for (const [name, camera] of [["plain", undefined], ["with a frame effect", { frameEffects: [{ type: "colorAdjust", brightness: 1.2 }] }]] as Array<[string, any]>) {
  test(`the alpha of every frame is that of the frame drawn on its own (${name})`, { timeout: 240_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "ecm-339-"));
    try {
      const options = { ...base, ...(camera ? { camera } : {}) };
      const alone: Uint8Array[] = [];
      for (let i = 0; i < FRAMES; i++) alone.push(alpha(((await render(Sized, { ...options, stillFrame: i, output: join(dir, `still${i}.png`) })) as any).output)[0]);
      assert.ok(difference(alone[0], alone[FRAMES - 1]) > 100, "the square moves");

      // Numbered PNG files: exact.
      const folder = ((await render(Sized, { ...options, transparent: false, format: "png-sequence", output: join(dir, "seq.mp4") })) as any).output;
      const files = readdirSync(folder).sort();
      assert.equal(files.length, FRAMES);
      files.forEach((f, i) => assert.equal(difference(alpha(join(folder, f))[0], alone[i]), 0, `frame ${i}`));

      // Video: ProRes may round.
      const one: any = await render(Sized, { ...options, output: join(dir, "one", "v.mov") });
      const two = await renderParallel(module, "Sized", { ...options, output: join(dir, "two", "v.mov"), workers: 2 });
      assert.equal(two.workers, 2);
      for (const file of [one.output, two.outPath]) {
        const frames = alpha(file);
        assert.equal(frames.length, FRAMES);
        frames.forEach((f, i) => assert.ok(difference(f, alone[i]) <= 8, `${file} frame ${i}: ${difference(f, alone[i])}`));
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
