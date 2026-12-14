// The #209 scenario fixtures: structure always, numbers when the pinned font (and, for the real solver, constrain) is
// available, the recorded record and the published media (epic #200). Timings are machine-specific: asserted only to exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { solve as fake } from "../examples/measure-compare/fake-constrain-solver.ts";
import { loadFixture, loadPinnedFont, fontIsPinned, loadConstrainedSolver } from "../examples/measure-compare/run.ts";
import { SCENARIOS, authoringChange, runAllStrategies, runScenario, scenarioStrategies, summarize, BASE_STRATEGIES, LEGIBLE_PX } from "../examples/measure-compare/scenarios.ts";
import type { ScenarioRun } from "../examples/measure-compare/scenarios.ts";
import { OUT_DIR, RESULTS_PATH, STILL_TILE, recordChart, captureTiles, averageHash, hamming, scenarioSourceSha, packageOverhead } from "../examples/measure-compare/publish.ts";
import { decodePNG, diffRGBA, loadNapiCanvas } from "./_snapshot_util.ts";

const fx = loadFixture();
await loadPinnedFont(fx);
const pinned = fontIsPinned();
const skipUnpinned = pinned ? false : "needs DejaVuSans.ttf as the resolved font (set ECMANIM_PINNED_FONT=<path>)";
const hasReal = Boolean(process.env.ECMANIM_CONSTRAIN_SOLVER);
const skipNoReal = !pinned ? skipUnpinned : hasReal ? false : "set ECMANIM_CONSTRAIN_SOLVER=<constrain checkout>/tooling/ecmanim-solver.mjs:solve to run the real adapter";
const results = JSON.parse(readFileSync(RESULTS_PATH, "utf8"));

const runs = new Map<string, ScenarioRun>();
const runOf = async (id: string): Promise<ScenarioRun> => {
  if (!runs.has(id)) runs.set(id, await runAllStrategies(SCENARIOS.find((d) => d.id === id)!, { solve: fake }));
  return runs.get(id)!;
};

test("the scenario list covers the criteria's cases, each with the four strategies (reflow where text is too wide)", () => {
  assert.deepEqual(SCENARIOS.map((s) => s.id), ["math-annotations", "dashboard-numbers", "multilingual-titles", "animated-network", "captioned-explainer", "impossible-layout"]);
  for (const s of SCENARIOS) {
    assert.deepEqual(scenarioStrategies(s).slice(0, 4), BASE_STRATEGIES, s.id);
    assert.ok(s.title && s.summary, `${s.id} is described`);
  }
  assert.ok(scenarioStrategies(SCENARIOS[2]).includes("reflow"));
  assert.ok(SCENARIOS.filter((s) => s.events.some((e) => e.kind === "edit")).length >= 5, "most scenarios include a scene edit");
});

for (const def of SCENARIOS) {
  test(`${def.id}: every strategy runs, frames are complete and metrics are finite`, async () => {
    const r = await runOf(def.id);
    const n = r.runs.native!.frames.length;
    assert.ok(n >= def.duration * def.fps, "a frame per tick");
    for (const s of scenarioStrategies(def)) {
      const run = r.runs[s]!, m = r.metrics[s]!;
      assert.equal(run.frames.length, n, `${s} has the same frames as native`);
      assert.equal(m.steady.frames + m.edit.frames, m.overall.frames, `${s}: steady and edit frames partition the run`);
      for (const ph of [m.overall, m.steady, m.edit, m.nativeClean]) for (const [k, v] of Object.entries(ph)) if (typeof v === "number") assert.ok(Number.isFinite(v), `${s}.${k}`);
      assert.ok(Number.isFinite(run.wallMs) && run.wallMs >= 0 && Number.isFinite(run.solve.ms), "timings are recorded (values are machine-specific)");
      if (s === "native") { assert.equal(m.overall.meanDisplacement, 0); assert.equal(run.solve.calls, 0); assert.equal(m.solve.failures, 0); }
      else if (s !== "reflow") assert.ok(run.solve.calls > 0, `${s} solved`);
    }
    const edits = def.events.filter((e) => e.kind === "edit").length;
    assert.equal(r.metrics.native!.edit.frames > 0, edits > 0, "edit frames exist exactly when the scenario has an edit");
  });
}

test("a strategy that fails never invents geometry: the hook retains, and a failed plan leaves native positions", async () => {
  const r = await runOf("impossible-layout");
  for (const s of ["stacking", "constrained", "manual"] as const) {
    const m = r.metrics[s]!;
    assert.equal(m.solve.failures, m.solve.calls, `${s} fails every frame`);
    assert.equal(m.solve.outcomes.unplaced, m.solve.calls, `${s}: nothing valid was ever placed`);
    assert.equal(m.overall.meanDisplacement, 0, `${s} did not move anything`);
    assert.equal(m.overall.overlapFrames, r.metrics.native!.overall.overlapFrames, `${s} leaves the overlap it could not fix`);
  }
  assert.ok(r.metrics.native!.overall.overlapFrames > 0);
  assert.match(Object.keys(r.metrics.constrained!.solve.reasons).join(), /solver-failed/);
});

test("the injected solver is pluggable per scenario: an identity solver fixes nothing, so every overlapping frame is rejected and retained", async () => {
  const def = SCENARIOS[0];
  const lazy = (p: any) => ({ ok: true as const, placements: p.items.map((i: any) => ({ id: i.id, rect: i.rect })) });
  const native = await runScenario(def, "native", { solve: lazy });
  const lazyRun = await runScenario(def, "constrained", { solve: lazy });
  const m = summarize(lazyRun, native);
  assert.ok(m.solve.failures > 0, "a plan that leaves overlaps is rejected");
  assert.ok(m.solve.reasons.overlap > 0, JSON.stringify(m.solve.reasons));
  assert.ok((m.solve.outcomes.retained ?? 0) > 0, "and the last valid geometry is retained");
  assert.equal(m.solve.failures + (m.solve.outcomes.applied ?? 0), m.solve.calls);
});

test("steady motion and scene edits are measured separately; the edit window opens at each edit", async () => {
  const def = SCENARIOS[0]; // edit at t = 2
  const r = await runOf(def.id);
  const f = r.runs.native!.frames;
  assert.ok(f.filter((x) => x.inEditWindow).every((x) => x.time >= 2 - 1e-9 && x.time < 2.5 - 1e-9));
  assert.ok(f.some((x) => !x.inEditWindow) && f.some((x) => x.inEditWindow));
});

test("when native layout is already clean, only the native strategy costs nothing", { skip: skipUnpinned }, async () => {
  const r = await runOf("math-annotations");
  const cleanN = r.metrics.native!.nativeClean;
  assert.ok(cleanN.frames > 0, "there are frames where native needed no fix");
  assert.equal(cleanN.meanDisplacement, 0);
  assert.equal(cleanN.overlapFrames, 0);
  assert.ok(r.metrics.stacking!.nativeClean.meanDisplacement > 0.1, "stacking moves labels that were already fine");
  assert.ok(r.metrics.manual!.nativeClean.meanDisplacement > r.metrics.stacking!.nativeClean.meanDisplacement * 0.5, "so does a fixed hand placement");
  assert.ok(r.metrics.constrained!.nativeClean.meanDisplacement < r.metrics.stacking!.nativeClean.meanDisplacement, "a minimum-displacement solver moves them less");
});

test("text that translation cannot fix: reflow wins, and it stays legible", { skip: skipUnpinned }, async () => {
  const r = await runOf("multilingual-titles");
  for (const s of ["native", "stacking", "constrained", "manual"] as const) assert.ok(r.metrics[s]!.overall.clippedFrames > 0, `${s} still clips`);
  assert.equal(r.metrics.reflow!.overall.clippedFrames, 0);
  assert.equal(r.metrics.reflow!.overall.legible, true);
  assert.ok(r.metrics.reflow!.overall.minFontPx >= LEGIBLE_PX);
  assert.equal(r.metrics.manual!.overall.legible, true, "20 px is above the fixture's threshold");
});

test("recorded fake-solver numbers reproduce (pinned DejaVu Sans only)", { skip: skipUnpinned }, async () => {
  for (const def of SCENARIOS) {
    const r = await runOf(def.id);
    for (const s of scenarioStrategies(def)) {
      const got = r.metrics[s]!, rec = results.fake[def.id][s].metrics;
      for (const ph of ["overall", "steady", "edit", "nativeClean"] as const) {
        for (const k of Object.keys(rec[ph])) {
          if (typeof rec[ph][k] === "number") assert.ok(Math.abs((got[ph] as any)[k] - rec[ph][k]) < 1e-3, `${def.id}/${s}/${ph}.${k}: ${(got[ph] as any)[k]} vs ${rec[ph][k]}`);
        }
      }
      assert.deepEqual(got.solve.reasons, rec.solve.reasons, `${def.id}/${s} failure reasons`);
    }
  }
});

test("recorded constrain numbers reproduce with the real adapter (pinned font and ECMANIM_CONSTRAIN_SOLVER)", { skip: skipNoReal }, async () => {
  const real = await loadConstrainedSolver(fx);
  for (const def of SCENARIOS) {
    const r = await runAllStrategies(def, { solve: real }, ["native", "constrained"]);
    const got = r.metrics.constrained!.overall, rec = results.constrain[def.id].constrained.metrics.overall;
    for (const k of Object.keys(rec)) if (typeof rec[k] === "number") assert.ok(Math.abs((got as any)[k] - rec[k]) < 1e-3, `${def.id}.${k}`);
  }
});

test("results.json: environment is labelled machine-specific; timings, memory and package overhead are recorded, not asserted", () => {
  assert.equal(results.status, "illustrative");
  assert.match(results.environment.label, /machine-specific/);
  for (const k of ["node", "platform", "arch", "cpu", "cpuCount", "totalMemGB", "recordedAt", "canvas"]) assert.ok(results.environment[k] !== undefined, k);
  assert.equal(results.font.file, "DejaVuSans.ttf");
  assert.equal(results.source.sha256.length, 64);
  for (const solver of ["fake", "constrain"]) {
    assert.deepEqual(Object.keys(results[solver]).sort(), SCENARIOS.map((s) => s.id).sort(), solver);
    for (const def of SCENARIOS) {
      assert.deepEqual(Object.keys(results[solver][def.id]).sort(), [...scenarioStrategies(def)].sort(), `${solver}/${def.id}`);
      for (const x of Object.values<any>(results[solver][def.id])) {
        for (const k of ["solveMs", "solveCalls", "msPerSolve", "wallMs"]) assert.equal(typeof x.timing[k], "number", `${def.id}.${k}`);
        assert.ok("peakHeapMB" in x.timing);
        for (const k of ["overall", "steady", "edit", "nativeClean", "solve"]) assert.ok(x.metrics[k], k);
      }
    }
  }
  assert.ok(results.solvers.constrain.version && results.solvers.constrain.commit, "the real adapter's version and commit are recorded");
  const o = results.packageOverhead;
  assert.ok(o.ecmanimMeasureSource.bytes > 0 && o.ecmanimMeasureSource.gzipBytes > 0);
  assert.ok(o.constrain.loadedByTheSolver.bytes > 0 && o.constrain.kiwi.bytes > 0);
  assert.equal(o.constrainIsRuntimeDependencyOfEcmanim, false);
});

test("constrain is never a dependency of the published package", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"]) assert.ok(!pkg[field]?.["@johnhenry/constrain"], `${field} has no constrain`);
  assert.equal((packageOverhead() as any).constrainIsRuntimeDependencyOfEcmanim, false);
  assert.ok(!readFileSync(new URL("../src/measure/constrained.ts", import.meta.url), "utf8").includes("@johnhenry/constrain\""), "the adapter wraps a function; it imports no constrain");
});

test("published media: a still per scenario, motion for the moving ones, small files, #178-style case.json and review.json", () => {
  let total = 0;
  for (const def of SCENARIOS) {
    const dir = join(OUT_DIR, def.id);
    for (const f of ["still.png", "case.json", "review.json"]) assert.ok(existsSync(join(dir, f)), `${def.id}/${f}`);
    assert.equal(existsSync(join(dir, "motion.mp4")), def.motion, `${def.id} motion`);
    for (const f of readdirSync(dir)) total += statSync(join(dir, f)).size;
    const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
    assert.equal(c.scenario, def.id);
    assert.equal(c.source.sha256, scenarioSourceSha(), `${def.id}: case.json was recorded from the current scenarios.ts (re-run publish.ts if you changed it)`);
    assert.equal(c.frames.length, scenarioStrategies(def).length);
    for (const fr of c.frames) assert.match(fr.ahash, /^[0-9a-f]{64}$/);
    assert.ok(c.timeline.duration > 0 && Array.isArray(c.timeline.events));
    const rv = JSON.parse(readFileSync(join(dir, "review.json"), "utf8"));
    assert.ok(rv.verdict && rv.note && /^\d{4}-\d{2}-\d{2}$/.test(rv.reviewed));
  }
  total += statSync(RESULTS_PATH).size;
  assert.ok(total < 1.6 * 2 ** 20, `published fixtures stay modest (${(total / 2 ** 20).toFixed(2)} MiB)`);
});

test("golden check: re-rendered stills match the published sheet (native, stacking, manual, reflow; constrained with the real adapter)", { skip: !pinned ? skipUnpinned : !(await loadNapiCanvas()) ? "@napi-rs/canvas is unavailable" : false }, async () => {
  const real = hasReal ? await loadConstrainedSolver(fx) : null;
  for (const def of SCENARIOS) {
    const c = JSON.parse(readFileSync(join(OUT_DIR, def.id, "case.json"), "utf8"));
    const sheet = await decodePNG(join(OUT_DIR, def.id, "still.png"));
    const order: string[] = c.golden.still.order;
    for (const [i, strategy] of order.entries()) {
      if (strategy === "constrained" && !real) continue; // its tile comes from the real adapter
      const tile = await captureTiles(def, strategy as any, real ?? (fake as any), strategy === "constrained" ? "constrained (constrain)" : strategy, STILL_TILE, [def.stillFrame]);
      const px = tile.frames.get(def.stillFrame)!;
      // crop the golden sheet
      const col = i % 2, row = Math.floor(i / 2);
      const crop = new Uint8ClampedArray(STILL_TILE.w * STILL_TILE.h * 4);
      for (let y = 0; y < STILL_TILE.h; y++) for (let x = 0; x < STILL_TILE.w; x++) {
        const s = (((row * STILL_TILE.h + y) * sheet.width) + col * STILL_TILE.w + x) * 4, d = (y * STILL_TILE.w + x) * 4;
        crop[d] = sheet.data[s]; crop[d + 1] = sheet.data[s + 1]; crop[d + 2] = sheet.data[s + 2]; crop[d + 3] = sheet.data[s + 3];
      }
      // the sheet draws a 2 px separator over the tile's last column and row: compare the interior only
      const inner = (a: Uint8ClampedArray) => { const w = STILL_TILE.w - 2, h = STILL_TILE.h - 2, o = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) o.set(a.subarray(y * STILL_TILE.w * 4, y * STILL_TILE.w * 4 + w * 4), y * w * 4); return { data: o, width: w, height: h }; };
      const d = diffRGBA(inner(crop), inner(px), { perChannel: 20, maxDiffRatio: 0.03 });
      assert.ok(d.ok, `${def.id}/${strategy}: ${(d.diffRatio * 100).toFixed(2)}% of pixels differ from the published still`);
      const rec = c.frames.find((f: any) => f.strategy === strategy).ahash;
      assert.ok(hamming(rec, averageHash(px, STILL_TILE.w, STILL_TILE.h)) <= 8, `${def.id}/${strategy}: perceptual hash drifted`);
    }
  }
});

test("the original chart-endpoint, pin and overwide-title fixtures are recorded for both solvers and reproduce", { skip: skipUnpinned }, async () => {
  assert.deepEqual(await recordChart(fake as any), results.chartEndpoints.fake);
  assert.equal(results.chartEndpoints.constrain.chart.native.overlapPairs, 3);
  assert.equal(results.chartEndpoints.constrain.pins.conflict.outcome, "retained", "the real solver rejects the contradictory pin and the previous placement is kept");
  assert.equal(results.chartEndpoints.constrain.pins.recovered, "applied");
  if (hasReal) assert.deepEqual(await recordChart(await loadConstrainedSolver(fx)), results.chartEndpoints.constrain);
});

test("authoring changes are recorded per strategy: native adds nothing, manual adds numbers that must be redone on an edit", () => {
  for (const def of SCENARIOS) {
    const rec = results.scenarios[def.id].authoring;
    assert.deepEqual(Object.keys(rec).sort(), [...scenarioStrategies(def)].sort());
    for (const s of scenarioStrategies(def)) assert.deepEqual(rec[s], JSON.parse(JSON.stringify(authoringChange(def, s))), `${def.id}/${s}`);
    assert.equal(rec.native.lines, 0);
    assert.ok(rec.stacking.lines >= 1 && rec.constrained.lines >= rec.stacking.lines);
    assert.equal(rec.manual.redoOnEdit, true);
    assert.equal(rec.constrained.redoOnEdit, false);
    assert.ok(rec.manual.handAuthoredNumbers >= 2 * Object.keys(def.manual).length);
  }
});
