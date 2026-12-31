// #177: property tests for the path functions (src/core/math/paths.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, distance, even, point, unit } from "./_strategies.ts";
import { clockwisePath, counterclockwisePath, pathAlongArc, pathAlongCircles, spiralPath, straightPath, type PathFunc } from "../src/core/math/paths.ts";

const length = (v: number[]) => Math.hypot(...v);
const minus = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
/** An arc of up to nearly a full turn. At a full turn there is no circle through two different points. */
const angle = () => even(0.05, 6).chain((a) => fc.constantFrom(a, -a));
const axis = () => point(1).filter((a) => length(a) > 0.1);
const several = () => fc.array(fc.tuple(point(10), point(10)), { minLength: 1, maxLength: 5 });
/** `to`, moved along the axis to the height of `from`: an arc about an axis does not change the height (#492). */
const level = (from: number[], to: number[], ax: number[]) => {
  const up = ax.map((v) => v / length(ax)), by = minus(to, from).reduce((sum, v, i) => sum + v * up[i], 0);
  return to.map((v, i) => v - by * up[i]);
};
const Z = [0, 0, 1];
const near = (a: number[], b: number[], eps: number, what = "") => assert.ok(distance(a, b) <= eps, `${what} ${a} is not ${b}`);

test("every path begins at the start and ends at the end, and keeps the number of points", async () => {
  await check(fc.property(several(), angle(), axis(), unit(), (pairs, a, ax, t) => {
    const from = pairs.map((p) => p[0]), to = pairs.map((p) => p[1]);
    const onLevel = (up: number[]) => to.map((p, i) => level(from[i], p, up));
    const paths: Array<[string, PathFunc, number[][]]> = [
      ["straight", straightPath(), to], ["circles", pathAlongCircles(a, from.map((p) => p.map((v) => v / 2)), ax), to], ["spiral", spiralPath(a, ax), to],
      ["arc", pathAlongArc(a, ax), onLevel(ax)], ["clockwise", clockwisePath(), onLevel(Z)], ["counterclockwise", counterclockwisePath(), onLevel(Z)],
    ];
    for (const [name, path, to] of paths) {
      const given = JSON.stringify([from, to]);
      path(from, to, 0).forEach((p, i) => near(p, from[i], 1e-7, `${name} at 0:`));
      path(from, to, 1).forEach((p, i) => near(p, to[i], 1e-7, `${name} at 1:`));
      assert.equal(path(from, to, t).length, from.length);
      assert.equal(JSON.stringify([from, to]), given, `${name} does not change what it was given`);
    }
  }));
});

test("an arc about the z axis turns by its angle at an even speed, at one distance from its centre", async () => {
  await check(fc.property(point(10), point(10), angle(), unit(), (from, to, a, t) => {
    from[2] = to[2] = 0;
    fc.pre(distance(from, to) > 0.1);
    const path = pathAlongArc(a), at = (alpha: number) => path([from], [to], alpha)[0];
    // The chord of the part up to t against the whole one: both belong to one circle.
    const radius = length(minus(to, from)) / 2 / Math.abs(Math.sin(a / 2));
    const chord = 2 * radius * Math.abs(Math.sin((a * t) / 2));
    const eps = 1e-7 * Math.max(1, radius);
    assert.ok(Math.abs(length(minus(at(t), from)) - chord) < eps, `${length(minus(at(t), from))} is not ${chord}`);
    assert.ok(Math.abs(length(minus(at(1), at(1 - t))) - chord) < eps);
    assert.equal(at(t)[2], 0);
  }));
});

test("the way back along the same arc is the arc with the same angle the other way round", async () => {
  await check(fc.property(point(10), point(10), angle(), axis(), unit(), (from, given, a, ax, t) => {
    const to = level(from, given, ax);
    near(pathAlongArc(a, ax)([from], [to], t)[0], pathAlongArc(-a, ax)([to], [from], 1 - t)[0], 1e-5);
  }));
});

test("a very small angle is the straight path, and half a turn is the named one", async () => {
  await check(fc.property(several(), unit(), (pairs, t) => {
    const from = pairs.map((p) => p[0]), to = pairs.map((p) => level(p[0], p[1], Z)), straight = straightPath()(from, to, t);
    assert.deepEqual(pathAlongArc(0.005)(from, to, t), straight);
    assert.deepEqual(spiralPath(-0.005)(from, to, t), straight);
    assert.deepEqual(clockwisePath()(from, to, t), pathAlongArc(-Math.PI)(from, to, t));
    assert.deepEqual(counterclockwisePath()(from, to, t), pathAlongArc(Math.PI)(from, to, t));
    pathAlongArc(0.0101)(from, to, t).forEach((p, i) => near(p, straight[i], 0.2, "no jump beside the limit:"));
  }));
});

test("a spiral about an axis at right angles goes away from the start at an even speed", async () => {
  await check(fc.property(point(10), point(10), angle(), unit(), (from, to, a, t) => {
    from[2] = to[2] = 0;
    const p = spiralPath(a)([from], [to], t)[0];
    assert.ok(Math.abs(length(minus(p, from)) - t * length(minus(to, from))) < 1e-9);
  }));
});

test("points that turn on their circles keep their distance to the centre when both ends have it", async () => {
  await check(fc.property(point(10), point(10), angle(), unit(), (center, from, a, t) => {
    const v = minus(from, center), c = Math.cos(a), s = Math.sin(a);
    const to = [center[0] + c * v[0] - s * v[1], center[1] + s * v[0] + c * v[1], from[2]];
    const p = pathAlongCircles(a, [center])([from], [to], t)[0];
    assert.ok(Math.abs(length(minus(p, center)) - length(v)) < 1e-7);
  }));
});
