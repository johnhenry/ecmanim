// Safe areas and exclusion zones (#204). Pure geometry: nothing here moves a
// mobject or needs a solver. Regions are resolved in CAMERA space (centered on
// the CURRENT visible frame, Y-up, scene units of that frame), so they stay put
// while the world pans; pass a camera (or `frameSpecOf(camera)`) and the frame
// size is read from it instead of assuming the 14.222 x 8 default. Use
// `SpaceConverter.convertRect` (spaces.ts) to express them in world or frame
// space. Rect `x`/`y` is the minimum-coordinate corner (bottom-left in this
// Y-up space).
//
//   regions     named frame / title / action / caption rectangles from insets
//               (asymmetric, with explicit units) or an explicit rect. `frame`
//               is resolved against the whole frame; title, action and caption
//               are measured against the `frame` REGION (a letterboxed or
//               bleed-inset picture area), not the raw frame
//   exclusions  rectangles that reserve part of the frame (logo, speaker,
//               caption band): static, time-windowed (reserve/release) or
//               moving (keyframed), each optionally `intentional` (overlap
//               allowed) and optionally expanded by a margin
//   usable      the part of a region left after exclusions (and includes)
//
// Presets are versioned (`id@N`); never edit a published preset, add a new one.

import type { CoordinateSpace, Insets, Rect, RectResult } from "./geometry.ts";
import {
  SPACES, freezeDeep, insetRect, intersectRects, overlapArea, rectArea, rectContains, rectFail, rectIsEmpty, rectOk,
  rectValue,
} from "./geometry.ts";
import type { CameraLike } from "./spaces.ts";
import { syncCamera, visibleFrame } from "./spaces.ts";

export type LengthUnit = "fraction" | "scene" | "px";
export type RegionName = "frame" | "title" | "action" | "caption";

/** Size of the frame the regions are laid over. `pixelWidth/Height` are only needed for `px` units. */
export interface FrameSpec {
  /** Visible frame size in scene units (a default camera shows 14.2222 x 8; see {@link frameSpecOf}). */
  width: number;
  height: number;
  pixelWidth?: number;
  pixelHeight?: number;
}

/** A region defined by per-side insets from the frame, or by an explicit rect in frame-relative units. */
export interface RegionSpec {
  units: LengthUnit;
  /** Inset from each frame edge (physical sides, positive = inward). Missing sides are 0. */
  insets?: Partial<Insets>;
  /** Explicit rect, top-left origin, Y-down, in `units` (fractions of the frame for `fraction`). Wins over `insets`. */
  rect?: Rect;
}

export interface SafeAreaSpec {
  /** Spec/preset identifier, e.g. `broadcast-90-93@1`. */
  id?: string;
  title?: RegionSpec;
  action?: RegionSpec;
  caption?: RegionSpec;
  /** Defaults to the whole frame; an inset frame models bleed or a letterbox. */
  frame?: RegionSpec;
}

/** How content overlapping an exclusion is judged. */
export interface ExclusionZone {
  id: string;
  /** Camera-space rectangle (scene units). Ignored when `keyframes` is given. */
  rect?: Rect;
  /** Moving obstacle: rect at time t is linearly interpolated between keyframes (held outside the range). */
  keyframes?: ReadonlyArray<{ t: number; rect: Rect }>;
  /** `exclude` removes the area from usable space; `include` restricts usable space to the union of include zones. Default `exclude`. */
  mode?: "exclude" | "include";
  /** Grow (positive) or shrink (negative) the zone by this many scene units on every side. */
  expand?: number;
  /** Active from this time (reservation). Default: always. */
  from?: number;
  /** Inactive from this time (release). Default: never. */
  to?: number;
  /** Content ids that may overlap this zone on purpose. `"*"` allows all. */
  allowOverlap?: ReadonlyArray<string>;
}

export interface SafeAreaDiagnostic {
  /** Stable machine code (same field name as every failure result). */
  reason:
    | "invalid-region" | "empty-region" | "missing-pixel-size" | "exclusion-invalid"
    | "exclusion-outside-region" | "exclusions-overlap" | "region-outside-frame" | "usable-empty";
  severity: "error" | "warning" | "info";
  message: string;
  region?: RegionName;
  exclusion?: string;
}

export interface ResolvedExclusion {
  id: string;
  mode: "exclude" | "include";
  active: boolean;
  /** Rect after expansion at the resolved time, or null when inactive or invalid. */
  rect: Rect | null;
  /** Content ids allowed to overlap on purpose (`"*"` = all). */
  allowOverlap: string[];
}

export interface ResolvedSafeAreas {
  version: 1;
  /** Always camera space: centered on the visible frame, Y-up, scene units of the visible frame. */
  space: CoordinateSpace;
  time: number;
  /** The whole visible frame, centered on the camera-space origin. */
  frame: Rect;
  /** Each region, or `ok: false` with a reason (`not-specified`, or the diagnostic reason that rejected it). */
  regions: Record<RegionName, RectResult>;
  exclusions: ResolvedExclusion[];
  /** Pieces of the action region left after exclusions/includes (disjoint rectangles). */
  usable: Rect[];
  diagnostics: SafeAreaDiagnostic[];
}

/** Versioned presets. Add new versions; never change an existing one. */
export const SAFE_AREA_PRESETS: Readonly<Record<string, SafeAreaSpec>> = Object.freeze({
  // Classic broadcast percentages: action safe 93%, title safe 90% of each dimension.
  "broadcast-90-93@1": {
    id: "broadcast-90-93@1",
    action: { units: "fraction", insets: { top: 0.035, right: 0.035, bottom: 0.035, left: 0.035 } },
    title: { units: "fraction", insets: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } },
    caption: { units: "fraction", insets: { top: 0.78, right: 0.05, bottom: 0.05, left: 0.05 } },
  },
  // Portrait short-form: reserve the platform's top bar and the lower caption/button stack.
  // Approximate and platform-agnostic; override the numbers for a specific app.
  "vertical-social@1": {
    id: "vertical-social@1",
    action: { units: "fraction", insets: { top: 0.1, right: 0.06, bottom: 0.2, left: 0.06 } },
    title: { units: "fraction", insets: { top: 0.12, right: 0.08, bottom: 0.25, left: 0.08 } },
    caption: { units: "fraction", insets: { top: 0.7, right: 0.12, bottom: 0.12, left: 0.06 } },
  },
  // Square feed posts: even margins, caption band at the bottom.
  "square-feed@1": {
    id: "square-feed@1",
    action: { units: "fraction", insets: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 } },
    title: { units: "fraction", insets: { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 } },
    caption: { units: "fraction", insets: { top: 0.75, right: 0.08, bottom: 0.06, left: 0.08 } },
  },
}) as Readonly<Record<string, SafeAreaSpec>>;

/**
 * The frame size a camera shows right now (camera zoom and MovingCamera frame
 * zoom included), with its pixel size. Use it, or pass the camera itself to
 * {@link resolveSafeAreas}, instead of hard-coding 14.222 x 8.
 */
export function frameSpecOf(camera: CameraLike): FrameSpec {
  const cam = syncCamera(camera);
  const v = visibleFrame(cam);
  return { width: v.width, height: v.height, pixelWidth: cam.pixelWidth, pixelHeight: cam.pixelHeight };
}

function isCamera(x: FrameSpec | CameraLike): x is CameraLike {
  return typeof (x as CameraLike).toPixel === "function";
}

/** Frame rect centered on the camera-space origin. */
export function frameRect(frame: FrameSpec): Rect {
  return { x: -frame.width / 2, y: -frame.height / 2, width: frame.width, height: frame.height };
}

function toScene(len: number, unit: LengthUnit, axisSize: number, pixels: number | undefined, diags: SafeAreaDiagnostic[], region: RegionName): number {
  if (unit === "scene") return len;
  if (unit === "fraction") return len * axisSize;
  if (pixels == null || pixels <= 0) {
    diags.push({ reason: "missing-pixel-size", severity: "error", message: `region "${region}" uses px units but the frame has no pixel size`, region });
    return NaN;
  }
  return (len / pixels) * axisSize;
}

function resolveRegion(spec: RegionSpec | undefined, name: RegionName, frame: FrameSpec, base: Rect, diags: SafeAreaDiagnostic[]): Rect | null {
  if (!spec) return name === "frame" ? base : null;
  if (spec.rect) {
    const r = spec.rect;
    const x = toScene(r.x, spec.units, frame.width, frame.pixelWidth, diags, name);
    const wd = toScene(r.width, spec.units, frame.width, frame.pixelWidth, diags, name);
    const yTop = toScene(r.y, spec.units, frame.height, frame.pixelHeight, diags, name);
    const ht = toScene(r.height, spec.units, frame.height, frame.pixelHeight, diags, name);
    const out: Rect = { x: base.x + x, y: base.y + base.height - yTop - ht, width: wd, height: ht };
    return validate(out, name, base, diags);
  }
  const ins = spec.insets ?? {};
  const get = (v: number | undefined, size: number, px?: number) => toScene(v ?? 0, spec.units, size, px, diags, name);
  const scene: Insets = {
    top: get(ins.top, frame.height, frame.pixelHeight),
    bottom: get(ins.bottom, frame.height, frame.pixelHeight),
    left: get(ins.left, frame.width, frame.pixelWidth),
    right: get(ins.right, frame.width, frame.pixelWidth),
  };
  if (![scene.top, scene.bottom, scene.left, scene.right].every(Number.isFinite)) {
    diags.push({ reason: "invalid-region", severity: "error", message: `region "${name}" has a non-finite inset`, region: name });
    return null;
  }
  const raw = {
    x: base.x + scene.left, y: base.y + scene.bottom,
    width: base.width - scene.left - scene.right, height: base.height - scene.top - scene.bottom,
  };
  if (raw.width <= 0 || raw.height <= 0) {
    diags.push({ reason: "empty-region", severity: "error", message: `region "${name}" is empty: its insets leave no area`, region: name });
    return null;
  }
  return validate(insetRect(base, scene, "up"), name, base, diags);
}

function validate(r: Rect, name: RegionName, base: Rect, diags: SafeAreaDiagnostic[]): Rect | null {
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width < 0 || r.height < 0) {
    diags.push({ reason: "invalid-region", severity: "error", message: `region "${name}" is not a valid rectangle`, region: name });
    return null;
  }
  if (rectIsEmpty(r)) {
    diags.push({ reason: "empty-region", severity: "error", message: `region "${name}" is empty`, region: name });
    return null;
  }
  if (!rectContains(base, r, 1e-9)) {
    diags.push({ reason: "region-outside-frame", severity: "warning", message: `region "${name}" extends past the ${name === "frame" ? "frame" : "frame region"}`, region: name });
  }
  return r;
}

function lerpRect(a: Rect, b: Rect, k: number): Rect {
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, width: a.width + (b.width - a.width) * k, height: a.height + (b.height - a.height) * k };
}

/** Rect of an exclusion at time `t`, or null if inactive/invalid. */
export function exclusionAt(ex: ExclusionZone, t: number): ResolvedExclusion {
  const mode = ex.mode ?? "exclude";
  const active = (ex.from == null || t >= ex.from) && (ex.to == null || t < ex.to);
  let rect: Rect | null = null;
  if (active) {
    if (ex.keyframes && ex.keyframes.length) {
      const k = [...ex.keyframes].sort((p, q) => p.t - q.t);
      if (t <= k[0].t) rect = k[0].rect;
      else if (t >= k[k.length - 1].t) rect = k[k.length - 1].rect;
      else {
        const i = k.findIndex((p) => p.t > t);
        const a = k[i - 1], b = k[i];
        rect = lerpRect(a.rect, b.rect, (t - a.t) / (b.t - a.t));
      }
    } else rect = ex.rect ?? null;
    if (rect && ex.expand) {
      const w = rect.width + 2 * ex.expand, h = rect.height + 2 * ex.expand;
      rect = w < 0 || h < 0 ? null : { x: rect.x - ex.expand, y: rect.y - ex.expand, width: w, height: h };
    }
  }
  return { id: ex.id, mode, active, rect, allowOverlap: [...(ex.allowOverlap ?? [])] };
}

/** Rectangles covering `base` minus `holes` (disjoint, axis-aligned, sorted by y then x). */
export function subtractRects(base: Rect, holes: ReadonlyArray<Rect>): Rect[] {
  let pieces: Rect[] = [base];
  for (const h of holes) {
    const next: Rect[] = [];
    for (const p of pieces) {
      const i = intersectRects(p, h);
      if (!i || rectArea(i) <= 0) { next.push(p); continue; }
      const px1 = p.x + p.width, py1 = p.y + p.height, ix1 = i.x + i.width, iy1 = i.y + i.height;
      if (i.y > p.y) next.push({ x: p.x, y: p.y, width: p.width, height: i.y - p.y });
      if (iy1 < py1) next.push({ x: p.x, y: iy1, width: p.width, height: py1 - iy1 });
      if (i.x > p.x) next.push({ x: p.x, y: i.y, width: i.x - p.x, height: i.height });
      if (ix1 < px1) next.push({ x: ix1, y: i.y, width: px1 - ix1, height: i.height });
    }
    pieces = next;
  }
  return pieces.filter((p) => p.width > 1e-12 && p.height > 1e-12).sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Resolve named regions and exclusion zones at time `time` for a frame. Inputs are
 * never mutated; the result is frozen and independent of any solver.
 */
export function resolveSafeAreas(
  frameOrCamera: FrameSpec | CameraLike,
  spec: SafeAreaSpec,
  exclusions: ReadonlyArray<ExclusionZone> = [],
  time = 0,
): ResolvedSafeAreas {
  const frame: FrameSpec = isCamera(frameOrCamera) ? frameSpecOf(frameOrCamera) : frameOrCamera;
  const diags: SafeAreaDiagnostic[] = [];
  const base = frameRect(frame);
  const rects: Record<RegionName, Rect | null> = { frame: null, title: null, action: null, caption: null };
  rects.frame = resolveRegion(spec.frame, "frame", frame, base, diags);
  // Title / action / caption are measured against the FRAME REGION (a letterbox
  // or bleed inset), so fractions and insets mean what they say inside it.
  const fr = rects.frame ?? base;
  const sub: FrameSpec = {
    width: fr.width, height: fr.height,
    pixelWidth: frame.pixelWidth != null ? frame.pixelWidth * (fr.width / frame.width) : undefined,
    pixelHeight: frame.pixelHeight != null ? frame.pixelHeight * (fr.height / frame.height) : undefined,
  };
  rects.title = resolveRegion(spec.title, "title", sub, fr, diags);
  rects.action = resolveRegion(spec.action, "action", sub, fr, diags);
  rects.caption = resolveRegion(spec.caption, "caption", sub, fr, diags);
  // Unspecified title/action default to the frame so callers can always ask.
  if (!spec.action) rects.action = rects.frame;
  if (!spec.title) rects.title = rects.action;
  if (!spec.caption) rects.caption = null;
  const regions = {} as Record<RegionName, RectResult>;
  for (const name of ["frame", "title", "action", "caption"] as RegionName[]) {
    const r = rects[name];
    if (r) { regions[name] = rectOk(r); continue; }
    const why = [...diags].reverse().find((d) => d.region === name);
    regions[name] = rectFail(why ? why.reason : "not-specified", undefined, why?.message);
  }

  const resolved = exclusions.map((e) => exclusionAt(e, time));
  for (let i = 0; i < exclusions.length; i++) {
    const r = resolved[i];
    const e = exclusions[i];
    if (r.active && !r.rect) {
      diags.push({ reason: "exclusion-invalid", severity: "error", message: `exclusion "${e.id}" has no valid rectangle at t=${time}`, exclusion: e.id });
    }
    if (r.rect && rects.frame && !intersectRects(r.rect, rects.frame)) {
      diags.push({ reason: "exclusion-outside-region", severity: "info", message: `exclusion "${e.id}" lies outside the frame`, exclusion: e.id });
    }
  }
  const excl = resolved.filter((r) => r.active && r.rect && r.mode === "exclude").map((r) => r.rect!);
  const incl = resolved.filter((r) => r.active && r.rect && r.mode === "include").map((r) => r.rect!);
  for (let i = 0; i < excl.length; i++) {
    for (let j = i + 1; j < excl.length; j++) {
      if (overlapArea(excl[i], excl[j]) > 0) {
        diags.push({ reason: "exclusions-overlap", severity: "info", message: "two active exclusion zones overlap; they are merged when computing usable space" });
      }
    }
  }

  let usable: Rect[] = [];
  const action = rects.action;
  if (action) {
    let pieces = subtractRects(action, excl);
    if (incl.length) {
      const kept: Rect[] = [];
      for (const p of pieces) for (const inc of incl) { const i = intersectRects(p, inc); if (i && rectArea(i) > 0) kept.push(i); }
      pieces = kept;
    }
    usable = pieces;
    if (usable.length === 0) {
      diags.push({ reason: "usable-empty", severity: "warning", message: "no usable area remains in the action region after exclusions" });
    }
  }
  const cs = SPACES.camera;
  return freezeDeep({
    version: 1 as const, space: { name: cs.name, units: cs.units, origin: cs.origin, yAxis: cs.yAxis }, time, frame: base, regions,
    exclusions: resolved, usable, diagnostics: diags,
  });
}

/** Result of testing a content rectangle against resolved areas. */
export interface PlacementCheck {
  /** Fully inside the frame region (the picture area; the whole frame unless `frame` is inset). */
  inFrame: boolean;
  /** Fraction of the rect's area inside the frame region (partially off-screen -> < 1). */
  frameVisibleFraction: number;
  /** `inside`: fully within region; `overflow`: crosses it (visible overflow allowed); `outside`: no overlap; `unavailable`: region undefined. */
  regions: Partial<Record<RegionName, "inside" | "overflow" | "outside" | "unavailable">>;
  /** Exclusions the rect overlaps with positive area (shared edges do not count). */
  collisions: Array<{ id: string; area: number; intentional: boolean }>;
  /**
   * Area of the rect NOT covered by the active `include` zones, or null when no
   * include zone is active. Content must lie inside the union of the include
   * zones to be ok.
   */
  outsideInclude: number | null;
  /** True when there are no unintentional collisions, the rect lies inside every active include zone and is fully inside `region`. */
  ok: boolean;
}

/**
 * Test a camera-space rect (optionally a content id for intentional-overlap exceptions)
 * against resolved areas. `region` selects which named region must contain the rect (default `action`).
 * Active `include` zones restrict where content may go; `exclude` zones collide.
 */
export function checkPlacement(
  rect: Rect,
  areas: ResolvedSafeAreas,
  opts: { contentId?: string; region?: RegionName } = {},
): PlacementCheck {
  const area = rectArea(rect);
  // The picture area: the frame region when there is one (letterbox / bleed), else the whole frame.
  const frame = rectValue(areas.regions.frame) ?? areas.frame;
  const inter = intersectRects(rect, frame);
  const frameVisibleFraction = area > 0 ? (inter ? rectArea(inter) / area : 0) : (inter ? 1 : 0);
  const regionState: PlacementCheck["regions"] = {};
  for (const name of ["frame", "title", "action", "caption"] as RegionName[]) {
    const r = rectValue(areas.regions[name]);
    if (!r) { regionState[name] = "unavailable"; continue; }
    if (rectContains(r, rect, 1e-9)) regionState[name] = "inside";
    else regionState[name] = intersectRects(rect, r) && overlapArea(rect, r) > 0 ? "overflow" : (area === 0 && intersectRects(rect, r) ? "overflow" : "outside");
  }
  const collisions: PlacementCheck["collisions"] = [];
  const includes: Rect[] = [];
  for (const r of areas.exclusions) {
    if (!r.active || !r.rect) continue;
    if (r.mode === "include") { includes.push(r.rect); continue; }
    const a = overlapArea(rect, r.rect);
    if (a > 1e-12) {
      const intentional = r.allowOverlap.includes("*") || (opts.contentId != null && r.allowOverlap.includes(opts.contentId));
      collisions.push({ id: r.id, area: a, intentional });
    }
  }
  let outsideInclude: number | null = null;
  if (includes.length) {
    const left = subtractRects(rect, includes);
    outsideInclude = left.reduce((acc, p) => acc + rectArea(p), 0);
    // A zero-area rect is inside when its point lies in some include zone.
    if (area === 0) outsideInclude = includes.some((z) => rectContains(z, rect, 1e-9)) ? 0 : 1;
  }
  const want = rectValue(areas.regions[opts.region ?? "action"]);
  const contained = !!want && rectContains(want, rect, 1e-9);
  const includeOk = outsideInclude == null || outsideInclude <= 1e-12 * Math.max(1, area);
  const ok = contained && includeOk && collisions.every((c) => c.intentional);
  return { inFrame: frameVisibleFraction >= 1 - 1e-12, frameVisibleFraction, regions: regionState, collisions, outsideInclude, ok };
}
