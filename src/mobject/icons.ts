// Explainer icons, drawn as plain vector paths (no bundled SVG, no font):
// Checkmark, Exmark, and the two bubbles (SpeechBubble, ThoughtBubble) with
// their shared Bubble base. Named after ManimGL's `svg/drawings.py`, which
// builds the same shapes from TeX dingbats and SVG files; these are original
// outlines, so they render identically in Node and the browser and need
// neither MathJax nor an asset.

import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Mobject } from "./Mobject.ts";
import { Polygon } from "./geometry.ts";
import * as V from "../core/math/vector.ts";
import { GREEN, RED, WHITE, BLACK } from "../core/color.ts";
import type { CopyOptions } from "./Mobject.ts";

export interface IconConfig extends VMobjectConfig {
  /** Height in scene units (default 0.5, about one line of text). */
  height?: number;
  /** Where the icon's center goes (default: the origin). */
  point?: number[];
}

/** Outline of a polyline drawn `thickness` wide with mitred joins and square ends: left side out, right side back. */
function thickPolyline(path: number[][], thickness: number): number[][] {
  const h = thickness / 2;
  const normals: number[][] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const dx = path[i + 1][0] - path[i][0], dy = path[i + 1][1] - path[i][1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([-dy / len, dx / len]);
  }
  const side = (sign: number): number[][] => path.map((p, i) => {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
    // Mitre: the point at distance h from both neighbouring segments.
    const mx = a[0] + b[0], my = a[1] + b[1];
    const k = (sign * h) / Math.max(1e-9, (mx * a[0] + my * a[1]) / 2) / 2;
    return [p[0] + mx * k, p[1] + my * k, 0];
  });
  return [...side(1), ...side(-1).reverse()];
}

function finishIcon(icon: VMobject, config: IconConfig): void {
  icon.setHeight(config.height ?? 0.5);
  icon.moveTo(config.point ?? V.ORIGIN);
}

/** A filled tick (ManimGL `Checkmark`). Green by default. */
export class Checkmark extends Polygon {
  constructor(config: IconConfig = {}) {
    super(thickPolyline([[-0.5, 0.05, 0], [-0.15, -0.35, 0], [0.5, 0.45, 0]], 0.17), {
      color: GREEN, fillOpacity: 1, strokeWidth: 0, ...config,
    });
    finishIcon(this, config);
  }
}

/** A filled diagonal cross (ManimGL `Exmark`). Red by default. To cross out another mobject, use `Cross`. */
export class Exmark extends Polygon {
  constructor(config: IconConfig = {}) {
    // A plus sign with arms of half-width a, turned 45 degrees.
    const a = 0.12, l = 0.6;
    const plus = [[a, a], [a, l], [-a, l], [-a, a], [-l, a], [-l, -a], [-a, -a], [-a, -l], [a, -l], [a, -a], [l, -a], [l, a]];
    const c = Math.SQRT1_2;
    super(plus.map(([x, y]) => [c * (x - y), c * (x + y), 0]), {
      color: RED, fillOpacity: 1, strokeWidth: 0, ...config,
    });
    finishIcon(this, config);
  }
}

export interface BubbleConfig extends VMobjectConfig {
  /** Body width. Default: fitted to `content`, else 3. */
  width?: number;
  /** Body height, without the tail. Default: fitted to `content`, else 2. */
  height?: number;
  /** The side the tail leaves on: `LEFT` (default) or `RIGHT`. Only the x sign is read. */
  direction?: number[];
  /** A mobject to place inside the body and add as a submobject. */
  content?: Mobject;
  /** Space between `content` and the body's edge (default 0.3). */
  buff?: number;
  /** Where the body's center goes (default: the origin). */
  point?: number[];
}

/** Handle length that makes a cubic Bezier quarter turn of radius 1 a circular arc. */
const KAPPA = 0.5522847498;

/**
 * Shared behaviour of `SpeechBubble` and `ThoughtBubble` (ManimGL `Bubble`): a body with a tail whose end, the tip,
 * points at the speaker. Not meant to be constructed directly; it has no outline of its own.
 */
export class Bubble extends VMobject {
  /** The side the tail leaves on, `-1` (left) or `1` (right), as constructed. */
  readonly directionSign: -1 | 1;
  /** The mobject placed inside the body, if any. */
  content: Mobject | null = null;
  /** Indices of the points whose mean is the tip. */
  protected _tipPoints: number[] = [];
  /** Indices of points placed evenly around the body (the tail left out), whose mean is the body's center. */
  protected _bodyPoints: number[] = [];
  protected _buff: number;

  constructor(config: BubbleConfig = {}) {
    const { width: _w, height: _h, direction, content: _c, buff, point: _p, ...style } = config;
    super({ strokeColor: WHITE, strokeWidth: 3, fillColor: BLACK, fillOpacity: 0.8, ...style });
    this.directionSign = (direction?.[0] ?? -1) > 0 ? 1 : -1;
    this._buff = buff ?? 0.3;
  }

  /** Body size for the configured width/height, else fitted to the content, else `fallback`. */
  protected _bodySize(config: BubbleConfig, fit: (w: number, h: number) => [number, number], fallback: [number, number]): [number, number] {
    const fitted = config.content
      ? fit(config.content.getWidth() + 2 * this._buff, config.content.getHeight() + 2 * this._buff)
      : fallback;
    return [config.width ?? fitted[0], config.height ?? fitted[1]];
  }

  protected _finish(config: BubbleConfig): void {
    if (config.point) this.shift(V.sub(config.point, this.getBodyCenter()));
    if (config.content) this.addContent(config.content);
  }

  /** The end of the tail: the point that goes next to the speaker. Follows shifts, scales and rotations of the bubble. */
  getTip(): number[] {
    return this._mean(this._tipPoints);
  }

  protected _mean(indices: number[]): number[] {
    const sum = [0, 0, 0];
    for (const i of indices) for (let k = 0; k < 3; k++) sum[k] += this.points[i][k];
    return sum.map((v) => v / Math.max(1, indices.length));
  }

  /** Center of the body, where content goes (the tail is not counted). */
  getBodyCenter(): number[] {
    return this._mean(this._bodyPoints);
  }

  /** Move the whole bubble (and its content) so the tip is at `point`. */
  moveTipTo(point: number[]): this {
    return this.shift(V.sub(point, this.getTip()));
  }

  /**
   * Put the tip on a speaker: for a mobject, its upper corner on the side away from the tail (a bubble whose tail
   * leaves on the left sits up and to the right of the speaker, as in ManimGL); for a point, that point.
   */
  pinTo(target: Mobject | number[]): this {
    if (target instanceof Mobject) return this.moveTipTo(target.getCorner([-this.directionSign, 1, 0]));
    return this.moveTipTo(target);
  }

  /** Center `mobject` in the body without adding it. */
  positionMobjectInside(mobject: Mobject): this {
    mobject.moveTo(this.getBodyCenter());
    return this;
  }

  /** Center `mobject` in the body and add it as a submobject, replacing earlier content. */
  addContent(mobject: Mobject): this {
    if (this.content) this.remove(this.content);
    this.positionMobjectInside(mobject);
    this.content = mobject;
    this.add(mobject);
    return this;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    const at = this.content ? this.submobjects.indexOf(this.content) : -1;
    c.content = at >= 0 ? c.submobjects[at] : null;
    return c;
  }
}

export interface SpeechBubbleConfig extends BubbleConfig {
  /** Corner radius of the body (default 0.3, at most half the shorter side). */
  cornerRadius?: number;
  /** How far the tail reaches below the body (default 0.6). */
  tailHeight?: number;
}

/** A rounded box with a pointed tail (ManimGL `SpeechBubble`), one closed path. */
export class SpeechBubble extends Bubble {
  constructor(config: SpeechBubbleConfig = {}) {
    const { cornerRadius, tailHeight, ...bubble } = config;
    super(bubble);
    const [w, h] = this._bodySize(config, (cw, ch) => [Math.max(cw, 1.2), Math.max(ch, 0.8)], [3, 2]);
    const r = Math.max(0, Math.min(cornerRadius ?? 0.3, w / 2, h / 2));
    const tail = tailHeight ?? 0.6;
    const s = this.directionSign;
    const x = w / 2, y = h / 2, k = r * KAPPA;
    // The tail leaves the bottom edge near the `direction` side and leans further that way.
    const flat = Math.max(0, w - 2 * r);
    const near = s * (x - r - 0.1 * flat), far = s * (x - r - 0.35 * flat);
    const tip = [s * (x - r + 0.05 * flat), -y - tail, 0];
    // Mirror the outline for a tail on the right, so both directions are drawn in the same order.
    const m = (px: number, py: number): number[] => [-s * px, py, 0];
    // Counter-clockwise for the left-hand tail, starting on the bottom edge on the far side of the tail.
    this.startNewPath(m(x - r, -y));
    this.addCubicBezier(m(x - r + k, -y), m(x, -y + r - k), m(x, -y + r));
    this.addLineTo(m(x, y - r));
    this.addCubicBezier(m(x, y - r + k), m(x - r + k, y), m(x - r, y));
    this.addLineTo(m(-x + r, y));
    this.addCubicBezier(m(-x + r - k, y), m(-x, y - r + k), m(-x, y - r));
    this.addLineTo(m(-x, -y + r));
    this.addCubicBezier(m(-x, -y + r - k), m(-x + r - k, -y), m(-x + r, -y));
    this.addLineTo([near, -y, 0]);
    this.addLineTo(tip);
    this._tipPoints = [this.points.length - 1];
    this.addLineTo([far, -y, 0]);
    this.close();
    // The eight anchors where the corners meet the sides: symmetric about the body's center.
    this._bodyPoints = Array.from({ length: 8 }, (_, i) => 3 * i);
    this._finish(config);
  }
}

export interface ThoughtBubbleConfig extends BubbleConfig {
  /** Number of bumps around the cloud (default 9, at least 5). */
  bumps?: number;
  /** How far the trail of small bubbles reaches below the body (default 0.9). */
  tailHeight?: number;
}

/** A cloud with a trail of three shrinking bubbles (ManimGL `ThoughtBubble`): four subpaths of one mobject. */
export class ThoughtBubble extends Bubble {
  constructor(config: ThoughtBubbleConfig = {}) {
    const { bumps, tailHeight, ...bubble } = config;
    super(bubble);
    // Content sits inside the ellipse the bumps stand on, so the ellipse is the content's box times sqrt(2).
    const [w, h] = this._bodySize(config, (cw, ch) => [Math.max(cw * Math.SQRT2, 1.6), Math.max(ch * Math.SQRT2, 1.1)], [3, 2]);
    const n = Math.max(5, Math.round(bumps ?? 9));
    const tail = tailHeight ?? 0.9;
    const s = this.directionSign;
    const rx = w / 2, ry = h / 2;
    const on = (a: number, grow = 1): number[] => [rx * grow * Math.cos(a), ry * grow * Math.sin(a), 0];
    const step = (2 * Math.PI) / n;
    // Each bump is one cubic between neighbouring points of the ellipse, its handles pushed outwards.
    this.startNewPath(on(0));
    for (let i = 0; i < n; i++) {
      const a = i * step;
      this.addCubicBezier(on(a + 0.12 * step, 1.32), on(a + 0.88 * step, 1.32), on(i + 1 === n ? 0 : a + step));
    }
    // The bumps' anchors are evenly spaced on the ellipse (the last one repeats the first).
    this._bodyPoints = Array.from({ length: n }, (_, i) => 3 * i);
    // The trail: three circles from under the body towards the thinker, each smaller than the last.
    const radii = [0.2, 0.13, 0.08].map((r) => r * Math.min(1, ry));
    const fromY = -ry * 1.35 - radii[0];
    const from = [s * 0.45 * rx, fromY, 0];
    const to = [s * (0.45 * rx + 0.55 * tail), Math.min(-ry - tail, fromY - 2 * radii[0]), 0];
    radii.forEach((r, i) => {
      const t = i / (radii.length - 1);
      const c = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, 0];
      const k = r * KAPPA;
      const start = this.points.length;
      this.startNewPath([c[0] + r, c[1], 0]);
      this.addCubicBezier([c[0] + r, c[1] + k, 0], [c[0] + k, c[1] + r, 0], [c[0], c[1] + r, 0]);
      this.addCubicBezier([c[0] - k, c[1] + r, 0], [c[0] - r, c[1] + k, 0], [c[0] - r, c[1], 0]);
      this.addCubicBezier([c[0] - r, c[1] - k, 0], [c[0] - k, c[1] - r, 0], [c[0], c[1] - r, 0]);
      this.addCubicBezier([c[0] + k, c[1] - r, 0], [c[0] + r, c[1] - k, 0], [c[0] + r, c[1], 0]);
      // The tip is the center of the last circle: the mean of its right, top, left and bottom anchors.
      if (i === radii.length - 1) this._tipPoints = [start, start + 3, start + 6, start + 9];
    });
    this._finish(config);
  }
}
