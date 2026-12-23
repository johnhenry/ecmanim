// #164: odeSolutionPoints (ManimGL's ode_solution_points).
import { test } from "node:test";
import assert from "node:assert/strict";
import { odeSolutionPoints } from "../src/mobject/vector_field.ts";

test("samples t = 0, dt, 2dt ... below `time`, starting with a copy of state0", () => {
  const s0 = [1, 2, 3];
  const pts = odeSolutionPoints(() => [0, 0, 0], s0, 1, 0.1);
  assert.equal(pts.length, 10);
  assert.deepEqual(pts[0], s0);
  assert.notEqual(pts[0], s0);
  assert.deepEqual(pts[9], s0);
  assert.equal(odeSolutionPoints(() => [0], [1], 0.25, 0.1).length, 3);
  assert.deepEqual(odeSolutionPoints(() => [0], [1], 0, 0.1), []);
  assert.equal(odeSolutionPoints(() => [0], [1], 1).length, 100, "dt defaults to 0.01");
});

test("dy/dt = y follows exp(t)", () => {
  const dt = 0.01;
  const pts = odeSolutionPoints((y) => [y[0]], [1], 2, dt);
  for (const k of [0, 50, 100, 199]) {
    assert.ok(Math.abs(pts[k][0] - Math.exp(k * dt)) < 1e-8, `t=${k * dt}`);
  }
});

test("a rotation field keeps a 3D point on its circle", () => {
  const pts = odeSolutionPoints(([x, y]) => [-y, x, 0], [2, 0, 0], Math.PI, 0.01);
  for (const p of pts) {
    assert.ok(Math.abs(Math.hypot(p[0], p[1]) - 2) < 1e-7);
    assert.equal(p[2], 0);
  }
  const last = pts.at(-1)!;
  const t = (pts.length - 1) * 0.01;
  assert.ok(Math.abs(last[0] - 2 * Math.cos(t)) < 1e-7 && Math.abs(last[1] - 2 * Math.sin(t)) < 1e-7);
});

test("works for a longer state vector and is deterministic", () => {
  // Harmonic oscillator as [x, v] plus an idle third and fourth component.
  const f = ([x, v]: number[]) => [v, -x, 0, 1];
  const a = odeSolutionPoints(f, [1, 0, 5, 0], 1, 0.05);
  const b = odeSolutionPoints(f, [1, 0, 5, 0], 1, 0.05);
  assert.deepEqual(a, b);
  assert.equal(a[0].length, 4);
  assert.ok(Math.abs(a[10][0] - Math.cos(0.5)) < 1e-6);
  assert.ok(Math.abs(a[10][3] - 0.5) < 1e-12);
});

test("rejects a non-positive dt", () => {
  assert.throws(() => odeSolutionPoints(() => [0], [0], 1, 0), RangeError);
  assert.throws(() => odeSolutionPoints(() => [0], [0], 1, -0.1), RangeError);
});
