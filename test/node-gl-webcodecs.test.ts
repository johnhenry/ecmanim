// renderGL `capture: "webcodecs"` (split out of #181): frame-exact capture
// through WebCodecs instead of MediaRecorder. Opt-in; the default page and
// result are pinned here.
//
//   * Pure tests always run (harness HTML, finalize plan, the frame encoder
//     against a mock VideoEncoder).
//   * An end-to-end test drives the headless Chrome at $MANIM_CDP_URL /
//     http://localhost:9222 and is skipped when none is reachable.

/// <reference types="node" />
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGLHarness, codecFromMimeType, webcodecsFinalizePlan, transcodeArgs, renderGL } from "../src/node-gl.ts";
import { createMp4FrameEncoder, pickMp4Codec, MP4_CODEC_CANDIDATES } from "../src/webcodecs_mp4.ts";
import { probeCDP } from "../src/renderer/cdp.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const CDP_URL = process.env.MANIM_CDP_URL ?? "http://localhost:9222";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const harnessA = {
  sceneModuleUrl: "/scenes/a.js", sceneExport: "default", browserThreeUrl: "/dist/browser-three.js",
  recordOptions: { fps: 30, quality: "medium", pixelWidth: 1280, pixelHeight: 720, background: "#000000", antialias: true },
};
const harnessB = {
  sceneModuleUrl: "/x/b.js", sceneExport: "Named", browserThreeUrl: "/d/bt.js", threeUrl: "/t.js",
  recordOptions: { fps: 12, postProcessing: { bloom: { strength: 1 } } },
};

test("the default harness page is byte-identical to the one before the option existed", () => {
  // Hashes taken from buildGLHarness on main.
  assert.equal(sha(buildGLHarness(harnessA)), "f1478d3b8827c4fc3311243e77a21e148fbb98f79b17c339156c7dfb2ac17da8");
  assert.equal(sha(buildGLHarness(harnessB)), "b77e4cd401de2e9d68d72d5fa904f268c96850d91039912396748f3c3830fffa");
  assert.equal(buildGLHarness({ ...harnessA, capture: "mediarecorder" }), buildGLHarness(harnessA));
  assert.doesNotMatch(buildGLHarness(harnessA), /mp4-muxer|recordMp4/);
});

test("the webcodecs harness calls recordMp4 and maps mp4-muxer", () => {
  const html = buildGLHarness({ ...harnessA, capture: "webcodecs" });
  assert.match(html, /const \{ recordMp4: record \} = await import\("ecmanim\/browser-three"\)/);
  assert.match(html, /"mp4-muxer":\s*"\/node_modules\/mp4-muxer\/build\/mp4-muxer\.mjs"/);
  assert.match(html, /await record\(Scene, recordOptions\)/);
  // The import map is still valid JSON.
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)![1]);
  assert.equal(map.imports["mp4-muxer"], "/node_modules/mp4-muxer/build/mp4-muxer.mjs");
  assert.equal(map.imports.three, "/node_modules/three/build/three.module.js");
  assert.match(buildGLHarness({ ...harnessA, capture: "webcodecs", mp4MuxerUrl: "/vendor/m.mjs" }), /"mp4-muxer":\s*"\/vendor\/m\.mjs"/);
});

test("codecFromMimeType reads the codec a capture names", () => {
  assert.equal(codecFromMimeType('video/mp4; codecs="avc1.640028"'), "avc1.640028");
  assert.equal(codecFromMimeType("video/mp4;codecs=vp09.00.10.08"), "vp09.00.10.08");
  assert.equal(codecFromMimeType("video/mp4"), null);
  assert.equal(codecFromMimeType(null), null);
});

test("webcodecsFinalizePlan: write H.264 mp4 as is, convert everything else", () => {
  const tmp = "/tmp/in.mp4", out = "/tmp/out";
  assert.deepEqual(webcodecsFinalizePlan(tmp, out + ".mp4", "mp4", "avc1.640028"), { action: "write" });
  // mp4 promises H.264: a VP9 (or unknown) capture is re-encoded, as the default path's WebM is.
  for (const codec of ["vp09.00.10.08", null]) {
    assert.deepEqual(webcodecsFinalizePlan(tmp, out + ".mp4", "mp4", codec), {
      action: "ffmpeg", args: transcodeArgs(tmp, out + ".mp4", "mp4"), transcoded: true,
    });
  }
  assert.deepEqual(webcodecsFinalizePlan(tmp, out + ".mov", "mov", "avc1.42001f"), {
    action: "ffmpeg", args: transcodeArgs(tmp, out + ".mov", "mov"), transcoded: true,
  });
  assert.deepEqual(webcodecsFinalizePlan(tmp, out + ".webm", "webm", "vp09.00.10.08"), {
    action: "ffmpeg", args: ["-y", "-i", tmp, "-c", "copy", out + ".webm"], transcoded: false,
  });
  const reencode = webcodecsFinalizePlan(tmp, out + ".webm", "webm", "avc1.42001f");
  assert.ok(reencode.action === "ffmpeg" && reencode.transcoded && reencode.args.includes("libvpx-vp9"));
  assert.throws(() => webcodecsFinalizePlan(tmp, out + ".gif", "gif", "avc1.42001f"), /cannot write format "gif"/);
});

test("renderGL refuses a bad capture value or format before it looks for Chrome", async () => {
  await assert.rejects(
    renderGL({ sceneModule: "scene.js", capture: "screenshots", cdpUrl: "http://127.0.0.1:1" }),
    /capture must be "mediarecorder" or "webcodecs", got "screenshots"/,
  );
  await assert.rejects(
    renderGL({ sceneModule: "scene.js", capture: "webcodecs", format: "gif", cdpUrl: "http://127.0.0.1:1" }),
    /capture "webcodecs" cannot write format "gif"/,
  );
  // A valid capture gets as far as the Chrome check, like the default.
  await assert.rejects(
    renderGL({ sceneModule: "scene.js", capture: "webcodecs", cdpUrl: "http://127.0.0.1:1" }),
    /no Chrome DevTools endpoint reachable/,
  );
});

// --- the frame encoder against a mock WebCodecs ------------------------------

function mockWebCodecs(supported: (codec: string) => boolean) {
  const log = {
    configured: null as any,
    frames: [] as Array<{ timestamp: number; duration: number; alpha: string; keyFrame: boolean; closed: boolean }>,
    chunks: 0, flushed: false, closed: false, finalized: false, muxerOptions: null as any,
    failOnFrame: -1,
  };
  class VideoFrame {
    info: any;
    constructor(_source: unknown, init: any) { this.info = { ...init, closed: false }; }
    close() { this.info.closed = true; }
  }
  class VideoEncoder {
    static isConfigSupported = async (c: any) => ({ supported: supported(c.codec) });
    encodeQueueSize = 0;
    init: any;
    constructor(init: any) { this.init = init; }
    configure(c: any) { log.configured = c; }
    encode(frame: VideoFrame, opts: any) {
      const entry = { ...frame.info, keyFrame: !!opts?.keyFrame };
      log.frames.push(entry);
      queueMicrotask(() => { entry.closed = frame.info.closed; });
      if (log.frames.length - 1 === log.failOnFrame) this.init.error(new Error("encoder broke"));
      else this.init.output({ n: log.frames.length }, {});
    }
    async flush() { log.flushed = true; }
    close() { log.closed = true; }
  }
  const muxer = {
    ArrayBufferTarget: class { buffer = new Uint8Array([1, 2, 3]).buffer; },
    Muxer: class {
      constructor(o: any) { log.muxerOptions = o; }
      addVideoChunk() { log.chunks++; }
      finalize() { log.finalized = true; }
    },
  };
  const g = globalThis as any;
  const saved = { VideoEncoder: g.VideoEncoder, VideoFrame: g.VideoFrame };
  g.VideoEncoder = VideoEncoder;
  g.VideoFrame = VideoFrame;
  return { log, muxer, restore: () => { g.VideoEncoder = saved.VideoEncoder; g.VideoFrame = saved.VideoFrame; } };
}

test("the frame encoder stamps each frame at frame / fps, whatever the wall clock does", async () => {
  const m = mockWebCodecs((c) => c.startsWith("avc1"));
  try {
    const enc = await createMp4FrameEncoder({ width: 1280, height: 720, fps: 30, muxer: m.muxer });
    assert.equal(enc.codec, "avc1.42001f");
    for (let i = 0; i < 95; i++) {
      await enc.addFrame({});
      if (i === 10) await new Promise((r) => setTimeout(r, 30)); // a slow frame changes nothing
    }
    assert.equal(enc.frames, 95);
    const f = m.log.frames;
    f.forEach((frame, i) => {
      assert.equal(frame.timestamp, Math.round((i * 1_000_000) / 30));
      assert.equal(frame.alpha, "discard");
    });
    // Durations tile the timeline exactly: no drift from rounding 33333.3 us.
    for (let i = 0; i < f.length - 1; i++) assert.equal(f[i].timestamp + f[i].duration, f[i + 1].timestamp);
    assert.equal(f[90].timestamp, 3_000_000, "frame 90 at 30 fps is at exactly 3 s");
    // A keyframe first and then every 2 s.
    assert.deepEqual(f.map((x, i) => (x.keyFrame ? i : -1)).filter((i) => i >= 0), [0, 60]);
    const blob = await enc.finish();
    assert.equal(blob.type, 'video/mp4; codecs="avc1.42001f"');
    assert.equal(blob.size, 3);
    assert.ok(f.every((x) => x.closed), "every VideoFrame was closed");
    assert.ok(m.log.flushed && m.log.closed && m.log.finalized);
    assert.equal(m.log.chunks, 95);
    assert.deepEqual(m.log.muxerOptions.video, { codec: "avc", width: 1280, height: 720, frameRate: 30 });
    assert.equal(m.log.configured.framerate, 30);
    assert.equal(m.log.configured.bitrate, 8_000_000);
  } finally { m.restore(); }
});

test("the frame encoder picks a higher H.264 level for 1080p, then VP9, else fails clearly", async () => {
  let m = mockWebCodecs((c) => c === "avc1.640028" || c.startsWith("vp09"));
  try {
    const enc = await createMp4FrameEncoder({ width: 1920, height: 1080, fps: 60, muxer: m.muxer, bitrate: 1_000_000, keyframeInterval: 1 });
    assert.equal(enc.codec, "avc1.640028");
    assert.equal(m.log.configured.bitrate, 1_000_000);
    enc.abort();
    assert.ok(m.log.closed);
  } finally { m.restore(); }

  m = mockWebCodecs((c) => c.startsWith("vp09"));
  try {
    const enc = await createMp4FrameEncoder({ width: 640, height: 360, fps: 12, muxer: m.muxer });
    assert.equal(enc.codec, "vp09.00.10.08");
    assert.equal(m.log.muxerOptions.video.codec, "vp9");
    await enc.addFrame({});
    assert.equal((await enc.finish()).type, 'video/mp4; codecs="vp09.00.10.08"');
    assert.deepEqual(await pickMp4Codec(640, 360), MP4_CODEC_CANDIDATES[3]);
  } finally { m.restore(); }

  m = mockWebCodecs(() => false);
  try {
    await assert.rejects(createMp4FrameEncoder({ width: 640, height: 360, fps: 12, muxer: m.muxer }), /neither H\.264 nor VP9 at 640x360/);
  } finally { m.restore(); }
});

test("the frame encoder reports an encoder error, no frames, and a missing WebCodecs", async () => {
  const m = mockWebCodecs(() => true);
  try {
    const enc = await createMp4FrameEncoder({ width: 640, height: 360, fps: 12, muxer: m.muxer });
    m.log.failOnFrame = 1;
    await enc.addFrame({});
    await assert.rejects(enc.addFrame({}), /encoder broke/);
    await assert.rejects(enc.finish(), /encoder broke/);
    const empty = await createMp4FrameEncoder({ width: 640, height: 360, fps: 12, muxer: m.muxer });
    await assert.rejects(empty.finish(), /no frames were encoded/);
    await assert.rejects(createMp4FrameEncoder({ width: 640, height: 360, fps: 0, muxer: m.muxer }), /fps must be positive/);
  } finally { m.restore(); }
  await assert.rejects(createMp4FrameEncoder({ width: 640, height: 360, fps: 12 }), /WebCodecs .* is not available/);
});

// --- end to end, against a live headless Chrome -------------------------------

function ffprobe(file: string): { codec: string; frames: number; rate: string; duration: number } {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-count_frames",
    "-show_entries", "stream=codec_name,nb_read_frames,r_frame_rate,duration", "-of", "json", file,
  ], { encoding: "utf8" });
  const s = JSON.parse(out).streams[0];
  return { codec: s.codec_name, frames: Number(s.nb_read_frames), rate: s.r_frame_rate, duration: Number(s.duration) };
}

test("renderGL capture: 'webcodecs' writes one frame per scene frame at exactly fps", { timeout: 300_000 }, async (t) => {
  if (!(await probeCDP(CDP_URL))) {
    const reason = `no CDP endpoint reachable at ${CDP_URL}`;
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(reason);
    t.skip(reason);
    return;
  }
  try { execSync("ffprobe -version", { stdio: "ignore" }); } catch { t.skip("ffprobe is not on PATH"); return; }
  if (!existsSync(join(PROJECT_ROOT, "dist", "browser-three.js"))) {
    try { execSync("npm run build", { cwd: PROJECT_ROOT, stdio: "ignore", timeout: 180_000 }); } catch { /* checked below */ }
  }
  if (!existsSync(join(PROJECT_ROOT, "dist", "browser-three.js"))) { t.skip("dist/browser-three.js is missing and could not be built"); return; }

  const fixtureDir = mkdtempSync(join(PROJECT_ROOT, "test-gl-webcodecs-"));
  const sceneFile = join(fixtureDir, "scene.js");
  const fixtureRel = "/" + sceneFile.slice(PROJECT_ROOT.length + 1).replace(/\\/g, "/");
  // 0.5 s of animation and 0.5 s of waiting at 12 fps: 12 frames, 1 second.
  writeFileSync(sceneFile, `
    import { ThreeDScene, Sphere, FadeIn, BLUE, DEGREES } from "ecmanim/browser-three";
    export default class GLWebCodecsScene extends ThreeDScene {
      async construct() {
        this.setCameraOrientation({ phi: 65 * DEGREES, theta: -90 * DEGREES });
        const s = new Sphere({ radius: 1.2, fillColor: BLUE, strokeWidth: 0 });
        await this.play(new FadeIn(s), { runTime: 0.5 });
        await this.wait(0.5);
      }
    }
  `);
  const FPS = 12, FRAMES = 12;
  const run = (output: string, format: string) => renderGL({
    sceneModule: fixtureRel, root: PROJECT_ROOT, cdpUrl: CDP_URL, output, format,
    fps: FPS, pixelWidth: 320, pixelHeight: 180, capture: "webcodecs",
  });
  try {
    const outMp4 = join(fixtureDir, "out.mp4");
    const res = await run(outMp4, "mp4");
    assert.equal(res.renderer, "gl");
    assert.equal(res.capture, "webcodecs");
    assert.equal(res.format, "mp4");
    assert.ok(res.codec && /^(avc1|vp09)/.test(res.codec), `codec ${res.codec}`);
    assert.equal(res.transcoded, !res.codec!.startsWith("avc1"), "only a non-H.264 capture is re-encoded");
    assert.equal(statSync(outMp4).size, res.bytes);
    const mp4 = ffprobe(outMp4);
    assert.equal(mp4.codec, "h264", "format mp4 is H.264, as on the default path");
    assert.equal(mp4.frames, FRAMES, "one frame per scene frame");
    assert.equal(mp4.rate, `${FPS}/1`);
    assert.ok(Math.abs(mp4.duration - FRAMES / FPS) < 1e-3, `duration ${mp4.duration}`);

    const outWebm = join(fixtureDir, "out.webm");
    const res2 = await run(outWebm, "webm");
    assert.equal(res2.format, "webm");
    const webm = ffprobe(outWebm);
    assert.equal(webm.codec, "vp9");
    assert.equal(webm.frames, FRAMES);
    assert.equal(webm.rate, `${FPS}/1`);
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});
