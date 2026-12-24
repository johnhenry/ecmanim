// Axes helpers, slice 5 of #139: getScatterplot, bindGraphToFunc and
// ThreeDAxes.plotSurface. All additive.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Axes } from "../src/mobject/coordinate_systems.ts";
import { ThreeDAxes } from "../src/scene/three_d.ts";
import { Dot } from "../src/mobject/geometry.ts";
import { VMobject } from "../src/mobject/VMobject.ts";
import { Surface } from "../src/mobject/surface.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { Color } from "../src/core/color.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const mkAxes = () => new Axes({ xRange: [-4, 4, 1], yRange: [-2, 6, 1], xLength: 8, yLength: 4 });

test("getScatterplot: one Dot per pair, at the data point, with the dot options", () => {
  const ax = mkAxes().shift([1, -0.5, 0]) as Axes;
  const xs = [-2, 0, 3], ys = new Float64Array([1, 4, 2]);
  const plot = ax.getScatterplot(xs, ys, { radius: 0.2, color: "#ff0000" });
  assert.equal(plot.submobjects.length, 3);
  plot.submobjects.forEach((dot, i) => {
    assert.ok(dot instanceof Dot);
    assert.ok(near(dot.getCenter(), ax.coordsToPoint(xs[i], ys[i]), 1e-6));
    assert.ok(Math.abs(dot.getWidth() - 0.4) < 1e-3);
    assert.equal(Color.parse(dot.color as any).toHex().toLowerCase(), "#ff0000");
  });
});

test("getScatterplot: skips non-finite pairs and rejects unequal lengths", () => {
  const ax = mkAxes();
  assert.equal(ax.getScatterplot([0, NaN, 1], [0, 1, Infinity]).submobjects.length, 1);
  assert.throws(() => ax.getScatterplot([0, 1], [0]), /same length, got 2 and 1/);
});

test("bindGraphToFunc: draws the function now and again on every update", () => {
  const ax = mkAxes();
  const k = new ValueTracker(1);
  const graph = ax.plot((x) => x);
  const n = graph.getAnchors().length;
  const f = (x: number) => k.getValue() * x * 0.5;
  assert.equal(ax.bindGraphToFunc(graph, f), graph, "returns the graph");
  const matches = () => graph.getAnchors().every((p) => {
    const [x, y] = ax.pointToCoords(p);
    return Math.abs(y - f(x)) < 1e-6;
  });
  assert.equal(graph.getAnchors().length, n, "keeps the x samples");
  assert.ok(matches(), "drawn when bound");
  k.setValue(-1);
  assert.ok(!matches());
  graph.update(1 / 30);
  assert.ok(matches(), "redrawn by its updater");
  assert.ok(near(ax.inputToGraphPoint(2, graph), ax.coordsToPoint(2, -1)), "graph helpers follow the new function");
  // The axes moved: the graph follows them.
  ax.shift([0, 1, 0]);
  graph.update(0);
  assert.ok(matches());
});

test("bindGraphToFunc: smooth by default, straight with jagged, skips non-finite values", () => {
  const ax = mkAxes();
  const f = (x: number) => (x < 0 ? NaN : x * x * 0.3);
  const coarse = () => ax.plot((x) => x, { xRange: [-4, 4, 1] });
  const straight = (g: VMobject) => {
    const p = g.points;
    for (let i = 0; i + 3 < p.length; i += 3) {
      const cross = (p[i + 1][0] - p[i][0]) * (p[i + 3][1] - p[i][1]) - (p[i + 1][1] - p[i][1]) * (p[i + 3][0] - p[i][0]);
      if (Math.abs(cross) > 1e-9) return false;
    }
    return true;
  };
  const smooth = ax.bindGraphToFunc(coarse(), f);
  const jagged = ax.bindGraphToFunc(coarse(), f, { jagged: true });
  assert.equal(smooth.getAnchors().length, jagged.getAnchors().length);
  assert.ok(smooth.points.flat().every(Number.isFinite));
  assert.ok(near(jagged.getAnchors()[0], ax.coordsToPoint(0, 0)), "starts at the first finite sample");
  assert.ok(straight(jagged));
  assert.ok(!straight(smooth));
});

test("bindGraphToFunc: a curve that did not come from plot() uses the x of its anchors", () => {
  const ax = mkAxes();
  const curve = new VMobject();
  curve.setPointsAsCorners([-1, 0, 2].map((x) => ax.coordsToPoint(x, 3)));
  ax.bindGraphToFunc(curve, (x) => x + 1);
  assert.deepEqual(
    curve.getAnchors().map((p) => ax.pointToCoords(p).map((v) => Math.round(v * 1e6) / 1e6 + 0)),
    [[-1, 0], [0, 1], [2, 3]],
  );
});

test("plotSurface: z = f(x, y) in the axes' coordinates, over their ranges by default", () => {
  const ax = new ThreeDAxes({ xRange: [-2, 2, 1], yRange: [-3, 3, 1], zRange: [0, 10, 5], xLength: 6, yLength: 6, zLength: 3 });
  const f = (x: number, y: number) => x * x + y;
  const s = ax.plotSurface(f, { resolution: [4, 6] });
  assert.ok(s instanceof Surface);
  assert.equal(s.submobjects.length, 24);
  assert.deepEqual([s.uRange, s.vRange], [[-2, 2], [-3, 3]]);
  for (const face of s.submobjects) {
    for (const p of [face.points[0], face.points[3], face.points[6]]) {
      const [x, y, z] = ax.pointToCoords(p);
      assert.ok(Math.abs(z - f(x, y)) < 1e-6);
    }
  }
  const part = ax.plotSurface(f, { uRange: [0, 1], vRange: [1, 2], resolution: 2, fillOpacity: 0.4 });
  assert.deepEqual([part.uRange, part.vRange], [[0, 1], [1, 2]]);
  assert.equal(part.fillOpacity, 0.4);
});

test("plotSurface: colorscale colours faces by the chosen data coordinate", () => {
  const ax = new ThreeDAxes({ zLength: 2 });
  const base = (face: any) => face.baseColor.toHex().toLowerCase();
  const scale: any = [["#0000ff", -1], ["#ff0000", 1]];
  // z = x: faces with x (and z) above 1 are red, below -1 blue.
  const byZ = ax.plotSurface((x) => x, { resolution: 8, colorscale: scale });
  assert.equal(base(byZ.submobjects[0]), "#0000ff");
  assert.equal(base(byZ.submobjects.at(-1)), "#ff0000");
  // By y instead: the first column of faces runs from low y to high y.
  const byY = ax.plotSurface(() => 0, { resolution: 8, colorscale: scale, colorscaleAxis: 1 });
  assert.equal(base(byY.submobjects[0]), "#0000ff");
  assert.equal(base(byY.submobjects[7]), "#ff0000");
});
