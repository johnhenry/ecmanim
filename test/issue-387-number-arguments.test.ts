// #387: a wrong value in the place of a number gave NaN points: the mobject
// was gone, with no error. Now the CE name is taken, and the rest is refused.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/index.ts";
import * as V from "../src/core/math/vector.ts";
import { convert } from "../src/tools/py2ts.ts";

const e: any = E;
const { PI } = Math;
const points = (m: any) => m.getFamily().map((x: any) => x.points);
const shape = () => new e.VGroup(new e.Square().shift([1, 0.5, 0]), new e.Triangle());
const finite = (m: any) => points(m).flat(2).every(Number.isFinite);

function runBoth(build: (m: any) => any, plain: (m: any) => any): void {
  const a = shape(), b = shape();
  const one = build(a), two = plain(b);
  assert.equal(one.runTime, two.runTime);
  one.begin(); two.begin();
  for (const t of [0.2, 0.5, 0.9]) {
    one.interpolate(t); two.interpolate(t);
    assert.deepEqual(points(a), points(b));
    assert.ok(finite(a));
  }
  one.finish(); two.finish();
  assert.deepEqual(points(a), points(b));
}

test("Rotate takes the angle by name, with the other options beside it", () => {
  runBoth((m) => new e.Rotate(m, { angle: 2 }), (m) => new e.Rotate(m, 2));
  runBoth((m) => new e.Rotate(m, { radians: 2 }), (m) => new e.Rotate(m, 2));
  runBoth(
    (m) => new e.Rotate(m, { angle: 2, axis: [1, 0, 0], aboutPoint: [3, 0, 0], runTime: 4, rateFunc: e.rate_functions.linear }),
    (m) => new e.Rotate(m, 2, { axis: [1, 0, 0], aboutPoint: [3, 0, 0], runTime: 4, rateFunc: e.rate_functions.linear }),
  );
  runBoth((m) => new e.Rotate(m, { angle: 2 }, { runTime: 3 }), (m) => new e.Rotate(m, 2, { runTime: 3 }));
  // CE: Rotate(m, run_time=2) turns by PI.
  runBoth((m) => new e.Rotate(m, { runTime: 2 }), (m) => new e.Rotate(m, PI, { runTime: 2 }));
  runBoth((m) => new e.Rotate(m), (m) => new e.Rotate(m, PI));
});

test("a plain Rotate is what it was: every point turned about the centre by angle * smooth(t)", () => {
  const m = new e.Square().shift([1, 0.5, 0]), start = m.points.map((p: number[]) => [...p]), c = m.getCenter();
  const r = new e.Rotate(m, 1.5);
  r.begin(); r.interpolate(0.3);
  const angle = 1.5 * e.rate_functions.smooth(0.3);
  assert.deepEqual(m.points, start.map((p: number[]) => V.add(c, V.rotateVector(V.sub(p, c), angle, [0, 0, 1]))));
});

test("the other animations with a number after the mobject", () => {
  runBoth((m) => new e.ScaleInPlace(m, { scaleFactor: 2, runTime: 3 }), (m) => new e.ScaleInPlace(m, 2, { runTime: 3 }));
  const value = (A: any, arg: any, t: number) => {
    const d = new e.DecimalNumber(3), a = new A(d, arg);
    a.begin(); a.interpolate(t);
    return d.getValue();
  };
  assert.equal(value(e.ChangeDecimalToValue, { targetNumber: 7 }, 1), 7);
  assert.equal(value(e.ChangeDecimalToValue, { targetNumber: 7 }, 0.3), value(e.ChangeDecimalToValue, 7, 0.3));
  assert.equal(value(e.CountInFrom, { sourceNumber: 1 }, 0.3), value(e.CountInFrom, 1, 0.3));
  assert.equal(value(e.CountInFrom, { runTime: 2 }, 0.3), value(e.CountInFrom, 0, 0.3));
  for (const bad of [NaN, Infinity, {}, { foo: 1 }, "x", new e.Square(), () => 1]) {
    for (const [A, m] of [["Rotate", shape()], ["ScaleInPlace", shape()], ["ChangeDecimalToValue", new e.DecimalNumber(3)], ["CountInFrom", new e.DecimalNumber(3)]] as const) {
      // Without an angle or a source number the default counts, as in CE.
      if ((A === "Rotate" || A === "CountInFrom") && bad?.constructor === Object) continue;
      assert.throws(() => new e[A](m, bad), (x: any) => x instanceof TypeError && /finite number|Group/.test(x.message), `${A} ${String(bad)}`);
    }
  }
});

test("mobject methods take the CE name", () => {
  const same = (named: (m: any) => any, plain: (m: any) => any, make: () => any = shape) => {
    const a = make(), b = make();
    named(a); plain(b);
    assert.deepEqual(points(a), points(b), String(named));
    assert.ok(finite(a));
    assert.notDeepEqual(points(a), points(make()), String(named));
  };
  same((m) => m.rotate({ angle: 1, axis: [0, 1, 0], aboutPoint: [2, 0, 0] }), (m) => m.rotate(1, { axis: [0, 1, 0], aboutPoint: [2, 0, 0] }));
  same((m) => m.rotateAboutOrigin({ angle: 1 }), (m) => m.rotateAboutOrigin(1));
  same((m) => m.rotateAboutOrigin({ angle: 1, axis: [1, 0, 0] }), (m) => m.rotateAboutOrigin(1, [1, 0, 0]));
  same((m) => m.scale({ scaleFactor: 2, aboutPoint: [1, 1, 0] }), (m) => m.scale(2, { aboutPoint: [1, 1, 0] }));
  same((m) => m.setX({ x: 2 }), (m) => m.setX(2));
  same((m) => m.setY({ y: 2, direction: [0, 1, 0] }), (m) => m.setY(2, [0, 1, 0]));
  same((m) => m.setZ({ z: 2 }), (m) => m.setZ(2));
  same((m) => m.setWidth({ width: 1, stretch: true }), (m) => m.setWidth(1, true));
  same((m) => m.setHeight({ height: 1 }), (m) => m.setHeight(1));
  same((m) => m.scaleToFitWidth({ width: 1 }), (m) => m.scaleToFitWidth(1));
  same((m) => m.stretchToFitHeight({ height: 1 }), (m) => m.stretchToFitHeight(1));
  same((m) => m.spaceOutSubmobjects({ factor: 2 }), (m) => m.spaceOutSubmobjects(2));
  same((m) => m.toEdge([0, 1, 0], { buff: 0.1 }), (m) => m.toEdge([0, 1, 0], 0.1));
  same((m) => m.toEdge([0, 1, 0], {}), (m) => m.toEdge([0, 1, 0]));
  same((m) => m.toCorner([1, 1, 0], { buff: 0.1 }), (m) => m.toCorner([1, 1, 0], 0.1));
  same((m) => m.alignOnBorder([0, 1, 0], { buff: 0.1 }), (m) => m.alignOnBorder([0, 1, 0], 0.1));
  same((m) => m.roundCorners({ radius: 0.2 }), (m) => m.roundCorners(0.2), () => new e.Square());
  const line = () => new e.Line([0, 0, 0], [2, 1, 0]);
  same((m) => m.setAngle({ angle: 1, aboutPoint: [1, 0, 0] }), (m) => m.setAngle(1, { aboutPoint: [1, 0, 0] }), line);
  same((m) => m.setLength({ length: 1 }), (m) => m.setLength(1), line);
  same((m) => m.rotate({ angle: 1 }), (m) => m.rotate(1), () => new e.Text("ab"));
});

test("scale by name also scales strokes, tables and dots", () => {
  const s = new e.Square({ strokeWidth: 4 }).scale({ scaleFactor: 2, scaleStroke: true });
  assert.equal(s.strokeWidth, 8);
  const t = () => new e.Table([["a", "b"]]);
  assert.equal(t().scale({ scaleFactor: 2 }).h_buff, t().scale(2).h_buff);
  const d = () => new e.DotCloud([[0, 0, 0], [1, 0, 0]], { radius: 0.1 });
  assert.deepEqual([...d().scale({ scaleFactor: 2 }).radii], [...d().scale(2).radii]);
});

test("a wrong value is a TypeError that names the argument, and leaves the mobject alone", () => {
  const calls: Array<[string, (m: any, v: any) => any, RegExp]> = [
    ["rotate", (m, v) => m.rotate(v), /rotate\(\): the angle/],
    ["rotateAboutOrigin", (m, v) => m.rotateAboutOrigin(v), /angle/],
    ["scale", (m, v) => m.scale(v), /scale\(\): the factor/],
    ["scale per axis", (m, v) => m.scale([1, v ?? NaN, 1]), /scale\(\): each factor/],
    ["stretch", (m, v) => m.stretch(v, 0), /stretch\(\): the factor/],
    ["setX", (m, v) => m.setX(v), /setX\(\)/],
    ["setWidth", (m, v) => m.setWidth(v), /new width/],
    ["scaleToFitHeight", (m, v) => m.scaleToFitHeight(v), /new height/],
    ["toEdge", (m, v) => m.toEdge([0, 1, 0], v ?? NaN), /toEdge\(\): buff/],
    ["alignOnBorder", (m, v) => m.alignOnBorder([0, 1, 0], v ?? NaN), /alignOnBorder\(\): buff/],
    ["nextTo", (m, v) => m.nextTo([0, 0, 0], [0, 1, 0], { buff: v ?? NaN }), /nextTo\(\): buff/],
  ];
  for (const [name, call, message] of calls) {
    for (const bad of [NaN, Infinity, undefined, { foo: 1 }, "wide", new e.Square()]) {
      const m = shape(), before = points(shape());
      assert.throws(() => call(m, bad), (x: any) => x instanceof TypeError && message.test(x.message), `${name} ${String(bad)}`);
      assert.deepEqual(points(m), before, name);
    }
  }
  assert.throws(() => shape().rotate({ angel: 1 }), /got an object with angel/);
  assert.throws(() => shape().animate.rotate(NaN), TypeError);
  assert.throws(() => e.alwaysRotate(shape(), "fast"), TypeError);
  assert.throws(() => e.alwaysShift(shape(), [1, 0, 0], NaN), TypeError);
});

test("what worked before still does", () => {
  const same = (a: any, b: any) => assert.deepEqual(points(a), points(b));
  same(shape().scale("2"), shape().scale(2));
  same(shape().rotate(null), shape().rotate(0));
  same(shape().scale([2, undefined, 1]), shape().scale([2, 1, 1]));
  // 0 / 0 on a group without points.
  assert.doesNotThrow(() => new e.VGroup().scale(NaN).rotate(NaN).setX(NaN));
  assert.doesNotThrow(() => new e.VGroup().setWidth(undefined));
});

test("the number options of animations", () => {
  for (const make of [
    (v: any) => new e.FadeIn(shape(), { runTime: v }), (v: any) => new e.Create(shape(), { lagRatio: v }),
    (v: any) => new e.Transform(shape(), shape(), { pathArc: v }), (v: any) => new e.Rotating(shape(), { angle: v }),
    (v: any) => new e.Rotate(shape(), { angle: v }), (v: any) => new e.Indicate(shape(), { scaleFactor: v }),
    (v: any) => new e.Flash([0, 0, 0], { flashRadius: v }), (v: any) => new e.FadeOut(shape(), { scale: v }),
    (v: any) => new e.Circumscribe(shape(), { buff: v }), (v: any) => new e.Wiggle(shape(), { nWiggles: v }),
  ]) {
    assert.throws(() => make(NaN), TypeError, String(make));
    assert.throws(() => make({ a: 1 }), TypeError, String(make));
    assert.doesNotThrow(() => make(undefined));
    assert.doesNotThrow(() => make(null));
    assert.doesNotThrow(() => make(1));
  }
  assert.throws(() => new e.FadeIn(shape(), { runTime: NaN }), /FadeIn: runTime must be a finite number, got NaN/);
});

// Every animation with the number options it uses, besides runTime and lagRatio ("-": it has not both).
const sq = () => new e.Square(), other = () => new e.Circle().shift([2, 0, 0]), at = [1, 0, 0];
const OPTIONS: Array<[string, (config: any) => any, string]> = [
  ["FadeIn", (c) => new e.FadeIn(sq(), c), "scale"],
  ["FadeOut", (c) => new e.FadeOut(sq(), c), "scale"],
  ["Transform", (c) => new e.Transform(sq(), other(), c), "pathArc"],
  ["ReplacementTransform", (c) => new e.ReplacementTransform(sq(), other(), c), "pathArc"],
  ["TransformFromCopy", (c) => new e.TransformFromCopy(sq(), other(), c), "pathArc"],
  ["ClockwiseTransform", (c) => new e.ClockwiseTransform(sq(), other(), c), "pathArc"],
  ["CounterclockwiseTransform", (c) => new e.CounterclockwiseTransform(sq(), other(), c), "pathArc"],
  ["MoveToTarget", (c) => { const m = sq(); m.generateTarget(); return new e.MoveToTarget(m, c); }, "pathArc"],
  ["Restore", (c) => new e.Restore(sq().saveState(), c), "pathArc"],
  ["ApplyFunction", (c) => new e.ApplyFunction((m: any) => m.shift(at), sq(), c), "pathArc"],
  ["ApplyPointwiseFunction", (c) => new e.ApplyPointwiseFunction((p: any) => p, sq(), c), "pathArc"],
  ["ApplyPointwiseFunctionToCenter", (c) => new e.ApplyPointwiseFunctionToCenter((p: any) => p, sq(), c), "pathArc"],
  ["ApplyMatrix", (c) => new e.ApplyMatrix([[1, 1], [0, 1]], sq(), c), "pathArc"],
  ["ApplyComplexFunction", (c) => new e.ApplyComplexFunction((z: any) => z, sq(), c), "pathArc"],
  ["FadeToColor", (c) => new e.FadeToColor(sq(), "#ff0000", c), "pathArc"],
  ["Shift", (c) => e.Shift(sq(), at, c), "pathArc"],
  ["MoveTo", (c) => e.MoveTo(sq(), at, c), "pathArc"],
  ["ScaleAnim", (c) => e.ScaleAnim(sq(), 2, c), "pathArc"],
  ["ScaleInPlace", (c) => new e.ScaleInPlace(sq(), 2, c), "pathArc"],
  ["FadeTransform", (c) => new e.FadeTransform(sq(), other(), c), "pathArc dimToMatch"],
  ["FadeTransformPieces", (c) => new e.FadeTransformPieces(shape(), shape(), c), "pathArc dimToMatch"],
  ["CyclicReplace", (c) => new e.CyclicReplace(sq(), other(), c), "pathArc"],
  ["Swap", (c) => new e.Swap(sq(), other(), c), "pathArc"],
  ["TransformMatchingShapes", (c) => new e.TransformMatchingShapes(shape(), shape(), c), "pathArc"],
  ["TransformMatchingAuto", (c) => new e.TransformMatchingAuto([sq()], [other()], c), "pathArc"],
  ["TurnInsideOut", (c) => new e.TurnInsideOut(sq(), c), "pathArc"],
  ["GrowFromPoint", (c) => new e.GrowFromPoint(sq(), at, c), ""],
  ["GrowFromCenter", (c) => new e.GrowFromCenter(sq(), c), ""],
  ["GrowFromEdge", (c) => new e.GrowFromEdge(sq(), at, c), ""],
  ["GrowArrow", (c) => new e.GrowArrow(new e.Arrow([0, 0, 0], [2, 0, 0]), c), ""],
  ["SpinInFromNothing", (c) => new e.SpinInFromNothing(sq(), c), "angle"],
  ["ShrinkToCenter", (c) => new e.ShrinkToCenter(sq(), c), ""],
  ["Rotating", (c) => new e.Rotating(sq(), c), "angle radians"],
  ["Rotate", (c) => new e.Rotate(sq(), c), "angle radians"],
  ["MoveAlongPath", (c) => new e.MoveAlongPath(sq(), other(), c), "autoRotateOffset"],
  ["Indicate", (c) => new e.Indicate(sq(), c), "scaleFactor"],
  ["Flash", (c) => new e.Flash(at, c), "numLines lineLength flashRadius lineStrokeWidth timeWidth"],
  ["Wiggle", (c) => new e.Wiggle(sq(), c), "scaleValue rotationAngle nWiggles"],
  ["WiggleOutThenIn", (c) => new e.WiggleOutThenIn(sq(), c), "scaleValue rotationAngle nWiggles"],
  ["Circumscribe", (c) => new e.Circumscribe(sq(), c), "buff strokeWidth timeWidth"],
  ["FocusOn", (c) => new e.FocusOn(at, c), "startRadius flashRadius fillOpacity strokeWidth"],
  ["ClockPassesTime", (c) => new e.ClockPassesTime(new e.Clock(), c), "hoursPassed"],
  ["DrawBorderThenFill", (c) => new e.DrawBorderThenFill(sq(), c), "strokeWidth"],
  ["AddTextLetterByLetter", (c) => new e.AddTextLetterByLetter(new e.Text("ab"), c), "timePerChar"],
  ["RemoveTextLetterByLetter", (c) => new e.RemoveTextLetterByLetter(new e.Text("ab"), c), "timePerChar"],
  ["AddTextWordByWord", (c) => new e.AddTextWordByWord(new e.Text("ab"), c), "timePerChar"],
  ["TypeWithCursor", (c) => new e.TypeWithCursor(new e.Text("ab"), sq(), c), "timePerChar"],
  ["Untype", (c) => new e.Untype(new e.Text("ab"), c), "timePerChar"],
  ["UntypeWithCursor", (c) => new e.UntypeWithCursor(new e.Text("ab"), sq(), c), "timePerChar"],
  ["SpiralIn", (c) => new e.SpiralIn(shape(), c), "scaleFactor fadeInFraction"],
  ["PhaseFlow", (c) => new e.PhaseFlow((p: any) => p, sq(), c), "virtualTime"],
  ["ShowPassingFlash", (c) => new e.ShowPassingFlash(sq(), c), "timeWidth"],
  ["ShowPassingFlashWithThinningStrokeWidth", (c) => new e.ShowPassingFlashWithThinningStrokeWidth(sq(), c), "timeWidth nSegments"],
  ["ApplyWave", (c) => new e.ApplyWave(sq(), c), "amplitude wavelength timeWidth ripples"],
  ["Blink", (c) => new e.Blink(sq(), c), "timeOn timeOff blinks"],
  ["FlashAround", (c) => new e.FlashAround(sq(), c), "buff strokeWidth timeWidth"],
  ["FlashUnder", (c) => new e.FlashUnder(sq(), c), "buff strokeWidth timeWidth"],
  ["ShowCreationThenDestruction", (c) => new e.ShowCreationThenDestruction(sq(), c), "timeWidth"],
  ["ShowPassingFlashAround", (c) => new e.ShowPassingFlashAround(sq(), c), "buff strokeWidth timeWidth"],
  ["ShowCreationThenDestructionAround", (c) => new e.ShowCreationThenDestructionAround(sq(), c), "buff strokeWidth timeWidth"],
  ["ShowCreationThenFadeAround", (c) => new e.ShowCreationThenFadeAround(sq(), c), "buff strokeWidth"],
  ["CircleIndicate", (c) => new e.CircleIndicate(sq(), c), "scaleFactor buff strokeWidth"],
  ["FlashyFadeIn", (c) => new e.FlashyFadeIn(sq(), c), "strokeWidth fadeLag timeWidth"],
  ["Broadcast", (c) => new e.Broadcast(sq(), c), "nMobjects initialOpacity finalOpacity initialWidth finalWidth"],
  ["Repeat", (c) => new e.Repeat(new e.FadeIn(sq()), { count: 2, ...c }), "count repeatDelay"],
  ["Succession", (c) => new e.Succession([new e.FadeIn(sq())], c), ""],
  ["AnimationGroup", (c) => new e.AnimationGroup([new e.FadeIn(sq())], c), ""],
  ["LaggedStart", (c) => new e.LaggedStart([new e.FadeIn(sq())], c), ""],
  ["LaggedStartMap", (c) => new e.LaggedStartMap((m: any) => new e.FadeIn(m), [sq()], c), ""],
  ["ChangeSpeed", (c) => new e.ChangeSpeed(new e.FadeIn(sq()), { 0.5: 2 }, c), ""],
  ["CameraFrameTween", (c) => new e.CameraFrameTween(new e.Rectangle(), { width: 3 }, c), ""],
  ["tweenTo", (c) => e.tweenTo(sq(), { x: 1 }, c.duration), "duration -"],
  ["TweenChain.wait", (c) => e.tweenTo(sq(), { x: 1 }, 1).wait(c.duration ?? 1).back(1), "duration -"],
  ["TweenChain.back", (c) => e.tweenTo(sq(), { x: 1 }, 1).back(c.duration ?? 1), "duration -"],
  ["tweenSignal", (c) => e.tweenSignal(() => 0, 1, c.duration), "duration -"],
  ["CameraFrameTween to", (c) => new e.CameraFrameTween(new e.Rectangle(), c), "width height roll -"],
  ["Wait", (c) => new e.Wait(c.runTime), "runTime -"],
  ["SequenceAnimation", (c) => new e.SequenceAnimation(new e.FadeIn(sq()), c), "from durationInFrames fps -"],
  ["crossFade", (c) => e.crossFade(sq(), other(), c), "runTime overlap fps -"],
  ["Slide", (c) => new e.Slide(sq(), other(), c), "runTime overlap fps -"],
  ["Wipe", (c) => new e.Wipe(sq(), other(), c), "runTime overlap fps -"],
  ["springTween", (c) => e.springTween({ mass: 1, stiffness: 5, damping: 1, ...c }, 0, 1, () => {}), "mass stiffness damping -"],
  ["Wait", (c) => new e.Wait(c), ""],
  ["flipFrom", (c) => e.flipFrom(e.flipGetState([sq()]), [other()], c), ""],
];

test("every number option of every animation refuses what is not a number", () => {
  // These two refused it before, with a RangeError.
  const already = ["Repeat count", "ClockPassesTime hoursPassed"], missing: string[] = [];
  for (const [name, make, own] of OPTIONS) {
    const keys = own.split(" ").filter((k) => k && k !== "-");
    if (!own.endsWith("-")) keys.push("runTime", "lagRatio");
    try { make({}); } catch (x) { missing.push(`${name}: ${x}`); continue; }
    for (const key of keys) for (const bad of ["x", NaN]) {
      try { make({ [key]: bad }); missing.push(`${name} ${key} ${bad}`); }
      catch (x: any) { if (!(x instanceof TypeError && x.message.includes(`${key} must be a finite number, got`)) && !already.includes(`${name} ${key}`)) missing.push(`${name} ${key} ${bad}: ${x.name}: ${x.message}`); }
    }
  }
  assert.deepEqual(missing, []);
});

test("play() and wait() refuse a length that is not a number", async () => {
  const s = new e.Scene();
  await assert.rejects(s.play(new e.FadeIn(shape()), { runTime: NaN }), /play\(\): runTime/);
  await assert.rejects(s.wait(NaN), /wait\(\): the duration/);
  assert.equal(s.time, 0);
});

test("what py2ts writes for keyword arguments runs", async () => {
  const code = String(convert([
    "from manim import *", "class A(Scene):", "    def construct(self):", "        a = Square()",
    "        a.to_edge(UP, buff=0.3)", "        a.scale(scale_factor=0.5)", "        a.set_x(x=2)",
    "        a.rotate(angle=PI / 3)", "        self.add(a)", "        self.play(Rotate(a, angle=PI / 2, run_time=0.2))", "",
  ].join("\n")));
  const body = code.slice(code.indexOf("async construct() {") + 19, code.lastIndexOf("}", code.lastIndexOf("}") - 1));
  const names = ["Square", "UP", "PI", "Rotate"];
  const scene = new e.Scene();
  await new Function(...names, `return (async function () {${body}})`)(...names.map((n) => e[n] ?? Math.PI)).call(scene);
  const got = scene.mobjects[0];
  const want = new e.Square().toEdge([0, 1, 0], 0.3).scale(0.5).setX(2).rotate(PI / 3).rotate(PI / 2);
  points(got).flat(2).forEach((x: number, i: number) => assert.ok(Math.abs(x - points(want).flat(2)[i]) < 1e-9));
});
