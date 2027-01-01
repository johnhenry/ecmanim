import { Text, SVGMobject, loadVectorFont } from "./src/node.ts";
import { Session } from "node:inspector/promises";
await loadVectorFont();
const word = "The quick brown fox jumps over the lazy dog";
let svg = '<svg viewBox="0 0 800 600"><style>.a{fill:red;stroke:blue}</style><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>';
for (let i = 0; i < 400; i++) svg += `<g transform="translate(${i % 40 * 20} ${Math.floor(i / 40) * 40})"><path class="a" d="M0 0C5 5 10 5 15 0L${15 + i / 100} 20Q7 25 0 20Z"/><rect x="2" y="2" width="5" height="5" fill="url(#g)"/></g>`;
svg += "</svg>";
const s = new Session(); s.connect(); await s.post("Profiler.enable");
for (const [name, f, n] of [["Text", () => new Text(word), 400], ["SVG", () => new SVGMobject(svg), 30]]) {
  for (let i = 0; i < 5; i++) f();
  const t = performance.now(); for (let i = 0; i < n; i++) f(); console.log(name, ((performance.now() - t) / n).toFixed(2), "ms each");
  await s.post("Profiler.start"); for (let i = 0; i < n; i++) f(); const { profile } = await s.post("Profiler.stop");
  const by = new Map(profile.nodes.map((x) => [x.id, x])), parent = new Map(); for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const total = {}; for (const id of profile.samples) { const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const c = by.get(x).callFrame; if (seen.has(c.functionName + c.lineNumber)) continue; seen.add(c.functionName + c.lineNumber); const k = c.functionName + ":" + c.url.split("/").pop() + ":" + c.lineNumber; total[k] = (total[k] ?? 0) + 1; } }
  console.log(Object.entries(total).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k, v]) => `  ${(100 * v / profile.samples.length).toFixed(0)}% ${k}`).join("\n"));
}
