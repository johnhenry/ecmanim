// #141: the layouts of Graph that Manim CE has, and changeLayout().
import { test } from "node:test";
import assert from "node:assert/strict";
import { DiGraph, Graph, Scene } from "../src/index.ts";

const E1: any[] = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 1], [5, 1], [1, 3], [3, 5]], V1 = [1, 2, 3, 4, 5, 6];
const places = (g: any): number[][] => [...g.vertices.values()].map((m: any) => m.getCenter());
const near = (found: number[][], wanted: number[][], within = 1e-6): void => {
  assert.equal(found.length, wanted.length);
  found.forEach((p, i) => [0, 1].forEach((axis) => assert.ok(Math.abs(p[axis] - wanted[i][axis]) < within, `vertex ${i}: ${p} is not ${wanted[i]}`)));
};
const graph = (layout: any, layout_config = {}, layout_scale: any = 1): any => new Graph(V1, E1, { layout, layout_config, layout_scale });
const between = (p: number[], q: number[]): number => Math.hypot(p[0] - q[0], p[1] - q[1]);

// From networkx 3.7, with the same vertices and edges and scale=1.
const NETWORKX: Record<string, number[][]> = {
  spiral: [[-0.2283458, -0.797317], [0.1148197, -0.6720518], [0.3304686, -0.3266341], [0.3169625, 0.1533274], [0.0200194, 0.6426756], [-0.5539243, 1.0]],
  spiralEquidistant: [[-0.787991, -0.6895512], [-0.3318648, -0.5929461], [0.0494426, -0.3214888], [0.3045831, 0.0725518], [0.4084587, 0.5314342], [0.3573714, 1.0]],
  kamada: [[0.5051912, 0.0], [0.5, 0.8660254], [-0.2525956, 0.4375084], [-1.0, -0.0], [-0.2525956, -0.4375084], [0.5, -0.8660254]],
  partite: [[-0.7142857, -0.4285714], [-0.7142857, 0.4285714], [0.1428571, -0.8571429], [0.1428571, 0.0], [0.1428571, 0.8571429], [1.0, 0.0]],
  spectral: [[-0.9510565, 0.809017], [-0.5877853, -0.309017], [-0.0, -1.0], [0.5877853, -0.309017], [0.9510565, 0.809017]],
};

test("spiral and partite are where networkx puts them", () => {
  near(places(graph("spiral")), NETWORKX.spiral);
  near(places(graph("spiral", { equidistant: true, resolution: 0.5 })), NETWORKX.spiralEquidistant);
  near(places(graph("partite", { partitions: [[1, 2], [3, 4, 5]] })), NETWORKX.partite);
  near(places(graph("partite", { partitions: [[1, 2], [3, 4, 5]], align: "horizontal" })), NETWORKX.partite.map(([x, y]: number[]) => [y, x]));
});

test("partite: the order in a partition is the order on the screen, and wrong partitions are an error", () => {
  const [one, two] = places(graph("partite", { partitions: [[2, 1], [3, 4, 5, 6]] }));
  assert.ok(two[1] < one[1]);
  assert.throws(() => graph("partite"), /layout_config\.partitions/);
  assert.throws(() => graph("partite", { partitions: [[1, 9]] }), /vertex 9, which is not in the graph/);
  assert.throws(() => graph("partite", { partitions: [[1], [1]] }), /vertex 1 more than once/);
});

test("spectral has the eigenvectors of networkx", () => {
  // A path: no two eigenvalues are equal, so only the signs are free.
  const g: any = new Graph([1, 2, 3, 4, 5], [[1, 2], [2, 3], [3, 4], [4, 5]], { layout: "spectral", layout_scale: 1 });
  near(places(g).map((p) => p.map(Math.abs)), NETWORKX.spectral.map((p: number[]) => p.map(Math.abs)));
  assert.equal(new Set(places(graph("spectral")).map((p) => p.map((x) => x.toFixed(3)).join())).size, 6);
  for (const n of [0, 1, 2]) assert.equal(places(new Graph(V1.slice(0, n), [], { layout: "spectral" })).flat().every(Number.isFinite), true);
});

test("kamada_kawai keeps the distances that are asked for", () => {
  // These can be kept exactly: a triangle with sides 3, 4 and 5.
  const g = places(new Graph([1, 2, 3], [[1, 2]], { layout: "kamada_kawai", layout_config: { dist: { 1: { 2: 3, 3: 4 }, 2: { 3: 5 } } } }));
  const unit = between(g[0], g[1]) / 3;
  assert.ok(Math.abs(between(g[0], g[2]) / unit - 4) < 1e-4 && Math.abs(between(g[1], g[2]) / unit - 5) < 1e-4);
  // As good as that of networkx: the sum over all pairs of (distance / wanted - 1)^2, at the best size.
  const wanted = [[0, 1, 1, 2, 1, 1], [1, 0, 1, 2, 2, 2], [1, 1, 0, 1, 1, 2], [2, 2, 1, 0, 1, 2], [1, 2, 1, 1, 0, 1], [1, 2, 2, 2, 1, 0]];
  const stress = (ps: number[][]): number => {
    const r = wanted.flatMap((row, i) => row.flatMap((d, j) => (i < j ? [between(ps[i], ps[j]) / d] : []))), k = r.reduce((s, x) => s + x, 0) / r.reduce((s, x) => s + x * x, 0);
    return r.reduce((s, x) => s + (k * x - 1) ** 2, 0);
  };
  const ours = stress(places(graph("kamada_kawai"))), theirs = stress(NETWORKX.kamada);
  assert.ok(ours <= theirs + 1e-3, `${ours} against ${theirs}`);
  assert.ok(places(new Graph(V1, [[1, 2]], { layout: "kamada_kawai" })).flat().every(Number.isFinite), "also when not everything is connected");
  assert.throws(() => graph("kamada_kawai", { dist: { 1: { 2: 0 } } }), /greater than 0/);
});

test("tree: a parent is in the middle above its children, and no two subtrees overlap", () => {
  const edges: any[] = [[1, 2], [1, 3], [2, 4], [2, 5], [3, 6], [3, 7]], tree = (config = {}, scale: any = 2): number[][] => places(new Graph([1, 2, 3, 4, 5, 6, 7], edges, { layout: "tree", layout_config: { root_vertex: 1, ...config }, layout_scale: scale }));
  const step = 4 / 3;
  near(tree(), [[0, 4 / 3], [-step, 0], [step, 0], [-1.5 * step, -4 / 3], [-step / 2, -4 / 3], [step / 2, -4 / 3], [1.5 * step, -4 / 3]]);
  near(tree({ orientation: "up" }), tree().map(([x, y]) => [x, -y]));
  near(tree({ vertex_spacing: [1, 3] }), [[0, 3], [-1, 0], [1, 0], [-1.5, -3], [-0.5, -3], [0.5, -3], [1.5, -3]]);
  near(tree({}, [3, 1]), [[0, 1], [-2, 0], [2, 0], [-3, -1], [-1, -1], [1, -1], [3, -1]]);
  // 3000 random trees.
  let seed = 1;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 3000; run++) {
    const n = 1 + random(14), parent = Array.from({ length: n }, (_, i) => (i ? random(i) : -1));
    const at = places(new Graph([...parent.keys()], parent.slice(1).map((p, i) => [p, i + 1]), { layout: "tree", layout_config: { root_vertex: 0, vertex_spacing: [1, 1] } }));
    for (let i = 0; i < n; i++) {
      const own = parent.flatMap((p, j) => (p === i ? [at[j][0]] : []));
      if (own.length) assert.ok(Math.abs(own.reduce((s, x) => s + x, 0) / own.length - at[i][0]) < 1e-9);
      for (let j = 0; j < i; j++) assert.ok(Math.abs(at[i][1] - at[j][1]) > 1e-9 || Math.abs(at[i][0] - at[j][0]) > 1 - 1e-9, `run ${run}: ${i} and ${j}`);
    }
  }
  const long = Array.from({ length: 3000 }, (_, i) => i);
  assert.ok(places(new Graph(long, long.slice(1).map((i) => [i - 1, i]), { layout: "tree", layout_config: { root_vertex: 0 } })).flat().every(Number.isFinite));
});

test("tree: what is no tree is an error", () => {
  assert.throws(() => graph("tree"), /root_vertex/);
  assert.throws(() => graph("tree", { root_vertex: 9 }), /not in the graph/);
  assert.throws(() => graph("tree", { root_vertex: 1 }), /only for trees/);
  assert.throws(() => new Graph([1, 2, 3], [[1, 2]], { layout: "tree", layout_config: { root_vertex: 1 } }), /only for trees/);
});

test("a layout function gets the graph, the scale and its options", () => {
  const seen: any[] = [], row = (vertices: any[], edges: any[], scale: any, config: any) => { seen.push(vertices, edges, scale, config); return new Map(vertices.map((v, i) => [v, [i * config.gap, 1]])); };
  near(places(graph(row, { gap: 3 }, 5)), V1.map((_, i) => [3 * i, 1]));
  assert.deepEqual(seen, [V1, E1, 5, { gap: 3 }]);
  assert.throws(() => graph(() => ({ 1: [0, 0, 0] })), /no place for vertex 2/);
});

test("changeLayout moves vertices and edges, also as an animation", async () => {
  for (const Kind of [Graph, DiGraph] as any[]) {
    const g = new Kind(V1, E1, { layout: "circular" }), wanted = places(new Kind(V1, E1, { layout: "partite", layout_scale: 3, layout_config: { partitions: [[1, 2], [3, 4], [5, 6]] } }));
    const change = ["partite", { layout_scale: 3, layout_config: { partitions: [[1, 2], [3, 4], [5, 6]] } }], scene = new Scene({ fps: 10 });
    const onEdges = (): void => { for (const edge of g.edges.values()) near([edge.getStart(), edge.getEnd()], edge._graphEndpoints.map((key: string, i: number, both: string[]) => {
      const [at, other] = [g.vertices.get(key).getCenter(), g.vertices.get(both[1 - i]).getCenter()], r = Kind === Graph ? 0 : g.vertices.get(key).getWidth() / 2 / Math.hypot(other[0] - at[0], other[1] - at[1]);
      return [at[0] + r * (other[0] - at[0]), at[1] + r * (other[1] - at[1])];
    })); };
    scene.add(g);
    await scene.play(g.animate.changeLayout(...change));
    near(places(g), wanted);
    onEdges();
    assert.equal(g.changeLayout("circular"), g);
    near(places(g), places(new Kind(V1, E1, { layout: "circular" })));
    onEdges();
  }
});

test("Graph.from reads the data of d3 and networkx", () => {
  const g = Graph.from({ nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], links: [{ source: "a", target: "b" }, ["b", "c"]] }, { layout: "circular" });
  assert.ok(g instanceof Graph && g.getEdge("a", "b") && g.getEdge("b", "c"));
  const d = DiGraph.from({ nodes: ["a", 2], edges: [["a", 2]] });
  assert.ok(d instanceof DiGraph && d.vertices.size === 2 && d.getEdge("a", 2));
});

test("what does not fit is an error that says so", () => {
  assert.throws(() => new Graph([1, 2], [[1, 3]], { layout: "tree", layout_config: { root_vertex: 1 } }), /the edge 1 - 3 names vertex 3, which is not in the graph/);
  assert.throws(() => new Graph([1, 2], [[1, 2]], { layout: "sprong" as any }), /no layout "sprong". There are spring, circular/);
});

test("large graphs: kamada_kawai and spectral", () => {
  const ids = Array.from({ length: 400 }, (_, i) => i), ring = ids.map((i): [number, number] => [i, (i + 1) % 400]);
  for (const layout of ["kamada_kawai", "spectral"] as const) {
    const places = [...new Graph(ids.slice(0, layout === "spectral" ? 120 : 400), ring.filter(([a, b]) => layout !== "spectral" || (a < 119 && b < 120)), { layout }).vertices.values()].map((v) => v.getCenter());
    assert.ok(places.every((p) => p.every(Number.isFinite)), layout);
  }
});
