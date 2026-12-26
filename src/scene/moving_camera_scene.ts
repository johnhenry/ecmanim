// A scene whose camera viewport is driven by an animatable "frame" mobject.
// Mirrors ManimCommunity's manim/scene/moving_camera_scene.py (paired with the
// MovingCamera in manim/camera/moving_camera.py). Because the renderer's Camera
// exposes `frame` + preRender(), animating this frame (scale/moveTo) pans and
// zooms the view: `scene.play(scene.camera.frame.animate.scale(0.5).moveTo(p))`.

import { numberOptions } from "../core/number_arg.ts";
import { Scene } from "./Scene.ts";
import type { SceneConfig } from "./Scene.ts";
import { Rectangle } from "../mobject/geometry.ts";
import type { Camera } from "../renderer/CanvasRenderer.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import * as V from "../core/math/vector.ts";
import { ApplyMethod, Animation } from "../animation/Animation.ts";
import type { AnimationConfig } from "../animation/Animation.ts";
import { CameraShake } from "../camera/camera_effects.ts";
import type { CameraShakeConfig } from "../camera/camera_effects.ts";
import { CameraFollow, bakeCameraMotion } from "../camera/camera_follow.ts";
import type { CameraFollowConfig, CameraFollowTarget } from "../camera/camera_follow.ts";

/**
 * A named camera viewpoint (center/width/height/zoom), recalled via
 * `goToCameraStop()`. `zoom` here is a scale factor applied to the frame's
 * OWN width/height (`frame.animate.scale(1/zoom)`) — a DIFFERENT concept
 * from the interactive camera's `camera.zoom` multiplier
 * (`src/studio/interactive.ts`), which instead scales the projection at
 * render time without touching the frame mobject's own geometry. Don't
 * conflate the two.
 */
export interface CameraStop {
  center?: number[];
  width?: number;
  height?: number;
  zoom?: number;
}

/**
 * A Rectangle sized to (a fraction of) the camera frame, invisible by default.
 * Handy for masking / marking a region of the screen. The `frame` is optional;
 * when omitted, it falls back to the default manim frame dimensions.
 */
export class ScreenRectangle extends Rectangle {
  constructor(
    config: {
      aspectRatio?: number;
      height?: number;
      width?: number;
      strokeWidth?: number;
      fillOpacity?: number;
      [key: string]: any;
    } = {},
  ) {
    const aspectRatio = config.aspectRatio ?? 16 / 9;
    const height = config.height ?? 4;
    const width = config.width ?? height * aspectRatio;
    super({ ...config, width, height });
    // Invisible by default (a region marker), like manim's ScreenRectangle.
    this.strokeWidth = config.strokeWidth ?? 0;
    this.fillOpacity = config.fillOpacity ?? 0;
  }
}

/** A ScreenRectangle sized to the full default manim frame (14.222 x 8). */
export class FullScreenRectangle extends ScreenRectangle {
  constructor(config: { [key: string]: any } = {}) {
    super({ height: 8, width: 14.222222222222221, ...config });
  }
}

// Camera-viewport params derivable from (and rebuildable into) the frame
// Rectangle's corner geometry.
interface FrameParams {
  center: number[];
  width: number;
  height: number;
  roll: number;
}

// Read the current viewport params off the frame rect's corners (the same
// derivation the renderer's preRender() uses).
function readFrameParams(frame: Rectangle): FrameParams {
  const sp = frame.getSubpaths()[0] ?? [];
  const center = frame.getCenter();
  if (sp.length < 13) {
    return { center, width: frame.getWidth(), height: frame.getHeight(), roll: 0 };
  }
  const c0 = sp[0], c1 = sp[3], c2 = sp[6];
  let roll = Math.atan2(c1[1] - c0[1], c1[0] - c0[0]) - Math.PI;
  roll = ((roll % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (roll > Math.PI) roll -= 2 * Math.PI;
  return {
    center,
    width: Math.hypot(c1[0] - c0[0], c1[1] - c0[1]),
    height: Math.hypot(c2[0] - c1[0], c2[1] - c1[1]),
    roll,
  };
}

/**
 * Tween the camera frame PARAMETRICALLY (center/width/height/roll) instead
 * of point-lerping it: a straight lerp between two rotations collapses the
 * rect through its center midway (a 180-degree roll momentarily has
 * frameWidth 0 and the view degenerates). Each tick rebuilds the rect from
 * the interpolated params, so the viewport stays a proper rectangle all
 * the way through.
 */
export class CameraFrameTween extends Animation {
  private target: Partial<FrameParams>;
  private from!: FrameParams;
  /** "linear" (default) lerps params; "zoom" follows the van Wijk-Nuij
   *  optimal pan-and-zoom path (d3.interpolateZoom): the camera zooms OUT
   *  over long pans so perceived velocity stays constant — the difference
   *  is dramatic on deep dives like zoomable circle packing. */
  private path: "linear" | "zoom";
  private _zoom?: (alpha: number) => { cx: number; cy: number; w: number };

  constructor(
    frame: Rectangle,
    target: Partial<FrameParams>,
    config: AnimationConfig & { path?: "linear" | "zoom" } = {},
  ) {
    numberOptions("CameraFrameTween", target, "width", "height", "roll");
    const { path, ...animConfig } = config;
    super(frame, animConfig);
    this.target = target;
    this.path = path ?? "linear";
  }

  begin(): this {
    this.from = readFrameParams(this.mobject);
    if (this.path === "zoom") {
      const f = this.from;
      const t = { ...f, ...this.target };
      // hashExtra: `from` and `target` are in the cache key already.
      this._zoom = Object.assign(vanWijkZoom(
        [f.center[0], f.center[1], f.width],
        [t.center[0], t.center[1], t.width],
      ), { hashExtra: () => "zoom" });
    }
    return super.begin();
  }

  interpolateMobject(alpha: number): void {
    const f = this.from;
    const t = { ...f, ...this.target };
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    let w: number, cx: number, cy: number, h: number;
    if (this._zoom) {
      const z = this._zoom(alpha);
      w = z.w; cx = z.cx; cy = z.cy;
      // Preserve the aspect ratio through the zoom path.
      h = w * (lerp(f.height, t.height) / lerp(f.width, t.width));
    } else {
      w = lerp(f.width, t.width);
      h = lerp(f.height, t.height);
      cx = lerp(f.center[0], t.center[0]);
      cy = lerp(f.center[1], t.center[1]);
    }
    const roll = lerp(f.roll, t.roll);
    const rect = new Rectangle({ width: w, height: h, strokeWidth: 0, fillOpacity: 0 });
    if (roll !== 0) rect.rotate(roll);
    rect.moveTo([cx, cy, f.center[2] ?? 0]);
    this.mobject.points = rect.points;
  }
}

// van Wijk & Nuij "Smooth and efficient zooming and panning" (the exact
// math behind d3.interpolateZoom), rho = sqrt(2). Input/output views are
// [centerX, centerY, width].
function vanWijkZoom(
  a: [number, number, number],
  b: [number, number, number],
): (t: number) => { cx: number; cy: number; w: number } {
  const rho = Math.SQRT2;
  const rho2 = 2, rho4 = 4;
  const [ux0, uy0, w0] = a;
  const [ux1, uy1, w1] = b;
  const dx = ux1 - ux0, dy = uy1 - uy0;
  const d2 = dx * dx + dy * dy;

  if (d2 < 1e-12) {
    // Pure zoom: exponential width.
    const S = Math.abs(Math.log(w1 / w0)) / rho;
    return (t: number) => ({
      cx: ux0, cy: uy0,
      w: w0 * Math.exp(rho * (S === 0 ? 0 : t * S) * Math.sign(Math.log(w1 / w0))),
    });
  }

  const d1 = Math.sqrt(d2);
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;

  return (t: number) => {
    const s = t * S;
    const coshr0 = Math.cosh(r0), sinhr0 = Math.sinh(r0), tanhr0 = Math.tanh(r0);
    const u = (w0 / (rho2 * d1)) * (coshr0 * Math.tanh(rho * s + r0) - sinhr0);
    return {
      cx: ux0 + u * dx,
      cy: uy0 + u * dy,
      w: (w0 * coshr0) / Math.cosh(rho * s + r0),
    };
    void tanhr0;
  };
}

/**
 * A scene whose camera has an animatable `frame` mobject. The frame is a
 * Rectangle matching the current viewport (frameWidth x frameHeight centered at
 * frameCenter). play()ing an animation on it moves its points; the renderer's
 * preRender() then syncs the viewport to those points each frame.
 */
export class MovingCameraScene extends Scene {
  constructor(config: SceneConfig = {}) {
    super(config);
    this.setupFrame();
  }

  // Create `this.camera.frame` (idempotent). Reads the current camera geometry
  // so it matches whatever resolution/frame the backend configured.
  setupFrame(): void {
    const cam = this.camera as Camera | null;
    if (!cam) return;
    if (cam.frame) return;
    const frame = new Rectangle({
      width: cam.frameWidth,
      height: cam.frameHeight,
      strokeWidth: 0,
      fillOpacity: 0,
    });
    frame.moveTo(V.clone(cam.frameCenter));
    // Marks the frame as a rotatable camera rect: the renderer's preRender()
    // derives frameWidth/frameHeight/rotation from its corner anchors (so
    // `frame.animate.rotate(a)` rolls the camera) instead of the rotation-
    // blind axis-aligned bounding box.
    (frame as any).__isCameraFrameRect = true;
    cam.frame = frame;
    this._initialFrameState = {
      center: V.clone(cam.frameCenter),
      width: cam.frameWidth,
      height: cam.frameHeight,
    };
  }

  private _initialFrameState?: { center: number[]; width: number; height: number };

  /**
   * Animate the camera to center on a mobject or point (Motion Canvas's
   * `camera().centerOn(node, dur)`). Pure frame movement -- zoom/rotation
   * are untouched.
   */
  async centerOn(target: Mobject | number[], config: AnimationConfig = {}): Promise<this> {
    const point = Array.isArray(target) ? [...target] : target.getCenter();
    const frame = this.getFrame();
    const anim = new ApplyMethod(frame, function (this: any): void {
      this.moveTo(point);
    });
    if (config.runTime != null) anim.runTime = config.runTime;
    if (config.rateFunc != null) anim.setRateFunc(config.rateFunc);
    await this.play(anim);
    return this;
  }

  /**
   * Animate the camera roll by `angle` radians (Motion Canvas's
   * `camera().rotation(deg, dur)`, additive). Sugar over rotating the frame
   * mobject; preRender() picks the roll up from its corners.
   */
  async rotateCamera(angle: number, config: AnimationConfig = {}): Promise<this> {
    const frame = this.getFrame();
    const roll = readFrameParams(frame).roll + angle;
    const anim = new CameraFrameTween(frame, { roll });
    if (config.runTime != null) anim.runTime = config.runTime;
    if (config.rateFunc != null) anim.setRateFunc(config.rateFunc);
    await this.play(anim);
    return this;
  }

  /**
   * Animate the camera back to its initial viewport (Motion Canvas's
   * `camera().reset(dur)`): center, size, and zero roll as they were when
   * the frame was created.
   */
  async resetCamera(config: AnimationConfig = {}): Promise<this> {
    const init = this._initialFrameState;
    const frame = this.getFrame();
    if (!init) return this;
    const anim = new CameraFrameTween(frame, {
      center: [...init.center], width: init.width, height: init.height, roll: 0,
    });
    if (config.runTime != null) anim.runTime = config.runTime;
    if (config.rateFunc != null) anim.setRateFunc(config.rateFunc);
    await this.play(anim);
    return this;
  }

  /** The camera's frame mobject (creating it if the camera was set late). */
  getFrame(): Rectangle {
    this.setupFrame();
    return (this.camera as Camera).frame as Rectangle;
  }

  /**
   * Shake the camera for `duration` seconds starting now (sugar over
   * `camera.addEffect(new CameraShake(...), {start: this.time, ...})`). The
   * shake rides on top of any frame animation / followCamera() and never
   * touches the frame mobject. Returns `this` (does not advance time).
   */
  shakeCamera(config: CameraShakeConfig & { duration?: number; fadeIn?: number; fadeOut?: number } = {}): this {
    const { duration = 0.5, fadeIn = 0, fadeOut = Math.min(0.25, duration / 2), ...shake } = config;
    this.camera?.addEffect(new CameraShake({ decay: 0, ...shake }), { start: this.time, duration, fadeIn, fadeOut });
    return this;
  }

  private _followUpdaters: Array<(m: any, dt: number) => void> = [];

  // The camera frame is not a scene mobject, so Scene.updateMobjects() never
  // ticks its updaters; drive them here (only when followCamera() added any).
  // update() honours updatingSuspended, which play() sets while a frame
  // animation runs -- that is how an explicit frame.animate wins.
  updateMobjects(dt: number): void {
    super.updateMobjects(dt);
    if (this._followUpdaters.length) (this.camera?.frame as any)?.update?.(dt);
  }

  /**
   * Make the camera frame follow `target` for an explicit window
   * `[now, now + duration]`. The follower (dead zone, look-ahead, smoothing,
   * optional auto-zoom -- see CameraFollow) is BAKED at a fixed dt into a
   * keyframe track at call time and sampled by absolute scene time, so the
   * result is seek/parallel safe. `target` must be a function of time since
   * this call (`(t) => point | {center, width, height}`).
   *
   * The frame is only driven inside the window and only while no animation
   * is playing on it: a `play(frame.animate...)` suspends the frame's
   * updaters, so an explicit frame animation always wins. Shake effects
   * ride on top. Returns `this`.
   */
  followCamera(
    target: CameraFollowTarget,
    config: Omit<CameraFollowConfig, "target"> & { duration: number; dt?: number },
  ): this {
    const { duration, dt, ...rest } = config;
    const frame = this.getFrame();
    const init = readFrameParams(frame);
    const track = bakeCameraMotion(new CameraFollow({ target, ...rest }), {
      duration, dt, center: init.center, height: init.height, aspect: init.width / init.height,
    });
    const t0 = this.time;
    const aspect = init.width / init.height;
    const updater = (m: any, step: number): void => {
      const t = this.time + step - t0;
      if (t < 0 || t > duration) return;
      const v = track.valueAt(t);
      const cur = readFrameParams(m);
      const rect = new Rectangle({ width: v[2] * aspect, height: v[2], strokeWidth: 0, fillOpacity: 0 });
      if (cur.roll !== 0) rect.rotate(cur.roll);
      rect.moveTo([v[0], v[1], cur.center[2] ?? 0]);
      m.points = rect.points;
    };
    (updater as any).hashExtra = () => `follow:${this.time - t0}:${duration}:${JSON.stringify(track.keyframes)}`;
    frame.addUpdater(updater);
    this._followUpdaters.push(updater);
    return this;
  }

  /** Detach every followCamera() driver, leaving the frame where it is. */
  stopFollowCamera(): this {
    const frame = this.getFrame();
    frame.updaters = frame.updaters.filter((u: any) => !this._followUpdaters.includes(u));
    this._followUpdaters = [];
    return this;
  }

  private _cameraStops = new Map<string, CameraStop>();

  /** Name a camera viewpoint, recallable later via `goToCameraStop(name)`. */
  defineCameraStop(name: string, stop: CameraStop): this {
    this._cameraStops.set(name, stop);
    return this;
  }

  /**
   * Animate the camera frame to a previously-defined stop. Pure sugar over
   * `camera.frame.animate.moveTo()/setWidth()/setHeight()` -- applied as a
   * SINGLE ApplyMethod (not one animation per field) so multiple fields
   * changing at once compose correctly instead of racing to overwrite the
   * same frame mobject's points each tick.
   */
  async goToCameraStop(name: string, config: AnimationConfig = {}): Promise<this> {
    const stop = this._cameraStops.get(name);
    if (!stop) throw new Error(`goToCameraStop: no camera stop named "${name}"`);
    const frame = this.getFrame();
    // Config fields are set directly on the built Animation rather than
    // passed into ApplyMethod's constructor -- its trailing-args config
    // detection only fires for objects marked `_animConfig` (never actually
    // set anywhere in this codebase), so a plain config object passed as a
    // constructor arg would silently be treated as an extra method argument
    // instead of runTime/rateFunc, same pattern transitions.ts's
    // buildTransition() already uses for exactly this reason.
    const anim = new ApplyMethod(frame, function (this: any): void {
      if (stop.center) this.moveTo(stop.center);
      // stretch=true: setWidth/setHeight default to aspect-preserving uniform
      // rescale, which would let a subsequent setHeight() undo the width just
      // set. A camera stop specifies width/height independently, so scale
      // each axis on its own.
      if (stop.width != null) this.setWidth(stop.width, true);
      if (stop.height != null) this.setHeight(stop.height, true);
      if (stop.zoom != null) this.scale(1 / stop.zoom);
    });
    if (config.runTime != null) anim.runTime = config.runTime;
    if (config.rateFunc != null) anim.setRateFunc(config.rateFunc);
    await this.play(anim);
    return this;
  }
}
