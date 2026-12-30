// #472: with a step of 0 or below, or an end at infinity, these added samples until the memory was full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Axes, NumberLine, ArrowVectorField, StreamLines } from "../src/index.ts";
import { StandingWave } from "../src/physics/waves.ts";

const axes = () => new Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] });
const field = (p: number[]) => [p[1], -p[0], 0];
const make: Record<string, (range: any) => any> = {
  "plot(): xRange": (r) => axes().plot((x) => x, { xRange: r }),
  "plotParametricCurve(): tRange": (r) => axes().plotParametricCurve((t) => [t, t], { tRange: r }),
  "plotPolarGraph(): thetaRange": (r) => axes().plotPolarGraph(() => 1, { thetaRange: r }),
  "ArrowVectorField: xRange": (r) => new ArrowVectorField(field as any, { xRange: r, yRange: [0, 1, 1] }),
  "ArrowVectorField: yRange": (r) => new ArrowVectorField(field as any, { yRange: r, xRange: [0, 1, 1] }),
  "StreamLines: xRange": (r) => new StreamLines(field as any, { xRange: r, yRange: [0, 1, 1] }),
  "StreamLines: yRange": (r) => new StreamLines(field as any, { yRange: r, xRange: [0, 1, 1] }),
  "StandingWave: xRange": (r) => new StandingWave({ xRange: r }),
};

for (const [name, build] of Object.entries(make)) {
  test(`${name} refuses a step that never gets to the end`, () => {
    for (const range of [[0, 1, 0], [0, 1, -0.1], [0, 1, NaN], [0, Infinity, 1], [1, 0, -0.1]]) {
      assert.throws(() => build(range), (e: any) => e instanceof RangeError
        && e.message === `${name} must be [min, max, step > 0], got [${range.join(", ")}].`, `${range}`);
    }
    assert.ok(build([0, 1, 0.5]));
    assert.ok(build([0, 1]), "a range without a step gets one");
  });
}

test("getRiemannRectangles() refuses such a dx, also the step of an axis without ticks", () => {
  const a = axes(), g = a.plot((x) => x);
  for (const dx of [0, -1, NaN]) assert.throws(() => a.getRiemannRectangles(g, { dx }), new RegExp(`dx must be above 0, got ${dx}\\.`));
  assert.throws(() => a.getRiemannRectangles(g, { xRange: [0, Infinity] }), /xRange must be/);
  const plain = new Axes({ xRange: [0, 4, 0], yRange: [0, 4, 1] });
  assert.throws(() => plain.getRiemannRectangles(plain.plot((x) => x)), /dx must be above 0, got 0, the step of the x-axis\./);
  assert.equal(plain.getRiemannRectangles(plain.plot((x) => x + 1), { dx: 1 }).submobjects.length, 4);
});

test("an axis may still have a step of 0: no ticks", () => {
  assert.equal(new NumberLine({ xRange: [0, 4, 0] }).ticks.submobjects.length, 0);
  assert.ok(new Axes({ xRange: [0, 4, 0], yRange: [0, 4, 1] }).plot((x) => x).points.length > 100);
});

test("a range from a number to itself is one point, not a loop", () => {
  const curve: any = axes().plot((x) => x, { xRange: [2, 2] });
  assert.deepEqual(curve._domainSamples, [[2, 2]]);
  assert.ok(axes().plotParametricCurve((t) => [t, t], { tRange: [2, 2] }));
});
