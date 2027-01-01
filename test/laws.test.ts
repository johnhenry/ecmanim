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
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { clearTextMemo } from "../src/mobject/text_shaping.ts";
import { loadVectorFont } from "../src/node.ts";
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

/** The counters the stillness law covers: everything but the per-frame family walk. */
function lawful(counters: WorkCounters): Omit<WorkCounters, "mobjectsVisited"> {
  const { mobjectsVisited: _walk, ...rest } = counters;
  return rest;
}

test("work counting is off unless a test turns it on, and is off again afterwards", async () => {
  assert.equal(work, null);
  const live = startWorkCount();
  assert.equal(work, live);
  assert.deepEqual(live, { mobjectUpdates: 0, mobjectsVisited: 0, pointsComputed: 0, bytesHashed: 0, drawCalls: 0, outlinesRead: 0, framesRasterized: 0 });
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
  assert.equal(updated.mobjectsVisited, 6, "the walk reaches the group and both members, twice");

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
  // mobjectsVisited is not part of the law: see the known-cost test below.
  assert.deepEqual(lawful(long.work), lawful(short.work), "the work does not grow with the length of the hold");
  assert.equal(short.work.framesRasterized, 1, "one frame is drawn, the rest repeat it");
  assert.equal(short.work.drawCalls, 3);
  assert.equal(short.work.mobjectUpdates, 0);
  assert.equal(short.work.pointsComputed, 0);
  assert.ok(short.work.bytesHashed > 0, "the hold is fingerprinted once");
  assert.ok(long.last!.equals(short.last!), "and the picture is the same");
});

test("known cost, not a law: the update walk visits the whole family on every frame of a still hold", async () => {
  // Nothing in the still scene has an updater, yet Scene.updateMobjects walks
  // all 4 mobjects (the square, the group and its two circles) once per frame.
  // This pins today's cost so a short-circuit has a number to move; when it
  // drops to a constant, move mobjectsVisited into the stillness law above.
  const FAMILY = 4;
  const short = await hold(1, "repeat");
  const long = await hold(30, "repeat");
  assert.equal(short.work.mobjectsVisited, 1 * FPS * FAMILY);
  assert.equal(long.work.mobjectsVisited, 30 * FPS * FAMILY);
  assert.equal(long.work.mobjectUpdates, 0, "and not one updater runs");
  // The same on a backend without hold reuse: the walk does not depend on the frame handler.
  const perFrame = await hold(1, "per-frame");
  assert.equal(perFrame.work.mobjectsVisited, short.work.mobjectsVisited);
});

test("the walk stops at a mobject whose updating is suspended", async () => {
  const group = new VGroup(new Circle(), new Circle());
  group.suspendUpdating();
  const suspended = await countWork(() => { group.update(1 / 30); });
  assert.equal(suspended.mobjectsVisited, 1, "the suspended root is reached, its members are not");
  group.resumeUpdating();
  const resumed = await countWork(() => { group.update(1 / 30); group.updateAfterPlacement(1 / 30); });
  assert.equal(resumed.mobjectsVisited, 6, "both walks count");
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

// Growth law: doubling the size of a scene costs at most 2^p times the work,
// with 10% slack, where p is the exponent the operation is meant to have. All
// the operations below are meant to be linear (p = 1): twice the mobjects, or
// twice the points, is at most 2.2 times the work. The sizes are a fixed list;
// a fast-check generator can search for the worst ratio later (#177).

const SIZES = [8, 16, 32, 64, 128];
const SLACK = 1.1;

/** Assert every counter in `keys` grows by at most 2^p * SLACK each time the size doubles. */
function assertGrowth(label: string, runs: WorkCounters[], keys: Array<keyof WorkCounters>, p = 1): void {
  for (const key of keys) {
    for (let i = 1; i < runs.length; i++) {
      const before = runs[i - 1][key], after = runs[i][key];
      assert.ok(before > 0, `${label}: ${key} is counted at size ${SIZES[i - 1]}`);
      const ratio = after / before;
      assert.ok(
        ratio <= 2 ** p * SLACK,
        `${label}: ${key} grew ${ratio.toFixed(3)}x from size ${SIZES[i - 1]} to ${SIZES[i]} (${before} -> ${after}), limit ${(2 ** p * SLACK).toFixed(2)}x`,
      );
    }
  }
}

/** A row of `n` separate squares. */
const row = (n: number): Square[] => Array.from({ length: n }, (_, i) => new Square({ sideLength: 0.05, fillColor: "#e62918", fillOpacity: 1 }).shift([(i % 16) * 0.1 - 0.8, Math.floor(i / 16) * 0.1, 0]));

/** One open polyline with `n` corners (points grow with n, the mobject count does not). */
function polyline(n: number): VMobject {
  const path = new VMobject();
  path.setPointsAsCorners(Array.from({ length: n + 1 }, (_, i) => [(i / n) * 4 - 2, Math.sin(i) * 0.5, 0]));
  return path;
}

test("growth law: drawing N mobjects is linear in N (draw calls, one frame)", async () => {
  const runs: WorkCounters[] = [];
  for (const n of SIZES) {
    const canvas = createCanvas(W, H);
    const renderer = new CanvasRenderer(canvas.getContext("2d") as any, new Camera({ pixelWidth: W, pixelHeight: H }));
    const mobjects = [new VGroup(...row(n))];
    runs.push(await countWork(() => { renderer.renderScene(mobjects); }));
  }
  assert.deepEqual(runs.map((r) => r.drawCalls), SIZES, "one draw per mobject");
  assert.deepEqual(runs.map((r) => r.framesRasterized), SIZES.map(() => 1));
  assertGrowth("draw", runs, ["drawCalls"]);
});

test("growth law: moving N mobjects, or one mobject with N times the points, is linear in the points", async () => {
  const byCount: WorkCounters[] = [];
  for (const n of SIZES) {
    const group = new VGroup(...row(n));
    byCount.push(await countWork(() => { group.shift([1, 0, 0]); group.scale(2); group.rotate(0.3); }));
  }
  assertGrowth("transform N mobjects", byCount, ["pointsComputed"]);
  // Exactly proportional: each transform writes every point once.
  const perSquare = byCount[0].pointsComputed / SIZES[0];
  assert.deepEqual(byCount.map((r) => r.pointsComputed), SIZES.map((n) => n * perSquare));

  const byPoints: WorkCounters[] = [];
  const pointCounts: number[] = [];
  for (const n of SIZES) {
    const path = polyline(n);
    pointCounts.push(path.points.length);
    byPoints.push(await countWork(() => { path.shift([1, 0, 0]); path.scale(2); }));
  }
  assert.deepEqual(byPoints.map((r) => r.pointsComputed), pointCounts.map((c) => 2 * c), "two transforms, each point once");
  assertGrowth("transform N points", byPoints, ["pointsComputed"]);
});

test("growth law: a hold with N updaters is linear in N (updates, visits, draws), and the fingerprint is linear too", async () => {
  const runs: WorkCounters[] = [];
  for (const n of SIZES) {
    const setup = (scene: Scene): void => {
      const squares = row(n);
      for (const sq of squares) sq.addUpdater((m, dt) => { m.shift([dt * 0.01, 0, 0]); });
      scene.add(new VGroup(...squares));
    };
    runs.push((await hold(0.2, "repeat", setup)).work);
  }
  const frames = Math.round(0.2 * FPS);
  assert.deepEqual(runs.map((r) => r.mobjectUpdates), SIZES.map((n) => n * frames), "each updater once per frame");
  assert.deepEqual(runs.map((r) => r.mobjectsVisited), SIZES.map((n) => (n + 1) * frames), "the group and its members, once per frame");
  assert.deepEqual(runs.map((r) => r.drawCalls), SIZES.map((n) => n * frames));
  assert.deepEqual(runs.map((r) => r.framesRasterized), SIZES.map(() => frames), "frames do not grow with the scene");
  assertGrowth("hold with updaters", runs, ["mobjectUpdates", "mobjectsVisited", "drawCalls", "pointsComputed", "bytesHashed"]);
});

test("growth law: the still-hold fingerprint is linear in the number of mobjects", async () => {
  const runs: WorkCounters[] = [];
  for (const n of SIZES) runs.push((await hold(0.2, "repeat", (scene) => { scene.add(new VGroup(...row(n))); })).work);
  assertGrowth("still hold", runs, ["bytesHashed", "drawCalls", "mobjectsVisited"]);
  assert.deepEqual(runs.map((r) => r.framesRasterized), SIZES.map(() => 1));
});

test("the growth check itself fails on quadratic work", () => {
  const quadratic = SIZES.map((n) => ({ mobjectUpdates: n * n, mobjectsVisited: 0, pointsComputed: 0, bytesHashed: 0, drawCalls: 0, framesRasterized: 0 }));
  assert.throws(() => assertGrowth("quadratic", quadratic, ["mobjectUpdates"]), /grew 4\.000x from size 8 to 16/);
  assertGrowth("quadratic, declared as p = 2", quadratic, ["mobjectUpdates"], 2);
  const flat = SIZES.map(() => ({ mobjectUpdates: 0, mobjectsVisited: 0, pointsComputed: 0, bytesHashed: 0, drawCalls: 0, framesRasterized: 0 }));
  assert.throws(() => assertGrowth("uncounted", flat, ["mobjectUpdates"]), /is counted at size 8/);
});

test("sharing law: the outlines of a text are read once, however often it is there", async () => {
  await loadVectorFont();
  clearTextMemo();
  const make = (n: number): Promise<WorkCounters> => countWork(() => { for (let i = 0; i < n; i++) new Text("shared words", { color: i % 2 ? "#ff0000" : "#00ff00", fontSize: 0.4 + i / 100 }); });
  const once = await make(1);
  assert.equal(once.outlinesRead, "shared words".length);
  assert.equal((await make(50)).outlinesRead, 0);
  const text = new Text("other words"), copies = await countWork(() => { for (let i = 0; i < 50; i++) text.copy(); });
  assert.equal(copies.outlinesRead, 0);
});
