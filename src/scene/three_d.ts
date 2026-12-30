// 3D support for the Canvas-2D renderer — no GPU/WebGL/Three.js. A ThreeDCamera
// subclasses the 2D Camera and overrides toPixel() to rotate world points by the
// camera orientation and apply weak perspective, so the existing bezier renderer
// draws 3D with zero renderer changes (the same technique manim's Cairo renderer
// uses). ThreeDScene adds camera-orientation animation and ambient rotation.

import { activeSwap } from "../animation/hand_over.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import type { CameraConfig } from "../renderer/CanvasRenderer.ts";
import { Scene } from "./Scene.ts";
import type { SceneConfig } from "./Scene.ts";
import { VGroup, VMobject } from "../mobject/VMobject.ts";
import { NumberLine, makeTickRange, makeAxesLabel } from "../mobject/coordinate_systems.ts";
import type { NumberLineConfig } from "../mobject/coordinate_systems.ts";
import { Sphere, Surface } from "../mobject/surface.ts";
import type { SphereConfig, SurfaceConfig } from "../mobject/surface.ts";
import * as V from "../core/math/vector.ts";
import { smooth } from "../animation/rate_functions.ts";
import type { ColorLike, RateFunc } from "../core/types.ts";
import type { Fingerprinter } from "./fingerprint.ts";

const Z_AXIS: number[] = [0, 0, 1];
const X_AXIS: number[] = [1, 0, 0];

// Manim's default light source position: 9*DOWN + 7*LEFT + 10*OUT.
const DEFAULT_LIGHT_SOURCE: number[] = [-7, -9, 10];

export interface ThreeDCameraConfig extends CameraConfig {
  phi?: number;
  theta?: number;
  gamma?: number;
  focalDistance?: number;
  /**
   * Vertical field of view in radians (GL `fovy`). Sets `focalDistance` to
   * `frameHeight / (2 * tan(fovy / 2))`. Ignored when `focalDistance` is also
   * given. Leave both out for the default focal distance of 20.
   */
  fovy?: number;
  zoom?: number;
  lightSource?: number[];
}

/** Orientation options accepted by setOrientation / moveCamera. */
export interface CameraOrientation {
  phi?: number;
  theta?: number;
  gamma?: number;
  zoom?: number;
  focalDistance?: number;
  frameCenter?: number[];
}

/** ManimGL's Euler angles in radians: `theta` is 0, not -PI / 2, for the plain front view of the xy-plane. */
export interface EulerAngles {
  theta?: number | null;
  phi?: number | null;
  gamma?: number | null;
}

export class ThreeDCamera extends Camera {
  phi: number;
  theta: number;
  // gamma: roll about the view axis (camera-space z). Declared so no field
  // initializer shadows anything; set in the constructor.
  gamma: number;
  // focalDistance is declared on the base Camera; give it a concrete type here.
  declare focalDistance: number;
  zoom: number;
  // Light source position in world space; direction derives from it.
  lightSource: number[];

  constructor(config: ThreeDCameraConfig = {}) {
    super(config);
    // phi: polar angle measured from the +z axis (0 = looking straight down the
    // z-axis onto the xy-plane). theta: azimuthal angle; -90deg keeps the xy-plane
    // upright and un-mirrored (matching the plain 2D view). gamma: roll.
    this.phi = config.phi ?? 0;
    this.theta = config.theta ?? -90 * V.DEGREES;
    this.gamma = config.gamma ?? 0;
    this.focalDistance = config.focalDistance ?? 20;
    this.zoom = config.zoom ?? 1;
    this.frameCenter = config.frameCenter ?? [0, 0, 0];
    this.lightSource = config.lightSource ?? DEFAULT_LIGHT_SOURCE;
    if (config.fovy != null && config.focalDistance == null) this.setFovy(config.fovy);
  }

  // Rotate a world point into camera space. The reference orientation
  // (theta = -90deg, phi = 0, gamma = 0) leaves the xy-plane upright:
  // z-rotation by -(theta + 90deg), x-rotation by -phi, then roll by -gamma
  // about the (already rotated) view axis / camera-space z. Returns [cx, cy, cz]
  // where cz is depth toward the viewer (larger cz = nearer the camera).
  toCameraSpace(p: number[]): number[] {
    const rel = [
      p[0] - this.frameCenter[0],
      p[1] - this.frameCenter[1],
      p[2] - this.frameCenter[2],
    ];
    const spun = V.rotateVector(rel, -(this.theta + 90 * V.DEGREES), Z_AXIS);
    const tilted = V.rotateVector(spun, -this.phi, X_AXIS);
    if (this.effectOffset !== undefined) {
      // Camera-motion effects: roll adds to gamma; the offset is a screen-
      // aligned (camera-space) shift applied after the roll, matching
      // ThreeRenderer's eye/target shift along the rolled camera axes.
      const rolled = V.rotateVector(tilted, -(this.gamma + (this.effectRoll ?? 0)), Z_AXIS);
      return [rolled[0] - this.effectOffset[0], rolled[1] - this.effectOffset[1], rolled[2]];
    }
    if (this.gamma === 0) return tilted;
    // Roll: rotate about the camera-space z-axis (the view axis). A positive
    // gamma rolls the world clockwise, so the projected image rolls by -gamma.
    return V.rotateVector(tilted, -this.gamma, Z_AXIS);
  }

  // Camera-space depth toward the viewer (for painter sorting).
  projectionDepth(p: number[]): number {
    return this.toCameraSpace(p)[2];
  }

  // World [x,y,z] -> pixel [px, py]. Weak-perspective divide by focal distance,
  // then the same frame->pixel mapping (with y-flip) as the base Camera.
  toPixel(p: number[]): [number, number] {
    const [cx, cy, cz] = this.toCameraSpace(p);
    const denom = this.focalDistance - cz;
    const zoom = this.effectLogZoom === undefined ? this.zoom : this.zoom * Math.exp(this.effectLogZoom);
    const factor = (this.focalDistance / (Math.abs(denom) < 1e-3 ? 1e-3 * Math.sign(denom || 1) : denom)) * zoom;
    const screenX = cx * factor;
    const screenY = cy * factor;
    return [
      (screenX / this.frameWidth + 0.5) * this.pixelWidth,
      (0.5 - screenY / this.frameHeight) * this.pixelHeight,
    ];
  }

  /**
   * A pixel is a whole line of 3D points, so there is no single inverse of
   * `toPixel()`: this returns null. Use `rayFromPixel()`.
   */
  fromPixel(_pixel: number[]): [number, number, number] | null {
    return null;
  }

  /**
   * The line of world points that `toPixel()` maps to `pixel`: `origin` is the
   * point on the plane through `frameCenter` that faces the camera, and
   * `direction` (unit length) points from the eye through it, away from the
   * viewer. `origin + s * direction` projects to `pixel` for every `s` on the
   * near side of the eye.
   */
  rayFromPixel(pixel: number[]): { origin: number[]; direction: number[] } {
    const zoom = this.effectLogZoom === undefined ? this.zoom : this.zoom * Math.exp(this.effectLogZoom);
    let x = ((pixel[0] / this.pixelWidth - 0.5) * this.frameWidth) / zoom;
    let y = ((0.5 - pixel[1] / this.pixelHeight) * this.frameHeight) / zoom;
    let gamma = this.gamma;
    if (this.effectOffset !== undefined) {
      x += this.effectOffset[0];
      y += this.effectOffset[1];
      gamma += this.effectRoll ?? 0;
    }
    // Camera space -> world: undo roll, tilt and spin, in that order.
    const toWorld = (v: number[]): number[] => V.rotateVector(
      V.rotateVector(V.rotateVector(v, gamma, Z_AXIS), this.phi, X_AXIS),
      this.theta + 90 * V.DEGREES, Z_AXIS,
    );
    const origin = V.add(toWorld([x, y, 0]), this.frameCenter);
    const direction = V.normalize(toWorld([x, y, -this.focalDistance]));
    return { origin, direction };
  }

  // Normalized world-space direction from the scene toward the light source.
  getLightDirection(): number[] {
    return V.normalize(this.lightSource);
  }

  // --- Accessors (CE three_d_camera.py get_phi/set_phi ..., GL camera_frame
  // increment_theta ...). Thin wrappers over the plain fields above; angles
  // are radians.
  getPhi(): number { return this.phi; }
  setPhi(value: number): this { this.phi = value; return this; }
  getTheta(): number { return this.theta; }
  setTheta(value: number): this { this.theta = value; return this; }
  getGamma(): number { return this.gamma; }
  setGamma(value: number): this { this.gamma = value; return this; }
  getZoom(): number { return this.zoom; }
  setZoom(value: number): this { this.zoom = value; return this; }
  getFocalDistance(): number { return this.focalDistance; }
  setFocalDistance(value: number): this { this.focalDistance = value; return this; }
  /**
   * The vertical field of view in radians (GL `get_field_of_view`): the angle
   * the frame height subtends from the focal distance,
   * `2 * atan(frameHeight / (2 * focalDistance))`. `zoom` is not part of it:
   * here zoom scales the projected picture and leaves the focal distance alone.
   */
  getFovy(): number { return 2 * Math.atan(this.frameHeight / (2 * this.focalDistance)); }
  /**
   * Set the focal distance from a vertical field of view in radians (GL
   * `set_field_of_view`): `focalDistance = frameHeight / (2 * tan(fovy / 2))`.
   * `fovy` must be between 0 and pi, exclusive.
   */
  setFovy(fovy: number): this {
    if (!(fovy > 0 && fovy < Math.PI)) throw new RangeError(`ThreeDCamera.setFovy: fovy must be in (0, pi) radians, got ${fovy}`);
    this.focalDistance = this.frameHeight / (2 * Math.tan(fovy / 2));
    return this;
  }
  /** Add `dTheta` radians to the azimuth (GL `increment_theta`). */
  incrementTheta(dTheta: number): this { this.theta += dTheta; return this; }
  /** Add `dPhi` radians to the polar angle (GL `increment_phi`). Not clamped. */
  incrementPhi(dPhi: number): this { this.phi += dPhi; return this; }
  /** Add `dGamma` radians to the roll (GL `increment_gamma`). */
  incrementGamma(dGamma: number): this { this.gamma += dGamma; return this; }

  /**
   * GL `set_euler_angles(theta, phi, gamma)`, in radians; an angle left out
   * stays. These are **ManimGL's angles**: its `theta` is 0 in the plain front
   * view, where `theta` here, as in Manim CE, is -PI / 2. So this sets the
   * field `theta` to `theta - PI / 2`. `phi` and `gamma` are the same in both.
   */
  setEulerAngles({ theta, phi, gamma }: EulerAngles = {}): this {
    return this.setOrientation({
      theta: theta != null ? theta - 90 * V.DEGREES : undefined,
      phi: phi ?? undefined,
      gamma: gamma ?? undefined,
    });
  }

  /**
   * GL `reorient(theta_degrees, phi_degrees, gamma_degrees, center, height)`:
   * {@link setEulerAngles} in **degrees**, with `center` for `frameCenter` and
   * `height` for how much of the world the frame shows from top to bottom.
   * Leave out an argument, or give null, to keep what is set. `height` sets
   * `zoom` to `frameHeight / height`; the focal distance stays, while ManimGL's
   * goes with the height.
   */
  reorient(
    thetaDegrees?: number | null, phiDegrees?: number | null, gammaDegrees?: number | null,
    center?: number[] | null, height?: number | null,
  ): this {
    if (height != null && !(height > 0)) throw new RangeError(`ThreeDCamera.reorient: height must be more than 0, got ${height}`);
    const radians = (d?: number | null): number | null => (d == null ? null : d * V.DEGREES);
    this.setEulerAngles({ theta: radians(thetaDegrees), phi: radians(phiDegrees), gamma: radians(gammaDegrees) });
    return this.setOrientation({
      frameCenter: center != null ? [center[0], center[1], center[2] ?? 0] : undefined,
      zoom: height != null ? this.frameHeight / height : undefined,
    });
  }

  setOrientation({ phi, theta, gamma, zoom, focalDistance, frameCenter }: CameraOrientation = {}): this {
    if (phi != null) this.phi = phi;
    if (theta != null) this.theta = theta;
    if (gamma != null) this.gamma = gamma;
    if (zoom != null) this.zoom = zoom;
    if (focalDistance != null) this.focalDistance = focalDistance;
    if (frameCenter != null) this.frameCenter = [frameCenter[0], frameCenter[1], frameCenter[2]];
    return this;
  }
}

export interface MoveCameraConfig {
  runTime?: number;
  rateFunc?: RateFunc;
  /** Animations to run concurrently while the camera moves. */
  addedAnims?: any[];
}

export class ThreeDScene extends Scene {
  declare camera: ThreeDCamera;
  _ambientOn: boolean;
  _ambientRate: number;
  _ambientField: string;
  _depthSort: boolean;
  // 3d-illusion oscillation state.
  _illusionOn: boolean;
  _illusionRate: number;
  _illusionTime: number;
  _illusionOriginPhi: number;
  _illusionOriginTheta: number;

  constructor(config: SceneConfig = {}) {
    super(config);
    if (!(this.camera instanceof ThreeDCamera)) {
      const base: any = this.camera ?? {};
      this.camera = new ThreeDCamera({
        pixelWidth: base.pixelWidth,
        pixelHeight: base.pixelHeight,
        frameHeight: base.frameHeight,
        frameWidth: base.frameWidth,
        frameCenter: base.frameCenter,
        background: base.background,
      });
    }
    this._ambientOn = false;
    this._ambientRate = 0.2;
    this._ambientField = "theta";
    this._depthSort = false;
    this._illusionOn = false;
    this._illusionRate = 1;
    this._illusionTime = 0;
    this._illusionOriginPhi = 0;
    this._illusionOriginTheta = 0;
  }

  setCameraOrientation(opts: CameraOrientation = {}): this {
    this.camera.setOrientation(opts);
    return this;
  }

  /** ManimGL's `frame.reorient(theta, phi, gamma, center, height)`, in degrees: see {@link ThreeDCamera.reorient}. */
  reorient(
    thetaDegrees?: number | null, phiDegrees?: number | null, gammaDegrees?: number | null,
    center?: number[] | null, height?: number | null,
  ): this {
    this.camera.reorient(thetaDegrees, phiDegrees, gammaDegrees, center, height);
    return this;
  }

  /** Manim's default "nicely angled" 3D view (phi ~ 75deg, theta ~ -45deg). */
  setToDefaultAngledCameraOrientation(opts: CameraOrientation = {}): this {
    this.camera.setOrientation({
      phi: 75 * V.DEGREES,
      theta: -45 * V.DEGREES,
      gamma: 0,
      ...opts,
    });
    return this;
  }

  // Smoothly tween phi/theta/gamma/zoom/focalDistance/frameCenter over runTime
  // seconds. Any animations in addedAnims are interpolated concurrently.
  async moveCamera(
    { phi, theta, gamma, zoom, focalDistance, frameCenter }: CameraOrientation = {},
    { runTime = 3, rateFunc = smooth, addedAnims = [] }: MoveCameraConfig = {},
  ): Promise<this> {
    return this._step(() => this._moveCamera({ phi, theta, gamma, zoom, focalDistance, frameCenter }, runTime, rateFunc, addedAnims));
  }

  private async _moveCamera(
    { phi, theta, gamma, zoom, focalDistance, frameCenter }: CameraOrientation,
    runTime: number, rateFunc: NonNullable<MoveCameraConfig["rateFunc"]>, addedAnims: NonNullable<MoveCameraConfig["addedAnims"]>,
  ): Promise<this> {
    this._remember(addedAnims);
    const cam = this.camera;
    const start = {
      phi: cam.phi, theta: cam.theta, gamma: cam.gamma,
      zoom: cam.zoom, focalDistance: cam.focalDistance,
      frameCenter: [cam.frameCenter[0], cam.frameCenter[1], cam.frameCenter[2]],
    };
    const targetCenter = frameCenter ?? start.frameCenter;
    const target = {
      phi: phi ?? start.phi,
      theta: theta ?? start.theta,
      gamma: gamma ?? start.gamma,
      zoom: zoom ?? start.zoom,
      focalDistance: focalDistance ?? start.focalDistance,
      frameCenter: [targetCenter[0], targetCenter[1], targetCenter[2]],
    };

    const anims = (addedAnims ?? []).flat().filter(Boolean).map((a: any) =>
      a && a._isAnimateBuilder ? a.build() : a);
    for (const a of anims) a._enterScene?.(this);
    for (const a of anims) {
      if (a.suspendMobjectUpdating !== false) a.mobject?.suspendUpdating?.();
      a.begin();
      for (const m of a.getMobjectsToIntroduce?.() ?? []) this.add(m);
    }

    // 0 frames ("grid" rounding, a move shorter than the time to the next
    // frame): one pass that lands the camera and draws nothing.
    const frames = this._segmentFrames(runTime);
    const nFrames = Math.max(1, frames);
    const dt = runTime / nFrames;
    for (let f = 1; f <= nFrames; f++) {
      const a = rateFunc(f / nFrames);
      cam.phi = start.phi + (target.phi - start.phi) * a;
      cam.theta = start.theta + (target.theta - start.theta) * a;
      cam.gamma = start.gamma + (target.gamma - start.gamma) * a;
      cam.zoom = start.zoom + (target.zoom - start.zoom) * a;
      cam.focalDistance = start.focalDistance + (target.focalDistance - start.focalDistance) * a;
      cam.frameCenter = [
        start.frameCenter[0] + (target.frameCenter[0] - start.frameCenter[0]) * a,
        start.frameCenter[1] + (target.frameCenter[1] - start.frameCenter[1]) * a,
        start.frameCenter[2] + (target.frameCenter[2] - start.frameCenter[2]) * a,
      ];
      for (const anim of anims) {
        const localAlpha = anim.runTime === 0 ? 1 : Math.max(0, Math.min(1, (f / nFrames * runTime) / anim.runTime));
        anim.interpolate(localAlpha);
      }
      this.updateMobjects(dt);
      this.time += dt;
      if (frames > 0) await this.emitFrame();
    }

    for (const anim of anims) {
      anim.finish?.();
      if (anim.suspendMobjectUpdating !== false) anim.mobject?.resumeUpdating?.();
      for (const m of anim.getMobjectsToIntroduce?.() ?? []) this.add(m);
      for (const m of anim.getMobjectsToRemove?.() ?? []) this.remove(m);
      if (anim.introduced && !activeSwap(anim)?.own) this.add(anim.introduced);
    }
    return this;
  }

  /** @internal What scene.saveState() keeps of the scene besides its camera. */
  _stateFields(): Record<string, unknown> {
    const { _ambientOn, _ambientRate, _ambientField, _illusionOn, _illusionRate, _illusionTime, _illusionOriginPhi, _illusionOriginTheta } = this;
    return { _ambientOn, _ambientRate, _ambientField, _illusionOn, _illusionRate, _illusionTime, _illusionOriginPhi, _illusionOriginTheta };
  }

  beginAmbientCameraRotation({ rate = 0.02, about = "theta" }: { rate?: number; about?: string } = {}): this {
    this._ambientOn = true;
    this._ambientRate = rate;
    // Only phi/theta/gamma are meaningful axes to spin about.
    this._ambientField = (about === "phi" || about === "gamma") ? about : "theta";
    return this;
  }

  stopAmbientCameraRotation(): this {
    this._ambientOn = false;
    return this;
  }

  // Oscillate phi/theta in a small Lissajous figure each frame, producing a
  // subtle "3D illusion" wobble (matches manim's begin_3dillusion_camera_rotation).
  begin3dillusionCameraRotation({ rate = 1, originPhi, originTheta }: { rate?: number; originPhi?: number; originTheta?: number } = {}): this {
    this._illusionOn = true;
    this._illusionRate = rate;
    this._illusionTime = 0;
    this._illusionOriginPhi = originPhi ?? this.camera.phi;
    this._illusionOriginTheta = originTheta ?? this.camera.theta;
    return this;
  }

  stop3dillusionCameraRotation(): this {
    this._illusionOn = false;
    return this;
  }

  updateMobjects(dt: number): void {
    if (this._ambientOn) (this.camera as any)[this._ambientField] += this._ambientRate * dt;
    if (this._illusionOn) {
      this._illusionTime += dt * this._illusionRate;
      const t = this._illusionTime;
      // Small Lissajous oscillation about the origin angles (manim uses ~0.3 rad).
      const amp = 0.3;
      this.camera.phi = this._illusionOriginPhi + amp * Math.sin(t) * Math.sin(t);
      this.camera.theta = this._illusionOriginTheta + amp * Math.sin(2 * t) * 0.5;
    }
    super.updateMobjects(dt);
  }

  // --- Fixed-in-frame / fixed-orientation mobjects -----------------------
  // Fixed-in-frame: drawn in screen space (HUD/titles), ignoring the 3D camera.
  addFixedInFrameMobjects(...mobs: any[]): this {
    for (const m of mobs) { m._fixedInFrame = true; this.add(m); }
    return this;
  }
  removeFixedInFrameMobjects(...mobs: any[]): this {
    for (const m of mobs) m._fixedInFrame = false;
    return this;
  }
  // Fixed-orientation: positioned in 3D but drawn un-rotated (billboards). A
  // group, such as a formula, is placed as one, by its centre.
  addFixedOrientationMobjects(...mobs: any[]): this {
    for (const m of mobs) { m._fixedOrientation = true; this.add(m); }
    return this;
  }
  removeFixedOrientationMobjects(...mobs: any[]): this {
    for (const mob of mobs) for (const m of mob.getFamily()) m._fixedOrientation = false; // fixOrientation() flags the family
    return this;
  }

  // --- Light --------------------------------------------------------------
  // Move the light source and re-shade every surface in the scene.
  moveLight(pos: number[]): this {
    return this.setCameraLight(pos);
  }

  /** manim parity: `self.renderer.camera.light_source.move_to(p)` — a
   *  mobject-shaped proxy over setCameraLight, so ports keep their shape:
   *  `scene.lightSource.moveTo([0, 0, -3])`. */
  get lightSource(): { moveTo: (pos: number[]) => void; getCenter: () => number[] } {
    return {
      moveTo: (pos: number[]) => { this.setCameraLight(pos); },
      getCenter: () => [...(this.camera.lightSource ?? [0, 0, 5])],
    };
  }
  setCameraLight(pos: number[]): this {
    this.camera.lightSource = [pos[0], pos[1], pos[2]];
    const dir = this.camera.getLightDirection();
    const reshade = (m: any) => {
      if (typeof m.applyShading === "function") {
        m.applyShading(dir);
        if (typeof m.applySmoothShading === "function" && m.smooth) m.applySmoothShading(dir);
      }
      for (const s of m.submobjects ?? []) reshade(s);
    };
    for (const m of this.mobjects) reshade(m);
    return this;
  }

  // Optional painter's-depth sorting: order top-level mobjects so nearer ones
  // draw last. Robust to mobjects without points.
  enableDepthSorting(on = true): this {
    this._depthSort = on;
    return this;
  }

  private _sortByDepth(): void {
    if (!this._depthSort) return;
    for (const m of this.mobjects) {
      try {
        m.zIndex = this.camera.projectionDepth(m.getCenter());
      } catch { /* ignore mobjects without a center */ }
    }
  }

  async emitFrame(): Promise<void> {
    this._sortByDepth();
    return super.emitFrame();
  }

  /** @internal */
  hashAnimations(anims: any[], kind: string, print?: Fingerprinter): string {
    // The zIndex a drawn frame leaves behind is in the key, so set it here too:
    // a skipped segment before this one did not draw.
    this._sortByDepth();
    return super.hashAnimations(anims, kind, print);
  }

  /** @internal */
  protected _stateFingerprint(): string {
    return JSON.stringify([
      this._ambientOn && [this._ambientField, this._ambientRate],
      this._illusionOn && [this._illusionRate, this._illusionTime, this._illusionOriginPhi, this._illusionOriginTheta],
      this._depthSort,
    ]);
  }
}

/** Options of {@link SpecialThreeDScene}. Each replaces the default for the keys it has. */
export interface SpecialThreeDSceneConfig extends SceneConfig {
  threeDAxesConfig?: ThreeDAxesConfig;
  sphereConfig?: SphereConfig;
  defaultAngledCameraPosition?: CameraOrientation;
}

/**
 * `SpecialThreeDScene` of Manim CE 0.19.0 (CE's main branch no longer has it): a {@link ThreeDScene} with a default camera position
 * and with settings for axes and spheres. A subclass can change them by setting
 * the fields, for example `sphereConfig = { radius: 1 }`.
 *
 * Not taken from CE: `cut_axes_at_radius`, which cuts the axes in pieces for
 * its painter's algorithm, and `low_quality_config`.
 */
export class SpecialThreeDScene extends ThreeDScene {
  /** For {@link getAxes}: thin axes with longer ticks at 0, 1 and 2. */
  threeDAxesConfig: ThreeDAxesConfig;
  /** For {@link getSphere}: radius 2 and a resolution of 24 by 48. */
  sphereConfig: SphereConfig;
  /** 70 degrees from the z-axis, theta -110 degrees. */
  defaultAngledCameraPosition: CameraOrientation;

  constructor(config: SpecialThreeDSceneConfig = {}) {
    super(config);
    this.threeDAxesConfig = { axisConfig: { strokeWidth: 2, numbersWithElongatedTicks: [0, 1, 2] }, ...config.threeDAxesConfig };
    this.sphereConfig = { radius: 2, resolution: [24, 48], ...config.sphereConfig };
    this.defaultAngledCameraPosition = { phi: 70 * V.DEGREES, theta: -110 * V.DEGREES, ...config.defaultAngledCameraPosition };
  }

  /** CE `get_axes()`: a `ThreeDAxes` with `threeDAxesConfig`. It is not added to the scene. */
  getAxes(): ThreeDAxes {
    return new ThreeDAxes(this.threeDAxesConfig);
  }

  /** CE `get_sphere(**kwargs)`: a `Sphere` with `sphereConfig`, and `config` over it. It is not added to the scene. */
  getSphere(config: SphereConfig = {}): Sphere {
    return new Sphere({ ...this.sphereConfig, ...config });
  }

  /** CE `get_default_camera_position()`: a copy of `defaultAngledCameraPosition`, in the form `moveCamera()` takes. */
  getDefaultCameraPosition(): CameraOrientation {
    return { ...this.defaultAngledCameraPosition };
  }

  /** CE `set_camera_to_default_position()`: at once; use `moveCamera(this.getDefaultCameraPosition())` to go there. */
  setCameraToDefaultPosition(): this {
    return this.setCameraOrientation(this.defaultAngledCameraPosition);
  }
}

// A real 3D axes: three NumberLine axes (x, y in-plane; z along world-Z). The
// z-axis carries points with a real z-component, so the camera projects it. A
// coordsToPoint/c2p and pointToCoords/p2c map data coords <-> world 3D points.
export interface ThreeDAxesConfig {
  xRange?: number[];
  yRange?: number[];
  zRange?: number[];
  xLength?: number;
  yLength?: number;
  zLength?: number;
  axisColors?: string[];
  axisConfig?: NumberLineConfig;
  /** Per-axis overrides applied on top of `axisConfig`, same merge order as 2D Axes's identically-named config fields (ecmanim#38). */
  xAxisConfig?: NumberLineConfig;
  yAxisConfig?: NumberLineConfig;
  zAxisConfig?: NumberLineConfig;
  /**
   * CE `z_normal`: turn the ticks of the z-axis about the axis, to the angle of
   * this direction. `[0, -1, 0]`, CE's default, lays them along x, to be seen
   * from the front; without it they lie along y.
   */
  zNormal?: number[];
  [key: string]: any;
}

export class ThreeDAxes extends VGroup {
  xRange: number[];
  yRange: number[];
  zRange: number[];
  xLength: number;
  yLength: number;
  zLength: number;
  xAxis: NumberLine;
  yAxis: NumberLine;
  zAxis: NumberLine;
  // World-space unit sizes along each axis (world units per data unit).
  _xUnit: number;
  _yUnit: number;
  _zUnit: number;

  constructor(config: ThreeDAxesConfig = {}) {
    super();
    this.xRange = config.xRange ?? [-4, 4, 1];
    this.yRange = config.yRange ?? [-4, 4, 1];
    this.zRange = config.zRange ?? [-4, 4, 1];
    this.xLength = config.xLength ?? (this.xRange[1] - this.xRange[0]);
    this.yLength = config.yLength ?? (this.yRange[1] - this.yRange[0]);
    this.zLength = config.zLength ?? (this.zRange[1] - this.zRange[0]);
    const colors = config.axisColors ?? ["#FC6255", "#83C167", "#58C4DD"]; // x=red, y=green, z=blue
    const axisConfig = config.axisConfig ?? {};

    // Build three horizontal NumberLines then rotate y and z into place. Each
    // line's data value 0 sits at its center; we shift so the origin crosses at
    // the world origin.
    this.xAxis = new NumberLine({ ...axisConfig, xRange: this.xRange, length: this.xLength, color: colors[0], ...(config.xAxisConfig ?? {}), rotation: 0 });
    this.yAxis = new NumberLine({ ...axisConfig, xRange: this.yRange, length: this.yLength, color: colors[1], ...(config.yAxisConfig ?? {}), rotation: 0 });
    this.zAxis = new NumberLine({ ...axisConfig, xRange: this.zRange, length: this.zLength, color: colors[2], ...(config.zAxisConfig ?? {}), rotation: 0 });

    this._xUnit = this.xAxis.getUnitSize();
    this._yUnit = this.yAxis.getUnitSize();
    this._zUnit = this.zAxis.getUnitSize();

    // y-axis: rotate +90deg about Z (world +y is up in-plane).
    this.yAxis.rotate(Math.PI / 2, { axis: V.OUT, aboutPoint: V.ORIGIN });
    // z-axis: rotate +90deg about -Y so its local +x maps to world +z.
    this.zAxis.rotate(Math.PI / 2, { axis: [0, -1, 0], aboutPoint: V.ORIGIN });

    if (config.zNormal) this.zAxis.rotate(V.angleOf(config.zNormal), { axis: V.OUT, aboutPoint: V.ORIGIN });

    // Shift each axis so its crossing REFERENCE sits at the world origin --
    // not unconditionally data-value 0 (issue #31: when a range doesn't
    // include 0, e.g. xRange: [1.1, 3.4], 0's mapped position sits off that
    // axis's own rendered segment, so the three axes never actually meet).
    // Mirrors the 2D Axes class's _xRef()/_yRef() fallback (also corrected
    // by this same fix -- see coordinate_systems.ts).
    this.xAxis.shift(V.neg(this._axisPointRaw(this.xAxis, this._xRef(), X_AXIS)));
    this.yAxis.shift(V.neg(this._axisPointRaw(this.yAxis, this._yRef(), [0, 1, 0])));
    this.zAxis.shift(V.neg(this._axisPointRaw(this.zAxis, this._zRef(), Z_AXIS)));

    // The y-axis/z-axis NumberLines' OWN _addNumbers() (triggered inside
    // their constructors above if includeNumbers was set) ran BEFORE the
    // rotate() calls above: each label sits at a LOCAL offset assuming a
    // horizontal line ("below the tick"). After the 90-degree rotation that
    // offset is now rotated right along with it -- sideways/edge-on
    // relative to the camera, effectively illegible (ecmanim#38). Same bug
    // 2D Axes had (see coordinate_systems.ts's identical discard-and-rebuild
    // right after its own yAxis.rotate()) -- discard the mispositioned
    // labels here; they get rebuilt below in world space via coordsToPoint,
    // unrotated (matching the x-axis's own labels, which are never rotated
    // and were never buggy).
    if (this.yAxis.includeNumbers && this.yAxis.numbers) {
      this.yAxis.remove(this.yAxis.numbers);
      this.yAxis.numbers = undefined as any;
    }
    if (this.zAxis.includeNumbers && this.zAxis.numbers) {
      this.zAxis.remove(this.zAxis.numbers);
      this.zAxis.numbers = undefined as any;
    }

    this.add(this.xAxis, this.yAxis, this.zAxis);

    if (this.yAxis.includeNumbers && !this.yAxis.numbers) {
      this._buildAxisNumbers(this.yAxis, this.yRange, 1, [-0.3, 0, 0]);
    }
    if (this.zAxis.includeNumbers && !this.zAxis.numbers) {
      this._buildAxisNumbers(this.zAxis, this.zRange, 2, [-0.3, 0, 0]);
    }
  }

  /**
   * Build one axis's number labels in WORLD space via coordsToPoint --
   * correct regardless of that axis's post-construction rotation (mirrors
   * 2D Axes's `_buildYNumbers()`). `coordIndex` selects which of
   * coordsToPoint's (x, y, z) arguments `axis`'s own range varies;
   * `worldOffset` nudges the label beside its tick rather than on top of
   * the axis line, in WORLD space (unlike the buggy pre-rotation local
   * offset this replaces).
   */
  private _buildAxisNumbers(axis: NumberLine, range: number[], coordIndex: 0 | 1 | 2, worldOffset: number[]): VGroup {
    const numbers = new VGroup();
    for (const v of makeTickRange(range)) {
      // Skip the origin crossing -- it's already labeled (or deliberately
      // unlabeled) by whichever axis owns 0 on its own line; every axis
      // recomputing its own 0 label would stack multiple labels at the
      // shared origin. Mirrors 2D Axes's `_buildYNumbers()`.
      if (Math.abs(v) < 1e-9) continue;
      const coords: number[] = [0, 0, 0];
      coords[coordIndex] = v;
      const p = this.coordsToPoint(coords[0], coords[1], coords[2]);
      const label = axis._label(axis._formatNumber(v), {
        fontSize: axis.fontSize,
        color: axis.color,
        point: [p[0] + worldOffset[0], p[1] + worldOffset[1], p[2] + worldOffset[2]],
      });
      numbers.add(label);
    }
    axis.numbers = numbers;
    axis.add(numbers);
    return numbers;
  }

  // Data value used as each axis's crossing reference: 0 when it's actually
  // within the axis's configured range, otherwise the axis minimum. See the
  // 2D Axes class's _xRef()/_yRef() for the identical rule and its own
  // history (this check used to test `Number.isFinite(functionOf(0))`,
  // which only catches a true log-scale axis, not a plain linear range that
  // simply doesn't straddle 0).
  _xRef(): number { return this.xAxis.xMin <= 0 && 0 <= this.xAxis.xMax ? 0 : this.xAxis.xMin; }
  _yRef(): number { return this.yAxis.xMin <= 0 && 0 <= this.yAxis.xMax ? 0 : this.yAxis.xMin; }
  _zRef(): number { return this.zAxis.xMin <= 0 && 0 <= this.zAxis.xMax ? 0 : this.zAxis.xMin; }

  // World point of data value `v` along a rotated axis whose positive direction
  // is `dir` (its NumberLine measures along its own local x before rotation).
  _axisPointRaw(axis: NumberLine, v: number, dir: number[]): number[] {
    const s = axis.scaling.functionOf(v);
    const local = axis._leftX + (s - axis._sMin) * axis.unit;
    return [dir[0] * local, dir[1] * local, dir[2] * local];
  }

  // Data (x,y,z) -> world 3D point. Displacement from each axis's own
  // reference (see _xRef()/_yRef()/_zRef()), summed onto the shared origin --
  // same "reference, not hardcoded 0" fix as the constructor's shift above.
  coordsToPoint(x: number, y = 0, z = 0): number[] {
    const sx = this.xAxis.scaling.functionOf(x) - this.xAxis.scaling.functionOf(this._xRef());
    const sy = this.yAxis.scaling.functionOf(y) - this.yAxis.scaling.functionOf(this._yRef());
    const sz = this.zAxis.scaling.functionOf(z) - this.zAxis.scaling.functionOf(this._zRef());
    return [sx * this._xUnit, sy * this._yUnit, sz * this._zUnit];
  }
  c2p(x: number, y = 0, z = 0): number[] { return this.coordsToPoint(x, y, z); }

  // World 3D point -> data (x,y,z).
  pointToCoords(p: number[]): number[] {
    const invX = this.xAxis.scaling.inverseFunctionOf(p[0] / this._xUnit + this.xAxis.scaling.functionOf(this._xRef()));
    const invY = this.yAxis.scaling.inverseFunctionOf(p[1] / this._yUnit + this.yAxis.scaling.functionOf(this._yRef()));
    const invZ = this.zAxis.scaling.inverseFunctionOf(p[2] / this._zUnit + this.zAxis.scaling.functionOf(this._zRef()));
    return [invX, invY, invZ];
  }
  p2c(p: number[]): number[] { return this.pointToCoords(p); }

  getAxis(index: number): NumberLine {
    return [this.xAxis, this.yAxis, this.zAxis][index];
  }
  getXAxis(): NumberLine { return this.xAxis; }
  getYAxis(): NumberLine { return this.yAxis; }
  getZAxis(): NumberLine { return this.zAxis; }

  getOrigin(): number[] { return this.coordsToPoint(0, 0, 0); }

  /**
   * A curve in space, in these axes' coordinates: `fn(t)` returns `[x, y, z]`.
   * As on the 2D `Axes`, `tRange` is `[min, max, step]` with 0 to a full turn
   * as its default, and values that are not finite are left out.
   */
  plotParametricCurve(fn: (t: number) => number[], { tRange = [0, 2 * Math.PI, 0.02], color = "#FFFF00" }: { tRange?: number[]; color?: ColorLike } = {}): VMobject {
    const [start, stop, step = (stop - start) / 200] = tRange;
    if (!(step > 0) || !Number.isFinite(stop - start)) throw new RangeError(`plotParametricCurve: tRange must be [min, max, step > 0], got ${JSON.stringify(tRange)}`);
    const corners: number[][] = [];
    // A last step that is shorter than the others still ends at `stop`, as in CE.
    for (let i = 0, n = Math.ceil((stop - start) / step - 1e-6); i <= n; i++) {
      const [x, y, z = 0] = fn(i < n ? start + i * step : stop);
      if (Number.isFinite(x + y + z)) corners.push(this.coordsToPoint(x, y, z));
    }
    const graph = new VMobject({ strokeColor: color, color });
    graph.setPointsAsCorners(corners);
    graph.fillOpacity = 0;
    (graph as any).underlyingParametric = fn;
    return graph;
  }

  /**
   * CE `plot(function, x_range)`: the graph y = `fn(x)`, in the xy-plane of
   * these axes. `xRange` is `[min, max, step]`; by default the x range in 200
   * steps. For z = f(x, y) see {@link ThreeDAxes.plotSurface}.
   */
  plot(fn: (x: number) => number, { xRange = this.xRange.slice(0, 2), color }: { xRange?: number[]; color?: ColorLike } = {}): VMobject {
    const graph: any = this.plotParametricCurve((x) => [x, fn(x), 0], { tRange: xRange, color });
    delete graph.underlyingParametric;
    // What `plot` of the 2D `Axes` leaves on its curve.
    graph.underlyingFunction = fn;
    graph.tMin = graph.t_min = xRange[0];
    graph.tMax = graph.t_max = xRange[1];
    return graph;
  }

  /** CE `input_to_graph_point(x, graph)`: the point of a graph of {@link ThreeDAxes.plot} at `x`. Also `i2gp`. */
  inputToGraphPoint(x: number, graph: any): number[] {
    const fn = typeof graph === "function" ? graph : graph?.underlyingFunction;
    if (typeof fn !== "function") throw new Error("graph has no underlyingFunction");
    return this.coordsToPoint(x, fn(x), 0);
  }
  i2gp(x: number, graph: any): number[] { return this.inputToGraphPoint(x, graph); }

  /**
   * CE `plot_surface(function, u_range, v_range, colorscale, colorscale_axis=2)`:
   * the surface z = `func(x, y)` in these axes' coordinates. `uRange` and
   * `vRange` are the x and y ranges and default to the axes' own. `colorscale`
   * (a list of colours, or of `[colour, value]` pairs) colours the faces by
   * their data coordinate on `colorscaleAxis` (0 x, 1 y, 2 z), as
   * `Surface.setFillByValue` does. Other options go to `Surface`.
   */
  plotSurface(
    func: (x: number, y: number) => number,
    config: SurfaceConfig & {
      colorscale?: Array<ColorLike | [ColorLike, number]> | null;
      colorscaleAxis?: number;
    } = {},
  ): Surface {
    const { colorscale, colorscaleAxis = 2, uRange, vRange, ...surfaceConfig } = config;
    const surface = new Surface((u, v) => this.coordsToPoint(u, v, func(u, v)), {
      ...surfaceConfig,
      uRange: uRange ?? [this.xRange[0], this.xRange[1]],
      vRange: vRange ?? [this.yRange[0], this.yRange[1]],
    });
    if (colorscale) surface.setFillByValue({ axes: this, colorscale, axis: colorscaleAxis });
    return surface;
  }

  /**
   * Labels for the three axes. A string becomes `MathTex` (white by default),
   * as on the 2D `Axes`, just past the positive end of its axis; the string is
   * also on the label's `label` property. A mobject is used as it is, centred
   * on the axis end. The labels lie in the xy-plane: use
   * `addFixedOrientationMobjects` to keep them facing the camera.
   */
  getAxisLabels(xLabel: any = "x", yLabel: any = "y", zLabel: any = "z"): VGroup {
    return new VGroup(this._endLabel(xLabel, 0), this._endLabel(yLabel, 1), this.getZAxisLabel(zLabel));
  }

  /** CE `get_z_axis_label`: the z label of {@link ThreeDAxes.getAxisLabels} alone. */
  getZAxisLabel(label: any = "z"): VMobject {
    return this._endLabel(label, 2);
  }

  /** Build the labels with {@link ThreeDAxes.getAxisLabels}, add them to the axes and return them. */
  addAxisLabels(xLabel: any = "x", yLabel: any = "y", zLabel: any = "z"): VGroup {
    const labels = this.getAxisLabels(xLabel, yLabel, zLabel);
    this.add(labels);
    return labels;
  }

  private _endLabel(label: any, index: 0 | 1 | 2): VMobject {
    const data = [0, 0, 0];
    data[index] = [this.xRange, this.yRange, this.zRange][index][1];
    const at = this.coordsToPoint(data[0], data[1], data[2]);
    if (label && typeof label === "object" && label.points) {
      label.moveTo?.(at);
      return label as VMobject;
    }
    const mob = makeAxesLabel(label, "#FFFFFF");
    (mob as any).label = String(label);
    // Clear of the axis line: half the label's extent along the axis, plus a gap.
    // (The label is flat, so along z that extent is its height once it faces the camera.)
    const extent = index === 0 ? mob.getWidth() : mob.getHeight();
    const dir = [0, 0, 0];
    dir[index] = 1;
    mob.moveTo(V.add(at, V.scale(dir, extent / 2 + 0.2)));
    return mob;
  }
}
