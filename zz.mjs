import { Graph, DiGraph, Rectangle } from "./src/index.ts";
import { render } from "./src/node.ts";
await render(async (scene) => {
  const ids = [1, 2, 3, 4, 5], e = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 1], [1, 3]], o = { layout: "circular", labels: true, vertex_config: { radius: 0.35, color: "#FFFF00" }, edge_config: { color: "#FC6255" } };
  const a = new Graph(ids, e, o), b = new DiGraph(ids, e, o), c = new DiGraph(ids, e, o);
  c.getVertex(1).shift([0.8, 0.3, 0]); c.updateEdges();
  a.shift([-4.7, 0, 0]); c.shift([4.7, 0, 0]);
  scene.add(new Rectangle({ width: 14, height: 5.6, fillColor: "#333333", fillOpacity: 1, strokeWidth: 0 }), a, b, c);
  await scene.wait(0.1);
}, { output: process.argv[2], format: "png", fps: 10, width: 1280, height: 540, verbose: false });
