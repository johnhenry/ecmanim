// #183: `frameRounding: "grid"`, the default, keeps the video on the scene clock, and
// `fixedStep` makes physics independent of the frame rate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Scene, ThreeDScene, Dot, Square, ValueTracker, SimpleEngine, Pendulum,
  withConfig, render, renderParallel, recordScene, createFrameSeeker, snapshotSceneAt,
} from "../src/node.ts";
import { Player } from "../src/player.ts";
import { fixedStepper } from "../src/physics/rigid.ts";
import { Rapier2DEngine } from "../src/physics/rapier2d.ts";
import { unevenScene } from "./fixtures/frame-rounding-scene.ts";

type Rounding = "segment" | "grid";
const OPTS = { quality: "low" as const, fps: 10, pixelWidth: 160, pixelHeight: 90, verbose: false };

// Lengths that round badly at every frame rate, and some that do not reach a frame.
async function build(s: Scene) {
  const d = new Dot();
  s.add(d);
  for (let i = 0; i < 40; i++) await s.play(d.animate.shift([0.01, 0, 0]), { runTime: 0.37 });
  for (let i = 0; i < 40; i++) { await s.wait(0.1); await s.wait(1 / 3); await s.wait(0.011); }
}
const run = async (fps: number, frameRounding: Rounding | undefined, body: (s: any) => Promise<void>, cls: any = Scene) => {
  const frames: number[] = [];
  const s = new cls({ fps, frameRounding, frameHandler: async (_m: any, n: number, t: number) => { frames.push(t); void n; } });
  await body(s);
  return { s, frames };
};

for (const fps of [15, 24, 30, 60]) {
  test(`grid: the video is within half a frame of the clock after every segment, at ${fps} fps`, async () => {
    const { s, frames } = await run(fps, "grid", async (scene) => {
      const wait = scene.wait.bind(scene);
      scene.wait = async (...a: any[]) => {
        await wait(...a);
        assert.ok(Math.abs(scene.frameCount / fps - scene.time) <= 0.5 / fps + 1e-6, `${scene.frameCount} at ${scene.time}`);
        return scene;
      };
      await build(scene);
    });
    assert.equal(frames.length, s.frameCount);
    assert.equal(s.frameCount, Math.round(s.time * fps));
    const old = await run(fps, "segment", build);
    assert.ok(Math.abs(old.s.time - s.time) < 1e-6);
    assert.ok(Math.abs(old.s.frameCount - s.time * fps) > 1, `segment rounding drifts at ${fps} fps`);
  });
}

test('the default is the frame grid; "segment" has the frame counts of 0.20', async () => {
  const now = await run(10, undefined, build), grid = await run(10, "grid", build);
  assert.equal(now.s.frameRounding, "grid");
  assert.deepEqual(now.frames, grid.frames);
  const { s } = await run(10, "segment", build);
  assert.equal(s.frameCount, 40 * 4 + 40 * (1 + 3 + 1));
  assert.throws(() => new Scene({ frameRounding: "clock" as any }), /frameRounding must be/);
});

test("the config key frame_rounding sets the default; the scene's own option wins", () => {
  withConfig({ frame_rounding: "segment" }, () => {
    assert.equal(new Scene().frameRounding, "segment");
    assert.equal(new Scene({ frameRounding: "grid" }).frameRounding, "grid");
  });
  withConfig({ frameRounding: "segment" } as any, () => assert.equal(new Scene().frameRounding, "segment"));
  assert.equal(new Scene().frameRounding, "grid");
});

test("lengths that fit the frame grid give the same frames and cache keys in both modes", async () => {
  const body = async (s: any) => {
    const d = new Dot();
    s.add(d);
    await s.play(d.animate.shift([1, 0, 0]), { runTime: 0.5 });
    await s.wait(0.2);
    await s.play(d.animate.shift([1, 0, 0]), { runTime: 1.1 });
  };
  const a = await run(10, "segment", body), b = await run(10, "grid", body);
  assert.deepEqual(a.frames, b.frames);
  assert.deepEqual(a.s.playRecords, b.s.playRecords);
});

test("grid: a segment too short for a frame still runs its animation, updaters and clock", async () => {
  const { s, frames } = await run(10, "grid", async (scene) => {
    const d = new Dot(), t = new ValueTracker(0);
    let seen = 0;
    d.addUpdater((_m: any, dt: number) => { seen += dt; });
    scene.add(d, t);
    await scene.play(t.animate.setValue(5), { runTime: 0.03 });
    assert.equal(t.getValue(), 5);
    await scene.wait(0.01);
    assert.ok(Math.abs(seen - 0.04) < 1e-9, String(seen));
    assert.equal(scene.frameCount, 0);
    await scene.wait(0.06);
  });
  assert.equal(frames.length, 1);
  assert.ok(Math.abs(s.time - 0.1) < 1e-9);
  // A frame drawn by hand is one the next segment does not draw.
  const manual = await run(10, "grid", async (scene) => { await scene.wait(0); await scene.emitFrame(); await scene.wait(0.5); });
  assert.equal(manual.frames.length, 5);
  // Ends on a frame anyway when the condition could only be checked there.
  const until = await run(10, "grid", async (scene) => { await scene.wait(0.01, { stopCondition: () => true }); });
  assert.equal(until.frames.length, 1);
});

test("grid: moveCamera counts like play, also when it is too short for a frame", async () => {
  const { s } = await run(10, "grid", async (scene) => {
    for (let i = 1; i <= 9; i++) await scene.moveCamera({ phi: i / 10, runTime: 0.037 });
    assert.ok(Math.abs(scene.camera.phi - 0.9) < 1e-9);
  }, ThreeDScene);
  assert.equal(s.frameCount, Math.round(s.time * 10));
});

test("segments of one picture and length but another frame count do not share a cached partial", async () => {
  const hashes = async (frameRounding: Rounding) => {
    const { s } = await run(10, frameRounding, async (scene) => {
      const sq = new Square();
      scene.add(sq);
      for (let i = 0; i < 4; i++) await scene.wait(0.16);
    });
    return s.playRecords.map((r: any) => [r.endFrame - r.startFrame, r.hash]);
  };
  const seg = await hashes("segment"), grid = await hashes("grid");
  assert.deepEqual(seg.map((r: any) => r[0]), [2, 2, 2, 2]);
  assert.deepEqual(grid.map((r: any) => r[0]), [2, 1, 2, 1]);
  assert.equal(new Set(seg.map((r: any) => r[1])).size, 1);
  assert.equal(grid[0][1], seg[0][1]);
  assert.notEqual(grid[1][1], grid[0][1]);
  assert.equal(grid[1][1], grid[3][1]);
});

const videoFrames = (path: string) => Number(execFileSync("ffprobe",
  ["-v", "error", "-count_frames", "-select_streams", "v", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path]).toString().trim());
const SCENE_MODULE = fileURLToPath(new URL("./fixtures/frame-rounding-scene.ts", import.meta.url));
const frameFiles = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".png")).sort().map((f) => readFileSync(join(dir, f)));

test("grid: render, a cached render, the recorder and the seeker give the same frames", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-grid-"));
  try {
    await withConfig({ frame_rounding: "grid" }, async () => {
      const total = Math.round(6 * 0.34 * 10);
      const plain: any = await render(unevenScene, { ...OPTS, output: join(dir, "a.png"), format: "png-sequence" });
      const frames = frameFiles(plain.output);
      assert.equal(frames.length, total);
      const rec = await recordScene(unevenScene, { fps: 10 });
      assert.equal(rec.frameTimes.length, total);
      const seeker = await createFrameSeeker(unevenScene, OPTS);
      for (const i of [total - 1, 0, 7, 3]) assert.ok((await seeker.renderFrame(i)).equals(frames[i]), `frame ${i}`);
      const at = await snapshotSceneAt(unevenScene, rec.frameTimes[9], { fps: 10 });
      assert.equal(at.frame, 9);
      const cache = { ...OPTS, caching: true, mediaDir: join(dir, "media") };
      const first: any = await render(unevenScene, { ...cache, output: join(dir, "b.mp4") });
      const again: any = await render(unevenScene, { ...cache, output: join(dir, "c.mp4") });
      assert.equal(first.frames, total);
      assert.equal(again.frames, 0, "nothing was drawn again");
      assert.equal(videoFrames(join(dir, "c.mp4")), total);
      assert.ok(readFileSync(join(dir, "b.mp4")).equals(readFileSync(join(dir, "c.mp4"))));
      const workers: any = await renderParallel(SCENE_MODULE, "unevenScene", { ...OPTS, workers: 2, output: join(dir, "d.mp4") });
      assert.equal(workers.workers, 2);
      assert.equal(videoFrames(workers.outPath), total);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grid: a scene shorter than half a frame is one frame, everywhere", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-grid-short-"));
  const short = async (s: any) => { s.frameRounding = "grid"; s.add(new Dot()); await s.wait(0.01); await s.wait(0.01); };
  try {
    const player = new Player({ fps: 10, pixelWidth: 16, pixelHeight: 16 });
    await player.record(short);
    assert.equal(player.frames.length, 1);
    assert.equal((await recordScene(short, { fps: 10 })).frameCount, 1);
    for (const [i, caching] of [true, true, false].entries()) {
      const out = join(dir, `${i}.mp4`);
      await render(short, { ...OPTS, disableCaching: !caching, output: out } as any);
      assert.equal(videoFrames(out), 1);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- physics ---------------------------------------------------------------

// The value of `read()` at 1 s and 2 s of a scene at `fps`.
async function sample(fps: number, setup: (s: Scene) => () => number): Promise<number[]> {
  const s = new Scene({ fps });
  const read = setup(s);
  await s.wait(1);
  const one = read();
  await s.wait(1);
  return [one, read()];
}

test("fixedStep: a bouncing body and a pendulum move alike at every fps", async () => {
  const ball = (fixedStep?: number) => (s: Scene) => {
    const d = new Dot({ point: [0, 3, 0] });
    s.add(d);
    const e = new SimpleEngine({ floor: -2, fixedStep });
    e.addBody(d, { velocity: [1, 0, 0] });
    e.attach(s);
    return () => d.getCenter()[1];
  };
  const swing = (fixedStep?: number) => (s: Scene) => {
    const p = new Pendulum({ initialAngle: 1, fixedStep });
    s.add(p);
    return () => p.theta;
  };
  for (const make of [ball, swing]) {
    const want = await sample(24, make(1 / 240));
    for (const fps of [15, 30, 60, 120]) {
      const got = await sample(fps, make(1 / 240));
      got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${fps} fps: ${v} vs ${want[i]}`));
    }
  }
  const [, a] = await sample(15, ball()), [, b] = await sample(60, ball());
  assert.ok(Math.abs(a - b) > 1e-3, "without it the frame rate shows");
});

test("fixedStep: Rapier bodies too", async (t) => {
  let RAPIER: any;
  try { RAPIER = await import("@dimforge/rapier2d-compat"); } catch { t.skip("@dimforge/rapier2d-compat is not installed"); return; }
  void RAPIER;
  const at = async (fps: number) => {
    const s = new Scene({ fps });
    const d = new Dot({ point: [0, 3, 0] });
    s.add(d);
    const e = await Rapier2DEngine.create({ floor: -2, fixedStep: 1 / 120 });
    e.addBody(d);
    e.attach(s);
    await s.wait(1.5);
    return d.getCenter()[1];
  };
  assert.equal(await at(30), await at(60));
});

test("fixedStepper: exact steps, the rest carried over, plain dt without a step", () => {
  const seen: number[] = [];
  const plain = fixedStepper((dt) => seen.push(dt));
  plain(0.3); plain(0.05);
  assert.deepEqual(seen, [0.3, 0.05]);
  seen.length = 0;
  const f = fixedStepper((dt) => seen.push(dt), 1 / 30);
  for (let i = 0; i < 60; i++) f(1 / 60);
  assert.equal(seen.length, 30);
  assert.ok(seen.every((v) => v === 1 / 30));
  assert.throws(() => fixedStepper(() => {}, 0), /fixedStep/);
});

// The downstream check asked for in #183: a pure function of absolute time
// gives one value however that time is reached.
test("grid: equal absolute times give equal samples after seek, reverse, repeats and restarts", async () => {
  const key = (t: number) => Math.round(t * 1e6);
  const signal = (t: number) => Math.sin(3 * t) + 0.1 * t;
  class Sampled extends Scene {
    async construct() {
      const d = new Dot();
      d.addUpdater((m: any) => m.moveTo([signal(this.time), 0, 0]));
      this.add(d);
      for (let i = 0; i < 8; i++) { await this.wait(0.16); await this.play(new ValueTracker(0).animate.setValue(1), { runTime: 0.07 }); }
    }
  }
  await withConfig({ frame_rounding: "grid" }, async () => {
    const x = (snap: any) => snap.mobjects[0].getCenter()[0];
    const { frameTimes } = await recordScene(Sampled, { fps: 10 });
    const first = new Map<number, number>();
    for (const t of frameTimes) first.set(key(t), x(await snapshotSceneAt(Sampled, t, { fps: 10 })));
    for (const t of [...frameTimes].reverse()) assert.equal(x(await snapshotSceneAt(Sampled, t, { fps: 10 })), first.get(key(t)));
    for (let i = 0; i < 3; i++) assert.equal(x(await snapshotSceneAt(Sampled, frameTimes[5], { fps: 10 })), first.get(key(frameTimes[5])));
    const again = await recordScene(Sampled, { fps: 10 });
    assert.deepEqual(again.frameTimes, frameTimes);
  });
});
