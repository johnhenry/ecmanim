// The #209 scenarios in real Chromium (epic #200): the same isomorphic scenario module, the same pinned font, run under
// all strategies in the page and compared with the Node run. With ECMANIM_CONSTRAIN_SOLVER set, the real constrain
// adapter's files are served to the page too and the `constrained` strategy is compared as well.
// Skips with a printed reason without the pinned font or a launchable Chromium; ECMANIM_REQUIRE_BROWSER=1 (CI's browser
// job) turns a missing browser into a failure.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { solve as fake } from "../examples/measure-compare/fake-constrain-solver.ts";
import { loadFixture, loadPinnedFont, pinnedFontPath, loadConstrainedSolver } from "../examples/measure-compare/run.ts";
import { SCENARIOS, runAllStrategies, scenarioStrategies } from "../examples/measure-compare/scenarios.ts";
import { constrainRootOf, solverModulePath } from "../examples/measure-compare/publish.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import type { BrowserHandle, StaticServer } from "./_browser_util.ts";

const requireBrowser = process.env.ECMANIM_REQUIRE_BROWSER === "1";
const fx = loadFixture();
await loadPinnedFont(fx);
const fontPath = pinnedFontPath(fx);
const modPath = solverModulePath();
const croot = modPath ? constrainRootOf(modPath) : null;

let browser: BrowserHandle | null = null;
let server: StaticServer | null = null;
let skipReason: string | false = false;
if (!fontPath) skipReason = "the pinned font (DejaVu Sans) was not found: install it or set ECMANIM_PINNED_FONT=<path to DejaVuSans.ttf>";
else {
  const b = await launchBrowser();
  if (!b.ok) skipReason = `browser unavailable: ${b.reason}`; else browser = b;
}
if (skipReason) {
  console.log(`# measure-compare-browser: skipped: ${skipReason}`);
  if (requireBrowser) { console.error(`ECMANIM_REQUIRE_BROWSER=1 but ${skipReason}`); process.exitCode = 1; }
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ts = (rel: string) => ({ type: "text/javascript", body: stripTypeScriptTypes(readFileSync(join(ROOT, rel), "utf8")) });
const mjs = (path: string) => ({ type: "text/javascript", body: readFileSync(path) });
const listMjs = (dir: string, re: RegExp) => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).map((f) => join(dir, f)) : []);

before(async () => {
  if (skipReason) return;
  const imports: Record<string, string> = { "opentype.js": "/node_modules/opentype.js/dist/opentype.mjs", "fflate": "/node_modules/fflate/esm/browser.js" };
  const extra: Record<string, { body: string | Buffer; type: string }> = {
    "/font.ttf": { type: "font/ttf", body: readFileSync(fontPath!) },
    "/examples/measure-compare/scenarios.ts": ts("examples/measure-compare/scenarios.ts"),
    "/examples/measure-compare/fake-constrain-solver.ts": ts("examples/measure-compare/fake-constrain-solver.ts"),
  };
  if (croot) {
    imports["@lume/kiwi"] = "/c/kiwi/kiwi.js";
    for (const f of listMjs(join(croot, "model"), /\.mjs$/)) extra[`/c/model/${f.split("/").pop()}`] = mjs(f);
    for (const f of listMjs(join(croot, "extensions"), /^ecmanim.*\.mjs$/)) extra[`/c/extensions/${f.split("/").pop()}`] = mjs(f);
    extra["/c/tooling/ecmanim-solver.mjs"] = mjs(join(croot, "tooling/ecmanim-solver.mjs"));
    for (const f of listMjs(join(croot, "node_modules/@lume/kiwi/dist"), /\.js$/)) extra[`/c/kiwi/${f.split("/").pop()}`] = mjs(f);
  }
  const html = `<!doctype html><meta charset="utf-8"><script type="importmap">${JSON.stringify({ imports })}</script><body></body>`;
  extra["/"] = { type: "text/html", body: html };
  server = await startSourceServer(extra);
});
after(async () => {
  if (browser && browser.ok) await browser.close();
  if (server) await server.close();
});

/** The metrics block of one scenario's strategies, run in the page. */
async function inBrowser(useReal: boolean, ids: string[], aspect = "landscape", only?: string[]): Promise<Record<string, Record<string, any>>> {
  const page = await (browser as any).browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(e.message));
  try {
    await page.goto(server!.url + "/");
    const out = await page.evaluate(async ({ useReal, ids, aspect, only }: any) => {
      const lib: any = await import("/src/index.ts");
      await lib.setDefaultFont("/font.ttf");
      const sc: any = await import("/examples/measure-compare/scenarios.ts");
      const solve = useReal ? (await import("/c/tooling/ecmanim-solver.mjs") as any).solve : (await import("/examples/measure-compare/fake-constrain-solver.ts") as any).solve;
      const res: Record<string, any> = {};
      for (const def of sc.SCENARIOS.filter((d: any) => ids.includes(d.id))) {
        const r = await sc.runAllStrategies(def, { solve, aspect }, only ?? undefined);
        res[def.id] = Object.fromEntries(Object.entries(r.metrics).map(([k, m]: any) => [k, { overall: m.overall, steady: m.steady, edit: m.edit, solve: m.solve, heap: r.runs[k].peakHeapMB, solveMs: r.runs[k].solve.ms }]));
      }
      return res;
    }, { useReal, ids, aspect, only: only ?? null });
    assert.deepEqual(errors, [], "no page errors");
    return out;
  } finally { await page.close(); }
}

const near = (a: any, b: any, label: string) => { for (const k of Object.keys(b)) if (typeof b[k] === "number") assert.ok(Math.abs(a[k] - b[k]) < 1e-3, `${label}.${k}: ${a[k]} vs ${b[k]}`); };

test("every scenario and strategy runs in Chromium and agrees with Node (fake solver)", { skip: skipReason }, async () => {
  const web = await inBrowser(false, SCENARIOS.map((s) => s.id));
  for (const def of SCENARIOS) {
    const node = await runAllStrategies(def, { solve: fake });
    assert.deepEqual(Object.keys(web[def.id]).sort(), [...scenarioStrategies(def)].sort(), `${def.id} strategies`);
    for (const s of scenarioStrategies(def)) {
      for (const ph of ["overall", "steady", "edit"] as const) near(web[def.id][s][ph], (node.metrics[s] as any)[ph], `${def.id}/${s}/${ph}`);
      assert.deepEqual(web[def.id][s].solve.reasons, node.metrics[s]!.solve.reasons, `${def.id}/${s} failure reasons`);
      assert.equal(web[def.id][s].heap, null, "no process.memoryUsage in a page: memory is reported as unavailable, not invented");
    }
  }
});

test("the real constrain adapter runs in all six scenarios in Chromium and agrees with Node, including the solver's own failure reasons (needs ECMANIM_CONSTRAIN_SOLVER)", { skip: skipReason || (croot ? false : "set ECMANIM_CONSTRAIN_SOLVER=<constrain checkout>/tooling/ecmanim-solver.mjs:solve") }, async () => {
  const ids = SCENARIOS.map((d) => d.id);
  const web = await inBrowser(true, ids, "landscape", ["native", "constrained"]);
  const real = await loadConstrainedSolver(fx);
  for (const id of ids) {
    const node = await runAllStrategies(SCENARIOS.find((d) => d.id === id)!, { solve: real }, ["native", "constrained"]);
    for (const ph of ["overall", "steady", "edit"] as const) near(web[id].constrained[ph], (node.metrics.constrained as any)[ph], `${id}/constrained/${ph}`);
    assert.deepEqual(web[id].constrained.solve.reasons, node.metrics.constrained!.solve.reasons, `${id}: failure reasons`);
    if (!SCENARIOS.find((d) => d.id === id)!.impossible && id !== "multilingual-titles") assert.equal(web[id].constrained.overall.overlapFrames, 0, `${id}: the real adapter clears the overlaps in the browser too`);
  }
});

test("a portrait frame agrees between Chromium and Node as well (fake solver)", { skip: skipReason }, async () => {
  const ids = SCENARIOS.map((d) => d.id);
  const web = await inBrowser(false, ids, "portrait");
  for (const def of SCENARIOS) {
    const node = await runAllStrategies(def, { solve: fake, aspect: "portrait" });
    for (const s of scenarioStrategies(def)) near(web[def.id][s].overall, (node.metrics[s] as any).overall, `${def.id}/${s}/portrait`);
  }
});
