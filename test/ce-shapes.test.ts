// Lines, dashes and tips as in Manim CE 0.22: #132, #133.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/index.ts";
import * as V from "../src/core/math/vector.ts";

const { Arc, ArcBetweenPoints, Arrow, ArrowCircleTip, Circle, CurvedArrow, DashedLine, DoubleArrow, Line, VGroup, PI } = api as any;
const near = (got: number[], want: number[], what = "", tol = 1e-9) =>
  want.forEach((w, i) => assert.ok(Math.abs((got[i] ?? 0) - w) < tol, `${what} [${got}] is not [${want}]`));
const close = (got: number, want: number, what = "", tol = 1e-9) => assert.ok(Math.abs(got - want) < tol, `${what} ${got} is not ${want}`);
const last = (m: any) => m.points[m.points.length - 1];
const middle = (m: any) => m.pointFromProportion(0.5);

test("putStartAndEndOn keeps the curve of a line with pathArc", () => {
  const line = new Line([-1, 0, 0], [1, 0, 0], { pathArc: PI });
  near(middle(line), [0, -1, 0], "half a circle", 1e-3);
  line.putStartAndEndOn([0, 0, 0], [0, 4, 0]);
  near(line.getStart(), [0, 0, 0]); near(line.getEnd(), [0, 4, 0]);
  near(middle(line), [2, 2, 0], "the bulge", 1e-3);
  line.putStartAndEndOn([1, 1, 0], [1, 1, 0]); // no length, and back
  line.putStartAndEndOn([-1, 0, 0], [1, 0, 0]);
  near(middle(line), [0, -1, 0], "after no length", 1e-3);
  line.putStartAndEndOn([0, 0, 0], [0, 0, 2]);
  near(line.getEnd(), [0, 0, 2]);
  close(V.distance(middle(line), [0, 0, 1]), 1, "bulge in space", 1e-3);
  // A straight one is laid as before, and labels stay where they are.
  const label = new Circle(), straight = new Line([0, 0, 0], [1, 0, 0]).add(label).putStartAndEndOn([2, 0, 0], [2, 3, 0]);
  assert.deepEqual(straight.points, new Line([2, 0, 0], [2, 3, 0]).points);
  near(label.getCenter(), [0, 0, 0]);
});

test("a curved Arrow stays curved, with its buff and after putStartAndEndOn", () => {
  for (const buff of [0, 0.25]) {
    const arrow = new Arrow([-2, 0, 0], [2, 0, 0], { pathArc: PI / 2, buff });
    assert.ok(arrow.pointFromProportion(0.5)[1] < -0.5, `buff ${buff}`);
    // The tip points along the curve's end, not along the chord.
    close(arrow.tip.getTipAngle(), PI / 4, "tip angle", buff ? 0.2 : 1e-3);
    arrow.putStartAndEndOn([0, 0, 0], [0, 4, 0]);
    near(arrow.getStart(), [0, 0, 0]); near(arrow.getEnd(), [0, 4, 0]);
    assert.ok(arrow.pointFromProportion(0.5)[0] > 0.5);
    close(V.distance(last(arrow), [0, 4, 0]), 0.35, "the shaft stops at the tip's base");
  }
});

test("DashedLine: dashes of 0.05, from end to end", () => {
  const line = new DashedLine([-1, 0, 0], [1, 0, 0]);
  assert.equal(line.numDashes, 20); // CE's own example
  const dashes = line.getSubpaths();
  assert.equal(dashes.length, 20);
  close(dashes[0][3][0] - dashes[0][0][0], 0.05);
  near(dashes[0][0], [-1, 0, 0]); near(dashes[19][3], [1, 0, 0]);
  near(line.getEnd(), [1, 0, 0]);
  assert.equal(new DashedLine([0, 0, 0], [8, 0, 0], { dashLength: 2 }).getSubpaths().length, 2);
  assert.equal(new DashedLine([0, 0, 0], [7, 0, 0], { dashLength: 0.5, dashedRatio: 0.1 }).getSubpaths().length, 2);
  assert.equal(new DashedLine([0, 0, 0], [0, 0, 0]).numDashes, 2);
  assert.equal(new DashedLine([0, 0, 0], [1e9, 0, 0]).numDashes, 100_000);
  for (const dashLength of [0, -1, NaN]) assert.throws(() => new DashedLine([0, 0, 0], [1, 0, 0], { dashLength }), RangeError);
  // Moved, turned and laid again it has as many dashes, and knows its ends.
  line.rotate(PI / 2).shift([3, 0, 0]);
  near(line.getStart(), [3, -1, 0]); near(line.getEnd(), [3, 1, 0]);
  line.putStartAndEndOn([0, 0, 0], [4, 0, 0]);
  assert.equal(line.getSubpaths().length, 20);
  near(last(line), [4, 0, 0]);
});

test("DashedLine with numDashes is what it was", () => {
  const line = new DashedLine([0, 0, 0], [3, 0, 0], { numDashes: 15 });
  const dashes = line.getSubpaths();
  dashes.forEach((d: number[][], i: number) => { close(d[0][0], i * 0.2); close(d[3][0], i * 0.2 + 0.1); });
  near(line.getEnd(), [3, 0, 0]);
});

test("addTip: at both ends of lines and arcs; the ends stay, the path stops at the tip", () => {
  const make: Array<() => any> = [
    () => new Line([0, 0, 0], [3, 0, 0]), () => new Line([0, 0, 0], [0, 2, 0], { pathArc: 1 }), () => new Line([0, 0, 0], [1, 1, 1]),
    () => new DashedLine([0, 0, 0], [3, 0, 0]), () => new Arc({ radius: 2 }), () => new ArcBetweenPoints([0, 0, 0], [2, 2, 0]),
    () => new Arrow([0, 0, 0], [3, 0, 0]), () => new DoubleArrow([0, 0, 0], [3, 0, 0]),
  ];
  for (const f of make) {
    const m = f(), from = m.getStart().slice(), to = m.getEnd().slice(), name = m.constructor.name;
    const had = m.getTips().submobjects.length;
    assert.equal(m.addTip({ tipLength: 0.3 }), m);
    assert.ok(m.hasTip(), name);
    near(m.getEnd(), to, name); near(m.getStart(), from, name);
    close(V.distance(m._shaftEnd(), to), 0.3, name);
    m.addTip({ tipLength: 0.2, atStart: true });
    assert.ok(m.hasStartTip());
    near(m.getEnd(), to, name); near(m.getStart(), from, name);
    close(V.distance(m._shaftStart(), from), 0.2, name);
    assert.equal(m.getTips().submobjects.length, 2, name);
    assert.equal(m.submobjects.length, 2, `${name}: replaced, not added (${had} before)`);
    assert.equal(m.getTip(), m.getTips().submobjects[0]);
    const tips = m.popTips();
    assert.equal(tips.submobjects.length, 2);
    assert.equal(m.submobjects.length, 0);
    near(m._shaftEnd(), to, name); near(m._shaftStart(), from, name);
    assert.ok(!m.hasTip() && !m.hasStartTip());
    assert.throws(() => m.getTip(), /no tip/);
  }
});

test("addTip: defaults, colour, other shapes, a tip of your own", () => {
  const line = new Line([0, 0, 0], [3, 0, 0], { color: "#FF0000" }).addBothTips();
  for (const tip of line.getTips().submobjects) {
    close(tip.length, 0.35);
    assert.equal(tip.fillColor.toHex(), line.strokeColor.toHex());
  }
  close(new Line([0, 0, 0], [0.2, 0, 0]).addTip().getTip().length, 0.2, "never longer than the line");
  const round = new Line([0, 0, 0], [3, 0, 0]).addTip({ tipShape: ArrowCircleTip });
  assert.ok(round.getTip() instanceof ArrowCircleTip);
  const own = new ArrowCircleTip({ tipLength: 0.7 });
  near(new Line([0, 0, 0], [0, 3, 0]).addTip({ tip: own })._shaftEnd(), [0, 2.3, 0]);
  near(own.getTipPoint(), [0, 3, 0]);
  assert.throws(() => new Line().addTip({ tipLength: 0 }), RangeError);
  assert.ok(new Line([1, 0, 0], [1, 0, 0]).addTip().hasTip(), "no length: nothing to turn along");
});

test("the tips go along when the line is laid again, copied, or becomes another", () => {
  const line = new Line([0, 0, 0], [3, 0, 0]).addBothTips();
  line.putStartAndEndOn([0, 0, 0], [0, 2, 0]);
  near(line.getEnd(), [0, 2, 0]); near(line._shaftEnd(), [0, 1.65, 0]); near(line._shaftStart(), [0, 0.35, 0]);
  const copy = line.copy().shift([5, 0, 0]);
  near(copy.getEnd(), [5, 2, 0]); near(line.getEnd(), [0, 2, 0]);
  const other = new Line([1, 1, 0], [2, 1, 0]).become(line);
  near(other.getEnd(), [0, 2, 0]);
  other.shift([1, 0, 0]);
  near(other.getEnd(), [1, 2, 0]); near(line.getEnd(), [0, 2, 0]);
  const curved = new CurvedArrow([0, 0, 0], [2, 0, 0]);
  near(curved.getEnd(), [2, 0, 0], "", 1e-6);
  assert.equal(curved.popTips().submobjects.length, 1);
  assert.ok(curved.getTips() instanceof VGroup);
});
