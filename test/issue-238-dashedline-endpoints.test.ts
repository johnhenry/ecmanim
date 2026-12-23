// #238: DashedLine.getStart()/getEnd() follow the line when it is transformed.
// They used to return the endpoints given to the constructor.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DashedLine, Line } from "../src/mobject/geometry.ts";

const near = (a: number[], b: number[], msg: string) => {
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, `${msg}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
};

// A solid Line built with the same endpoints and given the same transform is
// the reference for where the dashed line's ends should be.
const pairs = (config: object = {}) => [
  new DashedLine([0, 0, 0], [2, 0, 0], config),
  new Line([0, 0, 0], [2, 0, 0]),
] as const;

test("an untransformed DashedLine returns exactly the constructor endpoints", () => {
  const d = new DashedLine([0.1, 0.2, 0], [2.3, -1.7, 0]);
  assert.deepEqual(d.getStart(), [0.1, 0.2, 0]);
  assert.deepEqual(d.getEnd(), [2.3, -1.7, 0]);
  assert.ok(Math.abs(d.getLength() - Math.hypot(2.2, 1.9)) < 1e-12);
});

test("getStart/getEnd follow shift", () => {
  const [d, l] = pairs();
  d.shift([0, 5, 0]);
  l.shift([0, 5, 0]);
  near(d.getStart(), [0, 5, 0], "start");
  near(d.getEnd(), [2, 5, 0], "end");
  near(d.getEnd(), l.getEnd(), "end matches Line");
});

test("getStart/getEnd follow rotate", () => {
  const [d, l] = pairs();
  d.rotate(Math.PI / 2, { aboutPoint: [0, 0, 0] });
  l.rotate(Math.PI / 2, { aboutPoint: [0, 0, 0] });
  near(d.getStart(), [0, 0, 0], "start");
  near(d.getEnd(), [0, 2, 0], "end");
  near(d.getEnd(), l.getEnd(), "end matches Line");
  assert.ok(Math.abs(d.getAngle() - Math.PI / 2) < 1e-9, "getAngle");
  near(d.getUnitVector(), [0, 1, 0], "getUnitVector");
});

test("getStart/getEnd follow scale", () => {
  const [d, l] = pairs();
  d.scale(3, { aboutPoint: [0, 0, 0] });
  l.scale(3, { aboutPoint: [0, 0, 0] });
  near(d.getStart(), [0, 0, 0], "start");
  near(d.getEnd(), [6, 0, 0], "end");
  near(d.getEnd(), l.getEnd(), "end matches Line");
  assert.ok(Math.abs(d.getLength() - 6) < 1e-9, "getLength");
});

test("getEnd is the line's end, not the end of the last dash, for any dash layout", () => {
  for (const config of [{ numDashes: 1 }, { numDashes: 4, dashedRatio: 0.25 }, { numDashes: 7, dashedRatio: 1 }, { numDashes: 0 }]) {
    const [d, l] = pairs(config);
    // Fixed pivots: the default pivot is the bounding-box centre, which differs
    // between a dashed path (it stops at the last dash) and a solid one.
    const about = { aboutPoint: [0.5, -1, 0] };
    for (const m of [d, l]) m.shift([1, 2, 0]).rotate(0.7, about).scale(1.5, about).stretch(2, 0, about);
    near(d.getStart(), l.getStart(), `start ${JSON.stringify(config)}`);
    near(d.getEnd(), l.getEnd(), `end ${JSON.stringify(config)}`);
  }
});

test("a copy and an interpolated DashedLine report their own endpoints", () => {
  const a = new DashedLine([0, 0, 0], [2, 0, 0]);
  const b = a.copy().shift([0, 4, 0]);
  near(b.getStart(), [0, 4, 0], "copy start");
  near(b.getEnd(), [2, 4, 0], "copy end");
  near(a.getEnd(), [2, 0, 0], "original untouched");
  const mid = a.copy().interpolate(a, b, 0.5);
  near(mid.getStart(), [0, 2, 0], "interpolated start");
  near(mid.getEnd(), [2, 2, 0], "interpolated end");
});

test("putStartAndEndOn moves the ends and keeps the dashes", () => {
  const d = new DashedLine([0, 0, 0], [2, 0, 0], { numDashes: 5 });
  const subpaths = d.subpathStarts.length;
  d.shift([3, 3, 0]);
  d.putStartAndEndOn([1, 1, 0], [1, 4, 0]);
  near(d.getStart(), [1, 1, 0], "start");
  near(d.getEnd(), [1, 4, 0], "end");
  assert.equal(d.subpathStarts.length, subpaths, "still dashed");
  assert.equal(subpaths, 5);
});

test("zero-length dashes (dashedRatio 0) still report the line's end after a shift", () => {
  const d = new DashedLine([0, 0, 0], [2, 0, 0], { numDashes: 1, dashedRatio: 0 });
  d.shift([0, 1, 0]);
  near(d.getStart(), [0, 1, 0], "start");
  near(d.getEnd(), [2, 1, 0], "end");
});
