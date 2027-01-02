import { Text, loadVectorFont } from "./src/node.ts";
await loadVectorFont();
const run = (f) => { for (let i = 0; i < 50; i++) f(i); const t = performance.now(); for (let i = 0; i < 400; i++) f(i); return ((performance.now() - t) / 400).toFixed(2); };
for (let k = 0; k < 3; k++) console.log("T same", run(() => new Text("The quick brown fox jumps over the lazy dog")), "another size", run((i) => new Text("The quick brown fox jumps over the lazy dog", { fontSize: 0.4 + i / 1000 })), "always another text", run((i) => new Text(`The quick brown fox jumps over the lazy dog ${Math.random()}`.slice(0, 50))));
