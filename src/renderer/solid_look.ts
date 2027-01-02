// What both 3D renderers do with the look of a mobject (src/mobject/three_d_look.ts): the light of ManimGL's
// `add_light`, worked out for each corner, and the cut along clip planes, made in the geometry itself.

import * as V from "../core/math/vector.ts";

export interface SolidView {
  /** Where the eye and the light are. */
  eye: number[];
  light: number[];
  /** One normal for each face, no smooth change across it. */
  flat?: boolean;
  /** The renderer has lights of its own: give the plain colors. */
  lit?: boolean;
  /** Filled by `prepareNormals`. */
  normals: Map<any, number[][]>;
}

/** The view of a 3D camera; null for a 2D one, where nothing is shaded. */
export function solidView(camera: any, lit = false): SolidView | null {
  if (typeof camera?.projectionDepth !== "function" || typeof camera.rayFromPixel !== "function") return null;
  const { origin, direction } = camera.rayFromPixel([camera.pixelWidth / 2, camera.pixelHeight / 2]);
  return {
    eye: V.sub(origin, V.scale(direction, camera.focalDistance)), light: camera.lightSource ?? [-7, -9, 10],
    flat: !!camera.flatShading, lit, normals: new Map(),
  };
}

/** Whether a mobject needs the triangles of this file instead of the renderer's own. */
export const hasSolidLook = (m: any): boolean => !!(m._shading || m._clipPlanes?.length || m._material);

/** ManimGL's formula. Colors are 0 to 1. */
export function shaded(color: number[], point: number[], normal: number[], shading: readonly number[], view: SolidView): number[] {
  const [reflectiveness, gloss, shadow] = shading;
  const toLight = V.normalize(V.sub(view.light, point)), toEye = V.normalize(V.sub(view.eye, point));
  const facing = V.dot(toLight, normal);
  const mirrored = V.sub(V.scale(normal, 2 * facing), toLight);
  const bright = Math.max(facing, 0) * reflectiveness + gloss * Math.exp(-3 * (1 - V.dot(mirrored, toEye)) ** 2);
  const dark = 1 - Math.max(-facing, 0) * shadow;
  return color.slice(0, 3).map((c) => Math.min(1, Math.max(0, (c + (1 - c) * bright) * dark)));
}

/** The normal of a flat loop (Newell); its length is twice the area. */
function areaVector(loop: number[][]): number[] {
  const n = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}
const unit = (v: number[]): number[] => { const l = V.length(v); return l < 1e-12 ? [0, 0, 0] : V.scale(v, 1 / l); };

/**
 * Normals for the faces of a solid or a surface: outward, and for a smooth `Surface` one for each corner, which
 * neighbors share. From the points as they are now, so a turned or bent surface is lit as it stands.
 */
export function prepareNormals(group: any, view: SolidView | null): void {
  const faces: any[] = (group.submobjects ?? []).filter((m: any) => m._shading && m.baseColor && m.points?.length > 3);
  if (!view || view.lit || !faces.length) return;
  const corners = faces.map((f) => f.points.filter((_: any, i: number) => i % 3 === 0) as number[][]);
  const areas = corners.map(areaVector);
  let middle = [0, 0, 0], count = 0;
  for (const c of corners) for (const p of c) { middle = V.add(middle, p); count++; }
  middle = V.scale(middle, 1 / count);
  const outward = corners.map((c, i) => V.dot(areas[i], V.sub(c[0], middle)));
  if (!faces.every((f) => f._uv)) {
    faces.forEach((f, i) => view.normals.set(f, [V.scale(unit(areas[i]), outward[i] < 0 ? -1 : 1)]));
    return;
  }
  // The faces of a Surface all turn the same way round: one sign for all, so an open one has no seam.
  const all = outward.reduce((a, b) => a + b, 0), size = outward.reduce((a, b) => a + Math.abs(b), 0);
  const sign = all < -1e-6 * size ? -1 : 1;
  const key = (p: number[]): string => p.map((x) => Math.round(x * 1e5)).join();
  const sums = new Map<string, number[]>();
  const smooth = group.smooth !== false && !view.flat;
  if (smooth) corners.forEach((c, i) => c.slice(0, -1).forEach((p) => sums.set(key(p), V.add(sums.get(key(p)) ?? [0, 0, 0], areas[i]))));
  faces.forEach((f, i) => {
    const own = V.scale(unit(areas[i]), sign);
    view.normals.set(f, smooth ? corners[i].map((p) => {
      const sum = sums.get(key(p))!;
      // Where a surface folds back on itself the sum says nothing.
      return V.length(sum) < 1e-9 ? own : V.scale(unit(sum), sign);
    }) : [own]);
  });
}

/** The color before light. A face keeps it in `baseColor`, unless someone gave it another fill since. */
function plainColor(m: any): number[] {
  const f = m.fillColor, b = m.baseColor;
  const fill = [f.r, f.g, f.b];
  if (!b) return fill;
  const base = [b.r, b.g, b.b], top = Math.max(...base), share = top > 0 ? Math.max(...fill) / top : 1;
  return share <= 1.001 && base.every((x, i) => Math.abs(x * share - fill[i]) < 0.01) ? base : fill;
}

export const planeDistance = (plane: readonly number[], p: number[]): number => p[0] * plane[0] + p[1] * plane[1] + (p[2] ?? 0) * plane[2] + plane[3];
export const isCutAway = (planes: number[][] | undefined, p: number[]): boolean => !!planes?.some((plane) => planeDistance(plane, p) < 0);

const mix = (a: number[], b: number[], t: number): number[] => a.map((x, i) => x + (b[i] - x) * t);

/** Keep the part of a convex polygon on the near side of each plane. A corner can carry more numbers than its point. */
export function clipPolygon(polygon: number[][], planes: number[][] | undefined): number[][] {
  for (const plane of planes ?? []) {
    const out: number[][] = [];
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length], da = planeDistance(plane, a), db = planeDistance(plane, b);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) out.push(mix(a, b, da / (da - db)));
    });
    polygon = out;
    if (polygon.length < 3) return [];
  }
  return polygon;
}

export function clipSegment(a: number[], b: number[], planes: number[][] | undefined): [number[], number[]] | null {
  for (const plane of planes ?? []) {
    const da = planeDistance(plane, a), db = planeDistance(plane, b);
    if (da < 0 && db < 0) return null;
    if (da < 0) a = mix(a, b, da / (da - db));
    else if (db < 0) b = mix(a, b, da / (da - db));
  }
  return [a, b];
}

/** The fill of a mobject as triangles whose corners are [x, y, z, r, g, b], lit and cut. */
export function solidTriangles(m: any, loops: number[][][], view: SolidView | null): number[][][] {
  const out: number[][][] = [], shading = view && !view.lit ? m._shading : undefined;
  const plain = shading || (view?.lit && (m._shading || m._material));
  const base = plain ? plainColor(m) : [m.fillColor.r, m.fillColor.g, m.fillColor.b];
  const baked = plain || view?.flat ? undefined : m._vertexColors;
  // A stand-in of the WebGL renderer has the mobject as its prototype.
  const normals = shading && (view!.normals.get(m) ?? view!.normals.get(Object.getPrototypeOf(m)));
  for (const loop of loops) {
    if (loop.length < 3) continue;
    const middle = V.scale(loop.reduce((a, p) => V.add(a, p), [0, 0, 0]), 1 / loop.length);
    const own = normals?.length === 1 ? normals[0] : unit(areaVector(loop));
    const corner = (p: number[], i: number): number[] => {
      const normal = normals?.length === loop.length ? normals[i] : own;
      const color = shading ? shaded(base, p, normal, shading, view!)
        : baked?.length === loop.length ? baked[i].map((c: number) => c / 255) : base;
      return [p[0], p[1], p[2], ...color];
    };
    const rim = loop.map(corner);
    const inMiddle = [...middle, ...[3, 4, 5].map((k) => rim.reduce((a, c) => a + c[k], 0) / rim.length)];
    for (let i = 0; i < rim.length; i++) {
      const piece = clipPolygon([inMiddle, rim[i], rim[(i + 1) % rim.length]], m._clipPlanes);
      for (let k = 1; k + 1 < piece.length; k++) out.push([piece[0], piece[k], piece[k + 1]]);
    }
  }
  return out;
}

/** What is left of the picture of a 2D camera, as a polygon in the scene. Empty when nothing is. */
export function visiblePart(camera: any, planes: number[][]): number[][] {
  const [cx, cy] = camera.frameCenter ?? [0, 0], r = 4 * (camera.frameWidth + camera.frameHeight) / Math.min(1, camera.zoom || 1);
  return clipPolygon([[cx - r, cy - r, 0], [cx + r, cy - r, 0], [cx + r, cy + r, 0], [cx - r, cy + r, 0]], planes);
}
