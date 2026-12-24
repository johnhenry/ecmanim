// TimeVaryingVectorField (#164): ManimGL's dt-accumulating field by default,
// or a pure function of a clock passed as `time`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TimeVaryingVectorField, ArrowVectorField } from "../src/mobject/vector_field.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { Scene } from "../src/scene/Scene.ts";
import { Mobject } from "../src/mobject/Mobject.ts";

// A field that rotates with time.
const swirl = (p: number[], t: number) => [Math.cos(t) - p[1], Math.sin(t) + p[0], 0];
const grid = { xRange: [-1, 1, 1], yRange: [-1, 1, 1] };
const snapshot = (m: Mobject) => m.getFamily().map((x) => x.points.map((p) => [...p]));
const colors = (m: Mobject) => m.submobjects.map((a: any) => a.strokeColor?.toHex?.() ?? String(a.color));

test("at time 0 it draws the same arrows as an ArrowVectorField of func(p, 0)", () => {
  const field = new TimeVaryingVectorField(swirl, grid);
  const plain = new ArrowVectorField((p: number[]) => swirl(p, 0), grid);
  assert.equal(field.time, 0);
  assert.equal(field.usesClock, false);
  assert.equal(field.submobjects.length, 9);
  assert.deepEqual(snapshot(field), snapshot(plain));
  assert.deepEqual(colors(field), colors(plain));
});

test("default (ManimGL) mode: animates by itself, and the sum of dt equals the elapsed scene time", async () => {
  const scene = new Scene({ fps: 10 });
  const field = new TimeVaryingVectorField(swirl, grid);
  scene.add(field);
  const arrows = [...field.submobjects];
  const before = snapshot(field);
  await scene.wait(0.7);
  await scene.wait(0.5);
  assert.ok(Math.abs(field.time - scene.time) < 1e-9, `field ${field.time} vs scene ${scene.time}`);
  assert.ok(Math.abs(field.time - 1.2) < 1e-9);
  assert.notDeepEqual(snapshot(field), before, "the arrows moved");
  assert.deepEqual(field.submobjects, arrows, "each arrow object is kept");
  // What is drawn is func(p, time), i.e. the same as a field set to that time.
  const direct = new TimeVaryingVectorField(swirl, grid).setTime(field.time);
  assert.deepEqual(snapshot(field), snapshot(direct));
  assert.deepEqual(colors(field), colors(direct));
});

test("default mode carries hashExtra, so a hold is not reused for a different accumulated time", async () => {
  const field = new TimeVaryingVectorField(swirl, grid);
  assert.equal(field.updaters.length, 1);
  const extra = (field.updaters[0] as any).hashExtra;
  assert.equal(typeof extra, "function");
  const h0 = extra();
  field.incrementTime(0.25);
  assert.notEqual(extra(), h0);

  const hashes: string[] = [];
  const scene = new Scene({ fps: 10 });
  scene.onSegment = (rec) => { hashes.push(rec.hash); return undefined; };
  scene.add(new TimeVaryingVectorField(swirl, grid));
  await scene.wait(0.3);
  await scene.wait(0.3);
  assert.notEqual(hashes[0], hashes[1], "two equal waits hash differently because the field's time differs");
});

test("setTime / incrementTime / the time setter, and argument checks", () => {
  const field = new TimeVaryingVectorField(swirl, grid);
  const at0 = snapshot(field);
  assert.equal(field.setTime(2), field);
  assert.equal(field.time, 2);
  const at2 = snapshot(field);
  assert.notDeepEqual(at2, at0);
  field.incrementTime(-2);
  assert.deepEqual(snapshot(field), at0, "the field is a function of its time, not of how it got there");
  field.time = 2;
  assert.deepEqual(snapshot(field), at2);
  assert.throws(() => field.setTime(NaN), /time must be a finite number/);
  assert.throws(() => new TimeVaryingVectorField(null as any), /expected a function/);
  assert.throws(() => new TimeVaryingVectorField(swirl, { time: 3 as any }), /`time` must be a ValueTracker/);
});

test("clock mode: a pure function of the clock, identical after a seek", async () => {
  // Stepped: the clock advances frame by frame.
  const clockA = new ValueTracker(0);
  const stepped = new TimeVaryingVectorField(swirl, { ...grid, time: clockA });
  assert.equal(stepped.usesClock, true);
  const sceneA = new Scene({ fps: 10 });
  sceneA.add(clockA, stepped);
  clockA.addUpdater((m: any, dt: number) => { m.setValue(m.getValue() + dt); });
  await sceneA.wait(1.3);

  // Seeked: a fresh field whose clock jumps straight to the same time.
  const clockB = new ValueTracker(0);
  const seeked = new TimeVaryingVectorField(swirl, { ...grid, time: clockB });
  clockB.setValue(clockA.getValue());
  seeked.update(0);
  assert.equal(seeked.time, stepped.time);
  assert.deepEqual(snapshot(seeked), snapshot(stepped));
  assert.deepEqual(colors(seeked), colors(stepped));

  // Seeking backwards gives the earlier picture again; dt is ignored.
  const early = new TimeVaryingVectorField(swirl, grid).setTime(0.4);
  clockB.setValue(0.4);
  seeked.update(5);
  assert.equal(seeked.time, 0.4);
  assert.deepEqual(snapshot(seeked), snapshot(early));
});

test("clock mode: a function clock, read at construction and each frame", async () => {
  let now = 0.5;
  const field = new TimeVaryingVectorField(swirl, { ...grid, time: () => now });
  assert.equal(field.time, 0.5, "the first frame is already at the clock's time");
  assert.deepEqual(snapshot(field), snapshot(new TimeVaryingVectorField(swirl, grid).setTime(0.5)));
  const extra = (field.updaters[0] as any).hashExtra;
  const h = extra();
  now = 2;
  assert.notEqual(extra(), h);
  field.update(1 / 30);
  assert.equal(field.time, 2);
  // setTime is overruled by the clock on the next frame.
  field.setTime(9);
  field.update(1 / 30);
  assert.equal(field.time, 2);
});

test("copy(): the copy has its own time and keeps animating; the original is untouched", () => {
  const field = new TimeVaryingVectorField(swirl, grid).setTime(1);
  const copy = field.copy();
  assert.equal(copy.time, 1);
  assert.deepEqual(snapshot(copy), snapshot(field));
  const at1 = snapshot(field);
  copy.update(0.5);
  assert.equal(copy.time, 1.5);
  assert.equal(field.time, 1);
  assert.deepEqual(snapshot(field), at1);
  assert.deepEqual(snapshot(copy), snapshot(new TimeVaryingVectorField(swirl, grid).setTime(1.5)));
  assert.deepEqual(colors(copy), colors(new TimeVaryingVectorField(swirl, grid).setTime(1.5)));
});

test("copy({ keepUpdaters: true }): one time updater, which drives the copy, in its old place", () => {
  const field = new TimeVaryingVectorField(swirl, grid);
  const seen: Array<[boolean, number]> = [];
  let copy: TimeVaryingVectorField | null = null;
  field.addUpdater((m: any) => { seen.push([m === copy, m.time]); });
  copy = field.copy({ keepUpdaters: true });
  assert.equal(copy.updaters.length, 2);
  copy.update(0.5);
  assert.deepEqual(seen, [[true, 0.5]], "the time updater still runs first");
  assert.equal(copy.time, 0.5);
  assert.equal(field.time, 0, "the original is not driven by the copy");
});

test("scene.restoreState() rewinds a field, which then keeps animating", async () => {
  const scene = new Scene({ fps: 10 });
  const field = new TimeVaryingVectorField(swirl, grid);
  scene.add(field);
  await scene.wait(0.5);
  const state = scene.saveState(), at = field.time, drawn = snapshot(field);
  await scene.wait(1);
  const after = field.time, drawnAfter = snapshot(field);
  for (let i = 0; i < 2; i++) { // a state can be restored more than once
    scene.restoreState(state);
    assert.equal(field.time, at);
    assert.deepEqual(snapshot(field), drawn);
    await scene.wait(1);
    assert.equal(field.time, after);
    assert.deepEqual(snapshot(field), drawnAfter);
  }
});

test("ArrowVectorField is unchanged: same arrows and the same number of mobject ids", () => {
  const f = (p: number[]) => [p[1], p[0], 0];
  const id0 = new Mobject().id;
  const a = new ArrowVectorField(f, grid);
  const used = new Mobject().id - id0;
  const b = new ArrowVectorField(f, grid);
  assert.equal(new Mobject().id - id0 - used, used, "construction uses the same ids each time");
  assert.deepEqual(snapshot(a), snapshot(b));
  assert.deepEqual((a.submobjects[4] as any).fieldPoint, [0, 0, 0]);
  assert.deepEqual((a.submobjects[5] as any).fieldVector, [1, 0, 0]);
  assert.equal(a.updaters.length, 0);
});
