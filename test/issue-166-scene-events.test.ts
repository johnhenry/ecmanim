// #166 steps 1 and 2: the listener registry on Scene (DOM-style event names,
// nothing emitted in Node renders) and the pixel -> scene inverse on cameras.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Scene } from "../src/scene/Scene.ts";
import type { SceneEvent } from "../src/scene/Scene.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { MappingCamera } from "../src/camera/mapping_camera.ts";
import { CameraShake } from "../src/camera/camera_effects.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { Create } from "../src/animation/Animation.ts";
import * as V from "../src/core/math/vector.ts";

test("on() delivers events of its type, in order, with type, time and scene filled in", () => {
  const scene = new Scene();
  const seen: string[] = [];
  let event: SceneEvent | undefined;
  scene.on("pointerdown", (e) => { seen.push("a"); event = e; });
  scene.on("pointerdown", () => { seen.push("b"); });
  scene.on("keydown", () => { seen.push("key"); });
  assert.equal(scene._emit("pointerdown", { point: [1, 2, 0], pixel: [10, 20], button: 0 }), true);
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(event!.type, "pointerdown");
  assert.equal(event!.scene, scene);
  assert.equal(event!.time, 0);
  assert.deepEqual(event!.point, [1, 2, 0]);
  assert.deepEqual(event!.pixel, [10, 20]);
  assert.equal(event!.button, 0);
  scene._emit("keydown", { key: "a" });
  assert.deepEqual(seen, ["a", "b", "key"]);
});

test("emitting with no listeners does nothing and returns false", () => {
  const scene = new Scene();
  assert.equal(scene._emit("pointermove", { point: [0, 0, 0] }), false);
  assert.equal(scene.listenerCount("pointermove"), 0);
});

test("on() returns an unsubscribe function; off() removes one or all", () => {
  const scene = new Scene();
  let a = 0, b = 0, c = 0;
  const ha = () => { a++; };
  const hb = () => { b++; };
  const unsubscribe = scene.on("keydown", ha);
  scene.on("keydown", hb);
  scene.on("keyup", () => { c++; });
  assert.equal(scene.listenerCount("keydown"), 2);
  unsubscribe();
  unsubscribe(); // twice is harmless
  scene._emit("keydown");
  assert.deepEqual([a, b], [0, 1]);
  assert.equal(scene.off("keydown", hb), scene, "off() chains");
  scene.off("keydown", hb); // not there: no error
  assert.equal(scene._emit("keydown"), false);
  scene.on("keydown", ha);
  scene.on("keydown", hb);
  scene.off("keydown");
  assert.equal(scene.listenerCount("keydown"), 0);
  scene._emit("keyup");
  assert.equal(c, 1, "other types are untouched");
  assert.throws(() => scene.on("keydown", undefined as any), /handler must be a function/);
});

test("a listener may remove itself or add another during an emit", () => {
  const scene = new Scene();
  const seen: string[] = [];
  const once = () => { seen.push("once"); scene.off("wheel", once); scene.on("wheel", () => seen.push("late")); };
  scene.on("wheel", once);
  scene.on("wheel", () => seen.push("second"));
  scene._emit("wheel", { deltaY: 3 });
  assert.deepEqual(seen, ["once", "second"], "the listener added during the emit waits for the next one");
  scene._emit("wheel", { deltaY: 3 });
  assert.deepEqual(seen, ["once", "second", "second", "late"]);
});

test("a throwing listener does not stop the others; the first error is rethrown", () => {
  const scene = new Scene();
  let ran = 0;
  scene.on("pointerup", () => { throw new Error("first"); });
  scene.on("pointerup", () => { ran++; throw new Error("second"); });
  scene.on("pointerup", () => { ran++; });
  assert.throws(() => scene._emit("pointerup"), /first/);
  assert.equal(ran, 2);
});

test("acceptsEvents = false ignores events (what recorders set unless liveInput)", () => {
  const scene = new Scene();
  let n = 0;
  scene.on("pointerdown", () => { n++; });
  assert.equal(scene.acceptsEvents, true, "on by default");
  scene.acceptsEvents = false;
  assert.equal(scene._emit("pointerdown"), false);
  assert.equal(n, 0);
  scene.acceptsEvents = true;
  scene._emit("pointerdown");
  assert.equal(n, 1);
});

test("custom event names work, and the event carries the scene time", async () => {
  const scene = new Scene({ fps: 10 });
  const times: number[] = [];
  scene.on("my-event", (e) => { times.push(e.time); assert.equal(e.detail, 7); });
  scene._emit("my-event", { detail: 7 });
  await scene.wait(0.5);
  scene._emit("my-event", { detail: 7 });
  assert.equal(times[0], 0);
  assert.ok(Math.abs(times[1] - 0.5) < 1e-9);
});

test("listeners do not change a scene that never receives events (a Node render)", async () => {
  const run = async (listen: boolean) => {
    const scene = new Scene({ fps: 10 });
    const frames: string[] = [];
    scene.frameHandler = async (mobjects: any[]) => { frames.push(JSON.stringify(mobjects.map((m) => m.points))); };
    let called = 0;
    if (listen) {
      scene.on("pointerdown", () => { called++; });
      scene.on("keydown", () => { called++; });
    }
    const c = new Circle();
    await scene.play(new Create(c, { runTime: 0.5 }));
    await scene.wait(0.2);
    return { frames, called, time: scene.time };
  };
  const plain = await run(false);
  const listening = await run(true);
  assert.equal(listening.called, 0, "nothing emits in a Node render");
  assert.deepEqual(listening.frames, plain.frames);
  assert.equal(listening.time, plain.time);
});

// --- Camera.fromPixel -------------------------------------------------------

const near = (a: number[], b: number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

test("Camera.fromPixel is the inverse of toPixel (plain, moved, zoomed, rolled)", () => {
  const cameras = [
    new Camera({ pixelWidth: 640, pixelHeight: 360 }),
    new Camera({ pixelWidth: 640, pixelHeight: 360, frameCenter: [2, -1, 0], zoom: 2.5 }),
    new Camera({ pixelWidth: 800, pixelHeight: 800, frameHeight: 6, rotation: 0.7, zoom: 0.5, frameCenter: [-3, 4, 0] }),
  ];
  for (const camera of cameras) {
    for (const p of [[0, 0, 0], [1.5, -2.25, 0], [-6, 3, 0]]) {
      assert.ok(near(camera.fromPixel(camera.toPixel(p))!, p), `world ${p} round-trips`);
    }
    for (const px of [[0, 0], [320, 180], [123.5, 77.25]]) {
      assert.ok(near(camera.toPixel(camera.fromPixel(px)!), px, 1e-6), `pixel ${px} round-trips`);
    }
  }
  const camera = cameras[0];
  assert.ok(near(camera.fromPixel([320, 180])!, [0, 0, 0]), "the centre pixel is the frame centre");
  assert.ok(near(camera.fromPixel([640, 0])!, [camera.frameWidth / 2, 4, 0]), "top right corner; y is up");
});

test("Camera.fromPixel follows camera effects", () => {
  const camera = new Camera({ pixelWidth: 640, pixelHeight: 360, zoom: 1.2 });
  camera.addEffect(new CameraShake({ amplitude: 0.5, seed: 3 }));
  camera.setEffectTime(0.37);
  assert.ok(camera.effectOffset !== undefined);
  const p = [1.25, -0.5, 0];
  assert.ok(near(camera.fromPixel(camera.toPixel(p))!, p));
});

test("ThreeDCamera: fromPixel is null, rayFromPixel gives the points that project to the pixel", () => {
  const camera = new ThreeDCamera({
    pixelWidth: 640, pixelHeight: 360, phi: 65 * V.DEGREES, theta: -40 * V.DEGREES, gamma: 0.2, zoom: 1.3, frameCenter: [1, 2, -1],
  });
  assert.equal(camera.fromPixel([100, 100]), null);
  for (const px of [[320, 180], [100, 60], [611, 300]]) {
    const { origin, direction } = camera.rayFromPixel(px);
    assert.ok(Math.abs(V.length(direction) - 1) < 1e-9);
    for (const s of [0, 1.5, 6, -2]) {
      const world = V.add(origin, V.scale(direction, s));
      assert.ok(near(camera.toPixel(world), px, 1e-6), `pixel ${px}, s = ${s}`);
    }
    // The origin is on the plane through frameCenter that faces the camera.
    assert.ok(Math.abs(camera.projectionDepth(origin)) < 1e-9);
    // And the ray runs away from the viewer.
    assert.ok(camera.projectionDepth(V.add(origin, direction)) < 0);
  }
});

test("MappingCamera.fromPixel is null: the mapping has no known inverse", () => {
  const camera = new MappingCamera({ mappingFunc: (p) => [p[0] * p[0], p[1], 0] });
  assert.equal(camera.fromPixel([10, 10]), null);
});
