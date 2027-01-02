// ManimGL's DotCloud (mobject/types/dot_cloud.py): many dots as ONE mobject.
// Its `points` are the dot centres; each dot has a radius and a colour. The
// Canvas and SVG renderers draw it in one pass (see `_isDotCloud` there), so a
// thousand dots cost one mobject, not a thousand `Dot`s.

import { isNamed } from "../core/number_arg.ts";
import { isCutAway } from "../renderer/solid_look.ts";
import { Mobject } from "./Mobject.ts";
import type { MobjectConfig, BoundingBox } from "./Mobject.ts";
import { Color, GREY, YELLOW } from "../core/color.ts";
import type { ColorLike } from "../core/types.ts";

/** Configuration for {@link DotCloud}. */
export interface DotCloudConfig extends MobjectConfig {
  /** Radius of every dot, in scene units. Default 0.05 (ManimGL's default). */
  radius?: number;
  /** One radius per dot; see {@link DotCloud.setRadii}. Overrides `radius`. */
  radii?: number[];
  /** One colour per dot; see {@link DotCloud.setColors}. Overrides `color`. */
  colors?: ColorLike[];
  /** Above 0 the dots fade out towards their rim, as ManimGL's `glow_factor`: opacity times (1 - r)^glowFactor. Default 0. */
  glowFactor?: number;
}

/** Options for {@link DotCloud.toGrid}. */
export interface DotCloudGridOptions {
  /** Layers along z. Default 1. */
  nLayers?: number;
  /** Gap between neighbouring dots as a multiple of the dot diameter, for all three directions. */
  buffRatio?: number;
  /** As `buffRatio`, horizontal only. Default 1. */
  hBuffRatio?: number;
  /** As `buffRatio`, vertical only. Default 1. */
  vBuffRatio?: number;
  /** As `buffRatio`, between layers only. Default 1. */
  dBuffRatio?: number;
  /** Height the finished grid is scaled to (dots included), or `null` to keep the dot size. Default 6. */
  height?: number | null;
}

/** One dot as a renderer draws it: pixel centre, pixel radius, colour and alpha. */
export interface ProjectedDot {
  x: number;
  y: number;
  r: number;
  color: Color;
  alpha: number;
}

/**
 * @internal How a glowing or shaded dot is filled: circles around
 * `at` (from the center, y down) that grow to `radius`. Both are in radii of
 * the dot, and the dot's outline cuts the circles off.
 */
export interface DotGradient {
  at: [number, number];
  radius: number;
  stops: Array<{ offset: number; color: Color; alpha: number }>;
}

// Where ManimGL's light is, seen by the camera: upper left, in front.
const LIGHT = [-1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)];
const STOPS = 16;
/** @internal The same with y up. */
export const DOT_LIGHT: [number, number, number] = [LIGHT[0], -LIGHT[1], LIGHT[2]];

// ManimGL's add_light() for the point (x, y) of a unit ball that faces the camera.
function shade(color: Color, [reflectiveness, gloss, shadow]: number[], x: number, y: number): Color {
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  const lit = x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2];
  const mirrored = 2 * lit * z - LIGHT[2];
  const bright = Math.max(lit, 0) * reflectiveness + gloss * Math.exp(-3 * (1 - mirrored) ** 2);
  const out = Color.lerp(color, new Color(1, 1, 1, color.a), Math.min(1, bright));
  return lit < 0 ? Color.lerp(out, new Color(0, 0, 0, color.a), Math.min(1, -lit * shadow)) : out;
}

// ManimGL's resize_with_interpolation: stretch a list to `length` entries,
// blending between neighbours.
function resizeWithInterpolation<T>(values: T[], length: number, lerp: (a: T, b: T, t: number) => T): T[] {
  if (values.length === length) return values.slice();
  if (values.length === 0 || length === 0) return [];
  if (values.length === 1) return Array.from({ length }, () => values[0]);
  const out: T[] = [];
  for (let i = 0; i < length; i++) {
    const at = length === 1 ? 0 : (i * (values.length - 1)) / (length - 1);
    const lo = Math.min(Math.floor(at), values.length - 1);
    const hi = Math.min(lo + 1, values.length - 1);
    out.push(lerp(values[lo], values[hi], at - lo));
  }
  return out;
}

const lerpNumber = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Many dots as one mobject (ManimGL's `DotCloud`).
 *
 * ```ts
 * const cloud = new DotCloud(points, { radius: 0.04, color: BLUE });
 * cloud.setColors([BLUE, RED]);              // a gradient along the points
 * const grid = new DotCloud().toGrid(20, 30); // 600 dots
 * ```
 *
 * `points` holds the centres, so `shift`, `rotate`, `applyFunction` and
 * `.animate` move the dots as they move any mobject's points. The radius is in
 * scene units: under a 3D camera a dot further away is drawn smaller.
 */
export class DotCloud extends Mobject {
  /** @internal Renderer dispatch flag. */
  _isDotCloud = true;
  /** One radius for every dot (length 1), or one per dot. */
  radii: number[];
  /** One colour per dot, or `null` when every dot has the mobject's colour. */
  dotColors: Color[] | null;
  /** See {@link DotCloudConfig.glowFactor}. */
  glowFactor: number;
  /** Reflectiveness, gloss and shadow of {@link DotCloud.make3d}, or `null` for flat dots. */
  shading: [number, number, number] | null;

  constructor(points: number[][] = [], config: DotCloudConfig = {}) {
    super({ ...config, color: config.color ?? GREY });
    this.points = points.map((p) => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]);
    this.radii = [config.radius ?? 0.05];
    this.dotColors = null;
    this.glowFactor = config.glowFactor ?? 0;
    this.shading = null;
    if (config.radii) this.setRadii(config.radii);
    if (config.colors) this.setColors(config.colors);
  }

  /** How many dots there are. */
  getNumPoints(): number {
    return this.points.length;
  }

  /** Replace the centres (ManimGL `set_points`). Per-dot radii and colours are stretched to the new count. */
  setPoints(points: number[][]): this {
    this.points = points.map((p) => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]);
    if (this.radii.length > 1) this.radii = resizeWithInterpolation(this.radii, this.points.length, lerpNumber);
    if (this.dotColors) this.dotColors = resizeWithInterpolation(this.dotColors, this.points.length, (a, b, t) => Color.lerp(a, b, t));
    return this;
  }

  // --- radii ------------------------------------------------------------------
  /** The radius of dot `i`. */
  radiusAt(i: number): number {
    const n = this.radii.length;
    return n === 1 ? this.radii[0] : this.radii[Math.min(i, n - 1)] ?? 0;
  }

  /**
   * Give each dot its own radius (ManimGL `set_radii`). A list shorter or
   * longer than the dots is stretched over them, blending between
   * neighbours, so `[0.02, 0.1]` grows along the cloud.
   */
  setRadii(radii: number[]): this {
    if (radii.length === 0) throw new Error("DotCloud.setRadii needs at least one radius.");
    this.radii = radii.length === 1 ? [radii[0]] : resizeWithInterpolation(radii, this.points.length, lerpNumber);
    if (this.radii.length === 0) this.radii = [radii[0]];
    return this;
  }

  /** The radii, one per dot (ManimGL `get_radii`). */
  getRadii(): number[] {
    return this.points.map((_, i) => this.radiusAt(i));
  }

  /** One radius for every dot (ManimGL `set_radius`). */
  setRadius(radius: number): this {
    this.radii = [radius];
    return this;
  }

  /** The largest radius (ManimGL `get_radius`). */
  getRadius(): number {
    let max = 0;
    for (const r of this.radii) if (r > max) max = r;
    return max;
  }

  /** Multiply every radius (ManimGL `scale_radii`). */
  scaleRadii(factor: number): this {
    this.radii = this.radii.map((r) => r * factor);
    return this;
  }

  // --- look -------------------------------------------------------------------
  /** ManimGL `set_glow_factor`: 0 for plain dots; the larger, the smaller the bright core. */
  setGlowFactor(glowFactor: number): this {
    this.glowFactor = glowFactor;
    return this;
  }

  /** ManimGL `get_glow_factor`. */
  getGlowFactor(): number {
    return this.glowFactor;
  }

  /**
   * ManimGL `make_3d(reflectiveness, gloss, shadow)`: draw the dots as balls lit
   * from the upper left. It is a gradient that imitates ManimGL's light, and it
   * does not show on dots that glow. The light stays at the upper left of the
   * picture; it does not follow a 3D camera. The dots do not hide what is behind them
   * by depth; draw order decides, as for every mobject that is not a surface.
   */
  make3d({ reflectiveness = 0.5, gloss = 0.1, shadow = 0.2 }: { reflectiveness?: number; gloss?: number; shadow?: number } = {}): this {
    this.shading = [reflectiveness, gloss, shadow];
    return this;
  }

  /** @internal The fill of a dot, or `null` when it is one flat color. */
  _dotGradient(color: Color, alpha: number): DotGradient | null {
    const offsets = Array.from({ length: STOPS + 1 }, (_, i) => i / STOPS);
    if (this.glowFactor > 0) return { at: [0, 0], radius: 1, stops: offsets.map((t) => ({ offset: t, color, alpha: alpha * (1 - t) ** this.glowFactor })) };
    if (!this.shading) return null;
    const at: [number, number] = [LIGHT[0], LIGHT[1]];
    const radius = 1 + Math.hypot(...at);
    // Along the line from the brightest point to the far rim.
    return { at, radius, stops: offsets.map((t) => {
      const s = 1 - (radius * t) / (radius - 1);
      return { offset: t, color: shade(color, this.shading!, at[0] * s, at[1] * s), alpha };
    }) };
  }

  // --- colours ----------------------------------------------------------------
  /** The colour of dot `i`. */
  colorAt(i: number): Color {
    const c = this.dotColors;
    return c && c.length ? c[Math.min(i, c.length - 1)] : this._color;
  }

  /**
   * Give each dot its own colour. A list shorter or longer than the dots is
   * stretched over them, blending between neighbours, so two colours make a
   * gradient along the cloud (as a colour list does in ManimGL's `set_color`).
   */
  setColors(colors: ColorLike[]): this {
    if (colors.length === 0) throw new Error("DotCloud.setColors needs at least one colour.");
    const parsed = colors.map((c) => Color.parse(c));
    if (parsed.length === 1) return this.setColor(parsed[0]);
    this.dotColors = resizeWithInterpolation(parsed, this.points.length, (a, b, t) => Color.lerp(a, b, t));
    if (this.dotColors.length === 0) this.dotColors = parsed;
    return this;
  }

  /** The colours, one per dot. */
  getColors(): Color[] {
    return this.points.map((_, i) => this.colorAt(i));
  }

  /** One colour for every dot; drops any per-dot colours. */
  setColor(color: ColorLike): this {
    this.dotColors = null;
    return super.setColor(color);
  }

  // --- layout -----------------------------------------------------------------
  /**
   * Replace the dots with an `nRows` by `nCols` (by `nLayers`) grid, centred
   * on the origin (ManimGL `to_grid`). Dot 0 is bottom-left; the index runs
   * along a row, then up the rows, then through the layers. Neighbours are
   * `diameter * (1 + buffRatio)` apart, then the whole grid, dots included, is
   * scaled to `height`.
   */
  toGrid(nRows: number, nCols: number, options: DotCloudGridOptions = {}): this {
    const nLayers = options.nLayers ?? 1;
    const ratios = [
      options.buffRatio ?? options.hBuffRatio ?? 1,
      options.buffRatio ?? options.vBuffRatio ?? 1,
      options.buffRatio ?? options.dBuffRatio ?? 1,
    ];
    const radius = this.getRadius();
    const counts = [nCols, nRows, nLayers];
    const steps = ratios.map((ratio) => 2 * radius * (1 + ratio));
    const points: number[][] = [];
    for (let layer = 0; layer < nLayers; layer++) {
      for (let row = 0; row < nRows; row++) {
        for (let col = 0; col < nCols; col++) {
          const index = [col, row, layer];
          points.push(index.map((k, dim) => (k - (counts[dim] - 1) / 2) * steps[dim]));
        }
      }
    }
    this.setPoints(points);
    this.setRadius(radius);
    const height = options.height === undefined ? 6 : options.height;
    if (height != null && this.getHeight() > 0) this.setHeight(height);
    return this.center();
  }

  // --- Mobject overrides ------------------------------------------------------
  /** The box around the dots, radii included (as ManimGL's does). */
  getBoundingBox(): BoundingBox {
    if (this.points.length === 0) return super.getBoundingBox();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    this.points.forEach((p, i) => {
      const r = this.radiusAt(i);
      for (let d = 0; d < 3; d++) {
        if (p[d] - r < min[d]) min[d] = p[d] - r;
        if (p[d] + r > max[d]) max[d] = p[d] + r;
      }
    });
    for (const sub of this.submobjects) {
      const box = sub.getBoundingBox();
      for (let d = 0; d < 3; d++) {
        if (box.min[d] < min[d]) min[d] = box.min[d];
        if (box.max[d] > max[d]) max[d] = box.max[d];
      }
    }
    return { min, max };
  }

  /**
   * Scale the centres and, unless `scaleRadii` is false, the radii with them
   * (ManimGL `scale(scale_factor, scale_radii=True)`). A per-axis factor
   * stretches the centres only.
   */
  scale(
    factor: number | number[] | { scaleFactor: number | number[]; aboutPoint?: number[]; scaleRadii?: boolean },
    opts: { aboutPoint?: number[]; scaleRadii?: boolean } = {},
  ): this {
    if (isNamed(factor) && factor.scaleFactor !== undefined) return this.scale(factor.scaleFactor, { ...factor, ...opts });
    return super.scale(factor, opts);
  }

  /** @internal Called by the `scale()` of this cloud, and of a group it is in. */
  _scaleRadii(factor: number): void {
    this.scaleRadii(factor);
  }

  copy(): this {
    const c = super.copy();
    c.radii = this.radii.slice();
    c.glowFactor = this.glowFactor;
    c.shading = this.shading ? [...this.shading] : null;
    c.dotColors = this.dotColors ? this.dotColors.map((col) => Color.parse(col)) : null;
    return c;
  }

  interpolate(start: Mobject, target: Mobject, alpha: number): this {
    if (start instanceof DotCloud && target instanceof DotCloud && start.points.length !== target.points.length) {
      // As many dots as the larger one has: each dot of the smaller one stands for several, which part or meet on
      // the way. At the ends there are only its own again.
      const [a, b] = alpha === 0 ? [start, start] : alpha === 1 ? [target, target] : [start, target];
      const count = Math.max(a.points.length, b.points.length), from = a._stretched(count), to = b._stretched(count);
      this.points = from.points.map((p) => [...p]);
      return this.interpolate(from, to, alpha);
    }
    super.interpolate(start, target, alpha);
    if (!(start instanceof DotCloud) || !(target instanceof DotCloud)) return this;
    const n = this.points.length;
    const uniform = start.radii.length === 1 && target.radii.length === 1;
    this.radii = uniform
      ? [lerpNumber(start.radii[0], target.radii[0], alpha)]
      : Array.from({ length: n }, (_, i) => lerpNumber(start.radiusAt(i), target.radiusAt(i), alpha));
    this.glowFactor = lerpNumber(start.glowFactor, target.glowFactor, alpha);
    const [from, to] = [start.shading ?? [0, 0, 0], target.shading ?? [0, 0, 0]];
    this.shading = start.shading || target.shading ? [0, 1, 2].map((k) => lerpNumber(from[k], to[k], alpha)) as [number, number, number] : null;
    this.dotColors = start.dotColors || target.dotColors
      ? Array.from({ length: n }, (_, i) => Color.lerp(start.colorAt(i), target.colorAt(i), alpha))
      : null;
    return this;
  }

  // This cloud with `count` dots: each one several times, its neighbors next to it. An empty one gets its center.
  private _stretched(count: number): DotCloud {
    const n = this.points.length;
    if (n === count) return this;
    const at = Array.from({ length: count }, (_, i) => Math.floor((i * n) / count));
    const like: DotCloud = Object.create(this);
    like.points = n ? at.map((i) => this.points[i]) : at.map(() => this.getCenter());
    if (this.radii.length > 1) like.radii = at.map((i) => this.radiusAt(i));
    if (n === 0) like.radii = [0];
    if (this.dotColors) like.dotColors = at.map((i) => this.colorAt(i));
    return like;
  }

  /** @internal What the scene's content fingerprint cannot see from the points alone. */
  _fingerprintExtra(): string {
    const colors = this.dotColors ? this.dotColors.map((c) => c.toHex()).join("") : this._color.toHex();
    const look = this.glowFactor > 0 || this.shading ? `:${this.glowFactor}:${this.shading ?? ""}` : "";
    return `dots:${this.radii.map((r) => Math.round(r * 1e4)).join(",")}:${colors}${look}`;
  }

  /**
   * @internal The dots as a renderer draws them, in draw order: projected by
   * `camera`, with the radius in pixels at each dot's own depth. Under a 3D
   * camera the far dots come first.
   */
  _projectDots(camera: { toPixel(p: number[]): [number, number]; projectionDepth?: (p: number[]) => number }): ProjectedDot[] {
    const n = this.points.length;
    const opacity = this.opacity ?? 1;
    if (n === 0 || opacity <= 0) return [];
    // Pixels per scene unit at `p`, from the projection alone (no camera
    // internals, so it also holds while a renderer swaps `toPixel` out for a
    // flat or offset one). Step along each axis: the screen vectors v_d form
    // the projection's Jacobian J. For a rotation followed by a scale s,
    // J J^T = s^2 I. Perspective adds a term that slides an off-centre point
    // radially as it nears the camera, J J^T = s^2 I + g g^T, which only
    // raises the larger eigenvalue; the smaller one is still s^2.
    const EPS = 1e-3;
    const scaleAt = (p: number[], px: number, py: number): number => {
      let a = 0, b = 0, c = 0;
      for (let d = 0; d < 3; d++) {
        const q = [p[0], p[1], p[2]];
        q[d] += EPS;
        const [qx, qy] = camera.toPixel(q);
        const vx = qx - px, vy = qy - py;
        a += vx * vx; b += vx * vy; c += vy * vy;
      }
      const smaller = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      return Math.sqrt(Math.max(0, smaller)) / EPS;
    };
    const perspective = typeof camera.projectionDepth === "function";
    let order: number[] | null = null;
    if (perspective) {
      const depth = this.points.map((p) => camera.projectionDepth!(p));
      order = depth.map((_, i) => i).filter((i) => !isCutAway((this as any)._clipPlanes, this.points[i])).sort((i, j) => depth[i] - depth[j] || i - j);
    }
    let uniformScale = -1;
    const out: ProjectedDot[] = [];
    for (let k = 0; k < (order?.length ?? n); k++) {
      const i = order ? order[k] : k;
      const p = this.points[i];
      const [x, y] = camera.toPixel(p);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let scale: number;
      if (perspective) scale = scaleAt(p, x, y);
      else scale = uniformScale >= 0 ? uniformScale : (uniformScale = scaleAt(p, x, y));
      const r = this.radiusAt(i) * scale;
      if (!(r > 0) || !Number.isFinite(r)) continue;
      const color = this.colorAt(i);
      const alpha = opacity * (color.a ?? 1);
      if (alpha <= 0) continue;
      out.push({ x, y, r, color, alpha });
    }
    return out;
  }
}

/** ManimGL `TrueDot`: a {@link DotCloud} of one dot. `new TrueDot(p, { radius: 0.5 }).make3d()` is a ball. */
export class TrueDot extends DotCloud {
  constructor(center: number[] = [0, 0, 0], config: DotCloudConfig = {}) {
    super([center], config);
  }
}

/** ManimGL `GlowDots`: a {@link DotCloud} that glows. Yellow, radius 0.2 and `glowFactor` 2 by default. */
export class GlowDots extends DotCloud {
  constructor(points: number[][] = [], config: DotCloudConfig = {}) {
    super(points, { ...config, color: config.color ?? YELLOW, radius: config.radius ?? 0.2, glowFactor: config.glowFactor ?? 2 });
  }
}

/** ManimGL `GlowDot`: one dot of {@link GlowDots}. */
export class GlowDot extends GlowDots {
  constructor(center: number[] = [0, 0, 0], config: DotCloudConfig = {}) {
    super([center], config);
  }
}
