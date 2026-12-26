// #140: getVector on planes, plot and plotParametricCurve on ThreeDAxes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Arrow, Axes, ComplexPlane, NumberPlane, PolarPlane, ThreeDAxes } from "../src/index.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));

test("getVector on a plane that is scaled and moved", () => {
  for (const Plane of [NumberPlane, ComplexPlane]) {
    const plane = new Plane({ xRange: [-4, 4, 1], yRange: [-2, 2, 1], xLength: 4 }).shift([1, 1, 0]);
    const v = plane.getVector([2, 1], { color: "#ff0000", buff: 0.5 } as any);
    assert.ok(v instanceof Arrow);
    near(v.getStart(), plane.coordsToPoint(0, 0));
    near(v.getEnd(), plane.coordsToPoint(2, 1));
    near(v.getEnd(), [2, 2, 0]);
    assert.equal(v.strokeColor.toHex().toLowerCase(), "#ff0000");
    assert.ok(!plane.getFamily().includes(v));
  }
  const polar = new PolarPlane({ size: 4, radiusMax: 4 });
  near(polar.getVector([2, Math.PI / 2]).getEnd(), [0, 1, 0]);
});

test("ThreeDAxes.plotParametricCurve: a helix in the coordinates of the axes", () => {
  const axes = new ThreeDAxes({ xRange: [-2, 2, 1], xLength: 8, zRange: [0, 10, 1], zLength: 5 });
  const helix = axes.plotParametricCurve((t) => [Math.cos(t), Math.sin(t), t], { tRange: [0, 10, 0.1], color: "#00ff00" });
  near(helix.points[0], [2, 0, 0]);
  near(helix.points.at(-1)!, [2 * Math.cos(10), Math.sin(10), 5], 1e-6);
  assert.equal(helix.getNumCurves(), 100);
  assert.equal(helix.fillOpacity, 0);
  assert.equal(helix.strokeColor.toHex().toLowerCase(), "#00ff00");
  assert.equal(axes.plotParametricCurve((t) => [t, 1 / t, 0], { tRange: [-1, 1, 0.5] }).getNumCurves(), 3, "1/0 is left out");
  assert.equal(axes.plotParametricCurve((t) => [t, t], { tRange: [0, 1] }).getNumCurves(), 200);
  // The end of the range is always reached, also with a last step that is shorter.
  const uneven = axes.plotParametricCurve((t) => [t, t], { tRange: [0, 1, 0.3] });
  assert.equal(uneven.getNumCurves(), 4);
  near(uneven.points.at(-1)!, axes.coordsToPoint(1, 1, 0));
  near((axes.plot((x) => x, { xRange: [0, 1, 0.3] }) as any).points.at(-1), axes.coordsToPoint(1, 1, 0));
  assert.throws(() => axes.plotParametricCurve((t) => [t, t], { tRange: [0, 1, 0] }), RangeError);
});

test("ThreeDAxes.plot: the curve of the 2D axes of the same size", () => {
  const range = { xRange: [-2, 2, 1], yRange: [-1, 1, 1], xLength: 4, yLength: 2 };
  const flat = new Axes(range).plot(Math.sin), graph: any = new ThreeDAxes(range).plot(Math.sin);
  assert.equal(graph.points.length, flat.points.length);
  graph.points.forEach((p: number[], i: number) => near(p, flat.points[i], 1e-6));
  assert.equal(graph.strokeColor.toHex(), flat.strokeColor.toHex());
  assert.deepEqual([graph.underlyingFunction, graph.tMin, graph.tMax], [Math.sin, -2, 2]);
  assert.equal(new ThreeDAxes().plot((x) => x, { xRange: [0, 1, 0.25] }).getNumCurves(), 4);
});
