// Encoder settings for draft renders (#169): `encoderPreset`, `crf`, `threads`
// and the `draft` shortcut on render() / renderParallel() / the CLI. The
// default ffmpeg command line and the default partial-cache key must stay
// exactly what they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  ENCODER_PRESETS, resolveEncoderSettings, encoderCacheSalt, cliEncoderSettings,
} from "../src/core/encoder_settings.ts";
import { ffmpegEncodeArgs } from "../src/renderer/ffmpeg.ts";
import { render } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { Scene } from "../src/scene/Scene.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { Create } from "../src/animation/Animation.ts";

const base = { fps: 30, pixelWidth: 320, pixelHeight: 180, outPath: "out.mp4" };

test("ffmpegEncodeArgs: the default command line is unchanged, per format", () => {
  assert.deepEqual(ffmpegEncodeArgs({ ...base, format: "mp4" }), [
    "-y", "-f", "image2pipe", "-framerate", "30", "-i", "-", "-s", "320x180",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "18", "-movflags", "+faststart",
    "out.mp4",
  ]);
  assert.deepEqual(ffmpegEncodeArgs({ ...base, format: "mp4", inputFormat: "rgba" }), [
    "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "320x180",
    "-color_range", "pc", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1",
    "-framerate", "30", "-i", "-", "-s", "320x180",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "18", "-movflags", "+faststart",
    "out.mp4",
  ]);
  assert.deepEqual(ffmpegEncodeArgs({ ...base, format: "webm", outPath: "o.webm" }).slice(9), [
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30", "o.webm",
  ]);
  assert.deepEqual(ffmpegEncodeArgs({ ...base, format: "mov", outPath: "o.mov" }).slice(9), [
    "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "o.mov",
  ]);
  // An empty settings object is the same as none.
  assert.deepEqual(
    ffmpegEncodeArgs({ ...base, format: "mp4", encoderSettings: {} }),
    ffmpegEncodeArgs({ ...base, format: "mp4" }),
  );
});

test("ffmpegEncodeArgs: preset and crf replace the h264 defaults; threads is added", () => {
  const args = ffmpegEncodeArgs({ ...base, format: "mp4", encoderSettings: { encoderPreset: "ultrafast", crf: 30, threads: 2 } });
  assert.deepEqual(args.slice(9), [
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-crf", "30", "-movflags", "+faststart",
    "-threads", "2", "out.mp4",
  ]);
  // Only one of them set: the other keeps its default.
  const onlyCrf = ffmpegEncodeArgs({ ...base, format: "mp4", encoderSettings: { crf: 0 } });
  assert.deepEqual(onlyCrf.slice(13, 17), ["-preset", "medium", "-crf", "0"]);
});

test("ffmpegEncodeArgs: preset and crf do not touch webm, mov or gif; threads applies to all", () => {
  const s = { encoderPreset: "ultrafast", crf: 40, threads: 1 };
  for (const [format, outPath] of [["webm", "o.webm"], ["mov", "o.mov"], ["gif", "o.gif"]]) {
    const plain = ffmpegEncodeArgs({ ...base, format, outPath });
    const set = ffmpegEncodeArgs({ ...base, format, outPath, encoderSettings: s });
    assert.deepEqual(set, [...plain.slice(0, -1), "-threads", "1", outPath], format);
  }
});

test("resolveEncoderSettings: nothing set resolves to an empty object", () => {
  assert.deepEqual(resolveEncoderSettings({}), {});
  assert.deepEqual(resolveEncoderSettings({ draft: false, quality: "low" } as any), {});
});

test("resolveEncoderSettings: draft is ultrafast + crf 28, and explicit values win", () => {
  assert.deepEqual(resolveEncoderSettings({ draft: true }), { encoderPreset: "ultrafast", crf: 28 });
  assert.deepEqual(resolveEncoderSettings({ draft: true, crf: 35 }), { encoderPreset: "ultrafast", crf: 35 });
  assert.deepEqual(resolveEncoderSettings({ draft: true, encoderPreset: "fast", threads: 4 }), { encoderPreset: "fast", crf: 28, threads: 4 });
  assert.deepEqual(resolveEncoderSettings({ encoderPreset: "veryslow" }), { encoderPreset: "veryslow" });
});

test("resolveEncoderSettings: rejects bad values with the option name", () => {
  assert.equal(ENCODER_PRESETS.length, 9);
  assert.throws(() => resolveEncoderSettings({ encoderPreset: "quick" }), /encoderPreset.*ultrafast/);
  assert.throws(() => resolveEncoderSettings({ encoderPreset: 3 as any }), /encoderPreset/);
  for (const crf of [-1, 52, 18.5, NaN, "18" as any]) {
    assert.throws(() => resolveEncoderSettings({ crf }), /crf/, String(crf));
  }
  for (const threads of [-1, 1.5, NaN, Infinity, "2" as any]) {
    assert.throws(() => resolveEncoderSettings({ threads }), /threads/, String(threads));
  }
  assert.deepEqual(resolveEncoderSettings({ crf: 0, threads: 0 }), { crf: 0, threads: 0 });
  assert.deepEqual(resolveEncoderSettings({ crf: 51 }), { crf: 51 });
});

test("encoderCacheSalt: empty unless the encoded h264 stream would differ", () => {
  assert.equal(encoderCacheSalt("mp4", {}), "");
  assert.equal(encoderCacheSalt("mp4", { threads: 4 }), "");
  // Spelling out the defaults is the default.
  assert.equal(encoderCacheSalt("mp4", { encoderPreset: "medium", crf: 18 }), "");
  // Formats that ignore preset/crf keep their key.
  for (const f of ["webm", "mov", "gif"]) assert.equal(encoderCacheSalt(f, { encoderPreset: "ultrafast", crf: 28 }), "");
  const draft = encoderCacheSalt("mp4", { encoderPreset: "ultrafast", crf: 28 });
  assert.match(draft, /^-enc-[a-z0-9-]+$/);
  assert.notEqual(draft, encoderCacheSalt("mp4", { encoderPreset: "ultrafast" }));
  assert.notEqual(draft, encoderCacheSalt("mp4", { crf: 28 }));
});

test("cliEncoderSettings: absent flags add nothing; flags map to options", () => {
  assert.deepEqual(cliEncoderSettings({}), {});
  assert.deepEqual(cliEncoderSettings({ draft: true }), { draft: true });
  assert.deepEqual(
    cliEncoderSettings({ encoder_preset: "fast", crf: "23", threads: "2" }),
    { encoderPreset: "fast", crf: 23, threads: 2 },
  );
  assert.throws(() => cliEncoderSettings({ encoder_preset: "quick" }), /--encoder_preset/);
  assert.throws(() => cliEncoderSettings({ encoder_preset: true }), /--encoder_preset/);
  assert.throws(() => cliEncoderSettings({ crf: "abc" }), /--crf/);
  assert.throws(() => cliEncoderSettings({ crf: true }), /--crf/);
  assert.throws(() => cliEncoderSettings({ crf: "99" }), /--crf/);
  assert.throws(() => cliEncoderSettings({ threads: "-2" }), /--threads/);
});

// ---------------------------------------------------------------------------
// Real renders (need ffmpeg, like the rest of the Node render tests).
// ---------------------------------------------------------------------------

class Tiny extends Scene {
  async construct() {
    await this.play(new Create(new Circle({ radius: 1 })), { runTime: 0.2 });
    await this.wait(0.1);
  }
}
const small = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };

// libx264 writes its settings into the stream as readable text.
function x264Settings(file: string): { crf: string | undefined; cabac: string | undefined } {
  const text = readFileSync(file).toString("latin1");
  return { crf: /crf=([0-9.]+)/.exec(text)?.[1], cabac: /cabac=(\d)/.exec(text)?.[1] };
}

function freshDir(name: string): string {
  const dir = join(tmpdir(), `mjenc_${name}_${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("render(): default output is still medium / crf 18; draft and explicit settings reach libx264", async () => {
  const dir = freshDir("render");
  try {
    const plain = join(dir, "a", "plain.mp4");
    await render(Tiny, { ...small, output: plain });
    assert.deepEqual(x264Settings(plain), { crf: "18.0", cabac: "1" });

    const draft = join(dir, "b", "draft.mp4");
    await render(Tiny, { ...small, output: draft, draft: true });
    // ultrafast turns CABAC off; medium has it on.
    assert.deepEqual(x264Settings(draft), { crf: "28.0", cabac: "0" });

    const custom = join(dir, "c", "custom.mp4");
    await render(Tiny, { ...small, output: custom, encoderPreset: "veryfast", crf: 33, threads: 1, disableCaching: true });
    assert.equal(x264Settings(custom).crf, "33.0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render(): a draft render does not reuse, or get reused by, a full-quality partial", async () => {
  const dir = freshDir("cache");
  try {
    const out = join(dir, "o.mp4");
    const first = await render(Tiny, { ...small, output: out });
    assert.equal(first.reusedPartials, 0);
    const before = readdirSync(join(dir, "partial")).sort();

    const draft = await render(Tiny, { ...small, output: out, draft: true });
    assert.equal(draft.reusedPartials, 0, "draft must encode its own partials");
    assert.equal(x264Settings(out).crf, "28.0");

    const again = await render(Tiny, { ...small, output: out });
    assert.equal(again.reusedPartials, 2, "the full-quality partials are still there and reused");
    assert.equal(x264Settings(out).crf, "18.0");
    // The default cache key did not change: the same file names as before.
    const after = readdirSync(join(dir, "partial")).sort();
    for (const f of before) assert.ok(after.includes(f), f);

    // threads alone does not change the key.
    const threaded = await render(Tiny, { ...small, output: out, threads: 1 });
    assert.equal(threaded.reusedPartials, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render(): a bad encoder setting is refused before anything is written", async () => {
  const dir = freshDir("bad");
  try {
    const out = join(dir, "o.mp4");
    await assert.rejects(render(Tiny, { ...small, output: out, encoderPreset: "quick" }), /encoderPreset/);
    await assert.rejects(render(Tiny, { ...small, output: out, crf: 99 }), /crf/);
    assert.equal(existsSync(out), false);
    assert.equal(existsSync(join(dir, "partial")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const srcUrl = (p: string) => JSON.stringify(fileURLToPath(new URL(p, import.meta.url)));
function writeSceneFile(dir: string): string {
  const scene = join(dir, "s.ts");
  writeFileSync(scene, `import { Scene } from ${srcUrl("../src/scene/Scene.ts")};
import { Circle } from ${srcUrl("../src/mobject/geometry.ts")};
import { Create } from ${srcUrl("../src/animation/Animation.ts")};
export default class S extends Scene {
  async construct() {
    for (let i = 0; i < 4; i++) await this.play(new Create(new Circle({ radius: 0.5 + i * 0.3 })), { runTime: 0.2 });
  }
}
`);
  return scene;
}

test("renderParallel(): workers encode with the requested settings and keep draft partials apart", async () => {
  const dir = freshDir("par");
  try {
    const scene = writeSceneFile(dir);
    const out = join(dir, "o.mp4");
    const draft = await renderParallel(scene, "default", { ...small, outPath: out, workers: 2, draft: true });
    assert.equal(draft.reused, 0);
    assert.deepEqual(x264Settings(out), { crf: "28.0", cabac: "0" });

    const full = await renderParallel(scene, "default", { ...small, outPath: out, workers: 2 });
    assert.equal(full.reused, 0, "a full-quality render must not reuse draft partials");
    assert.deepEqual(x264Settings(out), { crf: "18.0", cabac: "1" });

    await assert.rejects(renderParallel(scene, "default", { ...small, outPath: out, workers: 2, crf: -3 }), /crf/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --draft, --encoder_preset, --crf and --threads", () => {
  const dir = freshDir("cli");
  try {
    const scene = writeSceneFile(dir);
    const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
    const run = (...a: string[]) =>
      spawnSync(process.execPath, [CLI, "render", scene, "-q", "low", "--fps", "10", "-r", "160x90", ...a], { cwd: dir, encoding: "utf8" });

    // --draft is boolean: it must not swallow the scene name that follows it.
    const a = join(dir, "a", "draft.mp4");
    let r = spawnSync(process.execPath, [CLI, "render", scene, "--draft", "S", "-q", "low", "--fps", "10", "-r", "160x90", "-o", a], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(x264Settings(a), { crf: "28.0", cabac: "0" });

    // Explicit values, through the worker path.
    const b = join(dir, "b", "custom.mp4");
    r = run("--encoder_preset", "superfast", "--crf", "31", "--threads", "1", "--workers", "2", "-o", b);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(x264Settings(b).crf, "31.0");

    r = run("--encoder_preset", "quick", "-o", join(dir, "d", "bad.mp4"));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--encoder_preset/);
    assert.equal(existsSync(join(dir, "d", "bad.mp4")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
