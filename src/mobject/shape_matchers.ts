// Shape matchers: mobjects that size/position themselves relative to another
// mobject. Mirrors ManimCommunity's manim/mobject/geometry/shape_matchers.py:
// SurroundingRectangle, BackgroundRectangle, Cross, Underline.

import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Mobject, _registerBackgroundRectangle } from "./Mobject.ts";
import { Rectangle, Line } from "./geometry.ts";
import { RoundedRectangle } from "./polygram.ts";
import * as V from "../core/math/vector.ts";
import { YELLOW, RED } from "../core/color.ts";
import { config as defaultConfig } from "../_config.ts";
import type { ColorLike } from "../core/types.ts";

export interface SurroundingRectangleConfig extends VMobjectConfig {
  /** Space around the target: one number, or `[x, y]` for the sides and for the top and bottom. */
  buff?: number | [number, number];
  /** One radius, or one per corner: upper left, lower left, lower right, upper right (repeated as needed). */
  cornerRadius?: number | number[];
}

/** Size and centre of the box around one mobject or several. */
function boundsOf(target: Mobject | Mobject[]): { width: number; height: number; center: number[] } {
  if (!Array.isArray(target)) {
    return { width: target.getWidth(), height: target.getHeight(), center: target.getCenter() };
  }
  if (target.length === 0) return { width: 0, height: 0, center: [0, 0, 0] };
  const boxes = target.map((m) => m.getBoundingBox());
  const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i])));
  const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])));
  return { width: max[0] - min[0], height: max[1] - min[1], center: V.midpoint(min, max) };
}

/**
 * A Rectangle sized to enclose `mobject`'s bounds, expanded by `buff`. Pass an
 * array to enclose several mobjects (CE `SurroundingRectangle(*mobjects)`).
 */
export class SurroundingRectangle extends Rectangle {
  /** The buff; with `buff: [x, y]`, the x part (`buffY` has the other). */
  buff: number;
  /** The buff above and below. */
  buffY: number;

  constructor(mobject: Mobject | Mobject[], config: SurroundingRectangleConfig = {}) {
    const given = config.buff ?? 0.1;
    const [buff, buffY] = Array.isArray(given) ? given : [given, given];
    const cornerRadius = config.cornerRadius ?? 0;
    const target = boundsOf(mobject);
    const width = target.width + 2 * buff;
    const height = target.height + 2 * buffY;
    super({ color: config.color ?? YELLOW, ...config, width, height, fillOpacity: config.fillOpacity ?? 0 });
    this.buff = buff;
    this.buffY = buffY;
    if (Array.isArray(cornerRadius) || cornerRadius > 0) {
      // Replace the sharp corners with rounded ones in place.
      const rr = new RoundedRectangle({ width, height, cornerRadius });
      this.points = rr.points.map((p) => V.clone(p));
      this.subpathStarts = [...rr.subpathStarts];
      this._straightPath = rr._straightPath;
    }
    this.moveTo(target.center);
  }
}

export interface BackgroundRectangleConfig extends VMobjectConfig {
  /** Space around the target, default 0: one number, or `[x, y]`. */
  buff?: number | [number, number];
}

/**
 * A filled rectangle placed behind `mobject`, or behind several given as an
 * array. The default colour is `config.background` when it is built, at 75%
 * opacity: black unless you set another background there. A background given
 * only to one `render()` call is not seen; pass `color` then.
 */
export class BackgroundRectangle extends SurroundingRectangle {
  originalFillOpacity: number;

  constructor(mobject: Mobject | Mobject[], config: BackgroundRectangleConfig = {}) {
    const fillOpacity = config.fillOpacity ?? 0.75;
    super(mobject, {
      ...config,
      buff: config.buff ?? 0,
      color: config.color ?? defaultConfig.background,
      fillOpacity,
      strokeWidth: config.strokeWidth ?? 0,
    });
    this.fillOpacity = fillOpacity;
    this.originalFillOpacity = fillOpacity;
    this.strokeWidth = config.strokeWidth ?? 0;
  }

  setStyleForFadeIn(): this { this.fillOpacity = 0; return this; }
  getFillOpacity(): number { return this.fillOpacity; }
}

// Mobject.addBackgroundRectangle() builds one of these, but Mobject.ts cannot
// import this file (it would be a cycle), so hand it the constructor.
_registerBackgroundRectangle((mobject, config) => new BackgroundRectangle(mobject, config));

export interface CrossConfig extends VMobjectConfig {
  stroke_width?: number;
  strokeWidth?: number;
  scaleFactor?: number;
  /** Colour of the two lines (CE `stroke_color`). Wins over `color`; default RED. */
  strokeColor?: ColorLike;
}

/** An "X" (two crossing lines) sized to `mobject` (or unit size if none). */
export class Cross extends VMobject {
  constructor(mobject?: Mobject | null, config: CrossConfig = {}) {
    super({ color: config.color ?? RED, ...config });
    const scaleFactor = config.scaleFactor ?? 1;
    const strokeWidth = config.stroke_width ?? config.strokeWidth ?? 6;
    const color = config.strokeColor ?? config.color ?? RED;
    // Two diagonal lines across a unit square, then fit to the mobject.
    const l1 = new Line([-1, 1, 0], [1, -1, 0], { color, strokeWidth });
    const l2 = new Line([-1, -1, 0], [1, 1, 0], { color, strokeWidth });
    this.add(l1, l2);
    this.strokeColor = l1.strokeColor;
    this.strokeWidth = strokeWidth;
    if (mobject) {
      // Match width & height of the target, then scale by scaleFactor.
      const w = Math.max(mobject.getWidth(), 1e-6);
      const h = Math.max(mobject.getHeight(), 1e-6);
      this.stretch(w / 2, 0);
      this.stretch(h / 2, 1);
      this.moveTo(mobject.getCenter());
    }
    if (scaleFactor !== 1) this.scale(scaleFactor);
  }
}

export interface UnderlineConfig extends VMobjectConfig {
  buff?: number;
}

/** A horizontal Line placed just under `mobject`, spanning its width. */
export class Underline extends Line {
  constructor(mobject: Mobject, config: UnderlineConfig = {}) {
    const buff = config.buff ?? 0.1;
    super([-1, 0, 0], [1, 0, 0], config);
    const w = mobject.getWidth();
    this.setPointsAsCorners([[-w / 2, 0, 0], [w / 2, 0, 0]]);
    this.start = [-w / 2, 0, 0];
    this.end = [w / 2, 0, 0];
    const bottom = mobject.getBottom();
    this.moveTo([bottom[0], bottom[1] - buff, bottom[2]]);
  }
}
