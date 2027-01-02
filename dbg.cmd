mkdir -p dbg-out
node --test test/issue-136-select-parts.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |parts.test.ts:" | cut -c1-250 | head -90
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
npx playwright-core install --with-deps chromium >/dev/null 2>&1
cat > dbg-b.test.ts <<'T'
import { launchBrowser, startSourceServer } from "./test/_browser_util.ts";
import { readFileSync } from "node:fs";
const src = readFileSync("test/measure-browser.test.ts","utf8"), i = src.indexOf("imports: {"), map = { imports: new Function("return " + src.slice(i + 9, src.indexOf("}", i) + 1))() };
const srv = await startSourceServer({ "/": { type: "text/html", body: `<!doctype html><script type="importmap">${JSON.stringify(map)}</script>` } });
const b: any = await launchBrowser();
if (!b.ok) { console.log("CDN none", b.reason); process.exit(); }
const page = await b.browser.newPage();
page.on("pageerror", (e: any) => console.log("page error", e.message)); page.on("requestfailed", (r: any) => console.log("failed", r.url()));
await page.goto(srv.url);
console.log("CDN", await page.evaluate(`import("/src/index.ts").then(async ({ MathTex, initMathTex }) => { await initMathTex(); const m = new MathTex("e^x + x"); return JSON.stringify([typeof window.MathJax, m.glyphs().length, m.selectParts("x").submobjects.map((p) => p.submobjects.map((g) => m.glyphs().indexOf(g)))]); })`));
await b.close(); await srv.close();
T
node dbg-b.test.ts; rm dbg-b.test.ts
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
