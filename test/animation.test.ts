import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { Animation, Create, FadeIn, FadeOut, Transform, ApplyMethod, Shift } from "../src/animation/Animation.ts";
import { FadeInFromPoint } from "../src/animation/fading_extra.ts";
import { Group } from "../src/mobject/Mobject.ts";
import { Scene } from "../src/scene/Scene.ts";
import * as rf from "../src/animation/rate_functions.ts";
import * as V from "../src/core/math/vector.ts";

test("rate functions are clamped in [0,1] and monotone endpoints", () => {
  assert.equal(rf.smooth(0), 0);
  assert.equal(rf.smooth(1), 1);
  assert.equal(rf.linear(0.3), 0.3);
  assert.ok(rf.smooth(0.5) > 0.4 && rf.smooth(0.5) < 0.6);
});

test("Create sets strokeEnd from 0 to 1", () => {
  const c = new Circle({ radius: 1 });
  const anim = new Create(c);
  anim.begin();
  anim.interpolate(0);
  assert.ok(c.strokeEnd <= 0.01);
  anim.interpolate(0.5);
  assert.ok(c.strokeEnd > 0.3 && c.strokeEnd < 0.7);
  anim.finish();
  assert.equal(c.strokeEnd, 1);
});

test("FadeIn ends fully opaque", () => {
  const c = new Circle({ radius: 1, fillColor: "#fff", fillOpacity: 1 });
  const anim = new FadeIn(c);
  anim.begin();
  anim.interpolate(0);
  assert.ok(c.fillOpacity <= 0.01);
  anim.finish();
  assert.ok(Math.abs(c.fillOpacity - 1) < 1e-6);
});

// Issue #7 was FadeIn(a, b, c) silently reading `b` as the config and
// corrupting `a`. It threw a TypeError from 0.0.x until #142, which made it
// manim's grouped fade. These pin that: every mobject fades, none is corrupted.
test("issue #7 / #142: FadeIn(a, b, c) fades all three as one group and corrupts none", () => {
  const mk = (x: number) => new Circle({ radius: 1, fillColor: "#fff", fillOpacity: 0.5 }).shift([x, 0, 0]);
  const a = mk(-3), b = mk(0), c = mk(3);
  const before = [a, b, c].map((m) => JSON.stringify(m.points));
  const anim = new FadeIn(a, b as any, c as any);
  assert.deepEqual(anim.fadeMobjects, [a, b, c]);
  assert.ok(anim.mobject instanceof Group);
  assert.deepEqual(anim.mobject.submobjects, [a, b, c]);
  assert.equal(anim.runTime, 1, "the second mobject was not read as the config");
  assert.deepEqual(anim.shiftVec, [0, 0, 0]);
  anim.begin();
  anim.interpolate(0);
  for (const m of [a, b, c]) assert.ok(m.fillOpacity <= 1e-9);
  anim.interpolate(0.5);
  for (const m of [a, b, c]) assert.ok(m.fillOpacity > 0.1 && m.fillOpacity < 0.4);
  anim.finish();
  [a, b, c].forEach((m, i) => {
    assert.ok(Math.abs(m.fillOpacity - 0.5) < 1e-9);
    assert.equal(JSON.stringify(m.points), before[i], "geometry is back where it started");
  });
});

test("#142: FadeIn(a, b, config) takes the trailing config and applies shift to the group", () => {
  const a = new Circle({ radius: 1 }).shift([-2, 0, 0]);
  const b = new Circle({ radius: 1 }).shift([2, 0, 0]);
  const anim = new FadeIn(a, b, { shift: [0, 1, 0], runTime: 2 });
  assert.equal(anim.runTime, 2);
  assert.deepEqual(anim.fadeMobjects, [a, b]);
  anim.begin();
  anim.interpolate(0);
  assert.ok(V.equals(a.getCenter(), [-2, -1, 0], 1e-6));
  assert.ok(V.equals(b.getCenter(), [2, -1, 0], 1e-6));
  anim.finish();
  assert.ok(V.equals(a.getCenter(), [-2, 0, 0], 1e-6));
});

test("#142: Scene.play(FadeIn(a, b)) adds each mobject itself; FadeOut(a, b) removes each and restores opacity", async () => {
  const scene = new Scene({ fps: 10, frameHandler: async () => {} });
  const a = new Circle({ radius: 1, fillOpacity: 0.5 });
  const b = new Square({ sideLength: 1, fillOpacity: 0.25 });
  await scene.play(new FadeIn(a, b));
  assert.deepEqual(scene.mobjects, [a, b]);
  const out = new FadeOut(a, b, { runTime: 0.5 });
  assert.equal(out.runTime, 0.5);
  await scene.play(out);
  assert.deepEqual(scene.mobjects, []);
  assert.equal(a.fillOpacity, 0.5);
  assert.equal(b.fillOpacity, 0.25);
});

test("#142: one mobject is still used as is (no Group), with or without a config", () => {
  const a = new Circle({ radius: 1 });
  for (const anim of [new FadeIn(a), new FadeIn(a, { scale: 2 }), new FadeIn(a, undefined), new FadeOut(a), new FadeOut(a, { shift: [1, 0, 0] })]) {
    assert.equal(anim.mobject, a);
    assert.deepEqual(anim.fadeMobjects, [a]);
    assert.deepEqual(anim.introducer ? anim.getMobjectsToIntroduce() : anim.getMobjectsToRemove(), [a]);
  }
  assert.equal(new FadeIn(a, { scale: 2 }).scaleFactor, 2);
  assert.deepEqual(new FadeOut(a, { shift: [1, 0, 0] }).shiftVec, [1, 0, 0]);
});

test("#142: a non-mobject among several fade arguments throws", () => {
  const a = new Circle({ radius: 1 });
  const b = new Circle({ radius: 1 });
  assert.throws(() => new FadeIn(a, b, 3 as any, {}), TypeError);
  assert.throws(() => new FadeOut(a, { runTime: 1 } as any, b), TypeError);
});

test("issue #7 guard stays for other animations: a stray positional mobject still throws", () => {
  const a = new Circle({ radius: 1 });
  const b = new Circle({ radius: 1 });
  assert.throws(() => new Create(a, b as any), TypeError);
  assert.throws(() => new (Animation as any)(a, b), TypeError);
  assert.throws(() => new FadeInFromPoint(a, [0, 0, 0], b as any), TypeError);
});

test("wrapping multiple mobjects in a Group is still a valid single-mobject FadeIn call", () => {
  const a = new Circle({ radius: 1 });
  const b = new Circle({ radius: 1 });
  const group = new Group(a, b);
  assert.doesNotThrow(() => new FadeIn(group));
});

test("a real AnimationConfig (not a Mobject) is still accepted by FadeIn", () => {
  const c = new Circle({ radius: 1 });
  assert.doesNotThrow(() => new FadeIn(c, { shift: [1, 0, 0], scale: 2, runTime: 0.5 }));
});

test("Transform morphs circle center to target center", async () => {
  const c = new Circle({ radius: 1 });
  const target = new Square({ sideLength: 2 }).moveTo([4, 0, 0]);
  const anim = new Transform(c, target);
  anim.begin();
  anim.interpolate(1);
  assert.ok(V.equals(c.getCenter(), [4, 0, 0], 0.05));
});

test("Scene.play produces the expected frame count", async () => {
  const frames = [];
  const scene = new Scene({ fps: 30, frameHandler: async () => frames.push(1) });
  const c = new Circle({ radius: 1 });
  await scene.play(new Create(c), { _playConfig: true, runTime: 1 });
  assert.equal(frames.length, 30);
  assert.ok(scene.mobjects.includes(c)); // introducer added it
});

test("Scene.play with ApplyMethod moves the mobject", async () => {
  const scene = new Scene({ fps: 10, frameHandler: async () => {} });
  const c = new Circle({ radius: 1 });
  scene.add(c);
  await scene.play(Shift(c, [2, 0, 0]));
  assert.ok(V.equals(c.getCenter(), [2, 0, 0], 0.05));
});

test("FadeOut removes mobject from scene", async () => {
  const scene = new Scene({ fps: 10, frameHandler: async () => {} });
  const c = new Circle({ radius: 1 });
  scene.add(c);
  await scene.play(new FadeOut(c));
  assert.ok(!scene.mobjects.includes(c));
});
