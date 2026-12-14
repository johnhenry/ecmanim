// The #209 scenario fixtures: structure always, numbers when the pinned font (and, for the real solver, constrain) is
// available, the recorded record and the published media (epic #200). Timings are machine-specific: asserted only to exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { solve as fake } from "../examples/measure-compare/fake-constrain-solver.ts";
import { loadFixture, loadPinnedFont, fontIsPinned, loadConstrainedSolver } from "../examples/measure-compare/run.ts";
import { SCENARIOS, ASPECTS, authoringChange, runAllStrategies, runScenario, scenarioStrategies, summarize, BASE_STRATEGIES, LEGIBLE_PX } from "../examples/measure-compare/scenarios.ts";
import type { ScenarioRun } from "../examples/measure-compare/scenarios.ts";
import { OUT_DIR, RESULTS_PATH, STILL_TILE, MOTION_TILE, ROOT, recordChart, captureTiles, averageHash, hamming, scenarioSourceSha, packageOverhead, constrainRootOf, solverModulePath } from "../examples/measure-compare/publish.ts";
import { spawnSync } from "node:child_process";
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
      if (s === "native") { assert.equal(m.overall.meanTotalDisplacement, 0); assert.equal(run.solve.calls, 0); assert.equal(m.solve.failures, 0); }
      else if (s !== "reflow") assert.ok(run.solve.calls > 0, `${s} solved`);
    }
    const edits = def.events.filter((e) => e.kind === "edit").length;
    assert.equal(r.metrics.native!.edit.frames > 0, edits > 0, "edit frames exist exactly when the scenario has an edit");
  });
}

test("a failed solve records the solver's own reason and detail next to the reason code", async () => {
  const r = await runOf("impossible-layout");
  for (const s of ["stacking", "constrained", "manual"] as const) {
    const d = r.metrics[s]!.solve.details;
    assert.deepEqual(Object.keys(d).sort(), Object.keys(r.metrics[s]!.solve.reasons).sort(), `${s}: a detail for every reason`);
    for (const v of Object.values(d)) assert.ok(v.length > 0, `${s}: the detail is not empty`);
  }
  assert.match(r.metrics.constrained!.solve.details["solver-failed"], /\S/);
  assert.equal(r.metrics.native!.solve.details && Object.keys(r.metrics.native!.solve.details).length, 0);
});

test("per-label displacement is the total divided by the labels in the frame", async () => {
  const r = await runOf("dashboard-numbers"); // four labels in every frame
  const m = r.metrics.stacking!.overall;
  assert.ok(Math.abs(m.meanLabelDisplacement * 4 - m.meanTotalDisplacement) < 2e-3, `${m.meanLabelDisplacement} x 4 vs ${m.meanTotalDisplacement}`);
});

test("a strategy that fails never invents geometry: the hook retains, and a failed plan leaves native positions", async () => {
  const r = await runOf("impossible-layout");
  for (const s of ["stacking", "constrained", "manual"] as const) {
    const m = r.metrics[s]!;
    assert.equal(m.solve.failures, m.solve.calls, `${s} fails every frame`);
    assert.equal(m.solve.outcomes.unplaced, m.solve.calls, `${s}: nothing valid was ever placed`);
    assert.equal(m.overall.meanTotalDisplacement, 0, `${s} did not move anything`);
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
  assert.equal(cleanN.meanTotalDisplacement, 0);
  assert.equal(cleanN.overlapFrames, 0);
  assert.ok(r.metrics.stacking!.nativeClean.meanTotalDisplacement > 0.1, "stacking moves labels that were already fine");
  assert.ok(r.metrics.manual!.nativeClean.meanTotalDisplacement > r.metrics.stacking!.nativeClean.meanTotalDisplacement * 0.5, "so does a fixed hand placement");
  assert.ok(r.metrics.constrained!.nativeClean.meanTotalDisplacement < r.metrics.stacking!.nativeClean.meanTotalDisplacement, "a minimum-displacement solver moves them less");
});

test("text that translation cannot fix: reflow wins, and it stays legible", { skip: skipUnpinned }, async () => {
  const r = await runOf("multilingual-titles");
  for (const s of ["native", "stacking", "constrained", "manual"] as const) assert.ok(r.metrics[s]!.overall.clippedFrames > 0, `${s} still clips`);
  assert.equal(r.metrics.reflow!.overall.clippedFrames, 0);
  assert.equal(r.metrics.reflow!.overall.legible, true);
  assert.ok(r.metrics.reflow!.overall.minFontPx >= LEGIBLE_PX);
  assert.equal(r.metrics.manual!.overall.legible, true, "20 px is above the fixture's threshold");
});

test("recorded fake-solver numbers reproduce (pinned DejaVu Sans only), including the failure details", { skip: skipUnpinned }, async () => {
  for (const def of SCENARIOS) {
    const r = await runOf(def.id);
    for (const s of scenarioStrategies(def)) assertMetricsMatch(r.metrics[s]!, results.fake[def.id][s].metrics, `${def.id}/${s}`);
  }
});

test("portrait and square runs of every scenario are recorded for both solvers; the fake ones reproduce", { skip: skipUnpinned }, async () => {
  const shapes = ASPECTS.filter((a) => a !== "landscape");
  assert.deepEqual(shapes, ["portrait", "square"]);
  for (const solver of ["fake", "constrain"] as const) {
    assert.deepEqual(Object.keys(results.aspects[solver]).sort(), [...shapes].sort(), solver);
    for (const a of shapes) {
      assert.deepEqual(Object.keys(results.aspects[solver][a]).sort(), SCENARIOS.map((d) => d.id).sort(), `${solver}/${a}`);
      for (const def of SCENARIOS) assert.deepEqual(Object.keys(results.aspects[solver][a][def.id]).sort(), [...scenarioStrategies(def)].sort(), `${solver}/${a}/${def.id}`);
    }
  }
  for (const a of shapes) for (const def of SCENARIOS) {
    const r = await runAllStrategies(def, { solve: fake as any, aspect: a });
    for (const s of scenarioStrategies(def)) assertMetricsMatch(r.metrics[s]!, results.aspects.fake[a][def.id][s], `${a}/${def.id}/${s}`);
  }
  // the frame shape matters: the dashboard's numbers collide far more in a narrow frame than in the landscape one
  const land = (await runOf("dashboard-numbers")).metrics.native!.overall;
  assert.ok(results.aspects.fake.portrait["dashboard-numbers"].native.overall.overlapFrames >= land.overlapFrames);
  assert.ok(results.aspects.fake.portrait["dashboard-numbers"].native.overall.clippedFrames > land.clippedFrames, "the portrait frame clips what landscape does not");
});

/** Every numeric metric of a phase must match the recorded one (1e-3) and the failure reasons must be identical. */
function assertMetricsMatch(got: any, rec: any, label: string): void {
  for (const ph of ["overall", "steady", "edit", "nativeClean"] as const) {
    assert.deepEqual(Object.keys(got[ph]).sort(), Object.keys(rec[ph]).sort(), `${label}/${ph}: the same metrics are recorded`);
    for (const k of Object.keys(rec[ph])) if (typeof rec[ph][k] === "number") assert.ok(Math.abs(got[ph][k] - rec[ph][k]) < 1e-3, `${label}/${ph}.${k}: ${got[ph][k]} vs recorded ${rec[ph][k]}`);
  }
  assert.deepEqual(got.solve.reasons, rec.solve.reasons, `${label} failure reasons`);
  assert.deepEqual(got.solve.outcomes, rec.solve.outcomes, `${label} outcomes`);
  assert.deepEqual(got.solve.details, rec.solve.details, `${label} the solver's own failure detail`);
}

test("the loaded constrain is the commit the results were recorded against", { skip: skipNoReal }, () => {
  const croot = constrainRootOf(solverModulePath()!);
  assert.ok(croot, "ECMANIM_CONSTRAIN_SOLVER points into a @johnhenry/constrain checkout");
  const head = spawnSync("git", ["-C", croot!, "rev-parse", "HEAD"], { encoding: "utf8" });
  const recorded = String(results.solvers.constrain.commit);
  assert.equal(head.status, 0, "the constrain checkout is a git checkout");
  assert.ok(head.stdout.trim().startsWith(recorded) || recorded.startsWith(head.stdout.trim().slice(0, recorded.length)),
    `the recorded numbers are for constrain ${recorded}, but ${croot} is at ${head.stdout.trim().slice(0, 12)}: check out ${recorded} (or re-run examples/measure-compare/publish.ts against this commit and commit the result)`);
  const dirty = spawnSync("git", ["-C", croot!, "status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).stdout.trim();
  assert.equal(dirty, "", "the constrain checkout has no uncommitted changes to tracked files");
});

test("recorded constrain numbers reproduce with the real adapter: overall, steady, edit and native-clean metrics, failure reasons and details", { skip: skipNoReal }, async () => {
  const real = await loadConstrainedSolver(fx);
  for (const def of SCENARIOS) {
    const r = await runAllStrategies(def, { solve: real }, ["native", "constrained"]);
    assertMetricsMatch(r.metrics.constrained, results.constrain[def.id].constrained.metrics, `${def.id}/constrained`);
  }
});

test("aspect-ratio runs (portrait, square) reproduce with the real adapter", { skip: skipNoReal }, async () => {
  const real = await loadConstrainedSolver(fx);
  for (const aspect of ASPECTS.filter((a) => a !== "landscape")) for (const def of SCENARIOS) {
    const r = await runAllStrategies(def, { solve: real, aspect }, ["native", "constrained"]);
    assertMetricsMatch(r.metrics.constrained, results.aspects.constrain[aspect][def.id].constrained, `${aspect}/${def.id}/constrained`);
  }
});

test("results.json: environment is labelled machine-specific; timings, memory and package overhead are recorded, not asserted", () => {
  assert.equal(results.status, "illustrative");
  assert.match(results.environment.label, /machine-specific/);
  for (const k of ["node", "platform", "arch", "cpu", "cpuCount", "totalMemGB", "recordedAt", "canvas"]) assert.ok(results.environment[k] !== undefined, k);
  assert.equal(results.font.file, "DejaVuSans.ttf");
  // the commit that produced it: a real commit of this repository, an ancestor of (or equal to) HEAD, with a clean source tree
  assert.match(results.environment.ecmanimCommit, /^[0-9a-f]{12}$/);
  assert.equal(results.environment.ecmanimDirty, false, "the results were produced from a clean tree");
  const anc = spawnSync("git", ["-C", ROOT, "merge-base", "--is-ancestor", results.environment.ecmanimCommit, "HEAD"], { encoding: "utf8" });
  if (anc.status !== null && anc.error === undefined && spawnSync("git", ["-C", ROOT, "rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).stdout.trim() !== "true") {
    assert.equal(anc.status, 0, `environment.ecmanimCommit ${results.environment.ecmanimCommit} is not a commit of this history`);
  }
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
    if (def.motion) {
      const mf = c.motionFrames as Array<{ strategy: string; frames: number; ahash: string[] }>;
      assert.deepEqual(mf.map((x) => x.strategy), scenarioStrategies(def), `${def.id}: motion hashes per strategy`);
      for (const x of mf) { assert.equal(x.ahash.length, x.frames); assert.equal(x.frames, c.golden.motion.frames); for (const h of x.ahash) assert.match(h, /^[0-9a-f]{64}$/); }
    } else assert.equal(c.motionFrames, null, `${def.id} has no motion`);
    assert.ok(c.timeline.duration > 0 && Array.isArray(c.timeline.events));
    const rv = JSON.parse(readFileSync(join(dir, "review.json"), "utf8"));
    assert.ok(rv.verdict && rv.note && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(rv.reviewed), `review.json dates are local time with an offset: ${rv.reviewed}`);
    assert.match(rv.reviewedNote, /offset/);
  }
  total += statSync(RESULTS_PATH).size;
  assert.ok(total < 1.6 * 2 ** 20, `published fixtures stay modest (${(total / 2 ** 20).toFixed(2)} MiB)`);
});

// --- golden stills ---------------------------------------------------------------------------------------------------

type Img = { data: Uint8ClampedArray; width: number; height: number };
/** The interior of one tile of the sheet: the sheet draws a 2 px separator across each tile boundary, which covers the
 *  last column and row of the tile before it and the first column and row of the one after it. */
const innerOf = (a: Uint8ClampedArray): Img => { const w = STILL_TILE.w - 3, h = STILL_TILE.h - 3, o = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) o.set(a.subarray(((y + 1) * STILL_TILE.w + 1) * 4, ((y + 1) * STILL_TILE.w + 1 + w) * 4), y * w * 4); return { data: o, width: w, height: h }; };
const cropTile = (sheet: Img, i: number): Uint8ClampedArray => {
  const col = i % 2, row = Math.floor(i / 2), crop = new Uint8ClampedArray(STILL_TILE.w * STILL_TILE.h * 4);
  for (let y = 0; y < STILL_TILE.h; y++) for (let x = 0; x < STILL_TILE.w; x++) {
    const s = (((row * STILL_TILE.h + y) * sheet.width) + col * STILL_TILE.w + x) * 4, d = (y * STILL_TILE.w + x) * 4;
    crop[d] = sheet.data[s]; crop[d + 1] = sheet.data[s + 1]; crop[d + 2] = sheet.data[s + 2]; crop[d + 3] = sheet.data[s + 3];
  }
  return crop;
};
/** Blank the strategy tag (top-left label), which differs between strategies by design, so tiles can be compared with each other. */
const withoutTag = (img: Img): Img => { const o = new Uint8ClampedArray(img.data); for (let y = 0; y < 40; y++) for (let x = 0; x < 330; x++) { const i = (y * img.width + x) * 4; o[i] = o[i + 1] = o[i + 2] = 0; o[i + 3] = 255; } return { ...img, data: o }; };

/**
 * Per-channel 6 and 0.1 % of pixels (about 230 px of a 640x360 tile): a re-render on the same font must match the sheet
 * almost exactly, so a tile that fell back to the native layout (a moved label is hundreds of pixels) cannot pass.
 */
const GOLDEN = { perChannel: 6, maxDiffRatio: 0.001 };
const sameTile = (golden: Uint8ClampedArray, now: Uint8ClampedArray) => diffRGBA(innerOf(golden), innerOf(now), GOLDEN);

test("golden check: re-rendered stills match the published sheet (native, stacking, manual, reflow; constrained with the real adapter)", { skip: !pinned ? skipUnpinned : !(await loadNapiCanvas()) ? "@napi-rs/canvas is unavailable" : false }, async () => {
  const real = hasReal ? await loadConstrainedSolver(fx) : null;
  for (const def of SCENARIOS) {
    const c = JSON.parse(readFileSync(join(OUT_DIR, def.id, "case.json"), "utf8"));
    const sheet = await decodePNG(join(OUT_DIR, def.id, "still.png"));
    const order: string[] = c.golden.still.order;
    const nowTiles = new Map<string, Uint8ClampedArray>();
    let nativeRun: any = null;
    for (const [i, strategy] of order.entries()) {
      if (strategy === "constrained" && !real) continue; // its tile comes from the real adapter
      const tile = await captureTiles(def, strategy as any, real ?? (fake as any), strategy === "constrained" ? "constrained (constrain)" : strategy, STILL_TILE, [def.stillFrame]);
      const px = tile.frames.get(def.stillFrame)!;
      nowTiles.set(strategy, px);
      if (strategy === "native") nativeRun = tile.run;
      const d = sameTile(cropTile(sheet, i), px);
      assert.ok(d.ok, `${def.id}/${strategy}: ${(d.diffRatio * 100).toFixed(3)}% of pixels differ from the published still (limit ${GOLDEN.maxDiffRatio * 100}%)`);
      const rec = c.frames.find((f: any) => f.strategy === strategy).ahash;
      assert.ok(hamming(rec, averageHash(px, STILL_TILE.w, STILL_TILE.h)) <= 4, `${def.id}/${strategy}: perceptual hash drifted`);
      // the tile differs from native exactly when the strategy moved (or rebuilt) something in that frame: a tile that
      // silently fell back to the native layout would match native where the metrics say it moved labels.
      if (strategy !== "native") {
        const nat = nowTiles.get("native")!;
        const dn = diffRGBA(withoutTag({ ...innerOf(nat) }), withoutTag(innerOf(px)), { perChannel: 6, maxDiffRatio: 0 });
        const f = tile.run.frames[def.stillFrame], nf = nativeRun.frames[def.stillFrame];
        const same = (a: any, b: any) => ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 1e-3);
        const moved = Object.keys(f.rects).some((id) => !same(f.rects[id], nf.rects[id])); // moved, resized or rebuilt
        assert.equal(!dn.ok, moved, `${def.id}/${strategy}: ${moved ? "labels moved or changed size in this frame, so the tile must differ from native" : "nothing moved in this frame, so the tile must equal native"} (${(dn.diffRatio * 100).toFixed(3)}% differ)`);
      }
    }
  }
});

test("the golden check rejects a tile that fell back to the native layout", { skip: !pinned ? skipUnpinned : !(await loadNapiCanvas()) ? "@napi-rs/canvas is unavailable" : false }, async () => {
  // dashboard-numbers: stacking moves the numbers in this frame; its native tile is what a fallback would paint
  const def = SCENARIOS.find((d) => d.id === "dashboard-numbers")!;
  const c = JSON.parse(readFileSync(join(OUT_DIR, def.id, "case.json"), "utf8"));
  const sheet = await decodePNG(join(OUT_DIR, def.id, "still.png"));
  const i = (c.golden.still.order as string[]).indexOf("stacking");
  const native = await captureTiles(def, "native", fake as any, "stacking", STILL_TILE, [def.stillFrame]); // same tag text: only the layout differs
  const stacked = await captureTiles(def, "stacking", fake as any, "stacking", STILL_TILE, [def.stillFrame]);
  assert.ok(sameTile(cropTile(sheet, i), stacked.frames.get(def.stillFrame)!).ok, "the real stacking tile passes");
  const d = sameTile(cropTile(sheet, i), native.frames.get(def.stillFrame)!);
  assert.ok(!d.ok, `a native-layout tile passed as the stacking still (${(d.diffRatio * 100).toFixed(3)}% differ)`);
});

test("golden check: every motion frame re-renders to its recorded perceptual hash (native, stacking, manual; constrained with the real adapter)", { skip: !pinned ? skipUnpinned : !(await loadNapiCanvas()) ? "@napi-rs/canvas is unavailable" : false }, async () => {
  const real = hasReal ? await loadConstrainedSolver(fx) : null;
  for (const def of SCENARIOS.filter((d) => d.motion)) {
    const c = JSON.parse(readFileSync(join(OUT_DIR, def.id, "case.json"), "utf8"));
    for (const rec of c.motionFrames as Array<{ strategy: string; frames: number; ahash: string[] }>) {
      if (rec.strategy === "constrained" && !real) continue;
      const tile = await captureTiles(def, rec.strategy as any, real ?? (fake as any), rec.strategy === "constrained" ? "constrained (constrain)" : rec.strategy, MOTION_TILE, "all");
      assert.ok(tile.frames.size >= rec.frames, `${def.id}/${rec.strategy}: frames`);
      const worst = Math.max(...rec.ahash.map((h, f) => hamming(h, averageHash(tile.frames.get(f)!, MOTION_TILE.w, MOTION_TILE.h))));
      assert.ok(worst <= 4, `${def.id}/${rec.strategy}: a motion frame drifted from its recorded hash by ${worst} bits`);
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
