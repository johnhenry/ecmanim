// #140: PolarPlane's azimuth options, coordinate labels and graphs, the z-axis
// normal and graph points of ThreeDAxes, and the grid lines along one axis.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ComplexPlane, initMathTex, NumberPlane, PolarPlane, ThreeDAxes } from "../src/index.ts";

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
