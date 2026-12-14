// Reproducible comparison of native placement, ordered stacking and an injected
// constrain-shaped solver on clustered chart endpoint labels (#209, epic #200),
// plus a pin / conflict / recovery sequence and an overwide title.
//
// Everything is deterministic (no randomness). Numbers are recorded in
// chart-endpoints.json under `recorded` and labelled illustrative there.
// Run `node examples/measure-compare/run.ts` to print the table.

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Text, Scene, Line, Camera, CanvasRenderer, loadVectorFont, resolveFontPath } from "../../src/node.ts";
import { setDefaultFontSync } from "../../src/mobject/vectorized_text.ts";
import {
  planPlacement, applyPlacement, attachPlacementHook, stackingSolver, adaptTopLeftSolver, reflowText, buildReflowedText,
  inspectFrame, measureBounds, mobjectId,
} from "../../src/measure/index.ts";
import type { PlacementSolver, TopLeftSolver, Rect, PlacementHookResult } from "../../src/measure/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PATH = resolve(HERE, "chart-endpoints.json");
export const loadFixture = (path = FIXTURE_PATH): any => JSON.parse(readFileSync(path, "utf8"));

/**
 * Split `<module>[:<export>]`. The export is what follows the LAST colon, and only when it is a plain identifier, so a
 * Windows path (`C:\\solvers\\mine.js`, `C:/x/mine.js:solve`), a `file:` URL and a scoped package
 * (`@scope/pkg/solver.js:solve`) all survive.
 */
export function parseSolverSpec(spec: string): { module: string; export?: string } {
  const i = spec.lastIndexOf(":");
  if (i > 0) {
    const after = spec.slice(i + 1), before = spec.slice(0, i);
    const driveOnly = /^[A-Za-z]$/.test(before); // `C:foo` is a drive-relative path, not module `C` export `foo`
    if (/^[A-Za-z_$][\w$]*$/.test(after) && !driveOnly && !/^(file|node|https?|data)$/i.test(before)) return { module: before, export: after };
  }
  return { module: spec };
}

/** A module specifier to import: a package specifier resolves through the module system, a path against `base`. */
export function resolveSolverModule(mod: string, base: string): string {
  if (/^(file|node|data|https?):/i.test(mod)) return mod;
  const isPath = mod.startsWith(".") || mod.startsWith("/") || isAbsolute(mod) || /^[A-Za-z]:[\\/]/.test(mod);
  if (isPath) return pathToFileURL(resolve(base, mod)).href;
  return import.meta.resolve(mod); // a package specifier: resolved from this file, like any import
}

/**
 * The injected solver: the fixture's `constrained` module (relative to this directory), or
 * ECMANIM_CONSTRAIN_SOLVER=<module>[:<export>] where the module is a package specifier, a `file:` URL or a path
 * (relative to the working directory) and the export defaults to `solve` (the real adapter later).
 */
export async function loadConstrainedSolver(fx: any): Promise<TopLeftSolver> {
  const env = process.env.ECMANIM_CONSTRAIN_SOLVER;
  const spec = env ? parseSolverSpec(env) : { module: fx.constrained.module, export: fx.constrained.export };
  const url = resolveSolverModule(spec.module, env ? process.cwd() : HERE);
  const m = await import(url);
  const fn = m[spec.export ?? "solve"];
  if (typeof fn !== "function") throw new Error(`ECMANIM_CONSTRAIN_SOLVER: ${url} has no function export "${spec.export ?? "solve"}"`);
  return fn;
}

/**
 * The pinned font, found by name ("DejaVu Sans") or ECMANIM_PINNED_FONT=<path to DejaVuSans.ttf>, never as whatever
 * the machine's default sans happens to be. Null when it is not installed.
 */
export function pinnedFontPath(fx: any = loadFixture()): string | null {
  const want: string = fx.environment.font.file;
  const env = process.env.ECMANIM_PINNED_FONT;
  const p = env && existsSync(env) ? env : resolveFontPath(fx.environment.font.family);
  return p && p.endsWith(want) ? p : null;
}

/** Load the pinned font as the default font, or the machine's default sans when it is not installed (see `fontIsPinned`). */
export async function loadPinnedFont(fx: any = loadFixture()): Promise<void> {
  const p = pinnedFontPath(fx);
  if (!p) { await loadVectorFont(); return; }
  const opentype: any = await import("opentype.js");
  const ot = opentype.default ?? opentype;
  const b = readFileSync(p);
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const font: any = ot.parse(buf);
  font._rawFontBytes = buf;
  setDefaultFontSync(font);
}

const R = (b: ReturnType<typeof measureBounds>): Rect => (b.collision as any).rect as Rect;
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

export interface Chart { labels: Text[]; leaders: Line[]; ends: Array<{ id: string; x: number; y: number }>; ids: string[] }

/** Build the labels at their native positions (right of each endpoint, centred on it) and one leader line per label. */
export function buildChart(fx: any): Chart {
  const d = fx.dataset;
  const labels: Text[] = [], leaders: Line[] = [], ends: Chart["ends"] = [];
  for (const s of d.series) {
    const y = (s.end - d.yOrigin) * d.unitsPerPoint;
    const t = new Text(s.text, { fontSize: d.labelFontSize, color: s.color });
    t.moveTo([d.endpointX + d.labelOffsetX + t.getWidth() / 2, y, 0]);
    (t as any).name = s.id;
    labels.push(t);
    ends.push({ id: s.id, x: d.endpointX, y });
    const l = new Line([d.endpointX, y, 0], [d.endpointX + d.labelOffsetX, y, 0], { color: s.color });
    leaders.push(l);
  }
  return { labels, leaders, ends, ids: labels.map((l) => mobjectId(l)) };
}

const segCross = (a: number[], b: number[], c: number[], d: number[]): boolean => {
  const o = (p: number[], q: number[], r: number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b) && o(a, b, c) !== 0 && o(a, b, d) !== 0;
};

export interface Metrics {
  /** text-overlap problems (inspectFrame) */
  overlapPairs: number;
  /** sum of |dx| + |dy| of every label's centre from its native position, scene units */
  totalAbsDisplacement: number;
  /** mean |label centre y - its endpoint y| */
  meanAnchorOffset: number;
  /** smallest vertical gap between neighbouring label rects (negative = overlapping) */
  minGap: number;
  insideSafe: boolean;
  leaderCrossings: number;
  /** largest |leader end y - label centre y|: 0 when every leader ends on its (placed) label */
  leaderMisalignment: number;
}

function measureChart(fx: any, chart: Chart, native: Array<{ x: number; y: number }>): Metrics {
  const rects = chart.labels.map((l) => R(measureBounds(l)));
  const rep = inspectFrame(chart.labels);
  let disp = 0, anchor = 0;
  rects.forEach((r, i) => { const c = center(r); disp += Math.abs(c.x - native[i].x) + Math.abs(c.y - native[i].y); anchor += Math.abs(c.y - chart.ends[i].y); });
  const sorted = [...rects].sort((a, b) => b.y - a.y);
  let minGap = Infinity;
  for (let i = 0; i + 1 < sorted.length; i++) minGap = Math.min(minGap, sorted[i].y - (sorted[i + 1].y + sorted[i + 1].height));
  const s = fx.rules.safe as Rect;
  const inside = rects.every((r) => r.x >= s.x - 1e-9 && r.y >= s.y - 1e-9 && r.x + r.width <= s.x + s.width + 1e-9 && r.y + r.height <= s.y + s.height + 1e-9);
  const segs = chart.leaders.map((l) => { const p = l.points; return [p[0], p[p.length - 1]] as number[][]; });
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (segCross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) crossings++;
  const leaderMisalignment = Math.max(...chart.leaders.map((l, i) => Math.abs(l.points[l.points.length - 1][1] - center(rects[i]).y)));
  return {
    leaderMisalignment,
    overlapPairs: rep.problems.filter((p) => p.check === "text-overlap").length,
    totalAbsDisplacement: disp, meanAnchorOffset: anchor / rects.length, minGap, insideSafe: inside, leaderCrossings: crossings,
  };
}

/** Run one strategy in a real Scene: leaders follow the labels through `after-placement` updaters. */
async function runStrategy(fx: any, makeSolver: ((chart: Chart) => PlacementSolver) | null): Promise<{ metrics: Metrics; before: Metrics; result: PlacementHookResult | null; chart: Chart; rects: Record<string, Rect> }> {
  const chart = buildChart(fx);
  const solver = makeSolver ? makeSolver(chart) : null;
  const native = chart.labels.map((l) => center(R(measureBounds(l))));
  const before = measureChart(fx, chart, native);
  let result: PlacementHookResult | null = null;
  const scene = new Scene({ fps: 30 });
  scene.construct = async function () {
    for (const l of chart.labels) this.add(l);
    chart.leaders.forEach((ln, i) => {
      this.add(ln);
      ln.addUpdater(() => {
        const r = R(measureBounds(chart.labels[i]));
        ln.putStartAndEndOn([chart.ends[i].x, chart.ends[i].y, 0], [r.x - 0.05, r.y + r.height / 2, 0]);
      }, { stage: "after-placement" });
    });
    if (solver) attachPlacementHook(this, { targets: chart.labels, solver, safeArea: fx.rules.safe, onResult: (r) => { result = r; } });
    await this.wait(0.2);
  };
  await scene.render();
  const metrics = measureChart(fx, chart, native);
  const rects: Record<string, Rect> = {};
  chart.labels.forEach((l, i) => { rects[chart.ends[i].id] = R(measureBounds(l)); });
  return { metrics, before, result, chart, rects };
}

export interface ComparisonResult {
  native: Metrics;
  stacking: Metrics;
  constrained: Metrics;
  manual: Metrics;
  rects: Record<"native" | "stacking" | "constrained" | "manual", Record<string, Rect>>;
}

export async function runChartComparison(fx = loadFixture(), constrained?: TopLeftSolver): Promise<ComparisonResult> {
  await loadPinnedFont(fx);
  const solve = constrained ?? await loadConstrainedSolver(fx);
  const native = await runStrategy(fx, null);
  const stacking = await runStrategy(fx, (chart) => {
    const order = chart.ends.map((e, i) => ({ id: chart.ids[i], y: e.y })).sort((a, b) => b.y - a.y).map((e) => e.id);
    return stackingSolver({ gap: fx.rules.gap, order });
  });
  const con = await runStrategy(fx, (chart) => adaptTopLeftSolver(solve, {
    fingerprint: "compare-constrained",
    rules: (problem) => ({
      gap: fx.rules.gap,
      // each label wants to stay level with its own endpoint (items are matched by name)
      anchors: Object.fromEntries(problem.items.map((it) => {
        const e = chart.ends.find((x) => x.id === it.name)!;
        return [it.id, { x: e.x, y: e.y }];
      })),
    }),
  }));
  const man = await runStrategy(fx, (chart) => {
    const manualSolver: PlacementSolver = (problem) => ({
      ok: true,
      placements: problem.items.map((it) => {
        const e = chart.ends.find((x) => x.id === it.name)!;
        return { id: it.id, rect: { ...it.rect, y: e.y + (fx.manual[e.id] as number) - it.rect.height / 2 } };
      }),
    });
    manualSolver.fingerprint = "compare-manual";
    return manualSolver;
  });
  return {
    native: native.metrics, stacking: stacking.metrics, constrained: con.metrics, manual: man.metrics,
    rects: { native: native.rects, stacking: stacking.rects, constrained: con.rects, manual: man.rects },
  };
}

export interface PinResult {
  pinned: { ok: boolean; reason?: string; category?: string; outcome: string };
  conflict: { ok: boolean; reason?: string; category?: string; outcome: string; affected: string[]; detail?: unknown };
  recovered: { ok: boolean; outcome: string };
  rects: { pinned: Record<string, Rect>; conflict: Record<string, Rect>; recovered: Record<string, Rect> };
}

/** Pin one label, then add a contradictory second pin: the plan is rejected and the previous valid placement is kept; removing it recovers. */
export async function runPinScenario(fx = loadFixture(), constrained?: TopLeftSolver): Promise<PinResult> {
  await loadPinnedFont(fx);
  const solve = constrained ?? await loadConstrainedSolver(fx);
  const chart = buildChart(fx);
  const idOf = (sid: string) => chart.ids[fx.dataset.series.findIndex((s: any) => s.id === sid)];
  const pins: Record<string, { x: number; y: number }> = {};
  const solver = adaptTopLeftSolver(solve, {
    fingerprint: "compare-pins",
    rules: () => ({ gap: fx.rules.gap, pins: { ...pins } }),
  });
  // The pin position is the pinned label's native min corner shifted by dy.
  const nativeRect = (sid: string) => R(measureBounds(chart.labels[fx.dataset.series.findIndex((s: any) => s.id === sid)]));
  const scene = new Scene({ fps: 30 });
  for (const l of chart.labels) scene.add(l);
  const hook = attachPlacementHook(scene, { targets: chart.labels, solver, safeArea: fx.rules.safe });
  const snap = (): Record<string, Rect> => Object.fromEntries(chart.labels.map((l, i) => [fx.dataset.series[i].id, R(measureBounds(l))]));
  const brief = (r: PlacementHookResult) => ({ ok: r.ok, outcome: r.outcome, ...(r.ok ? {} : { reason: (r as any).reason, category: (r as any).category }) });

  const p1 = fx.pins.first, p2 = fx.pins.contradictory;
  const r1 = nativeRect(p1.id);
  pins[idOf(p1.id)] = { x: r1.x, y: r1.y + p1.dy };
  const a = hook.evaluate();
  const pinned = snap();
  // second pin on top of the first
  // (the second label is asked to sit exactly where the first is pinned)
  pins[idOf(p2.id)] = { x: r1.x, y: r1.y + p1.dy };
  const b = hook.evaluate();
  const conflict = snap();
  delete pins[idOf(p2.id)];
  const c = hook.evaluate();
  const recovered = snap();
  hook.detach();
  return {
    pinned: brief(a),
    conflict: { ...brief(b), affected: b.affected, detail: (b as any).detail },
    recovered: { ok: c.ok, outcome: c.outcome },
    rects: { pinned, conflict, recovered },
  };
}

export interface TitleResult {
  translationOnly: { ok: boolean; reason?: string; category?: string };
  reflow: { outcome: string; strategy?: string; lines: number; fontSize: number; lostChars: number };
  placed: { ok: boolean; overlapsOrCuts: number; withinSafe: boolean };
  /** Painted-pixel check of the rebuilt title */
  painted: { minX: number; maxX: number; minY: number; maxY: number } | null;
  aspects: Record<string, { outcome: string; lines: number; fontSize: number }>;
}

/** An overwide title that translation cannot fix: explicit wrap request, remeasure, rebuild, verify the pixels. */
export async function runTitleScenario(fx = loadFixture(), constrained?: TopLeftSolver): Promise<TitleResult> {
  await loadPinnedFont(fx);
  const solve = constrained ?? await loadConstrainedSolver(fx);
  const t = fx.title;
  const safe = fx.rules.safe as Rect;
  const title = new Text(t.text, { fontSize: t.fontSize });
  const stack = planPlacement([title], { solver: stackingSolver({ gap: t.gap }), safeArea: safe });
  const viaConstrained = planPlacement([title], { solver: adaptTopLeftSolver(solve, { fingerprint: "title", rules: { gap: t.gap } }), safeArea: safe });
  const translationOnly = { ok: stack.ok || viaConstrained.ok, reason: (stack as any).reason, category: (stack as any).category };
  // Explicit wrap request against the safe width, remeasure, rebuild.
  const reflow = reflowText({ text: t.text, config: { fontSize: t.fontSize } }, { maxWidth: safe.width - 0.4, maxHeight: safe.height / 2, minFontSize: 0.3 }, [{ kind: "wrap" }, { kind: "shrink" }]);
  const rebuilt = buildReflowedText(reflow);
  let placed = { ok: false, overlapsOrCuts: -1, withinSafe: false };
  let painted: TitleResult["painted"] = null;
  if (rebuilt) {
    rebuilt.moveTo([0, 0, 0]);
    const rep = inspectFrame([rebuilt]);
    const r = R(measureBounds(rebuilt));
    placed = { ok: rep.ok, overlapsOrCuts: rep.problems.length, withinSafe: r.x >= safe.x && r.y >= safe.y && r.x + r.width <= safe.x + safe.width && r.y + r.height <= safe.y + safe.height };
    painted = await paintBounds(rebuilt);
  }
  const aspects: TitleResult["aspects"] = {};
  for (const [name, [w, h]] of Object.entries(t.aspects as Record<string, number[]>)) {
    const rr = reflowText({ text: t.text, config: { fontSize: t.fontSize } }, { maxWidth: w - 0.8, maxHeight: h / 2, minFontSize: 0.3 }, [{ kind: "wrap" }, { kind: "shrink" }]);
    aspects[name] = { outcome: rr.outcome, lines: rr.measured?.lineCount ?? 0, fontSize: rr.config.fontSize ?? 0 };
  }
  return {
    translationOnly,
    reflow: { outcome: reflow.outcome, strategy: reflow.selected?.kind, lines: reflow.measured?.lineCount ?? 0, fontSize: reflow.config.fontSize ?? 0, lostChars: reflow.loss.removedChars },
    placed, painted, aspects,
  };
}

/** Paint one object white on black at 960x540 and return its painted pixel bounds (Node canvas), or null without a canvas. */
export async function paintBounds(m: any): Promise<{ minX: number; maxX: number; minY: number; maxY: number } | null> {
  let canvasMod: any;
  try { canvasMod = await import("@napi-rs/canvas"); } catch { return null; }
  const W = 960, H = 540;
  const canvas = canvasMod.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: 8, background: "#000000" });
  m.setColor?.("#ffffff");
  m.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => canvasMod.createCanvas(w, h) }).renderScene([m]);
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return maxX < 0 ? null : { minX, maxX: maxX + 1, minY, maxY: maxY + 1 };
}

/** True when the pinned font (DejaVu Sans, by name or ECMANIM_PINNED_FONT) is what the numbers are computed with. */
export const fontIsPinned = (): boolean => pinnedFontPath() !== null;

/** The numbers worth recording (rounded; no timings, which vary). */
export async function recordNumbers(fx = loadFixture()): Promise<any> {
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const cmp = await runChartComparison(fx);
  const chart: any = {};
  for (const k of ["native", "stacking", "constrained", "manual"] as const) {
    const m = cmp[k];
    chart[k] = {
      overlapPairs: m.overlapPairs, totalAbsDisplacement: r4(m.totalAbsDisplacement), meanAnchorOffset: r4(m.meanAnchorOffset),
      minGap: r4(m.minGap), insideSafe: m.insideSafe, leaderCrossings: m.leaderCrossings, leaderMisalignment: r4(m.leaderMisalignment),
    };
  }
  chart.overlapPairsBefore = cmp.native.overlapPairs;
  const pin = await runPinScenario(fx);
  const title = await runTitleScenario(fx);
  return {
    label: "illustrative",
    font: loadFixture().environment.font.file,
    chart,
    pins: { pinned: pin.pinned, conflict: { ok: pin.conflict.ok, outcome: pin.conflict.outcome, category: pin.conflict.category }, recovered: pin.recovered },
    title: {
      translationOnly: title.translationOnly, reflow: { ...title.reflow, fontSize: r4(title.reflow.fontSize) },
      painted: title.painted, aspects: Object.fromEntries(Object.entries(title.aspects).map(([k, v]) => [k, { ...v, fontSize: r4(v.fontSize) }])),
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const fx = loadFixture();
  if (process.argv.includes("--record")) {
    const { writeFileSync } = await import("node:fs");
    fx.recorded = await recordNumbers(fx);
    writeFileSync(FIXTURE_PATH, JSON.stringify(fx, null, 2) + "\n");
    console.log("recorded ->", FIXTURE_PATH);
    process.exit(0);
  }
  const r = await runChartComparison(fx);
  const t0 = performance.now();
  console.log("strategy      overlaps  displacement  anchorOffset  minGap  safe  crossings");
  for (const k of ["native", "stacking", "constrained", "manual"] as const) {
    const m = r[k];
    console.log(`${k.padEnd(13)} ${String(m.overlapPairs).padStart(8)}  ${m.totalAbsDisplacement.toFixed(3).padStart(12)}  ${m.meanAnchorOffset.toFixed(3).padStart(12)}  ${m.minGap.toFixed(3).padStart(6)}  ${String(m.insideSafe).padEnd(5)} ${m.leaderCrossings}`);
  }
  const pin = await runPinScenario(fx);
  console.log(`pins: pinned ${pin.pinned.outcome}; contradictory second pin ${pin.conflict.outcome} (${pin.conflict.reason}, ${pin.conflict.category}); recovered ${pin.recovered.outcome}`);
  const ti = await runTitleScenario(fx);
  console.log(`title: translation ${ti.translationOnly.ok ? "fits" : "rejected (" + ti.translationOnly.reason + ")"}; wrap -> ${ti.reflow.lines} lines at ${ti.reflow.fontSize}; painted ${JSON.stringify(ti.painted)}`);
  console.log(`(wall time of the pin and title runs: ${(performance.now() - t0).toFixed(0)} ms; not recorded, it varies)`);
}
