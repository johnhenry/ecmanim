// WebGL renderer backed by Three.js. Reuses the exact same Scene / mobjects /
// animations as the Canvas-2D backend — only the draw step differs. Fills become
// vertex-colored triangle meshes, strokes become line segments, text becomes
// billboard sprites, all uploaded to the GPU. This gives a hardware depth buffer
// (perfect interpenetration for free), MSAA, and real-time interactivity.
//
// THREE is injected (not imported) so this module stays out of non-WebGL builds
// and can be unit-tested with a mock.

import { drawing, familyDrawn, partsDrawn } from "../core/drawn_parts.ts";
import * as V from "../core/math/vector.ts";
import { backgroundAlpha, backgroundRgb } from "../core/background.ts";
import { dotMesh } from "./dot_shader.ts";
import { collectBuffers, layersInOrder, type CollectedBuffers } from "./geometry_util.ts";
import { setShaderUniforms, shaderErrorText, shaderGeometry, shaderMaterial } from "./shader_quad.ts";
import { isCutAway, shaded, solidView } from "./solid_look.ts";
import type { SolidView } from "./solid_look.ts";
import { highlightPlaces } from "./fixed_with.ts";
import { ThreeEnvironment, ThreeShadows } from "./three_shadows.ts";
import { makeBezierStrokeMaterial, buildStrokeGeometry } from "./bezier_shader.ts";
import { buildTextAtlas } from "./text_atlas.ts";
import { loadPostModules, buildComposer } from "./three_post.ts";
import type { PostProcessingConfig, PostModules, BuiltComposer } from "./three_post.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { logMessage } from "../core/log.ts";

export interface ThreeRendererOptions {
  camera?: any;
  background?: string;
  canvas?: any;
  antialias?: boolean;
  // false: draw a background that is not opaque in its colour without the alpha,
  // for a canvas that is recorded into a file without an alpha channel. By
  // default the canvas is as transparent as the background.
  alpha?: boolean;
  // Stroke rendering path. 'line' (default) = thin 1px THREE.LineSegments,
  // matching the original behavior. 'sdf' = thick, anti-aliased screen-space
  // signed-distance strokes via the bezier shader material.
  strokeMode?: "line" | "sdf";
  // Half/full pixel width for the SDF stroke path.
  strokeWidth?: number;
  // Enable GPU lighting for fill meshes (MeshStandardMaterial + normals + a
  // directional/ambient light). Default false keeps baked-color MeshBasicMaterial.
  lit?: boolean;
  // Post-processing pass config (src/renderer/three_post.ts): bloom/film/
  // glitch/LUT/SMAA/custom shaders. Stored here; the actual (async) module
  // loading happens via enablePostProcessing() -- the entrypoints
  // (browser-three play/record, node-gl harness) await it before rendering.
  postProcessing?: PostProcessingConfig;
  [key: string]: any;
}

// Default scene light direction, matching the CPU shading normal.
const LIGHT_DIR: [number, number, number] = V.normalize([-1, -1, 1]) as [number, number, number];

// Render order of the first fixed-in-frame / fixed-orientation object; later
// ones count up from here.
const FIXED_RENDER_ORDER = 100000;
/** What is drawn after everything that has a depth. `inPlace`: without a depth test, where it is in the scene. */
interface FixedEntry { mob: any; fixedInFrame: boolean; label: any; inPlace?: boolean }

export class ThreeRenderer {
  THREE: any;
  camera: any;
  background: string;
  renderer: any;
  scene: any;
  group: any;
  threeCamera: any;
  strokeMode: "line" | "sdf";
  strokeWidth: number;
  lit: boolean;
  // Whether the canvas has an alpha channel, because the background is not opaque.
  private _clear: boolean;
  private _post: BuiltComposer | null = null;
  private _postConfig?: PostProcessingConfig;
  // Mobjects already warned about (see _warnUnsupported() below) -- a WeakSet
  // so a long render doesn't log the same warning once per frame.
  private _warnedUnsupported = new WeakSet<object>();
  // The 3D view syncCamera() last set: look-at point, total roll and zoom.
  private _view3D: { center: number[]; gamma: number; zoom: number } | null = null;
  // The default directional + ambient pair (_addLights), and the group holding
  // the Three lights built from light mobjects (_syncLights).
  private _defaultLights: any[] = [];
  private _lightGroup: any = null;
  private _shadows: ThreeShadows | null = null;
  private _environment: ThreeEnvironment | null = null;

  constructor(THREE: any, opts: ThreeRendererOptions = {}) {
    this.THREE = THREE;
    this.camera = opts.camera;
    this.background = opts.background ?? "#000000";
    this.strokeMode = opts.strokeMode ?? "line";
    this.strokeWidth = opts.strokeWidth ?? 4;
    this.lit = opts.lit ?? false;
    this._postConfig = opts.postProcessing;

    // Pass our 0..1 colors straight through (no linear/sRGB conversion) so the
    // WebGL output matches the CPU renderer.
    if (THREE.ColorManagement) THREE.ColorManagement.enabled = false;

    const see = backgroundAlpha(this.background);
    this._clear = see < 1 && opts.alpha !== false;
    this.renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: opts.antialias ?? true, ...(this._clear ? { alpha: true } : {}) });
    // The other half of "straight through": by default the materials convert to sRGB on the way to the canvas.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace ?? "srgb-linear";
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.camera.pixelWidth, this.camera.pixelHeight, false);

    this.scene = new THREE.Scene();
    this._setBackground(this.background);
    this._firstBackground = this._shownBackground = this.camera?.background;
    this.group = new THREE.Group();
    this.scene.add(this.group);
    if (this.lit) this._addLights();
    this.threeCamera = this._makeCamera();
  }

  // What the camera had at first, and what is shown now: a scene can give it another one.
  private _firstBackground: unknown;
  private _shownBackground: unknown;

  private _setBackground(background: string): void {
    const { THREE } = this, see = backgroundAlpha(background);
    if (see < 1) {
      // THREE.Color has no alpha, and cannot read "#rrggbbaa" or "transparent".
      const [r, g, b] = backgroundRgb(background);
      const color = new THREE.Color(r / 255, g / 255, b / 255);
      this.scene.background = this._clear ? null : color;
      if (this._clear) this.renderer.setClearColor(color, see);
    } else {
      this.scene.background = new THREE.Color(background);
    }
  }

  // Add a directional + ambient light matching the CPU shading light direction,
  // used when `lit` is enabled and fills render with MeshStandardMaterial. A
  // surface that faces the light has its own colour: three divides by PI, and
  // the two add up to PI.
  _addLights(): void {
    const { THREE } = this;
    const dir = new THREE.DirectionalLight(0xffffff, 0.74 * Math.PI);
    // Light points toward the origin from the LIGHT_DIR side.
    dir.position.set(LIGHT_DIR[0], LIGHT_DIR[1], LIGHT_DIR[2]);
    this.scene.add(dir);
    const ambient = new THREE.AmbientLight(0xffffff, 0.26 * Math.PI);
    this.scene.add(ambient);
    this._defaultLights = [dir, ambient];
  }

  // Light mobjects (src/mobject/lights.ts) in the scene replace the default
  // pair above for as long as there are any; with none, the default pair is
  // used exactly as before. The Three lights are rebuilt each frame from the
  // mobjects, so a light can be moved, recoloured and animated like any other
  // mobject. Without `lit`, fills use an unlit material and lights can do
  // nothing: warn once per light.
  _syncLights(mobjects: any[]): void {
    this._shadows?.reset();
    let lights: any[] | null = null;
    for (const root of mobjects) {
      if (!root) continue;
      // Cheap for the common case: only walk a family that can hold a light.
      if (!root._isLight && !(root.submobjects && root.submobjects.length)) continue;
      const family = familyDrawn(root);
      for (const m of family) if (m && m._isLight) (lights ??= []).push(m);
    }
    if (!this.lit) {
      if (lights) {
        for (const l of lights) {
          if (this._warnedUnsupported.has(l)) continue;
          this._warnedUnsupported.add(l);
          logMessage("WARNING",
            `[ecmanim] ThreeRenderer (WebGL): ${l.constructor?.name ?? "light"} has no effect because the renderer was ` +
            "created without `lit: true` (see docs/renderers.md).",
          );
        }
      }
      return;
    }
    const surroundings = lights?.filter((l) => l.lightType === "environment") ?? [];
    if (surroundings.length || this._environment) {
      (this._environment ??= new ThreeEnvironment()).set(this.THREE, this.scene, surroundings.at(-1) ?? null, this.is3D());
      if (surroundings.length > 1 && !this._warnedUnsupported.has(surroundings[0])) {
        this._warnedUnsupported.add(surroundings[0]);
        logMessage("WARNING", "[ecmanim] ThreeRenderer (WebGL): a scene has one EnvironmentLight at a time; the last one is used.");
      }
    }
    const useDefault = !lights;
    for (const d of this._defaultLights) d.visible = useDefault;
    if (!lights) {
      if (this._lightGroup) this._lightGroup.clear();
      return;
    }
    const { THREE } = this;
    if (!this._lightGroup) {
      this._lightGroup = new THREE.Group();
      this.scene.add(this._lightGroup);
    }
    this._lightGroup.clear();
    for (const l of lights) {
      const c = l.color ?? { r: 1, g: 1, b: 1 };
      const color = new THREE.Color(c.r ?? 1, c.g ?? 1, c.b ?? 1);
      // A light's opacity scales its brightness, so FadeIn / FadeOut work on it.
      const intensity = l.intensity * (l.opacity ?? 1);
      let light: any;
      if (l.lightType === "ambient") {
        light = new THREE.AmbientLight(color, intensity);
      } else if (l.lightType === "sun") {
        light = new THREE.DirectionalLight(color, intensity);
      } else if (l.lightType === "point") {
        light = new THREE.PointLight(color, intensity, l.distance, l.decay);
      } else if (l.lightType === "spot") {
        light = new THREE.SpotLight(color, intensity, l.distance, l.angle, l.penumbra, l.decay);
      } else {
        continue;
      }
      if (l.lightType !== "ambient") light.position.set(l.position[0], l.position[1], l.position[2]);
      if (light.target && (l.lightType === "sun" || l.lightType === "spot")) {
        light.target.position.set(l.lookAt[0], l.lookAt[1], l.lookAt[2]);
        // The target must be in the scene graph for its world matrix to update.
        this._lightGroup.add(light.target);
      }
      if (l.castShadow && l.lightType !== "ambient") (this._shadows ??= new ThreeShadows(THREE, this.renderer)).add(l, light);
      this._lightGroup.add(light);
    }
  }

  is3D(): boolean {
    return typeof this.camera.projectionDepth === "function";
  }

  _makeCamera(): any {
    const { THREE, camera } = this;
    if (this.is3D()) {
      const fov = (2 * Math.atan((camera.frameHeight / 2) / camera.focalDistance) * 180) / Math.PI;
      return new THREE.PerspectiveCamera(fov, camera.pixelWidth / camera.pixelHeight, 0.01, camera.focalDistance * 40 + 200);
    }
    const w = camera.frameWidth / 2, h = camera.frameHeight / 2;
    return new THREE.OrthographicCamera(-w, w, h, -h, -1000, 1000);
  }

  // Position the Three camera to reproduce ThreeDCamera's phi/theta/focal view.
  syncCamera(): void {
    const { camera, threeCamera } = this;
    // Sync frameCenter/Width/Height/rotation from a MovingCameraScene frame
    // mobject (no-op when `camera.frame` is unset), as Canvas/SVG renderers do.
    camera.preRender?.();
    let center = camera.frameCenter ?? [0, 0, 0];
    // Camera roll (radians) from a rotated frame; 0 when unset.
    let roll = camera.rotation ?? 0;
    // Camera-motion effects (addEffect): undefined unless evaluated, so the
    // no-effect path below is untouched.
    const fxOff = camera.effectOffset as [number, number] | undefined;
    let zoom = camera.zoom ?? 1;
    if (fxOff !== undefined) {
      zoom *= Math.exp(camera.effectLogZoom ?? 0);
      roll += this.is3D() ? 0 : (camera.effectRoll ?? 0);
    }
    if (this.is3D()) {
      // Inverse of ThreeDCamera.toCameraSpace: rotate camera-space basis into
      // world. gamma (roll) is applied first about the view axis (camera-space z),
      // then the phi/theta rotations, matching toCameraSpace's inverse order.
      const gamma = (camera.gamma ?? 0) + roll + (fxOff !== undefined ? (camera.effectRoll ?? 0) : 0);
      const rot = (v: number[]) => V.rotateVector(
        V.rotateVector(V.rotateVector(v, gamma, [0, 0, 1]), camera.phi, [1, 0, 0]),
        camera.theta + 90 * V.DEGREES, [0, 0, 1],
      );
      // Effect offset is a camera-space shift of eye AND target.
      if (fxOff !== undefined) center = V.add(center, rot([fxOff[0], fxOff[1], 0]));
      // Kept for the fixed-in-frame / fixed-orientation pass (_addFixed).
      this._view3D = { center, gamma, zoom };
      const eye = V.add(center, rot([0, 0, camera.focalDistance]));
      const up = rot([0, 1, 0]);
      threeCamera.position.set(eye[0], eye[1], eye[2]);
      threeCamera.up.set(up[0], up[1], up[2]);
      threeCamera.lookAt(center[0], center[1], center[2]);
      threeCamera.fov = (2 * Math.atan((camera.frameHeight / 2) / camera.focalDistance) * 180) / Math.PI;
      threeCamera.zoom = zoom;
    } else {
      if (fxOff !== undefined) center = [center[0] + fxOff[0], center[1] + fxOff[1], center[2] ?? 0];
      threeCamera.position.set(center[0], center[1], 100);
      // Camera rolled by +roll: its up axis is the world +y rotated by +roll.
      if (roll !== 0) threeCamera.up.set(-Math.sin(roll), Math.cos(roll), 0);
      else threeCamera.up.set(0, 1, 0);
      // Frustum follows the (possibly animated) frame size; identical to the
      // constructor's values when no frame is set.
      const hw = camera.frameWidth / 2, hh = camera.frameHeight / 2;
      threeCamera.left = -hw; threeCamera.right = hw;
      threeCamera.top = hh; threeCamera.bottom = -hh;
      threeCamera.lookAt(center[0], center[1], 0);
      threeCamera.zoom = zoom;
    }
    threeCamera.updateProjectionMatrix();
  }

  /** `time`: the time of the scene in seconds, for `uTime` of a `ShaderMobject`. Without it, the sum of the `dt` so far. */
  render(mobjects: any[], dt = 1 / 60, time?: number): void {
    this._time = time ?? this._time;
    drawing(mobjects, () => this._render(mobjects, dt));
    if (time === undefined) this._time += dt;
  }
  private _time = 0;
  /** The materials of the ShaderMobjects of the last frame: a new one would be compiled again. */
  private _shaders = new Map<any, any>();
  private _shadersUsed = new Set<any>();

  private _render(mobjects: any[], dt: number): void {
    this._warnUnsupported(mobjects);
    if (this.camera.background !== this._shownBackground) {
      this._shownBackground = this.camera.background;
      this._setBackground((this._shownBackground === this._firstBackground ? this.background : this._shownBackground) as string);
    }
    this._syncLights(mobjects);
    // Under a 3D camera, mobjects flagged fixed-in-frame or fixed-orientation
    // are left out of the scene geometry and drawn by _addFixed() below.
    const fixed = this.is3D() ? this._collectFixed(mobjects) : null;
    this.syncCamera();
    this._solid = solidView(this.camera, this.lit);
    const buf = collectBuffers(mobjects, fixed?.skip, this._solid);
    this._clearGroup();

    if (buf.clouds.length + buf.shaders.length && !this.is3D()) this._addLayers(layersInOrder(mobjects, this._solid));
    else this._addBuffers(buf);

    if (fixed) this._addFixed(fixed.entries);
    this._dropShaders();
    this._shadows?.fit(this.group);
    if (this._post) {
      // scene/threeCamera identities are stable across frames (only `group`
      // is rebuilt above; syncCamera mutates threeCamera in place), so the
      // RenderPass's captured references stay valid.
      this._post.update(dt);
      this._post.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.threeCamera);
    }
  }

  /** Everything in `buf`: fills, lines, text, images, meshes, dots. */
  private _addBuffers(buf: CollectedBuffers): void {
    if (buf.opaque.positions.length) this.group.add(this._mesh(buf.opaque, false, 1));
    for (const b of buf.transparent) this.group.add(this._mesh(b, true, b.alpha));
    for (const b of buf.materials) this.group.add(this._mesh(b, b.alpha < 1, b.alpha, b));
    if (buf.lines.positions.length) {
      this.group.add(this.strokeMode === "sdf" ? this._sdfStrokes(buf.lines) : this._lines(buf.lines));
    }
    if (buf.texts.length) {
      // Batched path: one atlas texture + one merged quad mesh for ALL text
      // mobjects (N draw calls -> 1). Only valid for a 2D-orthographic camera,
      // where a flat quad is visually identical to a billboarded sprite (the
      // camera always looks straight down -Z) -- a genuine 3D/perspective
      // camera still needs real per-mobject billboarding, so it keeps the
      // original per-sprite path. Falls back to per-sprite too if the atlas
      // can't build (headless, no document -- same case _textSprite() itself
      // already skips).
      const batched = this.is3D() ? null : this._batchedTextMesh(buf.texts.filter((t) => !t._clipPlanes?.length));
      if (batched) {
        this.group.add(batched);
      }
      for (const t of buf.texts) {
        if (batched && !t._clipPlanes?.length) continue;
        if (this.is3D() && isCutAway(t._clipPlanes, t.getCenter())) continue;
        const s = this._textSprite(t);
        if (s) this.group.add(this.is3D() ? s : this._cut(s, t));
      }
    }
    for (const im of buf.images) { const p = this._imageQuad(im); if (p) this.group.add(this._cut(p, im)); }
    for (const mesh of buf.meshes) this.group.add(this._mesh3D(mesh));
    const depth = this.is3D() ? (p: number[]) => this.camera.projectionDepth?.(p) ?? 0 : undefined;
    for (const cloud of buf.clouds) { const d = dotMesh(this.THREE, cloud, { depth }); if (d) this.group.add(this._cut(d, cloud)); }
    for (const mob of buf.shaders) this.group.add(this._shaderQuad(mob));
  }

  /** In 2D: each layer covers the ones before it. Inside a layer it is as in _addBuffers(). */
  private _addLayers(layers: CollectedBuffers[]): void {
    let order = 0;
    for (const layer of layers) {
      const from = this.group.children.length;
      this._addBuffers(layer);
      const added = this.group.children.slice(from), solid = added.filter((o: any) => !o.material.transparent);
      const objects = [...solid, ...added.filter((o: any) => o.material.transparent)];
      for (const object of objects) {
        // Three.js draws what is transparent last, in this order.
        object.material.transparent = true;
        object.renderOrder = ++order;
      }
      const [first] = objects;
      if (!first) continue;
      const before = first.onBeforeRender;
      first.frustumCulled = false; // it has to run
      first.onBeforeRender = function (renderer: any, ...rest: any[]): void {
        renderer.state.buffers.depth.setMask(true); // the one before may not have written depth, and then none is cleared
        renderer.clearDepth();
        before?.call(this, renderer, ...rest);
      };
    }
  }

  // --- fixed-in-frame / fixed-orientation (3D camera only) -------------------
  // The same rule as CanvasRenderer.renderScene3D: a mobject is fixed when it
  // or an ancestor in the tree carries the flag, and fixed-in-frame wins when
  // both are set. Returns null when nothing is fixed, so the usual path runs
  // exactly as before.
  _collectFixed(mobjects: any[]): { entries: FixedEntry[]; skip: Set<any> } | null {
    const entries: FixedEntry[] = [], over: FixedEntry[] = [];
    const skip = new Set<any>();
    // `label` is the outermost mobject with a fixed orientation: its family is placed as one.
    const about = highlightPlaces(mobjects);
    const walk = (m: any, fixedInFrame: boolean, label: any): void => {
      const place = about?.get(m);
      const fif = fixedInFrame || !!m._fixedInFrame || !!place?.frame;
      const fo = label ?? place?.label ?? (m._fixedOrientation ? m : null);
      if ((fif || fo) && !m._isMesh3D && m.points && m.points.length) {
        entries.push({ mob: m, fixedInFrame: fif, label: fo });
        skip.add(m);
      } else if (m._depthTest === false && !m._isMesh3D && m.points?.length) {
        over.push({ mob: m, fixedInFrame: false, label: null, inPlace: true });
        skip.add(m);
      }
      for (const s of partsDrawn(m)) walk(s, fif, fo);
    };
    for (const m of mobjects) walk(m, false, null);
    // What only has no depth test comes first: the Canvas renderer draws the fixed ones last, too.
    return skip.size ? { entries: [...over, ...entries], skip } : null;
  }

  // Draw the fixed mobjects on the plane through the look-at point that faces
  // the camera. A point at camera-space (x, y) on that plane lands x * zoom
  // frame units right of the screen centre, so a fixed-in-frame mobject is
  // placed by its own frame coordinates, and a fixed-orientation mobject is
  // drawn flat around the spot its centre projects to, with its family (#482). They are drawn after
  // everything else, without depth testing, in tree order, as the Canvas
  // renderer draws them last.
  _addFixed(entries: FixedEntry[]): void {
    const view = this._view3D;
    if (!view) return;
    const { camera } = this;
    const { center, gamma, zoom } = view;
    const turn = 90 * V.DEGREES;
    const toWorld = (x: number, y: number): number[] => V.add(center, V.rotateVector(
      V.rotateVector(V.rotateVector([x, y, 0], gamma, [0, 0, 1]), camera.phi, [1, 0, 0]),
      camera.theta + turn, [0, 0, 1],
    ));
    const toCamera = (p: number[]): number[] => V.rotateVector(
      V.rotateVector(V.rotateVector(V.sub(p, center), -(camera.theta + turn), [0, 0, 1]), -camera.phi, [1, 0, 0]),
      -gamma, [0, 0, 1],
    );
    const frameCenter = camera.frameCenter ?? [0, 0, 0];

    type Piece = { kind: "fill" | "line"; alpha: number; positions: number[]; colors: number[] } | { kind: "object"; object: any };
    const pieces: Piece[] = [];
    const pushBuffer = (kind: "fill" | "line", alpha: number, b: { positions: number[]; colors: number[] }): void => {
      if (!b.positions.length) return;
      const last = pieces[pieces.length - 1];
      if (last && last.kind === kind && last.alpha === alpha) {
        for (const v of b.positions) last.positions.push(v);
        for (const v of b.colors) last.colors.push(v);
      } else {
        pieces.push({ kind, alpha, positions: b.positions.slice(), colors: b.colors.slice() });
      }
    };

    const centers = new Map<any, number[]>();
    for (const { mob, fixedInFrame, label, inPlace } of entries) {
      if (!fixedInFrame && (inPlace ? mob._isText : true) && isCutAway(mob._clipPlanes, (label ?? mob).getCenter())) continue;
      // Where the mobject's own (x, y) origin sits on the plane.
      let ax = 0, ay = 0, ox = frameCenter[0], oy = frameCenter[1];
      if (!fixedInFrame && !inPlace) {
        if (!centers.has(label)) centers.set(label, label.getCenter());
        const c = centers.get(label)!;
        const [cx, cy, cz] = toCamera(c);
        const denom = camera.focalDistance - cz;
        const k = camera.focalDistance / (Math.abs(denom) < 1e-3 ? 1e-3 * Math.sign(denom || 1) : denom);
        ax = cx * k; ay = cy * k; ox = c[0]; oy = c[1];
      }
      const place = (p: number[]): number[] => inPlace ? p : toWorld(ax + (p[0] - ox) / zoom, ay + (p[1] - oy) / zoom);

      if (mob._isText) {
        const sprite = this._textSprite(mob);
        if (sprite) {
          const at = place(mob.getCenter());
          sprite.position.set(at[0], at[1], at[2]);
          if (!inPlace) sprite.scale.set(sprite.scale.x / zoom, sprite.scale.y / zoom, 1);
          pieces.push({ kind: "object", object: sprite });
        }
        continue;
      }
      if (mob._isDotCloud) {
        const object = dotMesh(this.THREE, mob, { points: mob.points.map(place), scale: 1 / zoom });
        if (object) pieces.push({ kind: "object", object });
        continue;
      }
      // A stand-in with the placed points; style, subpaths and image are read
      // from the mobject itself.
      const proxy = Object.create(mob);
      // A fixed one is cut where it is in the frame, and placed then. Its planes do not turn with the camera.
      const cutFirst = fixedInFrame && mob._clipPlanes?.length && !mob._isImage;
      if (!cutFirst) proxy.points = mob.points.map(place);
      proxy.submobjects = [];
      if (!inPlace && !cutFirst) proxy._clipPlanes = undefined;
      if (!inPlace) proxy._shading = proxy._material = undefined;
      if (mob._isImage) {
        const quad = this._imageQuad(proxy);
        if (quad) pieces.push({ kind: "object", object: inPlace ? this._cut(quad, mob) : quad });
        continue;
      }
      if (mob._isShader) {
        pieces.push({ kind: "object", object: this._shaderQuad(mob, mob.points.map(place), proxy._clipPlanes ?? []) });
        continue;
      }
      const buf = collectBuffers([proxy], undefined, inPlace ? this._solid : null);
      if (cutFirst) for (const b of [buf.opaque, ...buf.transparent, buf.lines]) for (let i = 0; i < b.positions.length; i += 3) b.positions.splice(i, 3, ...place(b.positions.slice(i, i + 3)));
      for (const b of buf.materials) pieces.push({ kind: "object", object: this._mesh(b, b.alpha < 1, b.alpha, b) });
      pushBuffer("fill", 1, buf.opaque);
      for (const t of buf.transparent) pushBuffer("fill", t.alpha, t);
      pushBuffer("line", 1, buf.lines);
    }

    pieces.forEach((piece, i) => {
      const object = piece.kind === "object"
        ? piece.object
        : piece.kind === "fill"
          ? this._mesh(piece, piece.alpha < 1, piece.alpha)
          : (this.strokeMode === "sdf" ? this._sdfStrokes(piece) : this._lines(piece));
      // Transparent pass + render order: after all scene geometry, in order.
      object.material.transparent = true;
      object.material.depthTest = false;
      object.material.depthWrite = false;
      object.renderOrder = FIXED_RENDER_ORDER + i;
      object.castShadow = object.receiveShadow = false;
      this.group.add(object);
    });
  }

  /** SceneRenderer-shaped alias for render(), satisfying the shared interface
   *  in scene_renderer.ts. Purely delegating -- render() remains the
   *  primary, unchanged public method. */
  renderFrame(mobjects: Mobject[]): void {
    this.render(mobjects);
  }

  // --- post-processing (src/renderer/three_post.ts) --------------------------
  // Async because the composer passes are dynamic "three/addons/..." imports;
  // call once before the render loop (browser-three play/record and the
  // node-gl harness both await it when options.postProcessing is set).
  async enablePostProcessing(config?: PostProcessingConfig, injectedModules?: PostModules): Promise<void> {
    const cfg = config ?? this._postConfig ?? {};
    this.disablePostProcessing();
    const modules = injectedModules ?? await loadPostModules(cfg, this._clear);
    this._post = buildComposer(
      this.THREE, modules, this.renderer, this.scene, this.threeCamera, cfg,
      { width: this.camera.pixelWidth, height: this.camera.pixelHeight }, this._clear,
    );
  }

  disablePostProcessing(): void {
    this._post?.dispose();
    this._post = null;
  }

  private _solid: SolidView | null = null;
  private _warnedMaterial = false;

  /** Cut an object along the clip planes of its mobject, for what is not made of triangles of ours. */
  private _cut(object: any, mob: any): any {
    if (!mob._clipPlanes?.length) return object;
    const { THREE } = this;
    this.renderer.localClippingEnabled = true;
    object.material.clippingPlanes = mob._clipPlanes.map((p: number[]) => {
      const length = Math.hypot(p[0], p[1], p[2]);
      return new THREE.Plane(new THREE.Vector3(p[0] / length, p[1] / length, p[2] / length), p[3] / length);
    });
    return object;
  }

  /** The colors of a mesh with `setShading()`, one for each corner. */
  private _meshColors(mob: any, color: number[], shading: number[], view: SolidView): any {
    const normals = mob._threeGeometryCache.getAttribute("normal");
    const at = new this.THREE.Matrix4().set(...(mob.transform as number[]));
    const turn = new this.THREE.Matrix3().getNormalMatrix(at);
    const n = new this.THREE.Vector3(), p = new this.THREE.Vector3(), colors: number[] = [];
    mob.vertexCoords.forEach((v: number[], i: number) => {
      n.fromBufferAttribute(normals, i).applyMatrix3(turn).normalize();
      p.set(v[0], v[1], v[2]).applyMatrix4(at);
      colors.push(...shaded(color, [p.x, p.y, p.z], [n.x, n.y, n.z], shading, view));
    });
    return new this.THREE.Float32BufferAttribute(colors, 3);
  }

  _mesh(buf: any, transparent: boolean, alpha: number, look: { roughness: number; metalness: number } = { roughness: 0.6, metalness: 0 }): any {
    const { THREE } = this;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(buf.positions, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(buf.colors, 3));
    let m: any;
    if (this.lit) {
      // Real GPU lighting: compute normals from the triangle soup and shade with
      // a physically-based standard material (vertex colors as albedo).
      g.computeVertexNormals();
      m = new THREE.MeshStandardMaterial({
        vertexColors: true, side: THREE.DoubleSide, roughness: look.roughness, metalness: look.metalness,
        transparent, opacity: transparent ? alpha : 1, depthWrite: !transparent,
      });
    } else {
      m = new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide,
        transparent, opacity: transparent ? alpha : 1, depthWrite: !transparent,
      });
    }
    const mesh = new THREE.Mesh(g, m);
    if (this._shadows?.on) this._shadows.cast(mesh, transparent ? alpha : 1);
    return mesh;
  }

  // Thick anti-aliased strokes via the screen-space SDF bezier material. Reuses
  // the same flat segment data (positions/colors) as the default line path.
  _sdfStrokes(buf: any): any {
    const { THREE, camera } = this;
    const geo = buildStrokeGeometry(THREE, buf.positions, null, buf.colors);
    const mat = makeBezierStrokeMaterial(THREE, {
      width: this.strokeWidth,
      resolution: [camera.pixelWidth, camera.pixelHeight],
    });
    return new THREE.Mesh(geo, mat);
  }

  _lines(buf: any): any {
    const { THREE } = this;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(buf.positions, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(buf.colors, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
  }

  _textSprite(mob: any): any {
    const { THREE } = this;
    if (typeof document === "undefined") return null; // headless / node: skip
    const lines = mob.text.split("\n");
    const fontPx = 64;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.font = `${mob.weight ?? "normal"} ${fontPx}px ${mob.font ?? "sans-serif"}`;
    const wPx = Math.max(1, ...lines.map((l: string) => ctx.measureText(l).width));
    canvas.width = Math.ceil(wPx);
    canvas.height = Math.ceil(fontPx * 1.3 * lines.length);
    const c2 = canvas.getContext("2d")!;
    c2.font = `${mob.weight ?? "normal"} ${fontPx}px ${mob.font ?? "sans-serif"}`;
    c2.textAlign = "center";
    c2.textBaseline = "middle";
    c2.fillStyle = mob.fillColor.toRGBAString((mob.fillOpacity ?? 1) * (mob.opacity ?? 1));
    lines.forEach((l: string, i: number) => c2.fillText(l, canvas.width / 2, fontPx * 1.3 * (i + 0.5)));
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const center = mob.getCenter();
    sprite.position.set(center[0], center[1], center[2]);
    const wh = mob.getHeight() || mob.fontSize || 0.5;
    sprite.scale.set(wh * (canvas.width / canvas.height), wh, 1);
    return sprite;
  }

  /**
   * ONE atlas texture + ONE merged quad mesh for every raster Text mobject
   * (converts N draw calls into 1). Returns null if no atlas could be built
   * (e.g. headless with no `document`), so the caller falls back to
   * _textSprite()'s per-mobject path.
   */
  _batchedTextMesh(texts: any[]): any {
    const { THREE } = this;
    const atlas = buildTextAtlas(texts);
    if (!atlas) return null;

    const positions: number[] = [];
    const uvs: number[] = [];
    for (const r of atlas.regions) {
      const [cx, cy, cz] = r.worldCenter;
      const hw = r.worldWidth / 2, hh = r.worldHeight / 2;
      const tl = [cx - hw, cy + hh, cz];
      const bl = [cx - hw, cy - hh, cz];
      const br = [cx + hw, cy - hh, cz];
      const tr = [cx + hw, cy + hh, cz];
      // Same winding/UV convention as _imageQuad(): [tl,bl,br] + [tl,br,tr].
      positions.push(...tl, ...bl, ...br, ...tl, ...br, ...tr);
      uvs.push(
        r.u0, r.v1, r.u0, r.v0, r.u1, r.v0,
        r.u0, r.v1, r.u1, r.v0, r.u1, r.v1,
      );
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    const tex = new THREE.CanvasTexture(atlas.canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    return new THREE.Mesh(g, mat);
  }

  // A textured quad built from the ImageMobject's four (possibly transformed)
  // corner points, so it lives correctly in 3D.
  _imageQuad(mob: any): any {
    const { THREE } = this;
    if (!mob.image) return null;
    const [tl, tr, br, bl] = mob.points;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([
      tl[0], tl[1], tl[2], bl[0], bl[1], bl[2], br[0], br[1], br[2],
      tl[0], tl[1], tl[2], br[0], br[1], br[2], tr[0], tr[1], tr[2],
    ], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1], 2));
    const tex = new THREE.Texture(mob.image);
    tex.needsUpdate = true;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: mob.opacity ?? 1, side: THREE.DoubleSide });
    return new THREE.Mesh(g, m);
  }

  _shaderQuad(mob: any, corners: number[][] = mob.points, planes: number[][] | undefined = mob._clipPlanes): any {
    const { THREE, camera } = this;
    const source = `${mob.fragmentShader}\0${mob.vertexShader}`;
    let material = this._shaders.get(mob);
    if (!material || material.userData.source !== source) {
      material?.dispose();
      this._watchShaderErrors();
      material = shaderMaterial(THREE, mob);
      material.userData = { keep: true, source };
      this._shaders.set(mob, material);
    }
    this._shadersUsed.add(mob);
    setShaderUniforms(material, mob, this._time, [camera.pixelWidth, camera.pixelHeight]);
    material.transparent = true;
    material.depthTest = true; // a frame of a scene can have switched it off
    const quad = new THREE.Mesh(shaderGeometry(THREE, corners, mob.points, planes), material);
    quad.frustumCulled = false; // a vertex shader can move the corners
    return quad;
  }

  private _dropShaders(): void {
    for (const [mob, material] of this._shaders) {
      if (this._shadersUsed.has(mob)) continue;
      material.dispose();
      this._shaders.delete(mob);
    }
    this._shadersUsed.clear();
  }

  /** An error in the shader of a ShaderMobject stops the render and names the line. three itself only writes to the console. */
  private _watchShaderErrors(): void {
    const debug = this.renderer.debug;
    if (!debug || debug.onShaderError) return;
    debug.onShaderError = (gl: any, program: any, vertex: any, fragment: any) => {
      for (const shader of [vertex, fragment]) {
        const log = gl.getShaderInfoLog(shader);
        const text = log && !gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shaderErrorText(gl.getShaderSource(shader), log) : null;
        if (text) throw new Error(text);
      }
      logMessage("ERROR", `[ecmanim] ThreeRenderer (WebGL): a shader does not compile.\n${[gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].filter(Boolean).join("\n")}`);
    };
  }

  // Mesh3D (src/mobject/mesh3d.ts) -- the GPU tier for imported meshes. The
  // built BufferGeometry (position/normal/index) is cached ON THE MOBJECT
  // (mob._threeGeometryCache, shared across copy() clones -- read-only-safe,
  // same reasoning as ImageMobject sharing its decoded bitmap) since the raw
  // vertex/face data never changes; only the transform does, applied here as
  // the THREE.Mesh's own matrix rather than baked into the geometry. Note:
  // _clearGroup() disposes every child's geometry every frame (the existing,
  // shared render-loop contract for ALL mesh types here, not new for Mesh3D)
  // -- so this still pays a GPU re-upload cost every frame, same as
  // everything else in this renderer; what the cache actually saves is the
  // CPU-side cost of rebuilding the typed arrays and recomputing normals,
  // which don't need redoing since the underlying mesh data is immutable.
  // A "never re-upload" cache would need a broader change to _clearGroup()'s
  // always-dispose-and-rebuild model, out of scope here.
  _mesh3D(mob: any): any {
    const { THREE } = this;
    if (!mob._threeGeometryCache) {
      const positions = new Float32Array(mob.vertexCoords.length * 3);
      for (let i = 0; i < mob.vertexCoords.length; i++) {
        const p = mob.vertexCoords[i];
        positions[i * 3] = p[0]; positions[i * 3 + 1] = p[1]; positions[i * 3 + 2] = p[2];
      }
      const index: number[] = [];
      for (const f of mob.facesList) {
        // Fan-triangulate in case a face has more than 3 vertices (OBJ/STL
        // import always emits triangles today, but this stays correct if a
        // future mesh source produces n-gon faces).
        for (let i = 1; i + 1 < f.length; i++) index.push(f[0], f[i], f[i + 1]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      mob._threeGeometryCache = g;
    }
    const col = mob.color ?? { r: 0.35, g: 0.77, b: 0.85 };
    const colorHex = new THREE.Color(col.r ?? 0.35, col.g ?? 0.77, col.b ?? 0.85);
    const material = this.lit
      ? new THREE.MeshStandardMaterial({ color: colorHex, side: THREE.DoubleSide,
        roughness: mob._material?.roughness ?? 0.6 * (1 - Math.min(1, Math.max(0, mob._shading?.[1] ?? 0))), metalness: mob._material?.metalness ?? 0 })
      : new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide });
    let geometry = mob._threeGeometryCache;
    if (mob._shading && this._solid && !this.lit) {
      // The cached geometry is shared with the copies of the mobject.
      geometry = geometry.clone();
      geometry.setAttribute("color", this._meshColors(mob, [colorHex.r, colorHex.g, colorHex.b], mob._shading, this._solid));
      material.vertexColors = true;
      material.color.set(0xffffff);
    }
    const threeMesh = this._cut(new THREE.Mesh(geometry, material), mob);
    if (mob._depthTest === false) {
      Object.assign(material, { transparent: true, depthTest: false });
      threeMesh.renderOrder = FIXED_RENDER_ORDER - 1;
    } else if (this._shadows?.on) this._shadows.cast(threeMesh);
    threeMesh.matrixAutoUpdate = false;
    threeMesh.matrix.set(...(mob.transform as number[]));
    return threeMesh;
  }

  // Per-mobject effects (blur/glow/dropShadow/colorAdjust/noise, added via
  // Mobject.addEffect()/blur()/glow()/etc. -- see Mobject.ts's "visual
  // effects" doc comment) and ParticleSystem instances render on the
  // Canvas-2D and SVG backends but have no implementation in this WebGL
  // backend at all (docs/renderers.md's renderer support table is the only
  // place this was previously documented). Without a runtime signal, a
  // caller exporting a scene through ThreeRenderer silently loses that
  // content with no error, no warning, nothing. Warn once per mobject
  // (WeakSet-deduped) so it's at least visible instead of silent.
  _warnUnsupported(mobjects: any[]): void {
    for (const root of mobjects) {
      const family = root ? familyDrawn(root) : [];
      for (const m of family) {
        if (!m) continue;
        // Preset children (Aura/Explosion/...) share one warning, keyed on the preset.
        const owner = m._isParticles ? (m._presetOwner ?? m) : m;
        if (this._warnedUnsupported.has(owner)) continue;
        if (m._material && !this.lit && !this._warnedMaterial) {
          this._warnedMaterial = true;
          logMessage("WARNING", "[ecmanim] ThreeRenderer (WebGL): setMaterial() has no effect because the renderer was created without `lit: true` (see docs/renderers.md).");
        }
        if (m._isParticles) {
          this._warnedUnsupported.add(owner);
          logMessage("WARNING",
            `[ecmanim] ThreeRenderer (WebGL): ${owner === m ? "ParticleSystem" : owner.constructor?.name ?? "particle preset"} ` +
            "is not supported and will not render (see docs/particles.md and docs/renderers.md). " +
            "Use the Canvas-2D backend for particle effects.",
          );
        } else if (m.effects && m.effects.length) {
          this._warnedUnsupported.add(m);
          const types = m.effects.map((e: any) => e.type).join(", ");
          logMessage("WARNING",
            `[ecmanim] ThreeRenderer (WebGL): unsupported effect(s) [${types}] on a ${m.constructor?.name ?? "mobject"} ` +
            "will not render (see docs/renderers.md). Use the Canvas-2D or SVG backend, or this renderer's own " +
            "post-processing pipeline (enablePostProcessing()), instead.",
          );
        }
      }
    }
  }

  _clearGroup(): void {
    for (const child of this.group.children) {
      if (child.geometry) child.geometry.dispose();
      if (child.material && !child.material.userData?.keep) {
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
      }
    }
    this.group.clear();
  }

  setSize(pixelWidth: number, pixelHeight: number): void {
    this.camera.pixelWidth = pixelWidth;
    this.camera.pixelHeight = pixelHeight;
    this.renderer.setSize(pixelWidth, pixelHeight, false);
    if (this.threeCamera.isPerspectiveCamera) this.threeCamera.aspect = pixelWidth / pixelHeight;
    this.threeCamera.updateProjectionMatrix();
    this._post?.setSize(pixelWidth, pixelHeight);
  }

  dispose(): void {
    this._clearGroup();
    this._dropShaders();
    this.disablePostProcessing();
    this._shadows?.dispose();
    this._environment?.dispose();
    this.renderer.dispose();
  }
}
