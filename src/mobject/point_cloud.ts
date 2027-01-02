// Manim CE's PMobject family (mobject/types/point_cloud_mobject.py): shapes made of many small points, each with a
// color of its own. They are DotClouds whose dots have a width in pixels of a 1080p picture, as strokes have.

import { DotCloud } from "./dot_cloud.ts";
import type { DotCloudConfig } from "./dot_cloud.ts";
import * as V from "../core/math/vector.ts";
import { Color, BLACK, WHITE, YELLOW } from "../core/color.ts";
import type { ColorLike } from "../core/types.ts";

/** Configuration for {@link PMobject}. */
export interface PMobjectConfig extends Omit<DotCloudConfig, "radius" | "radii"> {
  /** Width of each point, in the unit of stroke widths. Default 4. */
  strokeWidth?: number;
  /** `Mobject1D` and `Mobject2D`: points per scene unit. Default 10, and 25 for `Mobject2D`. */
  density?: number;
}

/** Configuration for {@link PointCloudDot}. */
export interface PointCloudDotConfig extends PMobjectConfig {
  center?: number[];
  /** Default 2. */
  radius?: number;
}

const xyz = (p: number[]): number[] => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
const radiusOf = (strokeWidth: number): number => (strokeWidth / 2) * (8 / 1080);

/** Many points as one mobject (CE `PMobject`). Scaling it moves the points apart and leaves their width. */
export class PMobject extends DotCloud {
  private _pointWidth: number;

  constructor({ strokeWidth = 4, density: _, ...config }: PMobjectConfig = {}) {
    super([], { ...config, color: config.color ?? WHITE, radius: radiusOf(strokeWidth) });
    this._pointWidth = strokeWidth;
  }

  private _each(change: (m: PMobject) => void): this {
    for (const m of this.getFamily()) if (m instanceof PMobject) change(m);
    return this;
  }

  // Keep the points at `indices`, in that order.
  private _pick(indices: number[]): void {
    const colors = this.dotColors && indices.map((i) => this.colorAt(i));
    this.points = indices.map((i) => this.points[i]);
    this.dotColors = colors;
  }

  /** Add points, in `color` (default: that of the mobject) or each in one of `colors`. */
  addPoints(points: number[][], { color, colors, alpha = 1 }: { color?: ColorLike; colors?: ColorLike[]; alpha?: number } = {}): this {
    if (colors && colors.length !== points.length) throw new Error(`addPoints(): ${points.length} points, but ${colors.length} colors`);
    const one = Color.parse(color ?? this._color);
    const added = colors ? colors.map((c) => Color.parse(c)) : points.map(() => new Color(one.r, one.g, one.b, (one.a ?? 1) * alpha));
    if (this.dotColors || colors || color !== undefined || alpha !== 1) this.dotColors = [...this.getColors(), ...added];
    this.points.push(...points.map(xyz));
    return this;
  }

  /** The width of the points. */
  getStrokeWidth(): number {
    return this._pointWidth;
  }

  setStrokeWidth(width: number): this {
    return this._each((m) => { m._pointWidth = width; m.setRadius(radiusOf(width)); });
  }

  /** The colors blend from the first point to the last. */
  setColorByGradient(...colors: ColorLike[]): this {
    return this.setColors(colors);
  }

  /** From `innerColor` in `center` (default: the middle) to `outerColor` at `radius` and beyond. */
  override setColorsByRadialGradient(center: number[] | null = null, radius = 1, innerColor: ColorLike = WHITE, outerColor: ColorLike = BLACK): this {
    const middle = xyz(center ?? this.getCenter());
    const from = Color.parse(innerColor), to = Color.parse(outerColor);
    return this._each((m) => { m.dotColors = m.points.map((p) => Color.lerp(from, to, Math.min(1, V.length(V.sub(p, middle)) / radius))); });
  }

  /** The colors of another cloud, point by point. */
  matchColors(other: DotCloud): this {
    return other.points.length ? this.setColors(other.getColors()) : this;
  }

  /** Remove the points for which `condition` is true. */
  filterOut(condition: (point: number[]) => boolean): this {
    return this._each((m) => m._pick(m.points.flatMap((p, i) => (condition(p) ? [] : [i]))));
  }

  /** Keep every `factor`-th point. */
  thinOut(factor = 5): this {
    if (!(Number.isInteger(factor) && factor > 0)) throw new RangeError(`thinOut(): the factor must be a whole number from 1, got ${String(factor)}`);
    return this._each((m) => m._pick(m.points.flatMap((_, i) => (i % factor === 0 ? [i] : []))));
  }

  /** Order the points by a number. Default: from left to right. Later points are drawn on top. */
  sortPoints(by: (point: number[]) => number = (p) => p[0]): this {
    return this._each((m) => {
      const keys = m.points.map(by);
      m._pick(keys.map((_, i) => i).sort((i, j) => keys[i] - keys[j] || i - j));
    });
  }

  override fadeTo(color: ColorLike, alpha: number, family = true): this {
    const to = Color.parse(color);
    return this._each((m) => {
      if (!family && m !== this) return;
      if (m.dotColors) m.dotColors = m.dotColors.map((c) => Color.lerp(c, to, alpha));
      m._color = Color.lerp(m._color, to, alpha);
    });
  }

  /** Take the points of all submobjects, and then the submobjects away. */
  ingestSubmobjects(): this {
    const clouds = this.getFamily().filter((m): m is DotCloud => m instanceof DotCloud);
    const points = clouds.flatMap((m) => m.points.map((p) => [...p])), colors = clouds.flatMap((m) => m.getColors());
    this.submobjects = [];
    this.points = points;
    this.dotColors = colors;
    return this;
  }

  /** The point at a share of the list of points, 0 to 1. */
  override pointFromProportion(alpha: number): number[] {
    return [...this.points[Math.max(0, Math.min(this.points.length - 1, Math.floor(alpha * (this.points.length - 1))))] ?? this.getCenter()];
  }

  /** The points of `whole` from share `a` to share `b`. */
  pointwiseBecomePartial(whole: PMobject, a: number, b: number): this {
    const from = Math.floor(a * whole.points.length), to = Math.floor(b * whole.points.length);
    const colors = whole.dotColors && whole.getColors().slice(from, to);
    this.points = whole.points.slice(from, to).map((p) => [...p]);
    this.dotColors = colors;
    return this;
  }

  /** @internal The width of the points is not scaled. */
  override _scaleRadii(): void {}

  override copy(): this {
    const c = super.copy();
    c._pointWidth = this._pointWidth;
    return c;
  }

  override interpolate(start: PMobject, target: PMobject, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (start instanceof PMobject && target instanceof PMobject) this._pointWidth = start._pointWidth + (target._pointWidth - start._pointWidth) * alpha;
    return this;
  }
}

function densityOf(mob: object, density: number): number {
  if (!(Number.isFinite(density) && density > 0)) throw new RangeError(`${mob.constructor.name}: density must be a number above 0, got ${String(density)}`);
  return density;
}

/** Points along lines (CE `Mobject1D`). */
export class Mobject1D extends PMobject {
  /** Points per scene unit. */
  density: number;

  constructor(config: PMobjectConfig = {}) {
    super(config);
    this.density = densityOf(this, config.density ?? 10);
  }

  /** Points from `start` towards `end`, `1 / density` apart. */
  addLine(start: number[], end: number[], color?: ColorLike): this {
    [start, end] = [xyz(start), xyz(end)];
    const length = V.length(V.sub(end, start)), step = 1 / this.density;
    const count = Math.max(1, Math.ceil(length / step - 1e-9));
    return this.addPoints(Array.from({ length: count }, (_, i) => V.lerp(start, end, length ? (i * step) / length : 0)), { color });
  }
}

/** Points that fill areas (CE `Mobject2D`): a base for your own. */
export class Mobject2D extends PMobject {
  /** Points per scene unit. */
  density: number;

  constructor(config: PMobjectConfig = {}) {
    super(config);
    this.density = densityOf(this, config.density ?? 25);
  }
}

/** A disc of points (CE `PointCloudDot`). Yellow, radius 2 and 10 points per unit by default. */
export class PointCloudDot extends Mobject1D {
  constructor({ center = [0, 0, 0], radius = 2, ...config }: PointCloudDotConfig = {}) {
    super({ strokeWidth: 2, ...config, color: config.color ?? YELLOW });
    if (!Number.isFinite(radius)) throw new RangeError(`PointCloudDot: radius must be a number, got ${String(radius)}`);
    const step = 1 / this.density, points: number[][] = [];
    for (let k = 1; k * step < radius - 1e-9; k++) {
      // As CE: the last point of a ring lies on its first one.
      const r = k * step, n = Math.floor((2 * Math.PI * (r + step)) / step + 1e-9);
      for (let i = 0; i < n; i++) {
        const angle = (2 * Math.PI * i) / (n - 1);
        points.push([center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle), center[2] ?? 0]);
      }
    }
    this.addPoints(points);
  }
}

/** Several clouds of points as one (CE `PGroup`). */
export class PGroup extends PMobject {
  constructor(...clouds: PMobject[]) {
    super();
    for (const c of clouds) if (!(c instanceof PMobject)) throw new TypeError(`PGroup: every member must be a PMobject, got ${(c as any)?.constructor?.name ?? String(c)}`);
    this.add(...clouds);
  }
}
