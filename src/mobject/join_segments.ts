// The line segments of a contour, as marching squares finds them, joined to paths.
import { VMobject } from "./VMobject.ts";
import * as V from "../core/math/vector.ts";

/** Make `mobject` one path of `segments`, with a subpath for each chain of segments that meet. */
export function joinSegments<T extends VMobject>(mobject: T, segments: number[][][], smooth = false): T {
  mobject.points = [];
  mobject.subpathStarts = [];
  for (const path of stitch(segments)) {
    if (path.length < 2) continue;
    const tmp = new VMobject();
    if (smooth) tmp.setPointsSmoothly(path);
    else tmp.setPointsAsCorners(path);
    mobject.subpathStarts.push(mobject.points.length);
    for (const p of tmp.points) mobject.points.push(V.clone(p));
  }
  if (mobject.subpathStarts.length === 0) mobject.subpathStarts = [0];
  return mobject;
}

/** Greedily chain segments whose endpoints coincide into polylines. */
function stitch(segments: number[][][]): number[][][] {
  const eps = 1e-6;
  const same = (a: number[], b: number[]) =>
    Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;

  const used = new Array(segments.length).fill(false);
  const paths: number[][][] = [];

  for (let s = 0; s < segments.length; s++) {
    if (used[s]) continue;
    used[s] = true;
    const path: number[][] = [segments[s][0], segments[s][1]];

    // Extend forward.
    let extended = true;
    while (extended) {
      extended = false;
      const tail = path[path.length - 1];
      for (let k = 0; k < segments.length; k++) {
        if (used[k]) continue;
        const [a, b] = segments[k];
        if (same(a, tail)) { path.push(b); used[k] = true; extended = true; break; }
        if (same(b, tail)) { path.push(a); used[k] = true; extended = true; break; }
      }
    }
    // Extend backward.
    extended = true;
    while (extended) {
      extended = false;
      const head = path[0];
      for (let k = 0; k < segments.length; k++) {
        if (used[k]) continue;
        const [a, b] = segments[k];
        if (same(b, head)) { path.unshift(a); used[k] = true; extended = true; break; }
        if (same(a, head)) { path.unshift(b); used[k] = true; extended = true; break; }
      }
    }
    paths.push(path);
  }
  return paths;
}
