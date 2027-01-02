// A video of some animations of a scene (`-n`): the sounds are at the pictures they belong to, and a section has
// its own frames. Both were where they are in the whole video, so an excerpt was silent or had the wrong sound.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSrt, Scene, Square } from "../src/index.ts";
import { render } from "../src/node.ts";
import { soundsOfFrames } from "../src/renderer/finish_video.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const skip = !(await loadNapiCanvas()) ? "@napi-rs/canvas not available"
  : (spawnSync("ffmpeg", ["-version"]).error || spawnSync("ffprobe", ["-version"]).error) && "ffmpeg not available";

test("soundsOfFrames: moved, begun in the middle, or left out", () => {
  const frames = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  const at = (time: number): any => soundsOfFrames([{ file: "a", time }], frames, 10).map(({ time, from }) => [time, from].map((v) => v && Math.round(v * 1e6) / 1e6));
  assert.deepEqual(at(1), [[0, undefined]]);
  assert.deepEqual(at(1.52), [[0.52, undefined]]);
  assert.deepEqual(at(0.4), [[0, 0.6]]);
  assert.deepEqual(at(2), []);
});

const lengthOf = (file: string): number => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));
/** Whether each half second of a file is loud, and its length. */
function listen(file: string): { loud: boolean[]; seconds: number } {
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { maxBuffer: 1e8 });
  const loud: boolean[] = [];
  for (let s = 0; s + 4000 <= pcm.length / 2; s += 4000) {
    let sum = 0;
    for (let i = s + 800; i < s + 3200; i++) sum += Math.abs(pcm.readInt16LE(i * 2));
    loud.push(sum / 2400 > 300);
  }
  return { loud, seconds: lengthOf(file) };
}

test("the sounds and the sections of an animation range", { skip, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-range-"));
  try {
    const beep = join(dir, "beep.wav"), long = join(dir, "long.wav");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", beep]);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", long]);
    const scene = (sounds: Array<[string, number]>) => async (s: Scene): Promise<void> => {
      for (const [file, timeOffset] of sounds) s.addSound(file, { timeOffset });
      const a = new Square();
      s.add(a);
      for (let i = 0; i < 4; i++) {
        s.nextSection(`part${i}`);
        await s.play((a as any).animate.shift([0.2, 0, 0]), { runTime: 1 });
      }
    };
    const run = async (name: string, sounds: Array<[string, number]>, more = {}): Promise<string> => {
      const output = join(dir, name);
      await render(scene(sounds), { output, pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, fromAnimationNumber: 1, uptoAnimationNumber: 2, ...more });
      return output;
    };
    for (const ext of ["mp4", "webm"]) {
      const format = { format: ext };
      assert.deepEqual(listen(await run(`inside.${ext}`, [[beep, 2.5]], format)).loud.slice(0, 4), [false, false, false, true], ext);
      const middle = listen(await run(`middle.${ext}`, [[long, 0], [beep, 0]], format));
      assert.deepEqual(middle.loud.slice(0, 4), [true, true, true, true], "a long sound goes on");
      assert.ok(Math.abs(middle.seconds - 2) < 0.15, `it ends with the picture: ${middle.seconds} s`);
      const over = listen(await run(`over.${ext}`, [[beep, 0]], format));
      assert.ok(!over.loud.includes(true) && Math.abs(over.seconds - 2) < 0.15, "a sound that is over before the range");
      for (const [name, sounds] of [["first", [[beep, 0], [beep, 2.5]]], ["last", [[beep, 2.5], [beep, 0]]], ["both", [[beep, 0], [beep, 0.3], [beep, 2.5]]]] as const) {
        const mixed = listen(await run(`mixed-${name}.${ext}`, sounds as any, format));
        assert.deepEqual(mixed.loud.slice(0, 4), [false, false, false, true], `${ext}: one that is over and one that is not, ${name}`);
      }
    }
    const late = await run("late.mp4", [[beep, 3]]);
    assert.equal(execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", late], { encoding: "utf8" }).trim(), "", "a sound after the range");
    const all = listen(await run("all.mp4", [[beep, 2.5]], { fromAnimationNumber: null, uptoAnimationNumber: null }));
    assert.deepEqual(all.loud.slice(0, 6), [false, false, false, false, false, true]);

    // A range with everything: a sound, a line of text and sections.
    const output = join(dir, "both.mp4");
    await render(async (s: Scene) => {
      s.addSubcaption("over", { duration: 0.5 });
      s.addSubcaption("seen", { duration: 0.5, offset: 2.5 });
      await scene([[beep, 0], [beep, 2.5]])(s);
    }, { output, pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, fromAnimationNumber: 1, uptoAnimationNumber: 2, saveSections: true });
    const both = listen(output);
    assert.deepEqual(both.loud.slice(0, 4), [false, false, false, true]);
    assert.ok(Math.abs(both.seconds - 2) < 0.15, `${both.seconds} s`);
    assert.deepEqual(parseSrt(readFileSync(join(dir, "both.srt"), "utf8")).map((c) => [c.text, c.startMs, c.endMs]), [["seen", 1500, 2000]]);
    const parts = JSON.parse(readFileSync(join(dir, "sections", "both.json"), "utf8"));
    assert.deepEqual(parts.map((s: any) => s.name), ["part1", "part2"]);
    for (const { video } of parts) assert.ok(Math.abs(lengthOf(join(dir, "sections", video)) - 1) < 0.15, video);

    await run("parts.mp4", [], { saveSections: true });
    const index = JSON.parse(readFileSync(join(dir, "sections", "parts.json"), "utf8"));
    assert.deepEqual(index.map((s: any) => s.name), ["part1", "part2"]);
    for (const { video } of index) {
      const file = join(dir, "sections", video);
      assert.ok(existsSync(file));
      assert.ok(Math.abs(lengthOf(file) - 1) < 0.15, `${video}: ${lengthOf(file)} s`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
