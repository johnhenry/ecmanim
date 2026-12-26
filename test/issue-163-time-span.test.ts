// #163 first slice: `timeSpan` on any Animation (ManimGL's time_span).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import {
  Square, Circle, Animation, AnimationGroup, Succession, FadeIn, FadeOut, Rotate, timeSpannedAlpha,
} from "../src/index.ts";
import { linear, smooth } from "../src/animation/rate_functions.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

function tracing(fps = 10) {
  const s = new Scene({ fps });
  const sq = new Square(), c = new Circle();
  const trace: number[][] = [];
  s.frameHandler = async () => { trace.push([+sq.getCenter()[0].toFixed(9), +c.getCenter()[1].toFixed(9)]); };
  s.add(sq, c);
  return { s, sq, c, trace };
}

test("without timeSpan a play renders the frames and cache keys it rendered before", async () => {
  // Recorded on main at 9d0aa0d with this same sequence of calls. The
  // hashes again for #275, which put what an animation does in the key, and the
  // last one for #381: the FadeIn begins after the FadeOut now, so it draws other frames.
  const { s, sq, c, trace } = tracing();
  await s.play(sq.animate.shift([2, 0, 0]), c.animate.shift([0, 1, 0]));
  await s.play(new AnimationGroup([sq.animate.shift([1, 0, 0]), c.animate.shift([0, 1, 0])], { lagRatio: 0.5 }), { _playConfig: true, runTime: 0.8 });
  await s.play(new Succession([new FadeOut(sq), new FadeIn(sq)]));
  assert.deepEqual(s.playRecords, [
    { index: 0, kind: "play", hash: "a0732cef", startFrame: 0, endFrame: 10 },
    { index: 1, kind: "play", hash: "167b7b84", startFrame: 10, endFrame: 18 },
    { index: 2, kind: "play", hash: "0337a078", startFrame: 18, endFrame: 38 },
  ]);
  assert.deepEqual(trace.slice(0, 18), [
    [0.022893159, 0.01144658], [0.08257132, 0.04128566], [0.22807306, 0.11403653], [0.531613156, 0.265806578], [1, 0.5],
    [1.468386844, 0.734193422], [1.77192694, 0.88596347], [1.91742868, 0.95871434], [1.977106841, 0.98855342], [2, 1],
    [2.03587509, 1], [2.218937926, 1], [2.653408343, 1.00581666], [2.929896283, 1.070103717], [2.99418334, 1.346591657],
    [3, 1.781062074], [3, 1.96412491], [3, 2],
  ]);
  // An animation without the option has no timeSpan property and no interpolate of its own.
  const a = new FadeIn(c, { runTime: 2 });
  assert.equal("timeSpan" in a, false);
  assert.equal(Object.getOwnPropertyNames(a).includes("interpolate"), false);
  assert.equal(a.getRunTime(), 2);
  assert.equal(a.setRunTime(0.5).runTime, 0.5);
});

test("timeSpannedAlpha: 0 before the window, 1 after it, linear inside; no window leaves alpha alone", () => {
  assert.equal(timeSpannedAlpha(0.3, 2), 0.3);
  assert.equal(timeSpannedAlpha(0.3, 2, null), 0.3);
  assert.equal(timeSpannedAlpha(0, 4, [1, 3]), 0);
  assert.equal(timeSpannedAlpha(0.25, 4, [1, 3]), 0);
  near(timeSpannedAlpha(0.5, 4, [1, 3]), 0.5);
  assert.equal(timeSpannedAlpha(0.75, 4, [1, 3]), 1);
  assert.equal(timeSpannedAlpha(1, 4, [1, 3]), 1);
  // A run time shorter than the window's end counts as the end, so alpha 1 always completes.
  assert.equal(timeSpannedAlpha(1, 1, [1, 3]), 1);
  near(timeSpannedAlpha(0.5, 1, [1, 3]), 0.25);
});

test("an animation with timeSpan moves only inside its window, with its rate function spread over it", async () => {
  const { s, sq, trace } = tracing();
  await s.play(sq.animate({ timeSpan: [0.5, 1.5], runTime: 2, rateFunc: linear }).shift([2, 0, 0]));
  assert.equal(trace.length, 20);
  const xs = trace.map((t) => t[0]);
  for (let f = 0; f < 5; f++) assert.equal(xs[f], 0, `frame ${f} is before the window`);
  near(xs[5], 0.2); // t = 0.6 s: 10% of the window
  near(xs[9], 1.0); // t = 1.0 s: half
  near(xs[14], 2.0); // t = 1.5 s: the end
  for (let f = 14; f < 20; f++) near(xs[f], 2);
  near(s.time, 2);

  // With the default (smooth) rate function the curve is the smooth curve over the window.
  const b = tracing();
  await b.s.play(b.sq.animate({ timeSpan: [0.5, 1.5], runTime: 2 }).shift([2, 0, 0]));
  near(b.trace[9][0], 2 * smooth(0.5), 1e-8);
  near(b.trace[6][0], 2 * smooth(0.2), 1e-8);
});

test("the run time is at least the window's end: at construction, through setRunTime, and under play({ runTime })", async () => {
  const sq = new Square();
  const a = new FadeIn(sq, { timeSpan: [1, 3] });
  assert.deepEqual(a.timeSpan, [1, 3]);
  assert.equal(a.runTime, 3);
  assert.equal(a.getRunTime(), 3);
  assert.equal(new FadeIn(sq, { timeSpan: [1, 3], runTime: 5 }).runTime, 5);
  assert.equal(a.setRunTime(2).runTime, 3);
  assert.equal(a.setRunTime(4).runTime, 4);

  // play's runTime override does not clip the window: the segment is extended to its end.
  const { s, sq: q, c, trace } = tracing();
  await s.play(
    q.animate({ timeSpan: [1, 1.5], rateFunc: linear }).shift([2, 0, 0]),
    c.animate({ rateFunc: linear }).shift([0, 1, 0]),
    { _playConfig: true, runTime: 1 },
  );
  assert.equal(trace.length, 15, "max(1 s override, 1.5 s window end)");
  near(s.time, 1.5);
  near(trace[9][1], 1, 1e-8);   // the animation without a window took the 1 s override
  assert.equal(trace[9][0], 0);
  near(trace[11][0], 0.8, 1e-8); // t = 1.2 s: 40% of the window
  near(trace[14][0], 2);
  // An override longer than the window is taken as it is.
  const long = tracing();
  await long.s.play(long.sq.animate({ timeSpan: [0, 0.5] }).shift([1, 0, 0]), { _playConfig: true, runTime: 2 });
  assert.equal(long.trace.length, 20);
  near(long.trace[4][0], 1);
});

test("timeSpan reaches animations that override interpolate(), group children, and a group's own window", async () => {
  // Driven by hand (begin / interpolate / finish), as a timeline or a test does: still before the window.
  const sq = new Square();
  const before = JSON.stringify(sq.points);
  const rot = new Rotate(sq, Math.PI / 2, { timeSpan: [1, 2], rateFunc: linear });
  rot.begin();
  rot.interpolate(0.5); // t = 1.0 s: window start
  assert.equal(JSON.stringify(sq.points), before);
  rot.interpolate(0.75); // t = 1.5 s: half the turn
  const p = sq.points[0];
  rot.finish();
  assert.notEqual(JSON.stringify(sq.points), before);
  assert.notDeepEqual(sq.points[0], p);

  // A child with a window inside a group: the group allots it max(runTime, end) seconds.
  const { s, sq: q, c, trace } = tracing();
  const group = new AnimationGroup([
    q.animate({ timeSpan: [0.5, 1], rateFunc: linear }).shift([2, 0, 0]),
    c.animate({ runTime: 1, rateFunc: linear }).shift([0, 1, 0]),
  ]);
  assert.equal(group.runTime, 1);
  await s.play(group);
  assert.equal(trace.length, 10);
  assert.equal(trace[4][0], 0);
  near(trace[4][1], 0.5, 1e-8);
  near(trace[7][0], 1.2, 1e-8);
  near(trace[9][0], 2);

  // A window on the group itself delays every child. AnimationGroup overrides interpolate(): the window still applies.
  const g = tracing();
  const windowed = new AnimationGroup([g.sq.animate({ rateFunc: linear }).shift([2, 0, 0])], { timeSpan: [1, 2] });
  assert.equal(windowed.runTime, 2);
  await g.s.play(windowed);
  assert.equal(g.trace.length, 20);
  assert.equal(g.trace[9][0], 0);
  near(g.trace[14][0], 1, 1e-8);
  near(g.trace[19][0], 2);
});

test("a spawned task runs a windowed animation for max(runTime, end)", async () => {
  const { s, sq, trace } = tracing();
  s.spawn(function* () { yield sq.animate({ timeSpan: [0.5, 1], rateFunc: linear }).shift([2, 0, 0]).build(); });
  await s.wait(1.5);
  assert.equal(trace[3][0], 0);
  near(trace[9][0], 2, 1e-6);
  near(trace[14][0], 2, 1e-6);
});

test("the window is part of the cache key, alone and inside a group", async () => {
  const key = async (make: (sq: any) => any) => {
    const s = new Scene({ fps: 10 });
    s.frameHandler = async () => {};
    const sq = new Square();
    s.add(sq);
    await s.play(make(sq));
    return s.playRecords[0].hash;
  };
  const a = await key((sq) => new FadeOut(sq, { runTime: 2, timeSpan: [0, 1] }));
  const b = await key((sq) => new FadeOut(sq, { runTime: 2, timeSpan: [1, 2] }));
  const plain = await key((sq) => new FadeOut(sq, { runTime: 2 }));
  assert.notEqual(a, b);
  assert.notEqual(a, plain);
  assert.equal(plain, await key((sq) => new FadeOut(sq, { runTime: 2 })));
  const ga = await key((sq) => new AnimationGroup([new FadeOut(sq, { runTime: 2, timeSpan: [0, 1] })]));
  const gb = await key((sq) => new AnimationGroup([new FadeOut(sq, { runTime: 2, timeSpan: [1, 2] })]));
  assert.notEqual(ga, gb);
});

test("a malformed timeSpan throws; play({ until }) that ends before the window throws", async () => {
  const sq = new Square();
  for (const bad of [[1, 1], [2, 1], [-1, 1], [0, Infinity], [0], [0, 1, 2], "0,1", [NaN, 1]] as any[]) {
    assert.throws(() => new FadeIn(sq, { timeSpan: bad }), RangeError, JSON.stringify(bad));
  }
  assert.equal(new Animation(sq, { timeSpan: undefined }).runTime, 1);
  const { s, sq: q } = tracing();
  await assert.rejects(() => s.play(q.animate({ timeSpan: [1, 3] }).shift([1, 0, 0]), { _playConfig: true, until: 2 }), /timeSpan end/);
});

// --- indication compositions (ManimGL) ---
import { FlashAround, FlashUnder, ShowCreationThenFadeOut, ShowPassingFlash, Succession as Succ } from "../src/index.ts";

test("FlashAround / FlashUnder flash along a temporary path that is added, then removed; the mobject is untouched", async () => {
  const s = new Scene({ fps: 10 });
  const seen: number[] = [];
  const sq = new Square({ sideLength: 2 }).moveTo([1, 1, 0]);
  s.add(sq);
  const before = JSON.stringify(sq.points);
  const flash = new FlashAround(sq, { buff: 0.25, color: "#ff0000", strokeWidth: 6 });
  s.frameHandler = async (mobs: any[]) => { seen.push(mobs.includes(flash.path) ? 1 : 0); };
  assert.ok(flash instanceof ShowPassingFlash);
  assert.equal(flash.timeWidth, 1);
  near(flash.path.getWidth(), 2.5);
  near(flash.path.getHeight(), 2.5);
  assert.deepEqual(flash.path.getCenter().map((v: number) => +v.toFixed(9)), [1, 1, 0]);
  assert.equal(flash.path.strokeWidth, 6);
  await s.play(flash);
  assert.equal(seen.length, 10);
  assert.ok(seen.every((v) => v === 1), "the path is in the scene while the flash runs");
  assert.equal(s.mobjects.includes(flash.path), false, "and gone afterwards");
  assert.equal(s.mobjects.includes(sq), true);
  assert.equal(JSON.stringify(sq.points), before);

  const under = new FlashUnder(sq, { timeWidth: 0.3 });
  assert.ok(under instanceof FlashAround);
  assert.equal(under.timeWidth, 0.3);
  near(under.path.getWidth(), 2);
  near(under.path.getCenter()[1], 0 - 0.1);
  // A fixed-in-frame target gets a fixed-in-frame path.
  const fixed = new Square();
  (fixed as any)._fixedInFrame = true;
  assert.equal(new FlashAround(fixed).path._fixedInFrame, true);
});

test("ShowCreationThenFadeOut draws, fades and removes the mobject", async () => {
  const s = new Scene({ fps: 10 });
  s.frameHandler = async () => {};
  const c = new Circle();
  const anim = new ShowCreationThenFadeOut(c);
  assert.ok(anim instanceof Succ);
  assert.equal(anim.runTime, 2);
  await s.play(anim);
  assert.equal(s.mobjects.includes(c), false);
  assert.equal(new ShowCreationThenFadeOut(new Circle(), { runTime: 1 }).runTime, 1);
});

import {
  ShowCreationThenDestruction, ShowPassingFlashAround, ShowCreationThenDestructionAround, ShowCreationThenFadeAround,
  CircleIndicate, WiggleOutThenIn, Wiggle,
} from "../src/index.ts";

test("ShowCreationThenDestruction draws the path whole by mid-way, then erases it from its start", async () => {
  const s = new Scene({ fps: 10 });
  const c = new Circle();
  const windows: number[][] = [];
  s.frameHandler = async () => { windows.push([c.strokeStart, c.strokeEnd]); };
  await s.play(new ShowCreationThenDestruction(c, { rateFunc: linear, runTime: 1.2 }));
  near(windows[1][0], 0); near(windows[1][1], 0.5, 1e-8);
  near(windows[5][0], 0); near(windows[5][1], 1);
  near(windows[9][0], 0.5, 1e-8); near(windows[9][1], 1);
  assert.equal(s.mobjects.includes(c), false);
  assert.deepEqual([c.strokeStart, c.strokeEnd], [0, 1], "the stroke is whole again for a later use");
});

test("the *Around animations and CircleIndicate use a temporary path; the mobject is untouched", async () => {
  const cases: Array<[any, number]> = [[ShowPassingFlashAround, 2.2], [ShowCreationThenDestructionAround, 2.2], [ShowCreationThenFadeAround, 2.2], [CircleIndicate, 2.5 / 1.2]];
  for (const [Cls, width] of cases) {
    const s = new Scene({ fps: 10 });
    const sq = new Square({ sideLength: 2, strokeWidth: 0 }).moveTo([1, 1, 0]);
    s.add(sq);
    const before = JSON.stringify([sq.points, sq.strokeWidth, sq.strokeOpacity]);
    const anim = new Cls(sq);
    near(anim.path.getWidth(), width, 1e-3);
    let shown = 0;
    s.frameHandler = async (mobs: any[]) => { if (mobs.includes(anim.path)) shown++; };
    await s.play(anim);
    assert.ok(shown > 0, `${Cls.name}: path shown`);
    assert.deepEqual(s.mobjects, [sq], `${Cls.name}: only the mobject is left`);
    assert.equal(JSON.stringify([sq.points, sq.strokeWidth, sq.strokeOpacity]), before, Cls.name);
    const fixed = new Square();
    (fixed as any)._fixedInFrame = true;
    assert.equal(new Cls(fixed).path._fixedInFrame, true, Cls.name);
  }
  assert.equal(new ShowPassingFlashAround(new Square()).timeWidth, 0.1);
  assert.equal(new ShowCreationThenDestructionAround(new Square(), { timeWidth: 1.5 }).timeWidth, 1.5);
  assert.equal(WiggleOutThenIn, Wiggle);
});

test("CircleIndicate grows by scaleFactor to its full size mid-way and back", async () => {
  const s = new Scene({ fps: 10 });
  const sq = new Square({ sideLength: 2 });
  const anim = new CircleIndicate(sq, { rateFunc: (t: number) => 1 - Math.abs(2 * t - 1), buff: 0.5, scaleFactor: 1.5, strokeWidth: 6 });
  const seen: number[][] = [];
  s.frameHandler = async () => { seen.push([anim.path.getWidth(), anim.path.strokeWidth]); };
  await s.play(anim);
  near(seen[4][0], 3, 1e-3); near(seen[4][1], 6, 1e-6);
  near(seen[9][0], 2, 1e-3); near(seen[9][1], 0, 1e-6);
});

import { TurnInsideOut, FlashyFadeIn, VGroup, Text, rate_functions } from "../src/index.ts";

test("TurnInsideOut: the points change places along an arc, and the picture at the end is the same", async () => {
  const s = new Scene({ fps: 10 });
  const inner = new Circle().shift([3, 0, 0]);
  const g = new VGroup(new Square({ sideLength: 2 }), inner);
  s.add(g);
  const start = g.submobjects.map((m: any) => m.points.map((p: number[]) => [...p]));
  const anim = new TurnInsideOut(g, { rateFunc: linear });
  near(anim.pathArc, Math.PI / 2);
  anim.begin();
  anim.interpolate(0.5);
  // Half of a quarter-circle arc between a point and its opposite number.
  const p = start[0][1], q = start[0][start[0].length - 2], dx = q[0] - p[0], dy = q[1] - p[1];
  const bow = Math.tan(Math.PI / 8) / 2;
  near(g.submobjects[0].points[1][0], (p[0] + q[0]) / 2 + dy * bow, 1e-9);
  near(g.submobjects[0].points[1][1], (p[1] + q[1]) / 2 - dx * bow, 1e-9);
  anim.finish();
  g.submobjects.forEach((m: any, i: number) => {
    const back = [...m.points].reverse();
    back.forEach((pt: number[], j: number) => pt.forEach((x, k) => near(x, start[i][j][k], 1e-9)));
  });
  new TurnInsideOut(new Text("a")); // no outline: nothing to turn, no error
});

test("FlashyFadeIn: a fade with a flash along the outlines, which is gone at the end", async () => {
  const s = new Scene({ fps: 10 });
  const g = new VGroup(new Square({ fillOpacity: 0.8, strokeWidth: 0 }), new Circle({ fillOpacity: 0.5 }));
  const anim = new FlashyFadeIn(g, { strokeWidth: 5, fadeLag: 0.5, rateFunc: linear });
  assert.equal(anim.runTime, 1);
  const seen: any[] = [];
  s.frameHandler = async (mobs: any[]) => {
    const o = anim.outline.submobjects[0];
    seen.push([mobs.includes(anim.outline), o.fillOpacity, o.strokeWidth, o.strokeStart, o.strokeEnd, g.submobjects[0].fillOpacity]);
  };
  await s.play(anim);
  assert.ok(seen.slice(0, 9).every((x) => x[0] === true && x[1] === 0 && x[2] === 5), JSON.stringify(seen));
  near(seen[3][5], 0, 1e-9);              // before the lag is over
  near(seen[7][5], 0.8 * 0.6, 1e-9);      // (0.8 - 0.5) / 0.5 of the way
  assert.notDeepEqual(seen[2].slice(3, 5), seen[6].slice(3, 5), "the flash moves");
  assert.deepEqual(s.mobjects, [g]);
  near((g.submobjects[0] as any).fillOpacity, 0.8);
  assert.equal((g.submobjects[0] as any).strokeWidth, 0, "the mobject keeps its own stroke");
  // The default easing of the fade is smooth.
  const d = new FlashyFadeIn(new Square({ fillOpacity: 1 }));
  d.begin(); d.interpolate(0.3);
  near((d.animations[0] as any).mobject.fillOpacity, rate_functions.smooth(0.3), 1e-9);
  assert.throws(() => new FlashyFadeIn(new Square(), { fadeLag: 1 }), RangeError);
  assert.notEqual(new FlashyFadeIn(new Square(), { fadeLag: 0.2 })._hashExtra(), new FlashyFadeIn(new Square(), { fadeLag: 0.4 })._hashExtra());
});
