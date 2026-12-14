// Reflow of measured text inside an explicit readability budget (#205, epic #200).
//
// A title wider than the frame cannot be repaired by moving it. `reflowText`
// tries an AUTHOR-ORDERED list of strategies, remeasuring after each, and
// reports which one it selected and what was lost. It separates measurement
// (build a candidate `Text`, `measureText` it) from arrangement (the choice of
// configuration), never mutates its source, and is a pure function of source,
// budget and strategies: calling it again with more room returns the authored
// text, so the original is always restorable.
//
// Nothing happens unless the author lists it: no silent shrinking or
// truncation. Tracking is not a `Text` feature, so a `tracking` step reports
// `unsupported` instead of pretending.
//
// The budget is fitted against the INK of the text (the painted glyph
// outlines), not the collision footprint placement uses: a readability budget
// is about glyphs. See docs/measurement.md ("Ink or footprint").

import { Text } from "../mobject/text/Text.ts";
import type { TextConfig } from "../mobject/text/Text.ts";
import type { FailureCategory } from "./geometry.ts";
import { categoryOf, freezeDeep, rectValue, unionRects } from "./geometry.ts";
import { measureText } from "./text_metrics.ts";

/** Authored content, kept apart from any arrangement of it. */
export interface ReflowSource {
  text: string;
  /** Style passed to `Text` (font size default 0.7 and line spacing default 1.2, as in `Text`). `width` here is the authored wrap width. */
  config?: TextConfig;
  /** Optional content may be hidden by a `hide` step; mandatory content never is. */
  optional?: boolean;
}

/** The readability budget, in world units of the measured text. */
export interface ReflowBudget {
  maxWidth: number;
  maxHeight?: number;
  /** Smallest readable font size; `shrink` never goes below it. */
  minFontSize?: number;
}

export type ReflowStrategy =
  /** Wrap at `width` (default: the budget width). */
  | { kind: "wrap"; width?: number }
  /** Tighten line spacing down to `min` (default 1) in `step`s (default 0.1). */
  | { kind: "line-spacing"; min?: number; step?: number }
  /** `Text` has no tracking: always reported as unsupported. */
  | { kind: "tracking" }
  /** Let the container grow up to these limits; reports the size needed. */
  | { kind: "grow"; maxWidth?: number; maxHeight?: number }
  /** Shrink the font by `factor` (default 0.9) per step, never below `minFontSize` (default: the budget's; one of the two is required, there is no implicit floor). */
  | { kind: "shrink"; minFontSize?: number; factor?: number }
  /** Cut the content at a word (or grapheme) boundary and add an ellipsis. */
  | { kind: "ellipsize"; maxLines?: number }
  /** Hide the content, only if the source is `optional`. */
  | { kind: "hide" }
  /** Give up explicitly; nothing after it runs. */
  | { kind: "reject" };

export interface ReflowOptions {
  /** Upper bound on measurements. Default 60. */
  maxIterations?: number;
}

export interface ReflowMeasure {
  width: number;
  height: number;
  lineCount: number;
  /** The measurement is an estimate (no vector font, missing glyphs, ...). */
  provisional: boolean;
}

export interface ReflowStep {
  /** Index into the strategy list, or -1 for the authored attempt. */
  index: number;
  strategy: ReflowStrategy["kind"] | "authored";
  applied: boolean;
  fits: boolean | null;
  measured: ReflowMeasure | null;
  /** What this attempt tried (`fontSize`, `lineSpacing`, `width`, `chars`). */
  params: Record<string, number | string | boolean | null>;
  /** False when the attempt changed nothing measurable relative to the previous one. */
  progress?: boolean;
  /** Why the step was not applied or did not run: `unsupported`, `not-optional`, `cycle`, `at-limit`, `no-fit`. */
  reason?: string;
}

export interface ReflowLoss {
  /** Content was cut. */
  truncated: boolean;
  removedChars: number;
  removedText: string;
  /** The authored font size when it was reduced, else null. */
  shrunkFrom: number | null;
  /** The content is not shown at all. */
  hidden: boolean;
}

/** The fields every result has. */
export interface ReflowBody {
  version: 1;
  /** The strategy that made it fit; null when authored or failed. */
  selected: { kind: ReflowStrategy["kind"]; index: number } | null;
  stopped: "fit" | "exhausted" | "iteration-limit" | "cycle" | "no-progress";
  /** The authored content, untouched. */
  original: { text: string; config: TextConfig; optional: boolean };
  /** The content to display (differs from the original when ellipsized, or when CJK text was given explicit line breaks). */
  text: string;
  /** The effective configuration (the authored one on failure). */
  config: TextConfig & { fontSize: number; lineSpacing: number };
  hidden: boolean;
  /** Final (or, on failure, authored) measurement. */
  measured: ReflowMeasure | null;
  /** Size the container must grow to, when the `grow` step was selected. */
  container: { width: number; height: number } | null;
  loss: ReflowLoss;
  steps: ReflowStep[];
  iterations: number;
  budget: ReflowBudget;
}

export type ReflowFailureReason = "no-strategy-fit" | "rejected" | "iteration-limit" | "invalid-budget" | "min-font-size-required";

/**
 * A result is a discriminated union on `ok`: success is `authored` (fit as
 * written), `adjusted` or `hidden`; failure is `rejected` with the `reason` and
 * `category` of the shared failure contract (docs/measurement.md).
 */
export type ReflowResult = ReflowBody & (
  | { ok: true; outcome: "authored" | "adjusted" | "hidden" }
  | { ok: false; outcome: "rejected"; reason: ReflowFailureReason; category: FailureCategory; detail?: unknown; message?: string }
);

type ReflowVariant = ReflowResult extends infer R ? R extends ReflowBody & infer V ? V : never : never;

interface State { content: string; fontSize: number; lineSpacing: number; width: number | undefined }

const EPS = 1e-9;
const DEFAULT_FONT_SIZE = 0.7;
const DEFAULT_LINE_SPACING = 1.2;

function graphemes(s: string): string[] {
  const Seg = (Intl as any).Segmenter;
  return Seg ? Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), (x: any) => x.segment) : Array.from(s);
}

const CJK = /[\u2E80-\u9FFF\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[\u{20000}-\u{2FFFF}]/u;
const isCjk = (g: string) => CJK.test(g);

/**
 * Break each paragraph into lines of at most `perLine` characters at break
 * opportunities: whitespace, or either side of a CJK character. No kinsoku
 * rules (closing punctuation can begin a line).
 */
function breakLines(content: string, perLine: number): string {
  return content.split("\n").map((par) => {
    const gs = graphemes(par);
    const lines: string[] = [];
    let start = 0;
    while (gs.length - start > perLine) {
      let cut = start + perLine;
      let k = cut;
      while (k > start + 1 && !(/\s/.test(gs[k - 1]) || /\s/.test(gs[k]) || isCjk(gs[k - 1]) || isCjk(gs[k]))) k--;
      if (k <= start + 1) k = cut;
      lines.push(gs.slice(start, k).join("").replace(/\s+$/, ""));
      start = k;
      while (start < gs.length && /\s/.test(gs[start])) start++;
      cut = start;
    }
    lines.push(gs.slice(start).join(""));
    return lines.join("\n");
  }).join("\n");
}

/** Build the candidate `Text` for a state (the measurement and the displayed text use the same function). */
function build(base: TextConfig, st: State): Text {
  const { width: _w, ...rest } = base;
  return new Text(st.content, { ...rest, fontSize: st.fontSize, lineSpacing: st.lineSpacing, ...(st.width != null ? { width: st.width } : {}) });
}

function measureState(base: TextConfig, st: State): ReflowMeasure {
  const t = build(base, st);
  const m = measureText(t);
  const ink = rectValue(m.ink as any);
  const box = ink ?? rectValue(m.layout as any) ?? unionRects([]);
  return { width: box ? box.width : 0, height: box ? box.height : 0, lineCount: m.lineCount, provisional: m.provisional };
}

const key = (s: State) => `${s.content}\u0000${s.fontSize}\u0000${s.lineSpacing}\u0000${s.width ?? ""}`;
const same = (a: ReflowMeasure | null, b: ReflowMeasure | null) =>
  !!a && !!b && Math.abs(a.width - b.width) < 1e-6 && Math.abs(a.height - b.height) < 1e-6 && a.lineCount === b.lineCount;

/**
 * Try the strategies in order, cumulatively, remeasuring after each attempt,
 * until the text fits the budget. Pure and bounded; see the module comment.
 */
export function reflowText(source: ReflowSource, budget: ReflowBudget, strategies: ReadonlyArray<ReflowStrategy>, opts: ReflowOptions = {}): ReflowResult {
  const maxIter = opts.maxIterations ?? 60;
  const posFinite = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  const baseConfig: TextConfig = { ...(source.config ?? {}) };
  const authored: State = {
    content: source.text,
    fontSize: baseConfig.fontSize ?? DEFAULT_FONT_SIZE,
    lineSpacing: baseConfig.lineSpacing ?? DEFAULT_LINE_SPACING,
    width: baseConfig.width,
  };
  const steps: ReflowStep[] = [];
  const visited = new Set<string>();
  const measuredByKey = new Map<string, ReflowMeasure>();
  let iterations = 0;
  let limitHit = false;
  let cur: State = { ...authored };
  let curMeasure: ReflowMeasure | null = null;

  const fits = (m: ReflowMeasure, maxW = budget.maxWidth, maxH = budget.maxHeight) =>
    m.width <= maxW + EPS && (maxH == null || m.height <= maxH + EPS);

  /** Measure a candidate; null when the iteration bound or a cycle stops it. */
  const attempt = (index: number, strategy: ReflowStep["strategy"], st: State, params: ReflowStep["params"], limits?: { w?: number; h?: number }): { m: ReflowMeasure; fit: boolean } | null => {
    const k = key(st);
    if (visited.has(k)) {
      steps.push({ index, strategy, applied: false, fits: null, measured: null, params, progress: false, reason: "cycle" });
      return null;
    }
    if (iterations >= maxIter) { limitHit = true; return null; }
    iterations++;
    visited.add(k);
    const m = measureState(baseConfig, st);
    measuredByKey.set(k, m);
    const fit = fits(m, limits?.w, limits?.h);
    steps.push({ index, strategy, applied: true, fits: fit, measured: m, params, progress: !same(m, curMeasure) });
    return { m, fit };
  };

  const finish = (r: Omit<ReflowBody, "version" | "original" | "budget" | "steps" | "iterations"> & ReflowVariant): ReflowResult =>
    freezeDeep({
      version: 1 as const,
      original: { text: source.text, config: { ...baseConfig }, optional: !!source.optional },
      budget: { ...budget }, steps, iterations, ...r,
    }) as ReflowResult;
  const loss = (st: State, hidden = false): ReflowLoss => {
    const removed = st.content === authored.content || hidden ? "" : /…$/.test(st.content) && authored.content.startsWith(st.content.replace(/…$/, "")) ? authored.content.slice(st.content.replace(/…$/, "").length) : "";
    return {
      // Inserted line breaks (CJK wrapping) are arrangement, not loss.
      truncated: !hidden && st.content.replace(/\s+/g, "") !== authored.content.replace(/\s+/g, ""),
      removedChars: Array.from(removed).length,
      removedText: removed,
      shrunkFrom: st.fontSize < authored.fontSize - EPS ? authored.fontSize : null,
      hidden,
    };
  };
  const cfgOf = (st: State) => ({ ...baseConfig, fontSize: st.fontSize, lineSpacing: st.lineSpacing, ...(st.width != null ? { width: st.width } : {}) });
  const success = (st: State, m: ReflowMeasure | null, kind: ReflowStrategy["kind"] | null, index: number, extra: { container?: { width: number; height: number } | null } = {}): ReflowResult =>
    finish({
      ok: true, outcome: kind ? "adjusted" : "authored", selected: kind ? { kind, index } : null, stopped: "fit",
      text: st.content, config: cfgOf(st), hidden: false, measured: m, container: extra.container ?? null, loss: loss(st),
    });

  // Author errors are loud: a bad budget, or a shrink with no explicit floor, is rejected before anything is measured.
  const invalid = (reason: "invalid-budget" | "min-font-size-required", message: string): ReflowResult => finish({
    ok: false, outcome: "rejected", selected: null, reason, category: categoryOf(reason), message, stopped: "exhausted",
    text: source.text, config: cfgOf(authored), hidden: false, measured: null, container: null, loss: loss(authored),
  });
  if (!posFinite(budget.maxWidth) || (budget.maxHeight != null && !posFinite(budget.maxHeight)) || (budget.minFontSize != null && !posFinite(budget.minFontSize))) {
    return invalid("invalid-budget", "maxWidth, maxHeight and minFontSize must be positive finite numbers");
  }

  // 0. As authored.
  const first = attempt(-1, "authored", cur, { fontSize: cur.fontSize, lineSpacing: cur.lineSpacing, width: cur.width ?? null });
  if (first) {
    curMeasure = first.m;
    if (first.fit) return success(cur, first.m, null, -1);
  }
  const authoredMeasure = curMeasure;
  const fail = (reason: string, stoppedHint?: ReflowResult["stopped"]): ReflowResult => {
    const wrapish = steps.filter((s) => s.applied && s.index >= 0);
    const stopped = limitHit ? "iteration-limit" : stoppedHint ?? (wrapish.length > 0 && wrapish.every((s) => s.progress === false) ? "no-progress"
      : steps.length > 0 && steps[steps.length - 1].reason === "cycle" ? "cycle" : "exhausted");
    const why = (limitHit ? "iteration-limit" : reason) as ReflowFailureReason;
    return finish({
      ok: false, outcome: "rejected", selected: null, reason: why, category: categoryOf(why), stopped,
      text: source.text, config: cfgOf(authored), hidden: false, measured: authoredMeasure, container: null, loss: loss(authored),
    });
  };

  for (let i = 0; i < strategies.length; i++) {
    const s = strategies[i];
    if (limitHit) break;
    switch (s.kind) {
      case "wrap": {
        const next = { ...cur, width: s.width ?? budget.maxWidth };
        const lim = next.width ?? budget.maxWidth;
        let r = attempt(i, "wrap", next, { width: next.width ?? null, fontSize: next.fontSize });
        if (r) { cur = next; if (r.fit) return success(cur, r.m, "wrap", i); curMeasure = r.m; }
        // `Text` breaks lines at spaces only. CJK text has break opportunities between characters, so
        // when the wrap above left a line too wide, insert explicit line breaks (the original is untouched).
        if (r && r.m.width > lim + EPS && CJK.test(cur.content)) {
          // Average advance per character from the authored, unwrapped line (the wrapped width above only measures a run).
          const longestAuthored = Math.max(...authored.content.split("\n").map((l) => graphemes(l).length), 1);
          const avg = (authoredMeasure ? authoredMeasure.width : r.m.width) / longestAuthored;
          let perLine = Math.max(1, Math.floor(lim / Math.max(avg, 1e-6)));
          while (perLine >= 1 && !limitHit) {
            const st = { ...cur, content: breakLines(cur.content, perLine) };
            const rr = attempt(i, "wrap", st, { width: st.width ?? null, chars: perLine, fontSize: st.fontSize });
            if (!rr) { perLine--; continue; }
            r = rr; cur = st; curMeasure = rr.m;
            if (rr.fit) return success(cur, rr.m, "wrap", i);
            if (rr.m.width <= lim + EPS) break; // wide enough now; the height is for the next strategy
            perLine--;
          }
        }
        break;
      }
      case "line-spacing": {
        const min = s.min ?? 1, step = s.step ?? 0.1;
        let ls = cur.lineSpacing;
        if (ls <= min + EPS) { steps.push({ index: i, strategy: "line-spacing", applied: false, fits: null, measured: null, params: { lineSpacing: ls }, reason: "at-limit" }); break; }
        while (ls > min + EPS && !limitHit) {
          ls = Math.max(min, ls - step);
          const next = { ...cur, lineSpacing: +ls.toFixed(6) };
          const r = attempt(i, "line-spacing", next, { lineSpacing: next.lineSpacing });
          if (!r) break;
          cur = next; curMeasure = r.m;
          if (r.fit) return success(cur, r.m, "line-spacing", i);
        }
        break;
      }
      case "tracking":
        steps.push({ index: i, strategy: "tracking", applied: false, fits: null, measured: null, params: {}, reason: "unsupported" });
        break;
      case "grow": {
        const gw = s.maxWidth ?? budget.maxWidth, gh = s.maxHeight ?? budget.maxHeight;
        // Growing the container needs no new measurement: it re-judges the current state against the grown limits.
        const m = curMeasure;
        if (!m) { steps.push({ index: i, strategy: "grow", applied: false, fits: null, measured: null, params: {}, reason: "no-measurement" }); break; }
        const fit = fits(m, gw, gh);
        steps.push({ index: i, strategy: "grow", applied: true, fits: fit, measured: m, params: { maxWidth: gw, maxHeight: gh ?? null }, progress: false, ...(fit ? {} : { reason: "no-fit" }) });
        if (fit) return success(cur, m, "grow", i, { container: { width: m.width, height: m.height } });
        break;
      }
      case "shrink": {
        // No implicit floor: a readable minimum is the author's decision (#205).
        if (s.minFontSize == null && budget.minFontSize == null) {
          return invalid("min-font-size-required", "a shrink step needs an explicit minimum readable size: set minFontSize on the step or on the budget");
        }
        const floor = (s.minFontSize ?? budget.minFontSize)!;
        const factor = s.factor ?? 0.9;
        if (cur.fontSize <= floor + EPS) { steps.push({ index: i, strategy: "shrink", applied: false, fits: null, measured: null, params: { fontSize: cur.fontSize }, reason: "at-limit" }); break; }
        let size = cur.fontSize;
        while (size > floor + EPS && !limitHit) {
          size = Math.max(floor, size * factor);
          const next = { ...cur, fontSize: +size.toFixed(6) };
          const r = attempt(i, "shrink", next, { fontSize: next.fontSize, width: next.width ?? null });
          if (!r) break;
          cur = next; curMeasure = r.m;
          if (r.fit) return success(cur, r.m, "shrink", i);
        }
        break;
      }
      case "ellipsize": {
        const base = cur.content;
        const gs = graphemes(base);
        const candidate = (k: number): State => {
          let head = gs.slice(0, k).join("");
          const cut = head.search(/\s\S*$/);
          if (k < gs.length && cut > 0 && /\s/.test(head)) head = head.slice(0, cut);
          return { ...cur, content: head.replace(/\s+$/, "") + "…" };
        };
        const okFit = (r: { m: ReflowMeasure; fit: boolean } | null) => !!r && r.fit && (s.maxLines == null || r.m.lineCount <= s.maxLines);
        let lo = 0, hi = gs.length - 1, best: { st: State; m: ReflowMeasure } | null = null;
        while (lo <= hi && !limitHit) {
          const mid = (lo + hi) >> 1;
          const st = candidate(mid);
          // Different lengths often give the same cut (the cut backs up to a word boundary). A repeated
          // candidate is judged by its remembered measurement; it is never assumed to fit.
          const seen = measuredByKey.get(key(st));
          let r: { m: ReflowMeasure; fit: boolean } | null;
          if (seen) r = { m: seen, fit: fits(seen) };
          else r = attempt(i, "ellipsize", st, { chars: mid, fontSize: st.fontSize });
          if (!r) { if (limitHit) break; hi = mid - 1; continue; }
          if (okFit(r)) { best = { st, m: r.m }; lo = mid + 1; } else hi = mid - 1;
        }
        if (best) { cur = best.st; return success(cur, best.m, "ellipsize", i); }
        break;
      }
      case "hide": {
        if (!source.optional) { steps.push({ index: i, strategy: "hide", applied: false, fits: null, measured: null, params: {}, reason: "not-optional" }); break; }
        steps.push({ index: i, strategy: "hide", applied: true, fits: true, measured: null, params: {} });
        return finish({
          ok: true, outcome: "hidden", selected: { kind: "hide", index: i }, stopped: "fit",
          text: source.text, config: cfgOf(authored), hidden: true, measured: null, container: null, loss: loss(authored, true),
        });
      }
      case "reject":
        steps.push({ index: i, strategy: "reject", applied: true, fits: false, measured: null, params: {} });
        return fail("rejected", "exhausted");
    }
  }
  return fail("no-strategy-fit");
}

/**
 * Build the `Text` a result describes (null when hidden). For a failed result
 * this is the authored text, so the caller decides what to do with it.
 */
export function buildReflowedText(result: ReflowResult, opts: { point?: number[] } = {}): Text | null {
  if (result.hidden) return null;
  const cfg = { ...result.config, ...(opts.point ? { point: opts.point } : {}) } as TextConfig;
  return new Text(result.text, cfg);
}
