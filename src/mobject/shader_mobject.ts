// ShaderMobject (#161): a rectangle filled by a user fragment shader.
//
// This file is the data model only. A ShaderMobject holds the shader source,
// the uniforms and a rectangle (four corner points, so shift / scale / rotate
// and the bounding box work like any other mobject). Drawing it needs a GPU:
// like Mesh3D it has no CPU path, so the Canvas and SVG renderers draw nothing
// for it and warn once. The Three backend does not draw it yet either (the
// quad is the next slice of #161) and warns as well.

import { Mobject } from "./Mobject.ts";
import type { CopyOptions, MobjectConfig } from "./Mobject.ts";

/** A uniform value: a float, a bool, or a vector / matrix as a flat array of numbers. */
export type ShaderUniformValue = number | boolean | number[];

export interface ShaderMobjectConfig extends MobjectConfig {
  /** GLSL fragment shader source. Required. */
  fragmentShader: string;
  /** GLSL vertex shader source. Default: none (the renderer's own full-quad vertex shader). */
  vertexShader?: string;
  /** Initial uniform values by name. Copied, so later changes to the object passed in have no effect. */
  uniforms?: Record<string, ShaderUniformValue>;
  /** Width of the rectangle in scene units. Default 4. */
  width?: number;
  /** Height of the rectangle in scene units. Default 4. */
  height?: number;
}

function checkUniform(name: string, value: unknown): ShaderUniformValue {
  if (typeof name !== "string" || name === "") throw new TypeError("ShaderMobject: a uniform name must be a non-empty string");
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`ShaderMobject: uniform "${name}" must be finite, got ${value}`);
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === "number" && Number.isFinite(x))) {
    return value.slice();
  }
  throw new TypeError(`ShaderMobject: uniform "${name}" must be a finite number, a boolean or a non-empty array of finite numbers`);
}

export class ShaderMobject extends Mobject {
  /** Marks the GPU-only tier for the renderers (as `_isMesh3D` does). */
  _isShader = true;
  fragmentShader: string;
  vertexShader: string | null;
  /** Current uniform values. Change them with `setUniform` / `setUniforms`, which validate. */
  uniforms: Record<string, ShaderUniformValue>;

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
  setUniform(name: string, value: ShaderUniformValue): this {
    this.uniforms[name] = checkUniform(name, value);
    return this;
  }

  /** Set several uniforms at once. */
  setUniforms(values: Record<string, ShaderUniformValue>): this {
    for (const [name, value] of Object.entries(values)) this.setUniform(name, value);
    return this;
  }

  /** The current value of a uniform (an array is returned as a copy), or undefined if it was never set. */
  getUniform(name: string): ShaderUniformValue | undefined {
    const value = this.uniforms[name];
    return Array.isArray(value) ? value.slice() : value;
  }

  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    c.uniforms = {};
    for (const [name, value] of Object.entries(this.uniforms)) c.uniforms[name] = Array.isArray(value) ? value.slice() : value;
    return c;
  }
}
