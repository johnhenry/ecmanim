// The axes as in Manim CE: where number labels go and their minus (#138), plot() as a
// smooth curve, one path for an implicit curve, the defaults of the Riemann rectangles and
// the secant (#139), the steps of PolarPlane and the imaginary labels of ComplexPlane (#140).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Axes, BLACK, BLUE, Color, ComplexPlane, GREEN, MathTex, NumberLine, NumberPlane, ParametricFunction, PolarPlane, ThreeDAxes, YELLOW, colorGradient, initMathTex, invertColor, reprojectCurve } from "../src/node.ts";

await initMathTex();
const close = (a: number, b: number, eps = 1e-6, what = "") => assert.ok(Math.abs(a - b) < eps, `${what} ${a} is not ${b}`);
const near = (a: number[], b: number[], eps = 1e-6, what = "") => a.forEach((v, i) => close(v, b[i], eps, what));
const hex = (c: any) => Color.parse(c).toHex();

test("number labels: 0.25 below the line, a real minus, and the digits under the tick", () => {
  const line: any = new NumberLine({ xRange: [-3, 3, 1], includeNumbers: true });
  for (const [i, l] of line.numbers.submobjects.entries()) {
    const x = i - 3;
    close(l.getTop()[1], -0.25);
    assert.equal(l.text, x < 0 ? `\u2212${-x}` : String(x));
    const minus = l.submobjects[0];
    close(l.getCenter()[0], x < 0 ? x - minus.getWidth() / 2 : x);
  }
  // The builder of a label still gets the hyphen, which TeX and Number() understand.
  const given: string[] = [];
  const tex: any = new NumberLine({ xRange: [-1, 1, 1], includeNumbers: true, labelConstructor: (t, { color }) => { given.push(t); return new MathTex(t, { color }) as any; } });
  assert.deepEqual(given, ["-1", "0", "1"]);
  assert.ok(tex.numbers.submobjects[0].getCenter()[0] < -1.02, "the minus of TeX counts as well");
});

test("number labels follow a line that was turned, and the y-axis has them on its left", () => {
  const up: any = new NumberLine({ xRange: [0, 3, 1], rotation: Math.PI / 2, includeNumbers: true, labelDirection: [-1, 0, 0] });
  up.numbers.submobjects.forEach((l: any, i: number) => { close(l.getRight()[0], -0.25); close(l.getCenter()[1], i - 1.5); });
  const axes: any = new Axes({ xRange: [2, 5, 1], yRange: [-2, 2, 1], xLength: 3, yLength: 4, axisConfig: { includeNumbers: true } });
  const x0 = axes.yAxis.numberToPoint(0)[0];
  for (const l of axes.yAxis.numbers.submobjects) close(l.getRight()[0], x0 - 0.25);
  axes.addCoordinates([3], { 1: "a" });
  close(axes.yAxis.labels.submobjects[0].getRight()[0], x0 - 0.25);
  close(axes.xAxis.numbers.submobjects[0].getTop()[1], axes.xAxis.numberToPoint(3)[1] - 0.25);
  const space: any = new ThreeDAxes({ yAxisConfig: { includeNumbers: true }, zAxisConfig: { includeNumbers: true } });
  for (const l of [...space.yAxis.numbers.submobjects, ...space.zAxis.numbers.submobjects]) close(l.getRight()[0], -0.25);
});

test("NumberPlane and ComplexPlane: labels down to the right of the axis, the imaginary ones too", () => {
  const plane: any = new NumberPlane({ axisConfig: { includeNumbers: true } });
  for (const l of [...plane.xAxis.numbers.submobjects]) close(l.getTop()[1], -0.1);
  for (const l of plane.yAxis.numbers.submobjects) close(l.getLeft()[0], 0.1);
  const complex: any = new ComplexPlane().addCoordinates();
  const im = complex.yAxis.numbers.submobjects;
  assert.deepEqual(im.map((l: any) => l.text), ["\u22124i", "\u22123i", "\u22122i", "\u22121i", "1i", "2i", "3i", "4i"]);
  im.forEach((l: any, i: number) => { close(l.getLeft()[0], 0.1); close(l.getTop()[1], [-4, -3, -2, -1, 1, 2, 3, 4][i] - 0.1); });
  const left: any = new ComplexPlane({ yAxisConfig: { labelDirection: [-1, 0, 0] } }).addCoordinates();
  close(left.yAxis.numbers.submobjects[0].getRight()[0], -0.1);
});

test("the middle of the ranges is at the center, whatever the labels, the ticks and the tips are", () => {
  for (const axisConfig of [{}, { includeNumbers: true }, { includeTip: false }]) {
    const axes = new Axes({ xRange: [0, 5, 1], yRange: [0, 3, 1], xLength: 10, yLength: 6, axisConfig });
    near(axes.coordsToPoint(2.5, 1.5), [0, 0, 0]);
    near(axes.coordsToPoint(0, 0), [-5, -3, 0]);
  }
});

test("plot() is a ParametricFunction, smooth through its samples, with gaps and corners on request", () => {
  const axes = new Axes({ xRange: [-2, 2, 1], yRange: [-2, 2, 1], xLength: 4, yLength: 4, tips: false });
  const rough = axes.plot((x) => x * x - 2, { xRange: [-2, 2, 1] });
  assert.ok(rough instanceof ParametricFunction);
  assert.equal(rough.points.length, 13);
  const half = rough.pointFromProportion(0.375);
  assert.ok(Math.abs(half[1] - (half[0] ** 2 - 2)) < 0.02, "five samples are enough for a parabola");
  const jagged = axes.plot((x) => x * x - 2, { xRange: [-2, 2, 1], useSmoothing: false });
  close(jagged.pointFromProportion(0.375)[1], -1.5, 1e-6, "corners:");
  near(rough.getPoint(1.5), axes.coordsToPoint(1.5, 0.25));
  const pole = axes.plot((x) => 1 / x, { discontinuities: [0], dtForDerivative: 0.5, color: "#ff0000", strokeWidth: 7 });
  assert.equal(pole.subpathStarts.length, 2);
  assert.equal(pole.strokeWidth, 7);
  assert.equal(hex(pole.strokeColor), "#ff0000");
  assert.equal(pole.fillOpacity, 0);
  // Moved to other axes it is still smooth.
  near(reprojectCurve(rough, axes).points.flat(), rough.points.flat());
});

test("plotImplicitCurve() is one path, with a part for each branch", () => {
  const axes = new Axes({ xRange: [-3, 3, 1], yRange: [-3, 3, 1], xLength: 6, yLength: 6, tips: false });
  const circle = axes.plotImplicitCurve((x, y) => x * x + y * y - 4, { strokeWidth: 3 });
  assert.equal(circle.submobjects.length, 0);
  assert.equal(circle.subpathStarts.length, 1);
  assert.equal(circle.strokeWidth, 3);
  near(circle.points[0], circle.points[circle.points.length - 1]);
  for (const p of circle.getAnchors()) close(Math.hypot(p[0], p[1]), 2, 0.01);
  assert.equal(axes.plotImplicitCurve((x, y) => x * x - y * y - 1).subpathStarts.length, 2);
  // Both branches where they come near to each other, in one cell of the grid.
  const saddle = axes.plotImplicitCurve((x, y) => (x - 0.05) * (y - 0.05) - 1e-4);
  assert.equal(saddle.subpathStarts.length, 2);
});

test("the defaults of the Riemann rectangles and of the secant are those of Manim CE", () => {
  const axes = new Axes({ xRange: [-2, 4, 1], yRange: [-4, 4, 1], xLength: 6, yLength: 8, tips: false });
  const line = axes.plot((x) => x, { xRange: [-1, 1] });
  const rects = axes.getRiemannRectangles(line, { inputSampleType: "center" }).submobjects as any[];
  assert.equal(rects.length, 20, "steps of 0.1 over the range of the graph");
  const colors = colorGradient([BLUE, GREEN], 20);
  rects.forEach((r, i) => {
    assert.equal(hex(r.fillColor), hex(i < 10 ? invertColor(colors[i]) : colors[i]));
    assert.equal(hex(r.strokeColor), hex(BLACK));
    close(r.getWidth(), 0.1001, 1e-6);
  });
  const s = axes.getSecantSlopeGroup(0, line, { dxLabel: "dx", dfLabel: "dy" });
  close(s.dxLine.getWidth(), 0.6);
  close(s.secantLine!.getLength(), 10);
  assert.deepEqual([s.dxLine, s.dfLine, s.secantLine, s.dxLabel, s.dfLabel].map((m: any) => hex(m.strokeColor ?? m.color)).slice(0, 3), [hex(YELLOW), hex(line.strokeColor), hex(GREEN)]);
  assert.ok(s.dxLabel!.getWidth() <= 0.8 * 0.6 + 1e-6 && s.dfLabel!.getHeight() <= 0.8 * 0.6 + 1e-6);
  close(s.dxLabel!.getTop()[1], s.dxLine.getCenter()[1] - s.dxLabel!.getHeight() / 2);
});

test("PolarPlane: the steps of Manim CE", () => {
  const lines = (config: any) => new PolarPlane({ includeAzimuthLabels: false, ...config }).radialLines.submobjects.length;
  assert.deepEqual(["PI radians", "TAU radians", "degrees", "gradians", null].map((azimuthUnits) => lines({ azimuthUnits })), [20, 20, 36, 40, 1]);
  assert.equal(lines({ azimuth_units: null }), 1);
  const plane = new PolarPlane();
  assert.equal(plane.radiusMax, 4);
  assert.equal(plane.circles.submobjects.length, 4);
  near(plane.polarToPoint(1, 0), [1, 0, 0]);
  close(new PolarPlane({ size: 6 }).polarToPoint(1, 0)[0], 0.75, 1e-9, "size is the width, radiusMax stays");
  // A step that is not whole is not rounded: the last part of the turn is smaller.
  const odd = new PolarPlane({ azimuthStep: 2.5, includeAzimuthLabels: false });
  const angles = (odd.radialLines.submobjects as any[]).map((l) => (Math.atan2(l.getEnd()[1], l.getEnd()[0]) / (2 * Math.PI) + 1) % 1);
  near(angles, [0, 0.4, 0.8]);
  for (const azimuthStep of [0.5, 1, 2.01, 2.5, 7]) {
    const p = new PolarPlane({ azimuthStep, includeAzimuthLabels: false }).rotate(0.3, { aboutPoint: [0, 0, 0] }).shift([1, 2, 0]);
    near(p.polarToPoint(2, 0.5), [1 + 2 * Math.cos(0.8), 2 + 2 * Math.sin(0.8), 0], 1e-3, `${azimuthStep}:`);
  }
  assert.throws(() => new PolarPlane({ azimuthStep: 0 }), RangeError);
});
