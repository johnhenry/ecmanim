// Manim CE's methods of a vector field, and a graph that grows with .animate (#141).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArrowVectorField, Axes, DiGraph, Dot, FadeIn, Graph, Scene, Square, StreamLines, VGroup, VectorField } from "../src/index.ts";

const swirl = ([x, y]: number[]): number[] => [-y, x, 0];
const near = (a: number[], b: number[], by = 1e-6): void => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= by, `${a} ~ ${b}`));

test("nudge: Runge-Kutta along the field, as a whole or point by point", () => {
  const field = new VectorField(swirl), dot = new Dot({ point: [1, 0, 0] });
  // One step of CE's formula for dt = 1.
  field.nudge(dot);
  near(dot.getCenter(), [1 - 1 / 2 + 1 / 24, 1 - 1 / 6, 0]);
  dot.moveTo([1, 0, 0]);
  assert.equal(field.nudge(dot, Math.PI / 2, 200), field);
  near(dot.getCenter(), [0, 1, 0], 1e-6);

  const square = new Square({ sideLength: 1 }).moveTo([2, 0, 0]), whole = square.copy(), size = square.getWidth();
  field.nudge(whole, Math.PI / 4, 50);
  near([whole.getWidth()], [size]);
  field.nudge(square, Math.PI / 4, 50, true);
  near([square.getWidth()], [size * Math.SQRT2], 1e-3); // turned by 45 degrees
  const still = new VectorField(() => [NaN, 1, 0]);
  near(new Dot({ point: [1, 1, 0] }).getCenter(), (still.nudge(dot.moveTo([1, 1, 0])), dot.getCenter()));
  assert.throws(() => field.nudge(dot, 1, 0), /substeps/);
  assert.throws(() => field.nudge(dot, NaN), /dt/);
});

test("updaters: getNudgeUpdater, and the field's own arrows", async () => {
  const field = new ArrowVectorField(() => [1, 0, 0], { xRange: [0, 1, 1], yRange: [0, 0, 1] }), dot = new Dot(), scene = new Scene({ fps: 10 });
  dot.addUpdater(field.getNudgeUpdater(2));
  scene.add(field, dot);
  const before = field.submobjects.map((m) => m.getCenter()[0]);
  field.startSubmobjectMovement();
  field.startSubmobjectMovement(0.5); // in place of the first
  await scene.wait(1);
  near([dot.getCenter()[0]], [2], 1e-6);
  near(field.submobjects.map((m) => m.getCenter()[0]), before.map((x) => x + 0.5), 1e-6);
  field.stopSubmobjectMovement();
  assert.equal(field.updaters.length, 0);
  await scene.wait(1);
  near(field.submobjects.map((m) => m.getCenter()[0]), before.map((x) => x + 0.5), 1e-6);
});

test("shiftFunc, scaleFunc, color, zRange and a coordinate system", () => {
  near(VectorField.shiftFunc(swirl, [1, 0, 0])([2, 3, 0]), swirl([1, 3]));
  near(VectorField.scaleFunc(swirl, 2)([2, 3, 0]), swirl([4, 6]));
  const field: any = new ArrowVectorField(swirl, { xRange: [0, 2, 1], yRange: [0, 1, 1], zRange: [-1, 1], step: 1, color: "#00ff00" });
  assert.equal(field.submobjects.length, 3 * 2 * 3);
  assert.deepEqual([...new Set(field.submobjects.map((a: any) => a.fieldPoint[2]))], [-1, 0, 1]);
  assert.ok(field.submobjects.every((a: any) => a.strokeColor.toHex().toLowerCase() === "#00ff00"));
  const axes = new Axes({ xRange: [0, 10, 1], yRange: [0, 10, 1], xLength: 5, yLength: 5 }), lines = new StreamLines(() => [1, 0, 0], { xRange: [2, 3], yRange: [2, 3] });
  const box = lines.getBoundingBox();
  assert.equal(lines.fitToCoordinateSystem(axes), lines);
  near(lines.getBoundingBox().min, axes.coordsToPoint(box.min[0], box.min[1]), 1e-6);
});

for (const Kind of [Graph, DiGraph] as any[]) test(`${Kind.name}: .animate.addVertices() and the others`, async () => {
  const g = new Kind([1, 2, 3], [[1, 2], [2, 3]], { layout: "circular", labels: false }), scene = new Scene({ fps: 10 });
  scene.add(g);
  const seen: number[] = [];
  scene.frameHandler = async () => { const v = g.getVertex(4); if (v) seen.push(v.strokeEnd); };
  await scene.play(g.animate.addVertices(4));
  assert.deepEqual([g.vertices.size, scene.mobjects.length, scene.mobjects[0] === g], [4, 1, true]);
  assert.ok(g.submobjects.includes(g.getVertex(4)) && seen[1] < 1, `${seen}`);
  await scene.play(g.animate({ runTime: 0.5, animation: FadeIn }).addEdges([4, 5], [1, 3]));
  assert.ok(Math.abs(scene.time - 1.5) < 1e-9);
  assert.deepEqual([g.vertices.size, g.edges.size], [5, 4]);
  assert.deepEqual(g.submobjects, [...g.getEdgeMobjects(), ...g.getVertexMobjects()]);

  const gone = [g.getVertex(1), g.getEdge(1, 2), g.getEdge(1, 3)];
  let drawn = 0;
  scene.frameHandler = async () => { if (gone.every((m) => g.submobjects.includes(m))) drawn++; };
  await scene.play(g.animate.removeVertices(1));
  assert.ok(drawn > 5, "they are there until the end");
  assert.ok(gone.every((m) => !g.getFamily().includes(m)) && g.vertices.size === 4 && g.edges.size === 2);
  await scene.play(g.animate.removeEdges([2, 3]));
  assert.deepEqual([g.edges.size, scene.mobjects.length, g.submobjects.length], [1, 1, 5]);
  assert.throws(() => g.animate.shift([1, 0, 0]).addVertices(9), /cannot be chained/);
  assert.throws(() => g.animate.addVertices(9).shift([1, 0, 0]), /cannot be chained/);
  assert.equal(g.getVertex(9), undefined);
});

for (const Kind of [Graph, DiGraph] as any[]) test(`${Kind.name}: .animate.addVertices() and the others add the graph when it is not there`, async () => {
  for (const [name, args] of [["addVertices", [4]], ["addEdges", [[3, 1]]], ["removeVertices", [1]], ["removeEdges", [[1, 2]]]] as Array<[string, any[]]>) for (const how of ["alone", "left out with -n", "skip()", "in a group"]) {
    const g = new Kind([1, 2, 3], [[1, 2], [2, 3]], { layout: "circular", labels: false }), group = new VGroup(new Square(), g);
    const scene = new Scene({ fps: 10 }) as any;
    if (how === "left out with -n") scene.onSegment = () => ({ skip: true });
    if (how === "in a group") scene.add(group);
    const old = g.submobjects.slice(), top = how === "in a group" ? group : g, seen: boolean[] = [];
    scene.frameHandler = async (mobjects: any[]) => {
      const drawn = mobjects.flatMap((m) => m.getFamily());
      seen.push(mobjects.length === 1 && old.every((m: any) => drawn.filter((x) => x === m).length === 1));
    };
    if (how === "skip()") await scene.skip(() => scene.play(g.animate[name](...args)));
    else await scene.play(g.animate[name](...args));
    assert.ok(seen.every(Boolean) && (seen.length > 0) === !(how === "left out with -n" || how === "skip()"), `${name}, ${how}: all of the graph is there once`);
    assert.deepEqual([scene.mobjects.length, scene.mobjects[0] === top], [1, true], `${name}, ${how}`);
    assert.deepEqual(g.submobjects, [...g.getEdgeMobjects(), ...g.getVertexMobjects()]);
  }
});

test("a new vertex goes to its position, its place in the layout, or the middle of the graph", () => {
  const at = (g: any, id: number, place: number[]): void => near(g.getVertex(id).getCenter(), place, 1e-6);
  const g = new Graph([1, 2], [[1, 2]], { layout: { 1: [-1, 0, 0], 2: [1, 0, 0], 3: [0, 1, 0] }, layout_scale: 1 }).shift([3, 0, 0]) as any;
  g.addVertices(3, 4, 5, { positions: { 4: [0, -2, 0] } });
  at(g, 3, [3, 1, 0]); at(g, 4, [0, -2, 0]); at(g, 5, [3, 0, 0]);
  const c = new Graph([1, 2], [], { layout: "circular" }).shift([0, 2, 0]) as any, middle = c.getCenter();
  c.addEdges([1, 7], [2, 8], { positions: { 8: [5, 5] } });
  at(c, 7, middle); at(c, 8, [5, 5, 0]);
  const empty = new Graph([], []) as any;
  empty.addVertices(1);
  at(empty, 1, [0, 0, 0]);
});

test("a vertex can be a pair or an object, and only options at the end are options", async () => {
  const make = (): any => new Graph([[0, 0], [0, 1]], [[[0, 0], [0, 1]]], { layout: "circular" });
  const ids = (g: any): string[] => [...g.vertices.keys()];
  const g = make();
  assert.equal(g.addVertices([1, 1], [2, 2], { positions: { "2,2": [5, 5, 0] } }).length, 2);
  assert.deepEqual(ids(g), ["0,0", "0,1", "1,1", "2,2"]);
  near(g.getVertex([2, 2]).getCenter(), [5, 5, 0], 1e-6);
  assert.equal(g.addEdges([[0, 1], [3, 3]], [[3, 3], [1, 1]]).length, 2);
  assert.ok(g.getVertex([3, 3]), "an edge brings its vertex");
  near(g.getEdge([0, 1], [3, 3]).getEnd(), g.getVertex([3, 3]).getCenter(), 1e-6);
  g.removeVertices([3, 3]);
  assert.deepEqual([ids(g).length, g.edges.size], [4, 1]);

  class Town { name: string; constructor(name: string) { this.name = name; } toString(): string { return this.name; } }
  const own = { positions: [1, 2], toString: () => "own" }, bare = Object.assign(Object.create(null), { positions: { 9: [1, 2, 0] } });
  const t = new Graph([], []) as any;
  assert.equal(t.addVertices(new Town("Ulm"), own).length, 2);
  assert.deepEqual(ids(t), ["Ulm", "own"]);
  t.addVertices(9, bare);
  near(t.getVertex(9).getCenter(), [1, 2, 0], 1e-6);

  const scene = new Scene({ renderer: null, fps: 10 } as any), a = make();
  await scene.play(a.animate.addVertices([1, 1]));
  assert.ok(a.getVertex([1, 1]));
  await scene.play(a.animate.addEdges([[0, 1], [1, 1]]));
  assert.ok(a.getEdge([0, 1], [1, 1]));
  await scene.play(a.animate.removeVertices([1, 1]));
  assert.deepEqual([ids(a), a.edges.size], [["0,0", "0,1"], 1]);
});

test("a vertex that was removed comes back to its place, also in a graph that was moved, scaled or turned", () => {
  for (const change of [(_: any) => {}, (g: any) => g.shift([1, 2, 0]), (g: any) => g.scale(2).shift([1, 2, 0]), (g: any) => g.rotate(0.7).scale(0.5)]) {
    for (const layout of ["circular", { 1: [-1, 0, 0], 2: [1, 0, 0], 3: [0, 1, 0], 4: [0, -3, 0] }] as any[]) {
      const g = new Graph([1, 2, 3, 4], [[1, 2]], { layout }) as any;
      change(g);
      const was = g.getVertex(3).getCenter(), other = g.getVertex(4).getCenter();
      g.removeVertices(3, 4);
      g.addVertices(9);
      g.addVertices(3);
      g.addVertices(4);
      near(g.getVertex(3).getCenter(), was, 1e-6);
      near(g.getVertex(4).getCenter(), other, 1e-6);
    }
  }
});

test("with two vertices left, of which one was moved by hand, a third comes back to its place in the layout", () => {
  for (const change of [null, (g: any) => g.scale(1.5).shift([1, 0, 0])]) {
    const g = new Graph([1, 2, 3], [], { layout: { 1: [-1, 0, 0], 2: [1, 0, 0], 3: [0, 1, 0] } }) as any;
    change?.(g);
    const was = g.getVertex(3).getCenter();
    if (!change) g.getVertex(2).shift([2, 2, 0]);
    g.removeVertices(3);
    g.addVertices(3);
    near(g.getVertex(3).getCenter(), was, 1e-6);
  }
});
