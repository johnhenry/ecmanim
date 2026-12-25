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
export const MAX_DASHES = 100_000;

/** Length of all subpaths together, measured after `project`. `samples` straight pieces per curve. */
export function outlineLength(
  subpaths: number[][][],
  samples = 16,
  project: (p: number[]) => number[] = (p) => p,
): number {
  let total = 0;
  for (const sp of subpaths) {
    let prev = sp.length ? project(sp[0]) : [];
    for (let i = 0; i + 3 < sp.length; i += 3) {
      for (let k = 1; k <= samples; k++) {
        const p = project(k === samples ? sp[i + 3] : bezier(sp[i], sp[i + 1], sp[i + 2], sp[i + 3], k / samples));
        total += Math.hypot(p[0] - prev[0], p[1] - prev[1], (p[2] ?? 0) - (prev[2] ?? 0));
        prev = p;
      }
    }
  }
  return total;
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

/** How many dashes an outline has. */
export function dashCount(dash: StrokeDash): number {
  const period = dash.pattern.reduce((sum, v) => sum + v, 0);
  return period > 0 ? dash.pattern.length / 2 / period : Infinity;
}

/** Between two dashes of the same kind; between a dashed and a solid line, the first one until the end. */
export function lerpStrokeDash(a: StrokeDash | undefined, b: StrokeDash | undefined, alpha: number): StrokeDash | undefined {
  if (!a || !b || a.pattern.length !== b.pattern.length) return alpha < 1 ? a : b;
  const mix = (x: number, y: number): number => x + (y - x) * alpha;
  return { pattern: a.pattern.map((v, i) => mix(v, b.pattern[i])), offset: mix(a.offset, b.offset) };
}

/**
 * The dash of `mob` in pixels, for a stroke that starts at `start` (0 to 1, by
 * curves) of the outline. Null for a solid line.
 */
export function dashInPixels(
  mob: { strokeDash?: StrokeDash; _straightPath?: boolean; getSubpaths(): number[][][] },
  project: (p: number[]) => number[],
  start = 0,
): { lengths: number[]; offset: number } | null {
  const dash = mob.strokeDash;
  if (!dash || !(dashCount(dash) <= MAX_DASHES)) return null;
  const subpaths = mob.getSubpaths(), samples = mob._straightPath ? 1 : 16;
  const total = outlineLength(subpaths, samples, project);
  if (!(total > 0)) return null;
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
  return { lengths: dash.pattern.map((v) => v * total), offset: dash.offset * total + skipped };
}
