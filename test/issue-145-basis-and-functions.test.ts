// #145: basis vectors and labels, unit square, title, inverse and nonlinear
// transformations of CE's VectorScene / LinearTransformationScene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Camera, Dot, GREEN, initMathTex, LinearTransformationScene, MathTex, RED, VectorScene } from "../src/index.ts";

await initMathTex();

const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));
const scene = (config: Record<string, unknown> = {}) => {
  const s = new LinearTransformationScene({ camera: new Camera({ pixelWidth: 160, pixelHeight: 90, fps: 5 }), ...config });
  (s as any).frameHandler = async () => {};
  return s;
};
const hex = (m: any) => m.strokeColor.toHex().toLowerCase();

test("basis vectors on a VectorScene", () => {
  const s = new VectorScene();
  const g = s.getBasisVectors({ jHatColor: "#123456", strokeWidth: 6 }) as any;
  near(g.submobjects[0].getEnd(), [1, 0, 0]);
  near(g.submobjects[1].getEnd(), [0, 1, 0]);
  assert.deepEqual(g.submobjects.map(hex), [GREEN.toLowerCase(), "#123456"]);
  assert.deepEqual(s.mobjects, []);
  const added = s.addBasisVectors();
  assert.deepEqual(s.mobjects, [added]);
});

test("on a LinearTransformationScene: once, in its colours, and they move with the matrix", async () => {
  const s = scene();
  const before = [...s.mobjects];
  assert.equal(s.addBasisVectors(), s.basisVectors);
  assert.deepEqual(s.mobjects, before, "they are there already");

  const t = scene({ showBasisVectors: false, iHatColor: "#abcdef" });
  assert.equal(t.iHat, undefined);
  t.addBasisVectors();
  assert.equal(hex(t.iHat), "#abcdef");
  assert.equal(hex(t.jHat), RED.toLowerCase());
  assert.deepEqual(t.mobjects, [t.backgroundPlane, t.plane, t.iHat, t.jHat]);
  await t.applyMatrix([[0, -1], [1, 0]], { runTime: 0.2 });
  near(t.iHat.getEnd(), [0, 1, 0]);
});

test("getVectorLabel(vector, label): side, tip, turn and colour", () => {
  const s = new VectorScene();
  const v = s.getVector([4, 0], { color: "#ff0000" });
  const left = s.getVectorLabel(v, "v");
  assert.ok(left instanceof MathTex);
  near(left.getBottom(), [2, 0.1, 0], 0.02);
  near(s.getVectorLabel(v, "v", { direction: "right" }).getTop(), [2, -0.1, 0], 0.02);
  const tip = s.getVectorLabel(v, "v", { atTip: true });
  assert.ok(Math.abs(tip.getLeft()[0] - 4.1) < 0.02, String(tip.getLeft()));
  assert.ok(left.backgroundRectangle, "on a background rectangle");
  // Upright beside a vertical vector, or turned with it.
  const up = s.getVector([0, 4]);
  const wide = "abcd";
  const upright = s.getVectorLabel(up, wide), turned = s.getVectorLabel(up, wide, { rotate: true });
  assert.ok(upright.getWidth() > upright.getHeight());
  assert.ok(turned.getWidth() < turned.getHeight());
  assert.ok(upright.getCenter()[0] < 0 && turned.getCenter()[0] < 0, "left of the vector");
  // Not from the origin: beside the middle of the vector.
  near(s.getVectorLabel(s.getVector([4, 0]).shift([1, 1, 0]), "v").getBottom(), [3, 1.1, 0], 0.02);
  const own = new Dot();
  assert.equal(s.getVectorLabel(v, own), own);
  assert.throws(() => s.getVectorLabel(v, 3 as any), TypeError);
  assert.ok(s.getVectorLabel([1, 2]) instanceof MathTex, "the old form");
  assert.deepEqual(s.mobjects, []);
  const l = s.labelVector(v, "w");
  assert.deepEqual(s.mobjects, [l]);
  assert.equal(s.getBasisVectorLabels().submobjects.length, 2);
});

test("the unit square lies under the vectors and moves with the matrix", async () => {
  const s = scene();
  const v = s.addVector([1, 2]);
  const square = s.addUnitSquare({ opacity: 0.5 });
  assert.equal(s.square, square);
  near(square.getCenter(), [0.5, 0.5, 0]);
  near([square.getWidth(), square.getHeight(), square.fillOpacity, square.strokeWidth], [1, 1, 0.5, 3]);
  assert.deepEqual(s.mobjects, [s.backgroundPlane, s.plane, square, s.iHat, s.jHat, v]);
  await s.applyMatrix([[2, 0], [0, 1]], { runTime: 0.2 });
  near([square.getWidth(), square.getHeight()], [2, 1]);
});

test("the unit square is as large as the units of the plane", () => {
  const square = scene({ foregroundPlaneConfig: { xRange: [-2, 2, 1], yRange: [-2, 2, 1], xLength: 8, yLength: 4 } }).getUnitSquare();
  near([square.getWidth(), square.getHeight()], [2, 1]);
  near(square.getCenter(), [1, 0.5, 0]);
});

test("the title is at the top and stays above what comes later", () => {
  const s = scene();
  const title = s.addTitle("Hello");
  assert.equal(s.title, title);
  assert.ok(title.getTop()[1] > 3);
  s.addUnitSquare();
  s.addVector([1, 1]);
  assert.equal(s.mobjects.at(-1), title);
  const dot = new Dot();
  assert.equal(s.addTitle(dot), dot);
});

test("applyInverse and applyInverseTranspose undo the matrix", async () => {
  const s = scene();
  const v = s.addVector([1, 2]);
  const m = [[2, 1], [0, 3]];
  await s.applyMatrix(m, { runTime: 0.2 });
  near(v.getEnd(), [4, 6, 0]);
  await s.applyInverse(m, { runTime: 0.2 });
  near(v.getEnd(), [1, 2, 0]);
  await s.applyTransposedMatrix(m, { runTime: 0.2 });
  await s.applyInverseTranspose(m, { runTime: 0.2 });
  near(v.getEnd(), [1, 2, 0]);
  const m3 = [[0, 0, 1], [1, 0, 0], [0, 2, 0]];
  await s.applyInverse(m3, { runTime: 0.2 });
  near(v.getEnd(), [2, 0, 1]); // m3 * [2, 0, 1] = [1, 2, 0]
  await assert.rejects(s.applyInverse([[1, 2], [2, 4]]), /has no inverse/);
  await assert.rejects(s.applyInverse([[1, 2, 3]]), /2x2 or 3x3/);
});

test("applyNonlinearTransformation bends the plane; vectors stay straight; 3 seconds by default", async () => {
  const s = scene();
  const v = s.addVector([1, 2]);
  const points = v.points.length;
  const other = s.addVector([0, 1]);
  const f = ([x, y]: number[]) => [x + y * y, y];
  const anims = await s.applyNonlinearTransformation(f);
  assert.equal(anims[0].runTime, 3);
  assert.ok(Math.abs(s.time - 3) < 1e-9);
  near(v.getEnd(), [5, 2, 0]);
  near(other.getEnd(), [1, 1, 0]);
  assert.equal(v.points.length, points);
  const curved = s.plane!.getFamily().some((m: any) => m.points.some((p: number[]) => Math.abs(p[1] - 1.5) < 0.1 && Math.abs(p[0] - p[1] * p[1]) < 0.05));
  assert.ok(curved, "the y axis is a parabola");
  // To a point: the tip shrinks with the vector, and nothing is NaN.
  await s.applyFunction(() => [0, 0, 0], { runTime: 0.2 });
  assert.ok(v.getFamily().every((m) => m.points.every((p) => p.every(Number.isFinite))));
  assert.ok(v.getWidth() < 1e-6);
});
