// Shared geometry vocabulary for measurement, inspection and placement
// (epic #200). Structural types only: Point/Size/Rect/Insets (and
// CoordinateSpace and the result shape) have the same shape as the types
// published by johnhenry/constrain and johnhenry/window-algebra, so other
// packages can consume ecmanim output with no shared dependency. This module
// is pure and isomorphic.
//
// A bare Rect says nothing about WHERE its numbers live, so every measurement
// ecmanim returns also carries a `Stamp` whose `space` is a `CoordinateSpace`
// (name, units, origin, y axis), plus anchor and time. Never compare or
// combine rects whose spaces differ without converting (see spaces.ts).
//
// Contract (agreed on johnhenry/ecmanim#200, shared with Constrain and Window
// Algebra):
//   * RECT RULE: a Rect's `x`/`y` is its MINIMUM-COORDINATE corner in the
//     rect's own space, `width`/`height` are >= 0. In a Y-up space (local,
//     world, camera) that is the BOTTOM-left corner; in a Y-down space (frame
//     pixels) it is the TOP-left corner.
//   * SPACES: ecmanim keeps `local`, `world` and `camera`, and calls its
//     render-pixel space `frame`. Window Algebra's shared plane is `desktop`
//     (it renamed its own `world`) and Constrain layouts are `container`; the
//     names never mean different things across the three libraries.
//   * RESULTS that may lack geometry are
//     `{ ok: true, rect, ... } | { ok: false, reason, category, detail?, message? }`;
//     `reason` is the stable fine-grained machine code (there is no `code`
//     field anywhere) and `category` is one of the closed set `invalid` |
//     `missing` | `conflict` | `failed` (see `REASON_CATEGORY`). A valid
//     degenerate result (a zero-area point) stays ok.
//   * Scene (world) space is centered and Y-up, in scene units (default frame
//     14.222 x 8). Camera space is the CURRENT visible frame: centered, Y-up,
//     in scene units of what the camera sees now, so camera zoom and a
//     MovingCamera frame zoom behave identically. Frame space is top-left,
//     Y-down, in pixels.
//   * Convert to a top-left, Y-down rectangle (the Constrain/Window Algebra
//     convention) with `toTopLeftYDown(rect, frame)`.

/** A 2D point. Structurally identical to Constrain's and Window Algebra's `Point<T>`. */
export interface Point<T = number> {
  x: T;
  y: T;
}

/** A 2D size. */
export interface Size<T = number> {
  width: T;
  height: T;
}

/** A rectangle: minimum-coordinate corner plus size (see the module header). */
export interface Rect<T = number> extends Point<T>, Size<T> {}

/** Per-side insets. Positive values shrink a region (or push content inward). */
export interface Insets<T = number> {
  top: T;
  right: T;
  bottom: T;
  left: T;
}

/**
 * Structural description of a coordinate space; the same label is exported by
 * Constrain and Window Algebra. A measurement's stamp carries one as `space`.
 */
export interface CoordinateSpace {
  name: string;
  units: string;
  /** `top-left`, `center`, or another named origin such as `anchor`. */
  origin: "top-left" | "center" | (string & {});
  yAxis: "down" | "up";
}

/**
 * The closed set of failure categories shared with Constrain and Window Algebra:
 * `invalid` (malformed input, wrong types, bad options), `missing` (unknown,
 * stale, removed or foreign target), `conflict` (refused by a rule, limit or
 * policy; infeasible; overlap), `failed` (internal: something threw, or a
 * dependency was unavailable).
 */
export type FailureCategory = "invalid" | "missing" | "conflict" | "failed";

/** Every failure result: `reason` is the stable code, `category` the closed set, `detail` may be structured. */
export interface Failure<D = string> {
  ok: false;
  reason: string;
  category: FailureCategory;
  detail?: D;
  message?: string;
}

/**
 * Which category each `reason` ecmanim emits belongs to (documented in
 * docs/measurement.md). A reason that is not listed (a custom solver's own
 * code, say) is `conflict` (the shared contract's default) unless the producer supplies its own category.
 */
export const REASON_CATEGORY: Readonly<Record<string, FailureCategory>> = Object.freeze({
  // invalid: malformed input, wrong types, bad options
  "non-finite": "invalid", "malformed-proposal": "invalid", "size-changed": "invalid",
  "nested-targets": "invalid", "invalid-budget": "invalid", "min-font-size-required": "invalid",
  "local-origin-required": "invalid", "no-plane-given": "invalid", "no-depth-support": "invalid", "no-camera": "invalid",
  // missing: unknown, removed, stale or unspecified references
  "unknown-id": "missing", "target-not-in-scene": "missing", "stale-measurement": "missing", "not-specified": "missing",
  "unknown-target": "missing", "stale-proposal": "missing", "stale-history": "missing",
  "nothing-to-accept": "missing", "nothing-to-reset": "missing", "nothing-to-undo": "missing", "nothing-to-redo": "missing",
  // conflict: refused by rules, limits or the scene; infeasible; overlap
  "solver-failed": "conflict", "plan-rejected": "conflict", "overlap": "conflict", "outside-frame": "conflict",
  "outside-safe-area": "conflict", "fixed-item-moved": "conflict", "reentrant": "conflict",
  "off-screen": "conflict", "behind-camera": "conflict", "near-plane": "conflict", "plane-not-reached": "conflict",
  "plane-edge-on": "conflict", "no-strategy-fit": "conflict", "rejected": "conflict", "iteration-limit": "conflict",
  "not-optional": "conflict", "no-compatible-proposal": "conflict", "duplicate-id": "conflict", "limit-exceeded": "conflict",
  // failed: something threw or a dependency was unavailable
  "solver-threw": "failed", "apply-failed": "failed", "unprojectable": "failed", "unmeasurable": "failed",
  "hook-threw": "failed", "on-result-threw": "failed", "restore-failed": "failed", "proposal-uncloneable": "failed",
  "validation-failed": "failed", "no-provider": "failed", "nothing-painted": "failed", "singular-camera": "failed", "did-not-converge": "failed",
  "no-glyph-outlines": "failed", "no-lines": "failed", "blank-line": "failed", "no-geometry": "failed", "not-painted": "failed",
  "empty": "failed", "transparent": "failed", "no-paint": "failed", "zero-size": "failed", "unsupported": "failed",
});

/** The category of a reason code (`conflict` when the code is not in {@link REASON_CATEGORY}). */
export function categoryOf(reason: string): FailureCategory {
  return REASON_CATEGORY[reason] ?? "conflict";
}

/**
 * A rectangle that may be unavailable: `{ ok: true, rect }` or
 * `{ ok: false, reason, category, detail?, message? }` with a stable
 * machine-readable `reason`.
 */
export type RectResult =
  | { ok: true; rect: Rect }
  | Failure;

/** `{ ok: true, rect }`. */
export function rectOk(rect: Rect): RectResult { return { ok: true, rect }; }
/** `{ ok: false, reason, category, detail? }`; the category comes from {@link REASON_CATEGORY}. */
export function rectFail(reason: string, detail?: string, message?: string): RectResult {
  const r: Failure = { ok: false, reason, category: categoryOf(reason) };
  if (detail !== undefined) r.detail = detail;
  if (message !== undefined) r.message = message;
  return r;
}
/** The rect of an ok result, else null. */
export function rectValue(r: RectResult | null | undefined): Rect | null { return r && r.ok ? r.rect : null; }
/** Wrap a nullable rect, using `reason` when it is null. */
export function rectResult(rect: Rect | null, reason: string, detail?: string): RectResult {
  return rect ? rectOk(rect) : rectFail(reason, detail);
}

/** Named coordinate spaces ecmanim converts between (see spaces.ts). */
export type SpaceName = "local" | "world" | "camera" | "frame";

/** Full description of one of ecmanim's coordinate spaces. */
export interface SpaceDescriptor extends CoordinateSpace {
  name: SpaceName;
  /** `scene` units or frame `px`. */
  units: "scene" | "px";
  /** Where (0, 0) is. `anchor` is the object's own anchor (local space only). */
  origin: "center" | "top-left" | "anchor";
  /** Direction of increasing y. */
  yAxis: "up" | "down";
  description: string;
}

export const SPACES: Readonly<Record<SpaceName, SpaceDescriptor>> = Object.freeze({
  local: Object.freeze({
    name: "local", units: "scene", origin: "anchor", yAxis: "up",
    description: "Offsets from the object's own anchor (default: its bounding-box center). Axes and units match world.",
  } as SpaceDescriptor),
  world: Object.freeze({
    name: "world", units: "scene", origin: "center", yAxis: "up",
    description: "Scene plane: origin at the scene origin, +x right, +y up, z toward the viewer. Measured at z = 0 unless a depth is stated. (Window Algebra's shared plane is called `desktop`.)",
  } as SpaceDescriptor),
  camera: Object.freeze({
    name: "camera", units: "scene", origin: "center", yAxis: "up",
    description: "What the viewer sees RIGHT NOW: centered on the visible frame, +y up, in scene units of the current visible frame (camera zoom and MovingCamera frame zoom both change the extent; pan, roll and perspective are applied).",
  } as SpaceDescriptor),
  frame: Object.freeze({
    name: "frame", units: "px", origin: "top-left", yAxis: "down",
    description: "Rendered frame pixels: origin at the top-left corner, +y down. Fractional values are preserved (no rounding).",
  } as SpaceDescriptor),
});

/** Names of anchors a measurement can be taken at. */
export type AnchorName =
  | "center" | "top" | "bottom" | "left" | "right"
  | "top-left" | "top-right" | "bottom-left" | "bottom-right"
  | "start" | "end" | "centroid" | "baseline-start" | "none";

/**
 * Everything needed to interpret a number: the coordinate space (name, units,
 * origin, axis direction), anchor and sample time. Attach it to any geometry
 * you hand to another system.
 */
export interface Stamp {
  /** Stable object ID (same object -> same ID across samples). */
  id: string;
  space: CoordinateSpace;
  /** Which anchor a point refers to (`none` for pure rectangles). */
  anchor: AnchorName;
  /** Scene time in seconds at sampling, or null when sampled outside a scene. */
  time: number | null;
  /** Rendered frame index at sampling, when known. */
  frameIndex: number | null;
}

/** An immutable value plus the stamp that says what its numbers mean. */
export interface Measured<T> extends Stamp {
  value: T;
}

/** Build a stamp for `space`. */
export function makeStamp(
  id: string,
  space: SpaceName,
  extra: { anchor?: AnchorName; time?: number | null; frameIndex?: number | null } = {},
): Stamp {
  const s = SPACES[space];
  return {
    id,
    space: { name: s.name, units: s.units, origin: s.origin, yAxis: s.yAxis },
    anchor: extra.anchor ?? "none",
    time: extra.time ?? null,
    frameIndex: extra.frameIndex ?? null,
  };
}

/** Recursively freeze plain data so measurements cannot be mutated by a consumer. */
export function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) freezeDeep(v);
  }
  return value;
}

// --- rect helpers -------------------------------------------------------------

/** Rect from min/max corners. Tolerates swapped corners. */
export function rectFromMinMax(minX: number, minY: number, maxX: number, maxY: number): Rect {
  return {
    x: Math.min(minX, maxX),
    y: Math.min(minY, maxY),
    width: Math.abs(maxX - minX),
    height: Math.abs(maxY - minY),
  };
}

export function rectRight(r: Rect): number { return r.x + r.width; }
/** Largest y (top edge in a Y-up space, bottom edge in a Y-down space). */
export function rectMaxY(r: Rect): number { return r.y + r.height; }
export function rectCenter(r: Rect): Point { return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
export function rectArea(r: Rect): number { return Math.max(0, r.width) * Math.max(0, r.height); }
/** True when the rect has no positive area (zero or negative size, or non-finite). */
export function rectIsEmpty(r: Rect): boolean {
  return !(r.width > 0 && r.height > 0) || ![r.x, r.y, r.width, r.height].every(Number.isFinite);
}

/** Smallest rect containing every input. Returns null for no (finite) input. */
export function unionRects(rects: ReadonlyArray<Rect | null | undefined>): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let any = false;
  for (const r of rects) {
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) continue;
    any = true;
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return any ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Intersection, or null when the rects do not overlap (touching edges give a zero-size rect). */
export function intersectRects(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width), y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 < x0 || y1 < y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Overlap area of two rects. */
export function overlapArea(a: Rect, b: Rect): number {
  const i = intersectRects(a, b);
  return i ? rectArea(i) : 0;
}

/** True when `inner` lies entirely inside `outer` (shared edges count as inside). */
export function rectContains(outer: Rect, inner: Rect, eps = 1e-9): boolean {
  return inner.x >= outer.x - eps && inner.y >= outer.y - eps
    && inner.x + inner.width <= outer.x + outer.width + eps
    && inner.y + inner.height <= outer.y + outer.height + eps;
}

/** Grow a rect by the same amount on every side (negative shrinks; never below zero size). */
export function expandRect(r: Rect, by: number): Rect {
  const w = Math.max(0, r.width + 2 * by), h = Math.max(0, r.height + 2 * by);
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/**
 * Shrink a rect by per-side insets in PHYSICAL terms. `top`/`bottom` mean the
 * visually upper and lower edge, so the result depends on the axis direction:
 * pass `yAxis: "up"` (world/camera) or `"down"` (output). Negative insets
 * expand. The result's size is clamped at zero (an over-inset region becomes
 * empty at its center-ward collapse point).
 */
export function insetRect(r: Rect, insets: Partial<Insets>, yAxis: "up" | "down"): Rect {
  const { top = 0, right = 0, bottom = 0, left = 0 } = insets;
  const minYInset = yAxis === "up" ? bottom : top; // inset applied to the min-y edge
  const maxYInset = yAxis === "up" ? top : bottom;
  let x0 = r.x + left, x1 = r.x + r.width - right;
  let y0 = r.y + minYInset, y1 = r.y + r.height - maxYInset;
  if (x1 < x0) { x0 = x1 = (x0 + x1) / 2; }
  if (y1 < y0) { y0 = y1 = (y0 + y1) / 2; }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The four corners of a rect, counter-clockwise from the min corner. */
export function rectCorners(r: Rect): Point[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}

/** Bounding rect of points. Null for no finite points. */
export function rectFromPoints(points: ReadonlyArray<Point>): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let any = false;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    any = true;
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return any ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/**
 * Convert a Y-up, center-or-any-origin rect to a top-left, Y-down rect (the
 * convention of Constrain and Window Algebra). `frame` is the Y-up rect that
 * becomes the new origin region: its top-left corner becomes (0, 0).
 * Example: for the default 14.222 x 8 scene, pass
 * `{ x: -7.111, y: -4, width: 14.222, height: 8 }`.
 */
export function toTopLeftYDown(rect: Rect, frame: Rect): Rect {
  return {
    x: rect.x - frame.x,
    y: frame.y + frame.height - (rect.y + rect.height),
    width: rect.width,
    height: rect.height,
  };
}

/** Inverse of {@link toTopLeftYDown}. */
export function fromTopLeftYDown(rect: Rect, frame: Rect): Rect {
  return {
    x: rect.x + frame.x,
    y: frame.y + frame.height - (rect.y + rect.height),
    width: rect.width,
    height: rect.height,
  };
}

/** Point flavor of {@link toTopLeftYDown}. */
export function pointToTopLeftYDown(p: Point, frame: Rect): Point {
  return { x: p.x - frame.x, y: frame.y + frame.height - p.y };
}

/**
 * Stable ID for a mobject: `ClassName#numericId`. Built from the class name
 * and the mobject's own numeric ID, never from the mutable `name` property, so
 * renaming an object cannot change its ID.
 */
export function mobjectId(mob: { id?: number; constructor?: { name?: string } }): string {
  return `${mob.constructor?.name ?? "Mobject"}#${mob.id ?? 0}`;
}
