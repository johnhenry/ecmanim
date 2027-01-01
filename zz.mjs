import { Graph, DiGraph, Rectangle } from "./src/index.ts";
import { render } from "./src/node.ts";
for (const layout of ["spectral", "kamada_kawai"]) for (const n of [100, 200, 400]) { const ids = Array.from({ length: n }, (_, i) => i), e = ids.slice(1).map((i) => [i, (i * 7) % i]).concat(ids.slice(2).map((i) => [i, (i * 5 + 1) % i])); const t = performance.now(); new Graph(ids, e, { layout }); console.log(layout, n, Math.round(performance.now() - t), "ms"); }
await render(async (scene) => {
  const make = (r) => new DiGraph([1, 2, 3, 4, 5], [[1, 2], [2, 3], [3, 4], [4, 5], [5, 1], [1, 3]], { layout: "circular", layout_scale: 2, labels: true, vertex_config: { radius: r, color: "#FFFF00" }, edge_config: { color: "#FC6255" } });
  const a = make(0.45), b = make(0.45), c = make(0.08);
  b.getVertex(1).shift([0.8, 0.3, 0]); b.updateEdges(); c.getVertex(1).shift([0.8, 0.3, 0]); c.updateEdges();
  a.shift([-4.6, 0, 0]); c.shift([4.6, 0, 0]);
  scene.add(new Rectangle({ width: 14, height: 6.5, fillColor: "#333333", fillOpacity: 1, strokeWidth: 0 }), a, b, c);
  await scene.wait(0.1);
}, { output: process.argv[2], format: "png", fps: 10, width: 1280, height: 720, verbose: false });
