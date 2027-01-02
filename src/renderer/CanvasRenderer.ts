// Renders a scene's mobjects onto a Canvas-2D context. This module is
// isomorphic: the same code drives a browser <canvas> and a Node
// @napi-rs/canvas surface. It knows nothing about video or the DOM.

import { drawing, partsDrawn } from "../core/drawn_parts.ts";
import { backgroundAlpha } from "../core/background.ts";
import { partialBezier, bezier } from "../core/math/bezier.ts";
import { ZBuffer } from "./zbuffer.ts";
import { clipSegment, hasSolidLook, isCutAway, prepareNormals, solidTriangles, solidView, visiblePart } from "./solid_look.ts";
import type { SolidView } from "./solid_look.ts";
import { highlightPlaces } from "./fixed_with.ts";
import { Color } from "../core/color.ts";
import { radialGradientMatrix } from "../mobject/VMobject.ts";
import { splitEffects, effectsToCanvasFilter, effectPad, makeNoiseBytes } from "../core/effects.ts";
import { closesCorners, comesBack, dashInPixels, drawnMiterLimit, newDashBudget } from "../core/stroke_dash.ts";
import type { FrameEffect } from "../core/effects.ts";
import { evaluateCameraEffects, fingerprintCameraEffects, makeEffectEntry } from "../camera/camera_effects.ts";
import type { CameraEffectEntry, CameraEffectLike, CameraEffectOptions } from "../camera/camera_effects.ts";
import type { Vec3, Ctx2D, ColorLike } from "../core/types.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { work } from "../core/work.ts";
import { logMessage } from "../core/log.ts";

const to255 = (c: { r: number; g: number; b: number }): [number, number, number] => [
  Math.round(Math.max(0, Math.min(1, c.r)) * 255),
  Math.round(Math.max(0, Math.min(1, c.g)) * 255),
  Math.round(Math.max(0, Math.min(1, c.b)) * 255),
];

const parseHexColor = (str: ColorLike): [number, number, number] => to255(Color.parse(str));

// Average of a point list — a cheap face/mobject center for depth sorting.
function centroid(points: number[][]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const p of points) { x += p[0]; y += p[1]; z += p[2]; }
  const n = points.length || 1;
  return [x / n, y / n, z / n];
}

// A small SYNCHRONOUS offscreen-canvas factory for the static-subtree render
// cache below (the per-frame draw path can't await an async canvas backend
// mid-render). Works in the browser (OffscreenCanvas or a detached <canvas>
// element); returns null under Node with no browser globals, since
// @napi-rs/canvas can only be reached via an async import() -- caching
// gracefully no-ops there (drawVMobject() runs directly, same as always).
function makeSyncOffscreenCanvas(w: number, h: number): any {
  const G: any = globalThis as any;
  if (typeof G.OffscreenCanvas === "function") return new G.OffscreenCanvas(w, h);
  if (typeof G.document !== "undefined") {
    const c = G.document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

interface StaticCacheEntry {
  canvas: any;
  ctx: any;
  fingerprint: string;
  cameraFingerprint: string;
  w: number;
  h: number;
  /** What drawing it took of the frame's time for dashes. */
  dashCost: number;
}

export interface CameraConfig {
  pixelWidth?: number;
  pixelHeight?: number;
  frameHeight?: number;
  frameWidth?: number;
  frameCenter?: number[];
  background?: ColorLike;
  zoom?: number;
  [key: string]: any;
}

export class Camera {
  pixelWidth: number;
  pixelHeight: number;
  frameHeight: number;
  frameWidth: number;
  frameCenter: number[];
  background: ColorLike;
  // Members provided by 3D camera subclasses. `declare` so no field initializer
  // is emitted — otherwise (ES2022 class fields) this would shadow the
  // subclass's prototype method with `undefined`.
  // projectionDepth is provided by 3D camera subclasses as a prototype method.
  // It is declared via interface-merging below (as a method signature) rather
  // than a class property, so subclasses can override it with a method without a
  // member-kind mismatch (TS2425), and nothing is emitted to shadow it under
  // Node type-stripping.
  declare disableZBuffer?: boolean;
  declare flatShading?: boolean;
  declare focalDistance?: number;
  // Opt-in anti-aliasing for the 3D z-buffer rasterizer (default 1 = off,
  // byte-identical to pre-existing behavior). Renders the 3D pass internally
  // at `superSample`x linear resolution and box-filters down -- see
  // src/renderer/zbuffer.ts for why this rasterizer needs it (hard,
  // unaliased per-pixel edge tests) and why it's opt-in (O(n^2) more pixel
  // work, not free on a CPU rasterizer). No effect on the 2D vector-fill
  // path, which is already anti-aliased by the underlying canvas backend.
  declare superSample?: number;
  // An optional animatable "camera frame" mobject (a Rectangle). When set, its
  // size/center drive the viewport via preRender() — this is how
  // MovingCameraScene / ZoomedScene pan and zoom by animating a mobject.
  declare frame?: any;
  // Optional uniform zoom factor (default 1 via `?? 1`, so unset is a no-op).
  // Mirrors ThreeDCamera.zoom (src/scene/three_d.ts), giving both renderer
  // paths one shared zoom mechanism for pointer-driven camera control.
  declare zoom?: number;
  // Optional camera roll in radians (Motion Canvas `camera.rotation`):
  // rotates the view about frameCenter. Unset/0 keeps toPixel on the exact
  // pre-existing axis-aligned arithmetic. Synced from a rotated frame
  // mobject in preRender() when one is set (rotate the frame, roll the
  // camera), or set directly.
  declare rotation?: number;
  // Camera-level full-frame grading (src/core/effects.ts FrameEffect):
  // blur/colorAdjust/glow/shadow applied to the whole composed frame, plus
  // vignette and grain (noise). Applied by CanvasRenderer at the end of both
  // the 2D and 3D paths -- one grade per frame, far cheaper than per-mobject
  // effects for scene-wide looks. The Camera is the seam because it's the
  // one object already threaded through every backend (node, browser,
  // player, studio) without touching Scene.
  declare frameEffects?: FrameEffect[];
  // Camera motion effects (src/camera/camera_effects.ts). Registered with
  // addEffect(); evaluated from absolute scene time by setEffectTime() into
  // the three fields below, which toPixel / ThreeRenderer add ON TOP of
  // frameCenter / zoom / rotation. They are separate fields (never written
  // into frameCenter) because preRender() overwrites or accumulates there.
  // All stay `undefined` until an effect has been evaluated, so a camera with
  // no effects runs the exact pre-existing arithmetic.
  declare effects?: CameraEffectEntry[];
  declare effectTime?: number;
  /** Composed world-space camera offset [dx, dy] from effects. */
  declare effectOffset?: [number, number];
  /** Composed log-space zoom (zoom factor = exp(effectLogZoom)). */
  declare effectLogZoom?: number;
  /** Composed roll in radians (added to rotation / gamma). */
  declare effectRoll?: number;

  constructor(config: CameraConfig = {}) {
    this.pixelWidth = config.pixelWidth ?? 1920;
    this.pixelHeight = config.pixelHeight ?? 1080;
    this.frameHeight = config.frameHeight ?? 8;
    this.frameWidth = config.frameWidth ?? (this.frameHeight * this.pixelWidth) / this.pixelHeight;
    this.frameCenter = config.frameCenter ?? [0, 0, 0];
    this.background = config.background ?? "#000000";
    if (config.zoom != null) this.zoom = config.zoom;
    if (config.rotation != null) this.rotation = config.rotation;
    if (config.superSample != null) this.superSample = config.superSample;
    if (config.frameEffects != null) this.frameEffects = config.frameEffects;
  }

  // World coordinates -> pixel coordinates (y is flipped: world y-up).
  toPixel(p: number[]): [number, number] {
    let z = this.zoom ?? 1;
    let cx = p[0] - this.frameCenter[0];
    let cy = p[1] - this.frameCenter[1];
    let rot = this.rotation ?? 0;
    if (this.effectOffset !== undefined) {
      // Camera-motion effects ride on top of the framing (see addEffect()).
      cx -= this.effectOffset[0];
      cy -= this.effectOffset[1];
      rot += this.effectRoll ?? 0;
      z *= Math.exp(this.effectLogZoom ?? 0);
    }
    if (rot !== 0) {
      // A camera rolled by +rot shows the world rotated by -rot.
      const c = Math.cos(-rot), s = Math.sin(-rot);
      const rx = cx * c - cy * s;
      cy = cx * s + cy * c;
      cx = rx;
    }
    return [
      (cx / this.frameWidth / z + 0.5) * this.pixelWidth,
      (0.5 - cy / this.frameHeight / z) * this.pixelHeight,
    ];
  }

  /**
   * Pixel coordinates -> world coordinates on the z = 0 plane: the inverse of
   * `toPixel()` for this 2D camera, including zoom, roll and camera effects.
   * Subclasses whose projection has no single inverse return null
   * (`ThreeDCamera`, which has `rayFromPixel()` instead, and `MappingCamera`).
   */
  fromPixel(pixel: number[]): [number, number, number] | null {
    let z = this.zoom ?? 1;
    let rot = this.rotation ?? 0;
    let ox = 0, oy = 0;
    if (this.effectOffset !== undefined) {
      ox = this.effectOffset[0];
      oy = this.effectOffset[1];
      rot += this.effectRoll ?? 0;
      z *= Math.exp(this.effectLogZoom ?? 0);
    }
    let cx = (pixel[0] / this.pixelWidth - 0.5) * this.frameWidth * z;
    let cy = (0.5 - pixel[1] / this.pixelHeight) * this.frameHeight * z;
    if (rot !== 0) {
      const c = Math.cos(rot), s = Math.sin(rot);
      const rx = cx * c - cy * s;
      cy = cx * s + cy * c;
      cx = rx;
    }
    return [cx + ox + this.frameCenter[0], cy + oy + this.frameCenter[1], 0];
  }

  // Convert a manim stroke width (roughly px at 1080p) to this resolution.
  strokeScale(): number {
    return this.pixelHeight / 1080;
  }

  /**
   * Register a camera motion effect (CameraShake, Handheld, CameraImpact,
   * ZoomPulse, or any `(t) => {dx, dy, roll, logZoom}` function). Effects are
   * evaluated from absolute scene time; they never touch `frameCenter`.
   */
  addEffect(fx: CameraEffectLike, opts: CameraEffectOptions = {}): this {
    (this.effects ??= []).push(makeEffectEntry(fx, opts));
    if (this.effectTime !== undefined) this.setEffectTime(this.effectTime);
    return this;
  }

  /** Remove a previously added effect (by the object/function passed to addEffect). */
  removeEffect(fx: CameraEffectLike): this {
    if (this.effects) {
      this.effects = this.effects.filter((e) => e.fx !== fx);
      if (this.effectTime !== undefined) this.setEffectTime(this.effectTime);
    }
    return this;
  }

  clearEffects(): this {
    this.effects = undefined;
    if (this.effectTime !== undefined) this.setEffectTime(this.effectTime);
    return this;
  }

  /** Evaluate all effects at absolute scene time `t` (Scene calls this each
   *  frame). A no-op for a camera that has no effects. */
  setEffectTime(t: number): void {
    const es = this.effects;
    if (!es || es.length === 0) {
      this.effectOffset = undefined;
      this.effectLogZoom = undefined;
      this.effectRoll = undefined;
      return;
    }
    this.effectTime = t;
    const s = evaluateCameraEffects(es, t);
    this.effectOffset = [s.dx, s.dy];
    this.effectLogZoom = s.logZoom;
    this.effectRoll = s.roll;
  }

  /** Cache-key description of the registered effects ("" when none). */
  effectsFingerprint(): string {
    return this.effects && this.effects.length ? fingerprintCameraEffects(this.effects) : "";
  }

  // Sync the viewport (frameCenter/width/height) to the frame mobject, if one is
  // set. A no-op when `this.frame` is unset, so behavior is unchanged for the
  // common case. Called at the top of the renderer's renderScene/renderScene3D.
  preRender(): void {
    const f = this.frame;
    if (!f) return;
    if (typeof f.getCenter === "function") this.frameCenter = f.getCenter();
    // A camera-frame Rectangle (marked by MovingCameraScene.setupFrame) may
    // be ROTATED; its axis-aligned getWidth/getHeight would then report the
    // inflated bounding box. Derive the true edge lengths and the roll angle
    // from its corner anchors instead. ecmanim's Rectangle anchors run
    // UR -> UL -> DL -> DR, so at rest the first edge points along -x.
    if (f.__isCameraFrameRect && typeof f.getSubpaths === "function") {
      const sp = f.getSubpaths()[0];
      if (sp && sp.length >= 13) {
        const c0 = sp[0], c1 = sp[3], c2 = sp[6];
        this.frameWidth = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
        this.frameHeight = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]);
        // Normalize to (-pi, pi] so a wrapped atan2 doesn't report 2pi-off.
        let roll = Math.atan2(c1[1] - c0[1], c1[0] - c0[0]) - Math.PI;
        roll = ((roll % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (roll > Math.PI) roll -= 2 * Math.PI;
        this.rotation = roll;
        return;
      }
    }
    if (typeof f.getHeight === "function") this.frameHeight = f.getHeight();
    if (typeof f.getWidth === "function") this.frameWidth = f.getWidth();
  }
}

// Declaration-merge an optional projectionDepth *method* onto Camera. Declaring
// it as a method (rather than a class property) lets 3D subclasses override it
// with a prototype method without a member-kind mismatch (TS2425).
export interface Camera {
  projectionDepth?(p: number[]): number;
}

export interface CanvasRendererOptions {
  /** Synchronous offscreen-canvas factory. Browsers don't need this
   *  (OffscreenCanvas / a detached <canvas> is used automatically); Node
   *  callers pass @napi-rs/canvas's createCanvas here -- it can only be
   *  reached via an async import, so the renderer can't fetch it itself.
   *  Enables the effects pipeline's offscreen compositing and makes
   *  cacheStatic() work under Node. */
  createCanvas?: (w: number, h: number) => any;
}

// Take a temporary projection off again. A camera that had none of its own must
// not keep one: the cache key would take it for a projection of the user's.
function restoreToPixel(camera: any, own: PropertyDescriptor | undefined): void {
  if (own) Object.defineProperty(camera, "toPixel", own);
  else delete camera.toPixel;
}

export class CanvasRenderer {
  ctx: Ctx2D;
  camera: Camera;
  _zb?: ZBuffer;
  private _staticCache = new WeakMap<any, StaticCacheEntry>();
  private _createCanvas?: (w: number, h: number) => any;
  // Top-level mobjects of the current renderScene call (zoomed-display source).
  private _sceneMobjects?: any[];
  // Deterministic noise-effect tile canvases, keyed by `${seed}|${mono}`.
  private _noiseTiles = new Map<string, any>();

  constructor(ctx: Ctx2D, camera: Camera, opts: CanvasRendererOptions = {}) {
    this.ctx = ctx;
    this.camera = camera;
    this._createCanvas = opts.createCanvas;
  }

  private _makeOffscreen(w: number, h: number): any {
    return this._createCanvas?.(w, h) ?? makeSyncOffscreenCanvas(w, h);
  }

  // Pool of full-frame offscreen canvases (camera.pixelWidth × pixelHeight).
  // drawCompositeGroup would otherwise allocate a fresh full-frame canvas for
  // EVERY composite group EVERY frame; under Node those are @napi-rs/canvas
  // skia surfaces whose native memory V8 can't see (process.memoryUsage()
  // external/heap stay flat while rss climbs ~hundreds of MB/frame), so GC
  // never fires and RSS grows unbounded until OOM. A matte/mask-heavy Lottie
  // frame issues ~150 composite draws → OOM in ~15 frames. Borrowing from a
  // pool caps live full-frame canvases at the max composite NESTING depth
  // (canvases are borrowed/released in LIFO order as the recursion unwinds),
  // and reuses them across frames. See HANDOFF.md §5.
  private _fullFramePool: any[] = [];
  private _poolW = 0;
  private _poolH = 0;

  // Borrow a full-frame offscreen canvas in the same pristine state a freshly
  // created one has: identity transform, alpha 1, source-over, no filter, and
  // fully transparent. Returns null when no offscreen backend exists (callers
  // fall back to unscoped direct rendering, exactly as before).
  private _borrowFullFrame(): any {
    const w = this.camera.pixelWidth;
    const h = this.camera.pixelHeight;
    if (w !== this._poolW || h !== this._poolH) {
      // Frame size changed — old pooled canvases are the wrong size; drop them.
      this._fullFramePool.length = 0;
      this._poolW = w;
      this._poolH = h;
    }
    const c = this._fullFramePool.pop() ?? this._makeOffscreen(w, h);
    if (!c) return null;
    const cx = c.getContext("2d");
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = "source-over";
    (cx as any).filter = "none";
    cx.clearRect(0, 0, w, h);
    return c;
  }

  private _releaseFullFrame(c: any): void {
    if (c) this._fullFramePool.push(c);
  }

  clear(): void {
    const { ctx, camera } = this;
    ctx.save();
    // A transparent background does not cover the frame before. (`?.`: stand-in contexts without it.)
    ctx.clearRect?.(0, 0, camera.pixelWidth, camera.pixelHeight);
    ctx.fillStyle = camera.background as string;
    ctx.fillRect(0, 0, camera.pixelWidth, camera.pixelHeight);
    ctx.restore();
  }

  // What the frame has left for dashed strokes, see stroke_dash.ts.
  private _dashBudget = newDashBudget();

  renderScene(mobjects: any[]): void { drawing(mobjects, () => this._renderScene(mobjects)); }

  private _renderScene(mobjects: any[]): void {
    this._dashBudget = newDashBudget();
    if (work) work.framesRasterized++;
    // Sync the viewport to an animatable camera frame (no-op when unset).
    this.camera.preRender?.();
    // Remember the frame's full top-level list so a zoomed display can
    // re-render the scene through its own derived camera (drawZoomedDisplay).
    this._sceneMobjects = mobjects;
    // With a 3D camera, use the depth-buffered rasterizer so interpenetrating
    // surfaces resolve per pixel (painter sorting can't). 2D uses vector fills.
    if (typeof this.camera.projectionDepth === "function" && !this.camera.disableZBuffer) {
      this.renderScene3D(mobjects);
      return;
    }
    const frameFx = this.camera.frameEffects;
    if (frameFx?.length) {
      // Full-frame grading: compose the whole 2D scene into an offscreen,
      // then one filtered drawImage + vignette/grain to the main ctx.
      const off = this._makeOffscreen(this.camera.pixelWidth, this.camera.pixelHeight);
      if (off) {
        const savedCtx = this.ctx;
        this.ctx = off.getContext("2d");
        try {
          this.clear();
          this.renderMobjects(mobjects);
        } finally {
          this.ctx = savedCtx;
        }
        this._compositeFrame(off, frameFx);
        return;
      }
      // No offscreen backend: draw direct; only the overlay-style frame
      // effects (vignette/grain) still apply, filter grading is skipped.
      this.clear();
      this.renderMobjects(mobjects);
      this._drawFrameOverlays(frameFx);
      return;
    }
    this.clear();
    this.renderMobjects(mobjects);
  }

  // Composite a fully-drawn frame back to the main ctx with the camera's
  // frame effects: one filtered drawImage (blur/colorAdjust/glow/shadow),
  // then vignette and grain drawn on top.
  private _compositeFrame(sourceCanvas: any, frameFx: any[]): void {
    const { ctx, camera } = this;
    ctx.clearRect?.(0, 0, camera.pixelWidth, camera.pixelHeight); // see clear()
    const effects = frameFx.filter((e) => e.type !== "vignette");
    const plan = splitEffects(effects);
    // Frame-level noise is handled as an overlay (the frame is opaque --
    // no alpha clipping needed), not via the per-mobject noise pass.
    const filterStr = this._buildEffectFilter({}, { ...plan, noise: undefined }, this.camera.strokeScale());
    ctx.save();
    if (filterStr) (ctx as any).filter = filterStr;
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.restore();
    this._drawFrameOverlays(frameFx);
  }

  // Vignette + grain: direct draws over the composed frame -- these need no
  // offscreen, so they also work on the degraded no-backend path.
  private _drawFrameOverlays(frameFx: any[]): void {
    const { ctx, camera } = this;
    const w = camera.pixelWidth, h = camera.pixelHeight;
    for (const e of frameFx) {
      if (e.type === "vignette" && e.strength > 0) {
        const color = Color.parse(e.color ?? "#000000");
        const grad = ctx.createRadialGradient(
          w / 2, h / 2, Math.min(w, h) * 0.35,
          w / 2, h / 2, Math.hypot(w, h) / 2,
        );
        grad.addColorStop(0, color.toRGBAString(0));
        grad.addColorStop(1, color.toRGBAString(Math.max(0, Math.min(1, e.strength))));
        ctx.save();
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else if (e.type === "noise" && e.amount > 0) {
        const tile = this._noiseTile(e.seed ?? 0, e.monochrome ?? true);
        if (!tile) continue;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, e.amount));
        for (let ty = 0; ty < h; ty += tile.height) {
          for (let tx = 0; tx < w; tx += tile.width) ctx.drawImage(tile, tx, ty);
        }
        ctx.restore();
      }
    }
  }

  /** SceneRenderer-shaped alias for renderScene(), satisfying the shared
   *  interface in scene_renderer.ts. Purely delegating -- renderScene()
   *  remains the primary, unchanged public method. */
  renderFrame(mobjects: Mobject[]): void {
    this.renderScene(mobjects);
  }

  // --- 3D depth-buffered path --------------------------------------------
  renderScene3D(mobjects: any[]): void { drawing(mobjects, () => this._renderScene3D(mobjects)); }

  private _renderScene3D(mobjects: any[]): void {
    // Sync the viewport to an animatable camera frame (no-op when unset).
    this.camera.preRender?.();
    const { ctx, camera } = this;
    const superSample = camera.superSample ?? 1;
    if (!this._zb) this._zb = new ZBuffer(camera.pixelWidth, camera.pixelHeight, superSample);
    this._zb.resize(camera.pixelWidth, camera.pixelHeight, superSample);
    const bg = parseHexColor(camera.background);
    this._zb.clear(bg[0], bg[1], bg[2], Math.round(backgroundAlpha(camera.background) * 255));

    // Collect the drawable family; text and images are deferred to an overlay.
    // Fixed-in-frame / fixed-orientation mobjects are drawn last, in screen
    // space, so HUD/titles stay put while the camera orbits.
    const overlay: any[] = [];
    const fixed: any[] = [];
    const over: any[] = [];
    this._solid = solidView(camera);
    // `label` is the outermost mobject with a fixed orientation: its family is placed as one.
    const about = highlightPlaces(mobjects);
    const draw = (m: any, fixedInFrame: boolean, label: any) => {
      const place = about?.get(m);
      const fif = fixedInFrame || !!m._fixedInFrame || !!place?.frame;
      const fo = label ?? place?.label ?? (m._fixedOrientation ? m : null);
      // Mesh3D (src/mobject/mesh3d.ts) is the GPU-only tier -- its own
      // `points` is just a cheap bounding-box proxy, not real face geometry,
      // so rasterizing it here would draw a wrong box shape. There is
      // deliberately no CPU fallback for this tier (see the mesh-import
      // plan's Phase 2 perf gate) -- render via ThreeRenderer instead.
      if (m._isLight) this._warnLight(m);
      if (m._isMesh3D) {
        // skip
      } else if (m._isShader) {
        // ShaderMobject is GPU-only too: nothing is drawn, and it says so once.
        this._warnShader(m);
      } else if (m.points && m.points.length) {
        const flat = m._isText || m._isImage || m._isParticles || m._isDotCloud;
        if (!fif && m._clipPlanes && (fo || flat) && isCutAway(m._clipPlanes, (fo ?? m).getCenter())) {
          // what is not drawn in depth is kept or cut as one piece, by its center
        } else if (fif || fo) fixed.push({ mob: m, fixedInFrame: fif, label: fo });
        else if (flat) overlay.push(m);
        else if (m._depthTest === false) over.push(m);
        else this._rasterMobject(m);
      }
      if (m._shading) prepareNormals(m, this._solid);
      for (const s of partsDrawn(m)) draw(s, fif, fo);
    };
    for (const m of mobjects) draw(m, false, null);
    this._zb.over = true;
    for (const m of over) this._rasterMobject(m);
    this._zb.over = false;

    // Per-mobject effects apply only to the 2D-composited layers here
    // (overlay text/images, fixed-in-frame draws) -- the z-buffered solid
    // geometry writes raw RGBA with no per-mobject compositing surface, so
    // effects on those mobjects are silently skipped (documented; same
    // silent-skip convention as Mesh3D above).
    const drawOverlays = () => {
      for (const m of overlay) {
        if (m.effects?.length) this._drawWithEffects(m);
        else if (m._isImage) this.drawImage(m);
        else if (m._isParticles) this.drawParticles(m);
        else if (m._isDotCloud) this.drawDotCloud(m);
        else this.drawText(m);
      }
      const centers = new Map<any, number[]>();
      for (const { mob, fixedInFrame, label } of fixed) {
        if (!fixedInFrame && !centers.has(label)) centers.set(label, label.getCenter());
        this._drawFixed(mob, fixedInFrame, centers.get(label));
      }
    };

    const frameFx = camera.frameEffects;
    if (frameFx?.length) {
      // Full-frame grading: blit the z-buffer into an offscreen, draw the
      // overlays INTO it (so grading covers them too), then one filtered
      // composite. This also sidesteps the spec quirk that putImageData
      // ignores ctx.filter -- the filter rides the final drawImage instead.
      const off = this._makeOffscreen(camera.pixelWidth, camera.pixelHeight);
      if (off) {
        const offCtx = off.getContext("2d");
        this._zb.blitTo(offCtx);
        const savedCtx = this.ctx;
        this.ctx = offCtx;
        try {
          drawOverlays();
        } finally {
          this.ctx = savedCtx;
        }
        this._compositeFrame(off, frameFx);
        return;
      }
      this._zb.blitTo(ctx);
      drawOverlays();
      this._drawFrameOverlays(frameFx);
      return;
    }

    this._zb.blitTo(ctx);
    drawOverlays();
  }

  // Draw a mobject that ignores (fixed-in-frame) or partially ignores
  // (fixed-orientation / billboard) the 3D camera projection. Fixed-in-frame:
  // interpret coords in frame space via the base 2D Camera mapping. Fixed-
  // orientation: project `center` through the 3D camera, then draw the mobject
  // un-rotated around that screen anchor. It is the centre of the whole label
  // that the mobject is a part of, so that the label keeps its shape (#482).
  _drawFixed(mob: any, fixedInFrame: boolean, center?: number[]): void {
    const { ctx, camera } = this;
    // Base 2D frame->pixel mapping (no 3D rotation / perspective).
    const flat = (p: number[]): [number, number] => {
      const cx = p[0] - camera.frameCenter[0];
      const cy = p[1] - camera.frameCenter[1];
      return [
        (cx / camera.frameWidth + 0.5) * camera.pixelWidth,
        (0.5 - cy / camera.frameHeight) * camera.pixelHeight,
      ];
    };

    // Compute the screen anchor + a translation offset so a temporary override
    // of camera.toPixel draws the mobject in the right place.
    let offX = 0, offY = 0;
    if (!fixedInFrame) {
      // Fixed-orientation: anchor at the 3D-projected center, but draw the shape
      // flat (un-rotated) around it.
      center ??= mob.getCenter() as number[];
      const [sx, sy] = camera.toPixel(center);
      const [fx, fy] = flat(center);
      offX = sx - fx;
      offY = sy - fy;
    }

    const savedToPixel = Object.getOwnPropertyDescriptor(camera, "toPixel");
    (camera as any).toPixel = (p: number[]): [number, number] => {
      const [x, y] = flat(p);
      return [x + offX, y + offY];
    };
    try {
      if (fixedInFrame && mob._clipPlanes?.length && !this._clipTo(mob._clipPlanes)) return;
      if (mob._isText) this.drawText(mob);
      else if (mob._isImage) this.drawImage(mob);
      else if (mob._isParticles) this.drawParticles(mob);
      else if (mob._isDotCloud) this.drawDotCloud(mob);
      else this.drawVMobject(mob);
    } finally {
      if (fixedInFrame && mob._clipPlanes?.length) this.ctx.restore();
      restoreToPixel(camera, savedToPixel);
    }
  }

  _projectVertex(p: number[]): { x: number; y: number; z: number; r?: number; g?: number; b?: number } {
    const [x, y] = this.camera.toPixel(p);
    return { x, y, z: this.camera.projectionDepth!(p) };
  }

  // Flatten a VMobject's subpaths into world-space polygon loops.
  _flatten(mob: any): number[][][] {
    const seg = mob._straightPath ? 1 : 6;
    const loops: number[][][] = [];
    for (const sp of mob.getSubpaths()) {
      const nc = Math.floor((sp.length - 1) / 3);
      if (nc < 1) continue;
      const loop = [sp[0]];
      for (let i = 0; i < nc; i++) {
        const a = sp[3 * i], c1 = sp[3 * i + 1], c2 = sp[3 * i + 2], b = sp[3 * i + 3];
        for (let k = 1; k <= seg; k++) loop.push(seg === 1 ? b : bezier(a, c1, c2, b, k / seg));
      }
      loops.push(loop);
    }
    return loops;
  }

  private _solid: SolidView | null = null;

  /** Let only the kept side of the planes be drawn on, until `ctx.restore()`. False when that is nothing. */
  private _clipTo(planes: number[][]): boolean {
    const { ctx } = this, part = visiblePart(this.camera, planes);
    ctx.save();
    if (!part.length) return false;
    ctx.beginPath();
    part.forEach((p, i) => { const [x, y] = this.camera.toPixel(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath();
    ctx.clip();
    return true;
  }

  _rasterMobject(mob: any): void {
    const zb = this._zb!;
    zb.pass();
    const opacity = mob.opacity ?? 1;
    const loops = this._flatten(mob);

    const fillAlpha = (mob.fillOpacity ?? 0) * opacity;
    if (fillAlpha > 0 && mob.fillColor && hasSolidLook(mob)) {
      const at = (c: number[]) => ({ ...this._projectVertex(c), r: c[3] * 255, g: c[4] * 255, b: c[5] * 255 });
      for (const [a, b, c] of solidTriangles(mob, loops, this._solid)) zb.triangleGouraud(at(a), at(b), at(c), fillAlpha);
    } else if (fillAlpha > 0 && mob.fillColor) {
      // Gouraud (smooth) fill when the face carries per-vertex colors.
      const vc = mob._vertexColors;
      const smooth = vc && !this.camera.flatShading && loops.length === 1 && loops[0].length === vc.length;
      if (smooth) {
        const loop = loops[0];
        const n = loop.length;
        const proj = loop.map((p, i) => {
          const v = this._projectVertex(p);
          v.r = vc[i][0]; v.g = vc[i][1]; v.b = vc[i][2];
          return v;
        });
        const c = this._projectVertex(centroid(loop));
        c.r = c.g = c.b = 0;
        for (let i = 0; i < n; i++) { c.r += vc[i][0] / n; c.g += vc[i][1] / n; c.b += vc[i][2] / n; }
        for (let i = 0; i < n - 1; i++) zb.triangleGouraud(c, proj[i], proj[i + 1], fillAlpha);
      } else {
        const rgb = to255(mob.fillColor);
        for (const loop of loops) {
          const n = loop.length;
          if (n < 3) continue;
          const c = this._projectVertex(centroid(loop));
          const proj = loop.map((p) => this._projectVertex(p));
          for (let i = 0; i < n; i++) zb.triangle(c, proj[i], proj[(i + 1) % n], rgb, fillAlpha);
        }
      }
    }

    const strokeAlpha = (mob.strokeOpacity ?? 1) * opacity;
    const strokeWidth = mob.strokeWidth ?? 0;
    if (strokeWidth > 0 && strokeAlpha > 0 && mob.strokeColor) {
      const rgb = to255(mob.strokeColor);
      const halfWidth = (strokeWidth * this.camera.strokeScale()) / 2;
      // Bias edges toward the viewer so grid lines sit atop coplanar faces.
      const bias = 0.02 * (this.camera.focalDistance ?? 20) / 20 + 0.01;
      zb.pass();
      for (const loop of loops) {
        if (mob._clipPlanes?.length) {
          for (let i = 0; i < loop.length - 1; i++) {
            const kept = clipSegment(loop[i], loop[i + 1], mob._clipPlanes);
            if (kept) zb.line(this._projectVertex(kept[0]), this._projectVertex(kept[1]), halfWidth, rgb, strokeAlpha, bias);
          }
          continue;
        }
        const proj = loop.map((p) => this._projectVertex(p));
        for (let i = 0; i < proj.length - 1; i++) {
          zb.line(proj[i], proj[i + 1], halfWidth, rgb, strokeAlpha, bias);
        }
      }
    }
  }

  // Light mobjects (src/mobject/lights.ts) only light the Three.js backend.
  // This renderer shades 3D surfaces from the camera's `lightSource`, so a
  // light in the scene would be ignored without a word: warn once per light.
  private _warnedLights = new WeakSet<object>();
  _warnLight(light: any): void {
    if (this._warnedLights.has(light)) return;
    this._warnedLights.add(light);
    logMessage("WARNING",
      `[ecmanim] CanvasRenderer: ${light.constructor?.name ?? "light"} has no effect on this renderer ` +
      "(light mobjects are used by the Three.js backend with `lit: true`; see docs/renderers.md). " +
      "3D shading here follows the camera's lightSource.",
    );
  }

  renderMobjects(mobjects: any[]): void {
    // Draw in z-index order, stable for equal z. With a 3D camera, break ties by
    // painter's depth (far faces first) so surfaces self-occlude correctly.
    const camera3d = typeof this.camera.projectionDepth === "function" ? this.camera : null;
    const flat: Array<{ mob: any; z: number; depth: number; seq: number; effects?: any[] }> = [];
    let seq = 0;
    const collect = (m: any, inheritedZ: number, inheritedEffects?: any[]) => {
      const z = m.zIndex ?? inheritedZ;
      // A container's own effects propagate to its leaves (like zIndex) --
      // effects are applied PER LEAF, one offscreen composite each; subtree-
      // level compositing (blur the whole group as one image) is future work.
      const effects = m.effects?.length ? m.effects : inheritedEffects;
      // A composite group is dispatched as ONE unit (its children render
      // into a scoped offscreen layer) -- don't walk them into the flat list.
      if (m._isCompositeGroup) {
        if (m.submobjects.length) flat.push({ mob: m, z, depth: 0, seq: seq++, effects });
        return;
      }
      if (m._isLight) this._warnLight(m);
      // Mesh3D is GPU-only (see renderScene3D()'s equivalent skip above) --
      // its `points` is just a bounding-box proxy, not real geometry.
      // ShaderMobject is GPU-only as well, but warns (once per type).
      if (m._isShader) this._warnShader(m);
      else if (!m._isMesh3D && m.points && m.points.length) {
        const depth = camera3d ? camera3d.projectionDepth!(centroid(m.points)) : 0;
        flat.push({ mob: m, z, depth, seq: seq++, effects });
      }
      // A zoomed display renders itself (blit + border) -- don't ALSO walk
      // its children through the normal dispatch.
      if (m._isZoomedDisplay) return;
      for (const s of partsDrawn(m)) collect(s, z, effects);
    };
    for (const m of mobjects) collect(m, 0, undefined);
    // Ascending depth = far -> near (nearer draws last, on top).
    flat.sort((a, b) => (a.z - b.z) || (a.depth - b.depth) || (a.seq - b.seq));
    if (work) work.drawCalls += flat.length;
    for (const { mob, effects } of flat) {
      const op = mob.compositeOperation;
      const savedOp = op ? this.ctx.globalCompositeOperation : undefined;
      if (op) this.ctx.globalCompositeOperation = op;
      const planes: number[][] | undefined = mob._clipPlanes?.length ? mob._clipPlanes : undefined;
      try {
        if (planes && !(camera3d ? !isCutAway(planes, centroid(mob.points)) : this._clipTo(planes))) continue;
        if (mob._isCompositeGroup) this.drawCompositeGroup(mob);
        else if (effects?.length) this._drawWithEffects(mob, effects);
        else if (mob._isZoomedDisplay) this.drawZoomedDisplay(mob);
        else if (mob._isText) this.drawText(mob);
        else if (mob._isImage) this.drawImage(mob);
        else if (mob._isParticles) this.drawParticles(mob);
        else if (mob._isDotCloud) this.drawDotCloud(mob);
        else if (mob._cacheStatic) this._drawCachedVMobject(mob);
        else this.drawVMobject(mob);
      } finally {
        if (planes && !camera3d) this.ctx.restore();
        if (op) this.ctx.globalCompositeOperation = savedOp!;
      }
    }
  }

  // A ShaderMobject needs a GPU: this renderer draws nothing for it. Warn once
  // per mobject type, so a Node render does not drop it without a word.
  private _warnedShaderTypes = new Set<string>();
  private _warnShader(mob: any): void {
    const type = mob?.constructor?.name ?? "ShaderMobject";
    if (this._warnedShaderTypes.has(type)) return;
    this._warnedShaderTypes.add(type);
    logMessage("WARNING",
      `[ecmanim] CanvasRenderer: ${type} is not supported and will not render ` +
      "(a ShaderMobject needs a GPU backend; see docs/renderers.md).",
    );
  }

  // Render a CompositeGroup's children into a full-frame offscreen layer
  // (children's compositeOperations blend against siblings only), then draw
  // the finished layer with the group's opacity. The group's OWN
  // compositeOperation is applied by the dispatch loop above, so the layer
  // itself blends into the scene like any single mobject would. Degrades to
  // unscoped child rendering when no offscreen backend exists.
  drawCompositeGroup(group: any): void {
    const off = this._borrowFullFrame();
    if (!off) {
      this.renderMobjects(partsDrawn(group));
      return;
    }
    const offCtx = off.getContext("2d");
    const savedCtx = this.ctx;
    this.ctx = offCtx;
    try {
      this.renderMobjects(partsDrawn(group));
    } finally {
      this.ctx = savedCtx;
    }
    // drawImage synchronously copies the pixels, so the canvas is safe to
    // return to the pool immediately after (before any nested-sibling reuse).
    const alpha = group.opacity ?? 1;
    if (alpha >= 1) {
      this.ctx.drawImage(off, 0, 0);
    } else {
      const savedAlpha = this.ctx.globalAlpha;
      this.ctx.globalAlpha = savedAlpha * alpha;
      this.ctx.drawImage(off, 0, 0);
      this.ctx.globalAlpha = savedAlpha;
    }
    this._releaseFullFrame(off);
  }

  // Render the scene AGAIN through a derived camera focused on the zoomed
  // frame's region, into the display's screen rectangle (ZoomedScene's
  // render-to-region compositing -- manim's MultiCamera equivalent). Uses the
  // same offscreen machinery as the effects pipeline; on backends with no
  // offscreen support the display draws only its border (documented
  // degradation, same convention as effects).
  drawZoomedDisplay(mob: any): void {
    const { ctx, camera } = this;
    const frame = mob._sourceFrame;
    if (!frame) return;
    // Display rect in pixels (from the display's own 4-corner box).
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of mob.points) {
      const [x, y] = camera.toPixel(p);
      minx = Math.min(minx, x); miny = Math.min(miny, y);
      maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    }
    const wpx = Math.max(2, Math.round(maxx - minx));
    const hpx = Math.max(2, Math.round(maxy - miny));

    const off = this._makeOffscreen(wpx, hpx);
    if (off) {
      const offCtx = off.getContext("2d");
      const derived = new Camera({
        pixelWidth: wpx,
        pixelHeight: hpx,
        frameWidth: frame.getWidth(),
        frameHeight: frame.getHeight(),
        frameCenter: frame.getCenter(),
        background: camera.background,
      });
      const sub = new CanvasRenderer(offCtx, derived, { createCanvas: this._createCanvas as any });
      // Everything the main render call saw, minus zoom displays (recursion)
      // and the source-frame border itself (manim doesn't show the frame
      // inside its own zoom).
      const sceneMobs = (this._sceneMobjects ?? []).filter(
        (m: any) => !m._isZoomedDisplay && m !== frame,
      );
      sub.clear();
      sub.renderMobjects(sceneMobs);
      ctx.save();
      ctx.drawImage(off, minx, miny, wpx, hpx);
      ctx.restore();
    }
    // Border + any other display chrome draw on top of the blit.
    for (const child of partsDrawn(mob)) {
      if (child.points?.length) this.drawVMobject(child);
    }
  }

  // --- static-subtree render cache (Mobject.cacheStatic()) -------------------
  // Screen-space cache, MVP-scoped: invalidated on ANY camera-state change
  // (frameCenter/frameWidth/frameHeight/zoom), so it mainly helps static-
  // camera scenes with many unchanging elements, not continuous camera
  // motion. World-space caching with a transform-only blit is a valid future
  // refinement, out of scope here.

  // Content-based fingerprint (NOT reference equality): Mobject.interpolate()
  // mutates `points` element-by-element in place while keeping the same
  // outer array reference, so `mob.points === cached.points` would be an
  // incorrect/unsafe dirty-check -- it would stay true across an animation
  // that IS visibly changing the shape.
  private _fingerprintMobject(mob: any): string {
    const pts: number[][] = mob.points ?? [];
    const n = pts.length;
    const sampleAt = [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), n - 1];
    let s = String(n);
    for (const i of sampleAt) {
      if (i < 0 || i >= n) continue;
      const p = pts[i];
      s += `|${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`;
    }
    // Color is a plain object with no toString() override, so template-
    // string coercion would collapse every color to "[object Object]" --
    // use its own toRGBAString()/toHex() explicitly.
    const fill = mob.fillColor?.toRGBAString?.() ?? String(mob.fillColor);
    const stroke = mob.strokeColor?.toRGBAString?.() ?? String(mob.strokeColor);
    s += `|${fill}|${stroke}|${mob.strokeWidth}|${mob.fillOpacity}|${mob.strokeOpacity}|${mob.strokeEnd ?? 1}|${mob.strokeStart ?? 0}`;
    if (mob.strokeDash) s += `|dash:${mob.strokeDash.pattern.join(",")}@${mob.strokeDash.offset}`;
    if (mob.miterLimit) s += `|miter:${mob.miterLimit}`;
    return s;
  }

  private _cameraFingerprint(): string {
    const c = this.camera;
    const base = `${c.frameCenter.join(",")}|${c.frameWidth}|${c.frameHeight}|${c.zoom ?? 1}|${c.rotation ?? 0}`;
    // Effect state moves pixels without touching any field above.
    return c.effectOffset === undefined
      ? base
      : `${base}|fx:${c.effectOffset.join(",")},${c.effectRoll},${c.effectLogZoom}`;
  }

  private _pixelBBox(mob: any): { minX: number; minY: number; maxX: number; maxY: number } {
    const { camera } = this;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of mob.points ?? []) {
      const [x, y] = camera.toPixel(p);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
  }

  // Render a single mobject into a freshly-made offscreen canvas sized to its
  // padded pixel bounding box, translating the camera so the mobject lands at
  // the offscreen's origin. Returns null when the bbox is degenerate or no
  // offscreen backend exists. Shared by the static-subtree cache and the
  // effects compositor -- the ctx-swap + toPixel-override discipline lives in
  // exactly one place.
  private _renderToOffscreen(mob: any, pad: number): { canvas: any; minX: number; minY: number } | null {
    const bbox = this._pixelBBox(mob);
    if (!isFinite(bbox.minX)) return null;
    const minX = Math.floor(bbox.minX) - pad;
    const minY = Math.floor(bbox.minY) - pad;
    const w = Math.max(1, Math.ceil(bbox.maxX - bbox.minX) + pad * 2);
    const h = Math.max(1, Math.ceil(bbox.maxY - bbox.minY) + pad * 2);

    const canvas = this._makeOffscreen(w, h);
    if (!canvas) return null;
    const offCtx = canvas.getContext("2d");

    const savedCtx = this.ctx;
    const savedToPixel = Object.getOwnPropertyDescriptor(this.camera, "toPixel");
    const toPixel = this.camera.toPixel;
    (this.camera as any).toPixel = (p: number[]): [number, number] => {
      const [x, y] = toPixel.call(this.camera, p);
      return [x - minX, y - minY];
    };
    this.ctx = offCtx;
    try {
      if (mob._isText) this.drawText(mob);
      else if (mob._isImage) this.drawImage(mob);
      else if (mob._isParticles) this.drawParticles(mob);
      else if (mob._isDotCloud) this.drawDotCloud(mob);
      else this.drawVMobject(mob);
    } finally {
      this.ctx = savedCtx;
      restoreToPixel(this.camera, savedToPixel);
    }
    return { canvas, minX, minY };
  }

  private _drawCachedVMobject(mob: any): void {
    // Pad by the stroke width so a wide stroke isn't clipped at the shape's
    // raw point bounding box.
    const pad = Math.ceil(((mob.strokeWidth ?? 0) + (mob.backgroundStrokeWidth ?? 0)) * this.camera.strokeScale()) + 2;
    const bbox = this._pixelBBox(mob);
    if (!isFinite(bbox.minX)) return;
    const minX = Math.floor(bbox.minX) - pad;
    const minY = Math.floor(bbox.minY) - pad;
    const w = Math.max(1, Math.ceil(bbox.maxX - bbox.minX) + pad * 2);
    const h = Math.max(1, Math.ceil(bbox.maxY - bbox.minY) + pad * 2);

    const fingerprint = this._fingerprintMobject(mob);
    const cameraFingerprint = this._cameraFingerprint();
    const cached = this._staticCache.get(mob);
    if (cached && cached.fingerprint === fingerprint && cached.cameraFingerprint === cameraFingerprint && cached.w === w && cached.h === h) {
      this.ctx.drawImage(cached.canvas, minX, minY);
      // As if drawn again, so that the other strokes look the same in every frame.
      this._dashBudget.left -= cached.dashCost;
      return;
    }

    const budget = this._dashBudget.left;
    const off = this._renderToOffscreen(mob, pad);
    if (!off) {
      // No synchronous offscreen-canvas backend available -- fall back to
      // drawing directly; caching is a no-op here.
      this.drawVMobject(mob);
      return;
    }

    this._staticCache.set(mob, {
      canvas: off.canvas, ctx: off.canvas.getContext("2d"),
      fingerprint, cameraFingerprint, w, h,
      dashCost: budget - this._dashBudget.left,
    });
    this.ctx.drawImage(off.canvas, off.minX, off.minY);
  }

  // --- effects compositor (src/core/effects.ts) -----------------------------
  // Renders the mobject to a padded offscreen, then composites back with ONE
  // filtered drawImage: blur/colorAdjust as their CSS filter functions, glow
  // as N chained drop-shadow(0 0 r color) entries (the standard CSS glow
  // technique), drop shadow as a final drop-shadow(). Everything rides
  // ctx.filter rather than the shadow* context properties DELIBERATELY:
  // @napi-rs/canvas (Skia) ignores shadow* on drawImage entirely (verified
  // empirically), while filter drop-shadow() applies to drawImage in both
  // Skia and browsers -- filter is the only mechanism that behaves
  // identically across backends. Noise is a separate alpha-clipped pass.
  private _buildEffectFilter(mob: any, plan: ReturnType<typeof splitEffects>, scale: number): string {
    let filter = effectsToCanvasFilter(plan.filter, scale);
    if (plan.glow) {
      const strength = Math.max(1, Math.min(4, Math.round(plan.glow.strength ?? 2)));
      const glowColor = Color.parse(
        plan.glow.color ?? mob.strokeColor ?? mob.fillColor ?? "#ffffff",
      ).toRGBAString(1);
      const r = plan.glow.radius * scale;
      for (let i = 0; i < strength; i++) filter += ` drop-shadow(0px 0px ${r}px ${glowColor})`;
    }
    if (plan.shadow) {
      const shadowColor = Color.parse(plan.shadow.color ?? "#000000").toRGBAString(1);
      const ox = (plan.shadow.offsetX ?? 0) * scale;
      const oy = (plan.shadow.offsetY ?? 0) * scale;
      filter += ` drop-shadow(${ox}px ${oy}px ${plan.shadow.blur * scale}px ${shadowColor})`;
    }
    return filter.trim();
  }

  private _drawWithEffects(mob: any, effects: any[] = mob.effects): void {
    const scale = this.camera.strokeScale();
    const plan = splitEffects(effects);
    const filterStr = this._buildEffectFilter(mob, plan, scale);
    const strokePad = Math.ceil(((mob.strokeWidth ?? 0) + (mob.backgroundStrokeWidth ?? 0)) * scale) + 2;
    // A dot cloud's points are centres: leave room for the dots around them.
    const dotPad = mob._isDotCloud ? Math.ceil(mob._projectDots(this.camera).reduce((max: number, d: any) => Math.max(max, d.r), 0)) : 0;
    const pad = effectPad(effects, scale) + strokePad + dotPad;

    const off = this._renderToOffscreen(mob, pad);
    const { ctx } = this;

    if (!off) {
      // Degraded direct-ctx path (no offscreen backend): the same filter
      // string applies per fill/stroke op rather than to the composed
      // result; noise is skipped.
      ctx.save();
      try {
        if (filterStr) (ctx as any).filter = filterStr;
        if (mob._isText) this.drawText(mob);
        else if (mob._isImage) this.drawImage(mob);
        else if (mob._isParticles) this.drawParticles(mob);
        else if (mob._isDotCloud) this.drawDotCloud(mob);
        else this.drawVMobject(mob);
      } finally {
        ctx.restore();
      }
      return;
    }

    const { canvas, minX, minY } = off;
    const w = canvas.width, h = canvas.height;

    // Single composite: filter carries blur/colorAdjust/glow/shadow at once.
    ctx.save();
    if (filterStr) (ctx as any).filter = filterStr;
    ctx.drawImage(canvas, minX, minY);
    ctx.restore();

    // Noise: seeded tile clipped to the source's alpha (source-in on a
    // scratch canvas), composited over the main draw at `amount` opacity --
    // opacity-preserving grain, deterministic per seed.
    if (plan.noise && plan.noise.amount > 0) {
      const scratch = this._makeOffscreen(w, h);
      const tile = this._noiseTile(plan.noise.seed ?? 0, plan.noise.monochrome ?? true);
      if (scratch && tile) {
        const sctx = scratch.getContext("2d");
        sctx.drawImage(canvas, 0, 0);
        sctx.globalCompositeOperation = "source-in";
        for (let ty = 0; ty < h; ty += tile.height) {
          for (let tx = 0; tx < w; tx += tile.width) {
            sctx.drawImage(tile, tx, ty);
          }
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, plan.noise.amount));
        ctx.drawImage(scratch, minX, minY);
        ctx.restore();
      }
    }
  }

  // Deterministic noise tile canvas (128px), cached per (seed, mono).
  private _noiseTile(seed: number, mono: boolean): any {
    const key = `${seed}|${mono}`;
    let tile = this._noiseTiles.get(key);
    if (tile) return tile;
    const SIZE = 128;
    tile = this._makeOffscreen(SIZE, SIZE);
    if (!tile) return null;
    const tctx = tile.getContext("2d");
    const img = tctx.createImageData(SIZE, SIZE);
    img.data.set(makeNoiseBytes(SIZE, seed, mono));
    tctx.putImageData(img, 0, 0);
    this._noiseTiles.set(key, tile);
    return tile;
  }

  // Draw a raster ImageMobject into the pixel bounding box of its projected
  // corners (axis-aligned; the common 2D case is exact, 3D is an approximation).
  drawImage(mob: any): void {
    if (!mob.image) return;
    const { ctx, camera } = this;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of mob.points) {
      const [x, y] = camera.toPixel(p);
      minx = Math.min(minx, x); miny = Math.min(miny, y);
      maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    }
    ctx.save();
    ctx.globalAlpha = mob.opacity ?? 1;
    // manim renders tiny pixel-array images as crisp blocks; honor an
    // explicit `pixelated` flag (set by ImageMobject for small bitmaps).
    if (mob.pixelated && "imageSmoothingEnabled" in ctx) ctx.imageSmoothingEnabled = false;
    try {
      ctx.drawImage(mob.image, minx, miny, maxx - minx, maxy - miny);
    } catch { /* unsupported drawable */ }
    ctx.restore();
  }

  // Draw a DotCloud (src/mobject/dot_cloud.ts): every dot of the cloud in one
  // pass over its points, one small fill per dot. The fill style is set only
  // when it changes. The dots are NOT gathered into a single path: Skia fills
  // one path of N overlapping circles in time that grows with N squared
  // (test/dot-cloud.bench.ts), and separate fills are also what makes
  // overlapping translucent dots darken each other as separate Dots do.
  drawDotCloud(mob: any): void {
    const { ctx } = this;
    const dots = mob._projectDots(this.camera);
    if (!dots.length) return;
    ctx.save();
    let style: string | null = null;
    for (const d of dots) {
      const gradient = mob._dotGradient(d.color, d.alpha);
      if (gradient) {
        const x = d.x + gradient.at[0] * d.r, y = d.y + gradient.at[1] * d.r;
        const paint = ctx.createRadialGradient(x, y, 0, x, y, d.r * gradient.radius);
        for (const s of gradient.stops) paint.addColorStop(s.offset, s.color.toRGBAString(s.alpha));
        ctx.fillStyle = paint;
      } else {
        const next = d.color.toRGBAString(d.alpha);
        if (next !== style) ctx.fillStyle = style = next;
      }
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw a ParticleSystem (src/mobject/particles.ts): each live particle is
  // computed closed-form for the system's clock and rasterized directly --
  // thousands of fills, not thousands of mobjects.
  drawParticles(mob: any): void {
    const { ctx, camera } = this;
    const mobOpacity = mob.opacity ?? 1;
    if (mobOpacity <= 0) return;
    const particles = mob.sampleParticles();
    if (!particles.length) return;
    // World-units -> pixels scale from the live projection (honors zoom).
    const [x0] = camera.toPixel([0, 0, 0]);
    const [x1] = camera.toPixel([1, 0, 0]);
    const pxPerUnit = Math.abs(x1 - x0) || 1;
    const material: string = mob.material ?? mob.shape ?? "circle";
    ctx.save();
    for (const p of particles) {
      const alpha = p.opacity * mobOpacity;
      if (alpha <= 0) continue;
      const [px, py] = camera.toPixel([p.x, p.y, 0]);
      const d = Math.max(0.5, p.size * pxPerUnit);
      if (material === "soft") {
        this._drawSoftParticle(px, py, d, p.color, alpha);
        continue;
      }
      ctx.fillStyle = p.color.toRGBAString(alpha);
      if (material === "square") {
        ctx.fillRect(px - d / 2, py - d / 2, d, d);
      } else if (material === "star") {
        ctx.beginPath();
        const R = d / 2, r = R * 0.45;
        for (let k = 0; k < 10; k++) {
          const rad = k % 2 === 0 ? R : r;
          const a = -Math.PI / 2 + (k * Math.PI) / 5;
          const sx = px + rad * Math.cos(a), sy = py + rad * Math.sin(a);
          if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(px, py, d / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // "soft" material: a radial-falloff blob. When an offscreen backend exists
  // the tinted sprite is rendered once per quantized color and cached; else
  // the same gradient is drawn directly (identical look, no cache).
  private _softSprites = new Map<string, any>();
  private _drawSoftParticle(px: number, py: number, d: number, color: any, alpha: number): void {
    const { ctx } = this;
    const SPRITE = 64;
    const hex = color.toHex();
    let sprite = this._softSprites.get(hex);
    if (sprite === undefined) {
      const cv = this._makeOffscreen(SPRITE, SPRITE);
      sprite = null;
      if (cv) {
        const c2 = cv.getContext("2d");
        if (c2) {
          const g = c2.createRadialGradient(SPRITE / 2, SPRITE / 2, 0, SPRITE / 2, SPRITE / 2, SPRITE / 2);
          g.addColorStop(0, color.toRGBAString(1));
          g.addColorStop(0.4, color.toRGBAString(0.5));
          g.addColorStop(1, color.toRGBAString(0));
          c2.fillStyle = g;
          c2.fillRect(0, 0, SPRITE, SPRITE);
          sprite = cv;
        }
      }
      if (this._softSprites.size > 256) this._softSprites.clear();
      this._softSprites.set(hex, sprite);
    }
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha * (ctx.globalAlpha ?? 1));
    if (sprite) {
      try {
        ctx.drawImage(sprite, px - d / 2, py - d / 2, d, d);
        ctx.restore();
        return;
      } catch { /* fall through to the direct gradient */ }
    }
    const g = ctx.createRadialGradient(px, py, 0, px, py, d / 2);
    g.addColorStop(0, color.toRGBAString(1));
    g.addColorStop(0.4, color.toRGBAString(0.5));
    g.addColorStop(1, color.toRGBAString(0));
    ctx.fillStyle = g;
    ctx.fillRect(px - d / 2, py - d / 2, d, d);
    ctx.restore();
  }

  drawText(mob: any): void {
    const { ctx, camera } = this;
    const alpha = (mob.fillOpacity ?? 1) * (mob.opacity ?? 1);
    if (alpha <= 0) return;
    const box = mob.getBoundingBox();
    const center = mob.getCenter();
    const fontHeightWorld = mob.currentFontHeight();
    const fontPx = fontHeightWorld / camera.frameHeight * camera.pixelHeight;
    const lines = mob.text.split("\n");
    const lineStepPx = fontPx * 1.2;

    ctx.save();
    ctx.font = `${mob.slant === "italic" ? "italic " : ""}${mob.weight} ${fontPx}px ${mob.font}`;
    ctx.fillStyle = mob.fillColor.toRGBAString(alpha);
    ctx.textAlign = mob.align === "left" ? "left" : mob.align === "right" ? "right" : "center";
    ctx.textBaseline = "middle";

    // Typewriter reveal: clip to a fraction of the box width.
    const reveal = mob.revealFraction ?? 1;
    const [px0] = camera.toPixel([box.min[0], 0, 0]);
    const [px1] = camera.toPixel([box.max[0], 0, 0]);
    const [, pyTop] = camera.toPixel([0, box.max[1], 0]);
    const [, pyBot] = camera.toPixel([0, box.min[1], 0]);
    if (reveal < 1) {
      ctx.beginPath();
      ctx.rect(px0, pyTop - 4, (px1 - px0) * reveal, (pyBot - pyTop) + 8);
      ctx.clip();
    }

    const anchorX = mob.align === "left" ? box.min[0] : mob.align === "right" ? box.max[0] : center[0];
    const [cx] = camera.toPixel([anchorX, 0, 0]);
    const [, cyTop] = camera.toPixel([0, box.max[1], 0]);
    lines.forEach((line: string, i: number) => {
      const y = cyTop + lineStepPx * (i + 0.5);
      ctx.fillText(line, cx, y);
    });
    ctx.restore();
  }

  // Trace a VMobject's subpaths into the current path, honoring strokeEnd
  // (and optionally strokeStart) for progressive drawing (Create/Write and
  // Motion Canvas's start-side partial draw). Curves in [startProportion,
  // proportion] of the total outline are emitted; entry/exit curves are
  // clipped exactly via partialBezier.
  tracePath(mob: any, proportion = 1, startProportion = 0, close = false): void {
    const { ctx, camera } = this;
    const subpaths = mob.getSubpaths();
    const totalCurves = subpaths.reduce((n: number, sp: number[][]) => n + Math.max(0, Math.floor((sp.length - 1) / 3)), 0);
    const drawCurves = totalCurves * Math.max(0, Math.min(1, proportion));
    const skipCurves = totalCurves * Math.max(0, Math.min(1, startProportion));
    let drawn = 0;
    let penDown = false;

    for (const [index, sp] of subpaths.entries()) {
      const nc = Math.floor((sp.length - 1) / 3);
      if (nc < 1) continue;
      if (drawn >= drawCurves) break;
      penDown = false;
      for (let i = 0; i < nc; i++) {
        if (drawn >= drawCurves) break;
        // Fully before the start window: skip without drawing.
        if (drawn + 1 <= skipCurves) {
          drawn += 1;
          continue;
        }
        let a = sp[3 * i], c1 = sp[3 * i + 1], c2 = sp[3 * i + 2], b = sp[3 * i + 3];
        const t0 = Math.max(0, skipCurves - drawn);
        const t1 = Math.min(1, drawCurves - drawn);
        if (t0 > 0 || t1 < 1) {
          [a, c1, c2, b] = partialBezier(a, c1, c2, b, t0, t1);
        }
        if (!penDown || t0 > 0) {
          const [sx, sy] = camera.toPixel(a);
          ctx.moveTo(sx, sy);
          penDown = true;
        }
        const p1 = camera.toPixel(c1);
        const p2 = camera.toPixel(c2);
        const p3 = camera.toPixel(b);
        ctx.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
        drawn += 1;
      }
      if (close && comesBack(mob, sp, index, subpaths.length)) ctx.closePath();
    }
  }

  // Build a linear gradient across the mobject's projected bounding box in the
  // sheen direction, from its gradientColors. Returns null if unavailable.
  private _gradientMatrix: [number, number, number, number, number, number] | null = null;
  _buildGradient(mob: any, alpha: number): CanvasGradient | null {
    const colors: any[] = mob.gradientColors;
    if (!colors || colors.length === 0) return null;
    const { ctx, camera } = this;
    // Pixel-space bounding box of the projected points.
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of mob.points) {
      const [x, y] = camera.toPixel(p);
      minx = Math.min(minx, x); miny = Math.min(miny, y);
      maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    }
    if (!isFinite(minx)) return null;
    if (mob.gradientShape) {
      // In the coordinates of its own unit circle; drawVMobject() sets the matrix.
      const { focus, offsets } = mob.gradientShape;
      const radial = ctx.createRadialGradient(focus[0], focus[1], 0, 0, 0, 1);
      // Two stops in the same place make an edge, but @napi-rs/canvas keeps only the last of them.
      const APART = 1e-6;
      let last = -APART;
      colors.forEach((c, i) => {
        last = Math.min(Math.max(offsets[i] ?? 1, last + APART), 1 - (colors.length - 1 - i) * APART);
        radial.addColorStop(last, c.toRGBAString(alpha * (c.a ?? 1)));
      });
      this._gradientMatrix = radialGradientMatrix(mob.gradientShape, minx, miny, maxx, maxy);
      return radial;
    }
    // Sheen direction in world space -> pixel space (y flips).
    const dir = mob.sheenDirection ?? [-1, 1, 0];
    const dx = dir[0];
    const dy = -(dir[1] ?? 0); // world y-up -> pixel y-down
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    const hw = (maxx - minx) / 2 || 1, hh = (maxy - miny) / 2 || 1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const grad = ctx.createLinearGradient(
      cx - ux * hw, cy - uy * hh,
      cx + ux * hw, cy + uy * hh,
    );
    const n = colors.length;
    for (let i = 0; i < n; i++) {
      const stop = n === 1 ? 0 : i / (n - 1);
      grad.addColorStop(stop, colors[i].toRGBAString(alpha));
    }
    return grad;
  }

  drawVMobject(mob: any): void {
    const { ctx, camera } = this;
    if (mob.points.length === 0) return;

    const proportion = mob.strokeEnd ?? 1;
    const startProportion = mob.strokeStart ?? 0;
    const opacity = mob.opacity ?? 1;
    const lineJoin: CanvasLineJoin = mob.lineJoin ?? "round";
    const lineCap: CanvasLineCap = mob.lineCap ?? "round";

    // Fill (only meaningful when the whole path is present).
    const fillOpacity = mob.fillOpacity ?? 0;
    if (fillOpacity > 0 && proportion >= 1) {
      ctx.beginPath();
      this.tracePath(mob, 1);
      ctx.closePath();
      const alpha = fillOpacity * opacity;
      this._gradientMatrix = null;
      const grad = this._buildGradient(mob, alpha);
      ctx.fillStyle = grad ?? mob.fillColor.toRGBAString(alpha);
      const matrix = this._gradientMatrix as number[] | null;
      if (matrix) {
        // The path is traced already, so this moves the paint only.
        ctx.save();
        ctx.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
        ctx.fill(mob.fillRule ?? "evenodd");
        ctx.restore();
      } else ctx.fill(mob.fillRule ?? "evenodd");
    }

    // Background stroke: a wider stroke drawn under the main stroke.
    const bgWidth = mob.backgroundStrokeWidth ?? 0;
    const bgOpacity = mob.backgroundStrokeOpacity ?? 1;
    if (bgWidth > 0 && bgOpacity > 0 && mob.backgroundStrokeColor) {
      ctx.beginPath();
      this.tracePath(mob, proportion, startProportion, closesCorners(mob, proportion, startProportion));
      ctx.strokeStyle = mob.backgroundStrokeColor.toRGBAString(bgOpacity * opacity);
      ctx.lineWidth = bgWidth * camera.strokeScale();
      ctx.lineJoin = lineJoin;
      ctx.lineCap = lineCap;
      this._strokeOutline(mob, mob.backgroundStrokeColor, bgOpacity * opacity, bgWidth * camera.strokeScale(), startProportion);
    }

    // Main stroke.
    const strokeOpacity = mob.strokeOpacity ?? 1;
    const strokeWidth = mob.strokeWidth ?? 0;
    if (strokeWidth > 0 && strokeOpacity > 0) {
      ctx.beginPath();
      this.tracePath(mob, proportion, startProportion, closesCorners(mob, proportion, startProportion));
      ctx.strokeStyle = mob.strokeColor.toRGBAString(strokeOpacity * opacity);
      ctx.lineWidth = strokeWidth * camera.strokeScale();
      ctx.lineJoin = lineJoin;
      ctx.lineCap = lineCap;
      this._strokeOutline(mob, mob.strokeColor, strokeOpacity * opacity, strokeWidth * camera.strokeScale(), startProportion);
    }
  }

  // ctx.stroke() with the mobject's dashes and miter limit, when it has any.
  // Both are put back, as nothing else here sets them.
  private _strokeOutline(mob: any, color: Color, alpha: number, width: number, startProportion: number): void {
    const { ctx, camera } = this;
    const found = mob.strokeDash
      ? dashInPixels(mob, { project: (p) => camera.toPixel(p), width: camera.pixelWidth, height: camera.pixelHeight, canvas: ctx.canvas?.width > 0 ? ctx.canvas : undefined, budget: this._dashBudget }, width, startProportion)
      : null;
    const dash = found && "lengths" in found ? found : null;
    const share = found && "share" in found ? found.share : 1;
    if (share < 1) ctx.strokeStyle = color.toRGBAString(alpha * share);
    if (dash) {
      ctx.setLineDash(dash.lengths);
      ctx.lineDashOffset = dash.offset;
    }
    const miterLimit = drawnMiterLimit(mob);
    if (miterLimit) ctx.miterLimit = miterLimit;
    ctx.stroke();
    if (miterLimit) ctx.miterLimit = 10;
    if (dash) {
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
  }
}
