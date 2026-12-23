// #142 (first slice): the path functions are exported from the package root,
// and GrowArrow grows an arrow (shaft and tip) out of its start point.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as root from "../src/index.ts";
import * as paths from "../src/core/math/paths.ts";
import { Arrow } from "../src/mobject/geometry.ts";
import { GrowFromPoint } from "../src/animation/extra.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < eps);

test("the six path functions are exported from the root and are the core ones", () => {
  for (const name of ["straightPath", "pathAlongArc", "clockwisePath", "counterclockwisePath", "pathAlongCircles", "spiralPath"] as const) {
    assert.equal(typeof (root as any)[name], "function", `${name} is exported`);
    assert.equal((root as any)[name], (paths as any)[name], `${name} is the same function`);
  }
  // A half-turn arc path passes through the top of the circle between the points.
  const mid = (root as any).pathAlongArc(-Math.PI)([[-1, 0, 0]], [[1, 0, 0]], 0.5)[0];
  assert.ok(near(mid, [0, 1, 0]), `midpoint ${mid}`);
});

test("GrowArrow grows shaft and tip from the arrow's start point", () => {
  const GrowArrow = (root as any).GrowArrow;
  assert.equal(typeof GrowArrow, "function", "GrowArrow is exported");
  const arrow = new Arrow([1, 1, 0], [4, 1, 0]);
  const start = [...arrow.getStart()];
  const finalFamily = arrow.getFamily().map((m: any) => m.points.map((p: number[]) => [...p]));
  const anim = new GrowArrow(arrow);
  assert.ok(anim instanceof GrowFromPoint);
  anim.begin();
  anim.interpolate(0);
  for (const m of arrow.getFamily()) for (const p of m.points) assert.ok(near(p, start), "everything starts at the start point");
  anim.interpolate(0.5);
  arrow.getFamily().forEach((m: any, i: number) => m.points.forEach((p: number[], j: number) => {
    const f = finalFamily[i][j];
    assert.ok(near(p, [(start[0] + f[0]) / 2, (start[1] + f[1]) / 2, (start[2] + f[2]) / 2]), "halfway between the start point and the final position");
  }));
  anim.finish();
  arrow.getFamily().forEach((m: any, i: number) => m.points.forEach((p: number[], j: number) => assert.ok(near(p, finalFamily[i][j]), "ends on the original arrow")));
});
