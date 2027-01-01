// Visual, collision and projected bounds (#202), plus anchors.
//
// `Mobject.getBoundingBox()` is unchanged. This module adds the other
// footprints a placement or inspection decision may want, each explicitly
// named:
//
//   geometry   control-point box (identical to getBoundingBox, xy only)
//   ink        tight extents of the visible path / glyph outlines
//   stroke     ink grown by the painted stroke (half width, caps, joins)
//   effects    stroke grown by blur / glow / shadow spill
//   collision  effects grown by a caller-chosen clearance
//   projected  where it lands in frame pixels under a camera
//
// A group is measured once through its family: members are visited by
// identity (a child reachable twice is counted once) and hidden members do not
// contribute to ink. Approximations are listed, never silent. Every footprint
// is `{ ok: true, rect } | { ok: false, reason }`.
//
// Stroke widths are pixels at 1080p scaled by pixelHeight / 1080 (the
// renderer's `strokeScale`), independent of camera zoom, so their world size is
// pixels times the world size of one pixel of the CURRENT visible frame.

import { partsDrawn } from "../core/drawn_parts.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import type { AnchorName, CoordinateSpace, FailureCategory, Point, Rect, RectResult, Stamp } from "./geometry.ts";
import {
  categoryOf,
  SPACES, expandRect, freezeDeep, intersectRects, makeStamp, mobjectId, rectArea, rectFail, rectFromMinMax,
  rectFromPoints, rectOk, rectValue,
} from "./geometry.ts";
import { addSubpathExtents, Extents } from "./extents.ts";
import { createSpaceConverter, honorsFixedInFrame, isThreeDCamera, syncCamera, visibleFrame } from "./spaces.ts";
import type { CameraLike } from "./spaces.ts";
import { effectPad } from "../core/effects.ts";

export type VisibilityReason =
  | "empty"            // no points at all
  | "transparent"      // opacity is 0 for every member
  | "no-paint"         // fill and stroke both invisible
  | "zero-size";       // geometry collapses to a point (still reported, may be a marker)

export interface BoundsOptions {
  /** Camera for the `projected` footprint. Omit for world-space bounds only. Synced like the renderer (detached copy). */
  camera?: CameraLike | null;
  /** Collision clearance added around the painted footprint, in scene units. Default 0. */
  clearance?: number;
  /** Include members that would not paint (opacity 0 / no fill and stroke) in ink. They still never make `visible` true. Default false. */
  includeHidden?: boolean;
  /** World-space clip rectangle (e.g. the visible window of an image or mask). Ink is intersected with it. */
  clip?: Rect | null;
  time?: number | null;
  frameIndex?: number | null;
  id?: string;
}

/** Where the object lands in frame pixels (top-left origin, Y-down), or why it cannot be placed. */
export type ProjectedBounds =
  | {
    ok: true;
    space: CoordinateSpace;
    /** Painted envelope in px (ink + stroke + effects). Enclosing, not precise. */
    envelope: Rect;
    /** Ink-only envelope in px. */
    inkEnvelope: Rect;
    /** Part of the envelope inside the frame (`ok: false`, `off-screen`, when none of it is). */
    onScreen: RectResult;
    /** Fraction of the envelope's area that is inside the frame (1 for point-like envelopes inside). */
    visibleFraction: number;
    /** Count of sampled points that could not be projected (behind camera / near plane / non-finite). */
    unprojectable: number;
    /** True when every sampled point projected. */
    complete: boolean;
  }
  | { ok: false; reason: "no-camera" | "nothing-painted" | "unprojectable"; category: FailureCategory; detail?: string; message?: string };

export interface BoundsReport {
  version: 1;
  id: string;
  name: string;
  kind: string;
  /** World space, centered, Y-up, scene units; `time`/`frameIndex` as sampled. */
  stamp: Stamp;
  geometry: RectResult;
  ink: RectResult;
  stroke: RectResult;
  effects: RectResult;
  collision: RectResult;
  projected: ProjectedBounds;
  visible: boolean;
  visibilityReasons: VisibilityReason[];
  /** Count of family members counted / skipped as non-painting. */
  members: { counted: number; hidden: number };
  /** Human-readable list of places where a number is an approximation. */
  approximations: string[];
}

const DEFAULT_FRAME_HEIGHT = 8;

interface Paint { fill: boolean; stroke: boolean; strokeWidth: number; cap: string; join: string; bgStrokeWidth: number }

function paintOf(m: any): Paint {
  const op = m.opacity ?? 1;
  if (m._isImage) return { fill: op > 0, stroke: false, strokeWidth: 0, cap: "butt", join: "miter", bgStrokeWidth: 0 };
  if (m._isText && !m.chars?.submobjects?.length) {
    return { fill: op > 0 && (m.fillOpacity ?? 1) > 0, stroke: false, strokeWidth: 0, cap: "butt", join: "miter", bgStrokeWidth: 0 };
  }
  // A cloud has no fill or stroke of its own: it draws a disc around each point.
  if (m._isDotCloud) return { fill: op > 0 && m.points.length > 0 && m.getRadius() > 0, stroke: false, strokeWidth: 0, cap: "butt", join: "miter", bgStrokeWidth: 0 };
  const fill = op > 0 && (m.fillOpacity ?? 0) > 0 && (m.points?.length ?? 0) > 0;
  const sw = m.strokeWidth ?? 0;
  const stroke = op > 0 && (m.strokeOpacity ?? 0) > 0 && sw > 0 && (m.points?.length ?? 0) > 0;
  const bg = op > 0 && (m.backgroundStrokeOpacity ?? 0) > 0 ? (m.backgroundStrokeWidth ?? 0) : 0;
  return { fill, stroke, strokeWidth: stroke ? sw : 0, cap: m.lineCap ?? "round", join: m.lineJoin ?? "round", bgStrokeWidth: bg };
}

/** Pixel density the footprints are measured at, from the (synced) camera or the 8-unit, 1080p default. */
interface Scale {
  /** Frame pixel height. */
  ph: number;
  /** World size of one frame pixel through the camera as it is (current visible frame). */
  worldPerPx: number;
  /** World size of one frame pixel in the flat fixed-in-frame mapping. */
  worldPerPxFixed: number;
}

function scaleOf(camera: CameraLike | null | undefined): Scale {
  if (!camera) {
    return { ph: 1080, worldPerPx: DEFAULT_FRAME_HEIGHT / 1080, worldPerPxFixed: DEFAULT_FRAME_HEIGHT / 1080 };
  }
  const ph = camera.pixelHeight;
  return { ph, worldPerPx: visibleFrame(camera).height / ph, worldPerPxFixed: camera.frameHeight / ph };
}

interface Acc { geometry: Extents; ink: Extents; stroke: Extents; eff: Extents }
const newAcc = (): Acc => ({ geometry: new Extents(), ink: new Extents(), stroke: new Extents(), eff: new Extents() });

function growBy(ex: Extents, d: number): Extents {
  const o = new Extents();
  if (ex.empty) return o;
  o.add(ex.minX - d, ex.minY - d);
  o.add(ex.maxX + d, ex.maxY + d);
  return o;
}

interface Painted {
  mob: any;
  /** Drawn in the flat fixed-in-frame mapping (requested AND honored by the camera). */
  fixed: boolean;
  /** Half stroke width plus join factor, frame px. */
  strokePx: number;
  /** Effect spill, frame px. */
  effPx: number;
  /** World points to project (path samples, or the inked quad of an image). */
  samples: number[][];
}

interface Walk {
  counted: number;
  /** Counted members that actually paint (a `includeHidden` member does not). */
  painting: number;
  hidden: number;
  approx: Set<string>;
  seen: Set<Mobject>;
  includeHidden: boolean;
  camera: CameraLike | null;
  honorFixed: boolean;
  scale: Scale;
  painted: Painted[];
  anyOpaque: boolean;
  anyPoints: boolean;
}

function readAlpha(image: any): { w: number; h: number; alphaAt: (x: number, y: number) => number } | null {
  const d = image?.data;
  const w = image?.width, h = image?.height;
  if (d && typeof d.length === "number" && w > 0 && h > 0 && d.length === w * h * 4) {
    return { w, h, alphaAt: (x, y) => d[(y * w + x) * 4 + 3] };
  }
  return null;
}

/** Placed quad (TL, TR, BR, BL) of an image, narrowed to its non-transparent pixels when pixels are readable. */
function imageInkQuad(m: any, w: Walk): number[][] {
  const pts: number[][] = m.points ?? [];
  const a = readAlpha(m.image);
  if (pts.length < 4) return pts;
  if (!a) {
    w.approx.add("image: ink is the full placed rectangle; transparent pixel margins cannot be excluded without readable pixel data (ImageData-like `data` RGBA)");
    return pts;
  }
  let x0 = a.w, y0 = a.h, x1 = -1, y1 = -1;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      if (a.alphaAt(x, y) > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) return [];
  w.approx.add("image: ink excludes fully transparent pixel margins found by scanning alpha (partially transparent pixels count as ink)");
  const [tl, tr, , bl] = pts;
  const at = (u: number, v: number): number[] => [
    tl[0] + (tr[0] - tl[0]) * u + (bl[0] - tl[0]) * v,
    tl[1] + (tr[1] - tl[1]) * u + (bl[1] - tl[1]) * v,
    (tl[2] ?? 0) + ((tr[2] ?? 0) - (tl[2] ?? 0)) * u + ((bl[2] ?? 0) - (tl[2] ?? 0)) * v,
  ];
  const u0 = x0 / a.w, u1 = (x1 + 1) / a.w, v0 = y0 / a.h, v1 = (y1 + 1) / a.h;
  return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
}

function memberInk(m: any, w: Walk): Extents {
  const ex = new Extents();
  if (m._isImage) {
    for (const p of imageInkQuad(m, w)) ex.add(p[0], p[1]);
  } else if (m._isDotCloud) {
    m.points.forEach((p: number[], i: number) => {
      const r = m.radiusAt(i);
      ex.add(p[0] - r, p[1] - r);
      ex.add(p[0] + r, p[1] + r);
    });
    if (m.glowFactor > 0) w.approx.add("glowing dots: ink goes to the rim of the glow, which fades to nothing there");
  } else if (typeof m.getSubpaths === "function" && !m._isText) {
    for (const sp of m.getSubpaths()) addSubpathExtents(sp, ex);
    if ((m.strokeEnd ?? 1) < 1 || (m.strokeStart ?? 0) > 0) {
      w.approx.add("partially drawn path (strokeStart/strokeEnd): extents cover the whole path");
    }
  } else {
    for (const p of m.points ?? []) ex.add(p[0], p[1]);
    if (m._isText && !m.chars?.submobjects?.length) w.approx.add("raster text: ink is the estimated layout box");
  }
  if ((m.points ?? []).some((p: number[]) => Math.abs(p[2] ?? 0) > 1e-9)) {
    w.approx.add("3D points: world rectangles are the xy extent and drop z; `projected` is the camera view");
  }
  return ex;
}

function sampleMemberPoints(m: any, w: Walk | null): number[][] {
  const pts: number[][] = [];
  if (m._isImage) {
    return w ? imageInkQuad(m, w) : (m.points ?? []);
  }
  if (m._isDotCloud) {
    m.points.forEach(([x, y, z]: number[], i: number) => {
      const r = m.radiusAt(i);
      pts.push([x - r, y, z], [x + r, y, z], [x, y - r, z], [x, y + r, z]);
    });
    return pts;
  }
  if (typeof m.getSubpaths === "function" && !m._isText) {
    for (const sp of m.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      if (nc < 1) { for (const p of sp) pts.push(p); continue; }
      for (let i = 0; i < nc; i++) {
        const [a, b, c, d] = [sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]];
        for (let k = 0; k <= 8; k++) {
          const t = k / 8, u = 1 - t;
          const f = (j: number) => u * u * u * a[j] + 3 * u * u * t * b[j] + 3 * u * t * t * c[j] + t * t * t * d[j];
          pts.push([f(0), f(1), f(2) || 0]);
        }
      }
    }
  } else {
    for (const p of m.points ?? []) pts.push(p);
  }
  return pts;
}

function visit(node: any, w: Walk, fixed: boolean): Acc {
  const out = newAcc();
  if (w.seen.has(node)) return out; // repeated child / shared subtree: count once
  w.seen.add(node);
  const requestedFixed = fixed || !!node._fixedInFrame;
  const nodeFixed = requestedFixed && w.honorFixed;
  if (requestedFixed && !w.honorFixed && w.camera) {
    w.approx.add("fixed-in-frame ignored: this camera draws such mobjects through the camera, as the renderer does (only the 3D z-buffer path honors it)");
  }
  const sc = w.scale;
  const worldPerPx = nodeFixed ? sc.worldPerPxFixed : sc.worldPerPx;

  const hasOwn = (node.points?.length ?? 0) > 0;
  if (hasOwn) {
    w.anyPoints = true;
    for (const p of node.points) out.geometry.add(p[0], p[1]);
    const paint = paintOf(node);
    const paints = paint.fill || paint.stroke || paint.bgStrokeWidth > 0;
    if ((node.opacity ?? 1) > 0) w.anyOpaque = true;
    if (paints || w.includeHidden) {
      w.counted++;
      if (paints) w.painting++;
      const ink = memberInk(node, w);
      out.ink.merge(ink);
      const sw = Math.max(paint.strokeWidth, paint.bgStrokeWidth);
      // Renderer: lineWidth = strokeWidth * pixelHeight / 1080 device px, whatever the zoom.
      let hwPx = (sw * (sc.ph / 1080)) / 2;
      if (sw > 0 && (paint.cap === "square" || paint.join === "miter")) {
        hwPx *= Math.SQRT2;
        w.approx.add("square caps / miter joins: stroke grown by half-width * sqrt(2), a bound (miter spikes can reach further)");
      }
      out.stroke.merge(growBy(ink, hwPx * worldPerPx));
      if (w.camera && isThreeDCamera(w.camera)) {
        w.approx.add("3D camera: stroke and effect expansion use the nominal pixel scale at the focal plane, not per-point perspective");
      }
      w.painted.push({ mob: node, fixed: nodeFixed, strokePx: hwPx, effPx: 0, samples: sampleMemberPoints(node, w) });
    } else {
      w.hidden++;
    }
  }
  out.eff.merge(out.stroke);

  for (const child of partsDrawn(node)) {
    const c = visit(child, w, requestedFixed);
    out.geometry.merge(c.geometry);
    out.ink.merge(c.ink);
    out.stroke.merge(c.stroke);
    out.eff.merge(c.eff);
  }

  if (node.effects?.length) {
    // effectPad is device px at the renderer's strokeScale (pixelHeight / 1080).
    const padPx = effectPad(node.effects, sc.ph / 1080);
    const grown = growBy(out.eff.empty ? out.stroke : out.eff, padPx * worldPerPx);
    out.eff = grown;
    const fam = node.getFamily?.() ?? [];
    for (const pm of w.painted) if (pm.mob === node || fam.includes(pm.mob)) pm.effPx = Math.max(pm.effPx, padPx);
    w.approx.add("effects: padding is the renderer's own blur/glow/shadow spill bound, not exact pixel extents");
  }
  return out;
}

function rectOfEx(ex: Extents): Rect | null {
  return ex.empty ? null : rectFromMinMax(ex.minX, ex.minY, ex.maxX, ex.maxY);
}

/** Measure every footprint of a mobject (and its family) at the current scene state. */
export function measureBounds(mob: Mobject, opts: BoundsOptions = {}): BoundsReport {
  const id = opts.id ?? mobjectId(mob);
  const camera = opts.camera ? syncCamera(opts.camera) : null;
  const w: Walk = {
    counted: 0, painting: 0, hidden: 0, approx: new Set(), seen: new Set(),
    includeHidden: !!opts.includeHidden, camera, honorFixed: camera ? honorsFixedInFrame(camera) : false,
    scale: scaleOf(camera), painted: [], anyOpaque: false, anyPoints: false,
  };
  const acc = visit(mob, w, false);

  let ink = rectOfEx(acc.ink);
  let stroke = rectOfEx(acc.stroke);
  let effects = rectOfEx(acc.eff);
  let clippedOut = false;
  if (opts.clip) {
    const clip = opts.clip;
    const cut = (r: Rect | null): Rect | null => (r ? intersectRects(r, clip) : null);
    clippedOut = ink != null && cut(ink) == null;
    ink = cut(ink); stroke = cut(stroke); effects = cut(effects);
    w.approx.add("clip: bounds intersected with the supplied clip rectangle (clipping is not read from the scene)");
  }
  const clearance = opts.clearance ?? 0;
  const collision = effects ? expandRect(effects, clearance) : null;

  const reasons: VisibilityReason[] = [];
  if (!w.anyPoints) reasons.push("empty");
  else {
    if (!w.anyOpaque) reasons.push("transparent");
    else if (w.painting === 0) reasons.push("no-paint");
  }
  if (ink && ink.width === 0 && ink.height === 0) reasons.push("zero-size");
  const visible = w.painting > 0 && ink != null;

  const noInk = !w.anyPoints ? "empty" : clippedOut ? "clipped-out" : "not-painted";
  const noInkDetail = !w.anyPoints ? "the mobject has no points"
    : clippedOut ? "the clip rectangle removes all ink"
    : "no member paints (transparent, or no fill and stroke); pass includeHidden to measure it anyway";
  const res = (r: Rect | null, reason = noInk, detail = noInkDetail): RectResult => (r ? rectOk(r) : rectFail(reason, detail));

  const projected: ProjectedBounds = camera ? projectBounds(w, camera, opts.clip ?? null) : { ok: false, reason: "no-camera", category: categoryOf("no-camera"), detail: "pass a camera to measure the projected footprint" };

  return freezeDeep({
    version: 1 as const,
    id,
    name: (mob as any).name ?? mob.constructor.name,
    kind: mob.constructor.name,
    stamp: makeStamp(id, "world", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null }),
    geometry: res(rectOfEx(acc.geometry), "empty", "the mobject has no points"),
    ink: res(ink), stroke: res(stroke), effects: res(effects), collision: res(collision),
    projected,
    visible,
    visibilityReasons: reasons,
    members: { counted: w.counted, hidden: w.hidden },
    approximations: [...w.approx],
  });
}

function projectBounds(w: Walk, camera: CameraLike, clip: Rect | null): ProjectedBounds {
  // `camera` is already synced; do not sync again.
  const base = createSpaceConverter(camera, { sync: false });
  const inkPts: Point[] = [];
  const paintedPts: Point[] = [];
  let bad = 0;
  let firstBad: string | null = null;
  for (const pm of w.painted) {
    const conv = pm.fixed ? base.with({ fixedInFrame: true }) : base;
    const pad = pm.strokePx + pm.effPx;
    // A dot is a disc on the screen from wherever the camera looks, which the four samples around it are not.
    if (pm.mob._isDotCloud && !pm.fixed && !clip) {
      for (const p of pm.mob.points) {
        const c = conv.worldToFrame(p);
        if (!c.ok) { bad++; firstBad ??= c.reason; }
      }
      for (const { x, y, r } of pm.mob._projectDots(camera)) {
        inkPts.push({ x: x - r, y: y - r }, { x: x + r, y: y + r });
        paintedPts.push({ x: x - r - pad, y: y - r - pad }, { x: x + r + pad, y: y + r + pad });
      }
      continue;
    }
    for (const p of pm.samples) {
      // Clip by clamping into the clip rectangle: exact for rectangular content, a bound for curves.
      const cx = clip ? Math.min(clip.x + clip.width, Math.max(clip.x, p[0])) : p[0];
      const cy = clip ? Math.min(clip.y + clip.height, Math.max(clip.y, p[1])) : p[1];
      const r = conv.worldToFrame([cx, cy, p[2] ?? 0]);
      if (!r.ok) { bad++; firstBad ??= r.reason; continue; }
      inkPts.push(r.point);
      if (pad > 0) {
        paintedPts.push({ x: r.point.x - pad, y: r.point.y - pad }, { x: r.point.x + pad, y: r.point.y + pad });
      } else paintedPts.push(r.point);
    }
  }
  if (w.painted.length === 0) return { ok: false, reason: "nothing-painted", category: categoryOf("nothing-painted"), detail: "no member paints, so there is nothing to project" };
  const inkEnvelope = rectFromPoints(inkPts);
  const envelope = rectFromPoints(paintedPts);
  if (!inkEnvelope || !envelope) {
    return { ok: false, reason: "unprojectable", category: categoryOf("unprojectable"), detail: `${bad} sampled points could not be projected (first reason: ${firstBad ?? "non-finite"})` };
  }
  const frame: Rect = { x: 0, y: 0, width: camera.pixelWidth, height: camera.pixelHeight };
  const onScreen = intersectRects(envelope, frame);
  let visibleFraction = 0;
  if (onScreen) {
    const full = rectArea(envelope);
    visibleFraction = full > 0 ? rectArea(onScreen) / full : 1;
  }
  const sp = SPACES.frame;
  return {
    ok: true,
    space: { name: sp.name, units: sp.units, origin: sp.origin, yAxis: sp.yAxis },
    envelope, inkEnvelope,
    onScreen: onScreen ? rectOk(onScreen) : rectFail("off-screen", "no part of the painted envelope is inside the frame"),
    visibleFraction, unprojectable: bad, complete: bad === 0,
  };
}

// --- anchors ------------------------------------------------------------------

export interface AnchorOptions {
  /** Which footprint edges/corners come from. Default `ink`. */
  basis?: "ink" | "geometry" | "stroke" | "collision";
  /** Clearance (scene units) added for the `collision` basis. Default 0. */
  clearance?: number;
  /** Number of evenly spaced sampled path anchors to return (0 = none). */
  samples?: number;
  time?: number | null;
  frameIndex?: number | null;
  id?: string;
}

export interface AnchorReport {
  version: 1;
  id: string;
  /** World space; each anchor is a world-space Point. */
  stamp: Stamp;
  /** The basis that was requested. */
  basis: "ink" | "geometry" | "stroke" | "collision";
  /** The basis actually used: differs from `basis` when the requested footprint is unavailable (see `notes`). */
  basisUsed: "ink" | "geometry" | "stroke" | "collision";
  /** Explains any fallback, and what `centroid` means. */
  notes: string[];
  anchors: Partial<Record<Exclude<AnchorName, "none">, Point>>;
  /** Anchors that could not be defined, with the reason. */
  undefinedAnchors: Array<{ anchor: Exclude<AnchorName, "none">; reason: string }>;
  /** Evenly spaced points along the first drawn path (by parameter), when requested. */
  pathSamples: Point[];
  degenerate: boolean;
}

/**
 * Center, edge midpoints, corners, path start/end, centroid and optional sampled
 * path anchors, each in world space. Undefined anchors (empty mobject, no path)
 * are listed with reasons instead of being invented.
 */
export function measureAnchors(mob: Mobject, opts: AnchorOptions = {}): AnchorReport {
  const basis = opts.basis ?? "ink";
  const rep = measureBounds(mob, { id: opts.id, time: opts.time, frameIndex: opts.frameIndex, clearance: opts.clearance });
  const notes: string[] = ["centroid is the mean of the control points (anchors and handles), not an area or arc-length centroid"];
  let basisUsed = basis;
  let rect = rectValue(rep[basis]);
  if (!rect && basis === "ink") {
    rect = rectValue(rep.geometry);
    if (rect) { basisUsed = "geometry"; notes.push(`ink footprint unavailable (${(rep.ink as any).reason}); anchors fall back to the control-point box`); }
  }
  const anchors: AnchorReport["anchors"] = {};
  const undef: AnchorReport["undefinedAnchors"] = [];
  const need: Array<Exclude<AnchorName, "none">> = [
    "center", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right",
  ];
  if (rect) {
    const { x, y, width: wd, height: ht } = rect;
    const cx = x + wd / 2, cy = y + ht / 2;
    Object.assign(anchors, {
      center: { x: cx, y: cy }, top: { x: cx, y: y + ht }, bottom: { x: cx, y },
      left: { x, y: cy }, right: { x: x + wd, y: cy },
      "top-left": { x, y: y + ht }, "top-right": { x: x + wd, y: y + ht },
      "bottom-left": { x, y }, "bottom-right": { x: x + wd, y },
    });
  } else {
    for (const a of need) undef.push({ anchor: a, reason: "mobject has no measurable footprint" });
  }

  // Path start/end: first and last point of the first/last member that has a path.
  const members = (mob as any).getFamily?.() ?? [mob];
  const seen = new Set<any>();
  const pathMembers: any[] = [];
  for (const m of members) {
    if (seen.has(m)) continue;
    seen.add(m);
    if ((m.points?.length ?? 0) > 0 && typeof m.getSubpaths === "function" && !m._isImage && !m._isText) pathMembers.push(m);
  }
  // A DoubleArrow's first path is its shaft, which starts at the base of the start tip.
  const firstPt = pathMembers.length ? (pathMembers[0].tipStart ? pathMembers[0].getStart() : pathMembers[0].points[0]) : null;
  const lastMember = pathMembers.length ? pathMembers[pathMembers.length - 1] : null;
  const lastPt = lastMember ? lastMember.points[lastMember.points.length - 1] : null;
  if (firstPt && lastPt) {
    anchors.start = { x: firstPt[0], y: firstPt[1] };
    anchors.end = { x: lastPt[0], y: lastPt[1] };
  } else {
    undef.push({ anchor: "start", reason: "no path" }, { anchor: "end", reason: "no path" });
  }
  const all: number[][] = (mob as any).getAllPoints?.() ?? [];
  if (all.length) {
    let sx = 0, sy = 0;
    for (const p of all) { sx += p[0]; sy += p[1]; }
    anchors.centroid = { x: sx / all.length, y: sy / all.length };
  } else undef.push({ anchor: "centroid", reason: "no points" });

  const pathSamples: Point[] = [];
  const n = Math.max(0, Math.floor(opts.samples ?? 0));
  if (n > 0 && pathMembers.length) {
    const pts = sampleMemberPoints(pathMembers[0], null);
    if (pts.length) {
      for (let i = 0; i < n; i++) {
        const idx = n === 1 ? 0 : Math.round((i / (n - 1)) * (pts.length - 1));
        pathSamples.push({ x: pts[idx][0], y: pts[idx][1] });
      }
    }
  }
  const degenerate = !rect || (rect.width === 0 && rect.height === 0);
  return freezeDeep({
    version: 1 as const, id: rep.id, stamp: makeStamp(rep.id, "world", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null }),
    basis, basisUsed, notes, anchors, undefinedAnchors: undef, pathSamples, degenerate,
  });
}
