// #164: ManimGL's move_*_along_vector_field and AnimatedStreamLines.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AnimatedStreamLines, Axes, Dot, moveAlongVectorField, movePointsAlongVectorField, moveSubmobjectsAlongVectorField,
  Scene, Square, StreamLines, VGroup,
} from "../src/index.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const nearPoint = (a: number[], b: number[], eps = 1e-9) => a.forEach((x, i) => near(x, b[i], eps));
const swirl = ([x, y]: number[]) => [-y, x, 0];

async function hashesOf(add: (s: Scene) => void): Promise<string[]> {
  const hashes: string[] = [];
  const s = new Scene({ fps: 10 });
  s.onSegment = (rec) => { hashes.push(rec.hash); return undefined; };
  add(s);
  await s.wait(0.3);
  return hashes;
}

test("moveAlongVectorField: one step of velocity * dt per frame", async () => {
  const s = new Scene({ fps: 10 });
  const dot = new Dot({ point: [1, 0, 0] });
  assert.equal(moveAlongVectorField(dot, swirl), dot);
  s.add(dot);
  await s.wait(0.5);
  let p = [1, 0, 0];
  for (let i = 0; i < 5; i++) p = [p[0] - p[1] * 0.1, p[1] + p[0] * 0.1, 0];
  nearPoint(dot.getCenter(), p);
  dot.clearUpdaters();
  await s.wait(0.5);
  nearPoint(dot.getCenter(), p);
});

test("a field of two components, and one without a finite value", async () => {
  const s = new Scene({ fps: 10 });
  const a = moveAlongVectorField(new Dot(), () => [1, 2]);
  const b = moveAlongVectorField(new Dot({ point: [1, 1, 0] }), ([x]) => [1 / (x - 1), 0, 0]);
  s.add(a, b);
  await s.wait(1);
  nearPoint(a.getCenter(), [1, 2, 0]);
  nearPoint(b.getCenter(), [1, 1, 0]);
});

test("moveSubmobjectsAlongVectorField: each child on its own, and far children stop", async () => {
  const s = new Scene({ fps: 10 });
  const g = new VGroup(new Dot({ point: [1, 0, 0] }), new Dot({ point: [-2, 0, 0] }), new Dot({ point: [50, 0, 0] }));
  moveSubmobjectsAlongVectorField(g, ([x]) => [x, 0, 0]);
  s.add(g);
  await s.wait(0.1);
  nearPoint(g.submobjects.map((m) => m.getCenter()[0]), [1.1, -2.2, 50]);
});

test("movePointsAlongVectorField: every point, in the coordinates of the axes", async () => {
  const s = new Scene({ fps: 10 });
  const axes = new Axes({ xRange: [0, 10, 1], yRange: [0, 10, 1], xLength: 5, yLength: 5 }).shift([1, 0, 0]);
  const sq = new Square({ sideLength: 1 });
  const before = sq.points.map((p) => axes.pointToCoords(p));
  movePointsAlongVectorField(sq, (x, y) => [y, 0], axes); // a shear
  s.add(sq);
  await s.wait(0.1);
  sq.points.forEach((p, i) => {
    const [x, y] = axes.pointToCoords(p);
    near(x, before[i][0] + 0.1 * before[i][1]);
    near(y, before[i][1]);
  });
});

test("a cached hold is not reused for another field", async () => {
  const named = (k: string, f: any) => Object.assign(f, { hashExtra: () => k });
  const one = await hashesOf((s) => s.add(moveAlongVectorField(new Dot(), named("a", () => [1, 0, 0]))));
  const same = await hashesOf((s) => s.add(moveAlongVectorField(new Dot(), named("a", () => [1, 0, 0]))));
  const other = await hashesOf((s) => s.add(moveAlongVectorField(new Dot(), named("b", () => [1, 0, 0]))));
  assert.deepEqual(one, same);
  assert.notDeepEqual(one, other);
});

const lines = () => new StreamLines(swirl, { xRange: [-1, 1, 1], yRange: [-1, 1, 1], virtualTime: 1 });
const windows = (g: any) => g.submobjects.map((m: any) => [m.strokeStart, m.strokeEnd]);

test("AnimatedStreamLines: each line waits, then its flash runs along it again and again", async () => {
  const s = new Scene({ fps: 10 });
  const source = lines();
  const flow = new AnimatedStreamLines(source, { lagRange: 0 });
  assert.deepEqual(flow.submobjects, source.getLines(), "the same line objects");
  assert.ok(windows(flow).every(([a, b]: number[]) => a === 0 && b === 0), "nothing to see at the start");
  s.add(flow);
  await s.wait(0.3);
  near(flow.elapsed, 0.3);
  for (const [a, b] of windows(flow)) { near(a, 0); near(b, 0.6); }
  const at03 = windows(flow);
  await s.wait(0.5);
  for (const [a, b] of windows(flow)) { near(a, 0.6); near(b, 1); }
  await s.wait(0.5);
  windows(flow).forEach(([a, b]: number[], i: number) => { near(a, at03[i][0]); near(b, at03[i][1]); });
});

test("AnimatedStreamLines: lagRange, rateMultiple, lineAnimConfig, the same on every run", async () => {
  const run = async (config: any) => {
    const s = new Scene({ fps: 10 });
    const flow = new AnimatedStreamLines(lines(), config);
    s.add(flow);
    await s.wait(0.5);
    return windows(flow);
  };
  const lagged = await run({ lagRange: 1 });
  assert.ok(new Set(lagged.map(String)).size > 3, "the lines are not in step");
  assert.ok(lagged.some(([, b]: number[]) => b === 0), "some still wait");
  assert.deepEqual(await run({ lagRange: 1 }), lagged);
  for (const [, b] of await run({ lagRange: 0, rateMultiple: 0.5 })) near(b, 0.5);
  for (const [a, b] of await run({ lagRange: 0, lineAnimConfig: { timeWidth: 0.2 } })) { near(a, 0.4); near(b, 0.6); }
  assert.throws(() => new AnimatedStreamLines(lines(), { rateMultiple: 0 }), RangeError);
  assert.throws(() => new AnimatedStreamLines(lines(), { lagRange: -1 }), RangeError);
});

test("AnimatedStreamLines: two equal waits have different cache keys", async () => {
  const hashes: string[] = [];
  const s = new Scene({ fps: 10 });
  s.onSegment = (rec) => { hashes.push(rec.hash); return undefined; };
  s.add(new AnimatedStreamLines(lines()));
  await s.wait(0.3);
  await s.wait(0.3);
  assert.notEqual(hashes[0], hashes[1]);
});

test("AnimatedStreamLines: a copy flows by itself", () => {
  const flow = new AnimatedStreamLines(lines(), { lagRange: 0 });
  flow.update(0.2);
  for (const copy of [flow.copy(), flow.copy({ keepUpdaters: true }), (new VGroup(flow).copy() as any).submobjects[0]]) {
    assert.equal(copy.updaters.length, 1);
    const before = windows(flow);
    assert.deepEqual(windows(copy), before);
    copy.update(0.1);
    assert.deepEqual(windows(flow), before, "the original is untouched");
    for (const [, b] of windows(copy)) near(b, 0.6);
    near(copy.elapsed, 0.3);
  }
});
