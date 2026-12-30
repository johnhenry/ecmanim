// #140: PolarPlane's azimuth options, coordinate labels and graphs, the z-axis
// normal and graph points of ThreeDAxes, and the grid lines along one axis.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ComplexPlane, initMathTex, NumberPlane, PolarPlane, ThreeDAxes, VGroup } from "../src/index.ts";

await initMathTex();

const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));
const tex = (m: any): string => m.texString ?? m.tex;
const base = { size: 4, radiusMax: 2, azimuthStep: 4 };

test("the new options change nothing at their defaults", () => {
  const a = new PolarPlane({ ...base }), b = new PolarPlane({ ...base, azimuthOffset: 0, azimuthDirection: "CCW", azimuthCompactFraction: true });
  const geometry = (p: any) => p.getFamily().map((m: any) => [m.points, m.point, m.text]);
  assert.deepEqual(geometry(a), geometry(b));
  assert.equal(a.submobjects.length, 3);
  assert.deepEqual((a.azimuthLabels.submobjects as any[]).map((t) => t.text), ["0.00π", "0.50π", "1.00π", "1.50π"]);
});

test("azimuthOffset turns lines and labels, azimuthDirection the labels; coordinates stay", () => {
  const p = new PolarPlane({ ...base, azimuthOffset: Math.PI / 2, azimuthDirection: "CW" });
  near((p.radialLines.submobjects[0] as any).getEnd(), [0, 2, 0]);
  const at = (p.azimuthLabels.submobjects as any[]).map((t) => t.getCenter());
  near(at[0], [0, 2.5, 0], 0.05);
  near(at[1], [2.5, 0, 0], 0.05);
  near(p.polarToPoint(1, 0), [1, 0, 0]);
  assert.throws(() => new PolarPlane({ azimuthDirection: "left" }), RangeError);
});

test("addCoordinates replaces the labels; twice gives one set", () => {
  const p = new PolarPlane({ ...base });
  const plain = p.azimuthLabels;
  assert.equal(p.addCoordinates(), p);
  p.addCoordinates();
  assert.ok(!p.submobjects.includes(plain));
  assert.equal(p.submobjects.length, 3);
  const [r, a] = p.coordinateLabels!.submobjects as any[];
  assert.deepEqual(r.submobjects.map((t: any) => t.text), ["0", "1", "2"]);
  assert.equal(a.submobjects.length, 4);
  // Beside the circle, centered on the line.
  near([a.submobjects[0].getLeft()[0], a.submobjects[0].getCenter()[1]], [2.1, 0], 1e-3);
  near([a.submobjects[1].getCenter()[0], a.submobjects[1].getBottom()[1]], [0, 2.1], 1e-3);
});

test("getCoordinateLabels: own values, does not add, follows a moved plane", () => {
  const p = new PolarPlane({ ...base, azimuthUnits: "degrees", azimuthLabelBuff: 0.5, radiusConfig: { labelDirection: [0, 1, 0] } });
  p.shift([3, 0, 0]);
  const [r, a] = p.getCoordinateLabels([1], [0, 0.125]).submobjects as any[];
  assert.equal(p.submobjects.length, 3);
  assert.equal(r.submobjects.length, 1);
  near([r.submobjects[0].getCenter()[0]], [4], 0.02);
  assert.ok(r.submobjects[0].getCenter()[1] > 0);
  near([a.submobjects[0].getLeft()[0]], [5.5], 1e-3);
  assert.equal(tex(a.submobjects[1]).includes("45^{\\circ}"), true);
});

test("getRadianLabel, as in CE", () => {
  const texts = (config: any, ...values: number[]) => { const p = new PolarPlane({ ...base, ...config }); return values.map((v) => tex(p.getRadianLabel(v)).replace(/\s*0$/, (z) => (z === "0" ? "0" : ""))); };
  const starts = (got: string[], want: string[]) => got.forEach((g, i) => assert.ok(g.startsWith(want[i]), `${g} vs ${want[i]}`));
  starts(texts({}, 0, 0.5, 0.25, 1 / 3, 1, -0.5), ["0", "\\pi", "\\tfrac{\\pi}{2}", "\\tfrac{2\\pi}{3}", "2\\pi", "-\\pi"]);
  starts(texts({ azimuthCompactFraction: false }, 0.25, 1 / 3), ["\\tfrac{1}{2}\\pi", "\\tfrac{2}{3}\\pi"]);
  starts(texts({ azimuthUnits: "TAU radians" }, 0.25, 1), ["\\tfrac{\\tau}{4}", "\\tau"]);
  assert.throws(() => new PolarPlane({ azimuthUnits: "degrees" }).getRadianLabel(1), /not in radians/);
});

test("plotPolarGraph and inputToGraphPoint", () => {
  const p = new PolarPlane({ size: 6, radiusMax: 2 });
  const circle = p.plotPolarGraph(() => 1);
  near([circle.getWidth(), circle.getHeight()], [3, 3], 1e-3);
  near(circle.points[0], circle.points[circle.points.length - 1]);
  const g = p.plotPolarGraph((a) => a / Math.PI, { thetaRange: [0, Math.PI], color: "#ff0000" });
  near(p.i2gp(Math.PI, g), [-1.5, 0, 0]);
  near(g.points[g.points.length - 1], [-1.5, 0, 0]);
  near(p.inputToGraphPoint(0, () => 2), [3, 0, 0]);
  const quarter = p.getArea(circle, { thetaRange: [0, Math.PI / 2], opacity: 0.5 });
  near([quarter.getWidth(), quarter.getHeight(), quarter.fillOpacity], [1.5, 1.5, 0.5]);
  near(quarter.getCenter(), [0.75, 0.75, 0]);
  assert.throws(() => p.inputToGraphPoint(0, {}), /underlyingFunction/);
  assert.throws(() => p.plotPolarGraph(() => 1, { thetaRange: [0, 1, 0] }), RangeError);
});

test("graphs, areas, vectors and labels follow a plane that was moved, scaled or turned", () => {
  const cases: Array<[string, (p: PolarPlane) => void, (x: number, y: number) => number[]]> = [
    ["moved", (p) => p.shift([4.8, 1, 0]), (x, y) => [x + 4.8, y + 1, 0]],
    ["scaled", (p) => p.scale(0.5, { aboutPoint: [0, 0, 0] }), (x, y) => [x / 2, y / 2, 0]],
    ["turned", (p) => p.rotate(Math.PI / 2, { aboutPoint: [0, 0, 0] }), (x, y) => [-y, x, 0]],
    ["mirrored", (p) => p.stretch(-1, 0, { aboutPoint: [0, 0, 0] } as any), (x, y) => [-x, y, 0]],
    ["all, in a group", (p) => new VGroup(new VGroup(p)).rotate(Math.PI / 2, { aboutPoint: [0, 0, 0] }).scale(0.5, { aboutPoint: [0, 0, 0] }).shift([4.8, 1, 0]), (x, y) => [-y / 2 + 4.8, x / 2 + 1, 0]],
  ];
  for (const azimuthStep of [1, 2, 3, 4, 20]) for (const azimuthOffset of [0, 0.3]) for (const [name, change, where] of cases) {
    const p = new PolarPlane({ ...base, azimuthStep, azimuthOffset });
    change(p);
    const at = (r: number, a: number) => where(r * Math.cos(a), r * Math.sin(a));
    const curve = p.plotPolarGraph((a) => 1 + a / 4, { thetaRange: [0, 2, 0.5] });
    near(curve.points[0], at(1, 0));
    near(curve.points[curve.points.length - 1], at(1.5, 2));
    near(p.i2gp(1, curve), at(1.25, 1));
    const area = p.getArea(() => 2, { thetaRange: [0, Math.PI / 2] });
    near(area.points[0], at(0, 0));
    near(area.getCenter(), where(1, 1), 1e-3);
    const arrow = p.getVector([1, 1]);
    near(arrow.getStart(), at(0, 0));
    near(arrow.getEnd(), at(1, 1));
    // Labels stay upright, beside their place, whatever the turn.
    const [r, a] = p.getCoordinateLabels([1, 2], [0]).submobjects as any[];
    const gap = (m: any, q: number[]) => m.getCenter().map((c: number, i: number) => c - q[i]);
    near(gap(r.submobjects[0], at(1, 0)), gap(r.submobjects[1], at(2, 0)), 0.03);
    assert.ok(Math.hypot(...gap(r.submobjects[0], at(1, 0))) < 0.4, name);
    assert.ok(Math.hypot(...gap(a.submobjects[0], at(2, azimuthOffset))) < 0.4, name);
    // #413
    for (const [r, a] of [[1, 0], [2, 1], [0.5, -2]]) {
      for (const method of ["polarToPoint", "pr2pt", "coordsToPoint", "c2p"] as const) near(p[method](r, a), at(r, a));
      near(p.pointToPolar(at(r, a)), [r, a]);
      near(p.pt2pr(at(r, a)), [r, a]);
    }
  }
});

test("a plane that was not moved gives the points it always gave (#413)", () => {
  for (const azimuthStep of [1, 2, 3, 20]) for (const azimuthOffset of [0, 0.3]) for (const radiusStep of [1, 5]) {
    const p = new PolarPlane({ size: 5, radiusMax: 3, radiusStep, azimuthStep, azimuthOffset }), unit = 2.5 / 3;
    for (const [r, a] of [[1, 0], [2, 1], [0.7, -2], [3, Math.PI]]) {
      assert.deepEqual(p.polarToPoint(r, a), [r * unit * Math.cos(a), r * unit * Math.sin(a), 0]);
    }
    assert.deepEqual(p.pointToPolar([1, 2, 0]), [Math.hypot(1, 2) / unit, Math.atan2(2, 1)]);
  }
});

test("a plane turned in space, a skewed one, a copy, an animated one, and one that is a line (#413)", () => {
  for (const azimuthStep of [1, 2, 4, 20]) {
    const p = new PolarPlane({ ...base, azimuthStep }).rotate(Math.PI / 2, { axis: [1, 0, 0], aboutPoint: [0, 0, 0] }).shift([0, 0, 1]);
    near(p.polarToPoint(1, Math.PI / 2), [0, 0, 2]);
    near(p.pointToPolar([0, 7, 2]), [1, Math.PI / 2]); // 7 away from the plane
    const skewed = new PolarPlane({ ...base, azimuthStep }).rotate(0.5, { aboutPoint: [0, 0, 0] }).stretch(3, 0, { aboutPoint: [0, 0, 0] });
    near(skewed.polarToPoint(1, 0), [3 * Math.cos(0.5), Math.sin(0.5), 0]);
    near(skewed.pointToPolar(skewed.polarToPoint(1.5, 2)), [1.5, 2]);
  }
  const plane = new PolarPlane({ ...base }), copy = plane.copy().shift([1, 0, 0]);
  near(copy.polarToPoint(1, 0), [2, 0, 0]);
  near(plane.polarToPoint(1, 0), [1, 0, 0]);
  const move = (plane as any).animate.shift([2, 0, 0]).build();
  move.begin();
  move.finish();
  near(plane.polarToPoint(1, 0), [3, 0, 0]);
  assert.deepEqual(new PolarPlane({ ...base }).scale(0).pointToPolar([1, 1, 0]), [0, 0]);
});

test("addCoordinates after getCoordinateLabels leaves one set of labels", () => {
  const p = new PolarPlane({ ...base }).addCoordinates();
  p.getCoordinateLabels();
  p.addCoordinates();
  assert.equal(p.submobjects.length, 3);
  assert.ok(p.submobjects.includes(p.coordinateLabels!));
});

test("ThreeDAxes: zNormal turns the ticks of the z-axis only; graph points", () => {
  const plain = new ThreeDAxes(), turned = new ThreeDAxes({ zNormal: [0, -1, 0] });
  const size = (m: any) => { const b = m.getBoundingBox(); return [0, 1, 2].map((i) => b.max[i] - b.min[i]); };
  const [a, b] = [size(plain.zAxis), size(turned.zAxis)];
  near([b[0], b[1], b[2]], [a[1], a[0], a[2]]);
  assert.ok(b[0] > 0.05 && b[1] < 1e-9);
  near(turned.coordsToPoint(1, 2, 3), plain.coordsToPoint(1, 2, 3));
  const graph = plain.plot((x) => x * x);
  near(plain.i2gp(2, graph), plain.coordsToPoint(2, 4, 0));
});

test("getLinesParallelToAxis: one line for each step but 0, and those between", () => {
  const p = new NumberPlane({ xRange: [-3, 3, 1], yRange: [-2, 2, 1], fadedLineRatio: 2 });
  const [lines, between] = p.getLinesParallelToAxis(p.xAxis, p.yAxis) as any[];
  assert.deepEqual(lines.submobjects.map((l: any) => Math.round(l.getCenter()[1])), [-2, -1, 1, 2]);
  assert.deepEqual(between.submobjects.map((l: any) => l.getCenter()[1].toFixed(1)), ["-1.5", "-0.5", "0.5", "1.5"]);
  assert.ok(between.submobjects[0].strokeWidth < lines.submobjects[0].strokeWidth);
  const [upright, none] = new ComplexPlane({ xRange: [-3, 3, 1] }).getLinesParallelToAxis(p.yAxis, p.xAxis) as any[];
  assert.equal(upright.submobjects.length, 6);
  near([upright.submobjects[0].getHeight()], [p.yAxis.axisLine.getHeight()]);
  assert.equal(none.submobjects.length, 0);
});

test("a range that has no end or no steps is refused", () => {
  for (const config of [{ radiusMax: Infinity }, { radiusMax: NaN }, { radiusStep: 0 }, { radiusStep: -1 }]) {
    assert.throws(() => new PolarPlane(config), /radiusMax must be finite and radiusStep above 0/);
  }
});
