// #170: cost laws. These count work (src/core/work.ts), not time, so they give
// the same numbers on every machine.
//
// Stillness: holding a still frame for 30 s costs what holding it for 1 s
// costs. It is a law of the BACKEND: it holds where the frame handler
// implements `repeat` (Node ffmpeg exports, through createRgbaFrameHandler in
// src/renderer/raw_frames.ts, #168) and is expected NOT to hold for a plain
// per-frame callback (browser recorders, PNG and JS encoders), where every
// frame is drawn again. Both are pinned below.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { Scene } from "../src/scene/Scene.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { createRgbaFrameHandler } from "../src/renderer/raw_frames.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { work, startWorkCount, stopWorkCount, countWork } from "../src/core/work.ts";
import type { WorkCounters } from "../src/core/work.ts";

const FPS = 30, W = 160, H = 90;

/** A still picture: a few shapes, one of them nested in a group. */
function addStill(scene: Scene): void {
  scene.add(
    new Square({ fillColor: "#e62918", fillOpacity: 0.6 }).shift([-2, 0, 0]),
    new VGroup(new Circle({ radius: 0.5 }), new Circle({ radius: 0.25 }).shift([1, 1, 0])),
  );
}

interface Run { work: WorkCounters; written: number; last: Buffer | null }

/** Hold a scene for `seconds` and count the work. `backend` picks the frame handler. */
async function hold(seconds: number, backend: "repeat" | "per-frame", setup: (scene: Scene) => void = addStill): Promise<Run> {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const renderer = new CanvasRenderer(ctx as any, camera);
  const scene = new Scene({ fps: FPS, camera });
  let written = 0;
  let last: Buffer | null = null;
  const handler = createRgbaFrameHandler(renderer, ctx, W, H, async (frame) => { written++; last = Buffer.from(frame); });
  // The same handler without its `repeat`: what a backend with no hold reuse does.
  scene.frameHandler = backend === "repeat" ? handler : (...args) => handler(...args);
  setup(scene);
  const counted = await countWork(() => scene.wait(seconds));
  return { work: counted, written, last };
}

test("work counting is off unless a test turns it on, and is off again afterwards", async () => {
  assert.equal(work, null);
  const live = startWorkCount();
  assert.equal(work, live);
  assert.deepEqual(live, { mobjectUpdates: 0, pointsComputed: 0, bytesHashed: 0, drawCalls: 0, framesRasterized: 0 });
  new Square().shift([1, 0, 0]);
  assert.ok(live.pointsComputed > 0, "a transform counts its points");
  const final = stopWorkCount();
  assert.equal(work, null);
  assert.deepEqual(final, live);
  assert.equal(stopWorkCount(), null);
  await assert.rejects(countWork(() => { throw new Error("boom"); }), /boom/);
  assert.equal(work, null, "off after a throw");
});

test("the counters count what they say: updater runs, points moved, draws and frames", async () => {
  const square = new Square();
  const points = square.points.length;
  const group = new VGroup(square, new Circle());
  const all = group.getFamily().reduce((n, m) => n + m.points.length, 0);
  const moved = await countWork(() => { square.shift([1, 0, 0]); group.scale(2); });
  assert.equal(moved.pointsComputed, points + all);

  let runs = 0;
  square.addUpdater(() => { runs++; });
  const updated = await countWork(() => { group.update(1 / 30); group.update(1 / 30); });
  assert.equal(updated.mobjectUpdates, 2);
  assert.equal(runs, 2);

  const canvas = createCanvas(W, H);
  const renderer = new CanvasRenderer(canvas.getContext("2d") as any, new Camera({ pixelWidth: W, pixelHeight: H }));
  const drawn = await countWork(() => { renderer.renderScene([group]); renderer.renderScene([group]); });
  assert.equal(drawn.framesRasterized, 2);
  assert.equal(drawn.drawCalls, 4, "two mobjects with points, drawn twice (the group itself has none)");
});

test("counting does not change what is drawn", async () => {
  const counted = await hold(0.2, "repeat");
  // The same hold with counting off.
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const scene = new Scene({ fps: FPS, camera });
  let last: Buffer | null = null;
  scene.frameHandler = createRgbaFrameHandler(new CanvasRenderer(ctx as any, camera), ctx, W, H, async (frame) => { last = Buffer.from(frame); });
  addStill(scene);
  await scene.wait(0.2);
  assert.ok(counted.last && last);
  assert.ok(counted.last!.equals(last!), "identical pixels");
});

test("stillness law (a backend with hold reuse): a still 30 s hold costs the same work as a 1 s hold", async () => {
  const short = await hold(1, "repeat");
  const long = await hold(30, "repeat");
  assert.equal(short.written, 1 * FPS);
  assert.equal(long.written, 30 * FPS, "every frame is still written out");
  assert.deepEqual(long.work, short.work, "the work does not grow with the length of the hold");
  assert.equal(short.work.framesRasterized, 1, "one frame is drawn, the rest repeat it");
  assert.equal(short.work.drawCalls, 3);
  assert.equal(short.work.mobjectUpdates, 0);
  assert.equal(short.work.pointsComputed, 0);
  assert.ok(short.work.bytesHashed > 0, "the hold is fingerprinted once");
  assert.ok(long.last!.equals(short.last!), "and the picture is the same");
});

test("stillness does NOT hold for a per-frame backend: it draws every frame of the hold (expected, per backend)", async () => {
  const short = await hold(1, "per-frame");
  const long = await hold(30, "per-frame");
  assert.equal(short.work.framesRasterized, 1 * FPS);
  assert.equal(long.work.framesRasterized, 30 * FPS, "a backend without `repeat` rasterizes all 900 frames");
  assert.equal(long.work.drawCalls, 30 * short.work.drawCalls);
  // The rest of the hold's work is still flat: nothing updates, moves or is hashed again.
  assert.equal(long.work.mobjectUpdates, 0);
  assert.equal(long.work.pointsComputed, 0);
  assert.equal(long.work.bytesHashed, short.work.bytesHashed);
  // If this starts failing because the counts became equal, the backend gained hold reuse: move it to the law above.
});

test("stillness is about still frames: a hold with an updater is drawn and updated every frame", async () => {
  const moving = (scene: Scene): void => {
    const dot = new Circle({ radius: 0.2 });
    dot.addUpdater((m, dt) => { m.shift([dt, 0, 0]); });
    scene.add(dot);
  };
  const short = await hold(1, "repeat", moving);
  const long = await hold(2, "repeat", moving);
  assert.equal(short.work.framesRasterized, FPS);
  assert.equal(long.work.framesRasterized, 2 * FPS);
  assert.equal(long.work.mobjectUpdates, 2 * FPS);
  assert.equal(long.work.pointsComputed, 2 * short.work.pointsComputed);
});
