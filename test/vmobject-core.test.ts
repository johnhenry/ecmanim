// Core VMobject parity: smoothing, anchors, winding, arc length, partials,
// curve insertion, point reversal, background stroke, subcurves.

import { test } from "node:test";
import assert from "node:assert/strict";
import { VMobject } from "../src/mobject/VMobject.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { VMobjectFromSVGPath } from "../src/mobject/svg_mobject.ts";
import { AnimatedBoundary } from "../src/animation/changing.ts";
import * as V from "../src/core/math/vector.ts";

test("setPointsSmoothly passes through the given anchors", () => {
  const anchors = [[0, 0, 0], [1, 2, 0], [3, -1, 0], [4, 1, 0]];
  const vm = new VMobject().setPointsSmoothly(anchors);
  const got = vm.getAnchors();
  assert.equal(got.length, anchors.length);
  for (let i = 0; i < anchors.length; i++) {
    assert.ok(V.equals(got[i], anchors[i] as number[], 1e-6),
      `anchor ${i} mismatch: ${got[i]} vs ${anchors[i]}`);
  }
});

test("setPointsSmoothly is C1-ish (handles collinear across shared anchor)", () => {
  const anchors = [[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]];
  const vm = new VMobject().setPointsSmoothly(anchors);
  const [, h1s, h2s, a1s] = vm.getAnchorsAndHandles();
  // At an interior shared anchor, the incoming handle (h2 of curve i) and the
  // outgoing handle (h1 of curve i+1) should be roughly reflected through it.
  for (let i = 0; i < a1s.length - 1; i++) {
    const anchor = a1s[i];
    const incoming = V.sub(anchor, h2s[i]);       // tangent arriving
    const outgoing = V.sub(h1s[i + 1], anchor);   // tangent leaving
    const din = V.normalize(incoming);
    const dout = V.normalize(outgoing);
    // Directions should be nearly parallel (dot ~ 1).
    assert.ok(V.dot(din, dout) > 0.9, `not smooth at ${i}: dot=${V.dot(din, dout)}`);
  }
});

test("getAnchors count = numCurves + subpaths", () => {
  const c = new Circle({ radius: 1 });
  assert.equal(c.getAnchors().length, c.getNumCurves() + c.getSubpaths().length);
});

test("getDirection distinguishes CW vs CCW windings", () => {
  const ccw = new VMobject().setPointsAsCorners([
    [0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [0, 0, 0],
  ]);
  const cw = ccw.copy().reversePoints();
  assert.notEqual(ccw.getDirection(), cw.getDirection());
  assert.equal(ccw.getDirection(), "CCW");
  assert.equal(cw.getDirection(), "CW");
});

test("getArcLength of a unit circle approximates 2*pi", () => {
  const c = new Circle({ radius: 1 });
  const len = c.getArcLength(40);
  assert.ok(Math.abs(len - 2 * Math.PI) < 0.05, `arc length ${len}`);
});

test("pointwiseBecomePartial(0, 0.5) matches half-outline endpoints", () => {
  const c = new Circle({ radius: 1 });
  const half = new VMobject().pointwiseBecomePartial(c, 0, 0.5);
  const anchors = half.getAnchors();
  const start = anchors[0];
  const end = anchors[anchors.length - 1];
  assert.ok(V.equals(start, c.pointFromProportion(0), 1e-6));
  assert.ok(V.equals(end, c.pointFromProportion(0.5), 1e-6));
});

test("insertNCurves raises the curve count by n", () => {
  const c = new Circle({ radius: 1 });
  const before = c.getNumCurves();
  c.insertNCurves(5);
  assert.equal(c.getNumCurves(), before + 5);
});

test("reversePoints reverses start and end anchors", () => {
  const vm = new VMobject().setPointsAsCorners([[0, 0, 0], [1, 0, 0], [2, 1, 0]]);
  const startBefore = vm.getStartAnchors()[0];
  const endBefore = vm.getEndAnchors()[vm.getEndAnchors().length - 1];
  vm.reversePoints();
  const startAfter = vm.getStartAnchors()[0];
  const endAfter = vm.getEndAnchors()[vm.getEndAnchors().length - 1];
  assert.ok(V.equals(startAfter, endBefore, 1e-9));
  assert.ok(V.equals(endAfter, startBefore, 1e-9));
});

test("setBackgroundStroke sets the background stroke fields", () => {
  const vm = new VMobject().setBackgroundStroke({ color: "#FF0000", width: 8, opacity: 0.5 });
  assert.equal(vm.backgroundStrokeWidth, 8);
  assert.equal(vm.backgroundStrokeOpacity, 0.5);
  assert.ok(Math.abs(vm.backgroundStrokeColor.r - 1) < 1e-6);
  assert.ok(Math.abs(vm.backgroundStrokeColor.g) < 1e-6);
});

test("getSubcurve builds a shorter curve than the whole", () => {
  const c = new Circle({ radius: 1 });
  const sub = c.getSubcurve(0.25, 0.5);
  assert.ok(sub instanceof VMobject);
  assert.ok(sub.getArcLength(20) < c.getArcLength(20));
  assert.ok(sub.getArcLength(20) > 0);
});

test("addQuadraticBezierCurveTo elevates a quad and lands on the anchor", () => {
  const vm = new VMobject().startNewPath([0, 0, 0]);
  vm.addQuadraticBezierCurveTo([1, 2, 0], [2, 0, 0]);
  const end = vm.getEndAnchors()[0];
  assert.ok(V.equals(end, [2, 0, 0], 1e-9));
});

test("makeJagged then makeSmooth preserves anchor positions", () => {
  const anchors = [[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]];
  const vm = new VMobject().setPointsSmoothly(anchors);
  vm.makeJagged();
  vm.makeSmooth();
  const got = vm.getAnchors();
  for (let i = 0; i < anchors.length; i++) {
    assert.ok(V.equals(got[i], anchors[i] as number[], 1e-6));
  }
});

test("a part of an outline up to 1 ends where the outline ends (#440)", () => {
  const square = new Square(), end = square.points.at(-1)!;
  assert.deepEqual(square.getSubcurve(0, 1).points, square.points);
  for (const a of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const part = square.getSubcurve(a, 1);
    const near = (p: number[], q: number[]) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9, `${a}: ${p} and ${q}`);
    near(part.points[0], square.pointFromProportion(a));
    near(part.points.at(-1)!, end);
    assert.equal(part.getNumCurves(), Math.ceil(4 * (1 - a)), `${a}`);
  }
  assert.equal(new VMobject().setPointsAsCorners([[0, 0, 0], [1, 0, 0]]).getSubcurve(0.5, 1).points.at(-1)![0], 1, "one curve");
});

test("getSubcurve(a, b) with a > b goes through the start of a closed outline (#443)", () => {
  const near = (p: number[], q: number[], what: string) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9, `${what}: ${p} and ${q}`);
  for (const shape of [new Square(), new Circle({ radius: 1 })]) {
    const total = shape.getArcLength(200);
    for (const [a, b] of [[0.75, 0.25], [0.9, 0.05], [0.6, 0.55], [0.5, 0], [1, 0.5], [2, -1]]) {
      const part = shape.getSubcurve(a, b), what = `${a} to ${b}`, from = Math.min(a, 1), to = Math.max(b, 0);
      near(part.points[0], shape.pointFromProportion(from), what);
      near(part.points.at(-1)!, shape.pointFromProportion(to), what);
      assert.ok(Math.abs(part.getArcLength(200) - (1 - from + to) * total) < 2e-3 * total, what);
      assert.equal(part.subpathStarts.length, 1, what);
      assert.equal(part.points.length % 3, 1, what);
    }
    // The rest of the outline, without a gap at the start.
    const over = shape.getSubcurve(0.75, 0.25);
    near(over.points[(over.points.length - 1) / 2], shape.points[0], "in the middle");
  }
  const open = new VMobject().setPointsAsCorners([[0, 0, 0], [1, 0, 0], [1, 1, 0]]);
  assert.equal(open.getSubcurve(0.75, 0.25).points.length, 1, "open: a point");
  assert.equal(new VMobject().getSubcurve(0.75, 0.25).points.length, 0, "nothing");
  const n = 100_000, ring = Array.from({ length: n + 1 }, (_, i) => [Math.cos((2 * Math.PI * (i % n)) / n), Math.sin((2 * Math.PI * (i % n)) / n), 0]);
  const curves = new VMobject().setPointsAsCorners(ring).getSubcurve(0.95, 0.9).getNumCurves();
  assert.ok(Math.abs(curves - 0.95 * n) <= 1, `many points: ${curves}`);
});

test("the whole of an outline stays open or closed as it was", () => {
  // Both return to their start; only the second has a Z, and so a corner there.
  const [open, shut] = ["M0 0H4V4L0 0", "M0 0H4V4L0 0Z"].map((d) => new VMobjectFromSVGPath(d));
  assert.deepEqual([open.getSubcurve(0, 1)._closed, shut.getSubcurve(0, 1)._closed], [[false], [true]]);
  assert.equal(shut.getSubcurve(0, 0.5)._closed, undefined);
  assert.equal(new Square().getSubcurve(0, 1)._closed, undefined);
  const again = open.getSubcurve(0, 1);
  again.pointwiseBecomePartial(shut, 0.2, 0.7);
  assert.equal(again._closed, undefined);
});

// Two closed contours, as a ring has, and an open one: 4 + 8 + 2 curves.
const contours = () => {
  const vm = new VMobject();
  for (const part of [new Square({ sideLength: 4 }), new Circle({ radius: 1 }), new VMobject().setPointsAsCorners([[5, 0, 0], [6, 0, 0], [6, 1, 0]])]) vm.appendBezierPoints(part.points);
  return vm;
};

test("the contours of an outline stay apart in a part of it (#443)", () => {
  const vm = contours(), n = vm.getNumCurves(), whole = vm.getSubpaths();
  assert.equal(whole.length, 3);
  const near = (p: number[], q: number[], what: string) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9, `${what}: ${p} and ${q}`);
  // Where each contour begins and ends, counted in curves.
  const ends = whole.map((sp) => (sp.length - 1) / 3).reduce((all, c) => [...all, all.at(-1)! + c], [0]);
  for (let i = 0; i < 4 * n; i++) for (let j = i + 1; j <= 4 * n; j++) {
    const a = i / (4 * n), b = j / (4 * n), what = `${i}/4 to ${j}/4`;
    const part = new VMobject().pointwiseBecomePartial(vm, a, b), got = part.getSubpaths();
    const touched = whole.map((_, k) => k).filter((k) => ends[k + 1] > i / 4 && ends[k] < j / 4);
    assert.equal(got.length, touched.length, what);
    touched.forEach((k, at) => {
      assert.equal(got[at].length % 3, 1, what);
      if (ends[k] >= i / 4) near(got[at][0], whole[k][0], what);
      if (ends[k + 1] <= j / 4) near(got[at].at(-1)!, whole[k].at(-1)!, what);
    });
    near(part.points[0], vm.getNthCurveFunction(Math.floor(i / 4))((i / 4) % 1), what);
  }
});

test("the part from 0 to 1 of an outline with several contours is a copy of it (#443)", () => {
  const vm = contours();
  for (const [a, b] of [[0, 1], [-1, 2]]) {
    const copy = vm.getSubcurve(a, b);
    assert.deepEqual([copy.points, copy.subpathStarts], [vm.points, vm.subpathStarts]);
    assert.notEqual(copy.points[0], vm.points[0]);
  }
  const letter = new VMobjectFromSVGPath("M0 0H4V4L0 0ZM1 1H2V2L1 1");
  assert.deepEqual(letter.getSubcurve(0, 1)._closed, [true, false]);
  assert.equal(letter.getSubcurve(0, 0.9)._closed, undefined);
});

test("getSubcurve(a, b) with a > b and several contours (#443)", () => {
  // Both squares begin and end at the same corner, so the outline ends where it begins.
  const two = new VMobject();
  for (const s of [1, -1]) two.appendBezierPoints(new VMobject().setPointsAsCorners([[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, 0]]).points);
  const part = two.getSubcurve(0.25, 0.125); // from the third curve on, round to the end of the first
  assert.deepEqual(part.getSubpaths().map((sp) => (sp.length - 1) / 3), [2, 5]);
  assert.deepEqual(part.getSubpaths().map((sp) => [sp[0], sp.at(-1)]), [[[1, 1, 0], [0, 0, 0]], [[0, 0, 0], [1, 0, 0]]]);
  assert.equal(contours().getSubcurve(0.75, 0.25).points.length, 1, "it does not end where it begins: a point, as in CE");
});

test("AnimatedBoundary draws no line between the contours (#443)", () => {
  const vm = contours(), boundary = new AnimatedBoundary(vm, { cycleRate: 1 });
  const joints = vm.getSubpaths().map((sp) => sp[0]);
  for (let i = 0; i < 20; i++) {
    boundary.update(0.05);
    for (const copy of boundary.boundaryCopies) for (const [k, sp] of copy.getSubpaths().entries()) {
      if (k > 0) assert.ok(joints.some((p) => V.equals(p, sp[0], 1e-9)));
      for (let c = 0; c + 3 < sp.length; c += 3) assert.ok(V.distance(sp[c], sp[c + 3]) < 4.001, "no curve is longer than a side");
      assert.ok(!sp.some((p) => p[0] > 2.001 && p[0] < 4.999), "nothing between the ring and the open contour");
    }
  }
});
