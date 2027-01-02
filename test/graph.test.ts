import { test } from "node:test";
import assert from "node:assert/strict";
import { Graph, DiGraph, GenericGraph } from "../src/mobject/graph.ts";
import { Dot, Arrow, LabeledDot, Square } from "../src/index.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";

await loadVectorFont();
import * as V from "../src/core/math/vector.ts";

test("Graph builds a vertex mobject per id and an edge per pair", () => {
  const g = new Graph([1, 2, 3], [[1, 2], [2, 3]]);
  assert.equal(g.getVertexMobjects().length, 3);
  assert.equal(g.getEdgeMobjects().length, 2);
  assert.ok(g.getVertex(1) instanceof Dot);
});

test("circular layout places vertices ~equidistant from the layout center", () => {
  const g = new Graph([1, 2, 3, 4], [], { layout: "circular", layout_scale: 2 });
  const centers = g.getVertexMobjects().map((m) => m.getCenter());
  const mid = V.centerOfMass(centers);
  const radii = centers.map((c) => V.distance(c, mid));
  const first = radii[0];
  assert.ok(first > 0.1);
  for (const r of radii) assert.ok(Math.abs(r - first) < 1e-6, `radius ${r} vs ${first}`);
});

test("addEdges / removeEdges update the edge count", () => {
  const g = new Graph([1, 2, 3], [[1, 2]]);
  assert.equal(g.getEdgeMobjects().length, 1);
  g.addEdges([2, 3], [1, 3]);
  assert.equal(g.getEdgeMobjects().length, 3);
  g.removeEdges([1, 3]);
  assert.equal(g.getEdgeMobjects().length, 2);
});

test("addVertices / removeVertices update the vertex count and incident edges", () => {
  const g = new Graph([1, 2], [[1, 2]]);
  g.addVertices(3);
  assert.equal(g.getVertexMobjects().length, 3);
  g.removeVertices(2); // removes vertex 2 and edge [1,2]
  assert.equal(g.getVertexMobjects().length, 2);
  assert.equal(g.getEdgeMobjects().length, 0);
});

test("updateEdges repositions an edge after a vertex moves", () => {
  const g = new Graph([1, 2], [[1, 2]], { layout: "circular", layout_scale: 2 });
  const edge = g.getEdge(1, 2);
  const before = edge.getEnd();
  const v2 = g.getVertex(2)!;
  v2.shift([5, 5, 0]);
  g.updateEdges();
  const after = edge.getEnd();
  // The edge end should now sit at vertex 2's new center.
  assert.ok(V.distance(after, v2.getCenter()) < 1e-6);
  assert.ok(V.distance(before, after) > 1);
});

test("DiGraph edges are Arrows with a tip submobject", () => {
  const g = new DiGraph([1, 2], [[1, 2]]);
  const edge = g.getEdge(1, 2);
  assert.ok(edge instanceof Arrow);
  assert.ok(edge.tip != null);
  assert.ok(edge.submobjects.includes(edge.tip));
});

test("DiGraph updateEdges keeps the arrow tip at the target vertex", () => {
  const g = new DiGraph([1, 2], [[1, 2]], { layout: "circular", layout_scale: 2 });
  const edge = g.getEdge(1, 2);
  g.getVertex(2)!.shift([3, 0, 0]);
  g.updateEdges();
  // The point of the tip is on the outline of the dot.
  assert.ok(Math.abs(V.distance(edge.getEnd(), g.getVertex(2)!.getCenter()) - 0.08) < 1e-3);
});

test("labels:true adds a label centered on each vertex", () => {
  const g = new Graph([1, 2], [], { labels: true, layout: "circular" });
  const v1 = g.getVertex(1)!;
  // The vertex mobject should contain a label submobject.
  assert.ok(v1.submobjects.length >= 1);
  assert.equal((g as GenericGraph)._labelsById.size, 2);
});

test("a vertex holds its label when that is a text; a mobject and a vertex_type stay as they were", () => {
  const plain = new Dot().getWidth();
  const inside = (g: any, id: string): boolean => {
    const dot = g.vertices.get(id), label = g._labelsById.get(id), d = Math.hypot(label.getWidth(), label.getHeight());
    return dot.getWidth() >= d && near(dot.getCenter(), label.getCenter());
  };
  const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  const edges: any = [["one", "a long name"]], ids = ["one", "a long name"];
  for (const labels of [true, { one: "1", "a long name": "twelve" }] as any[]) {
    for (const g of [new Graph(ids, edges, { labels }), new DiGraph(ids, edges, { labels })]) for (const id of ids) assert.ok(inside(g, id), id);
  }
  const own = new Text("mine", { fontSize: 0.3 }), g = new Graph(ids, edges, { labels: { one: own } }) as any;
  assert.equal(g.vertices.get("one").submobjects[0], own);
  const dotWidth = (v: any): number => { const [m] = [v.copy()]; m.submobjects = []; return m.getWidth(); };
  assert.ok(Math.abs(dotWidth(g.vertices.get("one")) - plain) < 1e-6 && Math.abs(dotWidth(g.vertices.get("a long name")) - plain) < 1e-6);
  const small = new Graph(ids, edges, { labels: true, vertex_type: Dot }) as any;
  assert.ok(Math.abs(dotWidth(small.vertices.get("one")) - plain) < 1e-6);
  const set = new Graph(ids, edges, { labels: true, vertex_config: { radius: 0.2 } }) as any;
  assert.ok(Math.abs(dotWidth(set.vertices.get("one")) - 0.4) < 1e-6);
  const more = new Graph(ids, edges, { labels: true }) as any;
  more.addVertices("new one");
  assert.ok(inside(more, "new one"));
});

test("vertex_type: LabeledDot, or a class made from it, holds the label", () => {
  class Big extends LabeledDot {}
  for (const Type of [LabeledDot, Big]) {
    const star = new Square({ sideLength: 1 });
    const g = new Graph(["a", "b", "c", "d"], [["a", "b"]], { vertex_type: Type as any, labels: { a: "a word", b: star }, vertex_config: { c: { label: "own" } } });
    const dot = (id: string): any => g.vertices.get(id);
    for (const id of ["a", "b", "c", "d"]) assert.ok(dot(id) instanceof Type, id);
    assert.equal(dot("b").label, star);
    assert.equal(dot("c").label.text, "own");
    for (const id of ["a", "b", "c"]) assert.ok(dot(id).getWidth() > dot(id).label.getWidth(), id);
    assert.ok(dot("d").getWidth() > 0);
  }
});
