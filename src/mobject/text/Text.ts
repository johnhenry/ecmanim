// Text: a proper vector mobject, mirroring ManimCommunity's
// manim/mobject/text/text_mobject.py (Text / MarkupText). Each glyph becomes a
// VMobject outline (via the VText glyph pipeline) and lives as a submobject, so
// Write traces the letterforms and Transform morphs them. Per-glyph `.chars`
// gives manim-style indexing and substring selection (getPartByText), and
// t2c/t2w/t2s/t2g/gradient recolour / restyle substrings.
//
// FALLBACK: when no vector font is available (e.g. the browser before
// setDefaultFont, or Node without any installed font), Text degrades to the
// legacy raster canvas behaviour (`_isText` + a bounding box the renderer's
// drawText special-cases). This keeps the browser demos and font-less Node
// working. The raster class is still exported as RasterText and is what
// RasterDecimalNumber builds on.

import { Mobject } from "../Mobject.ts";
import type { MobjectConfig } from "../Mobject.ts";
import { VMobject, VGroup } from "../VMobject.ts";
import { Color } from "../../core/color.ts";
import * as V from "../../core/math/vector.ts";
import { fontList, getDefaultFont, getRegisteredFont } from "../vectorized_text.ts";
import { warnOnce } from "../../core/warn_once.ts";
import { buildGlyphRun, isTextShapingBackendActive, measureGlyphRunWidth, UNITS_PER_WORLD } from "../text_shaping.ts";
import type { ColorLike } from "../../core/types.ts";
import type { CopyOptions } from "../Mobject.ts";

/** Configuration accepted by the raster Text mobject. */
export interface TextConfig extends MobjectConfig {
  fontSize?: number;
  font?: any;
  /** `Text` only: warn once when `font` is a name that was not given to `registerFont`. Default false. */
  warnMissingFont?: boolean;
  weight?: string;
  slant?: string;
  align?: string;
  fillColor?: ColorLike;
  fillOpacity?: number;
  strokeColor?: ColorLike;
  strokeWidth?: number;
  strokeOpacity?: number;
  lineSpacing?: number;
  /**
   * Wrap width in world units. When set, long lines are greedily word-wrapped
   * to fit (a single word wider than `width` still gets its own unbroken
   * line -- no hyphenation). Explicit `\n`s in `text` are preserved as hard
   * paragraph breaks and each paragraph is wrapped independently. Wrapping
   * normalizes runs of spaces within a paragraph to single spaces; this is a
   * simple greedy wrap (matching common practice elsewhere, e.g. Satori),
   * not full Unicode line-breaking (UAX#14) -- CJK/no-space scripts and
   * hyphenation are out of scope.
   */
  width?: number;
  /**
   * Suppress GSUB ligature substitution (liga/clig/calt). Only has an effect
   * when the optional HarfBuzz shaping backend is active
   * (`setTextShapingBackend("harfbuzz")`, see text_shaping.ts) -- the
   * default "opentype" backend never performs GSUB substitution at all, so
   * this flag is a no-op there (there's nothing to disable).
   */
  disableLigatures?: boolean;
  // text-to-* maps: substring -> value.
  t2c?: Record<string, ColorLike>;
  t2w?: Record<string, string>;
  t2s?: Record<string, string>;
  t2g?: Record<string, ColorLike[]>;
  gradient?: ColorLike[];
  point?: number[];
  at?: number[];
}

// Rough per-character width factor for layout estimation without a context.
export const CHAR_ASPECT = 0.55;

// Greedy word-wrap: split `text` on explicit "\n" first (hard paragraph
// breaks, preserved), then wrap each paragraph independently so no measured
// line exceeds `width`, using the caller-supplied `measure` function (real
// glyph-advance measurement when a vector font is available, or a
// CHAR_ASPECT-based estimate otherwise -- see call sites). A single word
// wider than `width` on its own still gets an unbroken line (no
// hyphenation). Runs of spaces within a paragraph are normalized to a single
// space; this is a simple greedy wrap, not full UAX#14 line-breaking.
function wrapPlainText(text: string, width: number, measure: (line: string) => number): string {
  const paragraphs = text.split("\n");
  const wrappedParagraphs = paragraphs.map((para) => {
    const words = para.split(/ +/);
    const outLines: string[] = [];
    let current = "";
    for (const word of words) {
      if (word === "" && current === "") continue; // collapse leading/duplicate spaces
      const candidate = current ? `${current} ${word}` : word;
      if (current && measure(candidate) > width) {
        outLines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current || outLines.length === 0) outLines.push(current);
    return outLines.join("\n");
  });
  return wrappedParagraphs.join("\n");
}

/**
 * manim parity helper: convert a manim `font_size` (points; manim's default
 * Text size is 48) to ecmanim world units (default Text fontSize 0.7). So
 * `fontSizePt(48) === 0.7`, and a port of `Text("hi", font_size=96)` is
 * `new Text("hi", { fontSize: fontSizePt(96) })`.
 */
export function fontSizePt(points: number): number {
  return points * (0.7 / 48);
}

/**
 * Estimate a text block's rendered width/height without constructing a
 * mobject — the same formula `RasterText`/`Text` use internally to size
 * themselves before real glyph layout is available. A fast approximation,
 * not a guarantee: for anything close to a layout boundary, prefer measuring
 * a real, constructed mobject's `.getWidth()`/`.getHeight()` instead.
 *
 * Node caveat: `Text`/`getWidth()` only use this raster estimate until a
 * vector font has been loaded in the process (which `render()` does
 * automatically before running your scene's `construct()`). If you measure
 * a `Text` mobject constructed *outside* of `construct()` — e.g. in a
 * layout-planning step that runs before `render()` — call `loadVectorFont()`
 * (from `ecmanim/node`) once first, or the measurement can disagree with
 * what the same string renders as by ~10% (see issue #14).
 */
export function estimateTextSize(
  text: string,
  fontSize: number,
  opts: { lineHeight?: number; width?: number } = {},
): { width: number; height: number } {
  const lineHeight = opts.lineHeight ?? 1.2;
  const source = opts.width != null
    ? wrapPlainText(text, opts.width, (line) => line.length * fontSize * CHAR_ASPECT)
    : text;
  const lines = source.split("\n");
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 1);
  return {
    width: longest * fontSize * CHAR_ASPECT,
    height: lines.length * fontSize * lineHeight,
  };
}

// ---------------------------------------------------------------------------
// RasterText — the original canvas-2D text (kept verbatim in behaviour).
// ---------------------------------------------------------------------------
export class RasterText extends Mobject {
  _isText: boolean;
  text: string;
  fontSize: number;
  font: string;
  weight: string;
  slant: string;
  align: string;
  fillColor: Color;
  fillOpacity: number;
  strokeOpacity: number;
  revealFraction: number;
  numLines!: number; // set by _layout() in the constructor

  constructor(text = "", config: TextConfig = {}) {
    super(config);
    this._isText = true;
    this.text = String(text);
    // World-space cap height of one line.
    this.fontSize = config.fontSize ?? 0.7;
    this.font = (typeof config.font === "string" ? config.font : undefined) ?? "sans-serif";
    this.weight = config.weight ?? "normal";
    this.slant = config.slant ?? "normal"; // normal | italic
    this.align = config.align ?? "center"; // left | center | right
    this.fillColor = Color.parse(config.color ?? config.fillColor ?? "#FFFFFF");
    this.fillOpacity = config.fillOpacity ?? 1;
    this.strokeOpacity = 0;
    this.opacity = config.opacity ?? 1;
    this.revealFraction = 1; // typewriter reveal for Write/Create

    this._buildBox();
    const at = config.point ?? config.at;
    if (at) this.moveTo(at);
  }

  _buildBox() {
    const { width: w, height: h } = estimateTextSize(this.text, this.fontSize);
    // Four corners (TL, TR, BR, BL) centered on origin — transforms act on these.
    this.points = [
      [-w / 2, h / 2, 0],
      [w / 2, h / 2, 0],
      [w / 2, -h / 2, 0],
      [-w / 2, -h / 2, 0],
    ];
    this.numLines = this.text.split("\n").length;
  }

  setColor(color: ColorLike): this {
    this.fillColor = Color.parse(color);
    this._color = Color.parse(color);
    return this;
  }

  setOpacity(o: number): this {
    this.fillOpacity = o;
    this.opacity = o;
    return this;
  }

  // The world-space font height after any scaling applied to the box.
  currentFontHeight(): number {
    return (this.getHeight() / Math.max(1, this.numLines)) / 1.2;
  }

  interpolate(start: any, target: any, alpha: number): this {
    const n = Math.min(this.points.length, start.points.length, target.points.length);
    for (let i = 0; i < n; i++) this.points[i] = V.lerp(start.points[i] as number[], target.points[i] as number[], alpha);
    this.fillColor = Color.lerp(start.fillColor, target.fillColor, alpha);
    this.fillOpacity = start.fillOpacity + (target.fillOpacity - start.fillOpacity) * alpha;
    this.opacity = start.opacity + (target.opacity - start.opacity) * alpha;
    return this;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    c.fillColor = Color.parse(this.fillColor);
    return c;
  }
}

// ---------------------------------------------------------------------------
// Text — the vector class. Extends VGroup; each glyph is a VMobject submobject.
// Falls back to raster behaviour when no font is loaded.
// ---------------------------------------------------------------------------

export class Text extends VGroup {
  // Common (both modes)
  text: string;
  /** Backing value of {@link Text.fontSize}. */
  private _fontSizeValue!: number;
  fontFamily: string;
  weight: string;
  slant: string;
  align: string;
  lineSpacing: number;
  /** See {@link TextConfig.disableLigatures}. */
  disableLigatures: boolean;
  /** Vector mode only: first-line baseline Y relative to the mobject center
   *  AT CONSTRUCTION (world units; not maintained through later scaling).
   *  Lets token-row layouts align mixed-height tokens on a real baseline. */
  baselineOffset?: number;
  /** Font object the glyphs were built from (vector mode), kept so
   *  `measureText()` can read ascent/descent/cap height later. */
  _font?: any;
  /** Wrap width requested at construction, if any (measurement invalidation). */
  _wrapWidth?: number;
  /** Construction-time layout record used by `measureText()` (vector mode),
   *  finalized at the end of the constructor (after per-substring styling and
   *  placement). `box` is the glyph bounding box then, `origin` the pen origin
   *  (line start on the first baseline) in the mobject's coordinates, `probe`
   *  first/last glyph points to detect later rotation or edits. */
  _layoutRecord?: { box: { min: number[]; max: number[] }; origin: number[]; probe: number[][]; lineHeight: number; scaleToWorld: number };
  /** Shaping backend that actually built the glyphs (vector mode). */
  _shapingBackend?: "opentype" | "harfbuzz";

  // Vector-mode data. `chars` is a VGroup of the per-glyph VMobjects (manim's
  // .chars). `_charSource` maps each glyph mob index -> source string index in
  // the original (newline-stripped) text, for substring selection.
  chars!: VGroup;
  _charSource!: number[];
  _plainText!: string; // text with newlines removed (glyph stream order)

  // Raster-mode fields (only meaningful when _isText is true).
  _isText?: boolean;
  // fillColor/fillOpacity/strokeOpacity are inherited from VMobject; re-declared
  // here (without initializer) only for documentation.
  declare fillColor: Color;
  declare fillOpacity: number;
  declare strokeOpacity: number;
  revealFraction?: number;
  numLines?: number;
  private _rasterFontSize?: number;
  private _rasterFont?: string;

  /**
   * Size of one line, in scene units (the `fontSize` option; default 0.7,
   * which is `fontSizePt(48)`). Assigning a new size scales the built text
   * about its centre by `new / old`, so `text.fontSize = fontSizePt(96)`
   * doubles a default-size text. The value is the size last given (by the
   * constructor or an assignment): `scale()` does not change it. A size that
   * is not a positive finite number throws a `RangeError`.
   */
  get fontSize(): number {
    return this._fontSizeValue;
  }
  set fontSize(size: number) {
    const old = this._fontSizeValue;
    // The constructor's own first assignment: nothing is built yet.
    if (old === undefined) { this._fontSizeValue = size; return; }
    if (!(typeof size === "number" && Number.isFinite(size) && size > 0)) {
      throw new RangeError(`Text.fontSize must be a positive finite number, got ${size}`);
    }
    if (size === old) return;
    if (Number.isFinite(old) && old > 0) this.scale(size / old);
    this._fontSizeValue = size;
    if (this._isText) this._rasterFontSize = size;
  }

  /** The font names that `font` can take: those given to `registerFont`. Fonts of the system are not listed. */
  static fontList(): string[] {
    return fontList();
  }

  /** The string this text was built from (manim's `text` / `get_text()`). */
  getText(): string {
    return this.text;
  }

  constructor(text = "", config: TextConfig = {}) {
    super();
    this.text = String(text);
    this.fontSize = config.fontSize ?? 0.7;
    this.fontFamily = typeof config.font === "string" ? config.font : "sans-serif";
    this.weight = config.weight ?? "normal";
    this.slant = config.slant ?? "normal";
    this.align = config.align ?? "center";
    this.lineSpacing = config.lineSpacing ?? 1.2;
    this.disableLigatures = config.disableLigatures ?? false;
    if (config.width != null) this._wrapWidth = config.width;

    this.fillColor = Color.parse(config.color ?? config.fillColor ?? "#FFFFFF");
    this.strokeColor = Color.parse(config.strokeColor ?? config.color ?? config.fillColor ?? "#FFFFFF");
    this.fillOpacity = config.fillOpacity ?? 1;
    this.strokeOpacity = config.strokeOpacity ?? (config.strokeWidth ? 1 : 0);
    this.strokeWidth = config.strokeWidth ?? 0;
    this.opacity = config.opacity ?? 1;

    // A string `font` that names a registered family (registerFont, #137) uses
    // that font's outlines; any other string keeps the default font, as before.
    const named = typeof config.font === "string" ? getRegisteredFont(config.font) : undefined;
    const font = config.font && typeof config.font !== "string" ? config.font : named ?? getDefaultFont();
    if (config.warnMissingFont && typeof config.font === "string" && !named) {
      const known = fontList();
      warnOnce(`font ${config.font.trim().toLowerCase()}`, `Text: the font ${JSON.stringify(config.font)} is not registered, so ${font ? "the default font is used" : "the canvas looks for it"}. Registered: ${known.length ? known.join(", ") : "none"}. See registerFont().`);
    }

    if (config.width != null) {
      // Real glyph-advance measurement when a vector font is available (so
      // wrap decisions match what will actually render), else the same
      // CHAR_ASPECT estimate the raster fallback itself uses. Deliberately
      // uses the safe per-cluster measureGlyphRunWidth(), not
      // font.getAdvanceWidth() -- the latter routes through opentype.js's
      // whole-string shaping pipeline, which throws on lookup types some
      // fonts (incl. this project's default dev/CI font) use.
      const px = UNITS_PER_WORLD;
      const scaleToWorld = (this.fontSize / px) * 1.4;
      const measure = font
        ? (line: string) => measureGlyphRunWidth(line, { font, px, scaleToWorld })
        : (line: string) => estimateTextSize(line, this.fontSize).width;
      this.text = wrapPlainText(this.text, config.width, measure);
    }

    if (!font) {
      // FALLBACK: build as raster text (renderer draws it via drawText).
      this._buildAsRaster(config);
      const at = config.point ?? config.at;
      if (at) this.moveTo(at);
      return;
    }

    // Vector mode.
    this._font = font;
    this._shapingBackend = isTextShapingBackendActive();
    this._buildGlyphs(font);
    this.setStyle({
      fillColor: this.fillColor,
      fillOpacity: this.fillOpacity,
      strokeColor: this.strokeColor,
      strokeWidth: this.strokeWidth,
      strokeOpacity: this.strokeOpacity,
    });

    // Apply per-substring styling.
    if (config.t2s) this._applyT2s(config.t2s);
    if (config.t2w) this._applyT2w(config.t2w);
    if (config.t2c) this.setColorByT2c(config.t2c);
    if (config.t2g) this.setColorByT2g(config.t2g);
    if (config.gradient) this.setColorByGradientText(config.gradient);

    // Re-baseline the layout record on the final geometry: per-substring
    // styling (faux italic shear) and placement below are construction-time
    // edits, not later edits a measurement should call provisional.
    const preMin = this._layoutRecord ? [...this.getBoundingBox().min] : null;
    const at = config.point ?? config.at;
    if (at) this.moveTo(at);
    else this.center();
    if (preMin && this._layoutRecord) this._finalizeLayoutRecord(preMin);
  }

  /** Move the layout record onto the geometry as constructed (see `_layoutRecord`). */
  private _finalizeLayoutRecord(preMin: number[]): void {
    const rec = this._layoutRecord!;
    const bb = this.getBoundingBox();
    const dx = bb.min[0] - preMin[0], dy = bb.min[1] - preMin[1];
    const all = this.getAllPoints();
    rec.origin = [rec.origin[0] + dx, rec.origin[1] + dy];
    rec.box = { min: [...bb.min], max: [...bb.max] };
    rec.probe = all.length ? [[...all[0]], [...all[all.length - 1]]] : [];
  }

  // --- raster fallback ----------------------------------------------------
  private _buildAsRaster(config: TextConfig): void {
    this._isText = true;
    this.revealFraction = 1;
    this._rasterFontSize = this.fontSize;
    this._rasterFont = this.fontFamily;
    this.chars = new VGroup();
    this._charSource = [];
    this._plainText = this.text.replace(/\n/g, "");
    void config;
    this._buildRasterBox();
  }

  private _buildRasterBox(): void {
    const { width: w, height: h } = estimateTextSize(this.text, this.fontSize, { lineHeight: this.lineSpacing });
    this.points = [
      [-w / 2, h / 2, 0],
      [w / 2, h / 2, 0],
      [w / 2, -h / 2, 0],
      [-w / 2, -h / 2, 0],
    ];
    this.numLines = this.text.split("\n").length;
  }

  // Renderer's drawText reads .font/.numLines/.currentFontHeight().
  get font(): string {
    return this._rasterFont ?? this.fontFamily;
  }
  set font(v: string) {
    this._rasterFont = v;
  }

  currentFontHeight(): number {
    return (this.getHeight() / Math.max(1, this.numLines ?? 1)) / this.lineSpacing;
  }

  // --- vector construction ------------------------------------------------
  private _buildGlyphs(font: any): void {
    const px = UNITS_PER_WORLD;
    const scaleToWorld = (this.fontSize / px) * 1.4;

    this.chars = new VGroup();
    this._charSource = [];

    const lines = this.text.split("\n");
    this._plainText = lines.join("");

    // Vertical advance per line (world units).
    const lineHeight = this.fontSize * this.lineSpacing;

    let sourceIndex = 0; // index into _plainText
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const y = -li * lineHeight; // first line at top, subsequent below
      // One entry per grapheme cluster (not per code point/char) -- a base
      // glyph plus any combining marks share a single VMobject and a single
      // _charSource slot, so `chars`/index-based selection operate on
      // clusters, matching how a user perceives "one character."
      const { entries } = buildGlyphRun(line, { font, px, scaleToWorld, ligatures: !this.disableLigatures });
      for (const entry of entries) {
        const mob = entry.mob;
        mob.fillColor = Color.parse(this.fillColor);
        mob.strokeColor = Color.parse(this.strokeColor);
        mob.fillOpacity = this.fillOpacity;
        mob.strokeWidth = this.strokeWidth;
        mob.strokeOpacity = this.strokeOpacity;
        // Shift onto its line.
        if (y !== 0) mob.shift([0, y, 0]);
        // Always add (even whitespace/empty) so char indices line up with text.
        this.chars.add(mob);
        this.add(mob);
        this._charSource.push(sourceIndex);
        sourceIndex += entry.clusterLength;
      }
    }

    // Whitespace-only text produces no glyph outlines, so its bounding box
    // would degenerate to a point at the origin — silently collapsing any
    // nextTo/layout chain that includes a space token (Code's token rows,
    // for example). Give it an invisible box of the TRUE advance width so
    // it occupies its space like every other Text.
    const hasGeometry = this.chars.submobjects.some((m: any) => m.points?.length);
    if (this.text.length && !hasGeometry) {
      const w = Math.max(
        ...lines.map((line) => measureGlyphRunWidth(line, { font, px, scaleToWorld })),
        1e-6,
      );
      const h = Math.max(lines.length, 1) * lineHeight;
      // Two SINGLE-POINT subpaths at opposite corners: the bounding box spans
      // the full advance box, but a one-point path rasterizes to nothing —
      // even if an animation force-sets opacity (ShowIncreasingSubsets/
      // setOpacity), there is no drawable geometry to light up.
      this.points = [
        [0, h / 2, 0],
        [w, -h / 2, 0],
      ];
      this.subpathStarts = [0, 1];
      this.fillOpacity = 0;
      this.strokeOpacity = 0;
      this.strokeWidth = 0;
    }

    // Centre the whole block (manim positions text about its own centre).
    if (this.submobjects.length || this.points.length) {
      const c = this.getCenter();
      this.shift(V.neg(c));
      const bb = this.getBoundingBox();
      const all = this.getAllPoints();
      this._layoutRecord = {
        box: { min: [...bb.min], max: [...bb.max] },
        origin: [-c[0], -c[1]],
        probe: all.length ? [[...all[0]], [...all[all.length - 1]]] : [],
        lineHeight,
        scaleToWorld,
      };
      // Glyphs were laid out with the first line's BASELINE at y=0, so after
      // centering the baseline sits at -c.y relative to the mobject center.
      // Recorded so token-row layouts (Code) can align mixed-height tokens
      // on a true shared baseline instead of by bounding-box centers.
      this.baselineOffset = -c[1];
    }
  }

  // --- substring selection ------------------------------------------------
  // Indices in _plainText where `substr` occurs (all non-overlapping matches).
  private _matchRanges(substr: string): Array<[number, number]> {
    const ranges: Array<[number, number]> = [];
    if (!substr) return ranges;
    const hay = this._plainText;
    let from = 0;
    while (true) {
      const idx = hay.indexOf(substr, from);
      if (idx < 0) break;
      ranges.push([idx, idx + substr.length]);
      from = idx + substr.length;
    }
    return ranges;
  }

  // Glyph submobjects whose source-character index falls inside any match.
  private _glyphsForRange(start: number, end: number): VMobject[] {
    const out: VMobject[] = [];
    for (let i = 0; i < this.chars.submobjects.length; i++) {
      const src = this._charSource[i];
      if (src >= start && src < end) out.push(this.chars.submobjects[i] as VMobject);
    }
    return out;
  }

  // All matches as an array of VGroups (one per occurrence of `substr`).
  getPartsByText(substr: string): VGroup[] {
    return this._matchRanges(substr).map(([s, e]) => {
      const g = new VGroup();
      for (const m of this._glyphsForRange(s, e)) g.add(m);
      return g;
    });
  }

  // First match as a VGroup (empty VGroup if not found).
  getPartByText(substr: string): VGroup {
    const parts = this.getPartsByText(substr);
    return parts[0] ?? new VGroup();
  }

  // --- word/line splitting -------------------------------------------------
  // `_charSource` indexes into `_plainText` (this.text with "\n" stripped --
  // see _buildGlyphs, which builds it via `lines.join("")` and never assigns
  // a source index to a newline). Word/line ranges are computed in
  // `this.text` index space (which DOES contain "\n") and then translated
  // through `_originalToPlainIndex()` before reusing `_glyphsForRange`, the
  // same lookup `getPartsByText` uses. Note whitespace characters (including
  // plain spaces) DO get their own `chars` entry -- just an invisible one,
  // per the two-single-point-subpath handling below -- so ordinary
  // char-index arithmetic (no special-casing) is enough; only "\n" is absent
  // from the glyph stream.

  // Maps each index of `this.text` to the corresponding index in
  // `_plainText`; positions holding "\n" map to -1 and are never looked up
  // (word ranges never span a newline, since \S+ stops at it; line ranges
  // are computed directly in _plainText offset space instead, see lines()).
  private _originalToPlainIndex(): number[] {
    const map = new Array<number>(this.text.length);
    let plain = 0;
    for (let i = 0; i < this.text.length; i++) {
      if (this.text[i] === "\n") {
        map[i] = -1;
      } else {
        map[i] = plain++;
      }
    }
    return map;
  }

  /**
   * Group `this.chars` into per-word VGroups, splitting on runs of
   * whitespace (including "\n") in the original source text -- a "word" is
   * a maximal run of non-whitespace characters. Whitespace itself produces
   * no word group (runs collapse; multiple spaces between words still
   * yield exactly one boundary). Returned VGroups are NEW wrapper objects
   * whose submobjects are the SAME `chars`/glyph mobject instances (shared
   * identity), so animating a word doesn't disturb `this.chars`' own
   * structure but stays visually consistent with it.
   */
  words(): VGroup[] {
    if (!this.text.length) return [];
    const toPlain = this._originalToPlainIndex();
    const out: VGroup[] = [];
    for (const match of this.text.matchAll(/\S+/g)) {
      const origStart = match.index!;
      const len = match[0].length;
      const plainStart = toPlain[origStart];
      const g = new VGroup();
      for (const m of this._glyphsForRange(plainStart, plainStart + len)) g.add(m);
      out.push(g);
    }
    return out;
  }

  /**
   * Group `this.chars` into per-line VGroups, splitting on "\n" in the
   * original source text. Unlike `words()`, whitespace WITHIN a line
   * (including its invisible space glyphs) is kept. A single line with no
   * newlines returns one VGroup containing everything. Same
   * identity-sharing behavior as `words()`.
   */
  lines(): VGroup[] {
    if (!this.text.length) return [];
    const out: VGroup[] = [];
    let offset = 0; // running index into _plainText, mirrors _buildGlyphs' sourceIndex
    for (const line of this.text.split("\n")) {
      const g = new VGroup();
      for (const m of this._glyphsForRange(offset, offset + line.length)) g.add(m);
      out.push(g);
      offset += line.length;
    }
    return out;
  }

  // --- per-substring styling ----------------------------------------------
  setColorByT2c(t2c?: Record<string, ColorLike>): this {
    if (!t2c) return this;
    for (const [substr, color] of Object.entries(t2c)) {
      for (const part of this.getPartsByText(substr)) {
        for (const g of part.submobjects) {
          (g as VMobject).fillColor = Color.parse(color);
          (g as VMobject).strokeColor = Color.parse(color);
          (g as VMobject).color = Color.parse(color);
        }
      }
    }
    return this;
  }

  /**
   * Colour every occurrence of `substr` after construction (ManimGL's
   * `set_color_by_text`): the post-construction form of the `t2c` option.
   * A substring that does not occur changes nothing. Vector text only: a
   * `Text` built without a font has no glyphs to colour.
   */
  setColorByText(substr: string, color: ColorLike): this {
    return this.setColorByT2c({ [substr]: color });
  }

  /** `setColorByText` for each entry of a `{ substring: colour }` map, in order (ManimGL's `set_color_by_text_to_color_map`). */
  setColorByTextToColorMap(map: Record<string, ColorLike>): this {
    return this.setColorByT2c(map);
  }

  // Per-substring gradient: {substr: [c0, c1, ...]} laid across that substring.
  setColorByT2g(t2g?: Record<string, ColorLike[]>): this {
    if (!t2g) return this;
    for (const [substr, colors] of Object.entries(t2g)) {
      for (const part of this.getPartsByText(substr)) {
        this._gradientAcross(part.submobjects as VMobject[], colors);
      }
    }
    return this;
  }

  // Weight per substring. With a single loaded font we cannot re-shape to a bold
  // face, so we emulate weight by adding a proportional stroke on the fill.
  private _applyT2w(t2w: Record<string, string>): this {
    for (const [substr, weight] of Object.entries(t2w)) {
      const bold = /bold|[6-9]00/i.test(weight);
      for (const part of this.getPartsByText(substr)) {
        for (const g of part.submobjects) {
          const m = g as VMobject;
          if (bold) {
            m.strokeColor = Color.parse(m.fillColor);
            m.strokeWidth = Math.max(m.strokeWidth, this.fontSize * 2.2);
            m.strokeOpacity = m.fillOpacity;
          }
        }
      }
    }
    return this;
  }

  // Slant per substring. Emulated by a horizontal shear about the baseline.
  private _applyT2s(t2s: Record<string, string>): this {
    for (const [substr, slant] of Object.entries(t2s)) {
      if (!/italic|oblique/i.test(slant)) continue;
      for (const part of this.getPartsByText(substr)) {
        for (const g of part.submobjects) {
          const m = g as VMobject;
          for (const p of m.points) p[0] += p[1] * 0.2; // shear x by 0.2*y
        }
      }
    }
    return this;
  }

  // Gradient across the entire text (manim's `gradient=`), spread glyph-wise.
  setColorByGradientText(colors: ColorLike[]): this {
    this._gradientAcross(this.chars.submobjects as VMobject[], colors);
    return this;
  }

  // Distribute a colour ramp across a list of glyphs (left-to-right).
  private _gradientAcross(glyphs: VMobject[], colors: ColorLike[]): void {
    const stops = colors.map((c) => Color.parse(c));
    const n = glyphs.length;
    if (n === 0 || stops.length === 0) return;
    if (stops.length === 1) {
      for (const g of glyphs) {
        g.fillColor = Color.parse(stops[0]);
        g.strokeColor = Color.parse(stops[0]);
        g.color = Color.parse(stops[0]);
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const seg = t * (stops.length - 1);
      const lo = Math.min(stops.length - 1, Math.floor(seg));
      const hi = Math.min(stops.length - 1, lo + 1);
      const local = seg - lo;
      const c = Color.lerp(stops[lo], stops[hi], local);
      g_set(glyphs[i], c);
    }
  }

  // --- overrides ----------------------------------------------------------
  setColor(color: ColorLike): this {
    const c = Color.parse(color);
    this.fillColor = c;
    this.strokeColor = Color.parse(color);
    this._color = Color.parse(color);
    for (const m of this.submobjects) (m as VMobject).setColor(color);
    return this;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    // Rebuild the chars VGroup to reference the copied submobjects (order-preserved).
    const nc = new VGroup();
    for (const s of (c as any).submobjects) nc.add(s);
    (c as any).chars = nc;
    (c as any)._charSource = [...this._charSource];
    (c as any)._plainText = this._plainText;
    if (this._isText) {
      (c as any).fillColor = Color.parse(this.fillColor);
    }
    return c;
  }
}

// Helper: set all colour channels on a glyph.
function g_set(m: VMobject, c: Color): void {
  m.fillColor = Color.parse(c);
  m.strokeColor = Color.parse(c);
  m.color = Color.parse(c);
}

// ---------------------------------------------------------------------------
// MarkupText — parses a small Pango-ish subset and feeds runs into t2c/t2w/t2s.
//   <b>bold</b>  <i>italic</i>
//   <span foreground="#hex">…</span>  <span color="…">…</span>
//   <gradient from=".." to="..">…</gradient>
// Tags are stripped; the plain text is built as a vector Text with the derived
// text-to-* maps.
// ---------------------------------------------------------------------------
interface MarkupRun {
  bold: boolean;
  italic: boolean;
  color?: string;
  gradientFrom?: string;
  gradientTo?: string;
}

export class MarkupText extends Text {
  constructor(markup = "", config: TextConfig = {}) {
    const { plain, t2c, t2w, t2s, t2g } = MarkupText._parse(String(markup));
    // Merge parsed maps under any explicitly-provided config maps (config wins).
    const merged: TextConfig = {
      ...config,
      t2c: { ...t2c, ...(config.t2c ?? {}) },
      t2w: { ...t2w, ...(config.t2w ?? {}) },
      t2s: { ...t2s, ...(config.t2s ?? {}) },
      t2g: { ...t2g, ...(config.t2g ?? {}) },
    };
    super(plain, merged);
  }

  // Very small tag-stack parser. Returns the tag-stripped text plus text-to-*
  // maps keyed by the exact substring each run covers.
  static _parse(markup: string): {
    plain: string;
    t2c: Record<string, string>;
    t2w: Record<string, string>;
    t2s: Record<string, string>;
    t2g: Record<string, string[]>;
  } {
    const t2c: Record<string, string> = {};
    const t2w: Record<string, string> = {};
    const t2s: Record<string, string> = {};
    const t2g: Record<string, string[]> = {};

    let plain = "";
    const stack: MarkupRun[] = [];
    const top = (): MarkupRun => stack[stack.length - 1] ?? { bold: false, italic: false };

    // Accumulate the text covered by each currently-open styled run so that when
    // it closes we can register the substring in the appropriate map.
    type Open = { run: MarkupRun; start: number };
    const open: Open[] = [];

    const tagRe = /<(\/?)([a-zA-Z]+)((?:\s+[^>]*)?)>/g;
    let last = 0;
    let m: RegExpExecArray | null;
    const pushText = (txt: string) => {
      plain += txt;
    };

    while ((m = tagRe.exec(markup)) !== null) {
      pushText(markup.slice(last, m.index));
      last = tagRe.lastIndex;
      const closing = m[1] === "/";
      const name = m[2].toLowerCase();
      const attrs = m[3] ?? "";

      if (!closing) {
        const parent = top();
        const run: MarkupRun = { bold: parent.bold, italic: parent.italic, color: parent.color };
        if (name === "b") run.bold = true;
        else if (name === "i") run.italic = true;
        else if (name === "span") {
          const fg = /(?:foreground|color)\s*=\s*"([^"]*)"/i.exec(attrs);
          if (fg) run.color = fg[1];
          if (/font_weight\s*=\s*"(?:bold|[6-9]00)"/i.test(attrs)) run.bold = true;
          if (/font_style\s*=\s*"(?:italic|oblique)"/i.test(attrs)) run.italic = true;
        } else if (name === "gradient") {
          const from = /from\s*=\s*"?([#\w]+)"?/i.exec(attrs);
          const to = /to\s*=\s*"?([#\w]+)"?/i.exec(attrs);
          run.gradientFrom = from ? from[1] : undefined;
          run.gradientTo = to ? to[1] : undefined;
        }
        stack.push(run);
        open.push({ run, start: plain.length });
      } else {
        const o = open.pop();
        stack.pop();
        if (o) {
          const substr = plain.slice(o.start);
          const run = o.run;
          if (substr) {
            if (run.bold) t2w[substr] = "bold";
            if (run.italic) t2s[substr] = "italic";
            if (run.color) t2c[substr] = run.color;
            if (run.gradientFrom && run.gradientTo) t2g[substr] = [run.gradientFrom, run.gradientTo];
          }
        }
      }
    }
    pushText(markup.slice(last));

    return { plain, t2c, t2w, t2s, t2g };
  }
}
