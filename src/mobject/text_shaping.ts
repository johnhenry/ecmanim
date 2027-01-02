// Shared glyph-run builder for both the raster-fallback vector path (Text.ts)
// and VText (vectorized_text.ts) -- previously two independent, near-identical
// "iterate characters, charToGlyph, getPath, advance x" loops. Kerning,
// grapheme-cluster iteration, and (eventually) real HarfBuzz shaping all touch
// this exact loop, so it lives in one place.
//
// Default backend ("opentype", see setTextShapingBackend() below) iterates
// by Unicode grapheme cluster (not UTF-16 code unit or code point), so
// combining-mark sequences and multi-codepoint emoji count as one glyph
// slot -- every code point in a cluster gets its own opentype.js glyph
// outline, merged into a single VMobject per cluster so the whole cluster
// moves/selects as one unit. It does NOT perform GSUB/GPOS shaping (no
// ligatures, no mark-attachment positioning -- combining marks are drawn at
// the same pen position as their base glyph). The optional "harfbuzz"
// backend (text_shaping_hb.ts) does full real shaping instead.

import { VMobject } from "./VMobject.ts";
import { parsePathToSubpaths, subpathsToVMobject } from "./svg_path.ts";
import { work } from "../core/work.ts";

export const UNITS_PER_WORLD = 100; // opentype path uses px; scaled to world after.

/**
 * SVG path data for an opentype.js glyph path, rounded to 3 decimals (what `path.toPathData(3)` is for).
 *
 * `toPathData` rounds through `Math.round(decimalPart + "e+3")`, and a coordinate within float noise of an integer
 * (a pen x accumulated as 171.60000000000002 plus an outline point gives 191.00000000000003) stringifies its
 * fractional part in exponent form ("2.8e-14e+3"), which is NaN. The NaN lands in the path data ("QNaN-6.400") and
 * the glyph is later painted only up to it, while measurement still covers the whole line (#214). So when the
 * library's own output contains a non-finite token the path is serialised here from its commands instead; every
 * other glyph keeps the library's exact output.
 */
export function glyphPathData(path: any): string {
  const d: string = path.toPathData(3);
  if (!/NaN|Infinity|undefined/.test(d)) return d;
  const n = (v: number): string => { const r = Math.round(v * 1000) / 1000; return String(Object.is(r, -0) ? 0 : r); };
  let out = "";
  for (const c of path.commands as any[]) {
    if (c.type === "M" || c.type === "L") out += `${c.type}${n(c.x)} ${n(c.y)}`;
    else if (c.type === "Q") out += `Q${n(c.x1)} ${n(c.y1)} ${n(c.x)} ${n(c.y)}`;
    else if (c.type === "C") out += `C${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)}`;
    else if (c.type === "Z") out += "Z";
  }
  return out;
}

export interface GlyphRunEntry {
  mob: VMobject;
  /** Index into the source line where this cluster begins (UTF-16 code units). */
  sourceStart: number;
  /** Length of this cluster in the source line (UTF-16 code units). */
  clusterLength: number;
}

export interface GlyphRunResult {
  entries: GlyphRunEntry[];
  /** Pen x position (opentype px space, per `px`; NOT world units) after the last glyph. */
  endX: number;
}

export interface BuildGlyphRunOptions {
  font: any;
  /** opentype path px size; defaults to UNITS_PER_WORLD. */
  px?: number;
  scaleToWorld: number;
  /** Apply font kerning between clusters. Default true. */
  kerning?: boolean;
  /** Include GSUB ligature features (liga/clig/calt) when shaping with the
   *  HarfBuzz backend. Default true. No effect on the opentype.js backend
   *  (which never performs GSUB substitution at all). */
  ligatures?: boolean;
}

// --- text-shaping backend selection ----------------------------------------
// Default "opentype": the per-code-point charToGlyph loop below (no GSUB/GPOS
// shaping). Optional "harfbuzz": full shaping via the harfbuzzjs WASM build
// (real ligatures, contextual forms, mark-attachment positioning) -- see
// text_shaping_hb.ts. Loaded lazily via a cached dynamic import (not a static
// one) specifically to avoid a circular module dependency, since
// text_shaping_hb.ts itself imports UNITS_PER_WORLD/types from this file.
export type TextShapingBackend = "opentype" | "harfbuzz";
let _backend: TextShapingBackend = "opentype";
let _lastBackendUsed: TextShapingBackend = "opentype";
let _hbBridge: typeof import("./text_shaping_hb.ts") | null = null;

/** Which backend buildGlyphRun() will *try* to use. */
export function getTextShapingBackend(): TextShapingBackend {
  return _backend;
}

/**
 * Which backend actually ran for the most recent buildGlyphRun() call --
 * may differ from getTextShapingBackend() if HarfBuzz was requested but
 * couldn't be used (not loaded yet, or the active font has no raw bytes),
 * in which case buildGlyphRun() transparently falls back to "opentype".
 */
export function isTextShapingBackendActive(): TextShapingBackend {
  return _lastBackendUsed;
}

/**
 * Select the shaping backend. Selecting "harfbuzz" loads harfbuzzjs (if not
 * already loaded) and resolves once it's ready to use -- await this before
 * constructing Text/VText that should use it; a Text/VText built before the
 * load resolves falls back to "opentype" for that call, not an error.
 */
export async function setTextShapingBackend(backend: TextShapingBackend): Promise<void> {
  _backend = backend;
  if (backend === "harfbuzz" && !_hbBridge) {
    _hbBridge = await import("./text_shaping_hb.ts");
    await _hbBridge.loadHarfBuzz();
  }
}

const graphemeSegmenter: any =
  typeof Intl !== "undefined" && typeof (Intl as any).Segmenter === "function"
    ? new (Intl as any).Segmenter(undefined, { granularity: "grapheme" })
    : null;

function graphemeClusters(line: string): string[] {
  if (graphemeSegmenter) {
    const out: string[] = [];
    for (const seg of graphemeSegmenter.segment(line)) out.push(seg.segment);
    return out;
  }
  // Environments without Intl.Segmenter: fall back to code-point iteration
  // (still better than a raw UTF-16 code-unit split, just not cluster-aware).
  return Array.from(line);
}

// --- memo of laid-out lines (#171) -------------------------------------------
// Most of the time of a Text goes into the outlines of its glyphs, and a scene often has the same text more than once.
// The outlines of a line depend on the font, the line, `px` and the kerning only. They are kept as read from the font,
// and each Text makes points of its own from them, so nothing is shared. Emptied as a whole when it is full.
interface LineRecord { clusters: Array<{ subpaths: number[][][]; length: number }>; endX: number }
const MEMO_LINES = 512, MEMO_POINTS = 200_000;
let _lines = new WeakMap<object, Map<string, LineRecord>>(), _lineCount = 0, _pointCount = 0;

/** @internal How much the memo of laid-out lines holds, for the tests. */
export function textMemoSize(): { lines: number; points: number } {
  return { lines: _lineCount, points: _pointCount };
}

/** @internal */
export function clearTextMemo(): void {
  _lines = new WeakMap();
  _lineCount = _pointCount = 0;
}

function remember(font: object, key: string, record: LineRecord): void {
  if (!font || typeof font !== "object") return; // an empty text needs no font, and can be given anything
  const points = record.clusters.reduce((sum, c) => c.subpaths.reduce((n, subpath) => n + subpath.length, sum), 0);
  if (points > MEMO_POINTS / 4) return;
  if (_lineCount >= MEMO_LINES || _pointCount + points > MEMO_POINTS) clearTextMemo();
  let own = _lines.get(font);
  if (!own) _lines.set(font, (own = new Map()));
  own.set(key, record);
  _lineCount++;
  _pointCount += points;
}

/**
 * Build one VMobject per grapheme cluster in `line`, laid out left-to-right
 * starting at pen position (0,0) in opentype px space. Callers position the
 * whole run (e.g. onto a line's y offset) and add the resulting mobjects.
 */
export function buildGlyphRun(line: string, opts: BuildGlyphRunOptions): GlyphRunResult {
  const { font, scaleToWorld } = opts;

  if (_backend === "harfbuzz" && _hbBridge?.canShapeWithHarfBuzz(font)) {
    const hbResult = _hbBridge.shapeWithHarfBuzz(font, line, { scaleToWorld, ligatures: opts.ligatures });
    if (hbResult) {
      _lastBackendUsed = "harfbuzz";
      return hbResult;
    }
  }
  _lastBackendUsed = "opentype";

  const px = opts.px ?? UNITS_PER_WORLD;
  const kerning = opts.kerning ?? true;
  const scaleFactor = px / font.unitsPerEm;

  const shape = (subpaths: number[][][]): VMobject => {
    const mob = new VMobject();
    if (subpaths.length) subpathsToVMobject(mob, subpaths, { scale: scaleToWorld, translate: [0, 0, 0], flipY: true });
    return mob;
  };
  const key = `${px}|${kerning}|${line}`, known = _lines.get(font)?.get(key);
  if (known) {
    let sourceStart = 0;
    const entries = known.clusters.map(({ subpaths, length }): GlyphRunEntry => {
      sourceStart += length;
      return { mob: shape(subpaths), sourceStart: sourceStart - length, clusterLength: length };
    });
    return { entries, endX: known.endX };
  }

  const clusters = graphemeClusters(line);
  const entries: GlyphRunEntry[] = [], record: LineRecord = { clusters: [], endX: 0 };
  let x = 0;
  let sourceStart = 0;
  let prevGlyph: any = null;

  for (const cluster of clusters) {
    const codePoints = Array.from(cluster);
    const glyphs = codePoints.map((cp) => font.charToGlyph(cp));
    const firstGlyph = glyphs[0] ?? null;

    if (kerning && prevGlyph && firstGlyph) {
      const kern = font.getKerningValue(prevGlyph, firstGlyph) ?? 0;
      if (kern) x += kern * scaleFactor;
    }

    const allSubs: number[][][] = [];
    for (const glyph of glyphs) {
      const gp = glyph.getPath(x, 0, px);
      const d = glyphPathData(gp);
      if (work) work.outlinesRead++;
      if (d && d.length) allSubs.push(...parsePathToSubpaths(d));
    }
    entries.push({ mob: shape(allSubs), sourceStart, clusterLength: cluster.length });
    record.clusters.push({ subpaths: allSubs, length: cluster.length });
    prevGlyph = firstGlyph;
    sourceStart += cluster.length;
    x += (firstGlyph?.advanceWidth ?? font.unitsPerEm * 0.5) * scaleFactor;
  }

  record.endX = x;
  remember(font, key, record);
  return { entries, endX: x };
}

/**
 * Advance width of `line` in world units, via the same safe per-cluster
 * `charToGlyph` + kerning walk as `buildGlyphRun` (deliberately NOT
 * `font.getAdvanceWidth()`/`font.forEachGlyph()` -- those route through
 * opentype.js's whole-string GSUB/bidi shaping pipeline, which throws on
 * some fonts for lookup types it doesn't implement; the per-character path
 * this module already uses to build glyphs avoids that entirely). Skips
 * building any glyph outlines, so this is cheap to call repeatedly (e.g.
 * once per candidate line while word-wrapping).
 */
export function measureGlyphRunWidth(line: string, opts: BuildGlyphRunOptions): number {
  const { font, scaleToWorld } = opts;
  const px = opts.px ?? UNITS_PER_WORLD;
  const kerning = opts.kerning ?? true;
  const scaleFactor = px / font.unitsPerEm;

  const clusters = graphemeClusters(line);
  let x = 0;
  let prevGlyph: any = null;
  for (const cluster of clusters) {
    const codePoints = Array.from(cluster);
    const firstGlyph = font.charToGlyph(codePoints[0]);
    if (kerning && prevGlyph && firstGlyph) {
      const kern = font.getKerningValue(prevGlyph, firstGlyph) ?? 0;
      if (kern) x += kern * scaleFactor;
    }
    prevGlyph = firstGlyph;
    x += (firstGlyph?.advanceWidth ?? font.unitsPerEm * 0.5) * scaleFactor;
  }
  return x * scaleToWorld;
}
