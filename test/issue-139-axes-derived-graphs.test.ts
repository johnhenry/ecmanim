// #139 (first slice): Axes.plotDerivativeGraph, plotAntiderivativeGraph and
// getTangentLine. plot() itself is unchanged.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Axes } from "../src/mobject/coordinate_systems.ts";
import { Line } from "../src/mobject/geometry.ts";
import { Color } from "../src/core/color.ts";

const near = (a: number, b: number, eps: number) => Math.abs(a - b) < eps;
const mk = () => new Axes({ xRange: [-3, 3, 1], yRange: [-10, 10, 1], xLength: 6, yLength: 4 }) as any;

test("plotDerivativeGraph plots dy/dx in data space, in CE's GREEN by default", () => {
  const ax = mk();
  const graph = ax.plot((x: number) => x * x);
  const d = ax.plotDerivativeGraph(graph);
  for (const x of [-2, -0.5, 0, 1, 2.5]) assert.ok(near(d.underlyingFunction(x), 2 * x, 1e-4), `f'(${x})`);
  // The unit sizes differ (x: 1, y: 0.2), so a screen-space slope would be 5x smaller.
  const p = ax.inputToGraphPoint(1, d);
  assert.ok(near(ax.pointToCoords(p)[1], 2, 1e-3));
  assert.equal(Color.parse(d.strokeColor).toHex().toUpperCase(), "#83C167");
  const red = ax.plotDerivativeGraph((x: number) => Math.sin(x), { color: "#FF0000", xRange: [0, 1] });
  assert.equal(Color.parse(red.strokeColor).toHex().toUpperCase(), "#FF0000");
  assert.equal(red.tMin, 0);
  assert.equal(red.tMax, 1);
  assert.ok(near(red.underlyingFunction(0), 1, 1e-6));
});

test("plotAntiderivativeGraph integrates from 0 and adds yIntercept", () => {
  const ax = mk();
  const graph = ax.plot((x: number) => 2 * x);
  const F = ax.plotAntiderivativeGraph(graph);
  for (const x of [-2, 0, 1, 3]) assert.ok(near(F.underlyingFunction(x), x * x, 1e-9), `F(${x})`);
  const shifted = ax.plotAntiderivativeGraph(graph, { yIntercept: 1.5 });
  assert.ok(near(shifted.underlyingFunction(2), 5.5, 1e-9));
  // Trapezoid rule over `samples` points, as CE: coarse for a curved integrand, better with more samples.
  const cos = (x: number) => Math.cos(x);
  const coarse = ax.plotAntiderivativeGraph(cos, { samples: 3 }).underlyingFunction(2);
  const fine = ax.plotAntiderivativeGraph(cos, { samples: 400 }).underlyingFunction(2);
  assert.ok(near(coarse, (1 + 2 * Math.cos(1) + Math.cos(2)) / 2, 1e-12), "3 samples = 2 trapezoids of width 1");
  assert.ok(near(fine, Math.sin(2), 1e-5));
});

test("getTangentLine is centred on the graph, `length` long, at the tangent's screen angle", () => {
  const ax = mk();
  const graph = ax.plot((x: number) => x * x);
  const line = ax.getTangentLine(1, graph);
  assert.ok(line instanceof Line);
  assert.ok(near(line.getLength(), 5, 1e-9), "GL default length 5");
  const mid = line.getMidpoint();
  const p = ax.inputToGraphPoint(1, graph);
  assert.ok(near(mid[0], p[0], 1e-9) && near(mid[1], p[1], 1e-9));
  assert.ok(near(line.getAngle(), ax.angleOfTangent(1, graph), 1e-9));
  assert.ok(near(ax.getTangentLine(0, graph, { length: 2 }).getLength(), 2, 1e-9));
  assert.ok(near(ax.getTangentLine(0, graph).getAngle(), 0, 1e-5), "flat at the vertex");
});

test("plot() output is unchanged by the new helpers", () => {
  const ax = mk();
  const g = ax.plot((x: number) => x * x);
  const before = JSON.stringify(g.points);
  ax.plotDerivativeGraph(g);
  ax.plotAntiderivativeGraph(g);
  ax.getTangentLine(1, g);
  assert.equal(JSON.stringify(g.points), before);
  assert.equal(g.points.length, ax.plot((x: number) => x * x).points.length);
});
