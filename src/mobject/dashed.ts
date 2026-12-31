// Mobjects made of pieces of another mobject's outline: DashedVMobject and
// CurvesAsSubmobjects. Mirrors ManimCommunity's
// manim/mobject/types/vectorized_mobject.py.

import { VMobject, VGroup } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { bezier, partialBezier } from "../core/math/bezier.ts";
import * as V from "../core/math/vector.ts";

/** One cubic, and whether it carries on from the end of the one before. */
interface Curve { points: number[][]; joined: boolean }

function curvesOf(vmobject: VMobject): Curve[] {
  const out: Curve[] = [];
  for (const sp of vmobject.getSubpaths()) {
    for (let i = 0; i + 3 < sp.length; i += 3) out.push({ points: sp.slice(i, i + 4), joined: i > 0 });
  }
  return out;
}

// Straight pieces per curve that its length is summed from. CE takes 9; with
// that few a dash on a strongly bent curve is visibly off.
const SAMPLES = 32;

/** Maps a proportion of the length to a position in 0..curves.length. */
function byLength(curves: Curve[]): (alpha: number) => number {
  const sums = [0];
  for (const { points: [a, b, c, d] } of curves) {
    let prev: number[] = a;
    for (let k = 1; k <= SAMPLES; k++) {
      const p = bezier(a, b, c, d, k / SAMPLES);
      sums.push(sums[sums.length - 1] + V.distance(prev, p));
      prev = p;
    }
  }
  const total = sums[sums.length - 1];
  return (alpha) => {
    const target = alpha * total;
    let lo = 0, hi = sums.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (sums[mid] <= target) lo = mid; else hi = mid;
    }
    const piece = sums[hi] - sums[lo];
    return (lo + (piece > 0 ? Math.min(1, Math.max(0, (target - sums[lo]) / piece)) : 0)) / SAMPLES;
  };
}

/** Append the outline from position `from` to `to` (in curves) to `target`. */
function appendPiece(target: VMobject, curves: Curve[], from: number, to: number): void {
  let first = true;
  for (let i = Math.max(0, Math.floor(from)); i < curves.length && i < to; i++) {
    const [a, b, c, d] = curves[i].points;
    const t0 = Math.max(0, from - i), t1 = Math.min(1, to - i);
    if (t1 - t0 < 1e-9) continue;
    const piece = t0 > 0 || t1 < 1 ? partialBezier(a, b, c, d, t0, t1) : curves[i].points;
    const last = target.points[target.points.length - 1];
    // A new subpath only where the outline itself has a break.
    const carriesOn = last !== undefined && (first || curves[i].joined) && V.distance(last, piece[0]) < 1e-9;
    if (carriesOn) target.appendBezierPoints(piece.slice(1), false);
    else target.appendBezierPoints(piece);
    first = false;
  }
}

export interface DashedVMobjectConfig extends VMobjectConfig {
  /** How many dashes, at most 10,000. Default 15. */
  numDashes?: number;
  /** How much of the outline is drawn, 0 to 1. Default 0.5. */
  dashedRatio?: number;
  /** Move the dashes along the outline; 1 is one dash and the gap after it. Default 0. */
  dashOffset?: number;
  /**
   * Default true: the dashes are equally long. False: they cover equal parts of
   * the outline's parameter, so a long curve has longer dashes than a short one.
   */
  equalLengths?: boolean;
}

// Each dash is a mobject; 100,000 take seconds to build, and an endless number never ends.
const MAX_DASHED_PIECES = 10_000;

/**
 * Any outline as dashes (CE `DashedVMobject`). Each dash is a submobject with
 * the stroke of `vmobject`, which is not changed.
 *
 * On a closed outline the last gap comes before the first dash; an open one
 * starts and ends with a dash. A style in `config` wins over `vmobject`'s.
 */
export class DashedVMobject extends VMobject {
  numDashes: number;
  dashedRatio: number;

  constructor(vmobject: VMobject, config: DashedVMobjectConfig = {}) {
    const { numDashes = 15, dashedRatio = 0.5, dashOffset = 0, equalLengths = true, ...style } = config;
    if (numDashes > MAX_DASHED_PIECES) throw new RangeError(`DashedVMobject: numDashes can be at most ${MAX_DASHED_PIECES}, not ${numDashes}.`);
    super(style);
    this.numDashes = Math.max(0, Math.floor(numDashes));
    this.dashedRatio = dashedRatio;
    this.matchStyle(vmobject, false);
    this.lineCap = style.lineCap ?? vmobject.lineCap;
    this.lineJoin = style.lineJoin ?? vmobject.lineJoin;
    this.opacity = style.opacity ?? vmobject.opacity;
    this.setStyle({
      strokeColor: style.strokeColor ?? style.color, strokeWidth: style.strokeWidth, strokeOpacity: style.strokeOpacity,
      // A piece of an outline encloses nothing: filled, it would show as a sliver.
      fillOpacity: 0,
    });

    const curves = curvesOf(vmobject);
    if (this.numDashes > 0 && curves.length > 0) {
      const closed = vmobject.getSubpaths().every((sp) => V.distance(sp[0], sp[sp.length - 1]) < 1e-6);
      const at = equalLengths ? byLength(curves) : (alpha: number) => alpha * curves.length;
      for (const spans of dashSpans(this.numDashes, dashedRatio, dashOffset, closed)) {
        const dash = new VMobject();
        for (const [from, to] of spans) appendPiece(dash, curves, at(from), at(to));
        if (dash.points.length === 0) continue;
        dash.matchStyle(this, false);
        dash.lineCap = this.lineCap;
        dash.lineJoin = this.lineJoin;
        dash.opacity = this.opacity;
        dash._straightPath = vmobject._straightPath;
        this.add(dash);
      }
    }

    // An arrow keeps its tips, once and undashed.
    const arrow = vmobject as unknown as Record<string, Mobject | undefined>;
    for (const name of ["tip", "startTip", "tipStart", "tipEnd"]) {
      const tip = arrow[name];
      if (tip && vmobject.submobjects.includes(tip)) this.add(tip.copy());
    }
  }
}

// Where the dashes lie, as proportions of the outline: one entry per dash, with
// two spans for a dash that runs over the end of a closed outline.
function dashSpans(n: number, ratio: number, offset: number, closed: boolean): Array<Array<[number, number]>> {
  const dash = ratio / n;
  const gap = closed ? (1 - ratio) / n : n === 1 ? 1 - ratio : (1 - ratio) / (n - 1);
  const period = dash + gap;
  const shift = (offset - Math.floor(offset)) * period;
  const out: Array<Array<[number, number]>> = [];
  for (let i = 0; i < n; i++) {
    const from = i * period + shift, to = from + dash;
    if (to <= 1 + 1e-12) { out.push([[from, Math.min(1, to)]]); continue; }
    if (closed) {
      // Over the seam: one dash, drawn through it.
      out.push(from < 1 ? [[from, 1], [0, to - 1]] : [[from - 1, to - 1]]);
      continue;
    }
    // Pushed past the end of an open outline. The pattern goes on after one
    // more gap, so what left at the end comes back at the start.
    if (from < 1) out.push([[from, 1]]);
    const back = to - (1 + gap);
    if (back > 1e-12) out.push([[Math.max(0, back - dash), back]]);
  }
  return out;
}

/**
 * The curves of an outline as separate submobjects (CE `CurvesAsSubmobjects`),
 * for example to colour a graph along its length:
 * `new CurvesAsSubmobjects(graph).setSubmobjectColorsByGradient(BLUE, RED)`.
 */
export class CurvesAsSubmobjects extends VGroup {
  constructor(vmobject: VMobject) {
    super();
    const parts = curvesOf(vmobject).map(({ points }) => {
      const part = new VMobject();
      part.appendBezierPoints(points);
      part.matchStyle(vmobject, false);
      part.lineCap = vmobject.lineCap;
      part.lineJoin = vmobject.lineJoin;
      part.opacity = vmobject.opacity;
      part._straightPath = vmobject._straightPath;
      return part;
    });
    // Not add(...parts): an outline can have more curves than a call takes arguments.
    for (const part of parts) this.submobjects.push(part);
  }

  /** The point at proportion `alpha` of the total length of the curves. */
  pointFromProportion(alpha: number): number[] {
    if (!(alpha >= 0 && alpha <= 1)) throw new Error(`Alpha ${alpha} not between 0 and 1.`);
    const curves = this.submobjects.flatMap((m) => (m instanceof VMobject ? curvesOf(m) : []));
    if (curves.length === 0) throw new Error("CurvesAsSubmobjects.pointFromProportion: there are no curves.");
    const at = byLength(curves)(alpha);
    const i = Math.min(curves.length - 1, Math.floor(at));
    const [a, b, c, d] = curves[i].points;
    return bezier(a, b, c, d, at - i);
  }
}
