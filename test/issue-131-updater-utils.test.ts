// #131 (first slice): alwaysShift / alwaysRotate and the CE `index` /
// `call_updater` options of addUpdater.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as root from "../src/index.ts";
import { Square, Dot } from "../src/mobject/geometry.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < eps);

test("alwaysShift moves at `rate` units per second along the normalized direction", () => {
  const alwaysShift = (root as any).alwaysShift;
  assert.equal(typeof alwaysShift, "function", "alwaysShift is exported");
  const sq = new Square();
  assert.equal(alwaysShift(sq, [0, 5, 0], 2), sq, "returns the mobject");
  sq.update(0.5);
  assert.ok(near(sq.getCenter(), [0, 1, 0]), `centre ${sq.getCenter()}`);
  // CE defaults: RIGHT at 0.1 units per second.
  const d = alwaysShift(new Dot());
  d.update(10);
  assert.ok(near(d.getCenter(), [1, 0, 0]), `centre ${d.getCenter()}`);
});

test("alwaysRotate turns at `rate` radians per second", () => {
  const alwaysRotate = (root as any).alwaysRotate;
  assert.equal(typeof alwaysRotate, "function", "alwaysRotate is exported");
  const dot = new Dot({ point: [1, 0, 0] });
  assert.equal(alwaysRotate(dot, Math.PI / 2, { aboutPoint: [0, 0, 0] }), dot);
  dot.update(1);
  assert.ok(near(dot.getCenter(), [0, 1, 0], 1e-9), `centre ${dot.getCenter()}`);
  // CE default rate: 20 degrees per second.
  const d2 = alwaysRotate(new Dot({ point: [1, 0, 0] }), undefined, { aboutPoint: [0, 0, 0] });
  d2.update(4.5);
  assert.ok(near(d2.getCenter(), [0, 1, 0], 1e-9), `centre ${d2.getCenter()}`);
});

test("addUpdater({ index }) inserts instead of appending", () => {
  const sq = new Square();
  const calls: string[] = [];
  const a = () => { calls.push("a"); };
  const b = () => { calls.push("b"); };
  const c = () => { calls.push("c"); };
  sq.addUpdater(a);
  sq.addUpdater(b);
  sq.addUpdater(c, { index: 0 } as any);
  assert.deepEqual(sq.getUpdaters(), [c, a, b]);
  sq.update(1 / 60);
  assert.deepEqual(calls, ["c", "a", "b"]);
});

test("addUpdater({ callUpdater: true }) runs the updater once with dt = 0", () => {
  const sq = new Square();
  const seen: Array<[unknown, number]> = [];
  sq.addUpdater((m, dt) => { seen.push([m, dt]); }, { callUpdater: true } as any);
  assert.deepEqual(seen, [[sq, 0]]);
});

test("addUpdater without the new options appends and does not call, as before", () => {
  const sq = new Square();
  let n = 0;
  const a = () => { n++; };
  const b = () => { n++; };
  sq.addUpdater(a);
  sq.addUpdater(b, { stage: "update" });
  assert.deepEqual(sq.getUpdaters(), [a, b]);
  assert.equal(n, 0);
});
