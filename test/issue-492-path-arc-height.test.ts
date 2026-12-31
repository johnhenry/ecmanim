// pathArc reaches the end also when start and end are not at the same height along the axis (#492).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, distance, point, unit } from "./_strategies.ts";
import { pathAlongArc } from "../src/core/math/paths.ts";
import { Dot, Transform } from "../src/node.ts";

const angle = () => fc.double({ min: 0.05, max: 6, noNaN: true }).chain((a) => fc.constantFrom(a, -a));

test("from the start to the end, for every axis, and evenly along the axis", async () => {
  const axis = () => point(1).filter((a) => Math.hypot(...a) > 0.1);
  await check(fc.property(point(10), point(10), angle(), axis(), unit(), (from, to, a, ax, t) => {
    const path = pathAlongArc(a, ax), at = (alpha: number) => path([from], [to], alpha)[0];
    assert.ok(distance(at(0), from) < 1e-7);
    assert.ok(distance(at(1), to) < 1e-7);
    const n = Math.hypot(...ax), height = (p: number[]) => (p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2]) / n;
    assert.ok(Math.abs(height(at(t)) - (height(from) + t * (height(to) - height(from)))) < 1e-7);
  }));
});

test("seen along the axis it is the same arc, and in a flat scene nothing changes", async () => {
  await check(fc.property(point(10), point(10), angle(), unit(), (from, to, a, t) => {
    const flat = pathAlongArc(a)([[from[0], from[1], 1.5]], [[to[0], to[1], 1.5]], t)[0], p = pathAlongArc(a)([from], [to], t)[0];
    assert.ok(p[0] === flat[0] && p[1] === flat[1]);
    assert.equal(flat[2], 1.5);
  }));
});

test("a Transform with pathArc does not jump at the end", () => {
  const dot = new Dot({ point: [0, 0, 0] }), anim: any = new Transform(dot, new Dot({ point: [1, 0, 2] }), { pathArc: 2, rateFunc: (t: number) => t });
  anim.begin();
  anim.interpolate(0.5);
  assert.ok(Math.abs(dot.getCenter()[2] - 1) < 1e-9);
  anim.interpolate(0.999);
  assert.ok(Math.abs(dot.getCenter()[2] - 1.998) < 1e-9);
});
