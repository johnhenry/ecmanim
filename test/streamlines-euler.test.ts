// StreamLines `integrator: "euler"` (#129): Manim CE's stepping, opt-in.
// Expected points come from test/fixtures/streamlines-ce/generate.py, which
// runs CE's own loop with NumPy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { StreamLines } from "../src/mobject/vector_field.ts";
import { Scene } from "../src/scene/Scene.ts";

const ref = JSON.parse(
  readFileSync(new URL("./fixtures/streamlines-ce/euler-points.json", import.meta.url), "utf8"),
) as Record<string, number[][][]> & { first3: number[] };

const rotation = ([x, y]: number[]) => [-y, x, 0];
const anchorsOf = (line: any): number[][] => line.points.filter((_: unknown, i: number) => i % 3 === 0);

function assertMatchesCE(lines: StreamLines, expected: number[][][]): void {
  const built = lines.getLines();
  assert.equal(built.length, expected.length, "same number of lines as CE");
  built.forEach((line, i) => {
    const anchors = anchorsOf(line);
    assert.equal(anchors.length, expected[i].length, `line ${i}: same number of anchors`);
    anchors.forEach((p, j) => {
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(p[c] - expected[i][j][c]) < 1e-12, `line ${i} anchor ${j} [${c}]: ${p[c]} vs ${expected[i][j][c]}`);
      }
    });
  });
}

test("euler: start points use NumPy's default_rng(0) stream, as CE does", () => {
  const lines = new StreamLines(() => [0, 0, 0], {
    integrator: "euler", xRange: [0, 0, 1], yRange: [0, 0, 1], noiseFactor: 1,
  });
  // One grid point at the origin: start = -0.5 + random(3).
  const start = lines.getLines()[0].points[0];
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(start[c] + 0.5 - ref.first3[c]) < 1e-15);
});

test("euler: anchors match CE for a rotation field", () => {
  assertMatchesCE(
    new StreamLines(rotation, { integrator: "euler", xRange: [-1, 1, 1], yRange: [-1, 1, 1], dt: 0.1, virtualTime: 0.5 }),
    ref.rotation,
  );
});

test("euler: a line stops before the first point outside the padded box", () => {
  const lines = new StreamLines(([x, y]: number[]) => [3 * x, 3 * y, 0], {
    integrator: "euler", xRange: [-1, 1, 1], yRange: [0, 0, 1], dt: 0.1, virtualTime: 3, padding: 1,
  });
  assertMatchesCE(lines, ref.leaving);
  for (const line of lines.getLines()) {
    for (const p of anchorsOf(line)) assert.ok(Math.abs(p[0]) <= 2 && Math.abs(p[1]) <= 1, "inside the padded box");
  }
  // Fewer anchors than the step budget: the lines did stop early.
  assert.ok(anchorsOf(lines.getLines()[0]).length < Math.ceil(3 / 0.1) + 2);
});

test("euler: long lines keep every k-th point (maxAnchorsPerLine)", () => {
  assertMatchesCE(
    new StreamLines(rotation, { integrator: "euler", xRange: [0, 0, 1], yRange: [1, 1, 1], dt: 0.01, virtualTime: 3, maxAnchorsPerLine: 10 }),
    ref.thinned,
  );
});

test("euler: defaults are CE's (frame ranges, step 0.5, padding 3, noise step/2) and lines are smooth", () => {
  const lines = new StreamLines(rotation, { integrator: "euler" });
  assert.deepEqual(lines.xRange, [-8, 8, 0.5]);
  assert.deepEqual(lines.yRange, [-4, 4, 0.5]);
  assert.equal(lines.padding, 3);
  assert.equal(lines.noiseFactor, 0.25);
  assert.equal(lines.integrator, "euler");
  // 33 x 17 start points, one line each, as CE's arange(min, max + step, step).
  assert.equal(lines.getLines().length, 33 * 17);
  const line = lines.getLines()[0] as any;
  assert.equal(line.duration, (Math.ceil(3 / 0.05) + 1) * 0.05);
  // Smooth: the handles of a curved line are not on the chord between anchors.
  const [a, h, , b] = line.points;
  const cross = (h[0] - a[0]) * (b[1] - a[1]) - (h[1] - a[1]) * (b[0] - a[0]);
  assert.ok(Math.abs(cross) > 1e-9, "cubic handles bend the segment");
});

test("euler: zRange / threeDimensions add layers of start points", () => {
  const flat = new StreamLines(rotation, { integrator: "euler", xRange: [0, 1, 1], yRange: [0, 1, 1] });
  const deep = new StreamLines(rotation, { integrator: "euler", xRange: [0, 1, 1], yRange: [0, 1, 1], threeDimensions: true });
  const ranged = new StreamLines(rotation, { integrator: "euler", xRange: [0, 1, 1], yRange: [0, 1, 1], zRange: [-1, 1, 1] });
  assert.equal(flat.getLines().length, 4);
  assert.equal(deep.getLines().length, 8);
  assert.equal(ranged.getLines().length, 12);
});

test("euler: the animations work on Euler lines", async () => {
  const lines = new StreamLines(rotation, { integrator: "euler", xRange: [-1, 1, 1], yRange: [-1, 1, 1] });
  const scene = new Scene();
  scene.add(lines);
  await scene.play(lines.create({ runTime: 0.2 }));
  lines.startAnimation();
  await scene.wait(0.2);
  await scene.play(lines.endAnimation());
  for (const line of lines.getLines()) {
    for (const p of line.points) assert.ok(p.every(Number.isFinite));
  }
});

test("euler: a non-finite field ends the line instead of storing NaN", () => {
  const lines = new StreamLines(([x]: number[]) => [x > 0.4 ? NaN : 1, 0, 0], {
    integrator: "euler", xRange: [0, 0, 1], yRange: [0, 0, 1], noiseFactor: 0,
  });
  for (const p of lines.getLines()[0].points) assert.ok(p.every(Number.isFinite));
});

test("an unknown integrator is an error", () => {
  assert.throws(() => new StreamLines(rotation, { integrator: "rk2" }), /integrator must be "rk4" or "euler"/);
});

// The default must not move: these fingerprints were taken on main before the
// option existed (lines, points, colour, duration and seed point of each line).
// The field is a polynomial: Math.sin / Math.cos can differ in the last bit
// between CPU architectures, which would change the hash.
test("default (rk4) output is unchanged, with and without integrator: 'rk4'", () => {
  const field = ([x, y]: number[]) => [y - 0.3 * x, 1 - 0.5 * x * x + 0.2 * y, 0];
  const fingerprint = (cfg: Record<string, unknown>): string => {
    const s = new StreamLines(field, cfg);
    const data = s.getLines().map((l: any) => [l.points, l.strokeColor.toHex(), l.duration, l.seedPoint]);
    return `${s.getLines().length}:${createHash("sha256").update(JSON.stringify(data)).digest("hex")}`;
  };
  const custom = { xRange: [-2, 2, 1], yRange: [-1, 1], dt: 0.1, virtualTime: 2, nRepeats: 2, maxAnchorsPerLine: 12 };
  const a = "169:98933dfec264d9af01968fa36aba50a84c6fbe9e16de64ff7eca0eceb1eeb480";
  const b = "50:78cacae8da247ef924fc3c9ecc9ffc9c60cbbb5340d5fbc17b77fe1aff4e68f2";
  assert.equal(fingerprint({}), a);
  assert.equal(fingerprint(custom), b);
  assert.equal(fingerprint({ integrator: "rk4" }), a);
  assert.equal(fingerprint({ ...custom, integrator: "rk4" }), b);
  // Euler-only keys are ignored by the default path.
  assert.equal(fingerprint({ ...custom, noiseFactor: 5, padding: 0.1, zRange: [0, 2, 1] }), b);
});
