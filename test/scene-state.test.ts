// scene.saveState() / scene.restoreState() (#159): ManimGL's SceneState.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { Scene } from "../src/scene/Scene.ts";
import { SceneState } from "../src/scene/scene_state.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { MovingCameraScene } from "../src/scene/moving_camera_scene.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Axes } from "../src/mobject/coordinate_systems.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { Mobject } from "../src/mobject/Mobject.ts";
import { Create, FadeOut } from "../src/animation/Animation.ts";
import { render } from "../src/node.ts";

const W = 160, H = 90;
function rig(SceneClass: any = Scene) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const scene = new SceneClass({ fps: 10, camera });
  const renderer = new CanvasRenderer(ctx as any, scene.camera);
  const frame = (): Buffer => {
    renderer.renderScene(scene.mobjects);
    return Buffer.from(ctx.getImageData(0, 0, W, H).data);
  };
  return { scene: scene as Scene, frame };
}

test("restoreState(): the scene renders the saved frame again, with the same mobject objects", async () => {
  const { scene, frame } = rig();
  const a = new Circle({ radius: 1, fillColor: "#58C4DD", fillOpacity: 1 }).shift([-2, 0, 0]);
  const b = new Square({ sideLength: 1, color: "#FF0000" });
  const dot = new Dot({ point: [2, 1, 0] });
  const group = new VGroup(b, dot);
  scene.add(a, group);
  await scene.wait(0.3);

  const state = scene.saveState();
  assert.ok(state instanceof SceneState);
  assert.equal(state.time, scene.time);
  const saved = frame();
  const order = [...scene.mobjects];
  const t0 = scene.time, f0 = scene.frameCount, p0 = scene.playCount, r0 = scene.playRecords.length;

  // Change everything: geometry, style, structure, draw order, clock.
  a.shift([3, 1, 0]).setFill("#00FF00", 0.5);
  dot.scale(4);
  const late = new Circle({ radius: 0.3, color: "#FFFF00" });
  group.add(late);
  group.remove(b);
  const extra = new Square({ sideLength: 3 });
  scene.add(extra);
  scene.bringToBack(group);
  await scene.play(new Create(new Circle({ radius: 2 })), { runTime: 0.4 });
  await scene.play(new FadeOut(a), { runTime: 0.2 });
  scene.addSound("x.wav");
  assert.notDeepEqual(frame(), saved);
  assert.ok(scene.time > t0);

  assert.equal(scene.restoreState(state), scene);
  assert.deepEqual(frame(), saved, "same pixels as when the state was saved");
  // Identity: the scene holds the original objects, also inside the group.
  assert.deepEqual(scene.mobjects, order);
  assert.deepEqual(group.submobjects, [b, dot]);
  assert.equal(scene.mobjects.includes(extra), false);
  // The clock is back, with the records made since.
  assert.equal(scene.time, t0);
  assert.equal(scene.frameCount, f0);
  assert.equal(scene.playCount, p0);
  assert.equal(scene.playRecords.length, r0);
  assert.equal(scene.sounds.length, 0);

  // The originals are live again: moving the child the scene code still holds changes the picture.
  dot.shift([-1, -1, 0]);
  assert.notDeepEqual(frame(), saved);
  // A state can be restored more than once, and restoring does not disturb the saved copy.
  scene.restoreState(state);
  assert.deepEqual(frame(), saved);
  a.shift([1, 0, 0]);
  scene.restoreState(); // defaults to the latest saveState()
  assert.deepEqual(frame(), saved);
});

test("restoreState(): re-running the same steps after a restore lands on the same times and frames", async () => {
  const { scene, frame } = rig();
  const c = new Circle({ radius: 1 });
  scene.add(c);
  await scene.wait(0.2);
  const state = scene.saveState();
  const cell = async () => {
    await scene.play(c.animate.shift([2, 0, 0]), { runTime: 0.5 });
    await scene.wait(0.3);
    return { time: scene.time, frames: scene.frameCount, plays: scene.playCount, picture: frame() };
  };
  const first = await cell();
  scene.restoreState(state);
  const second = await cell();
  assert.equal(second.time, first.time);
  assert.equal(second.frames, first.frames);
  assert.equal(second.plays, first.plays);
  assert.deepEqual(second.picture, first.picture);
  assert.deepEqual(scene.playRecords.map((r) => r.index), [0, 1, 2]);
});

test("restoreState(): updaters stay attached to the original mobjects", async () => {
  const { scene } = rig();
  const tracker = new ValueTracker(1);
  const dot = new Dot();
  dot.addUpdater((m: Mobject) => { m.moveTo([tracker.getValue(), 0, 0]); });
  scene.add(tracker, dot);
  await scene.wait(0.1);
  const state = scene.saveState();
  tracker.setValue(5);
  await scene.wait(0.1);
  assert.equal(dot.getCenter()[0], 5);
  scene.restoreState(state);
  assert.equal(tracker.getValue(), 1, "the tracker's value is back");
  assert.equal(dot.getCenter()[0], 1);
  assert.equal(dot.updaters.length, 1);
  tracker.setValue(3);
  await scene.wait(0.1);
  assert.equal(dot.getCenter()[0], 3, "the updater still drives the original dot");
});

test("restoreState(): properties that name a child still name the original child", () => {
  const { scene } = rig();
  const axes = new Axes({ xRange: [-2, 2, 1], yRange: [-2, 2, 1], xLength: 4, yLength: 4 });
  scene.add(axes);
  const xAxis = (axes as any).xAxis;
  assert.ok(axes.getFamily().includes(xAxis));
  const state = scene.saveState();
  const at = axes.getCenter();
  axes.shift([1, 1, 0]);
  scene.restoreState(state);
  assert.equal((axes as any).xAxis, xAxis);
  assert.ok(axes.getFamily().includes(xAxis));
  assert.deepEqual(axes.getCenter(), at);
});

test("restoreState(): the camera comes back (plain fields, 3D angles and a MovingCameraScene frame)", () => {
  const { scene } = rig();
  const cam = scene.camera!;
  const state = scene.saveState();
  cam.frameCenter = [3, 2, 0];
  cam.frameWidth *= 2;
  cam.zoom = 2.5;
  cam.rotation = 0.4;
  scene.restoreState(state);
  assert.deepEqual(cam.frameCenter, [0, 0, 0]);
  assert.equal(cam.frameWidth, (8 * W) / H);
  assert.equal(cam.zoom, undefined);
  assert.equal(cam.rotation, undefined);

  const cam3 = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1, theta: 0.5 });
  const s3 = new Scene({ camera: cam3 });
  const st3 = s3.saveState();
  cam3.phi = 0.2; cam3.theta = -1; cam3.gamma = 0.3; cam3.zoom = 3;
  s3.restoreState(st3);
  assert.deepEqual([cam3.phi, cam3.theta, cam3.gamma, cam3.zoom], [1, 0.5, 0, 1]);

  const moving = rig(MovingCameraScene).scene as any;
  const camFrame = moving.camera.frame;
  assert.ok(camFrame, "MovingCameraScene has a camera frame mobject");
  const w = camFrame.getWidth(), center = camFrame.getCenter();
  const stm = moving.saveState();
  camFrame.scale(0.5).shift([2, 1, 0]);
  moving.restoreState(stm);
  assert.equal(moving.camera.frame, camFrame, "the frame mobject is the same object");
  assert.ok(Math.abs(camFrame.getWidth() - w) < 1e-9);
  assert.deepEqual(camFrame.getCenter(), center);
});

test("saveState() does not use up mobject ids, and foreground mobjects keep their place", () => {
  const { scene } = rig();
  const fg = new Dot();
  scene.add(new Circle(), new VGroup(new Square(), new Square()));
  scene.addForegroundMobject(fg);
  const before = new Mobject().id;
  const state = scene.saveState();
  scene.restoreState(state);
  assert.equal(new Mobject().id, before + 1, "neither saving nor restoring consumed an id");
  scene.removeForegroundMobject(fg);
  scene.add(new Square());
  assert.notEqual(scene.mobjects.at(-1), fg);
  scene.restoreState(state);
  scene.add(new Square());
  assert.equal(scene.mobjects.at(-1), fg, "the foreground list was restored");
});

test("restoreState(): errors", () => {
  const { scene } = rig();
  assert.throws(() => scene.restoreState(), /no saved state; call scene\.saveState\(\) first/);
  assert.throws(() => scene.restoreState({} as any), /expected a state returned by scene\.saveState\(\)/);
});

test("restoreState() throws while a render is writing frames; saveState() and a plain render are unaffected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-scene-state-"));
  try {
    let seen: boolean | null = null;
    await assert.rejects(
      render(async (s: any) => {
        s.add(new Circle());
        const state = s.saveState(); // saving is allowed
        seen = s.writingFrames;
        await s.wait(0.2);
        s.restoreState(state);
      }, { output: join(dir, "a.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false }),
      /restoreState\(\): this scene's frames are being written to an output/,
    );
    assert.equal(seen, true);
    assert.equal(new Scene().writingFrames, false, "off by default");
    // The refusal ends with the render, also for a scene instance used again.
    const scene = new Scene({ construct: async (sc: any) => { await sc.wait(0.2); } } as any);
    await render(scene, { output: join(dir, "b.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 5, verbose: false });
    assert.equal(scene.writingFrames, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
