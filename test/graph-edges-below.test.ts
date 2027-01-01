// The edges of a graph are drawn below its vertices and their labels, as in Manim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DiGraph, Graph } from "../src/index.ts";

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
