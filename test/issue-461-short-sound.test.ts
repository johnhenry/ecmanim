// The sound track of a rendered video was 0.01 s long now and then (#461): ffmpeg's `adelay` had sent its silence
// before it read any sound. With a source inside the filter graph instead of a file, it does so every time.
import { test } from "node:test";
import assert from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { soundFilters } from "../src/renderer/finish_video.ts";

const noFfmpeg = (spawnSync("ffmpeg", ["-version"]).error || spawnSync("ffprobe", ["-version"]).error) && "ffmpeg not available";

for (const [name, sounds, seconds] of [
  ["one sound", [{ time: 0.8 }], 1.8],
  ["two sounds", [{ time: 0.3 }, { time: 0.8, gain: 0.5 }], 1.8],
  ["a sound at the start", [{ time: 0 }, { time: 0.4 }], 1.4],
] as const) {
  test(`the sound track is whole when the silence comes first: ${name}`, { skip: noFfmpeg }, () => {
    const dir = mkdtempSync(join(tmpdir(), "ecmanim-461-"));
    try {
      const { filter, label } = soundFilters([...sounds]);
      const graph = filter.replace(/\[(\d+):a\]/g, "sine=frequency=440:duration=1,");
      for (const [file, codec] of [["a.mp4", "aac"], ["a.webm", "libopus"]]) {
        const out = join(dir, file);
        execFileSync("ffmpeg", ["-y", "-v", "error", "-filter_complex", graph, "-map", label, "-c:a", codec, out]);
        const length = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], { encoding: "utf8" }));
        assert.ok(Math.abs(length - seconds) < 0.05, `${file} is ${length} s long, not ${seconds}`);
        // Where the first sound begins: the silence has its length too.
        const heard = spawnSync("ffmpeg", ["-hide_banner", "-i", out, "-af", "silencedetect=noise=-40dB:d=0.1", "-f", "null", "-"], { encoding: "utf8" }).stderr;
        const start = Number(/silence_end: ([\d.]+)/.exec(heard)?.[1] ?? 0);
        assert.ok(Math.abs(start - sounds[0].time) < 0.05, `${file}: the sound begins at ${start} s, not ${sounds[0].time}`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
