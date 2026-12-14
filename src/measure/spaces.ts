// Coordinate-space conversion (#203): local <-> world <-> camera <-> output.
//
//   local   offsets from an object's anchor; scene units, Y-up (translation only)
//   world   the scene plane (z = 0 unless a depth is stated); scene units, Y-up
//   camera  what the viewer sees, centered, Y-up, in base-frame scene units
//           (pan, zoom, roll, camera effects and perspective applied)
//   output  rendered pixels, top-left origin, Y-down; fractional, never rounded
//
// The camera itself is the single source of truth: forward conversion calls
// `camera.toPixel`, and inverses are solved against it numerically, so every
// camera type (Camera, MovingCamera frames, rolled cameras, MappingCamera,
// ThreeDCamera) agrees with what the renderer draws. When no unique inverse
// exists (edge-on plane, singular zoom) the result is a ray or an explicit
// unsupported reason, never a guess.

import type { Point, Rect, SpaceName } from "./geometry.ts";
import { rectCorners, rectFromPoints } from "./geometry.ts";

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
}

export type Vec3Like = number[] | { x: number; y: number; z?: number };

function toVec3(p: Vec3Like): [number, number, number] {
  if (Array.isArray(p)) return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
  return [p.x, p.y, p.z ?? 0];
}

/** Result of projecting a point forward. */
export type ProjectResult =
  | { ok: true; point: Point; depth: number | null }
  | { ok: false; reason: "behind-camera" | "near-plane" | "non-finite"; point: Point | null; depth: number | null };

/** Result of unprojecting a pixel/camera point. */
export type UnprojectResult =
  | { kind: "point"; point: [number, number, number]; /** residual in output px */ error: number }
  | { kind: "ray"; origin: [number, number, number]; direction: [number, number, number]; reason: "no-plane-given" | "plane-edge-on" | "plane-not-reached" }
  | { kind: "unsupported"; reason: "singular-camera" | "did-not-converge" | "non-finite" | "behind-camera" | "no-depth-support" };

export interface SpaceOptions {
  /** Treat inputs as fixed-in-frame overlays (renderer's flat frame mapping: no pan zoom roll or perspective beyond frame size). */
  fixedInFrame?: boolean;
  /** Smallest perspective denominator accepted before a point counts as near-plane clipped. Default 1e-3 (the renderer's own clamp). */
  nearPlane?: number;
}

/** A rectangle converted between spaces, with both the envelope and the exact quad. */
export type RectConversion =
  | {
    ok: true;
    /** Axis-aligned rectangle enclosing the converted quad, in the target space. */
    envelope: Rect;
    /** The four converted corners (precise visible geometry of the source rect). */
    quad: Point[];
    /** True when envelope equals the quad (no rotation, shear or perspective). */
    exact: boolean;
  }
  | { ok: false; reason: string };

const EPS = 1e-9;

function isThreeD(c: CameraLike): boolean {
  return typeof c.projectionDepth === "function";
}

/** Forward and inverse conversions bound to one camera snapshot. */
export class SpaceConverter {
  readonly camera: CameraLike;
  readonly fixedInFrame: boolean;
  readonly nearPlane: number;

  constructor(camera: CameraLike, opts: SpaceOptions = {}) {
    this.camera = camera;
    this.fixedInFrame = !!opts.fixedInFrame;
    this.nearPlane = opts.nearPlane ?? 1e-3;
  }

  /** Same camera, different options (e.g. fixed-in-frame). */
  with(opts: SpaceOptions): SpaceConverter {
    return new SpaceConverter(this.camera, { fixedInFrame: this.fixedInFrame, nearPlane: this.nearPlane, ...opts });
  }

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

  // --- world <-> output -------------------------------------------------------

  /** Project a world point to output pixels. Reports behind-camera / near-plane / non-finite results. */
  worldToOutput(p: Vec3Like): ProjectResult {
    const v = toVec3(p);
    const c = this.camera;
    let depth: number | null = null;
    if (!this.fixedInFrame && isThreeD(c)) {
      depth = c.projectionDepth!(v);
      const f = c.focalDistance ?? 20;
      const denom = f - depth;
      if (!Number.isFinite(denom)) return { ok: false, reason: "non-finite", point: null, depth };
      if (denom <= 0) {
        return { ok: false, reason: "behind-camera", point: this.safePoint(v), depth };
      }
      if (denom < this.nearPlane) {
        return { ok: false, reason: "near-plane", point: this.safePoint(v), depth };
      }
    }
    const [x, y] = this.pixelOf(v);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: "non-finite", point: null, depth };
    return { ok: true, point: { x, y }, depth };
  }

  private safePoint(v: [number, number, number]): Point | null {
    const [x, y] = this.pixelOf(v);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /**
   * Unproject an output pixel to world space.
   *   - 2D cameras: the point on the z = 0 plane (a 2D camera has a unique inverse unless singular).
   *   - 3D cameras: pass `{ z }` (a world plane, default 0 when `plane` is omitted and `assumePlane` is set)
   *     or `{ depth }` (camera-space depth); otherwise a ray is returned.
   */
  outputToWorld(
    px: Point,
    target: { z?: number; depth?: number } = {},
  ): UnprojectResult {
    if (!Number.isFinite(px.x) || !Number.isFinite(px.y)) return { kind: "unsupported", reason: "non-finite" };
    const c = this.camera;
    const threeD = !this.fixedInFrame && isThreeD(c);
    if (!threeD) {
      const sol = this.solvePlane(px, 2, target.z ?? 0, "xy");
      return sol ?? { kind: "unsupported", reason: "singular-camera" };
    }
    if (target.depth != null) return this.solveDepth(px, target.depth);
    if (target.z != null) {
      const sol = this.solvePlane(px, 2, target.z, "xy");
      if (sol) return sol;
      const ray = this.ray(px);
      return ray.kind === "ray" ? { ...ray, reason: "plane-edge-on" } : ray;
    }
    return this.ray(px);
  }

  /**
   * Solve for the world point whose projection is `px` with one world coordinate pinned.
   * `fixedAxis` is the pinned axis index (0/1/2) and `value` its value; unknowns are the other two.
   */
  private solvePlane(px: Point, fixedAxis: number, value: number, _label: string): UnprojectResult | null {
    const unknown = [0, 1, 2].filter((a) => a !== fixedAxis) as [number, number];
    const make = (u: number, v: number): [number, number, number] => {
      const p: [number, number, number] = [0, 0, 0];
      p[fixedAxis] = value;
      p[unknown[0]] = u;
      p[unknown[1]] = v;
      return p;
    };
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
        return { kind: "point", point: make(u, v), error: Math.hypot(r0, r1) };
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
    return err < 1e-6 * scale ? { kind: "point", point: make(u, v), error: err } : null;
  }

  /** The set of world points projecting to `px` under a 3D camera, as a ray. */
  private ray(px: Point): UnprojectResult {
    const c = this.camera;
    // Pin each world axis in turn; the first well-conditioned pair of pinned values gives two ray points.
    for (const axis of [2, 1, 0]) {
      const a = this.solvePlane(px, axis, 0, "ray-a");
      const b = this.solvePlane(px, axis, 1, "ray-b");
      if (a?.kind === "point" && b?.kind === "point") {
        const o = a.point, d = [b.point[0] - o[0], b.point[1] - o[1], b.point[2] - o[2]] as [number, number, number];
        const len = Math.hypot(d[0], d[1], d[2]);
        if (len < EPS) continue;
        let dir: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
        // Orient toward the camera (increasing camera depth).
        const d0 = c.projectionDepth!(o);
        const d1 = c.projectionDepth!([o[0] + dir[0], o[1] + dir[1], o[2] + dir[2]]);
        if (d1 < d0) dir = [-dir[0], -dir[1], -dir[2]];
        return { kind: "ray", origin: o, direction: dir, reason: "no-plane-given" };
      }
    }
    return { kind: "unsupported", reason: "singular-camera" };
  }

  private solveDepth(px: Point, depth: number): UnprojectResult {
    const r = this.ray(px);
    if (r.kind !== "ray") return r;
    const c = this.camera;
    const f = c.focalDistance ?? 20;
    if (depth >= f) return { kind: "unsupported", reason: "behind-camera" };
    // Camera depth is affine along the ray.
    const d0 = c.projectionDepth!(r.origin);
    const p1: [number, number, number] = [r.origin[0] + r.direction[0], r.origin[1] + r.direction[1], r.origin[2] + r.direction[2]];
    const slope = c.projectionDepth!(p1) - d0;
    if (Math.abs(slope) < EPS) return { kind: "ray", origin: r.origin, direction: r.direction, reason: "plane-edge-on" };
    const t = (depth - d0) / slope;
    const pt: [number, number, number] = [r.origin[0] + r.direction[0] * t, r.origin[1] + r.direction[1] * t, r.origin[2] + r.direction[2] * t];
    const back = this.pixelOf(pt);
    return { kind: "point", point: pt, error: Math.hypot(back[0] - px.x, back[1] - px.y) };
  }

  // --- camera space -------------------------------------------------------------

  /** Output pixel -> camera space (centered, Y-up, base-frame units). Pure arithmetic. */
  outputToCamera(px: Point): Point {
    const c = this.camera;
    return {
      x: (px.x / c.pixelWidth - 0.5) * c.frameWidth,
      y: (0.5 - px.y / c.pixelHeight) * c.frameHeight,
    };
  }

  /** Camera space -> output pixel. */
  cameraToOutput(p: Point): Point {
    const c = this.camera;
    return {
      x: (p.x / c.frameWidth + 0.5) * c.pixelWidth,
      y: (0.5 - p.y / c.frameHeight) * c.pixelHeight,
    };
  }

  /** World point -> camera space. */
  worldToCamera(p: Vec3Like): ProjectResult {
    const r = this.worldToOutput(p);
    if (!r.ok) return r.point ? { ...r, point: this.outputToCamera(r.point) } : r;
    return { ok: true, point: this.outputToCamera(r.point), depth: r.depth };
  }

  /** Camera-space point -> world (see {@link outputToWorld} for `target`). */
  cameraToWorld(p: Point, target: { z?: number; depth?: number } = {}): UnprojectResult {
    return this.outputToWorld(this.cameraToOutput(p), target);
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
   * Convert a world-space direction to the output direction (pixels, Y-down) at `at`
   * (a world point; the conversion is local to that point for rolled or perspective cameras).
   * Returns the image of the vector `dir`, not a unit vector.
   */
  worldDirectionToOutput(dir: Point, at: Vec3Like = [0, 0, 0]): Point | null {
    const a = toVec3(at);
    const p0 = this.worldToOutput(a);
    const p1 = this.worldToOutput([a[0] + dir.x, a[1] + dir.y, a[2]]);
    if (!p0.ok || !p1.ok) return null;
    return { x: p1.point.x - p0.point.x, y: p1.point.y - p0.point.y };
  }

  /** Output-pixel direction at pixel `at` -> world direction on the z = target.z plane (2D or planar 3D). */
  outputDirectionToWorld(dir: Point, at: Point, target: { z?: number } = {}): Point | null {
    const a = this.outputToWorld(at, { z: target.z ?? 0 });
    const b = this.outputToWorld({ x: at.x + dir.x, y: at.y + dir.y }, { z: target.z ?? 0 });
    if (a.kind !== "point" || b.kind !== "point") return null;
    return { x: b.point[0] - a.point[0], y: b.point[1] - a.point[1] };
  }

  // --- rectangles ----------------------------------------------------------------

  /**
   * Convert a rectangle between spaces. Reports the enclosing envelope AND the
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
      return { ok: true, envelope: { ...rect }, quad, exact: true };
    }
    if ((from === "local" || to === "local") && !opts.localOrigin) {
      return { ok: false, reason: "local space needs a localOrigin (world point of the local origin)" };
    }
    const z = opts.z ?? 0;
    const out: Point[] = [];
    for (const corner of rectCorners(rect)) {
      const r = this.convertPoint(corner, from, to, { z, localOrigin: opts.localOrigin });
      if (!r.ok) return { ok: false, reason: r.reason };
      out.push(r.point);
    }
    const envelope = rectFromPoints(out)!;
    // Exact when each quad edge is axis-aligned.
    const tol = 1e-9 * Math.max(1, envelope.width, envelope.height);
    const axisAligned = out.every((p, i) => {
      const q = out[(i + 1) % 4];
      return Math.abs(p.x - q.x) < tol || Math.abs(p.y - q.y) < tol;
    });
    return { ok: true, envelope, quad: out, exact: axisAligned };
  }

  /** Convert one point between any two spaces. */
  convertPoint(
    p: Point,
    from: SpaceName,
    to: SpaceName,
    opts: { z?: number; localOrigin?: Point; depth?: number } = {},
  ): { ok: true; point: Point } | { ok: false; reason: string } {
    if (from === to) return { ok: true, point: { ...p } };
    const z = opts.z ?? 0;
    // Normalize to world first.
    let world: Point;
    if (from === "world") world = p;
    else if (from === "local") {
      if (!opts.localOrigin) return { ok: false, reason: "local space needs a localOrigin" };
      world = this.localToWorld(p, opts.localOrigin);
    } else {
      const px = from === "camera" ? this.cameraToOutput(p) : p;
      const u = this.outputToWorld(px, opts.depth != null ? { depth: opts.depth } : { z });
      if (u.kind !== "point") {
        return { ok: false, reason: u.kind === "ray" ? "no unique world point: pass a plane z or a camera depth" : `unsupported (${u.reason})` };
      }
      world = { x: u.point[0], y: u.point[1] };
    }
    if (to === "world") return { ok: true, point: world };
    if (to === "local") {
      if (!opts.localOrigin) return { ok: false, reason: "local space needs a localOrigin" };
      return { ok: true, point: this.worldToLocal(world, opts.localOrigin) };
    }
    const r = this.worldToOutput([world.x, world.y, z]);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, point: to === "camera" ? this.outputToCamera(r.point) : r.point };
  }
}

/** Create a converter bound to `camera` (a `Camera`, `ThreeDCamera`, ...). */
export function createSpaceConverter(camera: CameraLike, opts: SpaceOptions = {}): SpaceConverter {
  return new SpaceConverter(camera, opts);
}
