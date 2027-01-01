import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  Axes,
  NumberPlane,
  PolarPlane,
  ComplexPlane,
} from "../src/mobject/coordinate_systems.ts";
import { LinearBase, LogBase } from "../src/mobject/graphing_scale.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Rectangle, Polygon, Circle } from "../src/mobject/geometry.ts";
import { initMathTex } from "../src/mobject/mathtex.ts";

// A vector font is needed for Text labels; MathJax for MathTex graph labels.
before(async () => {
  await (await import("../src/renderer/fonts-node.ts")).loadVectorFont();
  await initMathTex();
});

test("getRiemannRectangles returns a VGroup of Rectangles", () => {
  const ax = new Axes({ xRange: [0, 4, 1], yRange: [0, 16, 4] });
  const graph = ax.plot((x) => x * x, { xRange: [0, 4] });
  const rects = ax.getRiemannRectangles(graph, { dx: 0.5, inputSampleType: "center" });
  assert.ok(rects instanceof VGroup);
  assert.equal(rects.submobjects.length, 8); // (4-0)/0.5, center sampling => all nonzero
  for (const r of rects.submobjects) assert.ok(r instanceof Rectangle);
});

test("getArea builds a filled Polygon region", () => {
  const ax = new Axes({ xRange: [0, 3, 1], yRange: [0, 9, 3] });
  const graph = ax.plot((x) => x * x);
  const area = ax.getArea(graph, { xRange: [0, 2], opacity: 0.5 });
  assert.ok(area instanceof Polygon);
  assert.ok(area.points.length > 0);
  assert.ok(area.fillOpacity > 0);
});

test("slopeOfTangent of y=x^2 at x=1 is about 2", () => {
  const ax = new Axes();
  const graph = ax.plot((x) => x * x);
  assert.ok(Math.abs(ax.slopeOfTangent(1, graph) - 2) < 1e-3);
});

test("getGraphLabel places a label near the curve", () => {
  const ax = new Axes({ xRange: [0, 4, 1], yRange: [0, 16, 4] });
  const graph = ax.plot((x) => x * x, { xRange: [0, 4] });
  const label = ax.getGraphLabel(graph, "x^2", { x: 2 });
  assert.ok(label.submobjects.length > 0);
  const anchor = ax.inputToGraphPoint(2, graph);
  const c = label.getCenter();
  assert.ok(Math.hypot(c[0] - anchor[0], c[1] - anchor[1]) < 2.5);
});

test("getAxisLabels adds two labels", () => {
  const ax = new Axes();
  const labels = ax.getAxisLabels("x", "y");
  assert.ok(labels instanceof VGroup);
  assert.equal(labels.submobjects.length, 2);
});

test("addCoordinates adds number mobjects to both axes", () => {
  const ax = new Axes({ xRange: [-2, 2, 1], yRange: [-2, 2, 1] });
  ax.addCoordinates();
  assert.ok(ax.getXAxis().numbers.submobjects.length > 0);
  assert.ok(ax.getYAxis().numbers.submobjects.length > 0);
});

// Regression (ECharts campaign, examples/echarts-parity/02-line-area-smooth.ts
// port): the y-axis NumberLine's own _addNumbers() positions labels with a
// LOCAL offset assuming a horizontal line ("below the tick"); Axes rotates
// the whole y-axis 90 degrees AFTER construction, so a label built that way
// lands sideways -- inside the plot area instead of beside the axis. This
// bit two independent campaign port agents before the constructor was fixed
// to rebuild y-numbers in world space (same fix addCoordinates() already had).
test("yAxisConfig.includeNumbers positions labels beside the y-axis, not inside the plot", () => {
  const ax = new Axes({
    xRange: [0, 10, 1],
    yRange: [0, 100, 20],
    yAxisConfig: { includeNumbers: true },
  });
  const labels = ax.getYAxis().numbers.submobjects;
  assert.ok(labels.length > 0, "y-axis numbers were built");
  const yAxisX = ax.getYAxis().axisLine.getCenter()[0];
  for (const label of labels) {
    const [lx] = label.getCenter();
    // Correct placement hugs the y-axis line (a small fixed buffer to its
    // side); the pre-fix bug scattered labels across the chart's x-extent
    // (multiple world units away) because the local horizontal-line offset
    // got rotated into a large sideways displacement.
    assert.ok(
      Math.abs(lx - yAxisX) < 1,
      `y-axis label at x=${lx} should hug the y-axis (x=${yAxisX}), not land inside the plot`,
    );
  }
});

test("constructor-built and addCoordinates()-built y-axis numbers land at the same positions", () => {
  const a = new Axes({ xRange: [0, 10, 1], yRange: [0, 100, 20], yAxisConfig: { includeNumbers: true } });
  const b = new Axes({ xRange: [0, 10, 1], yRange: [0, 100, 20] });
  b.addCoordinates();
  const centersA = a.getYAxis().numbers.submobjects.map((m: any) => m.getCenter());
  const centersB = b.getYAxis().numbers.submobjects.map((m: any) => m.getCenter());
  assert.equal(centersA.length, centersB.length);
  for (let i = 0; i < centersA.length; i++) {
    assert.ok(
      Math.hypot(centersA[i][0] - centersB[i][0], centersA[i][1] - centersB[i][1]) < 1e-9,
      `label ${i} should match between the two build paths`,
    );
  }
});

test("plotParametricCurve of a circle has finite points", () => {
  const ax = new Axes({ xRange: [-2, 2, 1], yRange: [-2, 2, 1] });
  const curve = ax.plotParametricCurve(
    (t) => [Math.cos(t), Math.sin(t)],
    { tRange: [0, 2 * Math.PI, 0.1] }
  );
  assert.ok(curve.points.length > 0);
  for (const p of curve.points) {
    assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
});

test("plot and plotParametricCurve draw to the end of a range that is not a multiple of the step (#402)", () => {
  const ax = new Axes({ xRange: [-2, 2, 1], yRange: [-2, 2, 1] });
  const xs = (curve: any): number[] => curve.getAnchors().map((p: number[]) => Number(ax.pointToCoords(p)[0].toFixed(9)));
  for (const range of [[0, 1, 0.3], [0, 1, 0.4], [0, 0.2, 1]]) {
    const inside = range[2] === 0.3 ? [0, 0.3, 0.6, 0.9] : range[2] === 0.4 ? [0, 0.4, 0.8] : [0];
    assert.deepEqual(xs(ax.plotParametricCurve((t) => [t, t], { tRange: range })), [...inside, range[1]]);
    const graph: any = ax.plot((x) => x, { xRange: range });
    assert.deepEqual(xs(graph), [...inside, range[1]]);
    assert.deepEqual(graph._domainSamples.at(-1), [range[1], range[1]]);
  }
  // The default range is a full turn in steps of 0.02: the circle closes.
  for (const circle of [ax.plotParametricCurve((t) => [Math.cos(t), Math.sin(t)]), ax.plotPolarGraph(() => 1)]) {
    const [first, last] = [circle.points[0], circle.points.at(-1)!];
    assert.ok(Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9);
  }
});

test("a range that is a multiple of the step keeps exactly the samples it had (#402)", () => {
  const ax = new Axes({ xRange: [-3, 3, 1], yRange: [-2, 2, 1] });
  for (const range of [[-3, 3, 0.03], [-1, 1, 0.1], [0, 1, 0.25], [0, 0, 1], [-3, 3]]) {
    const step = range[2] ?? (range[1] - range[0]) / 200, before: number[] = [];
    for (let x = range[0]; x <= range[1] + 1e-6 * step; x += step) before.push(x);
    const graph: any = ax.plot((x) => x * x, { xRange: range });
    assert.equal(graph._domainSamples.length, before.length);
    graph._domainSamples.forEach(([x, y]: number[], i: number) => assert.ok(Math.abs(x - before[i]) < 1e-9 && y === x * x));
  }
  assert.deepEqual((ax.plot((x) => 1 / x, { xRange: [-1, 1, 0.5] }) as any)._domainSamples, [[-1, -1], [-0.5, -2], [0.5, 2], [1, 1]], "a value without a point is left out");
  assert.equal(ax.plot((x) => x, { xRange: [1, 0, 0.5] }).points.length, 0, "a range the wrong way round is empty, as before");
});

test("PolarPlane builds concentric circles", () => {
  const pp = new PolarPlane({ size: 6, radiusMax: 3, radiusStep: 1 });
  assert.equal(pp.circles.submobjects.length, 3);
  for (const c of pp.circles.submobjects) assert.ok(c instanceof Circle);
  // c2p places r along the +x axis at azimuth 0.
  const p = pp.c2p(3, 0);
  assert.ok(p[0] > 0 && Math.abs(p[1]) < 1e-9);
});

test("LogBase functionOf(100) is 2 with base 10", () => {
  const lb = new LogBase(10);
  assert.ok(Math.abs(lb.functionOf(100) - 2) < 1e-9);
  assert.ok(Math.abs(lb.inverseFunctionOf(2) - 100) < 1e-6);
  const linear = new LinearBase();
  assert.equal(linear.functionOf(5), 5);
});

test("ComplexPlane n2p maps 1+1i up-right", () => {
  const cp = new ComplexPlane({ xRange: [-2, 2, 1], yRange: [-2, 2, 1] });
  const origin = cp.getOrigin();
  const p = cp.n2p({ re: 1, im: 1 });
  assert.ok(p[0] > origin[0], "real part moves right");
  assert.ok(p[1] > origin[1], "imaginary part moves up");
  const back = cp.p2n(p);
  assert.ok(Math.abs(back.re - 1) < 1e-6 && Math.abs(back.im - 1) < 1e-6);
});

test("c2p places coordinates on the rendered axis line for an asymmetric xRange (issue #1)", () => {
  // xRange not centered on zero: [0,70] instead of e.g. [-4,4]. Before the
  // fix, coordsToPoint()'s x used xAxis.numberToPoint() directly, which
  // ignored the shift() applied post-construction to re-center the axis on
  // its zero-reference — producing a constant horizontal offset for any
  // range whose reference isn't the midpoint.
  const ax = new Axes({ xRange: [0, 70, 10], yRange: [0, 1, 0.5] });
  // From the start to the tip's point; the shaft itself stops at the tip's base (#127).
  const lineStartX = ax.xAxis.axisLine.getStart()[0];
  const lineEndX = ax.xAxis.axisLine.getEnd()[0];
  assert.ok(Math.abs(ax.c2p(0, 0)[0] - lineStartX) < 1e-9);
  assert.ok(Math.abs(ax.c2p(70, 0)[0] - lineEndX) < 1e-9);

  // A dot at c2p(x, 0) for any x in range must land on the drawn axis line.
  for (const x of [0, 17.5, 35, 52.5, 70]) {
    const px = ax.c2p(x, 0)[0];
    assert.ok(px >= lineStartX - 1e-9 && px <= lineEndX + 1e-9, `c2p(${x},0)[0]=${px} outside [${lineStartX},${lineEndX}]`);
  }

  // p2c must invert c2p (round-trip), including for a non-symmetric range.
  const [rx, ry] = ax.p2c(ax.c2p(25.9, 0.25));
  assert.ok(Math.abs(rx - 25.9) < 1e-9);
  assert.ok(Math.abs(ry - 0.25) < 1e-9);
});

// Issue #31 (filed against ThreeDAxes) turned out to affect this 2D class
// identically: _xRef()/_yRef() used to check `Number.isFinite(functionOf(0))`,
// which only catches a true log-scale axis -- not a plain LINEAR range that
// simply doesn't straddle 0, like [1.1, 3.4]. Confirmed via direct repro
// before this fix: the x-axis rendered spanning world x∈[4.07, 12.57],
// nowhere near the y-axis's crossing at world x=0 -- the exact "disconnected
// axes" symptom issue #31 reports for the 3D case. Fixed by checking range
// membership (xMin <= 0 <= xMax) instead of function finiteness.
test("x-axis anchors its own minimum (not an off-segment zero) when xRange doesn't include 0 (issue #31)", () => {
  const ax = new Axes({ xRange: [1.1, 3.4, 0.5], yRange: [-1.2, 6.5, 1], xLength: 8.5, yLength: 4.2 });
  const xStart = ax.xAxis.axisLine.getStart();
  const yLine = [ax.yAxis.axisLine.getStart(), ax.yAxis.axisLine.getEnd()];

  // The x-axis's own minimum (1.1) must land at the CROSSING point -- the
  // same world point where the y-axis (whose range DOES straddle 0) sits.
  // (Axes now centers itself on screen like manim, so the crossing is not
  // necessarily the world origin.)
  const crossX = yLine[0][0];
  const crossY = ax.xAxis.axisLine.getStart()[1];
  assert.ok(Math.abs(xStart[0] - crossX) < 1e-9, `xAxis start meets the yAxis (${xStart[0]} vs ${crossX})`);
  assert.ok(yLine[0][1] < crossY && yLine[1][1] > crossY, "yAxis straddles the crossing");
  assert.ok(Math.abs(yLine[0][0] - yLine[1][0]) < 1e-9, "yAxis is vertical");

  // c2p/p2c must still round-trip correctly for values across the range.
  for (const x of [1.1, 2.25, 3.4]) {
    const [rx] = ax.p2c(ax.c2p(x, 0));
    assert.ok(Math.abs(rx - x) < 1e-9);
  }
});

test("c2p reflects a shift() applied after construction (issue #2)", () => {
  // Before the fix, coordsToPoint()/numberToPoint() computed from frozen
  // construction-time scalars (_leftX/unit), so a shift() applied to the
  // whole Axes after construction moved the rendered axis line but left
  // c2p()'s output unchanged. numberToPoint() must read the axis line's
  // live/current points instead.
  const ax = new Axes({ xRange: [-4, 4, 1], yRange: [-4, 4, 1] });
  const before = ax.c2p(0, 0.5);
  ax.shift([-1.5, 0, 0]);
  const after = ax.c2p(0, 0.5);
  assert.ok(Math.abs(after[0] - (before[0] - 1.5)) < 1e-9, `expected x to shift by -1.5, got ${before[0]} -> ${after[0]}`);
  assert.ok(Math.abs(after[1] - before[1]) < 1e-9, "y should be unaffected by a pure x shift");

  // The shifted c2p() output must still land exactly on the shifted,
  // rendered axis line.
  const lineStartX = ax.xAxis.axisLine.getStart()[0];
  const lineEndX = ax.xAxis.axisLine.getEnd()[0];
  assert.ok(Math.abs(ax.c2p(-4, 0)[0] - lineStartX) < 1e-9);
  assert.ok(Math.abs(ax.c2p(4, 0)[0] - lineEndX) < 1e-9);

  // p2c must still invert c2p after the shift.
  const [rx, ry] = ax.p2c(ax.c2p(1.5, -2.5));
  assert.ok(Math.abs(rx - 1.5) < 1e-9);
  assert.ok(Math.abs(ry - -2.5) < 1e-9);

  // Combining both bugs: an asymmetric xRange (issue #1) plus a post-
  // construction shift (issue #2) must compose correctly.
  const ax2 = new Axes({ xRange: [0, 70, 10], yRange: [0, 1, 0.5] });
  ax2.shift([3, -2, 0]);
  const l2 = ax2.xAxis.axisLine;
  assert.ok(Math.abs(ax2.c2p(0, 0)[0] - l2.getStart()[0]) < 1e-9);
  assert.ok(Math.abs(ax2.c2p(70, 0)[0] - l2.getEnd()[0]) < 1e-9);
});

test("NumberPlane with LogBase scaling maps 100 correctly", () => {
  const ax = new NumberPlane({
    xRange: [0, 4, 1],
    yAxisConfig: { scaling: new LogBase(10) },
    yRange: [1, 1000, 1],
  });
  // y=1000 => log10=3 is at the top; y=1 => log10=0 at the bottom.
  const pTop = ax.c2p(0, 1000);
  const pBot = ax.c2p(0, 1);
  assert.ok(pTop[1] > pBot[1]);
});
