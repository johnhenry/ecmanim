// Endpoint, length, angle and circle helpers of Line, Arc and Circle, and the generic
// putStartAndEndOn (issues #133, #130). Expected values follow Manim CE 0.22.0
// (commit 3e19ee0); getRadius, getStartAngle and getStopAngle are ManimGL's.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Arc, ArcBetweenPoints, Arrow, Circle, CurvedArrow, Cylinder, DashedLine, DashedVMobject, DotCloud, DoubleArrow, FunctionGraph, Line, Rectangle, Square, Star, Triangle, VGroup, VMobject, PI, OUT, RIGHT, UP,
} from "../src/index.ts";
import { MathTex, initMathTex } from "../src/index.ts";
import * as V from "../src/core/math/vector.ts";

const near = (got: number[], want: number[], what = "", tol = 1e-9) =>
  want.forEach((w, i) => assert.ok(Math.abs((got[i] ?? 0) - w) < tol, `${what} [${got}] is not [${want}]`));
const close = (got: number, want: number, what = "") => assert.ok(Math.abs(got - want) < 1e-9, `${what} ${got} is not ${want}`);

test("Line: getVector, getSlope, getProjection", () => {
  const line = new Line([1, 1, 0], [3, 5, 0]);
  near(line.getVector(), [2, 4, 0]);
  close(line.getSlope(), 2);
  near(new Line([0, 0, 0], [4, 0, 0]).getProjection([3, 7, 0]), [3, 0, 0]);
  near(new Line([0, 0, 0], [4, 0, 0]).getProjection([9, -2, 0]), [9, 0, 0], "past the end");
  near(new Line([0, 0, 0], [1, 1, 1]).getProjection([3, 0, 0]), [1, 1, 1]);
});

test("Line.setAngle turns around the start, or a given point", () => {
  const line = new Line([1, 0, 0], [3, 0, 0]);
  near(line.setAngle(PI / 2).getEnd(), [1, 2, 0]);
  near(line.getStart(), [1, 0, 0]);
  near(new Line([1, 0, 0], [3, 0, 0]).setAngle(PI, { aboutPoint: [0, 0, 0] }).getEnd(), [-3, 0, 0]);
});

test("Line.setLength keeps the middle, and an arrow's tips keep their size", () => {
  const line = new Line([0, 0, 0], [2, 0, 0]).setLength(6);
  near(line.getStart(), [-2, 0, 0]);
  near(line.getEnd(), [4, 0, 0]);
  const curved = new Line([0, 0, 0], [2, 0, 0], { pathArc: PI / 2 });
  const bulge = curved.getHeight();
  close(curved.setLength(4).getLength(), 4);
  close(curved.getHeight(), 2 * bulge, "a curved line keeps its shape");

  const arrow = new Arrow([0, 0, 0], [4, 0, 0], { buff: 0 });
  const tip = arrow.tip.getWidth();
  arrow.setLength(8);
  close(arrow.tip.getWidth(), tip);
  close(arrow.tip.getRight()[0], 6);
  const both = new DoubleArrow([0, 0, 0], [4, 0, 0], { buff: 0 }).setLength(8);
  close(both.tipStart.getLeft()[0], -2);
  close(both.tipEnd.getRight()[0], 6);
  const dashed = new DashedLine([0, 0, 0], [2, 0, 0], { numDashes: 4 }).setLength(6);
  assert.equal(dashed.points.length, 16);
  close(dashed.getLength(), 6);
  assert.throws(() => new Line([1, 1, 0], [1, 1, 0]).setLength(2), /no length/);
});

test("Line.setPointsByEnds takes points or mobjects, buff and pathArc", () => {
  const line = new Line().setPointsByEnds([0, 0, 0], [4, 0, 0], { buff: 0.5 });
  near(line.getStart(), [0.5, 0, 0]);
  near(line.getEnd(), [3.5, 0, 0]);
  near(new Line().setPointsByEnds([0, 0, 0], [1, 0, 0], { buff: 0.6 }).getEnd(), [1, 0, 0], "too short for the buff");

  const a = new Square().moveTo([-3, 0, 0]), b = new Square().moveTo([3, 0, 0]);
  line.setPointsByEnds(a, b);
  near(line.getStart(), [-2, 0, 0]);
  near(line.getEnd(), [2, 0, 0]);

  // Bent like a line that was built that way, trimmed or not.
  for (const buff of [0, 0.3]) {
    const built = new Line([0, 0, 0], [2, 1, 0], { pathArc: 1, buff });
    assert.deepEqual(new Line().setPointsByEnds([0, 0, 0], [2, 1, 0], { pathArc: 1, buff }).points, built.points);
  }
  // Straight again afterwards.
  assert.equal(new Line([0, 0, 0], [2, 1, 0], { pathArc: 1 }).setPointsByEnds([0, 0, 0], [3, 0, 0]).points.length, 4);

  const arrow = new Arrow([0, 0, 0], [4, 0, 0]);
  arrow.setPointsByEnds([0, 0, 0], [0, 3, 0], { buff: 0.5 });
  close(arrow.tip.getTop()[1], 2.5, "the tip moves along");
  arrow.setPointsByEnds([0, 0, 0], [3, 0, 0], { pathArc: 1 });
  assert.ok(arrow.points.length > 4 || arrow.points[1][1] !== 0, "the shaft is bent");
  close(arrow.tip.getRight()[0], 3);
  const dashed = new DashedLine([0, 0, 0], [1, 0, 0], { numDashes: 5 }).setPointsByEnds([0, 0, 0], [0, 2, 0], { buff: 0.5 });
  assert.equal(dashed.points.length, 20);
  near(dashed.getEnd(), [0, 1.5, 0]);
});

test("Line.setPointsByEnds starts on the outline of a round mobject", () => {
  const ends = (a: any, b: any, options = {}) => { const l = new Line().setPointsByEnds(a, b, options); return [l.getStart(), l.getEnd()]; };
  // Level, nearly level and diagonal. CE gives the same for the anchors of its circle, every 45 degrees.
  for (const to of [[3, 0, 0], [3, -0.01, 0], [3, 3, 0], [-1, 4, 0], [0, -5, 0]]) {
    const unit = to.map((x) => x / Math.hypot(...to));
    const [start, end] = ends(new Circle(), new Circle({ radius: 0.5 }).moveTo(to));
    assert.ok(Math.hypot(start[0] - unit[0], start[1] - unit[1]) < 5e-3, `${to}: starts at ${start}`);
    assert.ok(Math.hypot(end[0] - to[0] + unit[0] / 2, end[1] - to[1] + unit[1] / 2) < 5e-3, `${to}: ends at ${end}`);
  }
  const buffed = ends(new Circle(), [3, 3, 0], { buff: 0.5 });
  assert.ok(Math.abs(Math.hypot(...buffed[0]) - 1.5) < 5e-3);
  // Among several, the furthest one.
  near(ends(new VGroup(new Circle(), new Circle().shift([0, 1, 0])), [0, 9, 0])[0], [0, 2, 0]);
});

test("Line.setPointsByEnds: corners, flat sides and mobjects without curves", () => {
  const start = (a: any, to: number[]) => new Line().setPointsByEnds(a, to).getStart();
  near(start(new Square(), [5, 0, 0]), [1, 0, 0], "the middle of a side");
  near(start(new Square(), [5, 1, 0]), [1, 1, 0], "a corner, as in CE");
  near(start(new Square().rotate(PI / 4), [5, 5, 0]), [Math.SQRT1_2, Math.SQRT1_2, 0], "the middle of a turned side");
  const triangle = new Triangle(), right = triangle.getVertices().reduce((a: number[], b: number[]) => (b[0] > a[0] ? b : a));
  near(start(triangle, [9, triangle.getCenter()[1], 0]), right, "a corner of a triangle, not a point beside it");
  near(start(new VGroup(), [5, 0, 0]), [0, 0, 0]);
  near(start(new Circle(), [0, 0, 0]), [0, 0, 0], "no direction");
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]], { radius: 0.2 });
  near(start(cloud, [5, 0, 0]), cloud.getBoundaryPoint([1, 0, 0]));
});

test("Line.setPointsByEnds does not jump while a mobject turns or slides past", async () => {
  await initMathTex();
  const start = (m: any, to: number[]) => new Line().setPointsByEnds(m, to).getStart();
  const shapes: Record<string, (size: number) => any> = {
    square: (s) => new Square({ sideLength: 2 * s }),
    "box with text": (s) => new VGroup(new Rectangle({ width: 4, height: 1 }), new MathTex("a + b")).scale(s),
    triangle: (s) => new Triangle().scale(s),
  };
  // The largest step of the start, in sizes of the shape, over `n` equal steps of the motion.
  const largest = (n: number, at: (i: number) => number[], size: number) => {
    let max = 0, last = at(0);
    for (let i = 1; i <= n; i++) { const p = at(i); max = Math.max(max, V.length(V.sub(p, last)) / size); last = p; }
    return max;
  };
  for (const [name, shape] of Object.entries(shapes)) {
    for (const size of name === "square" ? [0.01, 1, 100] : [1]) {
      const m = shape(size), width = Math.max(m.getWidth(), m.getHeight()), c = m.getCenter();
      const turning = (n: number) => largest(n, (i) => start(m.copy().rotate((i / n) * 2 * PI, { aboutPoint: c }), V.add(c, [20 * width, 0, 0])), width);
      const sliding = (n: number) => largest(n, (i) => start(m, V.add(c, [4 * width, (4 * i / n - 2) * width, 0])), width);
      // Ten times the steps, a tenth of the way: it moves, and does not jump.
      for (const [motion, f] of [["turning", turning], ["sliding", sliding]] as const) {
        assert.ok(f(360) < 0.2, `${name} of size ${size}, ${motion}: ${f(360)}`);
        assert.ok(f(3600) < 0.02, `${name} of size ${size}, ${motion} slowly: ${f(3600)}`);
      }
    }
  }
  // Facing it squarely is the middle, and from 5 degrees on it is the corner.
  const at = (degrees: number) => start(new Square(), [1000 * Math.cos(degrees * PI / 180), 1000 * Math.sin(degrees * PI / 180), 0]);
  near(at(0), [1, 0, 0]);
  for (const d of [5.01, 20, 45, 84.99]) near(at(d), [1, 1, 0]);
  near(at(-5.01), [1, -1, 0]);
  const between = [1, 2, 3, 4].map((d) => at(d));
  between.forEach((p, i) => assert.ok(Math.abs(p[0] - 1) < 1e-9 && p[1] > (between[i - 1]?.[1] ?? 0) && p[1] < 1, `${p}`));
});

test("Line.setPointsByEnds with a group of separate parts ends on one of them (#321)", () => {
  // From far above, `degrees` to the right of the vertical.
  const start = (m: any, degrees: number) => new Line().setPointsByEnds(m, [1e9 * Math.sin(degrees * PI / 180), 1e9 * Math.cos(degrees * PI / 180), 0]).getStart();
  const circles = new VGroup(new Circle().shift([-2, 0, 0]), new Circle().shift([2, 0, 0]));
  for (const degrees of [0.01, 0.5, 2, 4, 6]) for (const sign of [1, -1]) {
    const angle = degrees * PI / 180;
    near(start(circles, sign * degrees), [sign * (2 + Math.sin(angle)), Math.cos(angle), 0], `${sign * degrees} degrees`, 5e-3);
  }
  near(start(circles, 0), [0, 1, 0], "both equally far: the middle, as before");
  near(start(new VGroup(new Circle().shift([-0.7, 0, 0]), new Circle().shift([0.7, 0, 0])), 1), [0.7 + Math.sin(PI / 180), Math.cos(PI / 180), 0], "circles that overlap", 5e-3);

  const box = (x: number, width = 2) => new Rectangle({ width, height: 1 }).moveTo([x, 0, 0]);
  // Boxes that touch are one side, like a box of their size.
  for (const degrees of [-4, -1, -0.01, 0, 0.01, 1, 4, 6]) {
    near(start(new VGroup(box(-1), box(1)), degrees), start(box(0, 4), degrees), `touching, ${degrees} degrees`, 1e-6);
    near(start(new VGroup(box(-1.5, 1), box(0), box(1.5, 1)), degrees), start(box(0, 4), degrees), `three, ${degrees} degrees`, 1e-6);
  }
  // Boxes with a gap: on the nearer one, towards the middle of its own side.
  const apart = new VGroup(box(-2), box(2));
  near(start(apart, 0), [0, 0.5, 0], "both equally far");
  for (const degrees of [0.001, 1, 3, 6]) {
    const [right, left] = [start(apart, degrees), start(apart, -degrees)];
    near(right, [start(box(2), degrees)[0], 0.5, 0], `apart, ${degrees} degrees`, 1e-6);
    near(left, [-right[0], 0.5, 0], `apart, ${-degrees} degrees`, 1e-6);
  }
  // A third part behind the gap changes nothing for the first.
  near(start(new VGroup(new Circle().shift([-3, 0, 0]), box(3, 2).shift([0, 0.4, 0])), -2), start(new Circle().shift([-3, 0, 0]), -2), "a box lower than the circle", 1e-6);

  // One shape is one part: between the points of a star, and along dashes, it moves on as before.
  const star = new Star(4, { innerRadius: 0.5 }).rotate(PI / 4), dashes = new DashedVMobject(new Square());
  for (const m of [star, dashes]) {
    let last = start(m, -6), furthest = 0;
    for (let i = 1; i <= 1200; i++) { const p = start(m, -6 + i / 100); furthest = Math.max(furthest, V.length(V.sub(p, last))); last = p; }
    assert.ok(furthest < 0.02, `${m.constructor.name}: ${furthest}`);
    assert.ok(start(m, 6)[0] - start(m, -6)[0] > 1, m.constructor.name);
  }
});

test("Arc: centre, radius and angles follow the points", () => {
  const arc = new Arc({ radius: 2, startAngle: PI / 6, angle: PI / 3, arcCenter: [1, 2, 0] });
  near(arc.getArcCenter(), [1, 2, 0]);
  close(arc.getRadius(), 2);
  close(arc.getStartAngle(), PI / 6);
  close(arc.getStopAngle(), PI / 2);
  arc.scale(3).rotate(PI).shift([5, 0, 0]);
  close(arc.getRadius(), 6);
  close(arc.getStartAngle(), (7 * PI) / 6);
  near(arc.moveArcCenterTo([0, 0, 0]).getArcCenter(), [0, 0, 0]);
  close(new Arc({ angle: -PI / 2 }).getStopAngle(), 1.5 * PI, "between 0 and a full turn");
  close(new Arc().getStartAngle(), 0);
  // Also out of the plane of the screen, where CE's flat computation is not.
  near(new Arc({ arcCenter: [1, 0, 0] }).rotate(1, { axis: UP, aboutPoint: [1, 0, 0] }).getArcCenter(), [1, 0, 0]);
  near(new Arc({ radius: 0, arcCenter: [3, 1, 0] }).getArcCenter(), [3, 1, 0], "radius 0");
});

test("ArcBetweenPoints has the radius and centre of its own circle", () => {
  for (const angle of [PI / 2, 1, PI, 4, -PI / 2]) {
    const arc = new ArcBetweenPoints([-2, 0, 0], [2, 0, 0], angle);
    close(arc.radius, 2 / Math.sin(Math.abs(angle) / 2), `angle ${angle}`);
    near(arc.getArcCenter(), [0, 2 / Math.tan(angle / 2), 0], `angle ${angle}`);
  }
  const given = new ArcBetweenPoints([-2, 0, 0], [2, 0, 0], undefined, 3);
  assert.equal(given.radius, 3);
  close(given.getRadius(), 3);
  near(new ArcBetweenPoints([0, 0, 0], [2, 0, 0], 0).getArcCenter(), [1, 0, 0], "a straight one: the middle");
});

test("Circle.pointAtAngle gives the point in that direction", () => {
  const circle = new Circle({ radius: 2, arcCenter: [1, 0, 0] });
  near(circle.pointAtAngle(0), [3, 0, 0]);
  near(circle.pointAtAngle(PI / 6), [1 + Math.sqrt(3), 1, 0]);
  near(circle.pointAtAngle(-PI / 2), [1, -2, 0]);
  near(circle.pointAtAngle((5 * PI) / 2), [1, 2, 0]);
  near(new Circle().rotate(1).pointAtAngle(PI / 2), [0, 1, 0], "turned");
  near(new Circle().flip(UP).pointAtAngle(PI / 6), [Math.cos(PI / 6), 0.5, 0], "flipped");
  near(new Circle().stretch(2, 0).pointAtAngle(PI / 4), [2 / Math.sqrt(5), 2 / Math.sqrt(5), 0], "an ellipse");
});

test("Circle.surround goes around the bounding box", () => {
  const box = new Rectangle({ width: 3, height: 4 }).moveTo([2, 1, 0]);
  const circle = new Circle().surround(box);
  near(circle.getCenter(), [2, 1, 0]);
  close(circle.getWidth(), 6);
  close(circle.getHeight(), 6);
  close(new Circle().surround(box, { bufferFactor: 1 }).getWidth(), 5);
  close(new Circle().surround(box, { buff: 0.5 }).getWidth(), 5.5);
  close(new Circle().surround(new Line([0, 0, 0], [0, 2, 0]), { bufferFactor: 1 }).getHeight(), 2, "a line without width");
  const ellipse = new Circle().surround(box, { stretch: true });
  close(ellipse.getHeight() / ellipse.getWidth(), 4 / 3);
});

test("Circle.fromThreePoints", () => {
  const circle = Circle.fromThreePoints([-1, 0, 0], [-1, 1, 0], [0, 2, 0], { color: "#00ff00" });
  near(circle.getCenter(), [0.5, 0.5, 0]);
  close(circle.radius, Math.sqrt(2.5));
  assert.equal(circle.strokeColor.toHex(), "#00ff00");
  assert.throws(() => Circle.fromThreePoints([0, 0, 0], [1, 1, 0], [2, 2, 0]), RangeError);
});

test("putStartAndEndOn scales, turns and moves any mobject with points", () => {
  const arc = new Arc({ angle: PI });
  arc.putStartAndEndOn([0, 0, 0], [0, 4, 0]);
  near(arc.getStart(), [0, 0, 0]);
  near(arc.getEnd(), [0, 4, 0]);
  close(arc.getRadius(), 2, "it stays a half circle");
  near(arc.getArcCenter(), [0, 2, 0]);

  const graph = new FunctionGraph((x: number) => x * x, { xRange: [0, 2] });
  graph.putStartAndEndOn([1, 1, 0], [2, 1, 0]);
  near(graph.getStart(), [1, 1, 0]);
  near(graph.getEnd(), [2, 1, 0]);

  const arrow = new CurvedArrow([0, 0, 0], [2, 0, 0]);
  const tip = arrow.tip.getTipPoint();
  near(tip, [2, 0, 0]);
  arrow.putStartAndEndOn([0, 0, 0], [0, 2, 0]);
  near(arrow.tip.getTipPoint(), [0, 2, 0], "submobjects move along");
});

test("putStartAndEndOn: opposite directions, along z, closed shapes, groups", () => {
  const open = (points: number[][]) => new VMobject().setPointsAsCorners(points);
  for (const [from, to] of [[RIGHT, [-3, 0, 0]], [OUT, [0, 0, -2]], [OUT, [0, 0, 5]], [[1, 2, 3], [-1, -2, -3]], [[1, 2, 3], [3, -1, 2]]]) {
    const m = open([[1, 1, 1], [1 + from[0], 1 + from[1], 1 + from[2]]]);
    m.putStartAndEndOn([0, 0, 0], to);
    near(m.getStart(), [0, 0, 0], `${from} to ${to}`);
    near(m.getEnd(), to, `${from} to ${to}`);
  }
  // Half a turn in the plane of the screen, not a mirror image out of it.
  const hook = open([[0, 0, 0], [1, 1, 0], [2, 0, 0]]);
  near(hook.putStartAndEndOn([2, 0, 0], [0, 0, 0]).points[3], [1, -1, 0]);

  const circle = new Circle().putStartAndEndOn([5, 5, 0], [9, 9, 0]);
  near(circle.getStart(), [5, 5, 0], "a closed shape only moves");
  close(circle.getWidth(), 2);
  assert.throws(() => new VGroup(new Circle()).putStartAndEndOn([0, 0, 0], [1, 0, 0]), /no points of its own/);
  assert.throws(() => new Cylinder().putStartAndEndOn([0, 0, 0], [1, 0, 0]), /no points of its own/);
});
