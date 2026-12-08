// Seek determinism: the frame at time t, reached by seeking, is byte-identical
// to the same frame reached by playing the scene through with render().
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Scene } from "../src/scene/Scene.ts";
import { ThreeDScene } from "../src/scene/three_d.ts";
import { Cube } from "../src/mobject/surface.ts";
import { MovingCameraScene } from "../src/scene/moving_camera_scene.ts";
import { ZoomedScene } from "../src/scene/zoomed_scene.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { FadeIn, Create } from "../src/animation/Animation.ts";
import { Rotate } from "../src/animation/extra.ts";
import { recordScene, snapshotSceneAt, frameIndexAtTime } from "../src/scene/seek.ts";
import { render, createFrameSeeker, renderFrameAt } from "../src/node.ts";

const FPS = 10;
const OPTS = { quality: "low" as const, fps: FPS, pixelWidth: 320, pixelHeight: 180, verbose: false };

// play(), wait() with an updater, a background task and text: the kinds of
// state that change between frames.
class Busy extends Scene {
  async construct() {
    const sq = new Square({ sideLength: 2, color: "#58C4DD", fillOpacity: 0.5 });
    const dot = new Dot({ point: [-3, 0, 0], color: "#FC6255" });
    let clock = 0;
    dot.addUpdater((m: any, dt: number) => { clock += dt; m.moveTo([-3 + clock, Math.sin(clock * 3), 0]); });
    this.add(dot);
    await this.play(new Create(sq), { runTime: 0.8 });
    const label = new Text("seek", { fontSize: 0.6, point: [0, 2, 0] });
    await this.play(new FadeIn(label), new Rotate(sq, Math.PI / 3), { runTime: 1 });
    const task = this.spawn(function* () { yield new Rotate(sq, Math.PI, { runTime: 2 }); });
    await this.wait(0.7);
    task.cancel();
    await this.play(sq.animate.shift([2, 0, 0]).setColor("#83C167"), { runTime: 0.5 });
    await this.wait(0.3);
  }
}

class PanCamera extends MovingCameraScene {
  async construct() {
    this.add(new Circle({ radius: 1, color: "#FFFF00" }));
    this.add(new Square({ sideLength: 1, color: "#FC6255" }).shift([3, 1, 0]));
    await this.play(this.camera.frame.animate.shift([2, 0.5, 0]).scale(0.6), { runTime: 1 });
    await this.wait(0.2);
  }
}

class Orbit3D extends ThreeDScene {
  async construct() {
    this.setCameraOrientation({ phi: 1.1, theta: -0.8 });
    this.add(new Cube({ sideLength: 1.5 }));
    this.beginAmbientCameraRotation({ rate: 0.4 });
    await this.wait(0.6);
    await this.moveCamera({ phi: 0.6, theta: 0.3 }, { runTime: 0.6 });
  }
}

// The zoomed display redraws the region under the zoomed camera's frame,
// which moves: a seeked frame must use the frame where it was then.
class ZoomPan extends ZoomedScene {
  constructor(config: any = {}) { super({ zoomFactor: 0.3, zoomedDisplayHeight: 1.5, zoomedDisplayWidth: 3, ...config }); }
  async construct() {
    this.add(new Square({ sideLength: 3, color: "#58C4DD", fillOpacity: 0.6 }), new Dot({ point: [1, 1, 0], color: "#FC6255" }));
    await this.activateZooming();
    this.zoomedDisplay.shift([3, -2, 0]);
    await this.play(this.zoomedCamera.frame.animate.shift([1.5, 1, 0]), { runTime: 0.6 });
    await this.wait(0.2);
  }
}

async function renderedFrames(sceneClass: any): Promise<Buffer[]> {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-seek-"));
  try {
    const res: any = await render(sceneClass, { ...OPTS, output: join(dir, "out.png"), format: "png-sequence" });
    const files = readdirSync(res.output).filter((f) => f.endsWith(".png")).sort();
    return files.map((f) => readFileSync(join(res.output, f)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, sceneClass] of [["play/wait/updater/task/text", Busy], ["moving camera", PanCamera], ["zoomed scene", ZoomPan], ["3D camera", Orbit3D]] as const) {
  test(`seek: every seeked frame equals the played-through frame (${name})`, async () => {
    const played = await renderedFrames(sceneClass);
    const seeker = await createFrameSeeker(sceneClass, OPTS);
    assert.equal(seeker.frameCount, played.length);
    // Visit frames out of order: the result must not depend on what was drawn before.
    const order = played.map((_, i) => i).reverse();
    for (let k = 0; k < order.length; k += 2) order.push(order.splice(k, 1)[0]);
    for (const i of order) {
      const buf = await seeker.renderFrame(i);
      assert.ok(buf.equals(played[i]), `frame ${i} differs`);
    }
    // Seeking by time lands on the frame whose clock time is the last at or before t.
    for (const i of [0, 3, Math.floor(played.length / 2), played.length - 1]) {
      const t = seeker.recording.frameTimes[i];
      assert.equal(seeker.frameIndexAt(t), i);
      assert.ok((await seeker.renderAt(t + 0.25 / FPS)).equals(played[i]));
    }
  });
}

test("seek: renderFrameAt stops early and matches the played-through frame", async () => {
  const played = await renderedFrames(Busy);
  const rec = await recordScene(Busy, { fps: FPS, keep: [] });
  for (const i of [0, 5, 12, played.length - 1]) {
    const t = rec.frameTimes[i];
    const r = await renderFrameAt(Busy, t, OPTS);
    assert.equal(r.frame, i);
    assert.ok(r.buffer.equals(played[i]), `renderFrameAt frame ${i} differs`);
  }
  // Before the first frame clamps to frame 0; past the end clamps to the last.
  assert.equal((await renderFrameAt(Busy, -1, OPTS)).frame, 0);
  const last = await renderFrameAt(Busy, 999, OPTS);
  assert.equal(last.frame, played.length - 1);
  assert.ok(last.buffer.equals(played[played.length - 1]));
});

test("seek: recordScene keeps only requested frames and can stop early", async () => {
  const full = await recordScene(Busy, { fps: FPS, keep: [] });
  const n = full.frameCount;
  assert.ok(n > 20);
  const part = await recordScene(Busy, { fps: FPS, keep: [2, 7] });
  assert.ok(part.stoppedEarly);
  assert.equal(part.frameCount, 8);
  assert.ok(part.snapshot(2) && part.snapshot(7));
  assert.equal(part.snapshot(3), undefined);
  // Snapshots are frozen: later frames don't change them.
  const s2 = part.snapshot(2)!;
  const all = await recordScene(Busy, { fps: FPS });
  assert.deepEqual(s2.mobjects.map((m) => m.points), all.snapshot(2)!.mobjects.map((m) => m.points));
  assert.notDeepEqual(all.snapshot(2)!.mobjects[0].points, all.snapshot(20)!.mobjects[0].points);
  const one = await snapshotSceneAt(Busy, full.frameTimes[9], { fps: FPS });
  assert.equal(one.frame, 9);
});

test("seek: frameIndexAtTime clamps and binary-searches", () => {
  const times = [0.1, 0.2, 0.3, 0.4];
  assert.equal(frameIndexAtTime(times, 0), 0);
  assert.equal(frameIndexAtTime(times, 0.2), 1);
  assert.equal(frameIndexAtTime(times, 0.29), 1);
  assert.equal(frameIndexAtTime(times, 10), 3);
  assert.equal(frameIndexAtTime([], 1), -1);
});

test("seek: attaching an observer leaves rendered output byte-identical", async () => {
  const plain = await renderedFrames(Busy);
  class Observed extends Busy {
    constructor(cfg: any) { super(cfg); this.observe({ frame() {}, segmentStart() {}, segmentEnd() {} }); }
  }
  const observed = await renderedFrames(Observed);
  assert.equal(observed.length, plain.length);
  observed.forEach((b, i) => assert.ok(b.equals(plain[i]), `frame ${i}`));
});

test("seek: observer sees every segment and frame with the scene clock", async () => {
  const segs: any[] = [];
  const frames: number[] = [];
  const s = new Scene({ fps: FPS });
  s.observe({ segmentStart: (i) => segs.push([i.kind, +i.time.toFixed(6), i.runTime]), frame: (f) => frames.push(f.frame) });
  await s.play(new FadeIn(new Circle()), { runTime: 0.5 });
  await s.wait(0.3);
  assert.deepEqual(segs, [["play", 0, 0.5], ["wait", 0.5, 0.3]]);
  assert.deepEqual(frames, [0, 1, 2, 3, 4, 5, 6, 7]);
});

// Regression: a scene that never plays or waits still renders one frame (its
// final state) in render(); the seeker used to report 0 frames and throw.
test("seek: a scene with no play()/wait() seeks to its one rendered frame", async () => {
  class Still extends Scene {
    async construct() {
      this.add(new Square({ sideLength: 2, color: "#58C4DD", fillOpacity: 0.5 }), new Dot({ point: [1, 1, 0] }));
    }
  }
  const played = await renderedFrames(Still);
  assert.equal(played.length, 1);
  const seeker = await createFrameSeeker(Still, OPTS);
  assert.equal(seeker.frameCount, 1);
  assert.ok((await seeker.renderAt(0)).equals(played[0]));
  assert.ok((await seeker.renderAt(5)).equals(played[0]));
  const one = await renderFrameAt(Still, 2, OPTS);
  assert.equal(one.frame, 0);
  assert.ok(one.buffer.equals(played[0]));
});
