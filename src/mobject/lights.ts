// Light mobjects (#180, step 1): AmbientLight, SunLight, PointLight, SpotLight.
//
// A light is a mobject with no geometry (its `points` are empty, so the Canvas
// and SVG renderers draw nothing for it and it does not take part in bounding
// boxes). The Three.js backend reads lights from the scene: when a scene
// rendered with `lit: true` contains any, they replace the renderer's default
// directional + ambient pair; with none, the default pair is used as before.
// The Canvas renderer cannot use them (it shades 3D surfaces from the camera's
// single `lightSource`) and warns once per light.
//
// With `castShadow: true` the lights that come from somewhere throw shadows. An
// EnvironmentLight is a picture around the scene.
//
// A light is placed with `position` (and `lookAt` for the lights that aim).
// The usual transforms (shift, moveTo, rotate, scale, .animate) move both when
// called on the light. A transform called on a Group works on its members'
// points, so it does not move a light inside the group.

import { Mobject } from "./Mobject.ts";
import type { CopyOptions, MobjectConfig } from "./Mobject.ts";
import type { ColorLike } from "../core/types.ts";

export type LightType = "ambient" | "sun" | "point" | "spot" | "environment";

export interface LightConfig extends MobjectConfig {
  /** Light colour. Default white. */
  color?: ColorLike;
  /** Brightness, passed to Three.js as the light's `intensity`. */
  intensity?: number;
}

const vec3 = (v: number[] | undefined, what: string, fallback: number[]): [number, number, number] => {
  const p = v ?? fallback;
  if (!Array.isArray(p) || p.length < 2 || !p.every((x) => typeof x === "number" && Number.isFinite(x))) {
    throw new TypeError(`${what} must be a point [x, y, z] of finite numbers`);
  }
  return [p[0], p[1], p[2] ?? 0];
};
const num = (v: number | undefined, what: string, fallback: number, min = -Infinity): number => {
  const n = v ?? fallback;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min) throw new TypeError(`${what} must be a finite number${min > -Infinity ? ` >= ${min}` : ""} (got ${String(v)})`);
  return n;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: number[], b: number[], t: number): [number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** What a `SunLight`, `PointLight` or `SpotLight` takes for its shadows. */
export interface ShadowConfig {
  /** Filled shapes and meshes throw shadows in this light. Default false. */
  castShadow?: boolean;
  /** How dark the shadows are, 0 to 1. Default 1: none of this light gets there. */
  shadowStrength?: number;
  /** Width and height of the shadow map in pixels. More gives finer edges and takes longer. Default 2048. */
  shadowMapSize?: number;
}

/** Base class of the light mobjects. Not drawn; read by the Three.js renderer. */
export class LightMobject extends Mobject {
  /** Marks a light for the renderers. */
  readonly _isLight = true;
  lightType: LightType;
  intensity: number;
  /** Where the light is, in world coordinates. Unused by `AmbientLight`. */
  position: [number, number, number];
  /** The point a `SunLight` / `SpotLight` shines toward. */
  lookAt: [number, number, number];
  castShadow: boolean;
  shadowStrength: number;
  shadowMapSize: number;

  constructor(lightType: LightType, config: LightConfig, defaults: { intensity: number; position: number[] }) {
    super({ ...config, color: config.color ?? "#FFFFFF" });
    this.lightType = lightType;
    this.intensity = num(config.intensity, `${this.constructor.name}: intensity`, defaults.intensity, 0);
    this.position = vec3((config as any).position, `${this.constructor.name}: position`, defaults.position);
    this.lookAt = vec3((config as any).lookAt, `${this.constructor.name}: lookAt`, [0, 0, 0]);
    const shadow = config as ShadowConfig, name = this.constructor.name;
    this.castShadow = shadow.castShadow ?? false;
    this.shadowStrength = num(shadow.shadowStrength, `${name}: shadowStrength`, 1, 0);
    if (this.shadowStrength > 1) throw new TypeError(`${name}: shadowStrength must be between 0 and 1 (got ${this.shadowStrength})`);
    this.shadowMapSize = num(shadow.shadowMapSize, `${name}: shadowMapSize`, 2048, 1);
  }

  setIntensity(intensity: number): this {
    this.intensity = num(intensity, `${this.constructor.name}: intensity`, 0, 0);
    return this;
  }
  getPosition(): [number, number, number] { return [...this.position]; }
  setPosition(position: number[]): this {
    this.position = vec3(position, `${this.constructor.name}: position`, [0, 0, 0]);
    return this;
  }
  /** Aim the light at a point (`SunLight`, `SpotLight`). */
  pointAt(target: number[]): this {
    this.lookAt = vec3(target, `${this.constructor.name}: lookAt`, [0, 0, 0]);
    return this;
  }

  // --- a light has no points: transforms act on position / lookAt -----------
  // (getCenter, moveTo, nextTo, ... all measure this zero-size box).
  getBoundingBox() { return { min: [...this.position], max: [...this.position] }; }
  applyToPoints(fn: (p: number[]) => number[]): this {
    this.position = vec3(fn([...this.position]), "light position", [0, 0, 0]);
    this.lookAt = vec3(fn([...this.lookAt]), "light lookAt", [0, 0, 0]);
    return this;
  }
  applyPointsFunctionAboutPoint(fn: (points: number[][]) => number[][], aboutPoint?: number[]): this {
    const about = aboutPoint ?? this.position;
    const map = (p: number[]): [number, number, number] => {
      const q = fn([[p[0] - about[0], p[1] - about[1], p[2] - about[2]]])[0];
      return [q[0] + about[0], q[1] + about[1], q[2] + about[2]];
    };
    this.position = map(this.position);
    this.lookAt = map(this.lookAt);
    return this;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    c.position = [...this.position];
    c.lookAt = [...this.lookAt];
    return c;
  }

  /** Blend colour (base class), intensity, position and aim, so `.animate` and `Transform` work on a light. */
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (start?._isLight && target?._isLight) {
      this.intensity = lerp(start.intensity, target.intensity, alpha);
      this.position = lerp3(start.position, target.position, alpha);
      this.lookAt = lerp3(start.lookAt, target.lookAt, alpha);
      this.shadowStrength = lerp(start.shadowStrength, target.shadowStrength, alpha);
    }
    return this;
  }
}

export interface AmbientLightConfig extends LightConfig {}

/** Even light from every direction. Default intensity 0.35 (the renderer's default ambient level). */
export class AmbientLight extends LightMobject {
  constructor(config: AmbientLightConfig = {}) {
    super("ambient", config, { intensity: 0.35, position: [0, 0, 0] });
  }
}

export interface SunLightConfig extends LightConfig, ShadowConfig {
  /** Where the light comes from; it shines from here toward `lookAt`. Default `[-1, -1, 1]` normalised (the renderer's default light). */
  position?: number[];
  /** The direction the light travels. Sets `position` to the point 10 units back along it from `lookAt`. */
  direction?: number[];
  /** The point the light shines toward. Default the origin. */
  lookAt?: number[];
}

/** A directional light: parallel rays, like the sun (Three.js `DirectionalLight`). Default intensity 1. */
export class SunLight extends LightMobject {
  constructor(config: SunLightConfig = {}) {
    const { direction, ...rest } = config;
    if (direction !== undefined && config.position !== undefined) throw new Error("SunLight: give either position or direction, not both");
    const k = 1 / Math.sqrt(3);
    super("sun", rest, { intensity: 1, position: [-k, -k, k] });
    if (direction !== undefined) this.setDirection(direction);
  }
  /** Aim by direction of travel: the light sits 10 units back along it from `lookAt`. */
  setDirection(direction: number[]): this {
    const d = vec3(direction, "SunLight: direction", [0, 0, -1]);
    const len = Math.hypot(d[0], d[1], d[2]);
    if (!(len > 0)) throw new Error("SunLight: direction must not be the zero vector");
    this.position = [this.lookAt[0] - (d[0] / len) * 10, this.lookAt[1] - (d[1] / len) * 10, this.lookAt[2] - (d[2] / len) * 10];
    return this;
  }
}

export interface PointLightConfig extends LightConfig, ShadowConfig {
  /** Where the light is. Default `[0, 0, 3]`. */
  position?: number[];
  /** Range of the light; 0 (default) means no limit. */
  distance?: number;
  /** How fast the light dims with distance. Default 2 (physically based). */
  decay?: number;
}

/** A light that shines in all directions from one point (Three.js `PointLight`). Default intensity 1. */
export class PointLight extends LightMobject {
  distance: number;
  decay: number;
  constructor(config: PointLightConfig = {}) {
    super("point", config, { intensity: 1, position: [0, 0, 3] });
    this.distance = num(config.distance, "PointLight: distance", 0, 0);
    this.decay = num(config.decay, "PointLight: decay", 2, 0);
  }
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (typeof start?.distance === "number" && typeof target?.distance === "number") this.distance = lerp(start.distance, target.distance, alpha);
    if (typeof start?.decay === "number" && typeof target?.decay === "number") this.decay = lerp(start.decay, target.decay, alpha);
    return this;
  }
}

export interface SpotLightConfig extends PointLightConfig {
  /** The point the cone is aimed at. Default the origin. */
  lookAt?: number[];
  /** Half-angle of the cone, radians, up to PI / 2. Default PI / 6. */
  angle?: number;
  /** Share of the cone that fades out at the edge, 0 to 1. Default 0. */
  penumbra?: number;
}

/** A cone of light from one point toward `lookAt` (Three.js `SpotLight`). Default intensity 1. */
export class SpotLight extends LightMobject {
  distance: number;
  decay: number;
  angle: number;
  penumbra: number;
  constructor(config: SpotLightConfig = {}) {
    super("spot", config, { intensity: 1, position: [0, 0, 5] });
    this.distance = num(config.distance, "SpotLight: distance", 0, 0);
    this.decay = num(config.decay, "SpotLight: decay", 2, 0);
    this.angle = num(config.angle, "SpotLight: angle", Math.PI / 6, 0);
    if (this.angle > Math.PI / 2) throw new TypeError(`SpotLight: angle must be at most PI / 2 (got ${this.angle})`);
    this.penumbra = num(config.penumbra, "SpotLight: penumbra", 0, 0);
    if (this.penumbra > 1) throw new TypeError(`SpotLight: penumbra must be between 0 and 1 (got ${this.penumbra})`);
  }
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    for (const k of ["distance", "decay", "angle", "penumbra"] as const) {
      if (typeof start?.[k] === "number" && typeof target?.[k] === "number") this[k] = lerp(start[k], target[k], alpha);
    }
    return this;
  }
}

export interface EnvironmentLightConfig extends Omit<LightConfig, "color"> {
  /**
   * The picture of everything around the scene, twice as wide as high (equirectangular): something a canvas can draw
   * (an image, a canvas, an `ImageBitmap`), or a texture of Three.js, such as one from its `HDRLoader`.
   */
  image: any;
  /** Turns the picture about the vertical axis, radians. Default 0. */
  rotation?: number;
}

/**
 * Light from a picture around the scene (Three.js `scene.environment`). Metal and glossy surfaces mirror it
 * (`setMaterial()`), others get its light. The middle of the picture is where +x points. Default intensity 1.
 */
export class EnvironmentLight extends LightMobject {
  image: any;
  rotation: number;
  constructor(config: EnvironmentLightConfig) {
    const { image, rotation, ...rest } = config ?? ({} as EnvironmentLightConfig);
    super("environment", rest, { intensity: 1, position: [0, 0, 0] });
    if (image == null || typeof image !== "object") throw new TypeError("EnvironmentLight: image must be a loaded image, a canvas or a texture of Three.js");
    this.image = image;
    this.rotation = num(rotation, "EnvironmentLight: rotation", 0);
  }
  setRotation(rotation: number): this {
    this.rotation = num(rotation, "EnvironmentLight: rotation", 0);
    return this;
  }
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (typeof start?.rotation === "number" && typeof target?.rotation === "number") this.rotation = lerp(start.rotation, target.rotation, alpha);
    return this;
  }
}
