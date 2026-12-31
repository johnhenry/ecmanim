// #145: moving and background mobjects, labels that go with the matrices,
// ghosts, and the played helpers of CE's VectorScene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Arrow, Camera, Circle, Dot, initMathTex, LinearTransformationScene, NumberPlane, Square, VectorScene } from "../src/index.ts";

await initMathTex();

const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));
const quiet = <T,>(Cls: new (c: any) => T, config: Record<string, unknown> = {}): T => {
  const s: any = new Cls({ camera: new Camera({ pixelWidth: 160, pixelHeight: 90, fps: 5 }), ...config });
  s.frameHandler = async () => {};
  return s;
};
const quick = { runTime: 0.2 };
const shear = [[1, 1], [0, 1]];

test("a moving mobject keeps its shape, or becomes its target", async () => {
  const s = quiet(LinearTransformationScene);
  const square = new Square({ sideLength: 1 }).moveTo([0, 2, 0]), dot = new Dot({ point: [1, 1, 0] });
  s.addMovingMobject(square).addMovingMobject(dot, new Circle({ radius: 1 }).moveTo([5, 5, 0]));
  await s.applyMatrix(shear, quick);
  near(square.getCenter(), [2, 2, 0]);
  near([square.getWidth(), square.getHeight()], [1, 1]);
  near(dot.getCenter(), [2, 1, 0]);
  near([dot.getWidth()], [2], 1e-3);
  await s.applyMatrix(shear, { ...quick, aboutPoint: [0, 2, 0] });
  near(square.getCenter(), [2, 2, 0]);
  near(dot.getCenter(), [1, 1, 0]);
  await s.applyFunction(([x, y]) => [x, y * y], quick);
  near(square.getCenter(), [2, 4, 0]);
});

test("a transformable label goes with its vector and becomes L(label)", async () => {
  const s = quiet(LinearTransformationScene);
  const v = s.addVector([2, 0]);
  const label = s.addTransformableLabel(v, "v", { color: "#ff0000" });
  const plain = s.labelVector(v, "w"), at = plain.getCenter();
  const width = label.getWidth();
  await s.applyMatrix([[0, -1], [1, 0]], quick);
  near(v.getEnd(), [0, 2, 0]);
  const expected = s.getVectorLabel(v, "L(\\vec{\\textbf{v}})");
  near(label.getCenter(), expected.getCenter(), 1e-4);
  assert.ok(label.getWidth() > width * 1.5, "longer text");
  near(plain.getCenter(), at);
  await assert.rejects(async () => s.addTransformableLabel(v, new Dot() as any), TypeError);
});

test("background mobjects lie below what moves, and stay", async () => {
  const s = quiet(LinearTransformationScene);
  const c = new Circle(), d = new Dot();
  s.addBackgroundMobject(c, d).addBackgroundMobject(c);
  assert.deepEqual(s.mobjects, [s.backgroundPlane, c, d, s.plane, s.iHat, s.jHat]);
  assert.deepEqual(s.backgroundMobjects, [c, d]);
  const points = c.points.map((p) => [...p]);
  await s.applyMatrix(shear, quick);
  assert.deepEqual(c.points, points);
});

test("ghosts: only when asked for, one group per transformation, under the vectors", async () => {
  const none = quiet(LinearTransformationScene);
  await none.applyMatrix(shear, quick);
  assert.equal(none.getGhostVectors().submobjects.length, 0);
  assert.equal(none.mobjects.length, 4);

  const s = quiet(LinearTransformationScene, { leaveGhostVectors: true });
  const v = s.addVector([1, 2]);
  s.addMovingMobject(new Square());
  await s.applyMatrix(shear, quick);
  await s.applyMatrix(shear, quick);
  const [first, second] = s.getGhostVectors().submobjects as any[];
  assert.equal(first.submobjects.length, 4);
  near(first.submobjects[2].getEnd(), [1, 2, 0]);
  near(second.submobjects[2].getEnd(), [3, 2, 0]);
  assert.ok(Math.abs(first.submobjects[2].strokeOpacity - 0.3) < 1e-9);
  assert.equal(first.submobjects[3].fillOpacity, 0, "an outline is not filled");
  assert.deepEqual([first, second, s.iHat].map((m) => s.mobjects.indexOf(m)), [2, 3, 4]);
  assert.equal(v.strokeOpacity, 1);
});

test("getPieceMovement takes mobjects to their targets", async () => {
  const s = quiet(LinearTransformationScene, { leaveGhostVectors: true });
  const a: any = new Dot(), b = new Dot({ point: [1, 0, 0] });
  a.generateTarget().shift([0, 2, 0]);
  s.add(a, b);
  await s.play(s.getPieceMovement([a, b]));
  near(a.getCenter(), [0, 2, 0]);
  near(b.getCenter(), [1, 0, 0]);
  assert.equal(s.getGhostVectors().submobjects.length, 1);
});

test("writeVectorCoordinates: beside the tip, rounded or not", async () => {
  const s = quiet(VectorScene);
  const right = await s.writeVectorCoordinates(s.addVector([1.6, 1]));
  assert.ok(s.mobjects.includes(right));
  near([right.getLeft()[0]], [1.85], 0.02);
  near([right.getCenter()[1]], [1], 0.02);
  const left = await s.writeVectorCoordinates(s.addVector([-1.25, 0]), { integerLabels: false });
  near([left.getRight()[0]], [-1.5], 0.02);
  assert.ok(left.getWidth() > right.getWidth(), "-1.25 is longer than 2");
});

test("coordsToVector and showGhostMovement leave the scene as it was", async () => {
  const s = quiet(VectorScene);
  const plane = s.addPlane();
  await s.coordsToVector([-3, 2]);
  assert.deepEqual(s.mobjects, [plane]);
  await s.showGhostMovement([1, 1]);
  await s.showGhostMovement(s.getVector([1, 0]));
  assert.deepEqual(s.mobjects, [plane]);
  await s.coordsToVector([1, 2], { cleanUp: false });
  const arrow: any = s.mobjects.find((m) => m instanceof Arrow);
  near(arrow.getEnd(), [1, 2, 0]);
});

test("lockInFadedGrid is at the very back", () => {
  const s = quiet(VectorScene);
  const plane = s.addPlane();
  const faded = s.lockInFadedGrid();
  assert.ok(faded instanceof NumberPlane);
  assert.deepEqual(s.mobjects, [faded, plane]);
  assert.equal(s.plane, plane);
  assert.ok(faded.xAxis.axisLine.strokeOpacity < plane.xAxis.axisLine.strokeOpacity);
});
