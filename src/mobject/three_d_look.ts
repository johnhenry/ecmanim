// How a mobject is lit, cut and stacked in a 3D scene (#160): `setShading()`, `setMaterial()`, the clip planes
// and the depth test of ManimGL. The values are properties of the mobject that exist only once they are set;
// src/renderer/solid_look.ts reads them.

/** What the light mobjects of a `lit: true` WebGL scene do with a surface. Both are 0 to 1. */
export interface SurfaceMaterial {
  /** 0 is a mirror, 1 has no shine at all. Default 0.6. */
  roughness?: number;
  /** 0 is plastic or stone, 1 is bare metal, which shows only what it reflects. Default 0. */
  metalness?: number;
}

/** @internal */
export interface ThreeDLook {
  /** [reflectiveness, gloss, shadow] */
  _shading?: number[];
  _material?: SurfaceMaterial;
  /** [x, y, z, threshold]: what is kept has `dot(point, [x, y, z]) + threshold >= 0`. */
  _clipPlanes?: number[][];
  /** Only ever `false`. */
  _depthTest?: boolean;
}

export const LOOK_KEYS = ["_shading", "_material", "_clipPlanes", "_depthTest"] as const;

/** ManimGL's default for surfaces, which fills in what a first `setShading()` leaves out. */
const SURFACE_SHADING = [0.3, 0.2, 0.4];
const isFace = (m: any): boolean => m?.baseColor !== undefined || m?.shadeIn3d === true;

export function withShading(m: any, values: Array<number | undefined>): number[] {
  const before: number[] = m._shading ?? (isFace(m) || isFace(m.submobjects?.[0]) ? SURFACE_SHADING : [0, 0, 0]);
  return before.map((old, i) => values[i] ?? old);
}

export function checkPlane(vect: number[], threshold: number, what: string): number[] {
  const plane = [vect?.[0], vect?.[1], vect?.[2] ?? 0, threshold];
  if (!plane.every(Number.isFinite) || !(plane[0] || plane[1] || plane[2])) {
    throw new TypeError(`${what} takes a direction [x, y, z] that is not zero, and a number: got ${JSON.stringify(vect)}, ${threshold}`);
  }
  return plane;
}

export function checkShare(name: string, value: number | undefined): void {
  if (value !== undefined && !(value >= 0 && value <= 1)) throw new RangeError(`${name} must be from 0 to 1, got ${value}`);
}

/** A part that is built again gets the look of the whole. */
export function copyLook(from: ThreeDLook, to: ThreeDLook): void {
  for (const key of LOOK_KEYS) if (from[key] !== undefined) (to as any)[key] = from[key];
}

/** The look between two states. What only one of them has changes at the end. */
export function interpolateLook(m: ThreeDLook, a: ThreeDLook, b: ThreeDLook, alpha: number): void {
  const between = (x: number, y: number): number => (alpha === 1 ? y : x + (y - x) * alpha);
  for (const key of LOOK_KEYS) {
    const from: any = a[key], to: any = b[key];
    if (from === undefined && to === undefined) continue;
    let value: any = alpha < 1 ? from : to;
    if (key === "_shading" && from && to) value = from.map((x: number, i: number) => between(x, to[i]));
    else if (key === "_clipPlanes" && from?.length && from.length === to?.length) value = from.map((p: number[], i: number) => p.map((x, k) => between(x, to[i][k])));
    else if (key === "_material" && from && to) value = { roughness: between(from.roughness ?? 0.6, to.roughness ?? 0.6), metalness: between(from.metalness ?? 0, to.metalness ?? 0) };
    if (value === undefined) delete m[key];
    else (m as any)[key] = value;
  }
}
