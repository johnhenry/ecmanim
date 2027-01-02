// Renderer-agnostic geometry extraction: turn the mobject tree into flat vertex
// buffers (triangles for fills, segments for strokes, a list for text). The
// CPU CanvasRenderer rasterizes these; the WebGL ThreeRenderer uploads them.
// Positions are world [x,y,z]; the camera projection happens downstream.

import { drawing, partsDrawn } from "../core/drawn_parts.ts";
import { bezier } from "../core/math/bezier.ts";
import { clipSegment, hasSolidLook, prepareNormals, solidTriangles } from "./solid_look.ts";
import type { SolidView } from "./solid_look.ts";

interface VertexBuffer {
  positions: number[];
  colors: number[];
}

interface TransparentBuffer extends VertexBuffer {
  alpha: number;
}

export interface CollectedBuffers {
  opaque: VertexBuffer;
  transparent: TransparentBuffer[];
  lines: VertexBuffer;
  texts: any[];
  images: any[];
  meshes: any[];
  /** With lights: the fills that have a roughness and a metalness of their own. */
  materials: Array<TransparentBuffer & { roughness: number; metalness: number }>;
  clouds: any[];
}

// Flatten a VMobject's subpaths into world-space polygon loops.
export function flattenMobject(mob: any): number[][][] {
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

const avg = (pts: number[][]): number[] => {
  let x = 0, y = 0, z = 0;
  for (const p of pts) { x += p[0]; y += p[1]; z += p[2]; }
  const n = pts.length || 1;
  return [x / n, y / n, z / n];
};

// Collect GPU-ready buffers from the mobject tree. Colors are 0..1 RGB.
//   { opaque:{positions,colors}, transparent:[{alpha,positions,colors}],
//     lines:{positions,colors}, texts:[mob,...] }
// `skip`: mobjects whose own geometry the caller draws some other way (their
// submobjects are still visited). Omitted, every mobject is collected.
export function collectBuffers(mobjects: any[], skip?: { has(m: any): boolean }, view: SolidView | null = null): CollectedBuffers {
  return drawing(mobjects, () => buffersOf(mobjects, skip, view));
}

/**
 * What to draw in 2D around the DotClouds of a scene, in the order of Canvas (`zIndex`, then the order in the scene):
 * all that comes before a cloud, the cloud, all that comes after it, and so on.
 */
export function layersAroundClouds(mobjects: any[], view: SolidView | null = null): CollectedBuffers[] {
  const parts: Array<{ mob: any; z: number }> = [];
  const walk = (mob: any, inherited: number): void => {
    const z = mob.zIndex ?? inherited;
    parts.push({ mob, z });
    for (const s of partsDrawn(mob)) walk(s, z);
  };
  for (const m of mobjects) walk(m, 0);
  parts.sort((a, b) => a.z - b.z);
  const layers: any[][] = [[]];
  for (const { mob } of parts) {
    if (mob._isDotCloud) layers.push([mob], []);
    else layers[layers.length - 1].push(mob);
  }
  return layers.filter((l) => l.length).map((l) => buffersOf(l, undefined, view, false));
}

/** `deep`: with the submobjects. */
function buffersOf(mobjects: any[], skip: { has(m: any): boolean } | undefined, view: SolidView | null, deep = true): CollectedBuffers {
  const opaque: VertexBuffer = { positions: [], colors: [] };
  const tBuckets = new Map<number, TransparentBuffer>(); // alpha(rounded) -> {alpha, positions, colors}
  const lines: VertexBuffer = { positions: [], colors: [] };
  const texts: any[] = [];
  const images: any[] = [];
  const meshes: any[] = [];
  const materials = new Map<string, CollectedBuffers["materials"][number]>();
  const clouds: any[] = [];

  const pushTri = (target: VertexBuffer, a: number[], b: number[], c: number[], ca: number[], cb: number[], cc: number[]): void => {
    target.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    target.colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };

  const walk = (m: any): void => {
    if (skip && skip.has(m)) {
      // drawn by the caller
    } else if (m._isMesh3D) {
      // Mesh3D's own `points` is only a cheap 8-corner bounding-box proxy
      // (src/mobject/mesh3d.ts), not real face geometry -- route it to its
      // own bucket instead of falling into the generic VMobject
      // fan-triangulation path below, which would otherwise draw that proxy
      // box as if it were the actual mesh.
      meshes.push(m);
    } else if (m._isDotCloud) {
      // A DotCloud's points are dot centres, not a path.
      clouds.push(m);
    } else if (m._isShader) {
      // ShaderMobject (src/mobject/shader_mobject.ts): its `points` are the
      // rectangle's corners, not a path. Its quad is not built yet (#161), so
      // nothing is collected; ThreeRenderer warns about it.
    } else if (m.points && m.points.length) {
      if (m._isText) {
        texts.push(m);
      } else if (m._isImage) {
        images.push(m);
      } else {
        const opacity = m.opacity ?? 1;
        const loops = flattenMobject(m);

        const fillAlpha = (m.fillOpacity ?? 0) * opacity;
        if (fillAlpha > 0 && m.fillColor) {
          let target = opaque;
          if (fillAlpha < 0.99) {
            const key = Math.round(fillAlpha * 100) / 100;
            if (!tBuckets.has(key)) tBuckets.set(key, { alpha: key, positions: [], colors: [] });
            target = tBuckets.get(key)!;
          }
          if (hasSolidLook(m)) {
            if (view?.lit && (m._material || m._shading)) {
              // Gloss makes a surface less rough. The other two are what the lights do by themselves.
              const roughness = m._material?.roughness ?? 0.6 * (1 - Math.min(1, Math.max(0, m._shading?.[1] ?? 0)));
              const metalness = m._material?.metalness ?? 0, alpha = target === opaque ? 1 : (target as TransparentBuffer).alpha;
              const key = [alpha, roughness, metalness].join();
              if (!materials.has(key)) materials.set(key, { alpha, roughness, metalness, positions: [], colors: [] });
              target = materials.get(key)!;
            }
            for (const [a, b, c] of solidTriangles(m, loops, view)) pushTri(target, a, b, c, a.slice(3), b.slice(3), c.slice(3));
          } else {
            const base = [m.fillColor.r, m.fillColor.g, m.fillColor.b];
            const vc = m._vertexColors; // 0..255 per loop vertex, or undefined
            for (const loop of loops) {
              const n = loop.length;
              if (n < 3) continue;
              const center = avg(loop);
              const colorAt = (i: number) => vc ? [vc[i][0] / 255, vc[i][1] / 255, vc[i][2] / 255] : base;
              let cc = base;
              if (vc) {
                cc = [0, 0, 0];
                for (let i = 0; i < n; i++) { cc[0] += vc[i][0] / 255 / n; cc[1] += vc[i][1] / 255 / n; cc[2] += vc[i][2] / 255 / n; }
              }
              for (let i = 0; i < n - 1; i++) {
                pushTri(target, center, loop[i], loop[i + 1], cc, colorAt(i), colorAt(i + 1));
              }
            }
          }
        }

        const strokeAlpha = (m.strokeOpacity ?? 1) * opacity;
        if ((m.strokeWidth ?? 0) > 0 && strokeAlpha > 0 && m.strokeColor) {
          const col = [m.strokeColor.r, m.strokeColor.g, m.strokeColor.b];
          for (const loop of loops) {
            for (let i = 0; i < loop.length - 1; i++) {
              const kept = m._clipPlanes ? clipSegment(loop[i], loop[i + 1], m._clipPlanes) : null;
              if (m._clipPlanes && !kept) continue;
              const [a, b] = kept ?? [loop[i], loop[i + 1]];
              lines.positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
              lines.colors.push(col[0], col[1], col[2], col[0], col[1], col[2]);
            }
          }
        }
      }
    }
    if (m._shading) prepareNormals(m, view);
    if (deep) for (const s of partsDrawn(m)) walk(s);
  };

  for (const m of mobjects) walk(m);
  return { opaque, transparent: [...tBuckets.values()], lines, texts, images, meshes, clouds, materials: [...materials.values()] };
}
