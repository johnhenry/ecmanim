// Dashed strokes. The dash and gap lengths are kept as parts of the outline's
// length, so a dashed shape can be scaled, bent or morphed and keep its number
// of dashes, and no transform has to know about them.

import { bezier } from "./math/bezier.ts";

/** What `VMobject.setDash()` stores. Treat it as read-only: set another one instead of changing it. */
export interface StrokeDash {
  /** Dash, gap, dash, gap, ... as parts of the length of the whole outline. An even number of entries. */
  readonly pattern: readonly number[];
  /** Where in the pattern the outline starts, in the same measure. */
  readonly offset: number;
}

/** The most dashes one outline may have; more could not be told apart, and take long to draw. */
export const MAX_DASHES = 10_000;

// A dash and its gap, in pixels, have to be this long on average, and this part
// of the stroke's width. Finer ones are below what the picture can show.
const MIN_PERIOD = 0.5;
const MIN_PERIOD_PER_WIDTH = 0.01;

// Skia's time to draw dashes grows with their number times the stroke's width,
// where they are in the picture. A dash costs the pixels of its width (in a
// 1920x1080 picture) and DASH_COST more, wherever it is. With this much for all
// strokes of a frame, dashes add about half a second to it at worst.
const FRAME_BUDGET = 500_000;
const DASH_COST = 10;
const FULL_HD = Math.hypot(1920, 1080);

/** What is left of a frame's time for dashes. A renderer makes a new one for every frame. */
export interface DashBudget { left: number }
export const newDashBudget = (): DashBudget => ({ left: FRAME_BUDGET });

// The canvas keeps its numbers as 32-bit floats, and fails on larger ones.
const LARGEST_PIXEL = 3e38;

/** Length of all subpaths together, measured after `project`. `samples` straight pieces per curve; `count` can count a piece in part. */
export function outlineLength(
  subpaths: number[][][],
  samples = 16,
  project: (p: number[]) => number[] = (p) => p,
  count: (from: number[], to: number[], length: number) => number = (_from, _to, length) => length,
): number {
  let total = 0;
  for (const sp of subpaths) {
    let prev = sp.length ? project(sp[0]) : [];
    for (let i = 0; i + 3 < sp.length; i += 3) {
      for (let k = 1; k <= samples; k++) {
        const p = project(k === samples ? sp[i + 3] : bezier(sp[i], sp[i + 1], sp[i + 2], sp[i + 3], k / samples));
        total += count(prev, p, Math.hypot(p[0] - prev[0], p[1] - prev[1], (p[2] ?? 0) - (prev[2] ?? 0)));
        prev = p;
      }
    }
  }
  return total;
}

/** The part of the way from `a` to `b` that is inside the rectangle `[x0, y0, x1, y1]`, 0 to 1. */
function partInside(a: number[], b: number[], rect: readonly number[]): number {
  let from = 0, to = 1;
  for (const axis of [0, 1]) {
    const d = b[axis] - a[axis], low = rect[axis] - a[axis], high = rect[axis + 2] - a[axis];
    if (d === 0) {
      if (low > 0 || high < 0) return 0;
      continue;
    }
    from = Math.max(from, Math.min(low / d, high / d));
    to = Math.min(to, Math.max(low / d, high / d));
  }
  return Math.max(0, to - from);
}

/** Whether an SVG viewer would dash with these lengths: finite, none negative, not all 0. */
export function isDashPattern(lengths: readonly number[]): boolean {
  return lengths.length > 0 && lengths.every((v) => Number.isFinite(v) && v >= 0) && lengths.some((v) => v > 0);
}

/** `lengths` on an outline `total` long, or null for a solid line. An odd list is used twice over, as in SVG. */
export function makeStrokeDash(lengths: readonly number[], offset: number, total: number): StrokeDash | null {
  if (!(total > 0) || !isDashPattern(lengths)) return null;
  const even = lengths.length % 2 ? [...lengths, ...lengths] : [...lengths];
  const dash = { pattern: even.map((v) => v / total), offset: (Number.isFinite(offset) ? offset : 0) / total };
  return [dash.offset, ...dash.pattern].every(Number.isFinite) ? dash : null; // an outline of almost no length
}

const sumOf = (list: readonly number[]): number => list.reduce((sum, v) => sum + v, 0);

/** How many dashes an outline has. */
export function dashCount(dash: StrokeDash): number {
  const period = sumOf(dash.pattern);
  return period > 0 ? dash.pattern.length / 2 / period : Infinity;
}

/** Between two dashes of the same kind; between a dashed and a solid line, the first one until the end. */
export function lerpStrokeDash(a: StrokeDash | undefined, b: StrokeDash | undefined, alpha: number): StrokeDash | undefined {
  if (!a || !b || a.pattern.length !== b.pattern.length) return alpha < 1 ? a : b;
  const mix = (x: number, y: number): number => x + (y - x) * alpha;
  return { pattern: a.pattern.map((v, i) => mix(v, b.pattern[i])), offset: mix(a.offset, b.offset) };
}

/**
 * The same dashes on an outline of length 1, written with small numbers: the
 * offset within the pattern, and no dash or gap much longer than the outline.
 * Null when the pattern is too long to add up.
 */
function withinOutline(dash: StrokeDash): StrokeDash | null {
  const period = sumOf(dash.pattern);
  if (!Number.isFinite(period) || !Number.isFinite(dash.offset)) return null;
  let offset = dash.offset % period;
  if (offset < 0) offset += period;
  if (!dash.pattern.some((v) => v > 1)) return { pattern: dash.pattern, offset };
  // The pattern is longer than the outline, which so meets every dash and gap
  // once. Only the one it starts in can be met twice: its rest first, and its
  // beginning at the end.
  const pattern: number[] = [];
  let at = 0, sum = 0, start = -1;
  for (const v of dash.pattern) {
    if (start < 0 && offset < at + v) {
      const before = Math.min(offset - at, 1);
      start = sum + before;
      pattern.push(before + Math.min(at + v - offset, 1));
    } else pattern.push(Math.min(v, 1));
    at += v;
    sum += pattern[pattern.length - 1];
  }
  return { pattern, offset: Math.max(start, 0) };
}

/** How much of the line the dashes cover, 0 to 1, with the caps of a stroke `width` wide. `period` and `width` are in pixels. */
function coverage(dash: StrokeDash, period: number, width: number, cap: string): number {
  const list = dash.pattern, all = sumOf(list);
  const ends = cap === "butt" ? 0 : ((width * (cap === "round" ? Math.PI / 4 : 1)) / period) * (all / (list.length / 2));
  let covered = 0;
  for (let i = 0; i < list.length; i += 2) covered += Math.min(list[i] + ends, list[i] + list[i + 1]);
  const share = covered / all;
  return share >= 0 && share <= 1 ? share : 1;
}

/** Where and how a stroke is drawn, for `dashInPixels`. */
export interface DashView {
  /** From the scene to pixels. */
  project(p: number[]): number[];
  /** Size of the picture. */
  width: number;
  height: number;
  /** Size of what is drawn on, when that is not the whole picture. */
  canvas?: { width: number; height: number };
  /** What this frame has left for dashes; lowered by what this stroke takes. */
  budget: DashBudget;
}

/**
 * The dash of `mob` in pixels, for a stroke `width` pixels wide that starts at
 * `start` (0 to 1, by curves) of the outline. Null for a solid line. Dashes
 * that are too fine to be seen, or that take too long to draw, are a solid line
 * too: `{ share }`, to be drawn that much fainter, as what they cover on average.
 */
export function dashInPixels(
  mob: { strokeDash?: StrokeDash; lineCap?: string; _straightPath?: boolean; getSubpaths(): number[][][] },
  view: DashView,
  width: number,
  start = 0,
): { lengths: number[]; offset: number } | { share: number } | null {
  const dash = mob.strokeDash;
  if (!dash) return null;
  const project = (p: number[]): number[] => view.project(p);
  const subpaths = mob.getSubpaths(), samples = mob._straightPath ? 1 : 16;
  const { width: w, height: h } = view.canvas ?? view, edge = width / 2;
  const area = [-edge, -edge, w + edge, h + edge];
  let inside = 0;
  const total = outlineLength(subpaths, samples, project, (a, b, length) => {
    inside += length * partInside(a, b, area);
    return length;
  });
  if (!(total > 0 && total < LARGEST_PIXEL)) return null;
  const period = (2 * sumOf(dash.pattern) * total) / dash.pattern.length, count = dashCount(dash);
  const faint = { share: coverage(dash, period, width, mob.lineCap ?? "round") };
  if (!(count <= MAX_DASHES && period >= Math.max(MIN_PERIOD, MIN_PERIOD_PER_WIDTH * width))) return faint;
  const cost = count * (DASH_COST + (inside / total) * Math.min(FULL_HD, (width * FULL_HD) / Math.hypot(view.width, view.height)));
  if (!(cost <= view.budget.left)) return faint;
  view.budget.left -= cost;
  let skipped = 0;
  if (start > 0 && subpaths.length === 1) {
    // The dashes stay where they are when the start of the stroke moves on. With
    // several subpaths one offset cannot do that, and they move with it.
    const at = Math.min(1, start) * Math.floor((subpaths[0].length - 1) / 3);
    const whole = Math.floor(at);
    skipped = outlineLength([subpaths[0].slice(0, 3 * whole + 1)], samples, project);
    const [a, b, c, d] = subpaths[0].slice(3 * whole, 3 * whole + 4);
    let prev = project(a);
    for (let k = 1; d && at > whole && k <= 16; k++) {
      const p = project(bezier(a, b, c, d, ((at - whole) * k) / 16));
      skipped += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      prev = p;
    }
  }
  const near = withinOutline({ pattern: dash.pattern, offset: dash.offset + skipped / total });
  if (!near) return null;
  const lengths = near.pattern.map((v) => v * total);
  return sumOf(lengths) < LARGEST_PIXEL ? { lengths, offset: near.offset * total } : null;
}

/** The miter limit to draw with; undefined for the renderer's own. A limit below 1 means nothing. */
export function drawnMiterLimit(mob: { miterLimit?: number }): number | undefined {
  const limit = mob.miterLimit;
  return limit !== undefined && limit >= 1 && limit < LARGEST_PIXEL ? limit : undefined;
}

/**
 * @internal Whether a stroke needs its subpaths closed where they come back to
 * their start, so that this corner is drawn like the others. Round caps and
 * joins look the same without it, and what is only partly drawn stays open.
 */
export function closesCorners(mob: { lineCap?: string; lineJoin?: string }, proportion: number, startProportion: number): boolean {
  return proportion >= 1 && startProportion <= 0 && ((mob.lineCap ?? "round") !== "round" || (mob.lineJoin ?? "round") !== "round");
}

/**
 * @internal Whether subpath `i` of `count` is a closed one. Shapes read from a
 * file say so themselves (`_closed`); of others, one that ends where it began is.
 */
export function comesBack(mob: { _closed?: readonly boolean[] }, subpath: number[][], i: number, count: number): boolean {
  const said = mob._closed?.length === count ? mob._closed[i] : undefined;
  const a = subpath[0], b = subpath[subpath.length - 1];
  return (said ?? subpath.length > 4) && Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)) < 1e-9;
}
