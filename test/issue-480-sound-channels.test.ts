// #480: of a sound with more than two channels only the first two were delayed; the others were heard from the start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/node.ts";
import { soundFilters } from "../src/renderer/finish_video.ts";

const noFfmpeg = spawnSync("ffmpeg", ["-version"]).error && "ffmpeg not available";
const LAYOUTS = { mono: 1, stereo: 2, "2.1": 3, "5.1": 6, "7.1": 8 };

/** ffmpeg arguments for 0.5 s of a tone in every channel of `layout`. */
const tone = (layout: keyof typeof LAYOUTS) =>
  `sine=frequency=440:duration=0.5,pan=${layout}|${Array.from({ length: LAYOUTS[layout] }, (_, i) => `c${i}=c0`).join("|")}`;

/** Where the sound begins in channel `c` of `file`, in seconds. */
function start(file: string, c: number): number {
  const heard = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", `pan=mono|c0=c${c},silencedetect=noise=-40dB:d=0.1`, "-f", "null", "-"], { encoding: "utf8" }).stderr;
  return Number(/silence_start: 0(?:\.0*)?\s[\s\S]*?silence_end: ([\d.]+)/.exec(heard)?.[1] ?? 0);
}

for (const layout of Object.keys(LAYOUTS) as Array<keyof typeof LAYOUTS>) {
  test(`every channel of a ${layout} sound is delayed`, { skip: noFfmpeg }, () => {
    const dir = mkdtempSync(join(tmpdir(), "ecmanim-480-"));
    try {
      const { filter, label } = soundFilters([{ time: 0.7 }]);
      const out = join(dir, "a.wav");
      execFileSync("ffmpeg", ["-y", "-v", "error", "-filter_complex", filter.replace("[1:a]", `${tone(layout)},`), "-map", label, out]);
      for (let c = 0; c < LAYOUTS[layout]; c++) {
        assert.ok(Math.abs(start(out, c) - 0.7) < 0.02, `channel ${c} begins at ${start(out, c)} s, not 0.7`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("a 5.1 file added with addSound() is not heard before its time in the video", { skip: noFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-480-"));
  try {
    const sound = join(dir, "tone.wav"), output = join(dir, "a.mp4");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-filter_complex", tone("5.1"), sound]);
    await render(async (s: any) => { s.addSound(sound, { timeOffset: 1 }); await s.wait(2); },
      { output, pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false });
    // The low frequency channel (3) of a compressed sound does not carry this tone well.
    for (const c of [0, 1, 2, 4, 5]) assert.ok(Math.abs(start(output, c) - 1) < 0.06, `channel ${c} begins at ${start(output, c)} s, not 1`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
