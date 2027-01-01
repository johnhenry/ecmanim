// Scenario fixtures for the native / stacking / constrained / manual comparison (#209, epic #200).
//
// ISOMORPHIC: this module imports no `node:` module and no file system, so the same scenarios run under Node and in
// Chromium (test/measure-compare-browser.test.ts). The caller supplies the pinned font (already loaded as the default
// font), the injected top-left solver and an optional painter.
//
// Six scenarios, each run under four strategies (and `reflow` where the problem is text that is too wide):
//   native       nothing corrects the authored positions
//   stacking     the built-in ordered `stackingSolver`
//   constrained  an injected top-left solver through `adaptTopLeftSolver` (the real constrain adapter, or the fake)
//   manual       hand-authored offsets, fixed in time: the escape hatch
// Everything is deterministic (no randomness). Timings are measured here but are machine-specific and never asserted.

import { Scene, Text, Dot, Line, Rectangle } from "../../src/index.ts";
import type { Mobject } from "../../src/index.ts";
import {
  attachPlacementHook, mobjectId, stackingSolver, adaptTopLeftSolver, reflowText, buildReflowedText, measureBounds,
} from "../../src/measure/index.ts";
import type { PlacementSolver, PlacementHookResult, TopLeftSolver, Rect } from "../../src/measure/index.ts";

export type StrategyName = "native" | "stacking" | "constrained" | "manual" | "reflow";
export const BASE_STRATEGIES: StrategyName[] = ["native", "stacking", "constrained", "manual"];

/** Pixel height below which an em is not legible at 540p (`fontSize * 540 / 8`). A fixture threshold, not a standard. */
export const LEGIBLE_PX = 14;
const PX_PER_UNIT = 540 / 8;
const EDIT_WINDOW = 0.5;

export type Aspect = "landscape" | "portrait" | "square";
export const ASPECTS: Aspect[] = ["landscape", "portrait", "square"];
/** Frame sizes in scene units at frameHeight 8 (16:9, 9:16 and 1:1). The scenarios are authored for landscape. */
export const ASPECT_FRAME: Record<Aspect, { width: number; height: number }> = {
  landscape: { width: (16 / 9) * 8, height: 8 },
  portrait: { width: (9 / 16) * 8, height: 8 },
  square: { width: 8, height: 8 },
};
/** The safe area for an aspect: the landscape 0.4-unit margin on every side. */
export const safeFor = (def: ScenarioDef, aspect: Aspect): Rect => {
  if (aspect === "landscape" || def.fixedSafe) return def.safe;
  const f = ASPECT_FRAME[aspect];
  return { x: -f.width / 2 + 0.4, y: def.safe.y, width: f.width - 0.8, height: def.safe.height };
};
/** Horizontal scale applied to authored x positions (anchors, obstacles) for an aspect; fonts and offsets are not scaled. */
export const xScaleFor = (def: ScenarioDef, aspect: Aspect): number => (def.fixedSafe ? 1 : ASPECT_FRAME[aspect].width / ASPECT_FRAME.landscape.width);

export interface ItemSpec {
  id: string;
  text: string;
  fontSize: number;
  color?: string;
  /** Where the label points to, as a function of scene time. */
  anchor: (t: number) => [number, number];
  /** `left`: the label's left edge sits `offset[0]` right of the anchor; `center`: its centre sits at the anchor + offset. */
  align: "left" | "center";
  offset: [number, number];
  /** Draw a dot at the anchor and a leader line from it to the label. */
  leader?: boolean;
}

export interface ScenarioEvent {
  at: number;
  /** `edit` events open an edit window in the metrics; `tick` events (a number counting up) belong to steady motion. */
  kind: "tick" | "edit";
  label?: string;
  apply: (ctx: ScenarioCtx) => void;
}

export interface ScenarioDef {
  id: string;
  title: string;
  summary: string;
  duration: number;
  fps: number;
  safe: Rect;
  gap: number;
  stackingAxis: "vertical" | "horizontal";
  /** Items present at t = 0. */
  items: ItemSpec[];
  /** Static, unmovable obstacles (a chart panel, ...) and decorations, added to the scene. Returns the obstacles. */
  decorate?: (ctx: ScenarioCtx) => Mobject[];
  events: ScenarioEvent[];
  /** Hand-authored offsets (scene units), constant in time. Items not listed are not moved. */
  manual: Record<string, [number, number]>;
  /** Font size for the manual strategy (the author shrank the text by hand). */
  manualFontSize?: number;
  /** Text too wide for the safe area: the `reflow` strategy (wrap, then shrink) is run too. */
  reflow?: { maxWidth: number; maxHeight: number };
  /** The frame (index) used for the published still. */
  stillFrame: number;
  /** True when no placement can satisfy the rules (a deliberately impossible layout). */
  impossible?: boolean;
  /** The safe area is part of the problem, not of the frame: the same in every aspect. */
  fixedSafe?: boolean;
  /** Does it move continuously (a motion comparison is published)? */
  motion: boolean;
}

export interface ScenarioItem {
  spec: ItemSpec;
  id: string;
  text: string;
  fontSize: number;
  mobject: Text;
  dot?: Dot;
  leader?: Line;
}

export interface ScenarioCtx {
  scene: Scene;
  strategy: StrategyName;
  def: ScenarioDef;
  aspect: Aspect;
  /** Horizontal scale of authored x positions for this aspect (1 for landscape). */
  xScale: number;
  items: ScenarioItem[];
  fixed: Mobject[];
  time(): number;
  addItem(spec: ItemSpec): void;
  removeItem(id: string): void;
  setText(id: string, text: string): void;
}

const rectOf = (m: Mobject): Rect => (measureBounds(m).collision as any).rect as Rect;
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const overlapArea = (a: Rect, b: Rect): number => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 1e-6 && h > 1e-6 ? w * h : 0;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// --- the scenarios ----------------------------------------------------------------------------------------------------

const SAFE: Rect = { x: -6.7, y: -3.6, width: 13.4, height: 7.2 };
const mathX = (t: number) => -5 + 2 * t; // x sweeps -5 .. 3 over four seconds

const fmt = (n: number): string => (n >= 1000 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1));
const KPI_BASE: Record<string, number> = { users: 1.2, orders: 48.7, revenue: 305, latency: 9.8 };
const kpiText = (id: string, t: number, prefix: string) => prefix + fmt(KPI_BASE[id] * 10 ** (0.55 * t));

interface NodeSpec { id: string; r: number; w: number; ph: number; color: string }
const NODES: NodeSpec[] = [
  { id: "A", r: 1.3, w: 0.9, ph: 0.0, color: "#58C4DD" },
  { id: "B", r: 2.4, w: 0.8, ph: 0.0, color: "#83C167" },
  { id: "C", r: 2.4, w: 0.85, ph: 0.55, color: "#FF8080" },
  { id: "D", r: 3.2, w: 0.6, ph: 2.0, color: "#FFFF00" },
  { id: "E", r: 3.2, w: 0.65, ph: 2.5, color: "#C586C0" },
  { id: "F", r: 1.9, w: -0.7, ph: 3.0, color: "#FF9F40" },
];
const NODE_G: NodeSpec = { id: "G", r: 2.4, w: 0.75, ph: 0.3, color: "#4EC9B0" };
const nodeAt = (n: NodeSpec) => (t: number): [number, number] => [n.r * Math.cos(n.ph + n.w * t) * 1.5, n.r * 0.85 * Math.sin(n.ph + n.w * t)];
const nodeSpec = (n: NodeSpec): ItemSpec => ({ id: n.id, text: `Node ${n.id}`, fontSize: 0.36, color: n.color, anchor: nodeAt(n), align: "left", offset: [0.22, 0.12], leader: true });
const EDGES: Array<[string, string]> = [["A", "B"], ["B", "C"], ["C", "D"], ["D", "E"], ["E", "F"], ["F", "A"], ["A", "D"]];

const TICKS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75];

export const SCENARIOS: ScenarioDef[] = [
  {
    id: "math-annotations",
    title: "Moving math annotations",
    summary: "Three function labels ride the points of three curves as x sweeps from -5 to 3; two curves run together near x = 0. At t = 2 a fourth annotation appears and one label gets longer.",
    duration: 4, fps: 15, safe: SAFE, gap: 0.08, stackingAxis: "vertical", stillFrame: 30, motion: true,
    items: [
      { id: "f", text: "f(x) = 0.1x² − 1.5", fontSize: 0.28, color: "#58C4DD", anchor: (t) => [mathX(t), 0.1 * mathX(t) ** 2 - 1.5], align: "left", offset: [0.2, 0.22], leader: true },
      { id: "g", text: "g(x) = 0.9 sin 0.6x", fontSize: 0.28, color: "#83C167", anchor: (t) => [mathX(t), 0.9 * Math.sin(0.6 * mathX(t))], align: "left", offset: [0.2, 0.22], leader: true },
      { id: "h", text: "h(x) = 0.15x", fontSize: 0.28, color: "#FF8080", anchor: (t) => [mathX(t), 0.15 * mathX(t)], align: "left", offset: [0.2, 0.22], leader: true },
    ],
    events: [
      { at: 2, kind: "edit", label: "add h′ annotation; lengthen g", apply: (c) => {
        c.addItem({ id: "h1", text: "h′(x) = 0.15", fontSize: 0.28, color: "#FFFF00", anchor: (t) => [mathX(t), 0.15 * mathX(t)], align: "left", offset: [0.2, 0.22], leader: true });
        c.setText("g", "g(x) = 0.9 sin 0.6x (damped)");
      } },
    ],
    manual: { f: [0, -0.3], g: [0, 0.35], h: [0, -0.3], h1: [0, 0.7] },
  },
  {
    id: "dashboard-numbers",
    title: "Changing dashboard numbers",
    summary: "Four KPI values count up in 3.4-unit tiles; wide numbers run into their neighbours. At t = 2 a currency prefix is added to every value.",
    duration: 4, fps: 15, safe: SAFE, gap: 0.15, stackingAxis: "horizontal", stillFrame: 52, motion: true,
    items: [
      { id: "users", text: "1.2", fontSize: 0.6, color: "#58C4DD", anchor: () => [-5.1, 0.5], align: "center", offset: [0, 0] },
      { id: "orders", text: "48.7", fontSize: 0.6, color: "#83C167", anchor: () => [-1.7, 0.5], align: "center", offset: [0, 0] },
      { id: "revenue", text: "305.0", fontSize: 0.6, color: "#FF8080", anchor: () => [1.7, 0.5], align: "center", offset: [0, 0] },
      { id: "latency", text: "9.8", fontSize: 0.6, color: "#FFFF00", anchor: () => [5.1, 0.5], align: "center", offset: [0, 0] },
    ],
    events: [
      ...TICKS.map((at): ScenarioEvent => ({ at, kind: "tick", apply: (c) => { for (const it of c.items) c.setText(it.id, kpiText(it.id, c.time(), c.time() >= 2 ? "€ " : "")); } })),
      { at: 2, kind: "edit", label: "currency prefix added to every value", apply: (c) => { for (const it of c.items) c.setText(it.id, kpiText(it.id, c.time(), "€ ")); } },
    ],
    manual: { users: [-0.5, 0], orders: [-0.2, 0], revenue: [0.2, 0], latency: [0.5, 0] },
  },
  {
    id: "multilingual-titles",
    title: "Multilingual titles",
    summary: "Four titles (English, Russian, Greek, German) are wider than the safe area at 0.5 units. Translation cannot fix width; at t = 1.5 all four are swapped for other languages. The reflow strategy wraps then shrinks.",
    duration: 3, fps: 15, safe: SAFE, gap: 0.1, stackingAxis: "vertical", stillFrame: 10, motion: false,
    items: [
      { id: "en", text: "Quarterly revenue by region, fiscal year 2026 forecast", fontSize: 0.5, anchor: () => [0, 2.7], align: "center", offset: [0, 0] },
      { id: "ru", text: "Квартальная выручка по регионам, прогноз на 2026 финансовый год", fontSize: 0.5, anchor: () => [0, 0.9], align: "center", offset: [0, 0] },
      { id: "el", text: "Τριμηνιαία έσοδα ανά περιοχή, πρόβλεψη οικονομικού έτους 2026", fontSize: 0.5, anchor: () => [0, -0.9], align: "center", offset: [0, 0] },
      { id: "de", text: "Donaudampfschifffahrtsgesellschaft: Quartalsumsatz nach Regionen", fontSize: 0.5, anchor: () => [0, -2.7], align: "center", offset: [0, 0] },
    ],
    events: [
      { at: 1.5, kind: "edit", label: "all four titles replaced by other languages", apply: (c) => {
        c.setText("en", "Doanh thu theo quý của từng khu vực, dự báo năm tài chính 2026");
        c.setText("ru", "Квартальний дохід за регіонами, прогноз на 2026 фінансовий рік");
        c.setText("el", "Kwartalne przychody według regionów, prognoza na rok obrotowy 2026");
        c.setText("de", "Bölgelere göre üç aylık gelir, 2026 mali yılı tahmini ve beklentiler");
      } },
    ],
    manual: {}, manualFontSize: 0.3,
    reflow: { maxWidth: 13.0, maxHeight: 1.5 },
  },
  {
    id: "animated-network",
    title: "Animated network",
    summary: "Six nodes orbit on shared rings with a label and a leader each. At t = 2 node G is added and node B removed.",
    duration: 4, fps: 15, safe: SAFE, gap: 0.08, stackingAxis: "vertical", stillFrame: 24, motion: true,
    items: NODES.map(nodeSpec),
    decorate: (c) => {
      for (const [a, b] of EDGES) {
        const line = new Line([0, 0, 0], [1, 0, 0], { color: "#555555", strokeWidth: 2 });
        line.addUpdater(() => {
          const ia = c.items.find((i) => i.id === a), ib = c.items.find((i) => i.id === b);
          if (!ia || !ib) { line.setOpacity(0); return; }
          const pa = ia.spec.anchor(c.time()), pb = ib.spec.anchor(c.time());
          line.putStartAndEndOn([pa[0], pa[1], 0], [pb[0], pb[1], 0]);
          line.setOpacity(1);
        });
        c.scene.add(line);
      }
      return [];
    },
    events: [
      { at: 2, kind: "edit", label: "node G added, node B removed", apply: (c) => { c.addItem(nodeSpec(NODE_G)); c.removeItem("B"); } },
    ],
    manual: { A: [0, 0.35], B: [0, -0.35], C: [0, 0.3], D: [0, -0.4], E: [0, 0.3], F: [0, -0.3], G: [0, 0.4] },
  },
  {
    id: "captioned-explainer",
    title: "Captioned explainer",
    summary: "A caption sits in the lower third while a moving callout rides along the bottom and a pointer label crosses an unmovable chart panel. At t = 2 the caption is replaced by a longer sentence.",
    duration: 4, fps: 15, safe: SAFE, gap: 0.1, stackingAxis: "vertical", stillFrame: 24, motion: true,
    items: [
      { id: "caption", text: "The dot crosses the boundary near the middle", fontSize: 0.3, color: "#FFFFFF", anchor: () => [0, -3.05], align: "center", offset: [0, 0] },
      { id: "callout", text: "subject 0.4 m/s", fontSize: 0.3, color: "#83C167", anchor: (t) => [-6 + 3 * t, -3.0], align: "left", offset: [0.25, 0], leader: true },
      { id: "pointer", text: "pointer", fontSize: 0.3, color: "#FF8080", anchor: (t) => [-5 + 2.5 * t, -1.2], align: "left", offset: [0.2, 0.1], leader: true },
    ],
    decorate: (c) => {
      const panel = new Rectangle({ width: 4.4 * c.xScale, height: 2.0, color: "#888888" });
      panel.moveTo([2 * c.xScale, -1.2, 0]);
      (panel as any).name = "panel";
      c.scene.add(panel);
      return [panel];
    },
    events: [
      { at: 2, kind: "edit", label: "caption replaced by a longer sentence", apply: (c) => c.setText("caption", "Now the pointer has overtaken the subject and the panel") },
    ],
    manual: { caption: [0, 0.35], callout: [0, 0.6], pointer: [0, 0.5] },
  },
  {
    id: "impossible-layout",
    title: "Deliberately impossible layout",
    summary: "Five labels must fit a 3 x 1.2 safe region, which they cannot (their heights alone sum to more). Every strategy must report or retain, never invent.",
    duration: 1, fps: 15, safe: { x: -1.5, y: -0.6, width: 3, height: 1.2 }, gap: 0.05, stackingAxis: "vertical", stillFrame: 8, motion: false, impossible: true, fixedSafe: true,
    items: ["alpha", "beta", "gamma", "delta", "epsilon"].map((s, i): ItemSpec => ({
      id: s, text: s, fontSize: 0.5, color: ["#58C4DD", "#83C167", "#FF8080", "#FFFF00", "#C586C0"][i], anchor: () => [0, 0.05 * i], align: "center", offset: [0, 0],
    })),
    events: [],
    manual: { alpha: [0, 0.4], beta: [0, 0.2], gamma: [0, 0], delta: [0, -0.2], epsilon: [0, -0.4] },
  },
];

export const scenarioStrategies = (def: ScenarioDef): StrategyName[] => (def.reflow ? [...BASE_STRATEGIES, "reflow"] : BASE_STRATEGIES);

// --- running ----------------------------------------------------------------------------------------------------------

export interface FrameSample {
  frame: number;
  time: number;
  rects: Record<string, Rect>;
  centers: Record<string, { x: number; y: number }>;
  overlapPairs: number;
  clipped: number;
  clipOvershoot: number;
  leaderCrossings: number;
  fontPx: number;
  inEditWindow: boolean;
}

export interface SolveStats { calls: number; ms: number; failures: number; reasons: Record<string, number>; outcomes: Record<string, number>; /** The first diagnostic detail seen per failure reason (the solver's own words, truncated). */ details: Record<string, string> }

export interface RunResult {
  scenario: string;
  strategy: StrategyName;
  frames: FrameSample[];
  solve: SolveStats;
  /** Wall time of the whole run (scene construction, solving, measuring, painting), ms. Machine-specific. */
  wallMs: number;
  /** Highest heap use above the starting heap (Node only; null in a browser). Machine-specific. */
  peakHeapMB: number | null;
}

export interface RunEnv {
  /** The injected top-left solver (real constrain or the fake). */
  solve: TopLeftSolver;
  /** The frame shape the scenario is laid out for; default landscape. Authored x positions are scaled, fonts are not. */
  aspect?: Aspect;
  /** Called with the live mobjects after every frame (painting). */
  paint?: (mobjects: Mobject[], frame: number, info: { scenario: string; strategy: StrategyName }) => void;
  /** Add a small caption (the strategy name) to the painted frames. */
  tag?: boolean;
}

const timed = (solver: PlacementSolver, stats: SolveStats): PlacementSolver => {
  const wrapped: PlacementSolver = (problem) => {
    const t0 = performance.now();
    try { return solver(problem); } finally { stats.calls++; stats.ms += performance.now() - t0; }
  };
  wrapped.fingerprint = solver.fingerprint;
  return wrapped;
};

const segCross = (a: number[], b: number[], c: number[], d: number[]): boolean => {
  const o = (p: number[], q: number[], r: number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b) && o(a, b, c) !== 0 && o(a, b, d) !== 0;
};

/** The diagnostic detail of a failed result in words: the solver's own `solver-failed` reason first, then any structured detail (truncated). */
const failureDetail = (r: PlacementHookResult, names: Map<string, string>): string => {
  const x: any = r;
  const parts: string[] = [];
  const diags: any[] = Array.isArray(x.diagnostics) ? x.diagnostics : [];
  for (const d of diags) {
    if (d.severity !== "error") continue;
    const dt = d.detail === undefined ? "" : typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail);
    parts.push(`${d.solverReason ?? d.reason}${dt ? `: ${dt}` : ""}${d.message ? ` (${d.message})` : ""}`);
  }
  if (!parts.length && x.detail !== undefined) parts.push(typeof x.detail === "string" ? x.detail : JSON.stringify(x.detail));
  if (!parts.length && x.message) parts.push(String(x.message));
  // the solver's detail names objects by their run-specific ids (Text#291): say which scenario item each is, so the record is stable
  let out = [...new Set(parts)].join("; ");
  out = out.replace(/[A-Za-z]+#\d+/g, (m) => (names.has(m) ? `item:${names.get(m)}` : m));
  return out.length > 400 ? out.slice(0, 397) + "..." : out;
};

const heapUsed = (): number | null => (typeof process !== "undefined" && typeof process.memoryUsage === "function" ? process.memoryUsage().heapUsed : null);

export async function runScenario(def: ScenarioDef, strategy: StrategyName, env: RunEnv): Promise<RunResult> {
  const aspect: Aspect = env.aspect ?? "landscape";
  const xs = xScaleFor(def, aspect);
  const safe = safeFor(def, aspect);
  const stats: SolveStats = { calls: 0, ms: 0, failures: 0, reasons: {}, outcomes: {}, details: {} };
  // The recorded numbers and media were made with one frame per tick.
  const scene = new Scene({ fps: def.fps, frameRounding: "segment" });
  const items: ScenarioItem[] = [];
  const fixed: Mobject[] = [];
  const frames: FrameSample[] = [];
  const heapBase = heapUsed();
  let heapPeak = heapBase ?? 0;
  const editTimes = def.events.filter((e) => e.kind === "edit").map((e) => e.at);

  const build = (spec: ItemSpec, text: string): { mobject: Text; fontSize: number } => {
    let fontSize = strategy === "manual" && def.manualFontSize ? def.manualFontSize : spec.fontSize;
    if (strategy === "reflow" && def.reflow) {
      const r = reflowText({ text, config: { fontSize } }, { maxWidth: def.reflow.maxWidth - (safeFor(def, "landscape").width - safe.width), maxHeight: def.reflow.maxHeight, minFontSize: 0.25 }, [{ kind: "wrap" }, { kind: "shrink" }]);
      const rebuilt = buildReflowedText(r);
      if (rebuilt) { (rebuilt as any).name = spec.id; return { mobject: rebuilt as Text, fontSize: r.config.fontSize ?? fontSize }; }
    }
    const t = new Text(text, { fontSize, ...(spec.color ? { color: spec.color } : {}) });
    (t as any).name = spec.id;
    return { mobject: t, fontSize };
  };
  const scaled = (spec: ItemSpec): ItemSpec => (xs === 1 ? spec : { ...spec, anchor: (t) => { const a = spec.anchor(t); return [a[0] * xs, a[1]]; } });
  const nativePos = (it: ScenarioItem, t: number): [number, number] => {
    const [ax, ay] = it.spec.anchor(t);
    const [ox, oy] = it.spec.offset;
    return it.spec.align === "left" ? [ax + ox + it.mobject.getWidth() / 2, ay + oy] : [ax + ox, ay + oy];
  };
  const follow = (it: ScenarioItem): void => {
    it.mobject.addUpdater(() => { const p = nativePos(it, ctx.time()); it.mobject.moveTo([p[0], p[1], 0]); });
    const p = nativePos(it, ctx.time());
    it.mobject.moveTo([p[0], p[1], 0]);
  };
  const ctx: ScenarioCtx = {
    scene, strategy, def, aspect, xScale: xs, items, fixed,
    time: () => scene.time,
    addItem(authored) {
      const spec = scaled(authored);
      const b = build(spec, spec.text);
      const it: ScenarioItem = { spec, id: spec.id, text: spec.text, fontSize: b.fontSize, mobject: b.mobject };
      items.push(it);
      follow(it);
      if (spec.leader) {
        const col = spec.color ?? "#ffffff";
        it.dot = new Dot({ color: col, radius: 0.06 });
        it.leader = new Line([0, 0, 0], [0.5, 0, 0], { color: col, strokeWidth: 2 });
        it.dot.addUpdater(() => { const a = spec.anchor(ctx.time()); it.dot!.moveTo([a[0], a[1], 0]); });
        it.leader.addUpdater(() => {
          const a = spec.anchor(ctx.time());
          const r = rectOf(it.mobject);
          const end: [number, number] = [clamp(a[0], r.x, r.x + r.width), clamp(a[1], r.y, r.y + r.height)];
          if (Math.hypot(end[0] - a[0], end[1] - a[1]) > 1e-4) it.leader!.putStartAndEndOn([a[0], a[1], 0], [end[0], end[1], 0]);
        }, { stage: "after-placement" });
        scene.add(it.dot, it.leader);
      }
      scene.add(it.mobject);
    },
    removeItem(id) {
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) return;
      const it = items[i];
      scene.remove(it.mobject, ...(it.dot ? [it.dot] : []), ...(it.leader ? [it.leader] : []));
      items.splice(i, 1);
    },
    setText(id, text) {
      const it = items.find((x) => x.id === id);
      if (!it) return;
      scene.remove(it.mobject);
      const b = build(it.spec, text);
      it.mobject = b.mobject; it.text = text; it.fontSize = b.fontSize;
      follow(it);
      scene.add(it.mobject);
    },
  };

  // --- solvers
  let solver: PlacementSolver | null = null;
  if (strategy === "stacking") {
    const axis = def.stackingAxis;
    const s: PlacementSolver = (problem) => {
      const movable = problem.items.filter((i) => i.movable);
      const key = (i: (typeof movable)[number]) => (axis === "vertical" ? -(i.rect.y + i.rect.height / 2) : i.rect.x + i.rect.width / 2);
      const order = [...movable].sort((a, b) => key(a) - key(b)).map((i) => i.id);
      return stackingSolver({ axis, gap: def.gap, order })(problem);
    };
    s.fingerprint = JSON.stringify({ compareStacking: { axis, gap: def.gap } });
    solver = s;
  } else if (strategy === "constrained") {
    solver = adaptTopLeftSolver(env.solve, {
      fingerprint: `compare-${def.id}-constrained`,
      rules: (problem) => ({
        gap: def.gap,
        // each label wants to stay where it is authored (its native centre)
        anchors: Object.fromEntries(problem.items.filter((i) => i.movable).map((i) => [i.id, { x: i.rect.x + i.rect.width / 2, y: i.rect.y + i.rect.height / 2 }])),
      }),
    });
  } else if (strategy === "manual") {
    const s: PlacementSolver = (problem) => ({
      ok: true,
      placements: problem.items.filter((i) => i.movable).map((i) => {
        const [dx, dy] = def.manual[i.name] ?? [0, 0];
        return { id: i.id, rect: { ...i.rect, x: i.rect.x + dx, y: i.rect.y + dy } };
      }),
    });
    s.fingerprint = JSON.stringify({ compareManual: def.manual });
    solver = s;
  }
  if (solver) solver = timed(solver, stats);

  // --- frame sampling (the frame handler runs after placement, the after-placement updaters and every observer)
  let tag: Text | null = null;
  if (env.tag) {
    tag = new Text(strategy, { fontSize: 0.34, color: "#aaaaaa" });
    tag.moveTo([-6.2, 3.6, 0]);
    (tag as any).name = "tag";
  }
  const sample = (mobjects: Mobject[], frame: number): void => {
    const time = frame / def.fps;
    const rects: Record<string, Rect> = {};
    for (const it of items) rects[it.id] = rectOf(it.mobject);
    const obstacles = fixed.map(rectOf);
    const ids = Object.keys(rects);
    let overlapPairs = 0;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) if (overlapArea(rects[ids[i]], rects[ids[j]]) > 0) overlapPairs++;
      for (const o of obstacles) if (overlapArea(rects[ids[i]], o) > 0) overlapPairs++;
    }
    let clipped = 0, clipOvershoot = 0;
    const s = safe;
    for (const id of ids) {
      const r = rects[id];
      const o = Math.max(s.x - r.x, r.x + r.width - (s.x + s.width), s.y - r.y, r.y + r.height - (s.y + s.height), 0);
      if (o > 1e-6) { clipped++; clipOvershoot = Math.max(clipOvershoot, o); }
    }
    const segs = items.filter((it) => it.spec.leader).map((it) => {
      const a = it.spec.anchor(time); const r = rects[it.id];
      return [a, [clamp(a[0], r.x, r.x + r.width), clamp(a[1], r.y, r.y + r.height)]] as number[][];
    }).filter((sg) => Math.hypot(sg[1][0] - sg[0][0], sg[1][1] - sg[0][1]) > 1e-4);
    let leaderCrossings = 0;
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (segCross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) leaderCrossings++;
    frames.push({
      frame, time, rects,
      centers: Object.fromEntries(ids.map((id) => [id, center(rects[id])])),
      overlapPairs, clipped, clipOvershoot, leaderCrossings,
      fontPx: items.length ? Math.min(...items.map((i) => i.fontSize)) * PX_PER_UNIT : Infinity,
      inEditWindow: editTimes.some((e) => time >= e - 1e-9 && time < e + EDIT_WINDOW - 1e-9),
    });
    const h = heapUsed();
    if (h !== null) heapPeak = Math.max(heapPeak, h);
    env.paint?.(tag ? [...mobjects, tag] : mobjects, frame, { scenario: def.id, strategy });
  };
  scene.frameHandler = async (mobjects: Mobject[], frame: number) => { sample(mobjects, frame); };

  const t0 = performance.now();
  for (const spec of def.items) ctx.addItem(spec);
  fixed.push(...(def.decorate?.(ctx) ?? []));
  if (solver) {
    attachPlacementHook(scene, {
      targets: () => items.map((i) => i.mobject), fixed, solver, safeArea: safe, keepInFrame: false,
      onResult: (r: PlacementHookResult) => {
        stats.outcomes[r.outcome] = (stats.outcomes[r.outcome] ?? 0) + 1;
        if (!r.ok) {
          stats.failures++; const k = String((r as any).reason); stats.reasons[k] = (stats.reasons[k] ?? 0) + 1;
          if (!(k in stats.details)) stats.details[k] = failureDetail(r, new Map(items.map((i) => [mobjectId(i.mobject), i.id] as [string, string])));
        }
      },
    });
  }
  let at = 0;
  for (const ev of [...def.events].sort((a, b) => a.at - b.at)) {
    if (ev.at > at + 1e-9) { await scene.wait(ev.at - at); at = ev.at; }
    ev.apply(ctx);
  }
  if (def.duration > at + 1e-9) await scene.wait(def.duration - at);
  const wallMs = performance.now() - t0;

  return {
    scenario: def.id, strategy, frames, solve: stats, wallMs,
    peakHeapMB: heapBase === null ? null : Math.round((heapPeak - heapBase) / 1048576 * 10) / 10,
  };
}

// --- metrics ----------------------------------------------------------------------------------------------------------

export interface PhaseMetrics {
  frames: number;
  overlapFrames: number;
  maxOverlapPairs: number;
  meanOverlapPairs: number;
  clippedFrames: number;
  maxClipOvershoot: number;
  /** Smallest em height in pixels at 960x540. */
  minFontPx: number;
  legible: boolean;
  /** Mean over frames of the summed |centre - native centre| of ALL items in the frame (a total, not per label), scene units. */
  meanTotalDisplacement: number;
  maxTotalDisplacement: number;
  /** The same, divided by the number of items in each frame: how far one label moves on average, scene units. */
  meanLabelDisplacement: number;
  leaderCrossingFrames: number;
  maxLeaderCrossings: number;
  /** Mean per-frame movement beyond the native motion: sum over items of |step - native step| (jitter), scene units. */
  meanExtraMotion: number;
  /** Largest single-item, single-frame movement beyond the native motion (abruptness), scene units. */
  maxExtraStep: number;
}

export interface RunMetrics {
  overall: PhaseMetrics;
  steady: PhaseMetrics;
  edit: PhaseMetrics;
  /** Only the frames where native placement had no overlap and no clipping: what a strategy costs when nothing needed fixing. */
  nativeClean: PhaseMetrics;
  solve: { calls: number; failures: number; reasons: Record<string, number>; outcomes: Record<string, number>; details: Record<string, string> };
}

const round = (n: number, d = 4) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : n);

/** Summarise a run against the native run of the same scenario (same frames, same edits). */
export function summarize(run: RunResult, native: RunResult): RunMetrics {
  const phase = (pick: (f: FrameSample, k: number) => boolean): PhaseMetrics => {
    let n = 0, overlapFrames = 0, maxOv = 0, sumOv = 0, clippedFrames = 0, maxClip = 0, minPx = Infinity, sumDisp = 0, sumLabel = 0, maxDisp = 0, lcf = 0, maxLc = 0, sumExtra = 0, steps = 0, maxStep = 0;
    run.frames.forEach((f, k) => {
      if (!pick(f, k)) return;
      n++;
      if (f.overlapPairs > 0) overlapFrames++;
      maxOv = Math.max(maxOv, f.overlapPairs); sumOv += f.overlapPairs;
      if (f.clipped > 0) clippedFrames++;
      maxClip = Math.max(maxClip, f.clipOvershoot);
      minPx = Math.min(minPx, f.fontPx);
      if (f.leaderCrossings > 0) lcf++;
      maxLc = Math.max(maxLc, f.leaderCrossings);
      const nf = native.frames[k];
      let disp = 0, counted = 0;
      for (const id of Object.keys(f.centers)) {
        const nc = nf?.centers[id];
        if (nc) { disp += Math.abs(f.centers[id].x - nc.x) + Math.abs(f.centers[id].y - nc.y); counted++; }
      }
      sumLabel += counted ? disp / counted : 0;
      sumDisp += disp; maxDisp = Math.max(maxDisp, disp);
      const pf = run.frames[k - 1], pn = native.frames[k - 1];
      if (pf && pn && nf) {
        let extra = 0;
        for (const id of Object.keys(f.centers)) {
          const a = f.centers[id], b = pf.centers[id], c = nf.centers[id], d = pn.centers[id];
          if (!a || !b || !c || !d) continue;
          const e = Math.hypot((a.x - b.x) - (c.x - d.x), (a.y - b.y) - (c.y - d.y));
          extra += e; maxStep = Math.max(maxStep, e);
        }
        sumExtra += extra; steps++;
      }
    });
    return {
      frames: n, overlapFrames, maxOverlapPairs: maxOv, meanOverlapPairs: round(n ? sumOv / n : 0), clippedFrames, maxClipOvershoot: round(maxClip),
      minFontPx: Number.isFinite(minPx) ? round(minPx, 2) : 0, legible: minPx >= LEGIBLE_PX,
      meanTotalDisplacement: round(n ? sumDisp / n : 0), meanLabelDisplacement: round(n ? sumLabel / n : 0), maxTotalDisplacement: round(maxDisp), leaderCrossingFrames: lcf, maxLeaderCrossings: maxLc,
      meanExtraMotion: round(steps ? sumExtra / steps : 0), maxExtraStep: round(maxStep),
    };
  };
  return {
    overall: phase(() => true), steady: phase((f) => !f.inEditWindow), edit: phase((f) => f.inEditWindow),
    nativeClean: phase((_f, k) => !!native.frames[k] && native.frames[k].overlapPairs === 0 && native.frames[k].clipped === 0),
    solve: { calls: run.solve.calls, failures: run.solve.failures, reasons: run.solve.reasons, outcomes: run.solve.outcomes, details: run.solve.details },
  };
}

export interface ScenarioRun {
  scenario: string;
  runs: Partial<Record<StrategyName, RunResult>>;
  metrics: Partial<Record<StrategyName, RunMetrics>>;
}

/** Run every strategy of one scenario and summarise each against native. */
export async function runAllStrategies(def: ScenarioDef, env: RunEnv, strategies: StrategyName[] = scenarioStrategies(def)): Promise<ScenarioRun> {
  const runs: ScenarioRun["runs"] = {};
  const metrics: ScenarioRun["metrics"] = {};
  const native = await runScenario(def, "native", env);
  runs.native = native;
  for (const s of strategies) if (s !== "native") runs[s] = await runScenario(def, s, env);
  for (const s of strategies) metrics[s] = summarize(runs[s]!, native);
  return { scenario: def.id, runs, metrics };
}

// --- authoring cost ---------------------------------------------------------------------------------------------------

const SNIPPETS: Record<StrategyName, string[]> = {
  native: [],
  stacking: [
    'attachPlacementHook(scene, { targets: labels, safeArea, solver: stackingSolver({ axis, gap }) });',
  ],
  constrained: [
    'const solver = adaptTopLeftSolver(createTopLeftSolver(), { rules: { gap } });',
    'attachPlacementHook(scene, { targets: labels, safeArea, solver });',
  ],
  manual: [
    'const offsets = { /* one [dx, dy] per label, tuned by eye */ };',
    'labels.forEach((l) => l.shift(offsets[l.name]));',
  ],
  reflow: [
    'const r = reflowText({ text, config }, { maxWidth, maxHeight }, [{ kind: "wrap" }, { kind: "shrink" }]);',
    'const title = buildReflowedText(r);',
  ],
};

export interface AuthoringChange {
  /** Lines of code the author adds to a native scene to get this strategy (a canonical snippet, not a measurement of a real project). */
  lines: number;
  /** Numbers the author must choose and maintain by hand (manual offsets, a hand-picked font size). */
  handAuthoredNumbers: number;
  /** Does the author's work have to be redone when content changes (text, anchors, an edit)? */
  redoOnEdit: boolean;
  snippet: string[];
}

/** What a strategy asks of the author, against the native scene. Counted from the canonical snippets above. */
export function authoringChange(def: ScenarioDef, strategy: StrategyName): AuthoringChange {
  const snippet = SNIPPETS[strategy];
  const manualNumbers = strategy === "manual" ? Object.keys(def.manual).length * 2 + (def.manualFontSize ? 1 : 0) : 0;
  return { lines: snippet.length, handAuthoredNumbers: manualNumbers, redoOnEdit: strategy === "manual", snippet };
}
