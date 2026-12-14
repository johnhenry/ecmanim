// Records and publishes the #209 comparison (Node only): metrics, timings, environment, package overhead, still sheets,
// short motion comparisons and #178-style case.json / review.json beside each scenario.
//
//   ECMANIM_CONSTRAIN_SOLVER=<constrain checkout>/tooling/ecmanim-solver.mjs:solve \
//     node examples/measure-compare/publish.ts [--only <scenario>] [--no-media]
//
// Without ECMANIM_CONSTRAIN_SOLVER only the fake solver runs and the recorded `constrain` block is left as it was.
// Output: docs/fixtures/measure-compare/ (results.json, <scenario>/still.png, motion.mp4, case.json, review.json).
// The metrics are deterministic for the pinned font; every timing and memory figure is MACHINE-SPECIFIC and is
// recorded with the machine's description, never asserted by a test.

import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cpus, platform, arch, totalmem, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { Camera, CanvasRenderer } from "../../src/node.ts";
import { Rectangle, Text } from "../../src/index.ts";
import type { Mobject } from "../../src/index.ts";
import {
  loadFixture, loadPinnedFont, loadConstrainedSolver, pinnedFontPath, parseSolverSpec, resolveSolverModule,
  runChartComparison, runPinScenario, runTitleScenario,
} from "./run.ts";
import { solve as fakeSolver } from "./fake-constrain-solver.ts";
import { SCENARIOS, ASPECTS, runScenario, runAllStrategies, scenarioStrategies, authoringChange } from "./scenarios.ts";
import type { ScenarioDef, StrategyName, RunEnv, ScenarioRun, Aspect, RunResult } from "./scenarios.ts";
import type { TopLeftSolver } from "../../src/measure/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "../..");
export const OUT_DIR = join(ROOT, "docs/fixtures/measure-compare");
export const RESULTS_PATH = join(OUT_DIR, "results.json");
export const STILL_TILE = { w: 640, h: 360 };
export const MOTION_TILE = { w: 480, h: 270 };
const MOTION_FPS = 15;

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const r2 = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

// --- environment, solver identity, package overhead -------------------------------------------------------------------

const git = (cwd: string, ...args: string[]): string | null => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

/** The local time with its UTC offset, e.g. 2026-12-13T09:41:07-08:00 (what a reader of the file would call "now"). */
export function localIso(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}

/** The commit the tree is at, written when the results are produced: `dirty` is true when tracked files differ from it. */
export function ecmanimGit(): { commit: string | null; dirty: boolean | null } {
  const commit = git(ROOT, "rev-parse", "--short=12", "HEAD");
  const status = git(ROOT, "status", "--porcelain", "--untracked-files=no", "--", "src", "examples", "package.json");
  return { commit, dirty: status === null ? null : status.length > 0 };
}

export function environmentInfo(): Record<string, unknown> {
  const canvasPkg = (() => { try { return JSON.parse(readFileSync(join(ROOT, "node_modules/@napi-rs/canvas/package.json"), "utf8")).version; } catch { return null; } })();
  return {
    label: "machine-specific: timings and memory below were measured on this machine and will differ on another",
    recordedAt: new Date().toISOString(),
    recordedAtNote: "UTC (ISO 8601, Z); review.json dates are local time with an offset",
    node: process.version, platform: `${platform()} ${release()}`, arch: arch(),
    cpu: cpus()[0]?.model ?? "unknown", cpuCount: cpus().length, totalMemGB: r2(totalmem() / 2 ** 30, 1),
    canvas: canvasPkg,
    // the commit the source tree was at when this was produced (read from git then, never typed in); `ecmanimDirty` is true
    // when src/, examples/ or package.json differed from it, in which case the numbers may not reproduce from that commit
    ecmanimCommit: ecmanimGit().commit, ecmanimDirty: ecmanimGit().dirty,
  };
}

/** The constrain checkout a solver module belongs to (nearest package.json named @johnhenry/constrain), or null. */
export function constrainRootOf(modulePath: string): string | null {
  let dir = dirname(modulePath);
  for (let i = 0; i < 6; i++) {
    const pj = join(dir, "package.json");
    if (existsSync(pj)) { try { if (JSON.parse(readFileSync(pj, "utf8")).name === "@johnhenry/constrain") return dir; } catch { /* keep looking */ } }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

export function solverModulePath(): string | null {
  const env = process.env.ECMANIM_CONSTRAIN_SOLVER;
  if (!env) return null;
  const spec = parseSolverSpec(env);
  const url = resolveSolverModule(spec.module, process.cwd());
  return url.startsWith("file:") ? fileURLToPath(url) : null;
}

const files = (dir: string, re: RegExp, deep = false): string[] => {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (deep && e !== "node_modules") out.push(...files(p, re, deep)); } else if (re.test(e)) out.push(p);
  }
  return out;
};
const sizes = (paths: string[]) => {
  let raw = 0, gz = 0;
  for (const p of paths) { const b = readFileSync(p); raw += b.length; gz += gzipSync(b).length; }
  return { files: paths.length, bytes: raw, gzipBytes: gz };
};

/** Bytes the optional pieces add. ecmanim's measure module ships in the package; constrain is never a dependency of it. */
export function packageOverhead(): Record<string, unknown> {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const built = existsSync(join(ROOT, "dist/measure"));
  const measureSrc = sizes(files(join(ROOT, "src/measure"), /\.ts$/));
  const measureDist = built ? sizes(files(join(ROOT, "dist/measure"), /\.js$/)) : null;
  const mod = solverModulePath();
  const croot = mod ? constrainRootOf(mod) : null;
  let constrain: Record<string, unknown> | null = null;
  if (croot) {
    const own = [...files(join(croot, "model"), /\.mjs$/), ...files(join(croot, "extensions"), /^ecmanim.*\.mjs$/), join(croot, "tooling/ecmanim-solver.mjs")].filter(existsSync);
    const kiwiDir = join(croot, "node_modules/@lume/kiwi");
    constrain = {
      version: JSON.parse(readFileSync(join(croot, "package.json"), "utf8")).version, commit: process.env.ECMANIM_CONSTRAIN_COMMIT ?? git(croot, "rev-parse", "--short", "HEAD"),
      loadedByTheSolver: sizes(own), kiwi: existsSync(kiwiDir) ? sizes(files(join(kiwiDir, "dist"), /\.js$/)) : null,
    };
  }
  return {
    label: "bytes of source/compiled files, measured here (machine-independent but build-dependent)",
    ecmanimMeasureSource: measureSrc, ecmanimMeasureCompiled: measureDist,
    constrain,
    constrainIsRuntimeDependencyOfEcmanim: Boolean(pkg.dependencies?.["@johnhenry/constrain"] || pkg.peerDependencies?.["@johnhenry/constrain"] || pkg.optionalDependencies?.["@johnhenry/constrain"]),
  };
}

// --- painting ---------------------------------------------------------------------------------------------------------

async function canvasModule(): Promise<any> { return await import("@napi-rs/canvas"); }

export interface Tile { strategy: StrategyName; label: string; frames: Map<number, Uint8ClampedArray>; run: RunResult }

/** Run one strategy while painting selected frames to RGBA tiles of the given size. */
export async function captureTiles(def: ScenarioDef, strategy: StrategyName, solve: TopLeftSolver, label: string, size: { w: number; h: number }, frames: "all" | number[]): Promise<Tile> {
  const cm = await canvasModule();
  const canvas = cm.createCanvas(size.w, size.h);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: size.w, pixelHeight: size.h, frameHeight: 8, background: "#101010" });
  const renderer = new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => cm.createCanvas(w, h) });
  const out = new Map<number, Uint8ClampedArray>();
  const want = frames === "all" ? null : new Set(frames);
  const s = def.safe;
  const outline = new Rectangle({ width: s.width, height: s.height, color: "#2f5f2f", strokeWidth: 1.5, fillOpacity: 0 } as any);
  outline.moveTo([s.x + s.width / 2, s.y + s.height / 2, 0]);
  const env: RunEnv = {
    solve, tag: false,
    paint: (mobjects: Mobject[], frame: number) => {
      if (want && !want.has(frame)) return;
      renderer.renderScene([outline, ...mobjects, ...tagMobjects(label)]);
      const img = ctx.getImageData(0, 0, size.w, size.h);
      out.set(frame, new Uint8ClampedArray(img.data));
    },
  };
  const run = await runScenario(def, strategy, env);
  return { strategy, label, frames: out, run };
}

function tagMobjects(label: string): Mobject[] {
  const t = new Text(label, { fontSize: 0.34, color: "#bbbbbb" });
  t.moveTo([-7.1 + 0.2 + t.getWidth() / 2, 3.65, 0]);
  return [t];
}

async function composite(tiles: Tile[], frame: number, size: { w: number; h: number }, cols = 2): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const cm = await canvasModule();
  const rows = Math.ceil(tiles.length / cols);
  const W = cols * size.w, H = rows * size.h;
  const canvas = cm.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, W, H);
  tiles.forEach((t, i) => {
    const data = t.frames.get(frame) ?? t.frames.get([...t.frames.keys()].sort((a, b) => a - b).pop()!)!;
    const img = ctx.createImageData(size.w, size.h);
    img.data.set(data);
    ctx.putImageData(img, (i % cols) * size.w, Math.floor(i / cols) * size.h);
  });
  // thin separators
  ctx.fillStyle = "#444444";
  for (let c = 1; c < cols; c++) ctx.fillRect(c * size.w - 1, 0, 2, H);
  for (let r = 1; r < rows; r++) ctx.fillRect(0, r * size.h - 1, W, 2);
  const d = ctx.getImageData(0, 0, W, H);
  return { data: new Uint8ClampedArray(d.data), width: W, height: H };
}

async function pngOf(cap: { data: Uint8ClampedArray; width: number; height: number }): Promise<Buffer> {
  const cm = await canvasModule();
  const canvas = cm.createCanvas(cap.width, cap.height);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(cap.width, cap.height);
  img.data.set(cap.data);
  ctx.putImageData(img, 0, 0);
  return canvas.toBuffer("image/png");
}

async function encodeMp4(frames: Array<{ data: Uint8ClampedArray; width: number; height: number }>, path: string): Promise<boolean> {
  const { width, height } = frames[0];
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(MOTION_FPS), "-i", "-",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "30", "-preset", "slow", "-an", "-movflags", "+faststart", path], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise<number>((ok) => ff.on("close", (c) => ok(c ?? 1)));
  ff.on("error", () => { /* ffmpeg missing: reported through the exit code below */ });
  for (const f of frames) { if (!ff.stdin.write(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength))) await new Promise((ok) => ff.stdin.once("drain", ok)); }
  ff.stdin.end();
  return (await done) === 0;
}

/** 16x16 average hash of an RGBA image as 64 hex digits (the #178 "perceptual hash"; compare by Hamming distance). */
export function averageHash(data: Uint8ClampedArray, width: number, height: number): string {
  const N = 16;
  const cells: number[] = [];
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    let sum = 0, n = 0;
    for (let y = Math.floor(cy * height / N); y < Math.floor((cy + 1) * height / N); y++) for (let x = Math.floor(cx * width / N); x < Math.floor((cx + 1) * width / N); x++) {
      const i = (y * width + x) * 4; sum += (data[i] + data[i + 1] + data[i + 2]) / 3; n++;
    }
    cells.push(n ? sum / n : 0);
  }
  const mean = cells.reduce((a, b) => a + b, 0) / cells.length;
  let hex = "";
  for (let i = 0; i < cells.length; i += 4) hex += ((cells[i] > mean ? 8 : 0) | (cells[i + 1] > mean ? 4 : 0) | (cells[i + 2] > mean ? 2 : 0) | (cells[i + 3] > mean ? 1 : 0)).toString(16);
  return hex;
}
export const hamming = (a: string, b: string): number => {
  let d = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
};

// --- recording --------------------------------------------------------------------------------------------------------

type SolverKind = "fake" | "constrain";

export interface RecordedRun {
  metrics: Record<string, unknown>;
  timing: { solveMs: number; solveCalls: number; msPerSolve: number; wallMs: number; peakHeapMB: number | null };
}

function recordedOf(r: ScenarioRun): Record<string, RecordedRun> {
  const out: Record<string, RecordedRun> = {};
  for (const [k, m] of Object.entries(r.metrics)) {
    const run = r.runs[k as StrategyName]!;
    out[k] = {
      metrics: m as any,
      timing: { solveMs: r2(run.solve.ms, 1), solveCalls: run.solve.calls, msPerSolve: r2(run.solve.calls ? run.solve.ms / run.solve.calls : 0, 3), wallMs: r2(run.wallMs, 0), peakHeapMB: run.peakHeapMB },
    };
  }
  return out;
}

/** Run every scenario with one solver and return the recorded block. */
export async function recordSolver(solve: TopLeftSolver, only?: string): Promise<Record<string, Record<string, RecordedRun>>> {
  const out: Record<string, Record<string, RecordedRun>> = {};
  for (const def of SCENARIOS) {
    if (only && def.id !== only) continue;
    out[def.id] = recordedOf(await runAllStrategies(def, { solve }));
  }
  return out;
}

/** The metrics (no timings) of every scenario and strategy in the other frame shapes: portrait and square. Landscape is the primary record. */
export async function recordAspects(solve: TopLeftSolver, only?: string): Promise<Record<string, Record<string, Record<string, unknown>>>> {
  const out: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const aspect of ASPECTS.filter((a) => a !== "landscape")) {
    out[aspect] = {};
    for (const def of SCENARIOS) {
      if (only && def.id !== only) continue;
      const r = await runAllStrategies(def, { solve, aspect });
      out[aspect][def.id] = r.metrics as Record<string, unknown>;
    }
  }
  return out;
}

/** The original chart-endpoint, pin/conflict/recovery and overwide-title fixtures (chart-endpoints.json) with one solver. */
export async function recordChart(solve: TopLeftSolver): Promise<Record<string, unknown>> {
  const fx = loadFixture();
  const c = await runChartComparison(fx, solve);
  const pin = await runPinScenario(fx, solve);
  const title = await runTitleScenario(fx, solve);
  const chart: Record<string, unknown> = {};
  for (const k of ["native", "stacking", "constrained", "manual"] as const) {
    const m = c[k];
    chart[k] = { overlapPairs: m.overlapPairs, totalAbsDisplacement: r2(m.totalAbsDisplacement, 4), meanAnchorOffset: r2(m.meanAnchorOffset, 4), minGap: r2(m.minGap, 4), insideSafe: m.insideSafe, leaderCrossings: m.leaderCrossings };
  }
  return {
    chart,
    pins: { pinned: pin.pinned.outcome, conflict: { outcome: pin.conflict.outcome, reason: pin.conflict.reason, category: pin.conflict.category }, recovered: pin.recovered.outcome },
    title: { translationRejected: !title.translationOnly.ok, translationReason: title.translationOnly.reason, reflow: { outcome: title.reflow.outcome, strategy: title.reflow.strategy, lines: title.reflow.lines, fontSize: r2(title.reflow.fontSize, 3) }, placedWithinSafe: title.placed.withinSafe },
  };
}

export const scenarioSourceSha = (): string => sha256(readFileSync(join(HERE, "scenarios.ts")));

async function publishMedia(def: ScenarioDef, solve: TopLeftSolver, solverLabel: string, kind: SolverKind): Promise<Record<string, unknown>> {
  const dir = join(OUT_DIR, def.id);
  mkdirSync(dir, { recursive: true });
  const strategies = scenarioStrategies(def);
  const labelOf = (s: StrategyName) => (s === "constrained" ? `constrained (${solverLabel})` : s);
  // still
  const stillTiles: Tile[] = [];
  for (const s of strategies) stillTiles.push(await captureTiles(def, s, solve, labelOf(s), STILL_TILE, [def.stillFrame]));
  const sheet = await composite(stillTiles, def.stillFrame, STILL_TILE, 2);
  writeFileSync(join(dir, "still.png"), await pngOf(sheet));
  const hashes = stillTiles.map((t) => ({ strategy: t.strategy, frame: def.stillFrame, ahash: averageHash(t.frames.get(def.stillFrame)!, STILL_TILE.w, STILL_TILE.h) }));
  // motion
  let motion: Record<string, unknown> | null = null;
  let motionHashes: Array<{ strategy: StrategyName; frames: number; ahash: string[] }> | null = null;
  if (def.motion) {
    const tiles: Tile[] = [];
    for (const s of strategies) tiles.push(await captureTiles(def, s, solve, labelOf(s), MOTION_TILE, "all"));
    const n = Math.min(...tiles.map((t) => t.frames.size));
    const frames = [];
    for (let f = 0; f < n; f++) frames.push(await composite(tiles, f, MOTION_TILE, 2));
    const path = join(dir, "motion.mp4");
    const ok = await encodeMp4(frames, path);
    motion = ok ? { file: "motion.mp4", fps: MOTION_FPS, frames: n, tile: MOTION_TILE, bytes: statSync(path).size } : { error: "ffmpeg failed or is missing" };
    // #178: a perceptual hash of every motion frame, per strategy tile (the 480x270 tile as painted, before encoding)
    motionHashes = tiles.map((t) => ({ strategy: t.strategy, frames: n, ahash: Array.from({ length: n }, (_, f) => averageHash(t.frames.get(f)!, MOTION_TILE.w, MOTION_TILE.h)) }));
  }
  const bytes = statSync(join(dir, "still.png")).size;
  return {
    still: { file: "still.png", tile: STILL_TILE, order: strategies, cols: 2, bytes }, motion, hashes, motionHashes,
    sheetOf: kind,
  };
}

function caseJson(def: ScenarioDef, media: Record<string, unknown>, fx: any, solverInfo: Record<string, unknown>, recorded: Record<string, RecordedRun>): Record<string, unknown> {
  return {
    "$comment": "Beside-the-golden record in the shape #178 proposes (source sha, per-frame perceptual hashes, timeline, result). `frames` are the still tiles' hashes; `motionFrames` holds the average hash of every motion frame per strategy. Written by examples/measure-compare/publish.ts; test/measure-compare-fixtures.test.ts checks it.",
    scenario: def.id, title: def.title, summary: def.summary,
    source: { file: "examples/measure-compare/scenarios.ts", sha256: scenarioSourceSha() },
    environment: { font: fx.environment.font, renderer: "Canvas-2D via @napi-rs/canvas", frameHeight: 8, fps: def.fps, randomness: "none" },
    solver: solverInfo,
    timeline: { duration: def.duration, fps: def.fps, events: def.events.filter((e) => e.kind === "edit").map((e) => ({ at: e.at, kind: e.kind, label: e.label })), tickEvents: def.events.filter((e) => e.kind === "tick").length },
    frames: media.hashes,
    motionFrames: media.motionHashes ?? null,
    golden: { still: media.still, motion: media.motion },
    result: Object.fromEntries(Object.entries(recorded).map(([k, v]) => [k, { overlapFrames: (v.metrics as any).overall.overlapFrames, clippedFrames: (v.metrics as any).overall.clippedFrames, meanTotalDisplacement: (v.metrics as any).overall.meanTotalDisplacement, failures: (v.metrics as any).solve.failures }])),
  };
}

export async function publish(opts: { only?: string; media?: boolean } = {}): Promise<void> {
  const fx = loadFixture();
  await loadPinnedFont(fx);
  if (!pinnedFontPath(fx)) throw new Error("publish needs the pinned font (DejaVu Sans, or ECMANIM_PINNED_FONT=<path>)");
  mkdirSync(OUT_DIR, { recursive: true });
  const prev = existsSync(RESULTS_PATH) ? JSON.parse(readFileSync(RESULTS_PATH, "utf8")) : {};
  const hasReal = Boolean(process.env.ECMANIM_CONSTRAIN_SOLVER);
  const mod = solverModulePath();
  const croot = mod ? constrainRootOf(mod) : null;
  const constrainInfo = croot ? { package: "@johnhenry/constrain", version: JSON.parse(readFileSync(join(croot, "package.json"), "utf8")).version, commit: process.env.ECMANIM_CONSTRAIN_COMMIT ?? git(croot, "rev-parse", "--short", "HEAD"), module: "tooling/ecmanim-solver.mjs", export: "solve (createTopLeftSolver())" } : null;
  const t0 = Date.now();
  const results: any = {
    "$comment": "#209 comparison record. Metrics are deterministic for the pinned font; timings, memory and the environment block are machine-specific (see environment.label). Regenerate with examples/measure-compare/publish.ts.",
    status: "illustrative",
    source: { file: "examples/measure-compare/scenarios.ts", sha256: scenarioSourceSha() },
    environment: environmentInfo(),
    font: fx.environment.font,
    renderer: "Canvas-2D via @napi-rs/canvas (Node); the same scenarios run in Chromium in test/measure-compare-browser.test.ts",
    thresholds: { legiblePx: 14, editWindowSeconds: 0.5, note: "legibility is the em height in pixels at 960x540; a fixture threshold, not a standard" },
    packageOverhead: packageOverhead(),
    solvers: { fake: { package: "examples/measure-compare/fake-constrain-solver.ts", note: "a stand-in, not constrain" }, constrain: constrainInfo ?? prev.solvers?.constrain ?? null },
    scenarios: Object.fromEntries(SCENARIOS.map((d) => [d.id, { title: d.title, summary: d.summary, duration: d.duration, fps: d.fps, strategies: scenarioStrategies(d), authoring: Object.fromEntries(scenarioStrategies(d).map((st) => [st, authoringChange(d, st)])), edits: d.events.filter((e) => e.kind === "edit").map((e) => ({ at: e.at, label: e.label })), impossible: !!d.impossible }])),
    fake: await recordSolver(fakeSolver as TopLeftSolver, opts.only),
    constrain: prev.constrain ?? null,
    aspects: { note: "portrait (9:16) and square (1:1) runs of the same scenarios, metrics only; authored x positions are scaled by the frame width, fonts are not (so portrait is a stress case). Landscape (16:9) is the primary record above.", fake: await recordAspects(fakeSolver as TopLeftSolver, opts.only), constrain: prev.aspects?.constrain ?? null },
    chartEndpoints: { fake: await recordChart(fakeSolver as TopLeftSolver), constrain: prev.chartEndpoints?.constrain ?? null },
  };
  if (hasReal) {
    const real = await loadConstrainedSolver(fx);
    results.constrain = await recordSolver(real, opts.only);
    results.aspects.constrain = await recordAspects(real, opts.only);
    results.chartEndpoints.constrain = await recordChart(real);
    if (opts.media !== false) {
      for (const def of SCENARIOS) {
        if (opts.only && def.id !== opts.only) continue;
        const media = await publishMedia(def, real, "constrain", "constrain");
        writeFileSync(join(OUT_DIR, def.id, "case.json"), JSON.stringify(caseJson(def, media, fx, constrainInfo ?? {}, results.constrain[def.id]), null, 2) + "\n");
        writeFileSync(join(OUT_DIR, def.id, "review.json"), JSON.stringify({ verdict: "accepted-as-illustration", note: "Stills and motion show the constrained tile from the real constrain adapter; numbers are a method, not a benchmark.", reviewed: localIso(), reviewedNote: "local time with its UTC offset" }, null, 2) + "\n");
        console.log(`published ${def.id}: still ${(media.still as any).bytes} B${media.motion ? `, motion ${(media.motion as any).bytes} B` : ""}`);
      }
    }
  } else {
    console.log("ECMANIM_CONSTRAIN_SOLVER is not set: only the fake solver was recorded and no media was written");
  }
  results.recordedInMs = Date.now() - t0;
  writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2) + "\n");
  console.log("recorded ->", RESULTS_PATH);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const i = process.argv.indexOf("--only");
  await publish({ only: i > 0 ? process.argv[i + 1] : undefined, media: !process.argv.includes("--no-media") });
}
