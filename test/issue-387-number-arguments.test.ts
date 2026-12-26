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
