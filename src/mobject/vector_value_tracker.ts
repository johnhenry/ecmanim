// VectorDecimalNumber: a live number rendered as crisp vector glyph OUTLINES
// (one VMobject per character), so it scales cleanly and exports to SVG.
// DecimalNumber (value_tracker.ts) is built on it; RasterDecimalNumber is the
// canvas-text one. Reuses the VText/opentype glyph pipeline.

import { VMobject, VGroup } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { Color } from "../core/color.ts";
import { parsePathToSubpaths, subpathsToVMobject } from "./svg_path.ts";
import { glyphPathData } from "./text_shaping.ts";
import { getDefaultFont, getRegisteredFont } from "./vectorized_text.ts";
import type { ColorLike } from "../core/types.ts";

interface DigitStyle { fillOpacity?: number; strokeWidth?: number; strokeOpacity?: number }

export interface VectorDecimalNumberConfig {
  numDecimalPlaces?: number;
  unit?: string;
  includeSign?: boolean;
  groupWithCommas?: boolean;
  showEllipsis?: boolean;
  fontSize?: number;
  font?: any;
  color?: ColorLike;
  fillColor?: ColorLike;
  strokeColor?: ColorLike;
  fillOpacity?: number;
  strokeWidth?: number;
  strokeOpacity?: number;
  point?: number[];
  /** Which edge stays pinned as the number's width changes (default LEFT). */
  edgeToFix?: number[];
}

const UNITS_PER_WORLD = 100; // matches VText: render glyph paths at this px, then scale to world

// --- glyph cache -------------------------------------------------------------
// A live number is laid out again on every setValue(), and reading a glyph
// (opentype path -> path data -> Bezier subpaths) is most of that work. So the
// parsed subpaths are kept per font, character AND pen position: the path data
// is rounded after the pen position is added, so a glyph parsed at x = 0 and
// shifted would not give the same points. Entries are never handed out:
// subpathsToVMobject() builds new points from them.
interface CachedGlyph { subpaths: number[][][]; advance: number }
const GLYPH_CACHE_LIMIT = 1024; // per font; a full cache starts over
const glyphCache = new WeakMap<object, Map<string, CachedGlyph>>();

function glyphAt(font: any, ch: string, x: number, px: number): CachedGlyph {
  const key = `${ch}|${x}`;
  let byKey = glyphCache.get(font);
  const hit = byKey?.get(key);
  if (hit) return hit;
  const glyph = font.charToGlyph(ch);
  const d = glyphPathData(glyph.getPath(x, 0, px)); // y-down, baseline at 0
  const entry: CachedGlyph = {
    subpaths: d && d.length ? parsePathToSubpaths(d) : [],
    advance: glyph.advanceWidth ?? font.unitsPerEm * 0.5,
  };
  if (!byKey) glyphCache.set(font, (byKey = new Map()));
  else if (byKey.size >= GLYPH_CACHE_LIMIT) byKey.clear();
  byKey.set(key, entry);
  return entry;
}

export class VectorDecimalNumber extends VGroup {
  value: number;
  numDecimalPlaces: number;
  unit: string;
  includeSign: boolean;
  groupWithCommas: boolean;
  showEllipsis: boolean;
  edgeToFix: number[];
  /** Backing value of {@link VectorDecimalNumber.fontSize}. */
  protected _fontSizeValue: number;
  protected _font: any;
  protected _cfg: VectorDecimalNumberConfig;
  /** What the style methods set since the number was built; setValue() makes new digits, which need it. */
  protected declare _digitStyle?: DigitStyle;

  constructor(value = 0, config: VectorDecimalNumberConfig = {}) {
    super();
    this.value = value;
    this.numDecimalPlaces = config.numDecimalPlaces ?? 2;
    this.unit = config.unit ?? "";
    this.includeSign = config.includeSign ?? false;
    this.groupWithCommas = config.groupWithCommas ?? true;
    this.showEllipsis = config.showEllipsis ?? false;
    this._fontSizeValue = config.fontSize ?? 0.7;
    this.edgeToFix = config.edgeToFix ?? [-1, 0, 0];
    this._cfg = config;
    this._font = (typeof config.font === "string" ? getRegisteredFont(config.font) : config.font) ?? getDefaultFont();
    this.fillColor = Color.parse(config.color ?? config.fillColor ?? "#FFFFFF");
    this.strokeColor = Color.parse(config.strokeColor ?? config.color ?? "#FFFFFF");
    this._layout(this._format(value));
    if (config.point) this.moveTo(config.point);
  }

  /**
   * Size of the digits in scene units (the `fontSize` option; default 0.7).
   * Assigning scales the built number by `new / old` about the `edgeToFix`
   * edge, the point `setValue()` keeps in place too. The value is the size last
   * given: `scale()` does not change it. A size that is negative or not finite
   * throws a `RangeError`.
   */
  get fontSize(): number {
    return this._fontSizeValue;
  }
  set fontSize(size: number) {
    if (!(typeof size === "number" && Number.isFinite(size) && size >= 0)) {
      throw new RangeError(`fontSize must be a finite number of at least 0, got ${size}`);
    }
    const old = this._fontSizeValue;
    if (size === old) return;
    this._fontSizeValue = size;
    // From size 0 there is nothing to scale back up: lay the digits out again.
    if (old > 0) this.scale(size / old, { aboutPoint: this.getBoundaryPoint(this.edgeToFix) });
    else this.setValue(this.value);
  }

  /** The number as displayed, sign, commas and unit included (ManimGL's `get_tex()`). */
  getTex(): string {
    return this._format(this.value);
  }

  /** @internal The em of the font at `fontSize` 1, in scene units: that of `Text`. */
  protected get _emPerFontSize(): number {
    return 1.4;
  }

  /** Mirror DecimalNumber._format. */
  _format(value: number): string {
    let s = Math.abs(value).toFixed(this.numDecimalPlaces);
    const neg = value < 0 && Number(s) !== 0; // no "-0.00", as in Manim
    if (this.groupWithCommas) {
      const parts = s.split(".");
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      s = parts.join(".");
    }
    const sign = neg ? "-" : this.includeSign ? "+" : "";
    return sign + s + (this.showEllipsis ? "…" : "") + this.unit;
  }

  /** The sign as it is drawn: a real minus, "−", where the font has one. `getTex()` keeps the "-" of TeX. */
  private _drawn(text: string): string {
    return text.includes("-") && this._font.charToGlyph("\u2212")?.index ? text.replace(/^-/, "\u2212").replace(/(\d)-(?=[\d,.]+i)/g, "$1\u2212") : text;
  }

  // Build one glyph VMobject per character and arrange left→right (reuses the
  // VText glyph pipeline: charToGlyph → path → parsePathToSubpaths → VMobject).
  protected _layout(text: string): void {
    this.submobjects = [];
    const own = this._ownGlyphs(text);
    if (own) {
      for (const mob of own) this.add(this._styled(mob));
      return;
    }
    const font = this._font;
    if (!font) {
      throw new Error(
        "VectorDecimalNumber needs a font. In Node call loadVectorFont() first; " +
        "in the browser `await setDefaultFont(url)` (or pass config.font).",
      );
    }
    const px = UNITS_PER_WORLD;
    const scaleToWorld = (this.fontSize / px) * this._emPerFontSize;
    const scaleFactor = px / font.unitsPerEm;
    let x = 0;
    for (const ch of Array.from(this._drawn(text))) {
      const glyph = glyphAt(font, ch, x, px);
      const mob = new VMobject();
      if (glyph.subpaths.length) {
        subpathsToVMobject(mob, glyph.subpaths, { scale: scaleToWorld, translate: [0, 0, 0], flipY: true });
      }
      if (mob.points.length) this.add(this._styled(mob));
      x += glyph.advance * scaleFactor;
    }
  }

  /** @internal The outlines of `text`, its baseline at y = 0, where they are not those of the font. */
  protected _ownGlyphs(_text: string): VMobject[] | null {
    return null;
  }

  private _styled(mob: VMobject): VMobject {
    const cfg = this._cfg, set = this._digitStyle;
    mob.fillColor = Color.parse(this.fillColor);
    mob.strokeColor = Color.parse(this.strokeColor);
    mob.fillOpacity = set?.fillOpacity ?? cfg.fillOpacity ?? 1;
    mob.strokeWidth = set?.strokeWidth ?? cfg.strokeWidth ?? 0;
    mob.strokeOpacity = set?.strokeOpacity ?? cfg.strokeOpacity ?? (cfg.strokeWidth ? 1 : 0);
    return mob;
  }

  private _noteStyle({ fillOpacity, strokeWidth, strokeOpacity }: DigitStyle): this {
    const old = this._digitStyle;
    const next = {
      fillOpacity: fillOpacity ?? old?.fillOpacity, strokeWidth: strokeWidth ?? old?.strokeWidth,
      strokeOpacity: strokeOpacity ?? old?.strokeOpacity,
    };
    if (Object.values(next).some((v) => v !== undefined)) this._digitStyle = next;
    return this;
  }

  setOpacity(o: number): this {
    return super.setOpacity(o)._noteStyle({ fillOpacity: o, strokeOpacity: o });
  }

  setFill(...args: Parameters<VGroup["setFill"]>): this {
    super.setFill(...args);
    const [, opacity, family = true] = args, given = typeof opacity === "object" && opacity !== null ? opacity : { opacity: opacity ?? undefined };
    return given.family ?? family ? this._noteStyle({ fillOpacity: given.opacity }) : this;
  }

  setStroke(...args: Parameters<VGroup["setStroke"]>): this {
    super.setStroke(...args);
    const [, width, opacity, family = true] = args;
    const given = typeof width === "object" && width !== null ? width : { width: width ?? undefined, opacity: opacity ?? undefined };
    return given.family ?? family ? this._noteStyle({ strokeWidth: given.width, strokeOpacity: given.opacity }) : this;
  }

  setStyle(style: Parameters<VGroup["setStyle"]>[0] = {}): this {
    super.setStyle(style);
    return style.family === false ? this : this._noteStyle(style);
  }

  matchStyle(vmobject: Mobject, family = true): this {
    super.matchStyle(vmobject, family);
    return family && this.submobjects.length ? this._noteStyle(this.submobjects[0] as VMobject) : this;
  }

  getValue(): number {
    return this.value;
  }

  incrementValue(delta = 1): this {
    return this.setValue(this.value + delta);
  }

  /** Update the displayed number, keeping `edgeToFix` pinned across width changes. */
  setValue(value: number): this {
    // Anchor the configured edge before rebuilding (empty group -> origin).
    const anchor = this.submobjects.length ? this.getBoundaryPoint(this.edgeToFix) : [0, 0, 0];
    this.value = value;
    this._layout(this._format(value));
    if (this.submobjects.length) this.moveTo(anchor, this.edgeToFix);
    return this;
  }

  /** @internal Tells Transform that `interpolate()` handles numbers with different digit counts. */
  get _pairsOwnChildren(): boolean {
    return true;
  }

  /**
   * Blend towards `target`. Between two numbers `value` and `fontSize` are
   * blended as well (ManimGL blends the font size), so after
   * `play(num.animate.setValue(100))` the number holds 100. Digits are paired
   * from the left; where one number has more of them, the extra ones fade in
   * or out in place.
   */
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (!(start instanceof VectorDecimalNumber && target instanceof VectorDecimalNumber)) return this;
    const blend = (a: number, b: number): number => (alpha === 1 || a === b ? b : a + (b - a) * alpha);
    // A value somebody else is driving meanwhile (ChangeDecimalToValue during a FadeIn) is left alone.
    if (start.value !== target.value) this.value = blend(start.value, target.value);
    if (start._fontSizeValue !== target._fontSizeValue) this._fontSizeValue = Math.max(0, blend(start._fontSizeValue, target._fontSizeValue));
    const style = (alpha < 1 ? start : target)._digitStyle;
    if (style) this._digitStyle = style;
    else if (this._digitStyle) delete this._digitStyle;
    const from = start.submobjects, to = target.submobjects;
    if (from.length !== to.length) {
      const shared = Math.min(from.length, to.length);
      const extra = from.length > to.length ? from : to;
      const visible = Math.max(0, Math.min(1, extra === from ? 1 - alpha : alpha));
      const live = this.submobjects.slice(0, shared);
      if (visible > 0) {
        for (let i = shared; i < extra.length; i++) {
          const glyph = (this.submobjects[i] ?? extra[i].copy()) as VMobject;
          const model = extra[i] as VMobject;
          glyph.points = model.points.map((p) => [p[0], p[1], p[2]]);
          glyph.subpathStarts = [...model.subpathStarts];
          glyph.interpolate(model, model, 0);
          glyph.fillOpacity = model.fillOpacity * visible;
          glyph.strokeOpacity = model.strokeOpacity * visible;
          live.push(glyph);
        }
      }
      this.submobjects = live;
    }
    return this;
  }
}

export function vectorDecimalNumber(value = 0, config: VectorDecimalNumberConfig = {}): VectorDecimalNumber {
  return new VectorDecimalNumber(value, config);
}
