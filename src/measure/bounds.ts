// Visual, collision and projected bounds (#202), plus anchors.
//
// `Mobject.getBoundingBox()` is unchanged: it spans every control point of the
// family. This module adds the other footprints a placement or inspection
// decision may want, each explicitly named:
//
//   geometry   control-point box (identical to getBoundingBox, xy only)
//   ink        tight extents of the visible path / glyph outlines
//   stroke     ink grown by the painted stroke (half width, caps, joins)
//   effects    stroke grown by blur / glow / shadow spill
//   collision  effects grown by a caller-chosen clearance
//   projected  where it lands in output pixels under a camera
//
// A group is measured once through its family: members are visited by
// identity (a child reachable twice is counted once) and hidden members do not
// contribute to ink. Approximations are listed, never silent.

import type { Mobject } from "../mobject/Mobject.ts";
import type { AnchorName, Point, Rect, Stamp } from "./geometry.ts";
import {
  expandRect, freezeDeep, intersectRects, makeStamp, mobjectId, rectArea, rectFromMinMax, rectFromPoints,
} from "./geometry.ts";
import { addSubpathExtents, Extents } from "./extents.ts";
import { createSpaceConverter } from "./spaces.ts";
import type { CameraLike } from "./spaces.ts";
import { effectPad } from "../core/effects.ts";

export type VisibilityReason =
  | "empty"            // no points at all
  | "transparent"      // opacity is 0 for every member
  | "no-paint"         // fill and stroke both invisible
  | "zero-size";       // geometry collapses to a point (still reported, may be a marker)

export interface BoundsOptions {
  /** Camera for the `projected` footprint. Omit for world-space bounds only. */
  camera?: CameraLike | null;
  /** Collision clearance added around the painted footprint, in scene units. Default 0. */
  clearance?: number;
  /** Include members that would not paint (opacity 0 / no fill and stroke) in ink. Default false. */
  includeHidden?: boolean;
  /** World-space clip rectangle (e.g. the visible window of an image or mask). Ink is intersected with it. */
  clip?: Rect | null;
  time?: number | null;
  frame?: number | null;
  id?: string;
}

export interface ProjectedBounds {
  /** Output pixels, top-left origin, Y-down (see SPACES.output). */
  space: "output";
  /** Painted envelope in px (ink + stroke + effects). Enclosing, not precise. */
  envelope: Rect | null;
  /** Ink-only envelope in px. */
  inkEnvelope: Rect | null;
  /** Part of the envelope inside the frame, or null when none of it is. */
  onScreen: Rect | null;
  /** Fraction of the envelope's area that is inside the frame (1 for point-like envelopes inside). */
  visibleFraction: number;
  /** Count of sampled points that could not be projected (behind camera / near plane / non-finite). */
  unprojectable: number;
  /** True when every sampled point projected. */
  complete: boolean;
}

export interface BoundsReport {
  version: 1;
  id: string;
  name: string;
  kind: string;
  /** World space, centered, Y-up, scene units; `time`/`frame` as sampled. */
  stamp: Stamp;
  geometry: Rect | null;
  ink: Rect | null;
  stroke: Rect | null;
  effects: Rect | null;
  collision: Rect | null;
  projected: ProjectedBounds | null;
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
  const fill = op > 0 && (m.fillOpacity ?? 0) > 0 && (m.points?.length ?? 0) > 0;
  const sw = m.strokeWidth ?? 0;
  const stroke = op > 0 && (m.strokeOpacity ?? 0) > 0 && sw > 0 && (m.points?.length ?? 0) > 0;
  const bg = op > 0 && (m.backgroundStrokeOpacity ?? 0) > 0 ? (m.backgroundStrokeWidth ?? 0) : 0;
  return { fill, stroke, strokeWidth: stroke ? sw : 0, cap: m.lineCap ?? "round", join: m.lineJoin ?? "round", bgStrokeWidth: bg };
}

function cameraScale(camera: CameraLike | null | undefined): { worldPerPx1080: number; pxPerWorld: number; zoom: number } {
  const fh = camera?.frameHeight ?? DEFAULT_FRAME_HEIGHT;
  const ph = camera?.pixelHeight ?? 1080;
  const zoom = (camera as any)?.zoom ?? 1;
  const zEff = zoom * Math.exp((camera as any)?.effectLogZoom ?? 0);
  // Stroke widths are px at 1080p scaled by pixelHeight / 1080; one px is frameHeight / (pixelHeight * zoom) world units.
  return { worldPerPx1080: fh / 1080 / zEff, pxPerWorld: (ph / fh) * zEff, zoom: zEff };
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

interface Walk {
  acc: Acc;
  counted: number;
  hidden: number;
  approx: Set<string>;
  seen: Set<Mobject>;
  includeHidden: boolean;
  camera: CameraLike | null | undefined;
  /** Painted members (for projected sampling): [mob, fixedInFrame]. */
  painted: Array<{ mob: any; fixed: boolean; strokeWorld: number; effPadWorld: number }>;
  anyOpaque: boolean;
  anyPoints: boolean;
}

function memberInk(m: any, w: Walk): Extents {
  const ex = new Extents();
  if (typeof m.getSubpaths === "function" && !m._isImage && !m._isText) {
    for (const sp of m.getSubpaths()) addSubpathExtents(sp, ex);
    if ((m.strokeEnd ?? 1) < 1 || (m.strokeStart ?? 0) > 0) {
      w.approx.add("partially drawn path (strokeStart/strokeEnd): extents cover the whole path");
    }
  } else {
    for (const p of m.points ?? []) ex.add(p[0], p[1]);
    if (m._isText && !m.chars?.submobjects?.length) w.approx.add("raster text: ink is the estimated layout box");
  }
  return ex;
}

function visit(node: any, w: Walk, fixed: boolean): Acc {
  const out = newAcc();
  if (w.seen.has(node)) return out; // repeated child / shared subtree: count once
  w.seen.add(node);
  const nodeFixed = fixed || !!node._fixedInFrame;
  const { worldPerPx1080, pxPerWorld } = cameraScale(w.camera);

  const hasOwn = (node.points?.length ?? 0) > 0;
  if (hasOwn) {
    w.anyPoints = true;
    for (const p of node.points) out.geometry.add(p[0], p[1]);
    const paint = paintOf(node);
    const paints = paint.fill || paint.stroke || paint.bgStrokeWidth > 0;
    if ((node.opacity ?? 1) > 0) w.anyOpaque = true;
    if (paints || w.includeHidden) {
      w.counted++;
      const ink = memberInk(node, w);
      out.ink.merge(ink);
      const sw = Math.max(paint.strokeWidth, paint.bgStrokeWidth);
      let hw = (sw * worldPerPx1080) / 2;
      if (sw > 0 && (paint.cap === "square" || paint.join === "miter")) {
        hw *= Math.SQRT2;
        w.approx.add("square caps / miter joins: stroke grown by half-width * sqrt(2), a bound (miter spikes can reach further)");
      }
      out.stroke.merge(growBy(ink, hw));
      if (w.camera && typeof (w.camera as any).projectionDepth === "function") {
        w.approx.add("3D camera: stroke and effect expansion use the nominal (zoom-only) pixel scale, not per-point perspective");
      }
      w.painted.push({ mob: node, fixed: nodeFixed, strokeWorld: hw, effPadWorld: 0 });
      void pxPerWorld;
    } else {
      w.hidden++;
    }
  }
  out.eff.merge(out.stroke);

  for (const child of node.submobjects ?? []) {
    const c = visit(child, w, nodeFixed);
    out.geometry.merge(c.geometry);
    out.ink.merge(c.ink);
    out.stroke.merge(c.stroke);
    out.eff.merge(c.eff);
  }

  if (node.effects?.length) {
    // effectPad is in device px at 1080p-reference scale; convert to world.
    const padWorld = effectPad(node.effects, 1) * worldPerPx1080;
    const grown = growBy(out.eff.empty ? out.stroke : out.eff, padWorld);
    out.eff = grown;
    for (const pm of w.painted) if (pm.mob === node || (node.getFamily?.() ?? []).includes(pm.mob)) pm.effPadWorld = Math.max(pm.effPadWorld, padWorld);
    w.approx.add("effects: padding is the renderer's own blur/glow/shadow spill bound, not exact pixel extents");
  }
  return out;
}

function rectOf(ex: Extents): Rect | null {
  return ex.empty ? null : rectFromMinMax(ex.minX, ex.minY, ex.maxX, ex.maxY);
}

function sampleMemberPoints(m: any): number[][] {
  const pts: number[][] = [];
  if (typeof m.getSubpaths === "function" && !m._isImage && !m._isText) {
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

/** Measure every footprint of a mobject (and its family) at the current scene state. */
export function measureBounds(mob: Mobject, opts: BoundsOptions = {}): BoundsReport {
  const id = opts.id ?? mobjectId(mob);
  const w: Walk = {
    acc: newAcc(), counted: 0, hidden: 0, approx: new Set(), seen: new Set(),
    includeHidden: !!opts.includeHidden, camera: opts.camera, painted: [], anyOpaque: false, anyPoints: false,
  };
  const acc = visit(mob, w, false);

  let ink = rectOf(acc.ink);
  let stroke = rectOf(acc.stroke);
  let effects = rectOf(acc.eff);
  if (opts.clip) {
    const clip = opts.clip;
    const cut = (r: Rect | null): Rect | null => (r ? intersectRects(r, clip) : null);
    ink = cut(ink); stroke = cut(stroke); effects = cut(effects);
    w.approx.add("clip: bounds intersected with the supplied clip rectangle (clipping is not read from the scene)");
  }
  const clearance = opts.clearance ?? 0;
  const collision = effects ? expandRect(effects, clearance) : null;

  const reasons: VisibilityReason[] = [];
  if (!w.anyPoints) reasons.push("empty");
  else {
    if (!w.anyOpaque) reasons.push("transparent");
    else if (w.counted === 0) reasons.push("no-paint");
  }
  if (ink && ink.width === 0 && ink.height === 0) reasons.push("zero-size");
  const visible = w.counted > 0 && ink != null;

  let projected: ProjectedBounds | null = null;
  if (opts.camera) {
    projected = projectBounds(w, opts.camera, opts.clip ?? null);
  }

  return freezeDeep({
    version: 1 as const,
    id,
    name: (mob as any).name ?? mob.constructor.name,
    kind: mob.constructor.name,
    stamp: makeStamp(id, "world", { time: opts.time ?? null, frame: opts.frame ?? null }),
    geometry: rectOf(acc.geometry),
    ink, stroke, effects, collision, projected,
    visible,
    visibilityReasons: reasons,
    members: { counted: w.counted, hidden: w.hidden },
    approximations: [...w.approx],
  });
}

function projectBounds(w: Walk, camera: CameraLike, clip: Rect | null): ProjectedBounds {
  const base = createSpaceConverter(camera);
  const inkPts: Point[] = [];
  const paintedPts: Point[] = [];
  let bad = 0;
  const { pxPerWorld } = cameraScale(camera);
  for (const pm of w.painted) {
    const conv = pm.fixed ? base.with({ fixedInFrame: true }) : base;
    const pad = (pm.strokeWorld + pm.effPadWorld) * pxPerWorld;
    for (const p of sampleMemberPoints(pm.mob)) {
      // Clip by clamping into the clip rectangle: exact for rectangular content, a bound for curves.
      const cx = clip ? Math.min(clip.x + clip.width, Math.max(clip.x, p[0])) : p[0];
      const cy = clip ? Math.min(clip.y + clip.height, Math.max(clip.y, p[1])) : p[1];
      const r = conv.worldToOutput([cx, cy, p[2] ?? 0]);
      if (!r.ok) { bad++; continue; }
      inkPts.push(r.point);
      if (pad > 0) {
        paintedPts.push({ x: r.point.x - pad, y: r.point.y - pad }, { x: r.point.x + pad, y: r.point.y + pad });
      } else paintedPts.push(r.point);
    }
  }
  const inkEnvelope = rectFromPoints(inkPts);
  const envelope = rectFromPoints(paintedPts);
  const frame: Rect = { x: 0, y: 0, width: camera.pixelWidth, height: camera.pixelHeight };
  const onScreen = envelope ? intersectRects(envelope, frame) : null;
  let visibleFraction = 0;
  if (envelope && onScreen) {
    const full = rectArea(envelope);
    visibleFraction = full > 0 ? rectArea(onScreen) / full : 1;
  }
  return { space: "output", envelope, inkEnvelope, onScreen, visibleFraction, unprojectable: bad, complete: bad === 0 };
}

// --- anchors ------------------------------------------------------------------

export interface AnchorOptions {
  /** Which footprint edges/corners come from. Default `ink`. */
  basis?: "ink" | "geometry" | "stroke" | "collision";
  /** Number of evenly spaced sampled path anchors to return (0 = none). */
  samples?: number;
  time?: number | null;
  frame?: number | null;
  id?: string;
}

export interface AnchorReport {
  version: 1;
  id: string;
  /** World space; each anchor is a world-space Point. */
  stamp: Stamp;
  basis: "ink" | "geometry" | "stroke" | "collision";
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
  const rep = measureBounds(mob, { id: opts.id, time: opts.time, frame: opts.frame });
  const rect = rep[basis === "collision" ? "collision" : basis] ?? (basis === "ink" ? rep.geometry : null);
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
  const firstPt = pathMembers.length ? pathMembers[0].points[0] : null;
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
    const pts = sampleMemberPoints(pathMembers[0]);
    if (pts.length) {
      for (let i = 0; i < n; i++) {
        const idx = n === 1 ? 0 : Math.round((i / (n - 1)) * (pts.length - 1));
        pathSamples.push({ x: pts[idx][0], y: pts[idx][1] });
      }
    }
  }
  const degenerate = !rect || (rect.width === 0 && rect.height === 0);
  return freezeDeep({
    version: 1 as const, id: rep.id, stamp: makeStamp(rep.id, "world", { time: opts.time ?? null, frame: opts.frame ?? null }),
    basis, anchors, undefinedAnchors: undef, pathSamples, degenerate,
  });
}
