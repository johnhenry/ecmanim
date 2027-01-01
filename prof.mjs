import { Text, loadVectorFont } from "./src/node.ts";
await loadVectorFont();
const run = (f) => { for (let i = 0; i < 20; i++) f(i); const t = performance.now(); for (let i = 0; i < 400; i++) f(i); return ((performance.now() - t) / 400).toFixed(2); };
console.log("T same text", run(() => new Text("The quick brown fox jumps over the lazy dog")), "ms; always another", run((i) => new Text(`The quick brown fox jumps over the lazy dog ${i} ${Math.random()}`.slice(0, 50))), "ms");
