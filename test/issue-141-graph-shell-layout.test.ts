// #141: "shell" and "planar" keep producing what they always did (pinned
// against numbers taken from main before this change), and "shell" gains the
// multi-ring layout when layout_config.nlist is given.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Graph, DiGraph } from "../src/mobject/graph.ts";

const VERTS = [1, 2, 3, 4, 5, 6, 7];
const EDGES: [number, number][] = [[1, 2], [2, 3], [3, 4], [1, 5], [5, 6], [6, 7], [7, 1]];
const centers = (g: any): number[][] => g._vertexIds.map((id: any) => g.vertices.get(String(id)).getCenter());

// Vertex centres printed by main at 9d0aa0d (JSON round-trips doubles exactly).
const BEFORE = {
  shell: [[1.249000902703301e-16,2,0],[-1.5636629649360596,1.2469796037174672,0],[-1.949855824363647,-0.44504186791262856,0],[-0.8677674782351166,-1.801937735804838,0],[0.8677674782351159,-1.8019377358048383,0],[1.949855824363647,-0.4450418679126293,0],[1.5636629649360598,1.2469796037174667,0]],
  planar: [[0.348256870970466,0.04807763338514312,0],[-0.520834366287126,-0.02387495532041689,0],[-1.323239600352992,-0.1105943836348679,0],[-1.9904301558690092,-0.19541697625148147,0],[1.005740646347508,-0.24036677120267708,0],[1.5067347074794837,0.11146278093654538,0],[0.9737718977116692,0.41071267208775497,0]],
  shellScaled: [[1.8041124150158794e-16,3,0],[-2.3454944474040893,1.8704694055762008,0],[-2.924783736545471,-0.6675628018689428,0],[-1.3016512173526749,-2.702906603707257,0],[1.3016512173526738,-2.7029066037072575,0],[2.924783736545471,-0.6675628018689439,0],[2.3454944474040897,1.8704694055762001,0]],
  planarSeed: [[0.30961702859873974,0.22530833793529198,0],[-0.5907725366882988,0.0739667438883091,0],[-1.3612074408228036,-0.2526082007277867,0],[-1.8773675057254264,-0.6895587345877723,0],[0.976367073603695,-0.12322424719165209,0],[1.5309061263420691,0.18174398182929158,0],[1.0124572546920252,0.5843721188543184,0]],
};

test("plain \"shell\" and \"planar\" are bit-for-bit what they were before", () => {
  assert.deepStrictEqual(centers(new Graph(VERTS, EDGES, { layout: "shell" })), BEFORE.shell);
  assert.deepStrictEqual(centers(new Graph(VERTS, EDGES, { layout: "planar" })), BEFORE.planar);
  assert.deepStrictEqual(
    centers(new Graph(VERTS, EDGES, { layout: "shell", layout_scale: 3, layout_config: { seed: 4 } })),
    BEFORE.shellScaled,
    "a layout_config without nlist does not switch layouts",
  );
  assert.deepStrictEqual(
    centers(new DiGraph(VERTS, EDGES, { layout: "planar", layout_config: { seed: 4, iterations: 20 } })),
    BEFORE.planarSeed,
  );
});

test("\"shell\" without nlist is the circular layout and \"planar\" is the spring layout", () => {
  assert.deepStrictEqual(centers(new Graph(VERTS, EDGES, { layout: "shell" })), centers(new Graph(VERTS, EDGES, { layout: "circular" })));
  assert.deepStrictEqual(centers(new Graph(VERTS, EDGES, { layout: "planar" })), centers(new Graph(VERTS, EDGES, { layout: "spring" })));
  // `rotate` alone does nothing: only nlist opts in.
  assert.deepStrictEqual(
    centers(new Graph(VERTS, EDGES, { layout: "shell", layout_config: { rotate: 1 } })),
    BEFORE.shell,
  );
});

test("\"shell\" with nlist puts each list on its own ring (networkx shell_layout)", () => {
  const g = new Graph(VERTS, EDGES, { layout: "shell", layout_scale: 1, layout_config: { nlist: [[1, 2, 3], [4, 5, 6, 7]] } });
  const pos = centers(g);
  const radius = (p: number[]) => Math.hypot(p[0], p[1]);
  // Two rings: radii 1/2 and 1 before layout_scale.
  for (const p of pos.slice(0, 3)) assert.ok(Math.abs(radius(p) - 0.5) < 1e-12, `inner radius ${radius(p)}`);
  for (const p of pos.slice(3)) assert.ok(Math.abs(radius(p) - 1) < 1e-12, `outer radius ${radius(p)}`);
  // Ring k starts at (k + 1) * rotate, rotate = pi / number of rings, and runs counter-clockwise.
  const angle = (p: number[]) => Math.atan2(p[1], p[0]);
  const near = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 1e-12;
  assert.ok(near(angle(pos[0]), Math.PI / 2));
  assert.ok(near(angle(pos[1]), Math.PI / 2 + (2 * Math.PI) / 3));
  assert.ok(near(angle(pos[3]), Math.PI));
  assert.ok(near(angle(pos[4]), Math.PI + Math.PI / 2));
  for (const p of pos) assert.equal(p[2], 0);
});

test("a first shell of one vertex sits at the centre", () => {
  const g = new Graph(VERTS, EDGES, { layout: "shell", layout_scale: 3, layout_config: { nlist: [[4], [1, 2, 3], [5, 6, 7]] } });
  const pos = centers(g);
  const radius = (p: number[]) => Math.hypot(p[0], p[1]);
  assert.ok(radius(pos[3]) < 1e-12, "vertex 4 at the origin");
  // networkx: radii 0, 1/3, 2/3 of the scale.
  for (const i of [0, 1, 2]) assert.ok(Math.abs(radius(pos[i]) - 1) < 1e-12);
  for (const i of [4, 5, 6]) assert.ok(Math.abs(radius(pos[i]) - 2) < 1e-12);
});

test("nlist honours `rotate`, is deterministic, and works for DiGraph", () => {
  const cfg = { layout: "shell" as const, layout_scale: 1, layout_config: { nlist: [[1, 2, 3, 4], [5, 6, 7]], rotate: 0 } };
  const pos = centers(new Graph(VERTS, EDGES, cfg));
  assert.ok(Math.abs(pos[0][0] - 0.5) < 1e-12 && Math.abs(pos[0][1]) < 1e-12, "rotate 0 starts each ring on +x");
  assert.ok(Math.abs(pos[4][0] - 1) < 1e-12 && Math.abs(pos[4][1]) < 1e-12);
  assert.deepStrictEqual(centers(new Graph(VERTS, EDGES, cfg)), pos);
  assert.deepStrictEqual(centers(new DiGraph(VERTS, EDGES, cfg)), pos);
});

test("nlist must place every vertex exactly once", () => {
  const make = (nlist: any) => () => new Graph(VERTS, EDGES, { layout: "shell", layout_config: { nlist } });
  assert.throws(make([[1, 2, 3], [4, 5, 6]]), /does not place vertex 7/);
  assert.throws(make([[1, 2, 3]]), /does not place vertices 4, 5, 6, 7/);
  assert.throws(make([[1, 2, 3, 4], [4, 5, 6, 7]]), /names vertex 4 more than once/);
  assert.throws(make([[1, 2, 3, 4], [5, 6, 7, 8]]), /names vertex 8, which is not in the graph/);
  assert.throws(make([1, 2, 3]), /must be an array of arrays/);
  assert.throws(make("abc"), /must be an array of arrays/);
});
