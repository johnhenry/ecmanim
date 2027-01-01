// #133: Arrow.putStartAndEndOn (and Vector's and DoubleArrow's) moves the tip
// with the shaft, exactly onto the given points, at the size it had (Manim CE).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Arrow, Line } from "../src/mobject/geometry.ts";
import { Vector, DoubleArrow } from "../src/mobject/vectors.ts";
import { ArrowSquareTip } from "../src/mobject/tips.ts";
import { DiGraph, Graph } from "../src/mobject/graph.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";

const close = (a: number[], b: number[], what: string, eps = 1e-9) =>
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${what}: got [${a}], want [${b}]`);

test("the tip follows putStartAndEndOn, exactly on the ends, without buff", () => {
  const arrow = new Arrow([0, 0, 0], [2, 0, 0]);
  const tip = arrow.tip as any;
  const size = tip.length;
  arrow.putStartAndEndOn([0, 0, 0], [0, 3, 0]);
  close(arrow.getStart(), [0, 0, 0], "start");
  close(arrow.getEnd(), [0, 3, 0], "end");
  assert.equal(arrow.tip, tip, "the same tip mobject");
  assert.deepEqual(arrow.submobjects, [tip], "one tip");
  close(tip.getTipPoint(), [0, 3, 0], "tip point");
  assert.ok(Math.abs(tip.length - size) < 1e-9, "tip size kept");
  assert.ok(Math.abs(tip.getTipAngle() - Math.PI / 2) < 1e-9, "tip points along the arrow");
});

test("reversing, a 3D direction and a zero length", () => {
  const arrow = new Arrow([0, 0, 0], [2, 0, 0]);
  const tip = arrow.tip as any;
  const size = tip.length;
  arrow.putStartAndEndOn([1, 1, 0], [-1, 1, 0]);
  close(tip.getTipPoint(), [-1, 1, 0], "reversed tip");
  close(tip.getBase(), [-1 + size, 1, 0], "reversed base");
  assert.ok(tip.points.every((p: number[]) => Math.abs(p[2]) < 1e-9), "stays in the plane");
  arrow.putStartAndEndOn([0, 0, 0], [0, 0, 2]);
  close(tip.getBase(), [0, 0, 2 - size], "tip along z");
  arrow.putStartAndEndOn([0, 0, 0], [0, 0, -2]);
  close(tip.getBase(), [0, 0, -2 + size], "and back");
  arrow.putStartAndEndOn([1, 0, 0], [1, 0, 0]);
  close(tip.getTipPoint(), [1, 0, 0], "no length: moved only");
  assert.ok(tip.points.flat().every(Number.isFinite));
  arrow.putStartAndEndOn([0, 0, 0], [2, 0, 0]);
  close(tip.getBase(), [2 - size, 0, 0], "turns again afterwards");
});

test("an arrow built without a length gets a tip once it has one", () => {
  const arrow = new Arrow([0, 0, 0], [0, 0, 0], { buff: 0 });
  arrow.putStartAndEndOn([0, 0, 0], [2, 0, 0]);
  assert.equal(arrow.submobjects.length, 1);
  assert.ok(Math.abs((arrow.tip as any).length - 0.35) < 1e-9);
});

test("a custom tip and its style are kept; a removed tip stays removed", () => {
  const arrow = new Arrow([0, 0, 0], [3, 0, 0], { tipShape: ArrowSquareTip });
  arrow.tip.setColor("#FF0000");
  arrow.putStartAndEndOn([0, 0, 0], [0, 2, 0]);
  // The front edge is centred on the end, across the arrow.
  close(arrow.tip.points[0], [-0.175, 2, 0], "front corner");
  close(arrow.tip.points[3], [0.175, 2, 0], "front corner");
  close(arrow.tip.points[6], [0.175, 1.65, 0], "back corner");
  assert.equal(arrow.tip.strokeColor.toHex().toLowerCase(), "#ff0000");
  arrow.remove(arrow.tip);
  arrow.putStartAndEndOn([0, 0, 0], [1, 0, 0]);
  assert.equal(arrow.submobjects.length, 0);
});

test("an updater that moves the ends keeps the tip on the arrow", () => {
  const t = new ValueTracker(0);
  const v = new Vector([2, 0, 0]);
  v.addUpdater((m: any) => { m.putStartAndEndOn([0, 0, 0], [2 * Math.cos(t.getValue()), 2 * Math.sin(t.getValue()), 0]); });
  for (let i = 1; i <= 20; i++) {
    t.setValue(i * 0.3);
    v.update(1 / 30);
    close((v.tip as any).getTipPoint(), v.getEnd(), `frame ${i}`);
    assert.equal(v.submobjects.length, 1);
  }
  assert.ok(Math.abs((v.tip as any).length - 0.35) < 1e-9);
});

test("DoubleArrow moves both tips", () => {
  const d = new DoubleArrow([-2, 0, 0], [2, 0, 0]);
  d.putStartAndEndOn([0, -1, 0], [0, 1, 0]);
  close(d.tipStart.points[0], [0, -1, 0], "start tip");
  close(d.tipEnd.points[0], [0, 1, 0], "end tip");
  for (const i of [3, 6]) {
    assert.ok(Math.abs(d.tipStart.points[i][1] - (-1 + 0.35)) < 1e-9, "start tip points down");
    assert.ok(Math.abs(d.tipEnd.points[i][1] - (1 - 0.35)) < 1e-9, "end tip points up");
  }
  assert.equal(d.submobjects.length, 2);
});

test("buildTip replaces the tip instead of adding one", () => {
  const arrow = new Arrow([0, 0, 0], [2, 0, 0]);
  const first = arrow.tip;
  arrow.buildTip();
  assert.notEqual(arrow.tip, first);
  assert.deepEqual(arrow.submobjects, [arrow.tip]);
  assert.deepEqual(arrow.tip.points, first.points);
});

test("new arrows are built as before", () => {
  const arrow = new Arrow([0, 0, 0], [2, 0, 0]);
  close(arrow.getStart(), [0.25, 0, 0], "buff at the start");
  close(arrow.getEnd(), [1.75, 0, 0], "buff at the end");
  close(arrow.tip.getCenter(), [1.575, 0, 0], "tip centre");
});

test("a directed graph's edges keep one tip, sized for the edge", () => {
  const g = new DiGraph(["a", "b"], [["a", "b"]], { layout: { a: [0, 0, 0], b: [2, 0, 0] } } as any);
  const edge: any = [...g.edges.values()][0];
  g.vertices.get("b")!.moveTo([0, 0.8, 0]);
  g.updateEdges();
  close(edge.getEnd(), [0, 0.72, 0], "edge end, on the outline of the dot");
  assert.equal(edge.submobjects.filter((m: any) => m === edge.tip).length, 1);
  assert.equal(edge.submobjects.length, 1);
  assert.ok(Math.abs(edge.tip.length - 0.64 / 4) < 1e-4, "a quarter of the edge, as when it is built");
  const plain = new Graph(["a", "b"], [["a", "b"]]);
  plain.updateEdges();
  assert.ok([...plain.edges.values()].every((e: any) => e instanceof Line && e.submobjects.length === 0));
});
