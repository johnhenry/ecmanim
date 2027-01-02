// Vectorized Mobject: a shape defined by cubic bezier curves, the workhorse of
// manim. Points are a flat list where n_curves = (n_points - 1) / 3 within each
// subpath. Subpaths (for holes / disjoint strokes / glyphs) are tracked by the
// indices at which a new "moveTo" begins.

import { Mobject } from "./Mobject.ts";
import type { MobjectConfig } from "./Mobject.ts";
import { roundedSubpath } from "./round_corners.ts";
import { interpolateLook } from "./three_d_look.ts";
import { Color } from "../core/color.ts";
import { lerpEffects } from "../core/effects.ts";
import * as V from "../core/math/vector.ts";
import { byName, isNamed } from "../core/number_arg.ts";
import {
  bezier,
  straightControlPoints,
  partialBezier,
  subdivideBezier,
  getSmoothCubicBezierHandlePoints,
} from "../core/math/bezier.ts";
import { bestTurn, closedUp, isClosed, turned } from "../core/math/outline_start.ts";
import { MAX_DASHES, dashCount, isDashPattern, lerpStrokeDash, makeStrokeDash, outlineLength } from "../core/stroke_dash.ts";
import type { StrokeDash } from "../core/stroke_dash.ts";
import { shoelaceDirection } from "../core/math/vector.ts";
import type { Vec3, ColorLike } from "../core/types.ts";
import type { CopyOptions } from "./Mobject.ts";

/** Anchor-handling mode used by changeAnchorMode. */
export type AnchorMode = "jagged" | "smooth";

/** Configuration accepted by VMobject (extends the base Mobject config). */
export interface VMobjectConfig extends MobjectConfig {
  strokeColor?: ColorLike;
  strokeWidth?: number;
  strokeOpacity?: number;
  fillColor?: ColorLike;
  fillOpacity?: number;
  lineJoin?: CanvasLineJoin;
  lineCap?: CanvasLineCap;
  /** Which parts of a self-overlapping or compound path are filled. See {@link VMobject.fillRule}. */
  fillRule?: CanvasFillRule;
  /** How far a miter join may stick out. See {@link VMobject.miterLimit}. */
  miterLimit?: number;
  backgroundStrokeColor?: ColorLike;
  backgroundStrokeWidth?: number;
  backgroundStrokeOpacity?: number;
  sheenFactor?: number;
  sheenDirection?: number[];
}

/** How a radial gradient lies on a mobject. Not changed once made, so copies share it. */
export interface RadialGradientShape {
  /**
   * `[a, b, c, d, e, f]`: takes the unit circle, `(x, y)` to
   * `(a x + c y + e, b x + d y + f)`, to the rim. In parts of the mobject's
   * bounding box, with `(0, 0)` its lower left corner.
   */
  readonly matrix: readonly number[];
  /** Where the first color is, in the unit circle. */
  readonly focus: readonly [number, number];
  /** One for each of `gradientColors`, from 0 to 1, never decreasing. */
  readonly offsets: readonly number[];
}

/** @internal Checked and put in order: a focus on or outside the rim moves just inside, as in SVG 1.1. */
export function radialGradientShape(matrix: number[], focus: number[], offsets: number[]): RadialGradientShape {
  const far = Math.hypot(focus[0], focus[1]);
  const keep = far > 0.99 ? 0.99 / far : 1;
  let last = 0;
  return {
    matrix, focus: [focus[0] * keep, focus[1] * keep],
    offsets: offsets.map((o) => (last = Math.max(last, Math.min(1, Number.isFinite(o) ? o : 0)))),
  };
}

/** @internal The matrix of `shape` in pixels, on a bounding box in pixels (y down). */
export function radialGradientMatrix(shape: RadialGradientShape, minX: number, minY: number, maxX: number, maxY: number): [number, number, number, number, number, number] {
  const w = maxX - minX || 1, h = maxY - minY || 1;
  const [a, b, c, d, e, f] = shape.matrix;
  return [a * w, -b * h, c * w, -d * h, minX + e * w, maxY - f * h];
}

interface Gradient { colors: Color[]; direction: number[]; shape?: RadialGradientShape }

/** The gradient `alpha` of the way from that of `a` to that of `b`, or undefined for a flat color. One of them has one. */
function lerpGradient(a: VMobject, b: VMobject, alpha: number): Gradient | undefined {
  const of = (m: VMobject): Gradient | undefined => (m.gradientColors?.length ? { colors: m.gradientColors, direction: m.sheenDirection, shape: m.gradientShape } : undefined);
  const from = of(a), to = of(b);
  if (alpha <= 0 || alpha >= 1) return alpha <= 0 ? from : to;
  const flat = (like: Gradient, color: Color): Gradient => ({ ...like, colors: like.colors.map(() => color) });
  if (from && to && (from.colors.length !== to.colors.length || !from.shape !== !to.shape)) {
    // Not to be mixed stop by stop: through one color in the middle.
    const middle = Color.lerp(mean(from.colors), mean(to.colors), 0.5);
    return alpha < 0.5 ? mix(from, flat(from, middle), alpha * 2) : mix(flat(to, middle), to, alpha * 2 - 1);
  }
  return mix(from ?? flat(to!, a.fillColor), to ?? flat(from!, b.fillColor), alpha);
}

const mean = (colors: Color[]): Color => colors.reduce((sum, c, i) => Color.lerp(sum, c, 1 / (i + 1)));

function mix(a: Gradient, b: Gradient, t: number): Gradient {
  const numbers = (p: readonly number[], q: readonly number[]): number[] => p.map((v, i) => v + ((q[i] ?? 0) - v) * t);
  const direction = numbers(a.direction, b.direction);
  return {
    colors: a.colors.map((c, i) => Color.lerp(c, b.colors[i], t)),
    // Opposite directions have no middle.
    direction: Math.hypot(...direction) > 1e-9 ? direction : a.direction,
    shape: a.shape && b.shape && radialGradientShape(numbers(a.shape.matrix, b.shape.matrix), numbers(a.shape.focus, b.shape.focus), numbers(a.shape.offsets, b.shape.offsets)),
  };
}

export class VMobject extends Mobject {
  subpathStarts: number[];
  strokeColor: Color;
  strokeWidth: number;
  strokeOpacity: number;
  fillColor: Color;
  fillOpacity: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  /**
   * Fill rule for a path that overlaps itself or has several subpaths. Unset
   * by default: the Canvas renderer then fills `evenodd` and the SVG renderer
   * writes `nonzero`. Set, both use it. Fills through the 3D camera's depth
   * buffer and the Three.js renderer do not read it.
   */
  declare fillRule?: CanvasFillRule;
  /** @internal Which subpaths are closed, one for each, on shapes read from a file. Not changed once made. */
  declare _closed?: readonly boolean[];
  /**
   * With `lineJoin: "miter"`: a corner whose point would be longer than this
   * many stroke widths is cut off. Unset by default, which is 10 on Canvas and
   * the viewer's 4 in SVG output.
   */
  declare miterLimit?: number;
  /** The dashes of the stroke; unset for a solid line. Set it with {@link VMobject.setDash}. */
  declare strokeDash?: StrokeDash;
  strokeStart: number;
  strokeEnd: number;
  _straightPath?: boolean;
  // Background stroke: a wider stroke drawn under the main stroke.
  backgroundStrokeColor: Color;
  backgroundStrokeWidth: number;
  backgroundStrokeOpacity: number;
  // Sheen / gradient: a linear gradient across the mobject's bounding box.
  sheenFactor: number;
  sheenDirection: number[];
  gradientColors?: Color[];
  /** Set by {@link VMobject.setRadialGradient}: `gradientColors` spread out from a point instead of along `sheenDirection`. */
  declare gradientShape?: RadialGradientShape;

  constructor(config: VMobjectConfig = {}) {
    super(config);
    this.subpathStarts = []; // indices into this.points where a subpath begins

    const stroke = config.strokeColor ?? config.color ?? "#FFFFFF";
    const fill = config.fillColor ?? config.color ?? "#FFFFFF";
    this.strokeColor = Color.parse(stroke);
    this.strokeWidth = config.strokeWidth ?? 4;
    this.strokeOpacity = config.strokeOpacity ?? 1;
    this.fillColor = Color.parse(fill);
    this.fillOpacity = config.fillOpacity ?? 0;
    this.lineJoin = config.lineJoin ?? "round";
    this.lineCap = config.lineCap ?? "round";
    if (config.fillRule) this.fillRule = config.fillRule;
    if (config.miterLimit !== undefined && config.miterLimit !== null) {
      if (!(config.miterLimit >= 1 && Number.isFinite(config.miterLimit))) {
        throw new RangeError(`miterLimit must be a finite number from 1 up, not ${config.miterLimit}.`);
      }
      this.miterLimit = config.miterLimit;
    }
    // Fraction of the path drawn — used by Create/Write/ShowPartial.
    this.strokeStart = 0;
    this.strokeEnd = 1;

    this.backgroundStrokeColor = Color.parse(config.backgroundStrokeColor ?? "#000000");
    this.backgroundStrokeWidth = config.backgroundStrokeWidth ?? 0;
    this.backgroundStrokeOpacity = config.backgroundStrokeOpacity ?? 1;

    this.sheenFactor = config.sheenFactor ?? 0;
    this.sheenDirection = config.sheenDirection ?? V.UL;
  }

  // --- path construction --------------------------------------------------
  startNewPath(point: number[]): this {
    this.subpathStarts.push(this.points.length);
    this.points.push(V.clone(point));
    return this;
  }

  addCubicBezier(handle1: number[], handle2: number[], anchor: number[]): this {
    this.points.push(V.clone(handle1), V.clone(handle2), V.clone(anchor));
    return this;
  }

  addLineTo(point: number[]): this {
    const last = this.points[this.points.length - 1];
    const [c1, c2] = straightControlPoints(last, point);
    return this.addCubicBezier(c1, c2, point);
  }

  /** manim parity (add_points_as_corners): APPEND straight segments through
   *  `corners` to the existing path — the primitive behind incrementally
   *  growing traces (PointWithTrace). Starts a path if none exists. */
  addPointsAsCorners(corners: number[][]): this {
    if (corners.length === 0) return this;
    let i = 0;
    if (this.points.length === 0) {
      this.subpathStarts = [0];
      this.points.push(V.clone(corners[0]));
      this._straightPath = true;
      i = 1;
    }
    for (; i < corners.length; i++) this.addLineTo(corners[i]);
    return this;
  }

  // Build an open/closed path through a list of corner points using straight
  // bezier segments. This is how Line / Polygon / Rectangle are defined.
  setPointsAsCorners(corners: number[][]): this {
    this.points = [];
    if (this._closed) this._closed = undefined;
    this.subpathStarts = [0];
    this._straightPath = true; // segments are straight -> cheap to flatten (z-buffer)
    if (corners.length === 0) return this;
    this.points.push(V.clone(corners[0]));
    for (let i = 1; i < corners.length; i++) this.addLineTo(corners[i]);
    return this;
  }

  // Directly append a pre-computed bezier point list as one subpath. `pts` must
  // have length 1 + 3k (an anchor followed by control/control/anchor triples).
  appendBezierPoints(pts: number[][], newSubpath = true): this {
    if (pts.length === 0) return this;
    if (newSubpath || this.points.length === 0) this.subpathStarts.push(this.points.length);
    for (const p of pts) this.points.push(V.clone(p));
    return this;
  }

  close(): this {
    // Close the current subpath back to its start anchor.
    const start = this.subpathStarts[this.subpathStarts.length - 1] ?? 0;
    const first = this.points[start];
    const last = this.points[this.points.length - 1];
    if (first && last && !V.equals(first, last)) this.addLineTo(first);
    return this;
  }

  // --- smoothing ----------------------------------------------------------
  // Build a smooth cubic spline passing through the given anchor points.
  setPointsSmoothly(anchors: number[][]): this {
    this.points = [];
    if (this._closed) this._closed = undefined;
    this.subpathStarts = [0];
    this._straightPath = false;
    if (anchors.length === 0) return this;
    if (anchors.length === 1) {
      this.points.push(V.clone(anchors[0]));
      return this;
    }
    const [h1, h2] = getSmoothCubicBezierHandlePoints(anchors);
    this.points.push(V.clone(anchors[0]));
    for (let i = 0; i < anchors.length - 1; i++) {
      this.addCubicBezier(h1[i], h2[i], anchors[i + 1]);
    }
    return this;
  }

  // Re-derive smooth handles from the existing anchors (per subpath).
  makeSmooth(): this {
    return this.changeAnchorMode("smooth");
  }

  // Replace handles with straight (1/3, 2/3) control points (per subpath).
  makeJagged(): this {
    return this.changeAnchorMode("jagged");
  }

  // Recompute all handles in the given anchor mode, preserving anchors & subpaths.
  changeAnchorMode(mode: AnchorMode): this {
    if (mode !== "smooth" && mode !== "jagged") {
      throw new Error(`Unknown anchor mode: ${mode}`);
    }
    const newPoints: number[][] = [];
    const newStarts: number[] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      newStarts.push(newPoints.length);
      if (nc < 1) {
        for (const p of sp) newPoints.push(V.clone(p));
        continue;
      }
      const anchors: number[][] = [sp[0]];
      for (let i = 0; i < nc; i++) anchors.push(sp[3 * i + 3]);
      newPoints.push(V.clone(anchors[0]));
      if (mode === "smooth") {
        const [h1, h2] = getSmoothCubicBezierHandlePoints(anchors);
        for (let i = 0; i < anchors.length - 1; i++) {
          newPoints.push(V.clone(h1[i]), V.clone(h2[i]), V.clone(anchors[i + 1]));
        }
      } else {
        for (let i = 0; i < anchors.length - 1; i++) {
          const [c1, c2] = straightControlPoints(anchors[i], anchors[i + 1]);
          newPoints.push(c1, c2, V.clone(anchors[i + 1]));
        }
      }
    }
    this.points = newPoints;
    this.subpathStarts = newStarts;
    if (mode === "jagged") this._straightPath = true;
    else this._straightPath = false;
    return this;
  }

  /**
   * Round this mobject's own corners with circular arcs of the given radius,
   * tangent to both edges (Manim CE `Polygram.round_corners`, on any path). A
   * corner is an anchor between two straight segments; curved segments and the
   * ends of an open path are left alone. The arc is cut back so it uses at most
   * half of each edge.
   *
   * An array gives one radius per corner, repeated as needed. As in CE the
   * first entry of a closed path goes to its second vertex, so for a
   * `Rectangle` the order is upper left, lower left, lower right, upper right.
   * 0 leaves a corner sharp and a negative radius bends it inwards.
   */
  roundCorners(radius: number | number[] | { radius: number | number[] } = 0.5): this {
    radius = byName<number | number[]>(radius, "radius");
    const radii = Array.isArray(radius) ? radius : [radius];
    if (radii.every((r) => !r)) return this;
    for (const r of radii) this._checkNumber(r, "roundCorners(): the radius");
    const points: number[][] = [];
    const starts: number[] = [];
    for (const sp of this.getSubpaths()) {
      starts.push(points.length);
      points.push(...roundedSubpath(sp, radii));
    }
    this.points = points;
    this.subpathStarts = starts;
    this._straightPath = false;
    return this;
  }

  // --- curve construction -------------------------------------------------
  // Extend the current path to `point` with a handle mirroring the previous
  // curve's outgoing tangent (manim's add_smooth_curve_to).
  addSmoothCurveTo(point: number[]): this {
    const n = this.points.length;
    if (n === 0) {
      this.startNewPath(point);
      return this;
    }
    const last = this.points[n - 1];
    // The previous handle: second-to-last control point of the last curve.
    const prevHandle = n >= 2 ? this.points[n - 2] : last;
    const handle1 = V.add(last, V.sub(last, prevHandle)); // reflect prev handle
    const handle2 = V.midpoint(handle1, point);
    return this.addCubicBezier(handle1, handle2, point);
  }

  // Elevate a quadratic bezier (handle, anchor) to a cubic and append it.
  addQuadraticBezierCurveTo(handle: number[], anchor: number[]): this {
    const start = this.points[this.points.length - 1] ?? handle;
    // Degree elevation: cubic controls = start + 2/3(q-start), end + 2/3(q-end).
    const c1 = V.add(start, V.scale(V.sub(handle, start), 2 / 3));
    const c2 = V.add(anchor, V.scale(V.sub(handle, anchor), 2 / 3));
    return this.addCubicBezier(c1, c2, anchor);
  }

  // --- anchor / handle accessors ------------------------------------------
  // All anchors across subpaths: start anchor of each subpath, plus every curve end.
  getAnchors(): number[][] {
    const out: number[][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      if (sp.length) out.push(sp[0]);
      for (let i = 0; i < nc; i++) out.push(sp[3 * i + 3]);
    }
    return out;
  }

  // Start anchor of every curve (indices 0, 3, 6, ... within each subpath).
  getStartAnchors(): number[][] {
    const out: number[][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) out.push(sp[3 * i]);
    }
    return out;
  }

  // End anchor of every curve (indices 3, 6, 9, ...).
  getEndAnchors(): number[][] {
    const out: number[][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) out.push(sp[3 * i + 3]);
    }
    return out;
  }

  // [startAnchors, handles1, handles2, endAnchors] — one entry per curve.
  getAnchorsAndHandles(): [number[][], number[][], number[][], number[][]] {
    const a0s: number[][] = [], h1s: number[][] = [], h2s: number[][] = [], a1s: number[][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) {
        a0s.push(sp[3 * i]);
        h1s.push(sp[3 * i + 1]);
        h2s.push(sp[3 * i + 2]);
        a1s.push(sp[3 * i + 3]);
      }
    }
    return [a0s, h1s, h2s, a1s];
  }

  // --- direction / winding ------------------------------------------------
  // "CW" or "CCW" for the (first) subpath, via the shoelace formula on anchors.
  getDirection(): "CW" | "CCW" {
    const anchors = this.getAnchors();
    if (anchors.length < 3) return "CCW";
    return shoelaceDirection(anchors);
  }

  // Reverse the order of every point (and the anchor/handle sense) per subpath.
  reversePoints(): this {
    const newPoints: number[][] = [];
    const newStarts: number[] = [];
    for (const sp of this.getSubpaths()) {
      newStarts.push(newPoints.length);
      for (let i = sp.length - 1; i >= 0; i--) newPoints.push(V.clone(sp[i]));
    }
    this.points = newPoints;
    this.subpathStarts = newStarts;
    return this;
  }

  // Alias mirroring manim's reverse_direction.
  reverseDirection(): this {
    return this.reversePoints();
  }

  // --- per-curve access ---------------------------------------------------
  // Flat list of every curve as [a0, h1, h2, a1].
  private _allCurves(): number[][][] {
    const curves: number[][][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) {
        curves.push([sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]]);
      }
    }
    return curves;
  }

  getNthCurvePoints(n: number): number[][] {
    return this._allCurves()[n];
  }

  getNthCurveFunction(n: number): (t: number) => Vec3 {
    const [a, b, c, d] = this._allCurves()[n];
    return (t: number) => bezier(a, b, c, d, t);
  }

  getCurveFunctions(): Array<(t: number) => Vec3> {
    return this._allCurves().map(([a, b, c, d]) => (t: number) => bezier(a, b, c, d, t));
  }

  // Numerically integrate the arc length of the nth curve.
  getNthCurveLength(n: number, samples = 10): number {
    return this._curveLength(this._allCurves()[n], samples);
  }

  private _curveLength([a, b, c, d]: number[][], samples: number): number {
    const f = (t: number): Vec3 => bezier(a, b, c, d, t);
    let length = 0;
    let prev = f(0);
    for (let i = 1; i <= samples; i++) {
      const cur = f(i / samples);
      length += V.distance(prev, cur);
      prev = cur;
    }
    return length;
  }

  // Total arc length of the whole outline.
  getArcLength(samples = 10): number {
    let total = 0;
    for (const curve of this._allCurves()) total += this._curveLength(curve, samples);
    return total;
  }

  // [[function, length], ...] for every curve.
  getCurveFunctionsWithLengths(samples = 10): Array<[(t: number) => Vec3, number]> {
    const curves = this._allCurves();
    return curves.map((curve) => {
      const [a, b, c, d] = curve;
      const f = (t: number) => bezier(a, b, c, d, t);
      return [f, this._curveLength(curve, samples)] as [(t: number) => Vec3, number];
    });
  }

  // Approximate proportion along the outline nearest to a given point.
  proportionFromPoint(point: number[], samples = 100): number {
    const nc = this._allCurves().length;
    if (nc === 0) return 0;
    let best = Infinity;
    let bestAlpha = 0;
    const steps = nc * samples;
    for (let i = 0; i <= steps; i++) {
      const alpha = i / steps;
      const p = this.pointFromProportion(alpha);
      const d = V.distance(p, point);
      if (d < best) { best = d; bestAlpha = alpha; }
    }
    return bestAlpha;
  }

  // --- partial outlines ---------------------------------------------------
  /**
   * Make this VMobject the part from `a` to `b` (0 to 1, counted in curves) of
   * the outline of `vmobject`. The contours of an outline that has several stay
   * apart, and the part from 0 to 1 is the outline as it is, both as in CE.
   */
  pointwiseBecomePartial(vmobject: VMobject, a: number, b: number): this {
    a = Math.max(0, Math.min(1, a));
    b = Math.max(0, Math.min(1, b));
    // The whole outline is open or closed as that is; a part of it says nothing about it.
    const whole = a === 0 && b === 1;
    const closed = whole ? vmobject._closed : undefined;
    if (closed || this._closed) this._closed = closed;
    const curves = vmobject._allCurves();
    const nc = curves.length;
    if (nc === 0 || (whole && vmobject.subpathStarts.length > 1)) {
      this.points = vmobject.points.map((p) => V.clone(p));
      this.subpathStarts = [...vmobject.subpathStarts];
      this._straightPath = false;
      return this;
    }
    if (b <= a) {
      // Degenerate: collapse to the single point at proportion a.
      const p = vmobject.pointFromProportion(a);
      this.points = [V.clone(p)];
      this.subpathStarts = [0];
      return this;
    }
    const lowerIndex = Math.floor(a * nc);
    const upperIndex = Math.min(Math.floor(b * nc), nc - 1); // b = 1 is the end of the last curve
    const lowerResidue = a * nc - lowerIndex;
    const upperResidue = b * nc - upperIndex;

    // The curves that begin a contour.
    const first = new Set<number>();
    let count = 0;
    for (const sp of vmobject.getSubpaths()) {
      first.add(count);
      count += Math.max(0, Math.floor((sp.length - 1) / 3));
    }

    const newPoints: number[][] = [];
    const newStarts: number[] = [];
    const li = Math.min(lowerIndex, nc - 1);
    const ui = upperIndex;
    for (let i = li; i <= ui; i++) {
      const from = i === li ? lowerResidue : 0, to = i === ui ? upperResidue : 1;
      if (i > li && to === 0) break; // the part ends where this curve begins
      const [p0, p1, p2, p3] = curves[i];
      const seg = i > li && i < ui ? [p0, p1, p2, p3].map((p) => V.clone(p)) : partialBezier(p0, p1, p2, p3, from, to);
      if (i === li || first.has(i)) {
        newStarts.push(newPoints.length);
        newPoints.push(seg[0]);
      }
      newPoints.push(seg[1], seg[2], seg[3]);
    }
    this.points = newPoints;
    this.subpathStarts = newStarts;
    this._straightPath = false;
    return this;
  }

  /**
   * Return a NEW VMobject that is the [a, b] slice of this one's outline. On an
   * outline that ends where it begins, `a > b` goes through that point: from `a`
   * to the end, and on from the start to `b`. On an open one it is a point.
   */
  getSubcurve(a: number, b: number): VMobject {
    const vm = new VMobject();
    vm.setStyle({
      fillColor: this.fillColor,
      fillOpacity: this.fillOpacity,
      strokeColor: this.strokeColor,
      strokeWidth: this.strokeWidth,
      strokeOpacity: this.strokeOpacity,
    });
    vm.pointwiseBecomePartial(this, a, b);
    if (a > b && this.points.length > 1 && isClosed(this.points)) {
      vm.pointwiseBecomePartial(this, a, 1);
      // The last contour and the first one meet in that point, and are drawn as one line.
      const { points, subpathStarts } = new VMobject().pointwiseBecomePartial(this, 0, b), shift = vm.points.length - 1;
      vm.points = vm.points.concat(points.slice(1));
      vm.subpathStarts = [...vm.subpathStarts, ...subpathStarts.slice(1).map((i) => i + shift)];
    }
    return vm;
  }

  /**
   * manim parity (prepare_for_nonlinear_transform): subdivide every curve in
   * the family so applyFunction() can BEND paths instead of just moving
   * their endpoints -- a 2-anchor Line stays straight under a nonlinear map
   * until it has interior anchors to displace. Call before
   * `mob.animate.applyFunction(...)` on grids/lines (OpeningManim's warped
   * NumberPlane is the canonical use).
   */
  prepareForNonlinearTransform(nCurves = 50): this {
    for (const mob of this.getFamily()) {
      const vm = mob as any;
      if (typeof vm.insertNCurves === "function" && vm.points?.length) {
        const current = vm.getNumCurves();
        if (current > 0 && current < nCurves) vm.insertNCurves(nCurves - current);
        // Subdivided paths are no longer straight-segment-only.
        vm._straightPath = false;
      }
    }
    return this;
  }

  // --- curve insertion ----------------------------------------------------
  // Insert n additional curves by subdividing existing ones (manim's insert_n_curves).
  insertNCurves(n: number): this {
    if (n <= 0) return this;
    const newPoints: number[][] = [];
    const newStarts: number[] = [];
    const subpaths = this.getSubpaths();
    const totalCurves = this.getNumCurves();
    if (totalCurves === 0) {
      // No curves: repeat the single point so counts still grow.
      const only = this.points[0] ?? [0, 0, 0];
      newStarts.push(0);
      newPoints.push(V.clone(only));
      for (let i = 0; i < n; i++) {
        newPoints.push(V.clone(only), V.clone(only), V.clone(only));
      }
      this.points = newPoints;
      this.subpathStarts = newStarts;
      return this;
    }

    // Distribute the n new curves proportionally across subpaths by curve count.
    const perSubpath: number[] = [];
    let assigned = 0;
    for (let s = 0; s < subpaths.length; s++) {
      const nc = Math.floor((subpaths[s].length - 1) / 3);
      const share = s === subpaths.length - 1
        ? n - assigned
        : Math.round((nc / totalCurves) * n);
      perSubpath.push(Math.max(0, share));
      assigned += Math.max(0, share);
    }

    for (let s = 0; s < subpaths.length; s++) {
      const sp = subpaths[s];
      const nc = Math.floor((sp.length - 1) / 3);
      newStarts.push(newPoints.length);
      if (nc < 1) {
        for (const p of sp) newPoints.push(V.clone(p));
        continue;
      }
      const add = perSubpath[s];
      const target = nc + add;
      // Split factor per existing curve, spreading `add` as evenly as possible.
      const factors = new Array(nc).fill(1);
      for (let i = 0; i < add; i++) factors[i % nc] += 1;

      newPoints.push(V.clone(sp[0]));
      for (let i = 0; i < nc; i++) {
        const curve = [sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]];
        const f = factors[i];
        if (f <= 1) {
          newPoints.push(V.clone(curve[1]), V.clone(curve[2]), V.clone(curve[3]));
        } else {
          const sub = subdivideBezier(curve, f);
          for (let k = 0; k < f; k++) {
            newPoints.push(sub[4 * k + 1], sub[4 * k + 2], sub[4 * k + 3]);
          }
        }
      }
      void target;
    }
    this.points = newPoints;
    this.subpathStarts = newStarts;
    return this;
  }

  // --- queries ------------------------------------------------------------
  getSubpaths(): number[][][] {
    if (this.points.length === 0) return [];
    const starts = this.subpathStarts.length ? [...this.subpathStarts] : [0];
    const paths: number[][][] = [];
    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      const e = i + 1 < starts.length ? starts[i + 1] : this.points.length;
      const seg = this.points.slice(s, e);
      if (seg.length >= 1) paths.push(seg);
    }
    return paths;
  }

  getNumCurves(): number {
    let n = 0;
    for (const sp of this.getSubpaths()) n += Math.max(0, Math.floor((sp.length - 1) / 3));
    return n;
  }

  // Point at proportion alpha in [0,1] along the whole (multi-subpath) outline.
  pointFromProportion(alpha: number): number[] {
    const curves: number[][][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) curves.push([sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]]);
    }
    if (curves.length === 0) return this.points[0] ?? [0, 0, 0];
    const scaled = Math.max(0, Math.min(1, alpha)) * curves.length;
    const idx = Math.min(curves.length - 1, Math.floor(scaled));
    const t = scaled - idx;
    const [a, b, c, d] = curves[idx];
    return bezier(a, b, c, d, t);
  }

  /**
   * Unit tangent of the outline at proportion `alpha` (Motion Canvas's
   * `getPointAtPercentage().tangent`): the exact cubic-bezier derivative
   * B'(t) = 3(1-t)^2(b-a) + 6(1-t)t(c-b) + 3t^2(d-c), normalized.
   */
  tangentAtProportion(alpha: number): number[] {
    const curves: number[][][] = [];
    for (const sp of this.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      for (let i = 0; i < nc; i++) curves.push([sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]]);
    }
    if (curves.length === 0) return [1, 0, 0];
    const scaled = Math.max(0, Math.min(1, alpha)) * curves.length;
    const idx = Math.min(curves.length - 1, Math.floor(scaled));
    const t = Math.max(1e-6, Math.min(1 - 1e-6, scaled - idx));
    const [a, b, c, d] = curves[idx];
    const u = 1 - t;
    const deriv = [0, 1, 2].map((k) =>
      3 * u * u * ((b[k] ?? 0) - (a[k] ?? 0)) +
      6 * u * t * ((c[k] ?? 0) - (b[k] ?? 0)) +
      3 * t * t * ((d[k] ?? 0) - (c[k] ?? 0)),
    );
    const len = Math.hypot(deriv[0], deriv[1], deriv[2]);
    return len < 1e-12 ? [1, 0, 0] : [deriv[0] / len, deriv[1] / len, deriv[2] / len];
  }

  // --- style --------------------------------------------------------------
  // `opacity`/`width` also accept a trailing options object (in addition to
  // the plain-positional form), matching the config-object convention the
  // rest of the API uses -- e.g. `setFill(RED, { opacity: 0.3 })`, not just
  // `setFill(RED, 0.3)`. Needed because py2ts folds ALL keyword args from
  // Python's `set_fill(color, opacity=0.3)` into one trailing object; a
  // plain-number-only signature silently assigns that object where a number
  // was expected (`this.fillOpacity` becomes `{opacity: 0.3}`, not `0.3`).
  //
  // Like Manim CE, set_fill / set_stroke / set_style / set_sheen /
  // set_sheen_direction / set_background_stroke recurse into the family by
  // default (`family = true`; vectorized_mobject.py set_fill/set_stroke/...).
  // Pass `family: false` (positional or in the options object) to restyle only
  // this mobject.
  setFill(
    color: ColorLike | null,
    opacity?: number | null | { opacity?: number; family?: boolean },
    family = true,
  ): this {
    if (opacity != null && typeof opacity === "object" && opacity.family != null) family = opacity.family;
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setFill === "function") (m as any).setFill(color, opacity, family);
      }
    }
    if (color != null) this.fillColor = Color.parse(color);
    // CE `opacity=None` keeps the current fill opacity (update_rgbas_array only
    // writes the alpha channel "if opacity was passed in").
    if (opacity != null) {
      if (typeof opacity === "object") {
        if (opacity.opacity != null) this.fillOpacity = opacity.opacity;
      } else this.fillOpacity = opacity;
    }
    return this;
  }

  setStroke(
    color: ColorLike | null,
    width?: number | { width?: number; opacity?: number; family?: boolean } | null,
    opacity?: number | null,
    family = true,
  ): this {
    if (width != null && typeof width === "object" && width.family != null) family = width.family;
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setStroke === "function") (m as any).setStroke(color, width, opacity, family);
      }
    }
    if (color != null) this.strokeColor = Color.parse(color);
    if (width != null && typeof width === "object") {
      if (width.width != null) this.strokeWidth = width.width;
      if (width.opacity != null) this.strokeOpacity = width.opacity;
    } else {
      if (width != null) this.strokeWidth = width;
      if (opacity != null) this.strokeOpacity = opacity;
    }
    return this;
  }

  setColor(color: ColorLike): this {
    this._color = Color.parse(color);
    this.strokeColor = Color.parse(color);
    this.fillColor = Color.parse(color);
    for (const m of this.submobjects) m.setColor(color);
    return this;
  }

  setStyle(style: {
    fillColor?: ColorLike;
    fillOpacity?: number;
    strokeColor?: ColorLike;
    strokeWidth?: number;
    strokeOpacity?: number;
    family?: boolean;
  } = {}): this {
    const { fillColor, fillOpacity, strokeColor, strokeWidth, strokeOpacity, family = true } = style;
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setStyle === "function") (m as any).setStyle(style);
      }
    }
    if (fillColor != null) this.fillColor = Color.parse(fillColor);
    if (fillOpacity != null) this.fillOpacity = fillOpacity;
    if (strokeColor != null) this.strokeColor = Color.parse(strokeColor);
    if (strokeWidth != null) this.strokeWidth = strokeWidth;
    if (strokeOpacity != null) this.strokeOpacity = strokeOpacity;
    return this;
  }

  // --- style getters (CE vectorized_mobject.py get_fill_color ... get_style) --
  // Each reads this mobject only (not the family) and returns a copy of the colour.
  /** CE `get_fill_color()`. */
  getFillColor(): Color { return Color.parse(this.fillColor); }
  /** CE `get_fill_opacity()`. */
  getFillOpacity(): number { return this.fillOpacity; }
  /** CE `get_stroke_color(background=False)`. */
  getStrokeColor(background = false): Color {
    return Color.parse(background ? this.backgroundStrokeColor : this.strokeColor);
  }
  /** CE `get_stroke_width(background=False)`: never negative. */
  getStrokeWidth(background = false): number {
    return Math.max(0, background ? this.backgroundStrokeWidth : this.strokeWidth);
  }
  /** CE `get_stroke_opacity(background=False)`. */
  getStrokeOpacity(background = false): number {
    return background ? this.backgroundStrokeOpacity : this.strokeOpacity;
  }
  /**
   * CE `get_style()`: this mobject's own style as a plain object. The first
   * five keys are the ones `setStyle` takes, so
   * `b.setStyle({ ...a.getStyle(), family: false })` copies fill and stroke.
   */
  getStyle(): {
    fillColor: Color;
    fillOpacity: number;
    strokeColor: Color;
    strokeWidth: number;
    strokeOpacity: number;
    backgroundStrokeColor: Color;
    backgroundStrokeWidth: number;
    backgroundStrokeOpacity: number;
    sheenFactor: number;
    sheenDirection: number[];
  } {
    return {
      fillColor: this.getFillColor(),
      fillOpacity: this.getFillOpacity(),
      strokeColor: this.getStrokeColor(),
      strokeWidth: this.getStrokeWidth(),
      strokeOpacity: this.getStrokeOpacity(),
      backgroundStrokeColor: this.getStrokeColor(true),
      backgroundStrokeWidth: this.getStrokeWidth(true),
      backgroundStrokeOpacity: this.getStrokeOpacity(true),
      sheenFactor: this.sheenFactor,
      sheenDirection: [...this.sheenDirection],
    };
  }

  setOpacity(o: number): this {
    this.fillOpacity = o;
    this.strokeOpacity = o;
    this.opacity = o;
    for (const m of this.submobjects) m.setOpacity(o);
    return this;
  }

  // Background stroke drawn under the main stroke (manim's set_background_stroke).
  setBackgroundStroke(opts: {
    color?: ColorLike;
    width?: number;
    opacity?: number;
    family?: boolean;
  } = {}): this {
    const { color, width, opacity, family = true } = opts;
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setBackgroundStroke === "function") (m as any).setBackgroundStroke(opts);
      }
    }
    if (color != null) this.backgroundStrokeColor = Color.parse(color);
    if (width != null) this.backgroundStrokeWidth = width;
    if (opacity != null) this.backgroundStrokeOpacity = opacity;
    return this;
  }

  /** ManimGL `set_backstroke(color=BLACK, width=3)`: {@link setBackgroundStroke} with GL's defaults, on the whole family. */
  setBackstroke(color: ColorLike = "#000000", width = 3): this {
    return this.setBackgroundStroke({ color, width });
  }

  /** CE `set_cap_style(cap_style)`: how this mobject's own stroke ends are drawn (`"butt"`, `"round"` or `"square"`; the default is `"round"`). */
  setCapStyle(capStyle: CanvasLineCap): this {
    this.lineCap = capStyle;
    return this;
  }

  /** CE `get_cap_style()` (`cap_style`). */
  getCapStyle(): CanvasLineCap {
    return this.lineCap;
  }

  /**
   * Draw the stroke as dashes. `lengths` is what SVG's `stroke-dasharray`
   * takes: dash, gap, dash, gap and so on, in scene units (one number is used
   * for both). `offset` is how far into that pattern the outline starts, so
   * animating it makes the dashes run: `mob.animate.setDash([0.2], 1)`.
   *
   * The lengths are measured on the mobject as it is now and grow with it when
   * it is scaled. `null`, or lengths that are all 0, make the stroke solid.
   * Applies to the whole family unless `family` is false. Drawn by the Canvas
   * and SVG renderers, which draw dashes that are too fine to be seen, or take
   * too long to draw, as a fainter solid line;
   * the 3D camera's depth buffer and the Three.js renderer
   * draw a solid line. For dashes that are mobjects of their own, use
   * `DashedVMobject`.
   */
  setDash(lengths: number | number[] | null, offset = 0, family = true): this {
    if (family) {
      for (const m of this.submobjects) if (m instanceof VMobject) m.setDash(lengths, offset, family);
    }
    const list = lengths === null ? [] : Array.isArray(lengths) ? lengths : [lengths];
    if (!Number.isFinite(offset) || !list.every((v) => Number.isFinite(v) && v >= 0)) {
      throw new RangeError("setDash: the lengths must be finite numbers from 0 up, and the offset finite.");
    }
    if (!isDashPattern(list)) {
      if (this.strokeDash) this.strokeDash = undefined;
      return this;
    }
    const dash = makeStrokeDash(list, offset, outlineLength(this.getSubpaths()));
    if (dash && dashCount(dash) > MAX_DASHES) throw new RangeError(`setDash: that would be more than ${MAX_DASHES} dashes.`);
    if (dash) this.strokeDash = dash;
    return this;
  }

  /**
   * CE `match_style(vmobject, family=True)`: copy `vmobject`'s fill, stroke,
   * background stroke and sheen onto this mobject. With `family`, the direct
   * submobjects are then paired up with `vmobject`'s (the shorter list is
   * stretched to the longer, CE's `make_even`; a `vmobject` without
   * submobjects pairs with every one) and matched the same way, recursively.
   */
  matchStyle(vmobject: Mobject, family = true): this {
    const src = vmobject as any;
    if (typeof src.getStyle === "function") {
      const st = src.getStyle();
      this.setStyle({
        fillColor: st.fillColor, fillOpacity: st.fillOpacity,
        strokeColor: st.strokeColor, strokeWidth: st.strokeWidth, strokeOpacity: st.strokeOpacity,
        family: false,
      });
      this.setBackgroundStroke({
        color: st.backgroundStrokeColor, width: st.backgroundStrokeWidth, opacity: st.backgroundStrokeOpacity, family: false,
      });
      this.sheenFactor = st.sheenFactor;
      this.sheenDirection = [...st.sheenDirection];
      this.gradientColors = src.gradientColors ? src.gradientColors.map((g: Color) => Color.parse(g)) : undefined;
      if (src.gradientShape || this.gradientShape) this.gradientShape = src.gradientShape;
    }
    if (family) {
      const mine = this.submobjects;
      if (mine.length === 0) return this;
      const theirs = vmobject.submobjects.length === 0 ? [vmobject] : vmobject.submobjects;
      const length = Math.max(mine.length, theirs.length);
      for (let n = 0; n < length; n++) {
        const a = mine[Math.floor((n * mine.length) / length)] as any;
        const b = theirs[Math.floor((n * theirs.length) / length)];
        if (typeof a.matchStyle === "function") a.matchStyle(b);
      }
    }
    return this;
  }

  // Add a linear sheen (gradient) from the base color toward a lightened tint.
  setSheen(factor: number, direction?: number[], family = true): this {
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setSheen === "function") (m as any).setSheen(factor, direction, family);
      }
    }
    this.sheenFactor = factor;
    if (this.gradientShape) this.gradientShape = undefined;
    if (direction != null) this.sheenDirection = direction;
    if (factor === 0) {
      this.gradientColors = undefined;
      return this;
    }
    // Two-stop gradient: base color -> color scaled by (1 + factor).
    const base = this.fillOpacity > 0 ? this.fillColor : this.strokeColor;
    const lighten = (c: Color, f: number): Color =>
      new Color(
        Math.max(0, Math.min(1, c.r * (1 + f))),
        Math.max(0, Math.min(1, c.g * (1 + f))),
        Math.max(0, Math.min(1, c.b * (1 + f))),
        c.a,
      );
    this.gradientColors = [base, lighten(base, factor)];
    return this;
  }

  setSheenDirection(dir: number[], family = true): this {
    if (family) {
      for (const m of this.submobjects) {
        if (typeof (m as any).setSheenDirection === "function") (m as any).setSheenDirection(dir, family);
      }
    }
    this.sheenDirection = dir;
    return this;
  }

  /**
   * On a shape: fill and stroke with one smooth gradient across it. On a group
   * (submobjects and no points of its own): colour the family members in
   * sequence along the gradient, one flat colour each, as CE does (see
   * {@link setSubmobjectColorsByGradient}).
   */
  setColorByGradient(...colors: ColorLike[]): this {
    if (this.gradientShape) this.gradientShape = undefined;
    if (colors.length > 0 && this.points.length === 0 && this.submobjects.length > 0) {
      return this.setSubmobjectColorsByGradient(...colors);
    }
    this.gradientColors = colors.map((c) => Color.parse(c));
    if (colors.length > 0) {
      this.fillColor = Color.parse(colors[0]);
      this.strokeColor = Color.parse(colors[0]);
    }
    return this;
  }

  /**
   * Fill this mobject with colors that spread out from a point, the first one
   * innermost. The numbers are parts of the bounding box, `[0, 0]` its lower
   * left corner, so in a box that is not square the rings are ellipses.
   * `offsets` places the colors between 0 (the focus) and 1 (the rim); without
   * it they are evenly spaced. The alpha of a color counts. The fill has to be
   * visible (`fillOpacity`). For Canvas and SVG output, not for Three.js.
   */
  setRadialGradient(
    colors: ColorLike[],
    { center = [0.5, 0.5], radius = 0.5, focus = center, offsets }: { center?: number[]; radius?: number; focus?: number[]; offsets?: number[] } = {},
  ): this {
    if (colors.length === 0) throw new RangeError("setRadialGradient needs at least one color.");
    if (!(radius > 0 && Number.isFinite(radius))) throw new RangeError(`setRadialGradient: radius must be a positive number, got ${radius}.`);
    for (const [name, at] of [["center", center], ["focus", focus]] as const) {
      if (!Array.isArray(at) || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) throw new RangeError(`setRadialGradient: ${name} must be [x, y], got ${JSON.stringify(at)}.`);
    }
    if (offsets && !offsets.every((o) => Number.isFinite(o))) throw new RangeError("setRadialGradient: offsets must be numbers from 0 to 1.");
    if (offsets && offsets.length !== colors.length) throw new RangeError(`setRadialGradient: ${colors.length} colors need as many offsets, got ${offsets.length}.`);
    this.gradientColors = colors.map((c) => Color.parse(c));
    this.fillColor = Color.parse(colors[0]);
    this.gradientShape = radialGradientShape(
      [radius, 0, 0, radius, center[0], center[1]],
      [(focus[0] - center[0]) / radius, (focus[1] - center[1]) / radius],
      offsets ?? colors.map((_, i) => (colors.length === 1 ? 0 : i / (colors.length - 1))),
    );
    return this;
  }

  // Scale, optionally scaling the stroke width alongside the geometry.
  scale(
    factor: number | { scaleFactor: number; aboutPoint?: number[]; scaleStroke?: boolean; scaleRadii?: boolean },
    opts: { aboutPoint?: number[]; scaleStroke?: boolean; scaleRadii?: boolean } = {},
  ): this {
    if (isNamed(factor) && factor.scaleFactor !== undefined) return this.scale(factor.scaleFactor, { ...factor, ...opts });
    super.scale(factor, opts);
    if (opts.scaleStroke) {
      this.strokeWidth *= Math.abs(factor as number);
      this.backgroundStrokeWidth *= Math.abs(factor as number);
    }
    return this;
  }

  // --- transform support: make two vmobjects have matching point counts ---
  // Resample this subpath's bezier list to exactly `nCurves` curves.
  static _resampleSubpath(sp: number[][], nCurves: number): number[][] {
    const curves: number[][][] = [];
    const existing = Math.floor((sp.length - 1) / 3);
    if (existing === 0) {
      const only = sp[0] ?? [0, 0, 0];
      for (let i = 0; i < nCurves; i++) curves.push([only, only, only, only]);
    } else {
      // Distribute target curves across existing curves as evenly as possible.
      for (let i = 0; i < nCurves; i++) {
        const g = (i / nCurves) * existing;
        const gi = Math.min(existing - 1, Math.floor(g));
        const t0 = g - gi;
        const t1 = ((i + 1) / nCurves) * existing - gi;
        const seg = [sp[3 * gi], sp[3 * gi + 1], sp[3 * gi + 2], sp[3 * gi + 3]];
        curves.push(partialBezier(seg[0], seg[1], seg[2], seg[3], t0, Math.min(1, t1)));
      }
    }
    const out = [curves[0][0]];
    for (const c of curves) out.push(c[1], c[2], c[3]);
    return out;
  }

  // Rebuild this VMobject so its points align 1:1 with `other` for interpolation.
  // For each subpath the target curve count is max(thisCurves, otherCurves);
  // existing curves are subdivided (insertNCurves) rather than resampled so the
  // shape is preserved. Empty subpaths fall back to point-repetition.
  alignPointsWith(other: VMobject): this {
    const a = this.getSubpaths();
    const bRaw = other.getSubpaths();
    const nSub = Math.max(a.length, bRaw.length);
    const lastOf = (arr: number[][]): number[] => (arr.length ? arr[arr.length - 1] : [0, 0, 0]);
    const padTo = (subpaths: number[][][], padSource: number[][][]): number[][][] => {
      const out = subpaths.slice();
      while (out.length < nSub) out.push([lastOf(padSource[padSource.length - 1] ?? [])]);
      return out;
    };
    const aPadded = padTo(a, a);
    const bPadded = padTo(bRaw, bRaw);
    // Cyclic-rotation correspondence search: a shape whose subpaths were
    // authored/traversed starting from a different point in the cycle (e.g.
    // the same polygon's outline walked from a different vertex) still gets
    // matched subpath-for-subpath by position, not by original array order.
    // nSub<=1 (the dominant case -- simple shapes, single glyphs) is a
    // zero-cost no-op, skipped entirely.
    const b = nSub > 1 ? VMobject._bestSubpathRotation(aPadded, bPadded) : bPadded;

    const newPoints: number[][] = [];
    const newStarts: number[] = [];
    for (let i = 0; i < nSub; i++) {
      const sa = aPadded[i];
      const sb = b[i];
      const ncA = Math.floor((sa.length - 1) / 3);
      const ncB = Math.floor((sb.length - 1) / 3);
      const nc = Math.max(1, ncA, ncB);
      newStarts.push(newPoints.length);
      const resampled = VMobject._growSubpath(sa, nc);
      for (const p of resampled) newPoints.push(p);
    }
    this.points = newPoints;
    this.subpathStarts = newStarts;
    return this;
  }

  /**
   * @internal Give this and `other` the same outlines, curve for curve, for a morph
   * by index. Both sides use one order: that of the outlines here, with
   * the other's put in the order that fits them. (With `alignPointsWith` on each side in turn, each one
   * keeps its own order, and the wrong outlines would meet.)
   *
   * With `matchStarts`, the closed outlines of `other` also start where that
   * brings their points nearest to those here. Returned are then the points of
   * both, here and there, as they are without that: as many, and starting where
   * they did. Null when nothing was changed for it.
   */
  _alignBoth(other: VMobject, matchStarts = false): [number[][], number[][]] | null {
    const pathsA = this.getSubpaths(), raw = other.getSubpaths(), count = Math.max(pathsA.length, raw.length);
    for (const paths of [pathsA, raw]) {
      const end = paths.at(-1)?.at(-1) ?? [0, 0, 0];
      while (paths.length < count) paths.push([end]);
    }
    const pathsB = count > 1 ? VMobject._pairOutlines(pathsA, raw) : raw;
    const asGiven = [[...pathsA], [...pathsB]], closed = pathsA.map(() => false);
    let changed = false;
    const stroked = (m: VMobject): boolean => m.strokeWidth * m.strokeOpacity > 0 || m.backgroundStrokeWidth * m.backgroundStrokeOpacity > 0;
    // Dashes and a stroke drawn in part show where an outline starts, so it stays there.
    const showsStart = (stroked(this) || stroked(other)) && [this, other].some((m) => m.strokeDash || m.strokeStart > 0 || m.strokeEnd < 1);
    if (matchStarts && !showsStart) {
      // A fill goes back to the start by itself, and glyphs leave that line out.
      // With a stroke it would be seen, so such an outline stays open.
      const canClose = (m: VMobject, path: number[][]): boolean => path.length > 3 && (isClosed(path) || (m.fillOpacity > 0 && !stroked(m)));
      pathsA.forEach((path, i) => {
        if (!canClose(this, path) || !canClose(other, pathsB[i])) return;
        closed[i] = true;
        pathsA[i] = closedUp(path);
        pathsB[i] = closedUp(pathsB[i]);
        changed ||= pathsA[i] !== asGiven[0][i] || pathsB[i] !== asGiven[1][i];
      });
    }
    const curves = pathsA.map((p, i) => Math.max(1, Math.floor((p.length - 1) / 3), Math.floor((pathsB[i].length - 1) / 3)));
    closed.forEach((yes, i) => {
      if (!yes) return;
      pathsA[i] = VMobject._growSubpath(pathsA[i], curves[i]);
      pathsB[i] = VMobject._growSubpath(pathsB[i], curves[i]);
      const turn = bestTurn(pathsA[i], pathsB[i]);
      if (turn === 0) return;
      pathsB[i] = turned(pathsB[i], turn);
      changed = true;
    });
    for (const [mob, paths] of [[this, pathsA], [other, pathsB]] as const) {
      const points: number[][] = [], starts: number[] = [];
      paths.forEach((path, i) => {
        starts.push(points.length);
        for (const p of VMobject._growSubpath(path, curves[i])) points.push(p);
      });
      mob.points = points;
      mob.subpathStarts = starts;
    }
    const without = (paths: number[][][]): number[][] => paths.flatMap((path, i) => VMobject._growSubpath(path, curves[i]));
    return changed ? [without(asGiven[0]), without(asGiven[1])] : null;
  }

  /**
   * `b` in the order in which its outlines should meet those of `a`: the order
   * they have, unless that lets a hole meet an outside. (A hole and the outside
   * around it share a centre and run in opposite directions, so a morph from
   * the one to the other passes through nothing.) The order turned by some
   * places is taken when it halves the way the outlines go.
   */
  static _pairOutlines(a: number[][][], b: number[][][]): number[][][] {
    const outside = (paths: number[][][]): Array<boolean | null> => {
      const normals = paths.map((path) => {
        const n = [0, 0, 0], o = path[0] ?? n;
        for (let i = 1; i < path.length; i++) V.cross(V.sub(path[i - 1], o), V.sub(path[i], o)).forEach((v, k) => { n[k] += v; });
        return n;
      });
      const main = normals.reduce((m, n) => (V.length(n) > V.length(m) ? n : m), [0, 0, 0]), size = V.dot(main, main);
      return normals.map((n) => { const d = V.dot(n, main); return Math.abs(d) <= 1e-9 * size ? null : d > 0; });
    };
    const kindA = outside(a), kindB = outside(b);
    const clashes = (order: number[]): number =>
      order.reduce((sum, j, i) => sum + (kindA[i] !== null && kindB[j] !== null && kindA[i] !== kindB[j] ? 1 : 0), 0);
    let order = b.map((_, j) => j);
    if (clashes(order) > 0) {
      // Each outline takes the first that is left of its kind; then what is left over.
      const left = new Set(order);
      const take = (fits: (j: number) => boolean): number => {
        for (const j of left) if (fits(j)) { left.delete(j); return j; }
        return -1;
      };
      const taken = kindA.map((kind) => (kind === null ? -1 : take((j) => kindB[j] === kind)));
      const none = taken.map((j, i) => (j < 0 && kindA[i] !== null ? take((k) => kindB[k] === null) : j));
      order = none.map((j) => (j < 0 ? take(() => true) : j));
    }
    if (b.length <= 32) {
      const centresA = a.map((path) => V.centerOfMass(path)), centresB = b.map((path) => V.centerOfMass(path));
      const way = (o: number[]): number => o.reduce((sum, j, i) => sum + V.length(V.sub(centresA[i], centresB[j])), 0);
      const most = clashes(order);
      let best = way(order) / 2;
      for (let turn = 1; turn < b.length; turn++) {
        const turned = b.map((_, i) => (i + turn) % b.length), length = way(turned);
        if (length < best && clashes(turned) <= most) { best = length; order = turned; }
      }
    }
    return order.map((j) => b[j]);
  }

  // Try each of the nSub cyclic rotations of `b`'s subpath order, scoring by
  // total centroid-to-centroid travel distance against `a`'s order, and keep
  // the minimum -- O(n^2), capped at nSub<=32 (falls back to identity order
  // above that, avoiding a perf blowup on pathological many-subpath shapes).
  // Scope is deliberately narrow: subpath ORDER only, not a full permutation/
  // Hungarian assignment, and not the deeper within-subpath starting-vertex
  // twist (a separate, not-yet-scoped follow-up).
  static _bestSubpathRotation(a: number[][][], b: number[][][]): number[][][] {
    const nSub = a.length;
    if (nSub > 32) return b;
    const aCentroids = a.map((sp) => V.centerOfMass(sp));
    const bCentroids = b.map((sp) => V.centerOfMass(sp));
    const dist = (p: number[], q: number[]): number => {
      const dx = p[0] - q[0], dy = p[1] - q[1], dz = (p[2] ?? 0) - (q[2] ?? 0);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };
    let bestRotation = 0;
    let bestScore = Infinity;
    for (let r = 0; r < nSub; r++) {
      let score = 0;
      for (let i = 0; i < nSub; i++) score += dist(aCentroids[i], bCentroids[(i + r) % nSub]);
      if (score < bestScore) { bestScore = score; bestRotation = r; }
    }
    if (bestRotation === 0) return b;
    const rotated: number[][][] = [];
    for (let i = 0; i < nSub; i++) rotated.push(b[(i + bestRotation) % nSub]);
    return rotated;
  }

  // Grow a single subpath's bezier list to exactly `nCurves` curves by
  // subdividing existing curves (shape-preserving); pads empty subpaths.
  static _growSubpath(sp: number[][], nCurves: number): number[][] {
    const existing = Math.floor((sp.length - 1) / 3);
    if (existing === 0) {
      const only = sp[0] ?? [0, 0, 0];
      const out: number[][] = [V.clone(only)];
      for (let i = 0; i < nCurves; i++) out.push(V.clone(only), V.clone(only), V.clone(only));
      return out;
    }
    if (existing >= nCurves) {
      return sp.map((p) => V.clone(p));
    }
    const add = nCurves - existing;
    const factors = new Array(existing).fill(1);
    for (let i = 0; i < add; i++) factors[i % existing] += 1;
    const out: number[][] = [V.clone(sp[0])];
    for (let i = 0; i < existing; i++) {
      const curve = [sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]];
      const f = factors[i];
      if (f <= 1) {
        out.push(V.clone(curve[1]), V.clone(curve[2]), V.clone(curve[3]));
      } else {
        const sub = subdivideBezier(curve, f);
        for (let k = 0; k < f; k++) out.push(sub[4 * k + 1], sub[4 * k + 2], sub[4 * k + 3]);
      }
    }
    return out;
  }

  interpolate(start: any, target: any, alpha: number): this {
    const n = Math.min(this.points.length, start.points.length, target.points.length);
    for (let i = 0; i < n; i++) this.points[i] = V.lerp(start.points[i] as number[], target.points[i] as number[], alpha);
    this.fillColor = Color.lerp(start.fillColor, target.fillColor, alpha);
    this.strokeColor = Color.lerp(start.strokeColor, target.strokeColor, alpha);
    this.fillOpacity = start.fillOpacity + (target.fillOpacity - start.fillOpacity) * alpha;
    this.strokeOpacity = start.strokeOpacity + (target.strokeOpacity - start.strokeOpacity) * alpha;
    this.strokeWidth = start.strokeWidth + (target.strokeWidth - start.strokeWidth) * alpha;
    if (start.strokeDash || target.strokeDash) {
      this.strokeDash = lerpStrokeDash(start.strokeDash, target.strokeDash, alpha);
    }
    if (start.gradientColors?.length || target.gradientColors?.length) {
      const gradient = lerpGradient(start, target, alpha);
      this.gradientColors = gradient?.colors.map((c) => Color.parse(c));
      this.sheenDirection = [...(gradient?.direction ?? target.sheenDirection)];
      if (gradient?.shape || this.gradientShape) this.gradientShape = gradient?.shape;
    }
    if (start.effects || target.effects) {
      this.effects = lerpEffects(start.effects, target.effects, alpha);
    }
    interpolateLook(this as any, start, target, alpha);
    const closed = (alpha < 1 ? start : target)._closed;
    if (closed) this._closed = closed;
    else if (this._closed) this._closed = undefined;
    const sn = Math.min(this.submobjects.length, start.submobjects.length, target.submobjects.length);
    for (let i = 0; i < sn; i++) this.submobjects[i].interpolate(start.submobjects[i], target.submobjects[i], alpha);
    return this;
  }

  _repeatOwnPoints(count: number): void {
    const n = this.points.length;
    const starts = this.subpathStarts.length ? this.subpathStarts : [0];
    super._repeatOwnPoints(count);
    const out: number[] = [];
    for (let k = 0; k < count; k++) for (const s of starts) out.push(s + k * n);
    this.subpathStarts = out;
  }

  _makeGroup(mobs: Mobject[]): Mobject {
    return mobs.every((m) => m instanceof VMobject) ? new VGroup(...mobs) : super._makeGroup(mobs);
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    c.strokeColor = Color.parse(this.strokeColor);
    c.fillColor = Color.parse(this.fillColor);
    c.backgroundStrokeColor = Color.parse(this.backgroundStrokeColor);
    c.subpathStarts = [...this.subpathStarts];
    c.sheenDirection = [...this.sheenDirection];
    c.gradientColors = this.gradientColors
      ? this.gradientColors.map((g) => Color.parse(g))
      : undefined;
    return c;
  }
}

// A plain container of VMobjects (manim's VGroup).
export class VGroup extends VMobject {
  constructor(...mobs: (Mobject | Mobject[])[]) {
    super();
    this.add(...mobs);
  }

  get(i: number): Mobject { return this.submobjects[i]; }
}
