// Path-versus-box helpers for the `crossing` and `covered` inspection checks
// (#172). Pure geometry over flattened polylines in one space; no scene access.

import type { Point, Rect } from "./geometry.ts";

/**
 * Liang-Barsky: the part of the segment a->b inside the closed box, as
 * parameters [t0, t1] along the segment, or null when it misses the box.
 */
export function clipSegmentToRect(a: Point, b: Point, r: Rect): [number, number] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.width - a.x, a.y - r.y, r.y + r.height - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
  }
  return t0 <= t1 ? [t0, t1] : null;
}

/** Even-odd point-in-polygon over several (implicitly closed) subpaths. */
export function pointInSubpathsEvenOdd(pt: Point, subpaths: ReadonlyArray<ReadonlyArray<Point>>): boolean {
  let inside = false;
  for (const sp of subpaths) {
    const n = sp.length;
    if (n < 3) continue;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = sp[i], b = sp[j];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** Axis-aligned bounds of subpaths (null when empty). */
export function subpathsBounds(subpaths: ReadonlyArray<ReadonlyArray<Point>>): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sp of subpaths) for (const p of sp) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return minX > maxX ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
