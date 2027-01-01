// Frame inspection with a versioned JSON report (#172 "Composition integration").
//
// `snapshotFrame` records an immutable measurement of what is on screen,
// `runChecks` evaluates layout checks over a snapshot, and `reinspect` re-runs
// them on the SAME snapshot after a proposed correction (translations applied
// to the measurements, not to the scene), so a placement tool can validate a
// repair before touching anything. Diagnostics work with no solver installed.
//
// Everything is measured in CAMERA space (centered on the visible frame, Y-up,
// scene units of the visible frame), through a camera synced the way the
// renderer syncs it (a detached copy; the live camera is never written).
//
// Checks: `cut` / `off-screen` (past a frame edge by more than a tolerance),
// `text-overlap` (overlap above a fraction of the smaller text box; identical
// ink in the same place is ignored), `small-text` (em size under a pixel
// threshold at 1080p), `crossing` (a shape's stroked polyline passes through a
// text's ink box, Liang-Barsky; grid lines and lines hidden under a later opaque
// fill are ignored) and `covered` (a later opaque fill covers more than 30% of
// a text's 7x7 sample points, even-odd).
// Intentional overlap and scoped suppression are reported under `suppressed`,
// never as a silent pass. Items that cannot be checked (invisible, behind the
// camera, partially unprojectable) are listed under `skippedItems` with a
// reason, never dropped silently. Under a moved camera, cut text becomes a note
// (#172), because the author moved the view on purpose.

import { drawing, partsDrawn } from "../core/drawn_parts.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { Text, RasterText } from "../mobject/text/Text.ts";
import { DecimalNumber } from "../mobject/value_tracker.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import { NumberPlane, PolarPlane } from "../mobject/coordinate_systems.ts";
import { BackgroundRectangle } from "../mobject/shape_matchers.ts";
import type { CoordinateSpace, Point, Rect, RectResult, Stamp } from "./geometry.ts";
import {
  SPACES, freezeDeep, makeStamp, mobjectId, overlapArea, rectArea, rectFail, rectIsEmpty, rectOk, rectValue,
} from "./geometry.ts";
import { measureBounds } from "./bounds.ts";
import { measureText } from "./text_metrics.ts";
import type { TextMetrics } from "./text_metrics.ts";
import { clipSegmentToRect, pointInSubpathsEvenOdd, subpathsBounds } from "./overlaps.ts";
import { cameraIsMoved, createSpaceConverter, syncCamera } from "./spaces.ts";
import type { CameraLike, SpaceConverter } from "./spaces.ts";

export type InspectCheck = "cut" | "off-screen" | "text-overlap" | "small-text" | "crossing" | "covered";
export type InspectSeverity = "error" | "warning" | "note";

/** One painted member of a non-text object, flattened to polylines in camera space. */
export interface ShapePath {
  /** Draw order across the whole frame (text and shapes share one counter); later paints on top. */
  order: number;
  stroke: boolean;
  fill: boolean;
  /** Fill is (nearly) opaque, so it hides what is drawn before it. */
  fillOpaque: boolean;
  /** Part of a grid (NumberPlane and the like): ignored by `crossing`. */
  grid: boolean;
  /** Flattened subpaths, camera space (scene units, Y-up). Curves are sampled; points that cannot be projected split a subpath. */
  subpaths: Point[][];
}

export interface InspectItem {
  id: string;
  name: string;
  kind: string;
  isText: boolean;
  /** Painted footprint in camera space (visible-frame scene units, Y-up); `ok: false` with a reason when it cannot be placed (e.g. behind the camera). */
  rect: RectResult;
  /** Text only: ink (or estimated layout) in camera space. */
  textRect: RectResult;
  /** Text only: em size in px at 1080p reference height, measured through the camera (null when it cannot be). */
  emPx1080: number | null;
  /** Text measurement was provisional. */
  provisional: boolean;
  /** False when some sampled points could not be projected, so `rect` covers only part of the item. */
  complete: boolean;
  /** Optional author-facing location, e.g. `scene.ts:42`. */
  source: string | null;
  /** Draw order of the item's first painted node (later paints on top). */
  order: number;
  /** Painted paths for `crossing` / `covered` (non-text items only; null for text). */
  shape: { paths: ShapePath[]; complete: boolean } | null;
}

/** An object the snapshot could not measure, with the reason. */
export interface OmittedItem {
  id: string;
  name: string;
  reason: string;
  detail?: string;
}

export interface FrameSnapshot {
  version: 1;
  stamp: Stamp;
  /** Camera-space frame: the CURRENT visible frame, centered. */
  frame: Rect;
  /** The camera had been moved (pan, zoom, roll, tilt, effects or a frame mobject). */
  cameraMoved: boolean;
  pixelWidth: number;
  pixelHeight: number;
  items: InspectItem[];
  /** Objects that were not measured (invisible, transparent, empty), with reasons. */
  omitted: OmittedItem[];
}

export interface InspectOptions {
  /** Camera to project through (synced like the renderer; never written). Default: a plain 1920x1080 camera. */
  camera?: CameraLike | null;
  time?: number | null;
  frameIndex?: number | null;
  /**
   * Overshoot allowed past a frame edge, in scene units of a DEFAULT (8-high)
   * frame. It is scaled by visible-frame height / 8, so it means the same number
   * of pixels at any camera or frame zoom. Default 0.02.
   */
  cutTolerance?: number;
  /** Overlap threshold as a fraction of the smaller text box. Default 0.05. */
  overlapFraction?: number;
  /** Minimum em size in px at 1080p. Default 20. */
  minTextPx?: number;
  /**
   * `crossing`: the text box is shrunk by this much on every side before a line
   * counts as crossing it (scene units of an 8-high frame, scaled with the
   * frame like `cutTolerance`), so an underline or a box edge that only touches
   * the ink is not reported. Default 0.02.
   */
  crossingTolerance?: number;
  /** `covered`: fraction of a text's 7x7 sample points a later opaque fill may hide. Default 0.3. */
  coveredFraction?: number;
  /** Pairs of ids that overlap on purpose (reported under `suppressed`). `"*"` matches any id. */
  intentionalOverlaps?: ReadonlyArray<readonly [string, string]>;
  /** Scoped suppressions: skip a check for these ids (reported under `suppressed`). */
  suppress?: ReadonlyArray<{ check: InspectCheck; ids?: ReadonlyArray<string>; reason?: string }>;
  /** Map id -> `file:line`, e.g. captured at construction. Falls back to `mob._source`. */
  locations?: ReadonlyMap<string, string> | Record<string, string>;
  /** Override how object IDs are derived (default: `mobjectId`, `ClassName#n`). Used for every reported id. */
  ids?: (m: Mobject) => string;
}

export interface InspectProblem {
  /** Stable key: check + sorted object IDs. Same problem -> same key across frames. */
  key: string;
  check: InspectCheck;
  severity: InspectSeverity;
  message: string;
  objects: Array<{ id: string; name: string; source: string | null }>;
  /** Space the bounds are in (always camera space for now). */
  space: CoordinateSpace;
  time: number | null;
  frame: number | null;
  bounds: Rect[];
  threshold: number;
  evidence: Record<string, number | string | boolean | null>;
}

/** An item (or a check on it) that was not evaluated, with the reason. */
export interface SkippedItem {
  id: string;
  name: string;
  /** The check that could not run, or `all` when the item was not measured at all. */
  check: InspectCheck | "all";
  reason: string;
  detail?: string;
}

export interface InspectReport {
  version: 1;
  stamp: Stamp;
  space: CoordinateSpace;
  frameRect: Rect;
  problems: InspectProblem[];
  suppressed: Array<{ key: string; check: InspectCheck; reason: string; objects: string[] }>;
  /** Checks that are not implemented at all. */
  skipped: Array<{ check: InspectCheck; reason: string }>;
  /** Objects or per-object checks that could not be evaluated (invisible, behind the camera, partly unprojectable...). */
  skippedItems: SkippedItem[];
  /** Report-level remarks, e.g. that the camera had been moved. */
  notes: string[];
  /** True when no `error` problems remain. */
  ok: boolean;
  counts: { error: number; warning: number; note: number };
}

const DEFAULT_CAMERA = (): CameraLike => new Camera() as unknown as CameraLike;
const DEFAULT_FRAME_HEIGHT = 8;

function locationOf(m: any, id: string, locs: InspectOptions["locations"]): string | null {
  if (locs) {
    const v = locs instanceof Map ? locs.get(id) : (locs as Record<string, string>)[id];
    if (v) return v;
  }
  return typeof m._source === "string" ? m._source : null;
}

function isTextual(m: any): boolean {
  if (m instanceof Text || m instanceof RasterText || m instanceof DecimalNumber) return true;
  // Paragraph / Code / MathTex are measured whole (see measureText)
  return !!(m && ((m.lines && typeof m.alignment === "string") || (m.codeLines && m.codeTokens) || (typeof m.tex === "string" && Array.isArray(m.texStrings))));
}

interface TextRoot { mob: Mobject; fixed: boolean }

function collectTexts(root: Mobject, fixed: boolean, out: TextRoot[], seen: Set<Mobject>): void {
  if (seen.has(root)) return;
  seen.add(root);
  const f = fixed || !!(root as any)._fixedInFrame;
  if (isTextual(root)) { out.push({ mob: root, fixed: f }); return; }
  for (const s of partsDrawn(root)) collectTexts(s, f, out, seen);
}

const camSpace = (): CoordinateSpace => {
  const c = SPACES.camera;
  return { name: c.name, units: c.units, origin: c.origin, yAxis: c.yAxis };
};

/** Measure a frame's contents once, into an immutable snapshot (camera space, Y-up). */
export function snapshotFrame(mobjects: ReadonlyArray<Mobject>, opts: InspectOptions = {}): FrameSnapshot {
  return drawing(mobjects, () => snapshotOf(mobjects, opts));
}

function snapshotOf(mobjects: ReadonlyArray<Mobject>, opts: InspectOptions): FrameSnapshot {
  const camera = syncCamera(opts.camera ?? DEFAULT_CAMERA());
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));
  const conv = createSpaceConverter(camera, { sync: false });
  const vis = conv.visible;
  const frame: Rect = { x: -vis.width / 2, y: -vis.height / 2, width: vis.width, height: vis.height };
  const items: InspectItem[] = [];
  const omitted: OmittedItem[] = [];

  /** Painted footprint in camera space, via the projected frame-pixel envelope. */
  const cameraRect = (b: ReturnType<typeof measureBounds>): { rect: RectResult; complete: boolean } => {
    const p = b.projected;
    if (!p.ok) return { rect: rectFail(p.reason, p.detail), complete: false };
    const tl = conv.frameToCamera({ x: p.envelope.x, y: p.envelope.y });
    const br = conv.frameToCamera({ x: p.envelope.x + p.envelope.width, y: p.envelope.y + p.envelope.height });
    return { rect: rectOk({ x: tl.x, y: br.y, width: br.x - tl.x, height: tl.y - br.y }), complete: p.complete };
  };

  // Draw order, the renderer's own: ascending inherited zIndex, then painter's depth under a 3D camera, then
  // pre-order (CanvasRenderer.renderMobjects). Later paints on top. One rank over the whole frame, so text and shapes compare.
  const orderOf = new Map<Mobject, number>();
  {
    const projDepth = typeof (camera as any)?.projectionDepth === "function" ? (camera as any).projectionDepth.bind(camera) : null;
    const flat: Array<{ m: Mobject; z: number; depth: number; seq: number }> = [];
    const walk = (m: any, inheritedZ: number) => {
      if (orderOf.has(m)) return;
      orderOf.set(m, -1);
      const z = m.zIndex ?? inheritedZ;
      let depth = 0;
      const pts: number[][] | undefined = m.points;
      if (projDepth && pts && pts.length) {
        const c = [0, 0, 0];
        for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2] || 0; }
        depth = projDepth([c[0] / pts.length, c[1] / pts.length, c[2] / pts.length]);
      }
      flat.push({ m, z, depth, seq: flat.length });
      for (const c of partsDrawn(m)) walk(c, z);
    };
    for (const m of mobjects) walk(m, 0);
    flat.sort((a, b) => (a.z - b.z) || (a.depth - b.depth) || (a.seq - b.seq));
    flat.forEach((f, i) => orderOf.set(f.m, i));
  }

  /** Painted paths of a non-text object, flattened into camera space. */
  const collectShape = (root: Mobject, rootFixed: boolean): InspectItem["shape"] => {
    const paths: ShapePath[] = [];
    let complete = true;
    const seen = new Set<Mobject>();
    const visit = (node: any, fixed: boolean, grid: boolean): void => {
      if (seen.has(node)) return;
      seen.add(node);
      if (isTextual(node) || node._isImage) return; // measured separately / no path
      const f = fixed || !!node._fixedInFrame;
      // By class (so a subclass and a minified build both count), a `_isGrid` marker for your own grids, or a name with "grid".
      const g = grid || node instanceof NumberPlane || node instanceof PolarPlane || node._isGrid === true || /grid/i.test(String(node.name ?? ""));
      // A backdrop (BackgroundRectangle, or anything with `_isBackdrop`) hides what is under it whatever its fill opacity.
      const backdrop = node instanceof BackgroundRectangle || node._isBackdrop === true;
      const op = node.opacity ?? 1;
      const pts: number[][] | undefined = node.points;
      if (pts && pts.length > 0 && typeof node.getSubpaths === "function" && op > 0) {
        const fillA = op * (node.fillOpacity ?? 0);
        const fill = fillA > 0;
        const stroke = (node.strokeOpacity ?? 0) > 0 && (node.strokeWidth ?? 0) > 0;
        if (fill || stroke) {
          const tc: SpaceConverter = f ? conv.with({ fixedInFrame: true }) : conv;
          const subpaths: Point[][] = [];
          for (const sp of node.getSubpaths() as number[][][]) {
            let cur: Point[] = [];
            const flush = () => { if (cur.length > 1) subpaths.push(cur); cur = []; };
            const push = (x: number, y: number, z: number) => {
              const r = tc.worldToFrame([x, y, z]);
              if (!r.ok) { complete = false; flush(); return; }
              const c = conv.frameToCamera(r.point);
              cur.push({ x: c.x, y: c.y });
            };
            const nc = Math.floor((sp.length - 1) / 3);
            if (nc < 1) { for (const p of sp) push(p[0], p[1], p[2] || 0); flush(); continue; }
            push(sp[0][0], sp[0][1], sp[0][2] || 0);
            for (let i = 0; i < nc; i++) {
              const [a, b, c, d] = [sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]];
              for (let k = 1; k <= 8; k++) {
                const t = k / 8, u = 1 - t;
                const ff = (j: number) => u * u * u * (a[j] || 0) + 3 * u * u * t * (b[j] || 0) + 3 * u * t * t * (c[j] || 0) + t * t * t * (d[j] || 0);
                push(ff(0), ff(1), ff(2));
              }
            }
            flush();
          }
          paths.push({ order: orderOf.get(node) ?? 0, stroke, fill, fillOpaque: fill && (fillA >= 0.95 || backdrop), grid: g, subpaths });
        }
      }
      for (const c of partsDrawn(node)) visit(c, f, g);
    };
    visit(root, rootFixed, false);
    return { paths, complete };
  };

  const textRoots: TextRoot[] = [];
  const nonText: Mobject[] = [];
  const probe = new Set<Mobject>();
  for (const m of mobjects) {
    const texts: TextRoot[] = [];
    collectTexts(m, false, texts, probe);
    if (texts.length === 1 && texts[0].mob === m) textRoots.push(texts[0]);
    else { textRoots.push(...texts); nonText.push(m); }
  }

  const seenText = new Set<Mobject>();
  for (const { mob: t, fixed } of textRoots) {
    if (seenText.has(t)) continue;
    seenText.add(t);
    const id = idOf(t);
    const name = (t as any).name ?? t.constructor.name;
    const b = measureBounds(t, { camera, time: opts.time, frameIndex: opts.frameIndex, id });
    if (!b.visible) {
      omitted.push({ id, name, reason: b.visibilityReasons[0] ?? "not-painted", detail: "text does not paint (transparent, or no fill and stroke)" });
      continue;
    }
    const metrics: TextMetrics = measureText(t as Text, { id });
    // Fixed-in-frame text lives in the flat frame mapping under a 3D camera; use it for the metric rects too.
    const tc: SpaceConverter = fixed ? conv.with({ fixedInFrame: true }) : conv;
    const inkRect = rectValue(metrics.ink) ?? rectValue(metrics.layout);
    const z = (t as any).getCenter?.()[2] ?? 0;
    const asCamera = (r: Rect | null): RectResult => {
      if (!r) return rectFail("no-geometry", "the text has neither ink nor a layout box");
      const c = tc.convertRect(r, "world", "camera", { z });
      return c.ok ? rectOk(c.rect) : rectFail(c.reason, c.detail);
    };
    // Em size as drawn: the em height in world units, projected through the camera, in px at 1080p.
    let emPx1080: number | null = null;
    const line0 = metrics.lines.find((l) => l.layout.ok);
    const emWorld = metrics.emHeight;
    if (line0 && line0.layout.ok && emWorld != null && emWorld > 0) {
      const lr = line0.layout.rect;
      const a = tc.worldToFrame([lr.x, lr.y, z]);
      const c = tc.worldToFrame([lr.x, lr.y + emWorld, z]);
      if (a.ok && c.ok) emPx1080 = Math.hypot(c.point.x - a.point.x, c.point.y - a.point.y) * (1080 / camera.pixelHeight);
    }
    const cr = cameraRect(b);
    items.push({
      id, name, kind: t.constructor.name, isText: true,
      rect: cr.rect, textRect: asCamera(inkRect), emPx1080,
      provisional: metrics.provisional, complete: cr.complete,
      source: locationOf(t, id, opts.locations),
      order: orderOf.get(t) ?? 0, shape: null,
    });
  }
  for (const m of nonText) {
    const id = idOf(m);
    const b = measureBounds(m, { camera, time: opts.time, frameIndex: opts.frameIndex, id });
    const name = (m as any).name ?? m.constructor.name;
    if (!b.visible) {
      omitted.push({ id, name, reason: b.visibilityReasons[0] ?? "not-painted" });
      continue;
    }
    const cr = cameraRect(b);
    items.push({
      id, name, kind: m.constructor.name, isText: false,
      rect: cr.rect, textRect: rectFail("not-text"), emPx1080: null, provisional: false, complete: cr.complete,
      source: locationOf(m, id, opts.locations),
      order: orderOf.get(m) ?? 0, shape: collectShape(m, !!(m as any)._fixedInFrame),
    });
  }
  return freezeDeep({
    version: 1 as const,
    stamp: makeStamp("frame", "camera", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null }),
    frame, cameraMoved: cameraIsMoved(camera), pixelWidth: camera.pixelWidth, pixelHeight: camera.pixelHeight, items, omitted,
  });
}

function sameInk(a: Rect, b: Rect): boolean {
  const tol = 1e-6 * Math.max(1, a.width, a.height);
  return Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol && Math.abs(a.width - b.width) < tol && Math.abs(a.height - b.height) < tol;
}

/** Evaluate the layout checks over a snapshot. Pure. */
export function runChecks(snap: FrameSnapshot, opts: InspectOptions = {}): InspectReport {
  const f = snap.frame;
  // The tolerance is defined for an 8-high frame; scale it so it means the same pixels at any zoom.
  const tol = (opts.cutTolerance ?? 0.02) * (f.height / DEFAULT_FRAME_HEIGHT);
  const overlapFrac = opts.overlapFraction ?? 0.05;
  const minPx = opts.minTextPx ?? 20;
  const problems: InspectProblem[] = [];
  const suppressed: InspectReport["suppressed"] = [];
  const skippedItems: SkippedItem[] = [];
  const notes: string[] = [];
  const time = snap.stamp.time, frameIdx = snap.stamp.frameIndex;
  const obj = (it: InspectItem) => ({ id: it.id, name: it.name, source: it.source });

  if (snap.cameraMoved) {
    notes.push("camera moved: `cut` findings on text are notes, because the view was moved on purpose (#172)");
  }

  const isSuppressed = (check: InspectCheck, ids: string[]): string | null => {
    for (const s of opts.suppress ?? []) {
      if (s.check !== check) continue;
      if (!s.ids || s.ids.length === 0 || ids.every((i) => s.ids!.includes(i))) return s.reason ?? "suppressed by scope";
    }
    return null;
  };
  const push = (p: Omit<InspectProblem, "key" | "space" | "time" | "frame">) => {
    const ids = p.objects.map((o) => o.id).sort();
    const key = `${p.check}:${ids.join("+")}`;
    const why = isSuppressed(p.check, ids);
    if (why) { suppressed.push({ key, check: p.check, reason: why, objects: ids }); return; }
    problems.push({ ...p, key, space: camSpace(), time, frame: frameIdx });
  };

  for (const o of snap.omitted) skippedItems.push({ id: o.id, name: o.name, check: "all", reason: o.reason, ...(o.detail ? { detail: o.detail } : {}) });

  for (const it of snap.items) {
    if (!it.rect.ok) {
      skippedItems.push({ id: it.id, name: it.name, check: "all", reason: it.rect.reason, ...(it.rect.detail ? { detail: it.rect.detail } : {}) });
      continue;
    }
    if (!it.complete) {
      skippedItems.push({
        id: it.id, name: it.name, check: "cut", reason: "partially-unprojectable",
        detail: "some sampled points are behind the camera or on the near plane; edge checks cover only the projectable part",
      });
    }
    const r = it.rect.rect;
    const overL = f.x - r.x, overR = r.x + r.width - (f.x + f.width);
    const overB = f.y - r.y, overT = r.y + r.height - (f.y + f.height);
    const past = Math.max(overL, overR, overB, overT);
    const fullyOut = r.x >= f.x + f.width || r.x + r.width <= f.x || r.y >= f.y + f.height || r.y + r.height <= f.y;
    if (fullyOut) {
      push({ check: "off-screen", severity: "note", message: `${it.name} is fully off-screen`, objects: [obj(it)], bounds: [r], threshold: tol, evidence: { pastEdge: past, cameraMoved: snap.cameraMoved } });
    } else if (past > tol) {
      push({
        check: "cut", severity: it.isText && !snap.cameraMoved ? "error" : "note",
        message: `${it.name} extends ${past.toFixed(3)} past the frame edge`,
        objects: [obj(it)], bounds: [r], threshold: tol,
        evidence: { pastEdge: past, left: Math.max(0, overL), right: Math.max(0, overR), bottom: Math.max(0, overB), top: Math.max(0, overT), cameraMoved: snap.cameraMoved },
      });
    }
    if (it.isText) {
      if (it.emPx1080 == null) {
        skippedItems.push({ id: it.id, name: it.name, check: "small-text", reason: "em-size-unavailable", detail: "no font em size or the line could not be projected (e.g. TeX outlines have no em)" });
      } else if (it.emPx1080 < minPx) {
        push({
          check: "small-text", severity: "warning",
          message: `${it.name} is ${it.emPx1080.toFixed(1)} px (at 1080p), under ${minPx}`,
          objects: [obj(it)], bounds: [r], threshold: minPx, evidence: { emPx1080: it.emPx1080 },
        });
      }
    }
  }

  const texts = snap.items.filter((i) => i.isText && i.textRect.ok && !rectIsEmpty(i.textRect.rect));
  for (const i of snap.items) {
    if (i.isText && !i.textRect.ok && i.rect.ok) {
      skippedItems.push({ id: i.id, name: i.name, check: "text-overlap", reason: i.textRect.reason, ...(i.textRect.detail ? { detail: i.textRect.detail } : {}) });
    }
  }
  const intentional = opts.intentionalOverlaps ?? [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      const ra = (a.textRect as { rect: Rect }).rect, rb = (b.textRect as { rect: Rect }).rect;
      if (sameInk(ra, rb)) continue; // identical ink in the same place (duplicate draw)
      const inter = overlapArea(ra, rb);
      const smaller = Math.min(rectArea(ra), rectArea(rb));
      if (smaller <= 0 || inter / smaller <= overlapFrac) continue;
      const ids = [a.id, b.id];
      const planned = intentional.some(([p, q]) => (p === "*" || ids.includes(p)) && (q === "*" || ids.includes(q)) && (p === "*" || q === "*" || p !== q));
      if (planned) {
        suppressed.push({ key: `text-overlap:${[...ids].sort().join("+")}`, check: "text-overlap", reason: "intentional overlap", objects: [...ids].sort() });
        continue;
      }
      push({
        check: "text-overlap", severity: "error",
        message: `${a.name} and ${b.name} overlap by ${(100 * inter / smaller).toFixed(0)}% of the smaller box`,
        objects: [obj(a), obj(b)], bounds: [ra, rb], threshold: overlapFrac,
        evidence: { overlapArea: inter, fractionOfSmaller: inter / smaller },
      });
    }
  }

  // --- crossing and covered: shapes against texts ---------------------------
  const shapes = snap.items.filter((i) => i.shape && i.shape.paths.length > 0);
  const opaqueFills: Array<{ itemId: string; order: number; subpaths: Point[][]; bounds: Rect | null }> = [];
  for (const it of shapes) {
    for (const path of it.shape!.paths) {
      if (path.fill && path.fillOpaque) opaqueFills.push({ itemId: it.id, order: path.order, subpaths: path.subpaths, bounds: subpathsBounds(path.subpaths) });
    }
    if (!it.shape!.complete) {
      skippedItems.push({
        id: it.id, name: it.name, check: "crossing", reason: "partially-unprojectable",
        detail: "some path points are behind the camera or on the near plane; crossing and coverage use only the projectable part",
      });
    }
  }
  const inRect = (p: Point, r: Rect) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
  const coveredAt = (p: Point, afterOrder: number): boolean => {
    for (const fl of opaqueFills) {
      if (fl.order <= afterOrder) continue;
      if (fl.bounds && !inRect(p, fl.bounds)) continue;
      if (pointInSubpathsEvenOdd(p, fl.subpaths)) return true;
    }
    return false;
  };
  const isPlanned = (a: string, bs: string[]): boolean => bs.length > 0 && bs.every((b) => {
    const ids = [a, b];
    return intentional.some(([p, q]) => (p === "*" || ids.includes(p)) && (q === "*" || ids.includes(q)) && (p === "*" || q === "*" || p !== q));
  });
  const crossTol = (opts.crossingTolerance ?? 0.02) * (f.height / DEFAULT_FRAME_HEIGHT);
  const coverFrac = opts.coveredFraction ?? 0.3;
  const gridIgnored = new Set<object>(); // distinct paths, not text x path pairs
  const N = 7;
  for (const t of texts) {
    const tr = (t.textRect as { rect: Rect }).rect;
    // crossing: stroked polylines through the (slightly shrunk) ink box
    const box: Rect = { x: tr.x + crossTol, y: tr.y + crossTol, width: tr.width - 2 * crossTol, height: tr.height - 2 * crossTol };
    if (box.width > 0 && box.height > 0) {
      for (const s of shapes) {
        let crossed = 0, segs = 0, hidden = 0;
        for (const path of s.shape!.paths) {
          if (!path.stroke) continue;
          if (path.grid) { gridIgnored.add(path); continue; }
          for (const sp of path.subpaths) {
            for (let i = 0; i + 1 < sp.length; i++) {
              const a = sp[i], b = sp[i + 1];
              const clip = clipSegmentToRect(a, b, box);
              if (!clip) continue;
              const len = Math.hypot(b.x - a.x, b.y - a.y) * (clip[1] - clip[0]);
              if (len <= 1e-9) continue;
              const tm = (clip[0] + clip[1]) / 2;
              const mid = { x: a.x + (b.x - a.x) * tm, y: a.y + (b.y - a.y) * tm };
              if (coveredAt(mid, path.order)) { hidden++; continue; } // under a later opaque fill: not visible
              crossed += len; segs++;
            }
          }
        }
        if (crossed <= 0) continue;
        const ids = [s.id, t.id].sort();
        if (isPlanned(t.id, [s.id])) {
          suppressed.push({ key: `crossing:${ids.join("+")}`, check: "crossing", reason: "intentional overlap", objects: ids });
          continue;
        }
        push({
          check: "crossing", severity: "error",
          message: `${s.name} crosses ${t.name} (${crossed.toFixed(3)} units of line inside the text)`,
          objects: [obj(s), obj(t)], bounds: [s.rect.ok ? s.rect.rect : tr, tr], threshold: crossTol,
          evidence: { crossedLength: crossed, segments: segs, hiddenSegments: hidden, textHeight: tr.height },
        });
      }
    }
    // covered: 7x7 sample points of the ink box under later opaque fills (even-odd)
    let covered = 0;
    const coverers = new Set<string>();
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) {
      const p = { x: tr.x + ((ix + 0.5) / N) * tr.width, y: tr.y + ((iy + 0.5) / N) * tr.height };
      let hit = false;
      for (const fl of opaqueFills) {
        if (fl.order <= t.order) continue;
        if (fl.bounds && !inRect(p, fl.bounds)) continue;
        if (pointInSubpathsEvenOdd(p, fl.subpaths)) { hit = true; coverers.add(fl.itemId); }
      }
      if (hit) covered++;
    }
    const frac = covered / (N * N);
    if (frac > coverFrac) {
      const byId = new Map(snap.items.map((i) => [i.id, i]));
      const cov = [...coverers].sort();
      const ids = [t.id, ...cov].sort();
      if (isPlanned(t.id, cov)) {
        suppressed.push({ key: `covered:${ids.join("+")}`, check: "covered", reason: "intentional overlap", objects: ids });
        continue;
      }
      push({
        check: "covered", severity: "error",
        message: `${t.name} is ${(100 * frac).toFixed(0)}% covered by ${cov.map((c) => byId.get(c)?.name ?? c).join(", ")} drawn after it`,
        objects: [obj(t), ...cov.map((c) => byId.get(c)).filter((i): i is InspectItem => !!i).map(obj)],
        bounds: [tr, ...cov.map((c) => byId.get(c)?.rect).filter((r): r is { ok: true; rect: Rect } => !!r && r.ok).map((r) => r.rect)],
        threshold: coverFrac,
        evidence: { coveredFraction: frac, samples: N * N, coveredSamples: covered },
      });
    }
  }
  if (gridIgnored.size > 0) notes.push(`crossing: ${gridIgnored.size} grid path(s) ignored (NumberPlane and similar)`);

  const counts = { error: 0, warning: 0, note: 0 };
  for (const p of problems) counts[p.severity]++;
  return freezeDeep({
    version: 1 as const, stamp: snap.stamp, space: camSpace(), frameRect: snap.frame,
    problems, suppressed,
    skipped: [] as Array<{ check: InspectCheck; reason: string }>,
    skippedItems, notes,
    ok: counts.error === 0, counts,
  });
}

/** Snapshot then check, in one call. */
export function inspectFrame(mobjects: ReadonlyArray<Mobject>, opts: InspectOptions = {}): InspectReport {
  return runChecks(snapshotFrame(mobjects, opts), opts);
}

/** Inspect a scene's current state (live mobjects, camera, time, frame count). */
export function inspectScene(scene: { mobjects: Mobject[]; camera?: CameraLike | null; time?: number; frameCount?: number }, opts: InspectOptions = {}): InspectReport {
  return inspectFrame(scene.mobjects, { camera: scene.camera, time: scene.time, frameIndex: scene.frameCount, ...opts });
}

/** A proposed correction: move the object by (dx, dy) camera-space scene units. Nothing in the scene is touched. */
export interface ProposedCorrection { id: string; dx?: number; dy?: number }

/**
 * Re-run the checks on the same snapshot as if `corrections` had been applied.
 * Items are translated in the measurements only, so the scene is untouched.
 */
export function reinspect(snap: FrameSnapshot, corrections: ReadonlyArray<ProposedCorrection>, opts: InspectOptions = {}): InspectReport {
  const by = new Map(corrections.map((c) => [c.id, c]));
  const move = (r: RectResult, c: ProposedCorrection | undefined): RectResult =>
    r.ok && c ? rectOk({ ...r.rect, x: r.rect.x + (c.dx ?? 0), y: r.rect.y + (c.dy ?? 0) }) : r;
  const items = snap.items.map((it) => {
    const c = by.get(it.id);
    if (!c) return it;
    const dx = c.dx ?? 0, dy = c.dy ?? 0;
    const shape = it.shape
      ? { ...it.shape, paths: it.shape.paths.map((p) => ({ ...p, subpaths: p.subpaths.map((sp) => sp.map((q) => ({ x: q.x + dx, y: q.y + dy }))) })) }
      : null;
    return { ...it, rect: move(it.rect, c), textRect: move(it.textRect, c), shape };
  });
  return runChecks({ ...snap, items }, opts);
}
