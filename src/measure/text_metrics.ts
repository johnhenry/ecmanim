// Reliable text metrics (#201). Reports what a Text will actually draw --
// per-line baselines, ascent/descent, cap height, line count, layout versus
// ink bounds -- and says so explicitly when a number is provisional (an
// estimate, a stale layout, or a transformed one). Measurements are immutable
// snapshots stamped with the world space, units and time they were taken in.
//
// How it works: vector `Text` records its construction-time layout box and pen
// origin (finalized after per-substring styling and placement). At measure
// time the current glyph geometry is mapped back onto that record, which stays
// correct under moves and uniform/axis scaling (flagged `scaled`), and detects
// rotation or later point edits (provisional). Raster fallback text has no
// glyph outlines, so everything is a width-formula estimate and is reported as
// provisional with reason `no-vector-font`.
//
// Composite text is measured from its parts: `Paragraph` from its line
// `Text`s, `Code` from its token rows (line numbers excluded), and `MathTex`
// from glyph outlines (outline ink only: TeX has no font baseline or ascent
// here, so those are `unavailable` and the result is provisional).

import { Text, RasterText, estimateTextSize } from "../mobject/text/Text.ts";
import { DecimalNumber } from "../mobject/value_tracker.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { getDefaultFont } from "../mobject/vectorized_text.ts";
import { getTextShapingBackend, isTextShapingBackendActive, measureGlyphRunWidth, UNITS_PER_WORLD } from "../mobject/text_shaping.ts";
import type { Rect, RectResult, Stamp } from "./geometry.ts";
import { freezeDeep, makeStamp, mobjectId, rectFail, rectFromMinMax, rectOk, rectValue, unionRects } from "./geometry.ts";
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
  | "missing-glyphs"
  /** The content has no font baseline / ascent here (TeX outlines): only the outline ink is measured. */
  | "no-typographic-metrics"
  /** A glyph outline holds a NaN or infinite point, so it cannot be painted whole: the measured ink may cover more than is drawn (#214). */
  | "non-finite-geometry";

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
  layout: RectResult;
  /** Tight extents of the painted glyph outlines; `ok: false` (`blank-line`, `no-glyph-outlines`) when there are none. */
  ink: RectResult;
  /** Layout width (world units). */
  advance: number | null;
}

export interface TextMetrics {
  version: 1;
  id: string;
  /** Space, units, origin, axis and time these numbers belong to (world, Y-up). */
  stamp: Stamp;
  source: "vector-glyphs" | "raster-estimate" | "paragraph-lines" | "code-tokens" | "math-outlines";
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
  layout: RectResult;
  /** Union of ink boxes. */
  ink: RectResult;
  /** Font ascent / descent (descent positive), cap and x height, in current world units; null if unavailable. */
  ascent: number | null;
  descent: number | null;
  capHeight: number | null;
  xHeight: number | null;
  /** World height of one em at the current scale (null for TeX outlines, an estimate for raster text). */
  emHeight: number | null;
  /** Distance between consecutive baselines in current world units. */
  lineAdvance: number;
  fontSize: number;
  lineSpacing: number;
  font: FontReadiness;
  /**
   * Invalidation key over everything that changes what a held measurement
   * means: content, font and its identity, size, weight, slant, spacing, wrap
   * width, ligature setting, the shaping backend that BUILT this text (not the
   * global setting: switching the global backend does not change an existing
   * Text), render mode, and the current transform (a move, scale or rotation
   * changes the key, because the measured world rectangles moved). Compare with
   * {@link textMeasurementKey} to learn whether a held measurement is stale.
   * (Tracking is not supported by Text, so it cannot change.)
   */
  key: string;
}

export interface MeasureTextOptions {
  /** Scene time in seconds (recorded in the stamp). */
  time?: number | null;
  frameIndex?: number | null;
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
  return m instanceof Text || m instanceof RasterText || m instanceof DecimalNumber;
}

type CompositeKind = "paragraph" | "code" | "math";

/** Duck-typed so the measure module does not import the heavy Code / MathTex modules. */
function compositeKind(m: any): CompositeKind | null {
  if (!m || typeof m !== "object") return null;
  if (m.lines && Array.isArray(m.lines.submobjects) && typeof m.alignment === "string" && m.lines.submobjects.every(textOf)) return "paragraph";
  if (m.codeLines && Array.isArray(m.codeLines.submobjects) && m.codeTokens) return "code";
  if (typeof m.tex === "string" && Array.isArray(m.texStrings) && Array.isArray(m.parts)) return "math";
  return null;
}

/** Everything `measureText` accepts. */
export type MeasurableText = Text | RasterText | Mobject;

function transformTerm(m: any): string {
  try {
    const bb = m.getBoundingBox();
    return [...bb.min, ...bb.max].map((v: number) => (Number.isFinite(v) ? v.toPrecision(12) : "nan")).join(",");
  } catch { return ""; }
}

function singleKeyParts(t: any): unknown[] {
  const vector = !t._isText && !!t._font;
  return [
    t.text ?? t.content ?? "",
    t.fontSize ?? "",
    t.fontFamily ?? t.font ?? "",
    t.weight ?? "",
    t.slant ?? "",
    t.align ?? "",
    t.lineSpacing ?? "",
    t.disableLigatures ? 1 : 0,
    t._wrapWidth ?? "",
    fontIdOf(t._font ?? null) ?? "none",
    // Only vector text is shaped; use the backend that built THIS text, not the global setting.
    vector ? (t._shapingBackend ?? "unknown") : "unshaped",
    vector ? "vector" : "raster",
    transformTerm(t),
  ];
}

function textChildren(m: any, kind: CompositeKind): any[] {
  if (kind === "paragraph") return m.lines.submobjects;
  if (kind === "code") return (m.codeLines.submobjects as any[]).map((g) => g.submobjects as any[]);
  return [];
}

/**
 * Invalidation key of a text mobject (Text, MarkupText, RasterText, Paragraph,
 * Code, MathTex): changes whenever a held measurement could stop being true,
 * i.e. content, font identity, size, weight, slant, line spacing, wrap width,
 * ligatures, the shaping backend that built it, vector vs raster mode, and the
 * current transform (moving or scaling the text changes the key).
 */
export function textMeasurementKey(text: MeasurableText): string {
  const t: any = text;
  const kind = compositeKind(t);
  if (kind === "paragraph") {
    return fnv1a(JSON.stringify(["paragraph", t.alignment, t.lineSpacing, transformTerm(t), ...textChildren(t, kind).map(singleKeyParts)]));
  }
  if (kind === "code") {
    return fnv1a(JSON.stringify(["code", t.codeString, t.language, transformTerm(t),
      ...textChildren(t, kind).map((row: any[]) => row.map(singleKeyParts))]));
  }
  if (kind === "math") {
    // "" where a font size would go: a formula's metrics never carried one (its size is in transformTerm).
    return fnv1a(JSON.stringify(["math", t.tex, t.texEnvironment ?? "", "", transformTerm(t)]));
  }
  return fnv1a(JSON.stringify(singleKeyParts(t)));
}

/** True when a held measurement no longer matches the text it was taken from. */
export function isTextMeasurementStale(metrics: TextMetrics, text: MeasurableText): boolean {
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

function exRect(ex: Extents, reason = "blank-line"): RectResult {
  return ex.empty ? rectFail(reason) : rectOk(rectFromMinMax(ex.minX, ex.minY, ex.maxX, ex.maxY));
}

const QUALITY_ORDER: MetricQuality[] = ["measured", "scaled", "estimated", "unavailable"];
const worst = (qs: MetricQuality[]): MetricQuality =>
  qs.reduce<MetricQuality>((a, b) => (QUALITY_ORDER.indexOf(b) > QUALITY_ORDER.indexOf(a) ? b : a), "measured");

/**
 * Measure a Text, MarkupText, RasterText, Paragraph, Code or MathTex. Pure
 * read: nothing on the mobject changes, and the returned object is deeply
 * frozen.
 */
export function measureText(text: MeasurableText, opts: MeasureTextOptions = {}): TextMetrics {
  const kind = compositeKind(text);
  if (kind) return measureComposite(text, kind, opts);
  if (!textOf(text)) {
    throw new TypeError("measureText() expects a Text, MarkupText, RasterText, Paragraph, Code or MathTex");
  }
  return measureSingle(text, opts);
}

function measureSingle(text: Text | RasterText, opts: MeasureTextOptions): TextMetrics {
  const t: any = text;
  const id = opts.id ?? mobjectId(t);
  const stamp = makeStamp(id, "world", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null });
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
      return { index: i, text: s, baseline: null, layout: rectOk(layout), ink: rectFail("no-glyph-outlines", "raster text has no outlines"), advance: lw };
    });
    return freezeDeep({
      version: 1 as const, id, stamp, source: "raster-estimate" as const,
      provisional: true, provisionalReasons: reasons,
      quality: { layout: "estimated", baselines: "unavailable", verticalMetrics: "unavailable", capHeight: "unavailable", ink: "unavailable" } as TextMetrics["quality"],
      lineCount: lineTexts.length, lines, layout: rectOk(box), ink: rectFail("no-glyph-outlines", "raster text has no outlines"),
      ascent: null, descent: null, capHeight: null, xHeight: null,
      emHeight: lineSpacing > 0 ? (pitch / lineSpacing) * 1.4 : null,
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
  const requested = getTextShapingBackend();
  const active = isTextShapingBackendActive();
  if ((requested !== "opentype" && active !== requested) || (t._shapingBackend && t._shapingBackend !== active)) {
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
  let nonFinite = false;
  chars.forEach((g, i) => {
    const src = t._charSource?.[i] ?? 0;
    let li = lineStart.length - 1;
    while (li > 0 && src < lineStart[li]) li--;
    if (g.points?.some?.((p: number[]) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2] ?? 0))) nonFinite = true;
    if (g.points?.length > 1 || (g.points?.length === 1)) lineInk[li].merge(glyphExtents(g));
    else if (/\S/.test(t._plainText?.[src] ?? " ")) missing = true; // visible char with no outline
  });
  if (missing) reasons.push("missing-glyphs");
  if (nonFinite) reasons.push("non-finite-geometry");

  const px = UNITS_PER_WORLD;
  const lines: TextLineMetrics[] = lineTexts.map((s, i) => {
    const adv0 = rec.advances?.[i] ?? measureGlyphRunWidth(s, { font, px, scaleToWorld: rec.scaleToWorld, ligatures: !t.disableLigatures } as any);
    const baseline = mapY(rec.origin[1] - i * rec.lineHeight);
    const layout: Rect = {
      x: mapX(rec.origin[0]),
      y: baseline - desc0 * sy,
      width: adv0 * sx,
      height: (asc0 + desc0) * sy,
    };
    return { index: i, text: s, baseline, layout: rectOk(layout), ink: exRect(lineInk[i]), advance: adv0 * sx };
  });

  const edited = reasons.includes("geometry-edited-after-layout");
  const q = (estimated: boolean): MetricQuality => (estimated ? "estimated" : scaled ? "scaled" : "measured");
  const layoutEstimated = edited || reasons.includes("non-uniform-scale") || reasons.includes("shaping-backend-differs");
  const layoutRect = unionRects(lines.map((l) => rectValue(l.layout)));
  const inkRect = unionRects(lines.map((l) => rectValue(l.ink)));

  return freezeDeep({
    version: 1 as const, id, stamp, source: "vector-glyphs" as const,
    provisional: reasons.length > 0, provisionalReasons: reasons,
    quality: {
      layout: q(layoutEstimated),
      baselines: q(edited),
      verticalMetrics: hasVertical ? q(edited) : "unavailable",
      capHeight: cap0 != null ? q(edited) : "unavailable",
      ink: q(edited),
    } as TextMetrics["quality"],
    lineCount: lineTexts.length,
    lines,
    layout: layoutRect ? rectOk(layoutRect) : rectFail("no-lines"),
    ink: inkRect ? rectOk(inkRect) : rectFail("no-glyph-outlines", "no glyph has an outline"),
    ascent: hasVertical ? asc0 * sy : null,
    descent: hasVertical ? desc0 * sy : null,
    capHeight: cap0 != null ? cap0 * sy : null,
    xHeight: xh0 != null ? xh0 * sy : null,
    emHeight: emWorldAtLayout * sy,
    lineAdvance: rec.lineHeight * sy,
    fontSize, lineSpacing, font: readiness, key,
  });
}

function measureComposite(text: any, kind: CompositeKind, opts: MeasureTextOptions): TextMetrics {
  const id = opts.id ?? mobjectId(text);
  const stamp = makeStamp(id, "world", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null });
  const key = textMeasurementKey(text);

  if (kind === "math") {
    const ex = new Extents();
    const seen = new Set<any>();
    for (const m of (text.getFamily?.() ?? [text]) as any[]) {
      if (seen.has(m)) continue;
      seen.add(m);
      if ((m.points?.length ?? 0) === 0) continue;
      ex.merge(glyphExtents(m));
    }
    const ink = exRect(ex, "no-glyph-outlines");
    const reasons: ProvisionalReason[] = ["no-typographic-metrics"];
    const box = rectValue(ink);
    return freezeDeep({
      version: 1 as const, id, stamp, source: "math-outlines" as const,
      provisional: true, provisionalReasons: reasons,
      quality: { layout: "estimated", baselines: "unavailable", verticalMetrics: "unavailable", capHeight: "unavailable", ink: "measured" } as TextMetrics["quality"],
      lineCount: 1,
      lines: [{ index: 0, text: text.tex, baseline: null, layout: ink, ink, advance: box ? box.width : null }],
      layout: ink, ink,
      ascent: null, descent: null, capHeight: null, xHeight: null,
      emHeight: null,
      // fontSize stays 0 for a formula, as before MathTex had a `fontSize` property: its size is the ink box.
      lineAdvance: box ? box.height : 0, fontSize: 0, lineSpacing: 1,
      font: getFontReadiness(null), key,
    });
  }

  // Paragraph: each child is a Text. Code: each code line is a row of token Texts.
  const rows: Array<{ text: string; parts: TextMetrics[] }> = [];
  if (kind === "paragraph") {
    for (const child of text.lines.submobjects as any[]) {
      const m = measureSingle(child, {});
      rows.push({ text: child.text ?? "", parts: [m] });
    }
  } else {
    for (const row of textChildren(text, "code") as any[][]) {
      const toks = row.filter(textOf).map((tk: any) => measureSingle(tk, {}));
      rows.push({ text: toks.map((m) => m.lines[0]?.text ?? "").join(""), parts: toks });
    }
  }
  const lines: TextLineMetrics[] = [];
  const reasons: ProvisionalReason[] = [];
  const qs: Record<keyof TextMetrics["quality"], MetricQuality[]> = { layout: [], baselines: [], verticalMetrics: [], capHeight: [], ink: [] };
  let asc: number | null = null, desc: number | null = null, cap: number | null = null, xh: number | null = null;
  let first: TextMetrics | null = null;
  for (const row of rows) {
    for (const m of row.parts) {
      first ??= m;
      for (const r of m.provisionalReasons) if (!reasons.includes(r)) reasons.push(r);
      for (const k of Object.keys(qs) as Array<keyof typeof qs>) qs[k].push(m.quality[k]);
      if (m.ascent != null) asc = Math.max(asc ?? -Infinity, m.ascent);
      if (m.descent != null) desc = Math.max(desc ?? -Infinity, m.descent);
      if (m.capHeight != null) cap = Math.max(cap ?? -Infinity, m.capHeight);
      if (m.xHeight != null) xh = Math.max(xh ?? -Infinity, m.xHeight);
    }
    const layouts = row.parts.flatMap((m) => m.lines.map((l) => rectValue(l.layout)));
    const inks = row.parts.flatMap((m) => m.lines.map((l) => rectValue(l.ink)));
    const lay = unionRects(layouts), ink = unionRects(inks);
    const base = row.parts.find((m) => m.lines[0]?.baseline != null)?.lines[0].baseline ?? null;
    lines.push({
      index: lines.length, text: row.text, baseline: base,
      layout: lay ? rectOk(lay) : rectFail("no-lines"),
      ink: ink ? rectOk(ink) : rectFail("blank-line"),
      advance: lay ? lay.width : null,
    });
  }
  const layoutRect = unionRects(lines.map((l) => rectValue(l.layout)));
  const inkRect = unionRects(lines.map((l) => rectValue(l.ink)));
  const b0 = lines[0]?.baseline, b1 = lines[1]?.baseline;
  const lineAdvance = b0 != null && b1 != null ? Math.abs(b0 - b1) : (first?.lineAdvance ?? 0);
  const quality = Object.fromEntries((Object.keys(qs) as Array<keyof typeof qs>).map((k) => [k, qs[k].length ? worst(qs[k]) : "unavailable"])) as TextMetrics["quality"];
  return freezeDeep({
    version: 1 as const, id, stamp,
    source: kind === "paragraph" ? ("paragraph-lines" as const) : ("code-tokens" as const),
    provisional: reasons.length > 0, provisionalReasons: reasons, quality,
    lineCount: lines.length, lines,
    layout: layoutRect ? rectOk(layoutRect) : rectFail("no-lines"),
    ink: inkRect ? rectOk(inkRect) : rectFail("no-glyph-outlines"),
    ascent: asc, descent: desc, capHeight: cap, xHeight: xh,
    emHeight: rows.flatMap((r) => r.parts).reduce<number | null>((a, m) => (m.emHeight != null ? Math.max(a ?? 0, m.emHeight) : a), null),
    lineAdvance,
    fontSize: first?.fontSize ?? 0, lineSpacing: first?.lineSpacing ?? 1,
    font: first?.font ?? getFontReadiness(null), key,
  });
}
