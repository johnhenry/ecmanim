import { Graph, DiGraph, Rectangle, Text } from "./src/index.ts";
import { render } from "./src/node.ts";
await render(async (scene) => {
  const label = (s) => new Text(s, { fontSize: 0.34, color: "#000000" });
  const g = new Graph([1, 2, 3, 4, 5, 6, 7], [[1, 2], [1, 3], [2, 4], [2, 5], [3, 6], [3, 7]], { layout: "tree", layout_config: { root_vertex: 1 }, labels: true, vertex_config: { radius: 0.3, color: "#58C4DD" } });
  const d = new DiGraph(["a", "b", "c", "d"], [["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"], ["a", "c"]], { layout: "circular", labels: true, vertex_config: { radius: 0.3, color: "#FFFF00" }, edge_config: { color: "#FC6255" } });
  g.shift([-3, 0, 0]); d.shift([3.2, 0, 0]);
  scene.add(new Rectangle({ width: 13, height: 6, fillColor: "#333333", fillOpacity: 1, strokeWidth: 0 }), g, d);
  await scene.wait(0.1);
}, { output: process.argv[2], format: "png", fps: 10, width: 960, height: 540 });
