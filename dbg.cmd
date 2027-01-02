mkdir -p dbg-out
node --test test/issue-136-select-parts.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |parts.test.ts:" | cut -c1-250 | head -90
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
npx playwright-core install --with-deps chromium >/dev/null 2>&1
cat > dbg-b.test.ts <<'T'
import { launchBrowser } from "./test/_browser_util.ts";
import * as esbuild from "esbuild";
const b = await launchBrowser();
const page = await b.browser.newPage();
const out = await esbuild.build({ stdin: { contents: `import { MathTex, initMathTex } from "./src/index.ts"; window.go = async () => { await initMathTex(); const m = new MathTex("e^x + x"); return [typeof window.MathJax, m.glyphs().length, m.selectParts("x").submobjects.map((p) => p.submobjects.map((g) => m.glyphs().indexOf(g)))]; };`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "iife", external: ["mathjax-full/*", "node:*"], platform: "browser", logLevel: "error", define: { "process.env.NODE_ENV": '"x"' } });
await page.setContent("<p>x</p>");
page.on("pageerror", (e) => console.log("page error", e.message));
await page.addScriptTag({ content: out.outputFiles[0].text });
console.log("CDN", JSON.stringify(await page.evaluate("go()")));
await b.close();
T
node dbg-b.test.ts; rm dbg-b.test.ts
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
