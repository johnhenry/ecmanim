// Safe areas and exclusion zones (#204). Pure geometry: nothing here moves a
// mobject or needs a solver. Regions are resolved in CAMERA space (centered,
// Y-up, base-frame scene units), so they stay put while the world pans; use
// `SpaceConverter.convertRect` (spaces.ts) to express them in world or output
// space. Rect `x`/`y` is the minimum corner (bottom-left in this Y-up space).
//
//   regions     named frame / title / action / caption rectangles from insets
//               (asymmetric, with explicit units) or an explicit rect
//   exclusions  rectangles that reserve part of the frame (logo, speaker,
//               caption band): static, time-windowed (reserve/release) or
//               moving (keyframed), each optionally `intentional` (overlap
//               allowed) and optionally expanded by a margin
//   usable      the part of a region left after exclusions (and includes)
//
// Presets are versioned (`id@N`); never edit a published preset, add a new one.

import type { Insets, Rect } from "./geometry.ts";
import {
  freezeDeep, insetRect, intersectRects, overlapArea, rectArea, rectContains, rectIsEmpty,
} from "./geometry.ts";

export type LengthUnit = "fraction" | "scene" | "px";
export type RegionName = "frame" | "title" | "action" | "caption";

/** Size of the frame the regions are laid over. `pixelWidth/Height` are only needed for `px` units. */
export interface FrameSpec {
  /** Frame size in scene units (default scenes: 14.2222 x 8). */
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
  code:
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
  /** Always camera space: centered, Y-up, scene units. */
  space: "camera";
  time: number;
  frame: Rect;
  regions: Record<RegionName, Rect | null>;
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

/** Frame rect centered on the camera-space origin. */
export function frameRect(frame: FrameSpec): Rect {
  return { x: -frame.width / 2, y: -frame.height / 2, width: frame.width, height: frame.height };
}

function toScene(len: number, unit: LengthUnit, axisSize: number, pixels: number | undefined, diags: SafeAreaDiagnostic[], region: RegionName): number {
  if (unit === "scene") return len;
  if (unit === "fraction") return len * axisSize;
  if (pixels == null || pixels <= 0) {
    diags.push({ code: "missing-pixel-size", severity: "error", message: `region "${region}" uses px units but the frame has no pixel size`, region });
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
    diags.push({ code: "invalid-region", severity: "error", message: `region "${name}" has a non-finite inset`, region: name });
    return null;
  }
  const raw = {
    x: base.x + scene.left, y: base.y + scene.bottom,
    width: base.width - scene.left - scene.right, height: base.height - scene.top - scene.bottom,
  };
  if (raw.width <= 0 || raw.height <= 0) {
    diags.push({ code: "empty-region", severity: "error", message: `region "${name}" is empty: its insets leave no area`, region: name });
    return null;
  }
  return validate(insetRect(base, scene, "up"), name, base, diags);
}

function validate(r: Rect, name: RegionName, base: Rect, diags: SafeAreaDiagnostic[]): Rect | null {
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.width < 0 || r.height < 0) {
    diags.push({ code: "invalid-region", severity: "error", message: `region "${name}" is not a valid rectangle`, region: name });
    return null;
  }
  if (rectIsEmpty(r)) {
    diags.push({ code: "empty-region", severity: "error", message: `region "${name}" is empty`, region: name });
    return null;
  }
  if (!rectContains(base, r, 1e-9)) {
    diags.push({ code: "region-outside-frame", severity: "warning", message: `region "${name}" extends past the frame`, region: name });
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
  frame: FrameSpec,
  spec: SafeAreaSpec,
  exclusions: ReadonlyArray<ExclusionZone> = [],
  time = 0,
): ResolvedSafeAreas {
  const diags: SafeAreaDiagnostic[] = [];
  const base = frameRect(frame);
  const regions: Record<RegionName, Rect | null> = {
    frame: resolveRegion(spec.frame, "frame", frame, base, diags),
    title: resolveRegion(spec.title, "title", frame, base, diags),
    action: resolveRegion(spec.action, "action", frame, base, diags),
    caption: resolveRegion(spec.caption, "caption", frame, base, diags),
  };
  // Unspecified title/action default to the frame so callers can always ask.
  if (!spec.action) regions.action = regions.frame;
  if (!spec.title) regions.title = regions.action;
  if (!spec.caption) regions.caption = null;

  const resolved = exclusions.map((e) => exclusionAt(e, time));
  for (let i = 0; i < exclusions.length; i++) {
    const r = resolved[i];
    const e = exclusions[i];
    if (r.active && !r.rect) {
      diags.push({ code: "exclusion-invalid", severity: "error", message: `exclusion "${e.id}" has no valid rectangle at t=${time}`, exclusion: e.id });
    }
    if (r.rect && regions.frame && !intersectRects(r.rect, regions.frame)) {
      diags.push({ code: "exclusion-outside-region", severity: "info", message: `exclusion "${e.id}" lies outside the frame`, exclusion: e.id });
    }
  }
  const excl = resolved.filter((r) => r.active && r.rect && r.mode === "exclude").map((r) => r.rect!);
  const incl = resolved.filter((r) => r.active && r.rect && r.mode === "include").map((r) => r.rect!);
  for (let i = 0; i < excl.length; i++) {
    for (let j = i + 1; j < excl.length; j++) {
      if (overlapArea(excl[i], excl[j]) > 0) {
        diags.push({ code: "exclusions-overlap", severity: "info", message: "two active exclusion zones overlap; they are merged when computing usable space" });
      }
    }
  }

  let usable: Rect[] = [];
  const action = regions.action;
  if (action) {
    let pieces = subtractRects(action, excl);
    if (incl.length) {
      const kept: Rect[] = [];
      for (const p of pieces) for (const inc of incl) { const i = intersectRects(p, inc); if (i && rectArea(i) > 0) kept.push(i); }
      pieces = kept;
    }
    usable = pieces;
    if (usable.length === 0) {
      diags.push({ code: "usable-empty", severity: "warning", message: "no usable area remains in the action region after exclusions" });
    }
  }
  return freezeDeep({
    version: 1 as const, space: "camera" as const, time, frame: base, regions,
    exclusions: resolved, usable, diagnostics: diags,
  });
}

/** Result of testing a content rectangle against resolved areas. */
export interface PlacementCheck {
  inFrame: boolean;
  /** Fraction of the rect's area inside the frame (partially off-screen -> < 1). */
  frameVisibleFraction: number;
  /** `inside`: fully within region; `overflow`: crosses it (visible overflow allowed); `outside`: no overlap; `unavailable`: region undefined. */
  regions: Partial<Record<RegionName, "inside" | "overflow" | "outside" | "unavailable">>;
  /** Exclusions the rect overlaps with positive area (shared edges do not count). */
  collisions: Array<{ id: string; area: number; intentional: boolean }>;
  /** True when there are no unintentional collisions and the rect is fully inside `region`. */
  ok: boolean;
}

/**
 * Test a camera-space rect (optionally a content id for intentional-overlap exceptions)
 * against resolved areas. `region` selects which named region must contain the rect (default `action`).
 */
export function checkPlacement(
  rect: Rect,
  areas: ResolvedSafeAreas,
  opts: { contentId?: string; region?: RegionName } = {},
): PlacementCheck {
  const area = rectArea(rect);
  const frame = areas.frame;
  const inter = intersectRects(rect, frame);
  const frameVisibleFraction = area > 0 ? (inter ? rectArea(inter) / area : 0) : (inter ? 1 : 0);
  const regionState: PlacementCheck["regions"] = {};
  for (const name of ["frame", "title", "action", "caption"] as RegionName[]) {
    const r = areas.regions[name];
    if (!r) { regionState[name] = "unavailable"; continue; }
    if (rectContains(r, rect, 1e-9)) regionState[name] = "inside";
    else regionState[name] = intersectRects(rect, r) && overlapArea(rect, r) > 0 ? "overflow" : (area === 0 && intersectRects(rect, r) ? "overflow" : "outside");
  }
  const collisions: PlacementCheck["collisions"] = [];
  for (const r of areas.exclusions) {
    if (!r.active || !r.rect || r.mode !== "exclude") continue;
    const a = overlapArea(rect, r.rect);
    if (a > 1e-12) {
      const intentional = r.allowOverlap.includes("*") || (opts.contentId != null && r.allowOverlap.includes(opts.contentId));
      collisions.push({ id: r.id, area: a, intentional });
    }
  }
  const want = areas.regions[opts.region ?? "action"];
  const contained = !!want && rectContains(want, rect, 1e-9);
  const ok = contained && collisions.every((c) => c.intentional);
  return { inFrame: frameVisibleFraction >= 1 - 1e-12, frameVisibleFraction, regions: regionState, collisions, ok };
}
