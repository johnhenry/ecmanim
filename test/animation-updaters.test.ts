// turnAnimationIntoUpdater, cycleAnimation, mob.always and mob.fAlways (issue #131).
// CE: animation/updaters/mobject_update_utils.py at 3e19ee0; ManimGL: Mobject.always
// and Mobject.f_always at fafa083.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AnimationGroup, Circle, Create, Dot, FadeIn, FadeOut, Rotate, Scene, Square, Transform, ValueTracker, cycleAnimation, recordScene, snapshotSceneAt,
  turnAnimationIntoUpdater, LEFT, RIGHT, UP, PI,
} from "../src/index.ts";
import { linear } from "../src/animation/rate_functions.ts";

const FPS = 10;
const x = (m: any) => Math.round(m.getCenter()[0] * 1e6) / 1e6;
const move = (dot: any, by: number[], config = {}) => new Transform(dot, dot.copy().shift(by), { rateFunc: linear, ...config });

/** The x of the first mobject on every frame. */
async function xs(construct: (scene: Scene) => Promise<void>): Promise<number[]> {
  const rec = await recordScene(construct, { fps: FPS });
  return rec.frameTimes.map((_, i) => x(rec.snapshot(i)!.mobjects[0]));
}

test("the animation runs while the scene waits and plays, then lets go", async () => {
  const dot = new Dot();
  let left = -1;
  const got = await xs(async (scene) => {
    assert.equal(turnAnimationIntoUpdater(move(dot, [10, 0, 0])), dot);
    scene.add(dot);
    await scene.wait(0.5);
    await scene.play(new FadeIn(new Circle(), { runTime: 0.3 }));
    await scene.wait(0.4);
    left = dot.updaters.length;
  });
  assert.deepEqual(got, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10]);
  assert.equal(left, 0);
});

test("it shows the same as play() on every frame", async () => {
  const build = (scene: Scene) => { const s = new Square(); scene.add(s); return new Rotate(s, PI / 2, { runTime: 1 }); };
  const played = await recordScene(async (scene: Scene) => { await scene.play(build(scene)); }, { fps: FPS });
  const updated = await recordScene(async (scene: Scene) => { turnAnimationIntoUpdater(build(scene)); await scene.wait(1); }, { fps: FPS });
  assert.equal(updated.frameCount, played.frameCount);
  for (let i = 0; i < played.frameCount; i++) {
    const a = played.snapshot(i)!.mobjects[0].points, b = updated.snapshot(i)!.mobjects[0].points;
    a.forEach((p, k) => p.forEach((v, d) => assert.ok(Math.abs(v - b[k][d]) < 1e-9, `frame ${i}`)));
  }
});

test("delay, cycle and cycleAnimation", async () => {
  const run = (f: (dot: any) => void) => xs(async (scene) => { const dot = new Dot(); f(dot); scene.add(dot); await scene.wait(1); });
  assert.deepEqual(await run((d) => turnAnimationIntoUpdater(move(d, [3, 0, 0], { runTime: 0.3 }), { delay: 0.4 })), [0, 0, 0, 0, 1, 2, 3, 3, 3, 3]);
  const twice = [1, 2, 3, 4, 0, 1, 2, 3, 4, 0];
  assert.deepEqual(await run((d) => turnAnimationIntoUpdater(move(d, [5, 0, 0], { runTime: 0.5 }), { cycle: true })), twice);
  assert.deepEqual(await run((d) => cycleAnimation(move(d, [5, 0, 0], { runTime: 0.5 }))), twice);
  assert.deepEqual(await run((d) => cycleAnimation(move(d, [2, 0, 0], { runTime: 0.2 }), { delay: 0.6 })), [0, 0, 0, 0, 0, 0, 1, 0, 1, 0]);
});

test("a run time of 0 ends at once, also when cycling", async () => {
  for (const cycle of [false, true]) {
    const dot = new Dot();
    turnAnimationIntoUpdater(move(dot, [4, 0, 0], { runTime: 0 }), { cycle });
    dot.update(0.1);
    assert.equal(x(dot), 4);
    assert.equal(dot.updaters.length, 0);
  }
});

test("other updaters keep running, and .animate works", async () => {
  const dot = new Dot();
  let calls = 0;
  turnAnimationIntoUpdater(dot.animate({ rateFunc: linear }).shift([0, 2, 0]));
  dot.addUpdater(() => { calls++; });
  for (let i = 0; i < 12; i++) dot.update(0.1);
  assert.equal(calls, 12, "also on the frame that removes the first one");
  assert.ok(Math.abs(dot.getCenter()[1] - 2) < 1e-9);
});

test("a fade out ends invisible, and a group is refused", () => {
  const dot = new Dot();
  turnAnimationIntoUpdater(new FadeOut(dot));
  dot.update(2);
  assert.equal(dot.fillOpacity, 0);
  assert.throws(() => turnAnimationIntoUpdater(new AnimationGroup([new Create(new Circle())])), /no mobject of its own/);
});

test("a seek gives the frame that playing through gives", async () => {
  // Seeking runs construct() again from the start, so what the updater has
  // added up does not carry over from an earlier query.
  const construct = async (scene: Scene) => {
    const dot = new Dot();
    cycleAnimation(move(dot, [5, 0, 0], { runTime: 0.7 }));
    scene.add(dot);
    await scene.wait(1);
    await scene.play(new FadeIn(new Circle()));
    await scene.wait(1);
  };
  const rec = await recordScene(construct, { fps: FPS });
  for (const t of [2.7, 0.4, 1.5, 0.4]) {
    const snap = await snapshotSceneAt(construct, t, { fps: FPS });
    assert.equal(x(snap.mobjects[0]), x(rec.snapshotAt(t)!.mobjects[0]), `t = ${t}`);
  }
});

test("steps of any length lead to the same state", () => {
  const at = (...steps: number[]) => {
    const dot = new Dot();
    cycleAnimation(move(dot, [6, 0, 0], { runTime: 1 }));
    for (const dt of steps) dot.update(dt);
    return x(dot);
  };
  assert.equal(at(2.5), 3);
  assert.equal(at(...Array(75).fill(1 / 30)), 3);
  assert.equal(at(...Array(30).fill(1 / 30)), at(1), "exactly one round");
});

test("the cache key of a wait knows the animation and how far it is", async () => {
  const keys = async (build: (dot: any) => void, first = 0) => {
    const scene = new Scene({ fps: FPS, frameHandler: async () => {} } as any);
    const dot = new Dot();
    build(dot);
    scene.add(dot);
    if (first) await scene.wait(first);
    await scene.wait(0.3);
    return scene.playRecords.at(-1)!.hash;
  };
  const right = await keys((d) => cycleAnimation(move(d, RIGHT)));
  assert.equal(await keys((d) => cycleAnimation(move(d, RIGHT))), right, "stable");
  assert.notEqual(await keys((d) => cycleAnimation(move(d, LEFT))), right, "target");
  assert.notEqual(await keys((d) => turnAnimationIntoUpdater(move(d, RIGHT))), right, "cycle");
  assert.notEqual(await keys((d) => cycleAnimation(move(d, RIGHT, { runTime: 2 }))), right, "run time");
  // Both start their wait where the dot started, at another point of the round.
  assert.notEqual(await keys((d) => cycleAnimation(move(d, RIGHT, { rateFunc: () => 0 })), 0.4), await keys((d) => cycleAnimation(move(d, RIGHT, { rateFunc: () => 0 }))), "elapsed");
});

test("mob.always and mob.fAlways", () => {
  const dot = new Dot(), label = new Square({ sideLength: 1 });
  label.always.nextTo(dot, UP, { buff: 0 }).setOpacity(0.5);
  assert.equal(label.getCenter()[1], 0, "first on the next update");
  dot.shift([3, 0, 0]);
  label.update(0.1);
  assert.ok(Math.abs(label.getCenter()[0] - 3) < 1e-9 && label.getCenter()[1] > 0.5);
  assert.equal(label.updaters.length, 2, "one for each call");

  const tracker = new ValueTracker(0);
  dot.fAlways.setX(() => tracker.getValue());
  tracker.setValue(7);
  dot.update(0.1);
  assert.equal(x(dot), 7);

  assert.throws(() => dot.always.nextToo(label), /always: Dot has no method "nextToo"/);
  assert.throws(() => dot.fAlways.setX(3), /must be a function/);
  assert.equal(dot.always.then, undefined);
});

test("many animations on one mobject are read once each for the cache key", async () => {
  // Reading each one through all others grew with the factorial of their number: 6 s for eight.
  const scene = new Scene({ fps: FPS, frameHandler: async () => {} } as any);
  const dot = new Dot();
  let samples = 0;
  for (let i = 0; i < 12; i++) turnAnimationIntoUpdater(move(dot, [i, 0, 0], { runTime: 5, rateFunc: (t: number) => { samples++; return t; } }));
  scene.add(dot);
  samples = 0;
  await scene.wait({ duration: 0.1 });
  assert.equal(scene.playRecords[0].uncached, undefined);
  // 65 values, read twice, for each animation, and the frames themselves.
  assert.ok(samples < 12 * 2 * 65 + 100, `${samples} calls`);
});

test("a subclass with a field called always keeps it", () => {
  class Old extends Square { constructor() { super(); (this as any).always = "mine"; } }
  const old = new Old();
  assert.equal(old.always, "mine");
  assert.equal(old.copy().always, "mine");
  assert.equal(typeof new Square().always.shift, "function");
});
