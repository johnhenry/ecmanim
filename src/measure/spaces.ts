// Coordinate-space conversion (#203): local <-> world <-> camera <-> frame.
//
//   local   offsets from an object's anchor; scene units, Y-up (translation only)
//   world   the scene plane (z = 0 unless a depth is stated); scene units, Y-up
//   camera  what the viewer sees NOW: centered on the visible frame, Y-up, in
//           scene units of the CURRENT visible frame. Camera zoom and a
//           MovingCamera frame zoom both change the extent identically
//           (`visibleFrame`); pan, roll, camera effects and perspective are
//           applied
//   frame   rendered frame pixels, top-left origin, Y-down; fractional, never rounded
//
// The camera itself is the single source of truth: forward conversion calls
// `camera.toPixel`, and inverses are solved against it numerically, so every
// camera type (Camera, MovingCamera frames, rolled cameras, MappingCamera,
// ThreeDCamera) agrees with what the renderer draws. When no unique inverse
// exists (edge-on plane, plane behind the camera, singular zoom) the result is
// `{ ok: false, reason }`, with a ray attached when a ray is the right answer;
// never a guess.
//
// Camera sync: the renderer calls `camera.preRender()` before drawing, which
// copies a MovingCamera frame mobject's center / size / roll onto the camera.
// Measurement does the same on a DETACHED copy (`syncCamera`): it never writes
// to the live camera, so measuring has no side effect on render state. This is
// also the evaluation point for the #207 measured-layout hook: after updaters
// and camera-frame animation have run, before drawing, camera = `syncCamera(cam)`.
// Camera effects (shake etc.) are whatever `setEffectTime` last evaluated.

import type { CoordinateSpace, Failure, FailureCategory, Point, Rect, SpaceName } from "./geometry.ts";
import { SPACES, categoryOf, rectCorners, rectFromPoints } from "./geometry.ts";

/** The camera surface this module needs (satisfied by `Camera` and `ThreeDCamera`). */
export interface CameraLike {
  pixelWidth: number;
  pixelHeight: number;
  frameWidth: number;
  frameHeight: number;
  frameCenter: number[];
  toPixel(p: number[]): [number, number];
  projectionDepth?(p: number[]): number;
  focalDistance?: number;
  zoom?: number;
  rotation?: number;
  effectLogZoom?: number;
  /** Renderer falls back to the 2D painter path (fixed-in-frame is then not honored). */
  disableZBuffer?: boolean;
  /** Animatable camera frame mobject, synced onto the camera by `preRender`. */
  frame?: any;
  preRender?(): void;
}

export type Vec3Like = number[] | { x: number; y: number; z?: number };

function toVec3(p: Vec3Like): [number, number, number] {
  if (Array.isArray(p)) return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
  return [p.x, p.y, p.z ?? 0];
}

export function isThreeDCamera(c: CameraLike): boolean {
  return typeof c.projectionDepth === "function";
}

/**
 * Does the renderer honor `_fixedInFrame` for this camera? Only the 3D
 * z-buffer path draws fixed-in-frame mobjects in flat frame space
 * (`CanvasRenderer.renderScene3D`); a 2D camera, or a 3D camera with
 * `disableZBuffer`, draws them through the camera like everything else, so
 * measurement mirrors that and ignores the flag there.
 */
export function honorsFixedInFrame(c: CameraLike): boolean {
  return isThreeDCamera(c) && !c.disableZBuffer;
}

/**
 * A detached copy of `camera` with the renderer's `preRender()` sync applied
 * (MovingCamera frame center / size / roll). The live camera is never written.
 */
export function syncCamera<T extends CameraLike>(camera: T): T {
  if (typeof camera.preRender !== "function" || !camera.frame) return camera;
  const copy = Object.create(camera) as T;
  copy.preRender!();
  return copy;
}

/** Combined zoom factor: `camera.zoom` times the camera-effect zoom. */
export function cameraZoomFactor(c: CameraLike): number {
  return (c.zoom ?? 1) * Math.exp(c.effectLogZoom ?? 0);
}

/**
 * Extent, in scene units, of the frame the camera currently shows. A 2D
 * camera divides by zoom (zoom > 1 shows MORE, i.e. zooms out); a 3D camera
 * multiplies by zoom (zoom > 1 zooms in); a MovingCamera frame mobject changes
 * `frameWidth`/`frameHeight` directly. All of them end up here.
 */
export function visibleFrame(c: CameraLike): { width: number; height: number } {
  const z = cameraZoomFactor(c);
  const k = isThreeDCamera(c) ? 1 / z : z;
  return { width: c.frameWidth * k, height: c.frameHeight * k };
}

/** True when the camera has been moved away from its default view (pan, zoom, roll, effects, frame, tilt). */
export function cameraIsMoved(c: CameraLike): boolean {
  const any = c as any;
  const fc = c.frameCenter ?? [0, 0, 0];
  if (fc.some((v) => Math.abs(v) > 1e-9)) return true;
  if (Math.abs(cameraZoomFactor(c) - 1) > 1e-9) return true;
  if (Math.abs((c.rotation ?? 0) + (any.effectRoll ?? 0)) > 1e-9) return true;
  if (any.effectOffset && (Math.abs(any.effectOffset[0]) > 1e-9 || Math.abs(any.effectOffset[1]) > 1e-9)) return true;
  if (c.frame) return true;
  if (isThreeDCamera(c)) {
    if (Math.abs(any.phi ?? 0) > 1e-9 || Math.abs(any.gamma ?? 0) > 1e-9) return true;
    if (any.theta != null && Math.abs(any.theta + Math.PI / 2) > 1e-9) return true;
  }
  return false;
}

/** Result of projecting a point forward. */
export type ProjectResult =
  | { ok: true; point: Point; depth: number | null }
  | { ok: false; reason: "behind-camera" | "near-plane" | "non-finite"; category: FailureCategory; detail?: string; message?: string; point: Point | null; depth: number | null };

export type UnprojectFailure =
  | "no-plane-given" | "plane-edge-on" | "plane-not-reached"
  | "singular-camera" | "did-not-converge" | "non-finite" | "behind-camera" | "no-depth-support";

/** Result of unprojecting a frame/camera point. `ok: false` may carry the ray of candidate points. */
export type UnprojectResult =
  | { ok: true; point: [number, number, number]; /** residual in frame px */ error: number }
  | {
    ok: false;
    reason: UnprojectFailure;
    category: FailureCategory;
    detail?: string;
    message?: string;
    /** Every world point that projects to the input, when it is a ray (`no-plane-given`, `plane-edge-on`). */
    ray?: { origin: [number, number, number]; direction: [number, number, number] };
  };

export interface SpaceOptions {
  /**
   * Treat inputs as fixed-in-frame overlays (renderer's flat frame mapping: no
   * pan, zoom, roll or perspective beyond frame size). Honored only where the
   * renderer honors it (3D camera with the z-buffer); ignored otherwise.
   */
  fixedInFrame?: boolean;
  /** Smallest perspective denominator accepted before a point counts as near-plane clipped. Default 1e-3 (the renderer's own clamp). */
  nearPlane?: number;
  /** Apply the renderer's `preRender()` camera sync on a detached copy first. Default true. */
  sync?: boolean;
}

/** A rectangle converted between spaces, with both the envelope and the exact quad. */
export type RectConversion =
  | {
    ok: true;
    /** Axis-aligned rectangle enclosing the converted quad, in the target space (min corner + size). */
    rect: Rect;
    /** The four converted corners (precise visible geometry of the source rect). */
    quad: Point[];
    /** True when `rect` equals the quad (no rotation, shear or perspective). */
    exact: boolean;
    /** The space `rect` and `quad` are in. */
    space: CoordinateSpace;
  }
  | Failure;

export type PointConversion =
  | { ok: true; point: Point }
  | Failure;

const EPS = 1e-9;

function spaceOf(name: SpaceName): CoordinateSpace {
  const s = SPACES[name];
  return { name: s.name, units: s.units, origin: s.origin, yAxis: s.yAxis };
}

/** Forward and inverse conversions bound to one camera snapshot. */
export class SpaceConverter {
  /** The camera conversions run against (a detached, synced copy by default). */
  readonly camera: CameraLike;
  /** Whether the flat fixed-in-frame mapping is in effect (requested AND honored by the renderer). */
  readonly fixedInFrame: boolean;
  readonly fixedInFrameRequested: boolean;
  readonly nearPlane: number;
  private readonly sync: boolean;

  constructor(camera: CameraLike, opts: SpaceOptions = {}) {
    this.sync = opts.sync !== false;
    this.camera = this.sync ? syncCamera(camera) : camera;
    this.fixedInFrameRequested = !!opts.fixedInFrame;
    this.fixedInFrame = this.fixedInFrameRequested && honorsFixedInFrame(this.camera);
    this.nearPlane = opts.nearPlane ?? 1e-3;
  }

  /** Same camera, different options (e.g. fixed-in-frame). */
  with(opts: SpaceOptions): SpaceConverter {
    // The camera is already synced; do not sync twice.
    return new SpaceConverter(this.camera, { fixedInFrame: this.fixedInFrameRequested, nearPlane: this.nearPlane, ...opts, sync: false });
  }

  /** Extent of the frame the camera currently shows, in scene units. */
  get visible(): { width: number; height: number } { return visibleFrame(this.camera); }

  // --- pixel mapping --------------------------------------------------------

  private flatPixel(p: [number, number, number]): [number, number] {
    const c = this.camera;
    return [
      ((p[0] - c.frameCenter[0]) / c.frameWidth + 0.5) * c.pixelWidth,
      (0.5 - (p[1] - c.frameCenter[1]) / c.frameHeight) * c.pixelHeight,
    ];
  }

  private pixelOf(p: [number, number, number]): [number, number] {
    return this.fixedInFrame ? this.flatPixel(p) : this.camera.toPixel(p);
  }

  private get threeD(): boolean { return !this.fixedInFrame && isThreeDCamera(this.camera); }

  // --- world <-> frame --------------------------------------------------------

  /** Project a world point to frame pixels. Reports behind-camera / near-plane / non-finite results. */
  worldToFrame(p: Vec3Like): ProjectResult {
    const v = toVec3(p);
    const c = this.camera;
    let depth: number | null = null;
    if (this.threeD) {
      depth = c.projectionDepth!(v);
      const f = c.focalDistance ?? 20;
      const denom = f - depth;
      if (!Number.isFinite(denom)) return { ok: false, reason: "non-finite", category: categoryOf("non-finite"), point: null, depth };
      if (denom <= 0) {
        return { ok: false, reason: "behind-camera", category: categoryOf("behind-camera"), detail: `perspective denominator ${denom.toFixed(4)} <= 0`, point: this.safePoint(v), depth };
      }
      if (denom < this.nearPlane) {
        return { ok: false, reason: "near-plane", category: categoryOf("near-plane"), detail: `perspective denominator ${denom.toFixed(6)} < ${this.nearPlane}`, point: this.safePoint(v), depth };
      }
    }
    const [x, y] = this.pixelOf(v);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: "non-finite", category: categoryOf("non-finite"), point: null, depth };
    return { ok: true, point: { x, y }, depth };
  }

  private safePoint(v: [number, number, number]): Point | null {
    const [x, y] = this.pixelOf(v);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /**
   * Unproject a frame pixel to world space.
   *   - 2D cameras: the point on the plane z = `target.z` (default 0); a 2D camera has a unique inverse unless singular.
   *   - 3D cameras: pass `{ z }` (a world plane) or `{ depth }` (camera-space depth); otherwise `ok: false`
   *     with reason `no-plane-given` and the `ray`.
   * Failures are `ok: false` with a stable `reason`: `plane-edge-on` (the plane contains the view direction),
   * `plane-not-reached` (the view ray meets the plane behind the camera, e.g. a pixel above the horizon),
   * `singular-camera`, `behind-camera`, `non-finite`, `did-not-converge`, `no-depth-support`.
   */
  frameToWorld(px: Point, target: { z?: number; depth?: number } = {}): UnprojectResult {
    if (!Number.isFinite(px.x) || !Number.isFinite(px.y)) return { ok: false, reason: "non-finite", category: categoryOf("non-finite") };
    if (!this.threeD) {
      if (target.depth != null) return { ok: false, reason: "no-depth-support", category: categoryOf("no-depth-support"), detail: "a 2D camera has no depth; pass a plane z" };
      return this.solvePlane(px, 2, target.z ?? 0) ?? { ok: false, reason: "singular-camera", category: categoryOf("singular-camera") };
    }
    if (target.depth != null) return this.solveDepth(px, target.depth);
    if (target.z != null) {
      const sol = this.solvePlane(px, 2, target.z);
      if (sol) {
        if (!sol.ok) return sol;
        return this.reachable(sol);
      }
      if (this.planeIsEdgeOn(2, target.z)) {
        const r = this.ray(px);
        return { ok: false, reason: "plane-edge-on", category: categoryOf("plane-edge-on"), detail: "the view direction lies in this plane", ...(r.ok ? {} : r.ray ? { ray: r.ray } : {}) };
      }
      return { ok: false, reason: "plane-not-reached", category: categoryOf("plane-not-reached"), detail: "the view ray meets this plane behind the camera (or the pixel is above the horizon)" };
    }
    return this.ray(px);
  }

  /** A plane hit is only valid in front of the camera (positive perspective denominator). */
  private reachable(sol: Extract<UnprojectResult, { ok: true }>): UnprojectResult {
    const f = this.camera.focalDistance ?? 20;
    const denom = f - this.camera.projectionDepth!(sol.point);
    if (!(denom > this.nearPlane)) {
      return { ok: false, reason: "plane-not-reached", category: categoryOf("plane-not-reached"), detail: `the plane is met behind the camera (perspective denominator ${denom.toFixed(4)})` };
    }
    return sol;
  }

  private planeMaker(fixedAxis: number, value: number): { unknown: [number, number]; make: (u: number, v: number) => [number, number, number] } {
    const unknown = [0, 1, 2].filter((a) => a !== fixedAxis) as [number, number];
    const make = (u: number, v: number): [number, number, number] => {
      const p: [number, number, number] = [0, 0, 0];
      p[fixedAxis] = value;
      p[unknown[0]] = u;
      p[unknown[1]] = v;
      return p;
    };
    return { unknown, make };
  }

  /** Is the plane's image in the frame degenerate everywhere (view direction in the plane)? */
  private planeIsEdgeOn(fixedAxis: number, value: number): boolean {
    const { unknown, make } = this.planeMaker(fixedAxis, value);
    const c = this.camera;
    const u = c.frameCenter[unknown[0]] ?? 0, v = c.frameCenter[unknown[1]] ?? 0;
    const f0 = this.pixelOf(make(u, v));
    const h = 1e-4;
    const fu = this.pixelOf(make(u + h, v)), fv = this.pixelOf(make(u, v + h));
    const j00 = (fu[0] - f0[0]) / h, j10 = (fu[1] - f0[1]) / h;
    const j01 = (fv[0] - f0[0]) / h, j11 = (fv[1] - f0[1]) / h;
    const det = j00 * j11 - j01 * j10;
    const jScale = Math.max(Math.abs(j00 * j11), Math.abs(j01 * j10), 1e-30);
    return !Number.isFinite(det) || Math.abs(det) < 1e-6 * jScale || Math.abs(det) < 1e-9;
  }

  /**
   * Solve for the world point whose projection is `px` with one world coordinate pinned.
   * `fixedAxis` is the pinned axis index (0/1/2) and `value` its value; unknowns are the other two.
   * Returns null when Newton's method fails (singular or divergent).
   */
  private solvePlane(px: Point, fixedAxis: number, value: number): UnprojectResult | null {
    const { unknown, make } = this.planeMaker(fixedAxis, value);
    // Initial guess: the frame-center mapping (exact for the plain 2D camera).
    const c = this.camera;
    let u = c.frameCenter[unknown[0]] ?? 0;
    let v = c.frameCenter[unknown[1]] ?? 0;
    const scale = Math.max(1, c.pixelWidth, c.pixelHeight);
    for (let iter = 0; iter < 60; iter++) {
      const f0 = this.pixelOf(make(u, v));
      if (!Number.isFinite(f0[0]) || !Number.isFinite(f0[1])) return null;
      const r0 = f0[0] - px.x, r1 = f0[1] - px.y;
      if (Math.hypot(r0, r1) < 1e-9 * scale) {
        return { ok: true, point: make(u, v), error: Math.hypot(r0, r1) };
      }
      const h = 1e-5 * Math.max(1, Math.abs(u), Math.abs(v));
      const fu = this.pixelOf(make(u + h, v)), fv = this.pixelOf(make(u, v + h));
      const j00 = (fu[0] - f0[0]) / h, j10 = (fu[1] - f0[1]) / h;
      const j01 = (fv[0] - f0[0]) / h, j11 = (fv[1] - f0[1]) / h;
      const det = j00 * j11 - j01 * j10;
      const jScale = Math.max(Math.abs(j00 * j11), Math.abs(j01 * j10), 1e-30);
      if (!Number.isFinite(det) || Math.abs(det) < 1e-9 * jScale || Math.abs(det) < 1e-12) return null;
      u -= (j11 * r0 - j01 * r1) / det;
      v -= (-j10 * r0 + j00 * r1) / det;
    }
    const f = this.pixelOf(make(u, v));
    const err = Math.hypot(f[0] - px.x, f[1] - px.y);
    return err < 1e-6 * scale ? { ok: true, point: make(u, v), error: err } : null;
  }

  /** The set of world points projecting to `px` under a 3D camera, as a ray (`ok: false`, `no-plane-given`). */
  private ray(px: Point): UnprojectResult {
    const c = this.camera;
    // Pin each world axis in turn; the first well-conditioned pair of pinned values gives two ray points.
    for (const axis of [2, 1, 0]) {
      const a = this.solvePlane(px, axis, 0);
      const b = this.solvePlane(px, axis, 1);
      if (a?.ok && b?.ok) {
        const o = a.point, d = [b.point[0] - o[0], b.point[1] - o[1], b.point[2] - o[2]] as [number, number, number];
        const len = Math.hypot(d[0], d[1], d[2]);
        if (len < EPS) continue;
        let dir: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
        // Orient toward the camera (increasing camera depth).
        const d0 = c.projectionDepth!(o);
        const d1 = c.projectionDepth!([o[0] + dir[0], o[1] + dir[1], o[2] + dir[2]]);
        if (d1 < d0) dir = [-dir[0], -dir[1], -dir[2]];
        return { ok: false, reason: "no-plane-given", category: categoryOf("no-plane-given"), detail: "pass a world plane { z } or a camera { depth } to get a point", ray: { origin: o, direction: dir } };
      }
    }
    return { ok: false, reason: "singular-camera", category: categoryOf("singular-camera") };
  }

  private solveDepth(px: Point, depth: number): UnprojectResult {
    const r = this.ray(px);
    if (r.ok || !r.ray) return r;
    const c = this.camera;
    const f = c.focalDistance ?? 20;
    if (depth >= f) return { ok: false, reason: "behind-camera", category: categoryOf("behind-camera"), detail: `depth ${depth} is at or beyond the focal distance ${f}` };
    const { origin, direction } = r.ray;
    // Camera depth is affine along the ray.
    const d0 = c.projectionDepth!(origin);
    const p1: [number, number, number] = [origin[0] + direction[0], origin[1] + direction[1], origin[2] + direction[2]];
    const slope = c.projectionDepth!(p1) - d0;
    if (Math.abs(slope) < EPS) return { ok: false, reason: "plane-edge-on", category: categoryOf("plane-edge-on"), detail: "the view ray never changes depth", ray: r.ray };
    const t = (depth - d0) / slope;
    const pt: [number, number, number] = [origin[0] + direction[0] * t, origin[1] + direction[1] * t, origin[2] + direction[2] * t];
    const back = this.pixelOf(pt);
    return { ok: true, point: pt, error: Math.hypot(back[0] - px.x, back[1] - px.y) };
  }

  // --- camera space -------------------------------------------------------------

  /** Frame pixel -> camera space (centered on the visible frame, Y-up, scene units of the visible frame). Pure arithmetic. */
  frameToCamera(px: Point): Point {
    const c = this.camera;
    const v = this.visible;
    return {
      x: (px.x / c.pixelWidth - 0.5) * v.width,
      y: (0.5 - px.y / c.pixelHeight) * v.height,
    };
  }

  /** Camera space -> frame pixel. */
  cameraToFrame(p: Point): Point {
    const c = this.camera;
    const v = this.visible;
    return {
      x: (p.x / v.width + 0.5) * c.pixelWidth,
      y: (0.5 - p.y / v.height) * c.pixelHeight,
    };
  }

  /** World point -> camera space. */
  worldToCamera(p: Vec3Like): ProjectResult {
    const r = this.worldToFrame(p);
    if (!r.ok) return r.point ? { ...r, point: this.frameToCamera(r.point) } : r;
    return { ok: true, point: this.frameToCamera(r.point), depth: r.depth };
  }

  /** Camera-space point -> world (see {@link frameToWorld} for `target`). */
  cameraToWorld(p: Point, target: { z?: number; depth?: number } = {}): UnprojectResult {
    return this.frameToWorld(this.cameraToFrame(p), target);
  }

  // --- local space ----------------------------------------------------------------

  /** Local offset (from `origin`, a world point) -> world. Translation only. */
  localToWorld(local: Point, origin: Point): Point {
    return { x: origin.x + local.x, y: origin.y + local.y };
  }

  /** World -> local offset from `origin`. */
  worldToLocal(world: Point, origin: Point): Point {
    return { x: world.x - origin.x, y: world.y - origin.y };
  }

  // --- directions ---------------------------------------------------------------

  /**
   * Convert a world-space direction to the frame direction (pixels, Y-down) at `at`
   * (a world point; the conversion is local to that point for rolled or perspective cameras).
   * Returns the image of the vector `dir`, not a unit vector.
   */
  worldDirectionToFrame(dir: Point, at: Vec3Like = [0, 0, 0]): Point | null {
    const a = toVec3(at);
    const p0 = this.worldToFrame(a);
    const p1 = this.worldToFrame([a[0] + dir.x, a[1] + dir.y, a[2]]);
    if (!p0.ok || !p1.ok) return null;
    return { x: p1.point.x - p0.point.x, y: p1.point.y - p0.point.y };
  }

  /** Frame-pixel direction at pixel `at` -> world direction on the z = target.z plane (2D or planar 3D). */
  frameDirectionToWorld(dir: Point, at: Point, target: { z?: number } = {}): Point | null {
    const a = this.frameToWorld(at, { z: target.z ?? 0 });
    const b = this.frameToWorld({ x: at.x + dir.x, y: at.y + dir.y }, { z: target.z ?? 0 });
    if (!a.ok || !b.ok) return null;
    return { x: b.point[0] - a.point[0], y: b.point[1] - a.point[1] };
  }

  // --- rectangles ----------------------------------------------------------------

  /**
   * Convert a rectangle between spaces. Reports the enclosing rect (`rect`) AND the
   * exact converted quad, so callers can tell a tight rectangle from an
   * over-approximation (`exact`). For rects in `world`/`local` the plane is z = `z`.
   * `localOrigin` (world point) is required when either side is `local`.
   */
  convertRect(
    rect: Rect,
    from: SpaceName,
    to: SpaceName,
    opts: { z?: number; localOrigin?: Point } = {},
  ): RectConversion {
    if (from === to) {
      const quad = rectCorners(rect);
      return { ok: true, rect: { ...rect }, quad, exact: true, space: spaceOf(to) };
    }
    if ((from === "local" || to === "local") && !opts.localOrigin) {
      return { ok: false, reason: "local-origin-required", category: categoryOf("local-origin-required"), detail: "local space needs a localOrigin (world point of the local origin)" };
    }
    const z = opts.z ?? 0;
    const out: Point[] = [];
    for (const corner of rectCorners(rect)) {
      const r = this.convertPoint(corner, from, to, { z, localOrigin: opts.localOrigin });
      if (!r.ok) return { ok: false, reason: r.reason, category: categoryOf(r.reason), ...(r.detail ? { detail: r.detail } : {}) };
      out.push(r.point);
    }
    const envelope = rectFromPoints(out)!;
    // Exact when each quad edge is axis-aligned.
    const tol = 1e-9 * Math.max(1, envelope.width, envelope.height);
    const axisAligned = out.every((p, i) => {
      const q = out[(i + 1) % 4];
      return Math.abs(p.x - q.x) < tol || Math.abs(p.y - q.y) < tol;
    });
    return { ok: true, rect: envelope, quad: out, exact: axisAligned, space: spaceOf(to) };
  }

  /**
   * Convert one point between any two spaces. Going from `frame`/`camera` to
   * `world`/`local`, pass `z` (a world plane) or `depth` (3D camera depth). When
   * a `depth` fixes the point, the solved z is kept for any further projection
   * (so frame -> camera with a depth round-trips exactly).
   */
  convertPoint(
    p: Point,
    from: SpaceName,
    to: SpaceName,
    opts: { z?: number; localOrigin?: Point; depth?: number } = {},
  ): PointConversion {
    if (from === to) return { ok: true, point: { ...p } };
    let z = opts.z ?? 0;
    // Normalize to world first.
    let world: Point;
    if (from === "world") world = p;
    else if (from === "local") {
      if (!opts.localOrigin) return { ok: false, reason: "local-origin-required", category: categoryOf("local-origin-required"), detail: "local space needs a localOrigin" };
      world = this.localToWorld(p, opts.localOrigin);
    } else {
      const px = from === "camera" ? this.cameraToFrame(p) : p;
      const u = this.frameToWorld(px, opts.depth != null ? { depth: opts.depth } : { z });
      if (!u.ok) {
        return { ok: false, reason: u.reason, category: categoryOf(u.reason), detail: u.reason === "no-plane-given" ? "no unique world point: pass a plane z or a camera depth" : u.detail };
      }
      world = { x: u.point[0], y: u.point[1] };
      if (opts.depth != null) z = u.point[2]; // keep the solved z: reprojecting at z = 0 would drift
    }
    if (to === "world") return { ok: true, point: world };
    if (to === "local") {
      if (!opts.localOrigin) return { ok: false, reason: "local-origin-required", category: categoryOf("local-origin-required"), detail: "local space needs a localOrigin" };
      return { ok: true, point: this.worldToLocal(world, opts.localOrigin) };
    }
    const r = this.worldToFrame([world.x, world.y, z]);
    if (!r.ok) return { ok: false, reason: r.reason, category: categoryOf(r.reason), ...(r.detail ? { detail: r.detail } : {}) };
    return { ok: true, point: to === "camera" ? this.frameToCamera(r.point) : r.point };
  }
}

/** Create a converter bound to `camera` (a `Camera`, `ThreeDCamera`, ...). */
export function createSpaceConverter(camera: CameraLike, opts: SpaceOptions = {}): SpaceConverter {
  return new SpaceConverter(camera, opts);
}
