mkdir -p dbg-out; node --test test/graph.test.ts test/graph-edges-below.test.ts test/range-sounds.test.ts 2>&1 | grep -E "^ *✖|ssert|rror|^ *[+-] |is not|^. (pass|fail)" | head -60
cat > dbg-pic.ts <<'P'
import { createCanvas } from "@napi-rs/canvas"; import { writeFileSync } from "node:fs";
import { CanvasRenderer, Camera } from "./src/renderer/CanvasRenderer.ts"; import { loadVectorFont } from "./src/renderer/fonts-node.ts";
import { Graph, DiGraph, Dot, Text, Circle } from "./src/index.ts";
await loadVectorFont();
const W = 480, H = 270, c = createCanvas(W * 4, H), x = c.getContext("2d");
const ids = ["start", "work", "a longer name", "end"], e: any = [["start", "work"], ["work", "a longer name"], ["a longer name", "end"], ["end", "start"]];
const base = { layout: "circular", layout_scale: 2.6 };
[new Graph([1, 2, 3, 40], [[1, 2], [2, 3], [3, 40]] as any, { ...base, labels: true }), new DiGraph(ids, e, { ...base, labels: true }), new DiGraph(ids, e, { ...base, labels: true, vertex_type: Dot }), new Graph([1, 2, 3], [[1, 2], [2, 3]] as any, { ...base, labels: { 1: new Text("mine", { fontSize: 0.5, color: "#ffff00" }) } })].forEach((g, i) => {
  const t = createCanvas(W, H); new CanvasRenderer(t.getContext("2d") as any, new Camera({ pixelWidth: W, pixelHeight: H })).renderScene([g]); x.drawImage(t, i * W, 0);
});
writeFileSync("dbg-out/graph.png", c.toBuffer("image/png"));
P
node dbg-pic.ts 2>&1 | tail -5; rm dbg-pic.ts
npm run build >/dev/null 2>&1; npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
