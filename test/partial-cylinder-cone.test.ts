// #269: a Cylinder built with `uRange` or a Cone built with `vRange` is closed at
// the ends of that range, and the part shown sits where it is on the whole shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cone, Cylinder } from "../src/mobject/surface.ts";
import { IN, OUT, RIGHT } from "../src/core/math/vector.ts";

const near = (a: any, b: any, msg = "", eps = 1e-9) => {
  const [x, y] = [[a].flat(3), [b].flat(3)];
  assert.equal(x.length, y.length, msg);
  x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < eps, `${msg}: ${x} vs ${y}`));
};
const span = (m: any, axis: number) => { const b = m.getBoundingBox(); return [b.min[axis], b.max[axis]]; };
const points = (m: any) => m.submobjects.map((f: any) => f.points);

test("a range in the constructor: the caps are at its ends", () => {
  const cyl = new Cylinder({ uRange: [-1, 0] });
  near(span(cyl, 2), [-1, 0]);
  near(cyl.submobjects.slice(-2).map((f) => f.getCenter()[2]), [0, -1]);
  near(cyl.getStart(), [0, 0, 0]);
  near(cyl.getEnd(), [0, 0, -1]);
  assert.equal(cyl.cylHeight, 1);
  const cone = new Cone({ height: 2, vRange: [0, 0.5], direction: OUT, showBase: true });
  near(span(cone, 2), [1, 2]);
  near(span(cone.submobjects.at(-1), 0), [-0.5, 0.5], "the base is as wide as the cone is there");
  near(cone.getStart(), [0, 0, 2]);
  near(cone.getEnd(), [0, 0, 1]);
});

test("a range in the constructor and setURange / setVRange give the same shape, in the same place", () => {
  const ranges = [[-1, 0], [0, 0.25], [0.5, 1], [1, -0.5]] as Array<[number, number]>;
  for (const direction of [OUT, IN, RIGHT, [1, 2, -1]]) for (const vRange of ranges) for (const capped of [true, false]) {
    for (const uRange of [[0, 2 * Math.PI], [0, 2]] as Array<[number, number]>) for (const point of [undefined, [3, 1, -2]]) {
      const common = { direction, uRange, point, resolution: [5, 2] as [number, number] };
      const label = JSON.stringify({ ...common, vRange, capped });
      // On a cylinder u is the height and v the angle.
      const cyl = { direction, vRange: uRange, point, resolution: [2, 5] as [number, number], showEnds: capped };
      const a = new Cylinder({ ...cyl, uRange: vRange }), b = new Cylinder(cyl).setURange(vRange);
      near(points(a), points(b), `Cylinder ${label}`);
      if (Math.min(...vRange) < 0) continue;
      near(points(new Cone({ ...common, vRange, showBase: capped })), points(new Cone({ ...common, showBase: capped }).setVRange(vRange)), `Cone ${label}`);
    }
  }
});

test("a part of a turned Cylinder or Cone is where it was on the whole", () => {
  // The first half of the whole is the part. Along a cone (v) the faces are
  // interleaved, along a cylinder (u) they come row by row.
  const half = (m: any, n: number, nv: number) => m.submobjects.slice(0, n * nv).filter((_f: any, i: number) => i % nv < nv / 2).map((f: any) => f.points);
  for (const n of [5, 8]) for (const capped of [true, false]) for (const direction of [IN, RIGHT, [1, 2, -1]]) {
    const cyl = { direction, height: 4, showEnds: capped }, cone = { direction, height: 2, showBase: capped };
    const cylPart = new Cylinder({ ...cyl, resolution: [2, n] }).setURange([-2, 0]);
    // Its own resolution of 2 faces along the axis against 4 on the whole.
    near(cylPart.submobjects.slice(0, n * 2).map((f) => f.points), new Cylinder({ ...cyl, resolution: [4, n] }).submobjects.slice(0, n * 2).map((f) => f.points), "Cylinder");
    const conePart = new Cone({ ...cone, resolution: [n, 2] }).setVRange([0, 0.5]);
    near(conePart.submobjects.slice(0, n * 2).map((f) => f.points), half(new Cone({ ...cone, resolution: [n, 4] }), n, 4), "Cone");
  }
  near(span(new Cylinder({ direction: RIGHT, height: 4 }).setURange([0, 1]), 0), [0, 1]);
});

test("the whole range given explicitly is the default shape", () => {
  for (const direction of [OUT, RIGHT]) {
    assert.deepEqual(points(new Cylinder({ direction, uRange: [-1, 1] })), points(new Cylinder({ direction })));
    assert.deepEqual(points(new Cone({ direction, showBase: true, vRange: [0, 1] })), points(new Cone({ direction, showBase: true })));
  }
});
