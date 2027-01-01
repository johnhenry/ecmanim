// ValueTracker holds an animatable scalar (stored as a point so the standard
// interpolate machinery tweens it). DecimalNumber/Integer render a live number
// as glyph outlines, RasterDecimalNumber/RasterInteger as canvas text.

import { Mobject } from "./Mobject.ts";
import type { VMobject } from "./VMobject.ts";
import { RasterText, estimateTextSize } from "./text/Text.ts";
import { VectorDecimalNumber } from "./vector_value_tracker.ts";
import { copyMemberwiseStyle } from "./copy_style.ts";
import type { Vec3 } from "../core/types.ts";

/** Config accepted by DecimalNumber/Integer (extends Text's config loosely). */
export interface DecimalNumberConfig {
  numDecimalPlaces?: number;
  unit?: string;
  includeSign?: boolean;
  groupWithCommas?: boolean;
  showEllipsis?: boolean;
  edgeToFix?: number[];
  point?: number[];
  at?: number[];
  [key: string]: any;
}

export class ValueTracker extends Mobject {
  constructor(value = 0) {
    super();
    this.points = [[value, 0, 0]];
  }

  /** @internal There is nothing to draw: `play()` does not add it to the scene. */
  get _holdsOnlyAValue(): boolean {
    return true;
  }

  getValue(): number {
    return this.points[0][0];
  }

  setValue(v: number): this {
    this.points[0][0] = v;
    return this;
  }

  increment(dv: number): this {
    this.points[0][0] += dv;
    return this;
  }

  /** manim parity alias (increment_value). */
  incrementValue(dv: number): this {
    return this.increment(dv);
  }

  interpolate(start: ValueTracker, target: ValueTracker, alpha: number): this {
    const a = start.points[0][0];
    const b = target.points[0][0];
    this.points[0][0] = a + (b - a) * alpha;
    return this;
  }
}

/**
 * A live number drawn as canvas text: one mobject, with no outline per digit,
 * so it is the cheap choice for scenes with many changing numbers, and the one
 * that honours `weight`, `slant` and the name of a system font.
 * {@link DecimalNumber} draws glyph outlines instead.
 */
export class RasterDecimalNumber extends RasterText {
  numDecimalPlaces: number;
  unit: string;
  includeSign: boolean;
  groupWithCommas: boolean;
  showEllipsis: boolean;
  edgeToFix: number[];
  value: number;

  constructor(value = 0, config: DecimalNumberConfig = {}) {
    const numDecimalPlaces = config.numDecimalPlaces ?? 2;
    const cfg = { ...config };
    // Temporarily construct with a placeholder; _format needs the fields below.
    super("0", cfg);
    this.numDecimalPlaces = numDecimalPlaces;
    this.unit = config.unit ?? "";
    this.includeSign = config.includeSign ?? false;
    this.groupWithCommas = config.groupWithCommas ?? true; // manim default
    this.showEllipsis = config.showEllipsis ?? false;
    // Which edge stays pinned as the value's width changes (manim default LEFT).
    this.edgeToFix = config.edgeToFix ?? [-1, 0, 0];
    this.value = value;
    this.text = this._format(value);
    this._buildBox();
    const at = config.point ?? config.at;
    if (at) this.moveTo(at);
  }

  _format(value: number): string {
    const neg = value < 0;
    let s = Math.abs(value).toFixed(this.numDecimalPlaces);
    if (this.groupWithCommas) {
      const parts = s.split(".");
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      s = parts.join(".");
    }
    const sign = neg ? "-" : this.includeSign ? "+" : "";
    return sign + s + (this.showEllipsis ? "…" : "") + this.unit;
  }

  getValue(): number {
    return this.value;
  }

  /** The number as displayed, sign, commas and unit included (ManimGL's `get_tex()`). */
  getTex(): string {
    return this._format(this.value);
  }

  incrementValue(delta = 1): this {
    return this.setValue(this.value + delta);
  }

  setValue(value: number): this {
    this.value = value;
    // Pin the configured edge so a changing width doesn't shift the number.
    const anchor = this.getBoundaryPoint(this.edgeToFix);
    this.text = this._format(value);
    this._buildBox();
    this.moveTo(anchor, this.edgeToFix);
    return this;
  }
}

/** Smallest box around the outlines of `glyphs`, or null when there are none. */
function outlineBox(glyphs: Mobject[]): { min: number[]; max: number[] } | null {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const g of glyphs) {
    for (const p of g.points) {
      for (let k = 0; k < 2; k++) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
  }
  return min[0] <= max[0] ? { min, max } : null;
}

/**
 * A live number, drawn as glyph outlines: one submobject per character, sharp
 * at any size, exported to SVG as paths, and drawn stroke by stroke by `Write`.
 * It is a {@link VectorDecimalNumber} that is centred where it is created and
 * that, when the value changes, keeps its digits' colours and opacities and
 * stays on its baseline. As with canvas text, `setValue()` lays the number out
 * at `fontSize` again, so an earlier `scale()` or `rotate()` is dropped; assign
 * `fontSize` to resize it for good. The digits have the size of canvas text, 5/7
 * of that of `Text` and `VectorDecimalNumber` at the same `fontSize`; in Manim CE
 * numbers are smaller than `Text` too, by about as much.
 *
 * Without a vector font (a page before `setDefaultFont()`) it is canvas text,
 * as `Text` is. Use {@link RasterDecimalNumber} to ask for canvas text.
 */
export class DecimalNumber extends VectorDecimalNumber {
  /** The number as displayed. */
  declare text: string;
  /** Set while there is no vector font: the renderers draw `text` themselves. */
  declare _isText?: boolean;
  declare revealFraction?: number;
  declare numLines?: number;
  declare font?: string;
  declare weight?: string;
  declare slant?: string;
  declare align?: string;
  /** The outlines' box as laid out at the origin, baseline at y = 0. */
  declare private _outline: { min: number[]; max: number[] } | null;
  /** Counts layouts, so that an animation can tell whether it made one itself. */
  declare _layouts: number;

  constructor(value = 0, config: DecimalNumberConfig = {}) {
    super(value, { ...config, point: undefined });
    if (config.name != null) this.name = config.name;
    if (config.opacity != null) {
      this.opacity = config.opacity;
      for (const d of this._digits()) d.opacity = config.opacity;
    }
    if (config.zIndex != null) this.setZIndex(config.zIndex);
    const at = config.point ?? config.at;
    if (at) this.moveTo(at);
    else this.center();
  }

  /** @internal */
  protected get _emPerFontSize(): number {
    return 1;
  }

  private _digits(): VMobject[] {
    return this.submobjects.filter((m) => (m as any)._isDigit === true) as VMobject[];
  }

  protected _layout(text: string): void {
    this.text = text;
    this._layouts = (this._layouts ?? 0) + 1;
    if (!this._font) {
      this._layoutRaster();
      return;
    }
    const old = this._digits();
    const all = this.submobjects;
    super._layout(text);
    const fresh = this.submobjects as VMobject[];
    this._outline = outlineBox(fresh);
    // Keep the digits there are, with whatever was done to them (colour,
    // opacity, a half-played animation); a new one looks like the last one.
    const digits = fresh.map((glyph, i) => {
      const digit: any = old[i] ?? (old.length ? old[old.length - 1].copy() : glyph);
      digit._isDigit = true;
      digit.points = glyph.points;
      digit.subpathStarts = glyph.subpathStarts;
      return digit as VMobject;
    });
    // Other submobjects (a background rectangle) stay, in front or behind as they were.
    const first = all.findIndex((m) => (m as any)._isDigit === true);
    const others = all.filter((m) => (m as any)._isDigit !== true);
    const behind = first < 0 ? others.length : first;
    this.submobjects = [...others.slice(0, behind), ...digits, ...others.slice(behind)];
  }

  private _layoutRaster(): void {
    if (!this._isText) {
      const cfg = this._cfg as DecimalNumberConfig;
      this._isText = true;
      this.revealFraction = 1;
      this.numLines = 1;
      this.font = typeof cfg.font === "string" ? cfg.font : "sans-serif";
      this.weight = cfg.weight ?? "normal";
      this.slant = cfg.slant ?? "normal";
      this.align = cfg.align ?? "center";
      this.fillOpacity = cfg.fillOpacity ?? 1;
      this.strokeOpacity = 0;
    }
    const { width: w, height: h } = estimateTextSize(this.text, this.fontSize);
    this.points = [[-w / 2, h / 2, 0], [w / 2, h / 2, 0], [w / 2, -h / 2, 0], [-w / 2, -h / 2, 0]];
  }

  /** Canvas text only: the font height after any scaling, for the renderers. */
  currentFontHeight(): number {
    return this.getHeight() / 1.2;
  }

  setValue(value: number): this {
    this.value = value;
    this._show(this._format(value), false);
    return this;
  }

  /** @internal Lay out `text` where the number is: `edgeToFix` pinned across, the baseline kept. */
  _show(text: string, keepScale: boolean): void {
    if (this._isText) {
      const anchor = this.getBoundaryPoint(this.edgeToFix);
      this._layout(text);
      this.moveTo(anchor, this.edgeToFix);
      return;
    }
    const digits = this._digits();
    const was = outlineBox(digits), from = this._outline;
    const z = digits[0]?.points[0]?.[2] ?? 0;
    this._layout(text);
    const box = this._outline;
    if (!was || !from || !box) return;
    const scale = (was.max[1] - was.min[1]) / (from.max[1] - from.min[1]);
    const k = keepScale ? scale : 1;
    const edge = Math.sign(this.edgeToFix[0] ?? 0);
    const across = (b: { min: number[]; max: number[] }): number => (edge < 0 ? b.min[0] : edge > 0 ? b.max[0] : (b.min[0] + b.max[0]) / 2);
    const x0 = across(was), x1 = across(box);
    const baseline = was.min[1] - from.min[1] * scale;
    for (const d of this._digits()) d.points = d.points.map((p) => [x0 + (p[0] - x1) * k, baseline + p[1] * k, z]);
  }

  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (start instanceof DecimalNumber && target instanceof DecimalNumber && start.text !== target.text) {
      const from = alpha === 1 ? target : start;
      if (this.text !== from.text) {
        this.text = from.text;
        this._outline = from._outline;
        this._layouts++;
      }
    }
    return this;
  }

  /** @internal Scene cache key: digits can change without moving much. */
  _fingerprintExtra(): string {
    return `n:${this.text}`;
  }
}

/** {@link RasterDecimalNumber} without decimals: values are rounded. */
export class RasterInteger extends RasterDecimalNumber {
  constructor(value = 0, config: DecimalNumberConfig = {}) {
    super(Math.round(value), { ...config, numDecimalPlaces: 0 });
  }

  setValue(value: number): this {
    return super.setValue(Math.round(value));
  }
}

/** {@link DecimalNumber} without decimals: values are rounded. */
export class Integer extends DecimalNumber {
  constructor(value = 0, config: DecimalNumberConfig = {}) {
    super(Math.round(value), { ...config, numDecimalPlaces: 0 });
  }

  setValue(value: number): this {
    return super.setValue(Math.round(value));
  }
}

// A mobject whose geometry is rebuilt every frame by `fn` (manim's
// always_redraw). Returns a wrapper mobject carrying an updater.
export function alwaysRedraw(fn: () => Mobject): Mobject {
  const current = fn();
  current.addUpdater((mob: Mobject) => {
    const fresh = fn();
    mob.points = fresh.points;
    mob.submobjects = fresh.submobjects;
    // Copy every style field (not a hardcoded allowlist) so custom fields on
    // a user's Mobject subclass redraw correctly too.
    copyMemberwiseStyle(mob, fresh);
  });
  return current;
}
