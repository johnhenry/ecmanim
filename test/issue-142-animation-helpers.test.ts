// #142 (slices 2-5): Animation base helpers, overshoot and the inflection
// parameter, MaintainPositionRelativeTo / CountInFrom / Wait / Add, FadeIn and
// FadeOut with targetPosition and several mobjects, and the GL point / V fades.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as root from "../src/index.ts";
import { Animation, Transform, FadeIn, FadeOut, ApplyMethod } from "../src/animation/Animation.ts";
import { AnimationGroup, Succession } from "../src/animation/composition.ts";
import { rushInto, rushFrom, smooth, overshoot, linear, running } from "../src/animation/rate_functions.ts";
import { MaintainPositionRelativeTo, Wait, Add } from "../src/animation/specialized.ts";
import { CountInFrom, ChangingDecimal } from "../src/animation/numbers.ts";
import { FadeInFromPoint, FadeOutToPoint, VFadeIn, VFadeOut, VFadeInThenOut } from "../src/animation/fading_extra.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";
import { Group } from "../src/mobject/Mobject.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { Scene } from "../src/scene/Scene.ts";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const near = (a: number[], b: number[], eps = 1e-9) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < eps), `${a} vs ${b}`);
const nearPts = (a: number[][][], b: number[][][]) => a.forEach((f, i) => f.forEach((p, j) => near(p, b[i][j], 1e-9)));
const pts = (m: any): number[][][] => m.getFamily().map((f: any) => f.points.map((p: number[]) => [...p]));

// --- slice 2: base helpers ---------------------------------------------------

test("getRunTime / setRunTime / getRateFunc / setRateFunc / isRemover / isIntroducer", () => {
  const c = new Circle();
  const anim = new Animation(c);
  assert.equal(anim.getRunTime(), 1);
  assert.equal(anim.setRunTime(2.5), anim);
  assert.equal(anim.getRunTime(), 2.5);
  assert.equal(anim.runTime, 2.5);
  assert.equal(anim.getRateFunc(), smooth);
  assert.equal(anim.setRateFunc(linear), anim);
  assert.equal(anim.getRateFunc(), linear);
  anim.setRateFunc("rushInto");
  assert.equal(anim.rateFunc, running("rushInto"));
  assert.equal(anim.isRemover(), false);
  assert.equal(anim.isIntroducer(), false);
  assert.equal(new FadeIn(c).isIntroducer(), true);
  assert.equal(new FadeOut(c).isRemover(), true);
});

test("setRunTime on a group rescales its children like the runTime option", () => {
  const mk = () => new AnimationGroup([new Animation(new Circle(), { runTime: 1 }), new Animation(new Square(), { runTime: 3 })], { lagRatio: 1 });
  const viaOption = new AnimationGroup(mk().animations, { lagRatio: 1, runTime: 8 });
  const viaSetter = mk().setRunTime(8);
  assert.equal(viaSetter.runTime, 8);
  assert.equal(viaSetter.getRunTime(), viaOption.getRunTime());
  viaSetter.begin();
  viaOption.begin();
  assert.deepEqual(viaSetter.scaledTimings.map((t) => [t.start, t.end]), viaOption.scaledTimings.map((t) => [t.start, t.end]));
});

test("cleanUpFromScene removes what a remover removes, and nothing otherwise", () => {
  const scene = new Scene();
  const a = new Circle(), b = new Square();
  scene.add(a, b);
  new Animation(a).cleanUpFromScene(scene);
  assert.deepEqual(scene.mobjects, [a, b]);
  const out = new FadeOut(a);
  out.begin();
  out.finish();
  out.cleanUpFromScene(scene);
  assert.deepEqual(scene.mobjects, [b]);
});

test("copy() is deep: playing the copy leaves the original's mobject alone", () => {
  const sq = new Square();
  const target = new Circle().shift([3, 0, 0]);
  const anim = new Transform(sq, target, { runTime: 2 });
  const before = pts(sq);
  const dup = anim.copy();
  assert.ok(dup instanceof Transform);
  assert.notEqual(dup, anim);
  assert.notEqual(dup.mobject, sq);
  assert.notEqual(dup.target, target);
  assert.equal(dup.runTime, 2);
  assert.equal(dup.rateFunc, anim.rateFunc, "functions are shared");
  dup.begin();
  dup.interpolate(1);
  dup.finish();
  assert.deepEqual(pts(sq), before, "the original mobject did not move");
  assert.ok(Math.abs(dup.mobject.getCenter()[0] - 3) < 1e-6, "the copy's mobject did");
  // The original still works afterwards.
  anim.begin();
  anim.finish();
  assert.ok(Math.abs(sq.getCenter()[0] - 3) < 1e-6);
});

test("copy() keeps shared references shared, and copies a group's children", () => {
  const tracker = new ValueTracker(0);
  const cd = new ChangingDecimal(tracker as any, (a) => a * 10);
  const dup = cd.copy();
  assert.notEqual(dup.mobject, tracker);
  assert.equal(dup.decimalMob, dup.mobject, "two fields that held one mobject hold one copy");
  dup.begin();
  dup.interpolate(1);
  assert.equal(tracker.getValue(), 0);
  close((dup.mobject as any).getValue(), 10);

  const a = new Circle(), b = new Square();
  const group = new AnimationGroup([new ApplyMethod(a, "shift", [1, 0, 0]), new ApplyMethod(b, "shift", [0, 1, 0])]);
  const gdup = group.copy();
  assert.equal(gdup.animations.length, 2);
  assert.notEqual(gdup.animations[0], group.animations[0]);
  assert.equal(gdup.timings[0].anim, gdup.animations[0], "timings point at the copied children");
  gdup.begin();
  gdup.finish();
  near(a.getCenter(), [0, 0, 0]);
  near(gdup.animations[0].mobject.getCenter(), [1, 0, 0]);
});

// --- slice 3: rate functions -------------------------------------------------

test("rushInto / rushFrom take inflection; the default is unchanged", () => {
  for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
    assert.equal(rushInto(t), 2 * smooth(t / 2));
    assert.equal(rushFrom(t), 2 * smooth(t / 2 + 0.5) - 1);
    assert.equal(rushInto(t, 10), rushInto(t));
    assert.equal(rushFrom(t, 10), rushFrom(t));
    assert.equal(rushInto(t, 4), 2 * smooth(t / 2, 4));
    assert.equal(rushFrom(t, 4), 2 * smooth(t / 2 + 0.5, 4) - 1);
  }
  assert.notEqual(rushInto(0.5, 4), rushInto(0.5));
});

test("overshoot is the Bezier through [0, 0, p, p, 1, 1] (ManimGL)", () => {
  // De Casteljau on the control values.
  const bezier = (ctrl: number[], t: number): number => {
    let v = [...ctrl];
    while (v.length > 1) v = v.slice(1).map((x, i) => v[i] * (1 - t) + x * t);
    return v[0];
  };
  for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
    close(overshoot(t), bezier([0, 0, 1.5, 1.5, 1, 1], t), 1e-12);
    close(overshoot(t, 2), bezier([0, 0, 2, 2, 1, 1], t), 1e-12);
  }
  assert.equal(overshoot(0), 0);
  close(overshoot(1), 1);
  assert.ok(overshoot(0.6) > 1, "goes past 1 before settling");
  assert.equal(running("overshoot"), overshoot, "usable by name");
  assert.equal((root as any).rate_functions.overshoot, overshoot);
});

// --- slice 4: MaintainPositionRelativeTo, CountInFrom, Wait, Add --------------

test("MaintainPositionRelativeTo keeps the offset from the tracked mobject", async () => {
  const leader = new Circle();
  const follower = new Dot().moveTo([1, 2, 0]);
  const anim = new MaintainPositionRelativeTo(follower, leader);
  near(anim.diff, [1, 2, 0]);
  leader.shift([3, -1, 0]);
  anim.begin();
  anim.interpolate(0.5);
  near(follower.getCenter(), [4, 1, 0]);

  const scene = new Scene();
  scene.add(leader, follower);
  await scene.play(new ApplyMethod(leader, "shift", [-5, 0, 0]), new MaintainPositionRelativeTo(follower, leader), { runTime: 0.2 });
  near(leader.getCenter(), [-2, -1, 0], 1e-6);
  near(follower.getCenter(), [-1, 1, 0], 1e-6);
});

test("CountInFrom counts from the source number to the current value", () => {
  const n = new ValueTracker(8);
  const anim = new CountInFrom(n as any, 2, { rateFunc: linear });
  assert.ok(anim instanceof ChangingDecimal);
  assert.equal(anim.sourceNumber, 2);
  assert.equal(anim.targetValue, 8);
  anim.begin();
  close(n.getValue(), 2);
  anim.interpolate(0.5);
  close(n.getValue(), 5);
  anim.finish();
  assert.equal(n.getValue(), 8);
  const fromZero = new CountInFrom(new ValueTracker(4) as any);
  fromZero.begin();
  assert.equal((fromZero.mobject as any).getValue(), 0);
});

test("Wait does nothing for its run time", async () => {
  assert.equal(new Wait().runTime, 1);
  assert.equal(new Wait(2.5).runTime, 2.5);
  assert.equal(new Wait({ runTime: 0.75 }).runTime, 0.75);
  assert.equal(new Wait(undefined, { runTime: 3 }).runTime, 3);
  assert.equal(new Wait(2, { rateFunc: smooth }).rateFunc, smooth);
  const w = new Wait(2);
  assert.equal(w.mobject, null);
  assert.deepEqual(w.getMobjectsToIntroduce(), []);
  assert.deepEqual(w.getMobjectsToRemove(), []);
  assert.equal(w.begin(), w);
  w.interpolate(0.5);
  assert.equal(w.finish(), w);
  assert.ok(w.finished);

  const scene = new Scene();
  const c = new Circle();
  scene.add(c);
  const before = pts(c);
  await scene.play(new Wait(0.5));
  close(scene.time, 0.5, 1e-6);
  assert.deepEqual(pts(c), before);
  assert.deepEqual(scene.mobjects, [c]);

  // Inside a Succession it delays the next animation.
  const sq = new Square();
  const seq = new Succession([new Wait(1), new ApplyMethod(sq, "shift", [2, 0, 0], { _animConfig: true, runTime: 1, rateFunc: linear })]);
  assert.equal(seq.runTime, 2);
  seq.begin();
  seq.interpolate(0.5);
  near(sq.getCenter(), [0, 0, 0]);
  seq.interpolate(0.75);
  near(sq.getCenter(), [1, 0, 0]);
});

test("Add puts mobjects in the scene without animating them", async () => {
  const scene = new Scene();
  const a = new Circle({ fillOpacity: 0.4 }), b = new Square();
  const beforeA = pts(a);
  const add = new Add(a, b);
  assert.equal(add.runTime, 0);
  assert.ok(add.isIntroducer());
  assert.deepEqual(add.getMobjectsToIntroduce(), [a, b]);
  await scene.play(add);
  assert.deepEqual(scene.mobjects, [a, b], "each mobject is added on its own, not a wrapper group");
  assert.deepEqual(pts(a), beforeA);
  assert.equal(a.fillOpacity, 0.4);
  assert.equal(a.strokeOpacity, 1);
  assert.equal(a.opacity, 1);

  const single = new Add(new Dot(), { runTime: 0.5 });
  assert.equal(single.runTime, 0.5);
  assert.equal(single.mobject, single.addMobjects[0]);
  assert.throws(() => new Add(), TypeError);
  assert.throws(() => new (Add as any)(a, 3), TypeError);
});

test("Add in a Succession shows its mobject only when its turn comes", () => {
  const dot = new Dot({ fillOpacity: 0.8 });
  const seq = new Succession([new Wait(1), new Add(dot), new Wait(1)]);
  assert.equal(seq.runTime, 2);
  assert.deepEqual(seq.getMobjectsToIntroduce(), [dot]);
  seq.begin();
  assert.equal(dot.fillOpacity, 0, "in the scene but invisible until its turn");
  seq.interpolate(0.25);
  assert.equal(dot.fillOpacity, 0);
  seq.interpolate(0.6);
  assert.equal(dot.fillOpacity, 0.8);
  seq.finish();
  assert.equal(dot.fillOpacity, 0.8);
  assert.equal(dot.strokeOpacity, new Dot().strokeOpacity);
});

// --- slice 5: fades ----------------------------------------------------------

test("FadeIn / FadeOut with one mobject are unchanged by the new arguments", () => {
  const run = (anim: any, alphas: number[]) => {
    const out: any[] = [];
    anim.begin();
    for (const a of alphas) {
      anim.interpolate(a);
      out.push(anim.mobject.getFamily().map((m: any) => [m.points.map((p: number[]) => [...p]), m.fillOpacity, m.strokeOpacity, m.opacity]));
    }
    anim.finish();
    out.push(pts(anim.mobject));
    return out;
  };
  const mk = () => new Circle({ fillOpacity: 0.5 }).shift([1, 1, 0]);
  // Expected values computed from the documented behaviour: start scaled by
  // `scale` about the centre and shifted by -shift, linear in the eased alpha.
  const m = mk();
  const final = pts(m)[0];
  const anim = new FadeIn(m, { shift: [0, 2, 0], scale: 0.5, rateFunc: linear });
  const frames = run(anim, [0, 0.5]);
  const c = [1, 1, 0];
  final.forEach((p, j) => {
    const start = [c[0] + (p[0] - c[0]) * 0.5, c[1] + (p[1] - c[1]) * 0.5 - 2, 0];
    near(frames[0][0][0][j], start);
    near(frames[1][0][0][j], [(start[0] + p[0]) / 2, (start[1] + p[1]) / 2, 0]);
  });
  assert.equal(frames[0][0][1], 0);
  assert.equal(frames[1][0][1], 0.25);
  assert.equal(anim.fadeMobjects, null);
  assert.deepEqual(anim.getMobjectsToIntroduce(), [m]);
  assert.deepEqual(new FadeOut(m).getMobjectsToRemove(), [m]);
  // An undefined config (optional argument forwarded by a wrapper) is still fine.
  assert.equal(new FadeIn(m, undefined).mobject, m);
  assert.deepEqual(new FadeIn(m, { shift: [1, 0, 0] }).shiftVec, [1, 0, 0]);
});

test("FadeIn starts at targetPosition; FadeOut ends there (CE target_position)", () => {
  const m = new Square().shift([2, 0, 0]);
  const final = pts(m);
  const fin = new FadeIn(m, { targetPosition: [-1, 3, 0], rateFunc: linear });
  fin.begin();
  near(m.getCenter(), [-1, 3, 0]);
  assert.equal(m.strokeOpacity, 0);
  fin.interpolate(0.5);
  near(m.getCenter(), [0.5, 1.5, 0]);
  fin.finish();
  nearPts(pts(m), final);

  const anchor = new Dot().moveTo([0, -2, 0]);
  const fout = new FadeOut(m, { targetPosition: anchor, rateFunc: linear });
  fout.begin();
  near(m.getCenter(), [2, 0, 0]);
  fout.interpolate(1);
  near(m.getCenter(), [0, -2, 0]);
  assert.equal(m.strokeOpacity, 0);
  fout.finish();
  nearPts(pts(m), final); // geometry is put back once it has left, as before
});

test("FadeIn / FadeOut take several mobjects and fade them as one group", async () => {
  const a = new Circle().shift([-2, 0, 0]), b = new Square().shift([2, 0, 0]), c = new Dot();
  const finals = [pts(a), pts(b), pts(c)];
  const fin = new FadeIn(a, b, c, { shift: [0, 1, 0], rateFunc: linear });
  assert.ok(fin.mobject instanceof Group);
  assert.deepEqual(fin.mobject.submobjects, [a, b, c]);
  assert.deepEqual(fin.fadeMobjects, [a, b, c]);
  assert.deepEqual(fin.getMobjectsToIntroduce(), [a, b, c]);
  assert.deepEqual(fin.shiftVec, [0, 1, 0]);
  fin.begin();
  for (const m of [a, b, c]) assert.equal(m.strokeOpacity, 0);
  near(a.getCenter(), [-2, -1, 0]);
  near(b.getCenter(), [2, -1, 0]);
  fin.finish();
  [a, b, c].forEach((m, i) => nearPts(pts(m), finals[i]));

  // No config: every argument is a mobject.
  assert.deepEqual(new FadeIn(a, b).fadeMobjects, [a, b]);
  assert.throws(() => new (FadeIn as any)(a, { shift: [1, 0, 0] }, b), TypeError);

  const scene = new Scene();
  await scene.play(new FadeIn(a, b, c, { runTime: 0.2 }));
  assert.deepEqual(scene.mobjects, [a, b, c], "each one is added to the scene, not a wrapper group");
  await scene.play(new FadeOut(a, c, { runTime: 0.2 }));
  assert.deepEqual(scene.mobjects, [b], "each one is removed");
  assert.equal(a.strokeOpacity, 1, "opacity restored after leaving, as with one mobject");
});

test("other animations still reject a mobject in the config slot", () => {
  assert.throws(() => new (Animation as any)(new Circle(), new Square()), TypeError);
});

test("FadeInFromPoint grows out of the point; FadeOutToPoint shrinks into it", () => {
  const m = new Square().shift([2, 1, 0]);
  const final = pts(m);
  const fin = new FadeInFromPoint(m, [-1, -1, 0], { rateFunc: linear });
  assert.ok(fin instanceof FadeIn);
  fin.begin();
  for (const p of m.points) near(p, [-1, -1, 0]);
  fin.interpolate(0.5);
  near(m.getCenter(), [0.5, 0, 0]);
  close(m.getWidth(), 1);
  fin.finish();
  nearPts(pts(m), final);

  const fout = new FadeOutToPoint(m, [0, 3, 0], { rateFunc: linear });
  assert.ok(fout instanceof FadeOut);
  assert.ok(fout.isRemover());
  fout.begin();
  fout.interpolate(1);
  for (const p of m.points) near(p, [0, 3, 0]);
});

test("VFadeIn / VFadeOut / VFadeInThenOut change opacity only", () => {
  const m = new Circle({ fillOpacity: 0.6, strokeOpacity: 0.8 });
  const geometry = pts(m);
  const vin = new VFadeIn(m, { rateFunc: linear });
  assert.ok(vin.isIntroducer());
  assert.equal(vin.suspendMobjectUpdating, false, "the mobject's updaters keep running");
  vin.begin();
  assert.equal(m.fillOpacity, 0);
  assert.equal(m.strokeOpacity, 0);
  m.shift([1, 0, 0]); // moved by something else meanwhile
  vin.interpolate(0.5);
  close(m.fillOpacity, 0.3);
  close(m.strokeOpacity, 0.4);
  near(m.getCenter(), [1, 0, 0]);
  vin.finish();
  close(m.fillOpacity, 0.6);
  close(m.strokeOpacity, 0.8);
  m.shift([-1, 0, 0]);
  assert.deepEqual(pts(m).map((f) => f.length), geometry.map((f) => f.length));

  const vout = new VFadeOut(m, { rateFunc: linear });
  assert.ok(vout.isRemover());
  assert.ok(!vout.isIntroducer());
  vout.begin();
  close(m.fillOpacity, 0.6);
  vout.interpolate(0.5);
  close(m.fillOpacity, 0.3);
  vout.interpolate(1);
  assert.equal(m.strokeOpacity, 0);
  vout.finish();
  close(m.fillOpacity, 0.6);

  const both = new VFadeInThenOut(m);
  assert.ok(both.isRemover() && both.isIntroducer());
  both.begin();
  assert.equal(m.fillOpacity, 0);
  both.interpolate(0.5);
  close(m.fillOpacity, 0.6);
  both.interpolate(1);
  close(m.fillOpacity, 0);
});

test("the new animations are exported from the root", () => {
  for (const name of ["MaintainPositionRelativeTo", "Wait", "Add", "CountInFrom", "FadeInFromPoint", "FadeOutToPoint", "VFadeIn", "VFadeOut", "VFadeInThenOut"]) {
    assert.equal(typeof (root as any)[name], "function", `${name} is exported`);
  }
});
