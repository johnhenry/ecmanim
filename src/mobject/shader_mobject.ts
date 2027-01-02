// ShaderMobject (#161): a rectangle filled by a user fragment shader.
//
// It holds the shader source, the uniforms and a rectangle (four corner
// points, so shift / scale / rotate and the bounding box work like any other
// mobject). Drawing it needs a GPU: the Three backend does it
// (src/renderer/shader_quad.ts). Like Mesh3D it has no CPU path, so the Canvas
// and SVG renderers draw nothing for it and warn once.

import { Mobject } from "./Mobject.ts";
import type { CopyOptions, MobjectConfig } from "./Mobject.ts";
import type { ValueTracker } from "./value_tracker.ts";

/** A uniform value: a float, a bool, or a vector / matrix as a flat array of numbers. */
export type ShaderUniformValue = number | boolean | number[];

/** What a uniform can be set to: a value, or where to take it from in each frame: a `ValueTracker`, or a function of the time of the scene in seconds. */
export type ShaderUniformSource = ShaderUniformValue | ValueTracker | ((time: number) => ShaderUniformValue);

export interface ShaderMobjectConfig extends MobjectConfig {
  /**
   * GLSL fragment shader source. Required. It can declare and use `uniform float uTime` (the time of the scene),
   * `uniform vec2 uResolution` (the size of the picture in pixels), `varying vec2 vUv` (0 to 1 over the rectangle) and
   * `varying vec3 vPoint` (the point of the scene). The opacity of the mobject acts on `gl_FragColor`, unless the
   * source uses `uniform float uOpacity` itself.
   */
  fragmentShader: string;
  /** GLSL vertex shader source. Default: none (the renderer's own full-quad vertex shader). */
  vertexShader?: string;
  /** Initial uniform values by name. Copied, so later changes to the object passed in have no effect. */
  uniforms?: Record<string, ShaderUniformSource>;
  /** Width of the rectangle in scene units. Default 4. */
  width?: number;
  /** Height of the rectangle in scene units. Default 4. */
  height?: number;
}

const isTracker = (value: unknown): value is ValueTracker => typeof (value as any)?.getValue === "function";

function checkUniform(name: string, value: unknown): ShaderUniformSource {
  if (typeof value === "function" || isTracker(value)) return value as ShaderUniformSource;
  return checkValue(name, value);
}

function checkValue(name: string, value: unknown): ShaderUniformValue {
  if (typeof name !== "string" || name === "") throw new TypeError("ShaderMobject: a uniform name must be a non-empty string");
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`ShaderMobject: uniform "${name}" must be finite, got ${value}`);
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === "number" && Number.isFinite(x))) {
    return value.slice();
  }
  throw new TypeError(`ShaderMobject: uniform "${name}" must be a finite number, a boolean, a non-empty array of finite numbers, a ValueTracker or a function of the time`);
}

export class ShaderMobject extends Mobject {
  /** Marks the GPU-only tier for the renderers (as `_isMesh3D` does). */
  _isShader = true;
  fragmentShader: string;
  vertexShader: string | null;
  /** Current uniforms. Change them with `setUniform` / `setUniforms`, which validate. */
  uniforms: Record<string, ShaderUniformSource>;

  constructor(config: ShaderMobjectConfig) {
    super(config);
    if (typeof config?.fragmentShader !== "string" || config.fragmentShader.trim() === "") {
      throw new TypeError("ShaderMobject: `fragmentShader` (GLSL source) is required");
    }
    if (config.vertexShader != null && typeof config.vertexShader !== "string") {
      throw new TypeError("ShaderMobject: `vertexShader` must be a string of GLSL source");
    }
    const width = config.width ?? 4;
    const height = config.height ?? 4;
    if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
      throw new RangeError(`ShaderMobject: width and height must be positive, got ${width} x ${height}`);
    }
    this.fragmentShader = config.fragmentShader;
    this.vertexShader = config.vertexShader ?? null;
    this.uniforms = {};
    for (const [name, value] of Object.entries(config.uniforms ?? {})) this.uniforms[name] = checkUniform(name, value);
    // The rectangle, centred on the origin: upper left, upper right, lower
    // right, lower left (the corner order ImageMobject uses).
    const hw = width / 2, hh = height / 2;
    this.points = [[-hw, hh, 0], [hw, hh, 0], [hw, -hh, 0], [-hw, -hh, 0]];
  }

  /** Set one uniform. An array value is copied. */
  setUniform(name: string, value: ShaderUniformSource): this {
    this.uniforms[name] = checkUniform(name, value);
    return this;
  }

  /** Set several uniforms at once. */
  setUniforms(values: Record<string, ShaderUniformSource>): this {
    for (const [name, value] of Object.entries(values)) this.setUniform(name, value);
    return this;
  }

  /** What a uniform is set to (an array is returned as a copy), or undefined if it was never set. */
  getUniform(name: string): ShaderUniformSource | undefined {
    const value = this.uniforms[name];
    return Array.isArray(value) ? value.slice() : value;
  }

  /** The values of all uniforms at a time of the scene, with those of trackers and functions. */
  uniformValues(time = 0): Record<string, ShaderUniformValue> {
    return Object.fromEntries(Object.entries(this.uniforms).map(([name, from]) => {
      if (typeof from === "function") return [name, checkValue(name, from(time))];
      if (!isTracker(from)) return [name, from];
      const value: any = from.getValue();
      return [name, checkValue(name, typeof value?.re === "number" ? [value.re, value.im] : value)];
    }));
  }

  /** As any mobject, and the uniforms that are numbers on both sides move too. */
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    for (const [name, b] of Object.entries(target.uniforms ?? {}) as Array<[string, any]>) {
      const a = start.uniforms?.[name];
      const between = (x: number, y: number): number => (alpha === 1 ? y : x + (y - x) * alpha);
      if (typeof a === "number" && typeof b === "number") this.uniforms[name] = between(a, b);
      else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) this.uniforms[name] = a.map((x, i) => between(x, b[i]));
      else this.uniforms[name] = alpha < 1 && a !== undefined ? a : b;
    }
    return this;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    c.uniforms = {};
    for (const [name, value] of Object.entries(this.uniforms)) c.uniforms[name] = Array.isArray(value) ? value.slice() : value;
    return c;
  }
}
