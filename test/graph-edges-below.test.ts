// The edges of a graph are drawn below its vertices and their labels, as in Manim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DiGraph, Graph, Square } from "../src/index.ts";

for (const Kind of [Graph, DiGraph] as any[]) test(`${Kind.name}: edges below vertices, also those that come later`, () => {
  const g = new Kind([1, 2, 3], [[1, 2], [2, 3]], { labels: true });
  const check = (): void => {
    assert.deepEqual(g.submobjects, [...g.getEdgeMobjects(), ...g.getVertexMobjects()]);
    assert.ok([...g.getFamily()].every((m: any) => m.zIndex === 0), "above what is behind the graph");
  };
  check();
  g.addEdges([1, 3], [3, 4]);
  check();
  g.removeEdges([1, 2]);
  g.addVertices(5);
  g.addEdges([5, 1]);
  check();
  g.removeVertices(3);
  check();
});

test("the tip of an arrow is on the outline of the vertex, also of a large one that moves", () => {
  const all = [1, 2, 3, 4, 5], pairs = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 1], [1, 3]];
  for (const radius of [0.08, 0.45]) for (const buff of [undefined, 0.1]) {
    const g: any = new DiGraph(all, pairs as any, { layout: "circular", layout_scale: 2.5, labels: radius > 0.3, vertex_config: { radius }, edge_config: buff === undefined ? {} : { buff } });
    const check = (): void => {
      for (const edge of g.getEdgeMobjects()) {
        const [from, to] = edge._graphEndpoints.map((k: string) => g.vertices.get(k).getCenter()), way = Math.hypot(to[0] - from[0], to[1] - from[1]);
        for (const [point, middle] of [[edge.getStart(), from], [edge.getEnd(), to]]) assert.ok(Math.abs(Math.hypot(point[0] - middle[0], point[1] - middle[1]) - radius - (buff ?? 0)) < 1e-3);
        assert.ok(Math.abs(Math.hypot(edge.getEnd()[0] - edge.getStart()[0], edge.getEnd()[1] - edge.getStart()[1]) - (way - 2 * radius - 2 * (buff ?? 0))) < 2e-3);
        // All of the tip is outside of the vertex.
        assert.ok(edge.tip.points.every((p: number[]) => Math.hypot(p[0] - to[0], p[1] - to[1]) > radius - 1e-3));
      }
    };
    check();
    g.getVertex(1).shift([0.7, 0.4, 0]);
    g.updateEdges();
    check();
    g.changeLayout("circular", { layout_scale: 3 });
    check();
    g.addEdgeUpdater();
    g.getVertex(2).shift([-0.5, 0, 0]);
    g.update(0.1);
    check();
  }
});

test("arrows between squares and between vertices that cover each other", () => {
  const g: any = new DiGraph([1, 2], [[1, 2]], { layout: { 1: [0, 0, 0], 2: [3, 0, 0] }, layout_scale: 1, vertex_type: Square, vertex_config: { sideLength: 1 } });
  const edge = g.getEdge(1, 2), ends = (): number[] => [edge.getStart(), edge.getEnd()].flatMap((p) => p.map((x: number) => Math.round(x * 1e6) / 1e6 + 0));
  assert.deepEqual(ends(), [0.5, 0, 0, 2.5, 0, 0]);
  g.getVertex(2).moveTo([0.4, 0, 0]);
  g.updateEdges();
  assert.deepEqual(ends(), [0, 0, 0, 0.4, 0, 0]);
  g.getVertex(2).moveTo([3, 0, 0]);
  g.updateEdges();
  assert.deepEqual(ends(), [0.5, 0, 0, 2.5, 0, 0]);
  assert.ok(Math.abs(edge.tip.length - 0.35) < 1e-6);
});

test("an edge that comes after another was taken out with remove() is below all vertices", () => {
  const g: any = new Graph([1, 2, 3], [[1, 2], [2, 3]]);
  g.remove(g.getEdge(1, 2));
  g.addEdges([1, 3]);
  assert.deepEqual(g.submobjects, [g.getEdge(2, 3), g.getEdge(1, 3), ...g.getVertexMobjects()]);
});
