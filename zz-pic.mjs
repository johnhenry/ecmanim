import { Graph, VGroup, Text } from "./src/index.ts";
import { render } from "./src/node.ts";
const V = [1, 2, 3, 4, 5, 6], E = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 1], [5, 1], [1, 3], [3, 5]];
const T = [[1, 2], [1, 3], [2, 4], [2, 5], [3, 6], [3, 7], [7, 8], [7, 9], [7, 10]];
await render(async (scene) => {
  const all = [["tree", new Graph([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], T, { layout: "tree", layout_scale: 1.5, layout_config: { root_vertex: 1 }, labels: true, vertex_config: { radius: 0.2 } })]];
  for (const [name, layout_config] of [["partite", { partitions: [[1, 2], [3, 4], [5, 6]] }], ["spiral"], ["spectral"], ["kamada_kawai"]]) all.push([name, new Graph(V, E, { layout: name, layout_scale: 1.3, layout_config, labels: true, vertex_config: { radius: 0.2 } })]);
  all.push(["kamada_kawai with dist", new Graph([1, 2, 3, 4, 5, 6], [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 1]], { layout: "kamada_kawai", layout_scale: 1.5, layout_config: { dist: { 1: { 2: 1 }, 2: { 3: 1 }, 3: { 4: 2 }, 4: { 5: 3 }, 5: { 6: 5 }, 6: { 1: 8 } } }, labels: true, vertex_config: { radius: 0.2 } })]);
  all.forEach(([name, g], i) => { const x = (i % 3 - 1) * 4.5, y = i < 3 ? 1.7 : -2.2; g.shift([x, y, 0]); scene.add(g, new Text(name, { fontSize: 0.28 }).moveTo([x, y + 1.95, 0])); });
  await scene.wait(0.1);
}, { output: "dbg-out/pic.png", format: "png", fps: 10 });
