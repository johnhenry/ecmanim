// MediaLayer: a generated image or video clip as a timed layer on the scene
// clock. Its frame at time t depends only on t, so seeking matches playback,
// and the timeline records it as a `media` layer with source and provenance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Scene } from "../src/scene/Scene.ts";
import { Square } from "../src/mobject/geometry.ts";
import { MediaLayer } from "../src/mobject/media_layer.ts";
import { render, createFrameSeeker, loadMedia, hashFile } from "../src/node.ts";
import { recordTimeline } from "../src/timeline/recorder.ts";
import { validateTimeline } from "../src/timeline/validate.ts";

const FPS = 10;
const OPTS = { quality: "low" as const, fps: FPS, pixelWidth: 160, pixelHeight: 90, verbose: false };

// A 2-second, 10 fps clip whose frame k is a solid colour with red = 10 * k.
const COLORS = Array.from({ length: 20 }, (_, k) => [10 * k, 200, 80]);
function fakeProvider() {
  const frames = COLORS.map(([r, g, b]) => {
    const c = createCanvas(32, 18);
    const ctx = c.getContext("2d");
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 32, 18);
    return c;
  });
  return {
    duration: 2, width: 32, height: 18, fps: 10,
    frameAt: (t: number) => frames[Math.max(0, Math.min(frames.length - 1, Math.round(t * 10)))],
  };
}

class ClipOnBeat extends Scene {
  constructor(config: any = {}) {
    super({ ...config, markers: { beats: [0.5, 1, 1.5, 2] } });
  }
  async construct() {
    const clip = new MediaLayer(fakeProvider(), {
      at: "beat:2", in: 0.5, rate: 2, height: 8,
      source: { uri: "gen/clip.mp4", provenance: { generator: "test", prompt: "solid colours", seed: 3 } },
    });
    clip.name = "clip";
    this.add(clip);
    const sq = new Square({ sideLength: 1, color: "#FFFFFF", fillOpacity: 1 }).shift([5, 3, 0]);
    this.add(sq);
    await this.play(sq.animate.shift([-1, 0, 0]), { runTime: 0.5 });
    await this.wait(1.5);
  }
}

const centerPixel = async (file: string) => {
  const img = await loadImage(readFileSync(file));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return Array.from(ctx.getImageData(img.width / 2, img.height / 2, 1, 1).data.slice(0, 3));
};

test("MediaLayer: source time is a pure function of scene time", () => {
  const m = new MediaLayer(fakeProvider(), { at: 1, in: 0.5, out: 1.5, rate: 2 });
  assert.equal(m.sourceTimeAtSceneTime(0.9, 1, null), null);
  assert.equal(m.sourceTimeAtSceneTime(1, 1, null), 0.5);
  assert.equal(m.sourceTimeAtSceneTime(1.25, 1, null), 1);
  assert.equal(m.sourceTimeAtSceneTime(3, 1, null), 1.5, "holds the out-point");
  m.afterEnd = "hide";
  assert.equal(m.sourceTimeAtSceneTime(3, 1, null), null);
  m.loop = true;
  assert.ok(Math.abs(m.sourceTimeAtSceneTime(1.75, 1, null)! - 1) < 1e-9, "loops [in, out)");
  assert.equal(m.sourceTimeAtSceneTime(2, 1, 1.5), null, "until hides it");
  const still = new MediaLayer(createCanvas(4, 4), { at: 2 });
  assert.equal(still.provider, null);
  assert.equal(still.sourceTimeAtSceneTime(5, 2, null), 0);
  assert.throws(() => new MediaLayer(fakeProvider(), { at: "beat:1" }).startTime(), /needs a scene/);
});

test("MediaLayer: frames follow the marker and seeking matches playback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-media-"));
  try {
    const res: any = await render(ClipOnBeat, { ...OPTS, format: "png-sequence", output: join(dir, "clip.mp4") });
    const files = readdirSync(res.output).filter((f) => f.endsWith(".png")).sort();
    assert.equal(files.length, 20);
    // Frame i shows scene time (i + 1) / fps. beat:2 is t = 1.
    for (let i = 0; i < files.length; i++) {
      const t = (i + 1) / FPS;
      const px = await centerPixel(join(res.output, files[i]));
      if (t < 1 - 1e-9) {
        assert.deepEqual(px, [0, 0, 0], `frame ${i} (t=${t}) should be before the clip`);
      } else {
        const k = Math.min(19, Math.round((0.5 + (t - 1) * 2) * 10));
        assert.deepEqual(px, COLORS[k], `frame ${i} (t=${t}) should show source frame ${k}`);
      }
    }
    const seeker = await createFrameSeeker(ClipOnBeat, OPTS);
    const order = [...files.keys()].sort((a, b) => ((a * 7) % 20) - ((b * 7) % 20));
    for (const i of order) {
      const png = await seeker.renderFrame(i);
      assert.ok(png.equals(readFileSync(join(res.output, files[i]))), `seeked frame ${i} differs`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MediaLayer: recorded as a media layer that validates", async () => {
  const scene = new ClipOnBeat({ fps: FPS });
  const rec = recordTimeline(scene);
  scene.frameHandler = async () => {};
  await scene.construct();
  const doc = rec.build();
  assert.deepEqual(validateTimeline(doc).errors, []);
  const layer = doc.layers.find((l) => l.id === "clip")!;
  assert.equal(layer.type, "media");
  assert.equal(layer.source.uri, "gen/clip.mp4");
  assert.equal(layer.source.kind, "video");
  assert.equal(layer.source.start, "beat:2");
  assert.equal(layer.source.in, 0.5);
  assert.equal(layer.source.rate, 2);
  assert.equal(layer.source.provenance.prompt, "solid colours");
  assert.ok((layer.timeRange[0] as number) >= 1 - 1e-9, `starts on beat:2, got ${layer.timeRange[0]}`);
  const st = layer.tracks.sourceTime;
  assert.ok(st, "has a sourceTime track");
  assert.equal(st.keys[0].v, 0.5);
});

test("loadMedia: hashes the file and records provenance (image and video)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-loadmedia-"));
  try {
    const c = createCanvas(40, 20);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ff8800";
    ctx.fillRect(0, 0, 40, 20);
    const png = join(dir, "still.png");
    writeFileSync(png, c.toBuffer("image/png"));
    const expected = "sha256:" + createHash("sha256").update(readFileSync(png)).digest("hex");
    assert.equal(hashFile(png), expected);
    const still = await loadMedia(png, { at: 0.5, provenance: { model: "img-1", seed: 9 } });
    assert.equal(still.source.hash, expected);
    assert.equal(still.source.kind, "image");
    assert.equal(still.source.provenance!.seed, 9);
    assert.equal(still.provider, null);
    await assert.rejects(loadMedia(join(dir, "x.unknown")), /pass \{ kind \}/);

    const mp4 = join(dir, "clip.mp4");
    const ff = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=64x36:rate=10:duration=1", "-pix_fmt", "yuv420p", mp4], { encoding: "utf8" });
    assert.equal(ff.status, 0, ff.stderr);
    const clip = await loadMedia(mp4, { fps: 10, cacheDir: join(dir, "cache"), at: "cue:go" });
    assert.equal(clip.source.kind, "video");
    assert.match(clip.source.hash!, /^sha256:[0-9a-f]{64}$/);
    assert.ok(clip.provider && Math.abs(clip.provider.duration - 1) < 0.15);
    assert.equal(clip.timelineSource().start, "cue:go");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Regression: a media layer that is off screen when a segment starts must not
// get a start key there (it used to be keyed from whatever state the layer
// last had -- stale when the same layer was rendered before).
test("MediaLayer: no timeline keys before the layer comes on screen", async () => {
  const clip = new MediaLayer(fakeProvider(), { at: "beat:2", in: 0.5, height: 8 });
  clip.name = "clip";
  const make = () => {
    const scene = new Scene({ fps: FPS, markers: { beats: [0.5, 1] } });
    scene.frameHandler = async () => {};
    return scene;
  };
  const run = async () => {
    const scene = make();
    const rec = recordTimeline(scene);
    scene.add(clip);
    await scene.wait(2);
    return rec.build().layers.find((l) => l.id === "clip")!;
  };
  await run(); // leaves the layer showing source time 1.5
  const layer = await run();
  assert.equal(layer.timeRange[0], 1);
  for (const [name, track] of Object.entries(layer.tracks)) {
    assert.ok(track.keys[0].t >= 1 - 1e-9, `${name} keyed at ${track.keys[0].t}, before the layer is on screen`);
  }
  assert.equal(layer.tracks.sourceTime.keys[0].v, 0.5);
});
