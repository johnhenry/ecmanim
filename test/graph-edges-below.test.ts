// The edges of a graph are drawn below its vertices and their labels, as in Manim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { Arrow, Circle, DiGraph, Dot, Ellipse, Graph, Rectangle, Square, Text, VGroup } from "../src/index.ts";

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

for (const font of [false, true]) test(`a word below a word: the arrow goes straight down, from just below the one to just above the other, ${font ? "with" : "without"} a vector font`, async (t) => {
  if (font && !(await loadVectorFont().catch(() => null))) return t.skip("no font");
  const g: any = new DiGraph(["A", "B"], [["A", "B"]], { layout: { A: [0, 1.5, 0], B: [0, 0, 0] }, layout_scale: 1, labels: { A: "Check input", B: "Run" }, vertex_type: Dot });
  const edge = g.getEdge("A", "B"), [a, b] = ["A", "B"].map((v) => g.getVertex(v).getBoundingBox());
  assert.ok(Math.abs(edge.getStart()[0] - edge.getEnd()[0]) < 1e-6);
  assert.ok(Math.abs(edge.getStart()[1] - a.min[1]) < 1e-3, `${edge.getStart()[1]} instead of ${a.min[1]}`);
  assert.ok(Math.abs(edge.getEnd()[1] - b.max[1]) < 1e-3, `${edge.getEnd()[1]} instead of ${b.max[1]}`);
});

test("an arrow lies on the line between the middles, for round, wide, turned and text vertices", () => {
  class Turned extends Square { constructor() { super({ sideLength: 0.5 }); this.rotate(0.5); } }
  class Wide extends Rectangle { constructor() { super({ width: 1.1, height: 0.3 }); } }
  class Oval extends Ellipse { constructor() { super({ width: 1.1, height: 0.4 }); this.rotate(0.3); } }
  class Word extends Text { constructor() { super("Check input", { fontSize: 0.2 }); } }
  class Framed extends VGroup { constructor() { super(new Text("ab", { fontSize: 0.3 }), new Circle({ radius: 0.4 })); } }
  const onCurves = (m: any): number[][] => m.getFamily().flatMap((f: any) => (f.getSubpaths?.() ?? []).flatMap((path: number[][]) => {
    const found: number[][] = [];
    for (let i = 0; i + 3 < path.length; i += 3) for (let t = 0; t <= 1; t += 1 / 64) {
      const w = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
      found.push([0, 1].map((k) => w.reduce((sum, x, j) => sum + x * path[i + j][k], 0)));
    }
    return found;
  }));
  const size = (m: any): number => Math.hypot(m.getWidth(), m.getHeight()) / 2;
  for (const [vertex_type, labels] of [[undefined, undefined], [undefined, { A: "1", B: "2" }], [undefined, { A: "Check input", B: "Run" }], [Turned], [Wide], [Oval], [Word], [Framed]] as any[]) {
    for (let k = 0; k < 24; k++) {
      const angle = (k * Math.PI) / 12, to = [2.5 * Math.cos(angle), 2.5 * Math.sin(angle), 0];
      const g: any = new DiGraph(["A", "B"], [["A", "B"]], { layout: { A: [0, 0, 0], B: to }, layout_scale: 1, labels, vertex_type });
      const edge = g.getEdge("A", "B"), name = `${vertex_type?.name ?? "Dot"} ${labels?.A ?? ""} at ${k * 15}`;
      for (let round = 0; round < 2; round++) {
        const [a, b] = ["A", "B"].map((v) => g.getVertex(v)), [from, end] = [a.getCenter(), b.getCenter()], [s, e] = [edge.getStart(), edge.getEnd()];
        const way = Math.hypot(end[0] - from[0], end[1] - from[1]), u = [(end[0] - from[0]) / way, (end[1] - from[1]) / way];
        const along = (p: number[], m: number[]): number => (p[0] - m[0]) * u[0] + (p[1] - m[1]) * u[1];
        for (const p of [s, e]) assert.ok(Math.abs((p[0] - from[0]) * u[1] - (p[1] - from[1]) * u[0]) < 1e-6, `${name}: off the line`);
        assert.ok(along(s, from) > 0 && along(s, from) <= size(a) + 1e-6, `${name}: starts ${along(s, from)} from the middle`);
        assert.ok(along(e, end) < 0 && -along(e, end) <= size(b) + 1e-6, `${name}: ends ${along(e, end)} from the middle`);
        // Not below the vertex: nothing of it is further out on the line. A point 0.001 beside the line, on a side that is 15 degrees off, can be 0.004 further.
        for (const [m, p, sign] of [[a, s, 1], [b, e, -1]] as any[]) for (const q of onCurves(m)) {
          if (Math.abs((q[0] - p[0]) * u[1] - (q[1] - p[1]) * u[0]) < 1e-3) assert.ok(sign * along(q, p) < 6e-3, `${name}: under the vertex`);
        }
        b.shift([0.3, -0.2, 0]);
        g.updateEdges();
      }
    }
  }
});

test("updateEdges() gives what a new graph has: the width of the shaft, and a buff without room", () => {
  const make = (x: number, edge_config: any): any => new DiGraph([1, 2], [[1, 2]], { layout: { 1: [0, 0, 0], 2: [x, 0, 0] }, layout_scale: 1, edge_config });
  for (const edge_config of [{}, { buff: 0.3 }, { strokeWidth: 9 }]) for (const [from, to] of [[0.3, 4], [4, 0.3], [0.5, 0.7]]) {
    const moved = make(from, edge_config), fresh = make(to, edge_config);
    moved.getVertex(2).moveTo([to, 0, 0]);
    moved.updateEdges();
    const [m, f]: Arrow[] = [moved.getEdge(1, 2), fresh.getEdge(1, 2)];
    assert.ok(Math.abs(m.strokeWidth - f.strokeWidth) < 1e-9, `${from} to ${to}: ${m.strokeWidth} instead of ${f.strokeWidth}`);
    for (const end of ["getStart", "getEnd"] as const) assert.ok(Math.abs(m[end]()[0] - f[end]()[0]) < 1e-6, `${from} to ${to}, ${JSON.stringify(edge_config)}: ${m[end]()} instead of ${f[end]()}`);
  }
  const g = make(0.3, {});
  g.getEdge(1, 2).strokeWidth = 2.5; // set by hand
  g.getVertex(2).moveTo([4, 0, 0]);
  g.updateEdges();
  assert.equal(g.getEdge(1, 2).strokeWidth, 2.5);
});
