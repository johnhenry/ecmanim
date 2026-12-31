// #500: a video whose first play() or wait() has one or two frames said that it
// was two frames shorter than it is, and had another frame rate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Square, render } from "../src/node.ts";

const probe = (file: string, ...args: string[]): string => execFileSync("ffprobe", ["-v", "error", ...args, "-of", "csv=p=0", file], { encoding: "utf8" }).trim();
const rate = (text: string): number => { const [a, b] = text.split("/").map(Number); return a / b; };

for (const [mix, fps, settings] of [
  [[1, 5, 4], 12, {}], [[2, 3, 2, 3], 12, {}], [[3, 5, 4], 12, {}], [[2, 1, 1, 30], 30, {}], [[1, 1], 12, {}],
  [[2, 9], 29.97, {}], [[2, 9], 12, { encoderPreset: "ultrafast" }], [[1, 9], 12, { encoderPreset: "veryslow" }],
] as Array<[number[], number, object]>) {
  test(`segments of ${mix.join(", ")} frames at ${fps} fps ${JSON.stringify(settings)}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "ecm-500-"));
    try {
      const output = join(dir, "v.mp4"), count = mix.reduce((a, b) => a + b);
      await render(async (scene: any) => {
        const square = new Square({ fillOpacity: 1 });
        scene.add(square);
        for (const n of mix) { await scene.play(square.animate.shift([0.3, 0, 0]), { runTime: n / fps }); }
      }, { output, fps, pixelWidth: 160, pixelHeight: 90, verbose: false, encoderSettings: settings, ...settings });
      const [r, avg, length] = probe(output, "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,avg_frame_rate,duration").split(",");
      const what = `${r} ${avg} ${length}`;
      assert.ok(Math.abs(Number(length) - count / fps) < 0.003, what);
      assert.ok(Math.abs(rate(avg) - fps) < 0.02 && Math.abs(rate(r) - fps) < 0.05, what);
      const times = probe(output, "-select_streams", "v:0", "-show_entries", "frame=pts_time").split("\n").map((l) => Number(l.replace(",", "")));
      assert.equal(times.length, count);
      times.forEach((t, i) => assert.ok(Math.abs(t - i / fps) < 0.002, `frame ${i} at ${t}`));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
