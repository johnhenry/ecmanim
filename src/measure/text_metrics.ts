// Reliable text metrics (#201). Reports what a Text will actually draw --
// per-line baselines, ascent/descent, cap height, line count, layout versus
// ink bounds -- and says so explicitly when a number is provisional (an
// estimate, a stale layout, or a transformed one). Measurements are immutable
// snapshots stamped with the world space, units and time they were taken in.
//
// How it works: vector `Text` records its construction-time layout box. At
// measure time the current glyph geometry is mapped back onto that record,
// which stays correct under moves and uniform/axis scaling (flagged `scaled`),
// and detects rotation or later point edits (provisional). Raster fallback
// text has no glyph outlines, so everything is a width-formula estimate and is
// reported as provisional with reason `no-vector-font`.

import { Text, RasterText, estimateTextSize } from "../mobject/text/Text.ts";
import { getDefaultFont } from "../mobject/vectorized_text.ts";
import { getTextShapingBackend, isTextShapingBackendActive, measureGlyphRunWidth, UNITS_PER_WORLD } from "../mobject/text_shaping.ts";
import type { Rect, Stamp } from "./geometry.ts";
import { freezeDeep, makeStamp, mobjectId, rectFromMinMax, unionRects } from "./geometry.ts";
import { addSubpathExtents, Extents } from "./extents.ts";

export type MetricQuality = "measured" | "scaled" | "estimated" | "unavailable";

export type ProvisionalReason =
  /** No vector font was available, so size and baselines are a width-formula estimate. */
  | "no-vector-font"
  /** HarfBuzz was requested but the opentype.js backend ran: advances may differ from a HarfBuzz render. */
  | "shaping-backend-differs"
  /** The text was scaled by different amounts on x and y. */
  | "non-uniform-scale"
  /** Glyph points no longer match the layout recorded at construction (rotated or edited). */
  | "geometry-edited-after-layout"
  /** A render-time font fallback cannot be ruled out: the font object has no glyph for some character. */
  | "missing-glyphs";

export interface FontReadiness {
  /** `ready`: a vector font shaped this text. `unavailable`: raster fallback is in use. */
  state: "ready" | "unavailable";
  /** Family name read from the font tables, when present. */
  family: string | null;
  /** Stable per-process ID of the font object; changes when the font changes. */
  fontId: number | null;
  /** Shaping backend that was requested and the one that actually ran last. */
  shapingRequested: "opentype" | "harfbuzz";
  shapingActive: "opentype" | "harfbuzz";
  unitsPerEm: number | null;
}

export interface TextLineMetrics {
  index: number;
  text: string;
  /** World y of this line's baseline, or null when only estimated geometry exists. */
  baseline: number | null;
  /** Advance box: pen start to pen end horizontally, descent..ascent vertically. */
  layout: Rect | null;
  /** Tight extents of the painted glyph outlines, null for blank lines. */
  ink: Rect | null;
  /** Layout width (world units). */
  advance: number | null;
}

export interface TextMetrics {
  version: 1;
  id: string;
  /** Space, units, origin, axis and time these numbers belong to (world, Y-up). */
  stamp: Stamp;
  source: "vector-glyphs" | "raster-estimate";
  provisional: boolean;
  provisionalReasons: ProvisionalReason[];
  /** Per-metric exactness: which numbers to trust and which to treat as estimates. */
  quality: {
    layout: MetricQuality;
    baselines: MetricQuality;
    verticalMetrics: MetricQuality;
    capHeight: MetricQuality;
    ink: MetricQuality;
  };
  lineCount: number;
  lines: TextLineMetrics[];
  /** Union of line layout boxes. */
  layout: Rect | null;
  /** Union of ink boxes. */
  ink: Rect | null;
  /** Font ascent / descent (descent positive), cap and x height, in current world units; null if unavailable. */
  ascent: number | null;
  descent: number | null;
  capHeight: number | null;
  xHeight: number | null;
  /** Distance between consecutive baselines in current world units. */
  lineAdvance: number;
  fontSize: number;
  lineSpacing: number;
  font: FontReadiness;
  /**
   * Invalidation key over everything that changes layout: content, font and
   * its identity, size, weight, slant, spacing, wrap width, ligature setting,
   * shaping backend and render mode. Compare with {@link textMeasurementKey}
   * to learn whether a held measurement is stale. (Tracking is not supported
   * by Text, so it cannot change.)
   */
  key: string;
}

export interface MeasureTextOptions {
  /** Scene time in seconds (recorded in the stamp). */
  time?: number | null;
  frame?: number | null;
  /** Override the stable ID. */
  id?: string;
}

const fontIds = new WeakMap<object, number>();
let nextFontId = 1;

function fontIdOf(font: any): number | null {
  if (!font || typeof font !== "object") return null;
  let id = fontIds.get(font);
  if (id == null) { id = nextFontId++; fontIds.set(font, id); }
  return id;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function familyOf(font: any): string | null {
  const n = font?.names;
  const f = n?.fontFamily ?? n?.windows?.fontFamily ?? n?.macintosh?.fontFamily ?? n?.windows?.preferredFamily ?? n?.preferredFamily;
  if (f && typeof f === "object") return f.en ?? (Object.values(f)[0] as string) ?? null;
  return typeof f === "string" ? f : null;
}

/** What the font layer looks like right now (readiness and shaping), independent of any one Text. */
export function getFontReadiness(font: any = getDefaultFont()): FontReadiness {
  return {
    state: font ? "ready" : "unavailable",
    family: familyOf(font),
    fontId: fontIdOf(font),
    shapingRequested: getTextShapingBackend(),
    shapingActive: isTextShapingBackendActive(),
    unitsPerEm: font?.unitsPerEm ?? null,
  };
}

function textOf(m: any): m is Text | RasterText {
  return m instanceof Text || m instanceof RasterText;
}

/**
 * Invalidation key of a text mobject: changes whenever a re-measure could give
 * a different layout (content, font identity, size, weight, slant, line spacing,
 * wrap width, ligatures, shaping backend, vector vs raster mode).
 */
export function textMeasurementKey(text: Text | RasterText): string {
  const t: any = text;
  const font = t._font ?? null;
  const parts = [
    t.text ?? t.content ?? "",
    t.fontSize ?? "",
    t.fontFamily ?? t.font ?? "",
    t.weight ?? "",
    t.slant ?? "",
    t.align ?? "",
    t.lineSpacing ?? "",
    t.disableLigatures ? 1 : 0,
    t._wrapWidth ?? "",
    fontIdOf(font) ?? "none",
    getTextShapingBackend(),
    t._isText ? "raster" : "vector",
  ];
  return fnv1a(JSON.stringify(parts));
}

/** True when a held measurement no longer matches the text it was taken from. */
export function isTextMeasurementStale(metrics: TextMetrics, text: Text | RasterText): boolean {
  return metrics.key !== textMeasurementKey(text);
}

function glyphExtents(glyph: any): Extents {
  const ex = new Extents();
  if (typeof glyph.getSubpaths === "function") {
    for (const sp of glyph.getSubpaths()) addSubpathExtents(sp, ex);
  } else {
    for (const p of glyph.points ?? []) ex.add(p[0], p[1]);
  }
  return ex;
}

function exRect(ex: Extents): Rect | null {
  return ex.empty ? null : rectFromMinMax(ex.minX, ex.minY, ex.maxX, ex.maxY);
}

/**
 * Measure a Text (or RasterText). Pure read: nothing on the mobject changes, and
 * the returned object is deeply frozen.
 */
export function measureText(text: Text | RasterText, opts: MeasureTextOptions = {}): TextMetrics {
  if (!textOf(text)) throw new TypeError("measureText() expects a Text, MarkupText or RasterText");
  const t: any = text;
  const id = opts.id ?? mobjectId(t);
  const stamp = makeStamp(id, "world", { time: opts.time ?? null, frame: opts.frame ?? null });
  const readiness = getFontReadiness(t._font ?? null);
  const key = textMeasurementKey(text);
  const fontSize: number = t.fontSize ?? 0;
  const lineSpacing: number = t.lineSpacing ?? 1.2;
  const plain: string = t.text ?? "";
  const lineTexts = plain.split("\n");
  const reasons: ProvisionalReason[] = [];

  const rasterMode = !!t._isText || !t._layoutRecord || !t._font;
  if (rasterMode) {
    reasons.push("no-vector-font");
    const bb = (text as any).getBoundingBox();
    const box = rectFromMinMax(bb.min[0], bb.min[1], bb.max[0], bb.max[1]);
    const est = estimateTextSize(plain, fontSize, { lineHeight: lineSpacing });
    const pitch = lineTexts.length > 0 ? box.height / lineTexts.length : fontSize * lineSpacing;
    const lines: TextLineMetrics[] = lineTexts.map((s, i) => {
      const top = box.y + box.height - i * pitch;
      const lw = estimateTextSize(s, fontSize).width * (est.width > 0 ? box.width / est.width : 1);
      const layout: Rect = { x: box.x + (box.width - lw) / 2, y: top - pitch, width: lw, height: pitch };
      return { index: i, text: s, baseline: null, layout, ink: null, advance: lw };
    });
    return freezeDeep({
      version: 1 as const, id, stamp, source: "raster-estimate" as const,
      provisional: true, provisionalReasons: reasons,
      quality: { layout: "estimated", baselines: "unavailable", verticalMetrics: "unavailable", capHeight: "unavailable", ink: "unavailable" } as TextMetrics["quality"],
      lineCount: lineTexts.length, lines, layout: box, ink: null,
      ascent: null, descent: null, capHeight: null, xHeight: null,
      lineAdvance: pitch, fontSize, lineSpacing, font: readiness, key,
    });
  }

  const font = t._font;
  const rec = t._layoutRecord as NonNullable<Text["_layoutRecord"]>;
  const upem: number = font.unitsPerEm || 1000;
  const emWorldAtLayout = UNITS_PER_WORLD * rec.scaleToWorld; // world units per em at construction scale

  // Current geometry vs. recorded layout box -> per-axis mapping.
  const cur = (text as any).getBoundingBox();
  const lw0 = rec.box.max[0] - rec.box.min[0], lh0 = rec.box.max[1] - rec.box.min[1];
  const cw = cur.max[0] - cur.min[0], ch = cur.max[1] - cur.min[1];
  const sx = lw0 > 1e-12 ? cw / lw0 : 1;
  const sy = lh0 > 1e-12 ? ch / lh0 : 1;
  const mapX = (x: number) => cur.min[0] + (x - rec.box.min[0]) * sx;
  const mapY = (y: number) => cur.min[1] + (y - rec.box.min[1]) * sy;

  const scaled = Math.abs(sx - 1) > 1e-9 || Math.abs(sy - 1) > 1e-9;
  if (Math.abs(sx - sy) > 1e-6 * Math.max(1, sx, sy) && lw0 > 1e-12 && lh0 > 1e-12) reasons.push("non-uniform-scale");

  // Detect rotation / point edits via the recorded probe points.
  const all: number[][] = (text as any).getAllPoints();
  if (rec.probe.length === 2 && all.length) {
    const pairs: Array<[number[], number[]]> = [[rec.probe[0], all[0]], [rec.probe[1], all[all.length - 1]]];
    const tol = 1e-6 * Math.max(1, cw, ch);
    for (const [orig, now] of pairs) {
      if (Math.abs(mapX(orig[0]) - now[0]) > tol || Math.abs(mapY(orig[1]) - now[1]) > tol) {
        if (!reasons.includes("geometry-edited-after-layout")) reasons.push("geometry-edited-after-layout");
      }
    }
  }
  if (getTextShapingBackend() !== "opentype" && isTextShapingBackendActive() !== getTextShapingBackend()) {
    reasons.push("shaping-backend-differs");
  }

  // Font vertical metrics (world units at the current scale).
  const asc0 = (font.ascender ?? 0) / upem * emWorldAtLayout;
  const desc0 = -(font.descender ?? 0) / upem * emWorldAtLayout;
  const os2 = font.tables?.os2;
  // OS/2 v2+ carries cap/x height; older tables do not, so fall back to the 'H' / 'x' outlines.
  const glyphTop = (ch: string): number | null => {
    try {
      const g = font.charToGlyph(ch);
      const top = g?.getBoundingBox?.().y2;
      return Number.isFinite(top) && top > 0 ? top : null;
    } catch { return null; }
  };
  const capUnits = os2?.sCapHeight || glyphTop("H");
  const xhUnits = os2?.sxHeight || glyphTop("x");
  const cap0 = capUnits ? (capUnits / upem) * emWorldAtLayout : null;
  const xh0 = xhUnits ? (xhUnits / upem) * emWorldAtLayout : null;
  const hasVertical = Number.isFinite(asc0) && (font.ascender != null);

  // Which glyphs live on which line.
  const lineStart: number[] = [];
  let acc = 0;
  for (const s of lineTexts) { lineStart.push(acc); acc += s.length; }
  const lineInk: Extents[] = lineTexts.map(() => new Extents());
  const chars: any[] = t.chars?.submobjects ?? [];
  let missing = false;
  chars.forEach((g, i) => {
    const src = t._charSource?.[i] ?? 0;
    let li = lineStart.length - 1;
    while (li > 0 && src < lineStart[li]) li--;
    if (g.points?.length > 1 || (g.points?.length === 1)) lineInk[li].merge(glyphExtents(g));
    else if (/\S/.test(t._plainText?.[src] ?? " ")) missing = true; // visible char with no outline
  });
  if (missing) reasons.push("missing-glyphs");

  const px = UNITS_PER_WORLD;
  const lines: TextLineMetrics[] = lineTexts.map((s, i) => {
    const adv0 = measureGlyphRunWidth(s, { font, px, scaleToWorld: rec.scaleToWorld, ligatures: !t.disableLigatures } as any);
    const baseLayout = -i * rec.lineHeight - rec.shift[1];
    const left = mapX(-rec.shift[0]);
    const baseline = mapY(baseLayout);
    const layout: Rect = {
      x: left,
      y: baseline - desc0 * sy,
      width: adv0 * sx,
      height: (asc0 + desc0) * sy,
    };
    return { index: i, text: s, baseline, layout, ink: exRect(lineInk[i]), advance: adv0 * sx };
  });

  const q = (reasonsHit: boolean): MetricQuality => (reasonsHit ? "estimated" : scaled ? "scaled" : "measured");
  const edited = reasons.includes("geometry-edited-after-layout") || reasons.includes("non-uniform-scale");
  const layoutRect = unionRects(lines.map((l) => l.layout));
  const inkRect = unionRects(lines.map((l) => l.ink));

  return freezeDeep({
    version: 1 as const, id, stamp, source: "vector-glyphs" as const,
    provisional: reasons.length > 0, provisionalReasons: reasons,
    quality: {
      layout: q(edited || reasons.includes("shaping-backend-differs")),
      baselines: q(reasons.includes("geometry-edited-after-layout")),
      verticalMetrics: hasVertical ? q(reasons.includes("geometry-edited-after-layout")) : "unavailable",
      capHeight: cap0 != null ? q(false) : "unavailable",
      ink: q(reasons.includes("geometry-edited-after-layout")),
    } as TextMetrics["quality"],
    lineCount: lineTexts.length,
    lines,
    layout: layoutRect,
    ink: inkRect,
    ascent: hasVertical ? asc0 * sy : null,
    descent: hasVertical ? desc0 * sy : null,
    capHeight: cap0 != null ? cap0 * sy : null,
    xHeight: xh0 != null ? xh0 * sy : null,
    lineAdvance: rec.lineHeight * sy,
    fontSize, lineSpacing, font: readiness, key,
  });
}
