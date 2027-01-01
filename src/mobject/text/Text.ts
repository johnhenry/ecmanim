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
  /** Font for each occurrence of a substring: a name given to `registerFont`, or a parsed font. Vector text only. */
  t2f?: Record<string, any>;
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
  _layoutRecord?: { advances?: number[]; box: { min: number[]; max: number[] }; origin: number[]; probe: number[][]; lineHeight: number; scaleToWorld: number };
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
      warnMissing(config.font, font ? "the default font is used" : "the canvas looks for it");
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

    // Before the glyphs are laid out: some of these change how wide the text is.
    const runs = this._runsOf(config, String(text));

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
    const pieces = this._buildGlyphs(font, runs);
    this.setStyle({
      fillColor: this.fillColor,
      fillOpacity: this.fillOpacity,
      strokeColor: this.strokeColor,
      strokeWidth: this.strokeWidth,
      strokeOpacity: this.strokeOpacity,
    });

    // Apply per-substring styling.
    this._applyRuns(runs);
    if (config.t2s) this._applyT2s(config.t2s);
    if (config.t2w) this._applyT2w(config.t2w);
    if (config.t2c) this.setColorByT2c(config.t2c);
    if (config.t2g) this.setColorByT2g(config.t2g);
    if (config.gradient) this.setColorByGradientText(config.gradient);

    this._drawTextLines(pieces);

    // Re-baseline the layout record on the final geometry: per-substring
    // styling (faux italic shear) and placement below are construction-time
    // edits, not later edits a measurement should call provisional.
    const preMin = this._layoutRecord ? [...this.getBoundingBox().min] : null;
    const at = config.point ?? config.at;
    // A line under the text moves the middle, but not the baseline.
    if (this.submobjects.length > this.chars.submobjects.length) this.baselineOffset! -= this.getCenter()[1];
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

  // --- styled pieces (MarkupText, t2f) --------------------------------------
  /** The runs of the markup, moved to where wrapping left their text, and those of `t2f`. */
  private _runsOf(config: TextConfig, given: string): TextRun[] {
    const plain = this.text.replace(/\n/g, ""), before = given.replace(/\n/g, "");
    let runs: TextRun[] = (config as any)._runs ?? [];
    if (runs.length && plain !== before) {
      // Wrapping changes only the spaces, so the characters between them can be counted.
      const places: number[] = [];
      for (let i = 0; i < plain.length; i++) if (plain[i] !== " ") places.push(i);
      const count = new Array<number>(before.length + 1).fill(0);
      for (let i = 0; i < before.length; i++) count[i + 1] = count[i] + (before[i] !== " " ? 1 : 0);
      runs = runs.map((run) => ({ ...run, start: places[count[run.start]] ?? plain.length, end: (places[count[run.end] - 1] ?? -1) + 1 }))
        .filter((run) => run.end > run.start);
    }
    const out = [...runs];
    for (const [substr, font] of Object.entries(config.t2f ?? {})) {
      for (let at = plain.indexOf(substr); substr && at >= 0; at = plain.indexOf(substr, at + substr.length)) {
        out.push({ start: at, end: at + substr.length, font });
      }
    }
    return out.map((run) => {
      if (typeof run.font !== "string") return run;
      const { font: name, ...rest } = run, found = getRegisteredFont(name);
      if (!found && config.warnMissingFont) warnMissing(name, "the font around it is used");
      return found ? { ...rest, font: found } : rest;
    });
  }

  /** Colour, weight and slant of the runs, on the glyphs. An inner run comes after the one around it. */
  private _applyRuns(runs: TextRun[]): void {
    const slanted = new Set<VMobject>();
    for (const run of runs) {
      const glyphs = this._glyphsForRange(run.start, run.end);
      if (run.italic) for (const g of glyphs) if (!slanted.has(g)) { slanted.add(g); slant(g); }
      if (run.bold) for (const g of glyphs) this._embolden(g);
      if (run.color) for (const g of glyphs) g_set(g, Color.parse(run.color));
      if (run.gradient) this._gradientAcross(glyphs, run.gradient);
    }
  }

  /** The lines of `<u>` and `<s>`, as mobjects after the glyphs. They are not in `chars`. */
  private _drawTextLines(pieces: TextPiece[]): void {
    if (!this._layoutRecord) return;
    const [ox, oy] = this._layoutRecord.origin;
    const lines: Array<{ x0: number; x1: number; top: number; height: number; glyph: VMobject }> = [];
    for (const kind of ["underline", "strike"] as const) {
      for (const p of pieces) {
        if (!p[kind] || !(p.x1 > p.x0)) continue;
        const post = p.font.tables?.post, os2 = p.font.tables?.os2, em = p.em / (p.font.unitsPerEm || 1000);
        const [at, thick] = kind === "underline" ? [post?.underlinePosition, post?.underlineThickness] : [os2?.yStrikeoutPosition, os2?.yStrikeoutSize];
        const height = thick > 0 ? thick * em : p.em * 0.05;
        const top = oy + p.y + (thick > 0 && at ? at * em : p.em * (kind === "underline" ? -0.1 : 0.3));
        const lean = p.italic ? top * SLANT : 0;
        const end = ox + p.x1 + lean;
        let first = true;
        for (let i = 0; i < this._charSource.length; i++) {
          const at = this._charSource[i], glyph = this.chars.submobjects[i] as VMobject, before = lines[lines.length - 1];
          if (at < p.start || at >= p.end) continue;
          // One line for what looks the same, so that there is no seam; a new one where the colour of the text changes.
          const same = !!before && before.top === top && before.height === height && before.glyph.fillColor.toHex(true) === glyph.fillColor.toHex(true);
          if (first ? !(same && Math.abs(before.x1 - (ox + p.x0 + lean)) < 1e-9) : !same) {
            const x0 = ox + p.x0 + lean + (first ? 0 : measureGlyphRunWidth(this._plainText.slice(p.start, at), { font: p.font, px: UNITS_PER_WORLD, scaleToWorld: p.em / UNITS_PER_WORLD }));
            if (!first) before.x1 = x0;
            lines.push({ x0, x1: end, top, height, glyph });
          } else before.x1 = end;
          first = false;
        }
      }
    }
    for (const { x0, x1, top, height, glyph } of lines) {
      const line = new VMobject();
      line.setPointsAsCorners([[x0, top, 0], [x1, top, 0], [x1, top - height, 0], [x0, top - height, 0], [x0, top, 0]]);
      line.setStyle({ fillColor: glyph.fillColor, fillOpacity: glyph.fillOpacity, strokeColor: glyph.fillColor, strokeWidth: 0, strokeOpacity: 0 });
      (line as any)._textLine = true;
      this.add(line);
    }
  }

  /** The parts of a line of text that are laid out alike, from left to right. */
  private _piecesOf(line: string, offset: number, y: number, font: any, runs: TextRun[]): TextPiece[] {
    const cuts = new Set([offset, offset + line.length]);
    for (const run of runs) if (lays(run)) for (const cut of [run.start, run.end]) if (cut > offset && cut < offset + line.length) cuts.add(cut);
    const at = [...cuts].sort((a, b) => a - b);
    const em = this.fontSize * 1.4;
    return at.slice(0, -1).map((start, i) => {
      const piece: TextPiece = { start, end: at[i + 1], x0: 0, x1: 0, y, em, font };
      for (const run of runs) {
        if (run.start > start || run.end <= start) continue;
        if (run.rise) piece.y += run.rise * piece.em;
        if (run.size) {
          const size = "times" in run.size ? piece.em * run.size.times : "named" in run.size ? em * run.size.named : fontSizePt(run.size.points) * 1.4;
          if (size < 1e9) piece.em = size; // sizes inside sizes can grow past every number
        }
        if (run.font) piece.font = run.font;
        if (run.underline) piece.underline = true;
        if (run.strike) piece.strike = true;
        if (run.italic) piece.italic = true;
      }
      return piece;
    });
  }

  // --- vector construction ------------------------------------------------
  private _buildGlyphs(font: any, runs: TextRun[] = []): TextPiece[] {
    const px = UNITS_PER_WORLD;
    const scaleToWorld = (this.fontSize / px) * 1.4;

    this.chars = new VGroup();
    this._charSource = [];

    const lines = this.text.split("\n");
    this._plainText = lines.join("");

    // Vertical advance per line (world units).
    const lineHeight = this.fontSize * this.lineSpacing;

    // Without a run that moves or resizes text, or draws a line, each line is one piece.
    const styled = runs.some(lays);
    const all: TextPiece[] = [], advances: number[] = [];

    let sourceIndex = 0; // index into _plainText
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const y = -li * lineHeight; // first line at top, subsequent below
      // One entry per grapheme cluster (not per code point/char) -- a base
      // glyph plus any combining marks share a single VMobject and a single
      // _charSource slot, so `chars`/index-based selection operate on
      // clusters, matching how a user perceives "one character."
      const pieces = styled ? this._piecesOf(line, sourceIndex, y, font, runs) : [];
      const entries = styled ? [] : buildGlyphRun(line, { font, px, scaleToWorld, ligatures: !this.disableLigatures }).entries;
      let pen = 0;
      for (const piece of pieces) {
        const scale = piece.em / px;
        const run = buildGlyphRun(this._plainText.slice(piece.start, piece.end), { font: piece.font, px, scaleToWorld: scale, ligatures: !this.disableLigatures });
        piece.x0 = pen;
        for (const entry of run.entries) {
          if (pen !== 0 || piece.y !== y) entry.mob.shift([pen, piece.y - y, 0]);
          entries.push(entry);
        }
        pen = piece.x1 = pen + run.endX * scale;
        all.push(piece);
      }
      if (styled) advances.push(pen);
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
        ...(styled ? { advances } : {}),
      };
      // Glyphs were laid out with the first line's BASELINE at y=0, so after
      // centering the baseline sits at -c.y relative to the mobject center.
      // Recorded so token-row layouts (Code) can align mixed-height tokens
      // on a true shared baseline instead of by bounding-box centers.
      this.baselineOffset = -c[1];
    }
    return all;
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
          if (bold) this._embolden(g as VMobject);
        }
      }
    }
    return this;
  }

  private _embolden(m: VMobject): void {
    m.strokeColor = Color.parse(m.fillColor);
    m.strokeWidth = Math.max(m.strokeWidth, this.fontSize * 2.2);
    m.strokeOpacity = m.fillOpacity;
  }

  // Slant per substring. Emulated by a horizontal shear about the baseline.
  private _applyT2s(t2s: Record<string, string>): this {
    for (const [substr, how] of Object.entries(t2s)) {
      if (!/italic|oblique/i.test(how)) continue;
      for (const part of this.getPartsByText(substr)) {
        for (const g of part.submobjects) {
          slant(g as VMobject);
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
    for (const s of (c as any).submobjects) if (!s._textLine) nc.add(s);
    (c as any).chars = nc;
    (c as any)._charSource = [...this._charSource];
    (c as any)._plainText = this._plainText;
    if (this._isText) {
      (c as any).fillColor = Color.parse(this.fillColor);
    }
    return c;
  }
}

/** Characters of one line that are laid out alike. `x0`, `x1` and `y` (the baseline) count from the start of the first line. */
interface TextPiece {
  start: number; end: number;
  x0: number; x1: number; y: number;
  /** Size of an em, in scene units. */
  em: number;
  font: any;
  underline?: boolean; strike?: boolean; italic?: boolean;
}

/** Italics are emulated: x moves by this much of y. */
const SLANT = 0.2;
function slant(m: VMobject): void {
  for (const p of m.points) p[0] += p[1] * SLANT;
}

function warnMissing(name: string, instead: string): void {
  const known = fontList();
  warnOnce(`font ${name.trim().toLowerCase()}`, `Text: the font ${JSON.stringify(name)} is not registered, so ${instead}. Registered: ${known.length ? known.join(", ") : "none"}. See registerFont().`);
}

// Helper: set all colour channels on a glyph.
function g_set(m: VMobject, c: Color): void {
  m.fillColor = Color.parse(c);
  m.strokeColor = Color.parse(c);
  m.color = Color.parse(c);
}

// ---------------------------------------------------------------------------
// MarkupText: the tags of Pango markup that Manim CE uses, for a vector Text.
// Each tag styles the text between it and its closing tag, and nothing else.
// ---------------------------------------------------------------------------

/** What one pair of tags, or one entry of `t2f`, does to the characters [start, end), counted without line breaks. */
interface TextRun {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  gradient?: [string, string];
  /** A name given to `registerFont`, or a parsed font. */
  font?: any;
  /** Times the size around it, a size of its own in points, or times that of the whole text (a name such as "large"). */
  size?: { times: number } | { points: number } | { named: number };
  /** How far the text is moved up, in ems of the text around it. */
  rise?: number;
  underline?: boolean;
  strike?: boolean;
}

/** Whether the run changes where glyphs are, or needs to know it. */
const lays = (r: TextRun): boolean => !!(r.font || r.size || r.rise || r.underline || r.strike);

/** Pango's steps between named sizes. */
const STEP = 1.2;
const NAMED_SIZES: Record<string, number> = { "xx-small": -3, "x-small": -2, small: -1, medium: 0, large: 1, "x-large": 2, "xx-large": 3 };

/** `font_size` of a span, or null for one that is not understood. */
function markupSize(value: string): TextRun["size"] | null {
  const v = value.trim().toLowerCase();
  if (Object.hasOwn(NAMED_SIZES, v)) return { named: STEP ** NAMED_SIZES[v] };
  if (v === "larger") return { times: STEP };
  if (v === "smaller") return { times: 1 / STEP };
  const number = /^(\d+(?:\.\d+)?|\.\d+)(pt|%)?$/.exec(v);
  // The limit is that of Pango, a 32-bit number of 1024ths of a point.
  if (!number || !(Number(number[1]) > 0) || Number(number[1]) >= 2 ** (number[2] ? 21 : 31)) return null;
  if (number[2] === "%") return { times: Number(number[1]) / 100 };
  return { points: number[2] === "pt" ? Number(number[1]) : Number(number[1]) / 1024 };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Replace `&lt;`, `&#60;`, `&#x3c;` and the like. What is not an entity stays as it is. */
function unescapeMarkup(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** The style of one opening tag. A tag that is not known gives an empty one: it is left out of the text, as before. */
function markupStyle(name: string, attributes: string): Omit<TextRun, "start" | "end"> {
  const a: Record<string, string> = {};
  // Each word is read once, also one without a value.
  for (const m of attributes.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const value = m[2] ?? m[3] ?? m[4];
    if (value !== undefined) a[m[1].toLowerCase()] = unescapeMarkup(value);
  }
  switch (name) {
    case "b": return { bold: true };
    case "i": return { italic: true };
    case "u": return { underline: true };
    case "s": return { strike: true };
    case "big": return { size: { times: STEP } };
    case "small": return { size: { times: 1 / STEP } };
    case "sub": return { size: { times: 0.7 }, rise: -0.15 };
    case "sup": return { size: { times: 0.7 }, rise: 0.35 };
    case "tt": return { font: "monospace" };
    case "color": return { color: a.col ?? a.color ?? a.c };
    case "gradient": return a.from && a.to ? { gradient: [a.from, a.to] } : {};
    case "span": {
      const size = a.font_size ?? a.size;
      return {
        color: a.foreground ?? a.color ?? a.fgcolor,
        bold: /^(?:bold|[6-9]00)$/i.test(a.font_weight ?? a.weight ?? "") || undefined,
        italic: /^(?:italic|oblique)$/i.test(a.font_style ?? a.style ?? "") || undefined,
        font: a.font_family ?? a.face,
        size: size === undefined ? undefined : markupSize(size) ?? undefined,
        underline: (a.underline !== undefined && !/^(?:none|false)$/i.test(a.underline)) || undefined,
        strike: /^(?:true|yes|1)$/i.test(a.strikethrough ?? "") || undefined,
      };
    }
    default: return {};
  }
}

export class MarkupText extends Text {
  /**
   * Text with tags, as Manim CE's `MarkupText`: `<b>`, `<i>`, `<u>`, `<s>`, `<sub>`, `<sup>`, `<big>`, `<small>`,
   * `<tt>`, `<color col="...">`, `<gradient from="..." to="...">` and `<span foreground="..." font_size="...">`.
   * Write `&lt;` for `<` and `&amp;` for `&`. The maps of `config`, such as `t2c`, come on top of the tags.
   */
  constructor(markup = "", config: TextConfig = {}) {
    const { plain, runs } = MarkupText._parse(String(markup));
    super(plain, { ...config, _runs: runs } as TextConfig);
  }

  /** The text without its tags, and what each pair of tags does. In the order in which they open: the inner one counts. */
  static _parse(markup: string): { plain: string; runs: TextRun[] } {
    let plain = "", length = 0, last = 0;
    const push = (raw: string): void => {
      const text = unescapeMarkup(raw);
      plain += text;
      length += text.replace(/\n/g, "").length;
    };
    const runs: TextRun[] = [];
    const open = new Map<string, TextRun[]>(); // by name, the innermost one last
    // After the last ">" there is no tag.
    for (const m of markup.slice(0, markup.lastIndexOf(">") + 1).matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[^>]*)?)>/g)) {
      push(markup.slice(last, m.index));
      last = m.index + m[0].length;
      const name = m[2].toLowerCase();
      if (!m[1]) {
        const run: TextRun = { start: length, end: -1, ...markupStyle(name, m[3]) };
        runs.push(run);
        if (!open.has(name)) open.set(name, []);
        open.get(name)!.push(run);
        continue;
      }
      // `<b><i>x</b></i>`: each tag ends where its own closing tag is.
      const run = open.get(name)?.pop();
      if (run) run.end = length;
    }
    push(markup.slice(last));
    return { plain, runs: runs.filter((r) => r.end > r.start) }; // a tag that is not closed does nothing
  }
}
