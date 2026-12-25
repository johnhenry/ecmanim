import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, DashedLine, Line } from "../src/mobject/geometry.ts";
import { DashedVMobject } from "../src/mobject/dashed.ts";
import { TangentialArc } from "../src/mobject/arcs.ts";

test("numDashes has a limit", () => {
  for (const numDashes of [1e9, Infinity]) {
    assert.throws(() => new DashedVMobject(new Circle(), { numDashes }), /RangeError.*at most 10000/);
    assert.throws(() => new DashedLine([0, 0, 0], [1, 0, 0], { numDashes }), /RangeError.*at most 100000/);
  }
  assert.equal(new DashedVMobject(new Circle(), { numDashes: 10_000 }).submobjects.length, 10_000);
  assert.equal(new DashedLine([0, 0, 0], [1, 0, 0], { numDashes: 100_000 }).subpathStarts.length, 100_000);
});

test("TangentialArc without options says that it needs a radius", () => {
  const lines = [new Line([-1, 0, 0], [1, 0, 0]), new Line([0, -1, 0], [0, 1, 0])] as const;
  for (const config of [undefined, {}, { radius: 0 }]) {
    assert.throws(() => new TangentialArc(...lines, config as any), /needs a radius greater than 0/);
  }
});
