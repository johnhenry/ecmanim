// Where a line that is laid between two mobjects meets the outline of one.
import { Mobject } from "./Mobject.ts";
import { VMobject } from "./VMobject.ts";
import * as V from "../core/math/vector.ts";

type XY = [number, number];
/** The control points of one curve, or a single point; `flat` when nothing bends. */
interface Piece { points: number[][]; flat: boolean }

/** Half the angle over which a line's end moves along a flat side, from one corner to the other. */
const BLEND = (5 * Math.PI) / 180;
/** Points looked at along a bent curve when the sides of the outline are searched. */
const SAMPLES = 16;

/** The largest values of a cubic's polynomial are at its ends or at these `t`, between 0 and 1. */
function turningPoints(a: number, b: number, c: number, d: number): number[] {
  // It reaches beyond its two ends only when a handle does.
  if (Math.max(b, c) <= Math.max(a, d)) return [];
  const from = b - a, slope = 2 * (c - 2 * b + a), bend = d - 3 * c + 3 * b - a;
  // Where bend t^2 + slope t + from is 0; also exact when bend is almost 0.
  const q = -(slope + (slope < 0 ? -1 : 1) * Math.sqrt(Math.max(0, slope * slope - 4 * bend * from))) / 2;
  return [q / bend, from / q].filter((t) => t > 0 && t < 1);
}

function pointAt([a, b, c, d]: number[][], t: number): number[] {
  const s = 1 - t;
  return a.map((_, i) => s * s * s * a[i] + 3 * s * s * t * b[i] + 3 * s * t * t * c[i] + t * t * t * d[i]);
}

function piecesOf(mobject: Mobject): Piece[] {
  const pieces: Piece[] = [];
  const single = (p: number[]) => { pieces.push({ points: [p], flat: true }); };
  for (const m of mobject.getFamily()) {
    if (m.getBoundingBox !== Mobject.prototype.getBoundingBox) {
      // Larger than its points, such as the dots of a DotCloud.
      const { min, max } = m.getBoundingBox();
      for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) single([x, y, z]);
    } else if (!(m instanceof VMobject)) {
      m.points.forEach(single);
    } else {
      for (const path of m.getSubpaths()) {
        if (path.length && path.length < 4) single(path[0]);
        for (let i = 0; i + 3 < path.length; i += 3) {
          const points = path.slice(i, i + 4), chord = V.sub(points[3], points[0]), length = V.length(chord);
          const off = (p: number[]) => V.length(V.cross(V.sub(p, points[0]), chord));
          pieces.push({ points, flat: off(points[1]) + off(points[2]) <= 1e-6 * length * length });
        }
      }
    }
  }
  return pieces;
}

/**
 * The point of `mobject` that is furthest in `direction` (a unit vector): on
 * the curves themselves, so it is on the outline of a circle too. CE takes the
 * furthest anchor, which its circles have eight of and the ones here four.
 *
 * A side that faces `direction` squarely gives its middle, and within a few
 * degrees of that the point moves on to the corner, so that the end of a line
 * does not jump when a square turns or slides past. In 3D, where the points
 * are not in one plane with `direction`, there is no such blend.
 */
export function outermostPoint(mobject: Mobject, direction: number[]): number[] {
  const pieces = V.length(direction) < 1e-12 ? [] : piecesOf(mobject);
  if (!pieces.length) return mobject.getCenter();

  const found: Array<[number, number[]]> = [];
  let best = -Infinity, low = Infinity, high = -Infinity;
  for (const { points, flat } of pieces) {
    const reach = points.map((p) => V.dot(p, direction));
    const add = (far: number, p: number[]) => { best = Math.max(best, far); found.push([far, p]); };
    add(reach[0], points[0]);
    if (points.length === 4) {
      add(reach[3], points[3]);
      if (!flat) for (const t of turningPoints(reach[0], reach[1], reach[2], reach[3])) { const p = pointAt(points, t); add(V.dot(p, direction), p); }
    }
    for (const p of points) { low = Math.min(low, p[2] ?? 0); high = Math.max(high, p[2] ?? 0); }
  }
  const near = best - 1e-9 * (1 + Math.abs(best));
  const tied = found.filter(([far]) => far >= near).map(([, p]) => p);
  const middle = [0, 1, 2].map((i) => {
    const values = tied.map((p) => p[i] ?? 0);
    return (values.reduce((x, y) => Math.min(x, y)) + values.reduce((x, y) => Math.max(x, y))) / 2;
  });
  if (Math.abs(direction[2] ?? 0) > 1e-9 || high - low > 1e-9 * (1 + Math.abs(high))) return middle;

  // From here on in the plane: `x` along the outline, `y` towards `direction`.
  const [dx, dy] = direction, flatten = (p: number[]): XY => [p[1] * dx - p[0] * dy, p[0] * dx + p[1] * dy];
  const start = tied.map(flatten).reduce((a, b) => (b[0] < a[0] ? b : a));
  const shift = sideShift(pieces.map(({ points, flat }) => ({ points: points.map(flatten), flat })), start);
  if (!shift) return middle;
  const [x, y] = [start[0] + shift[0], start[1] + shift[1]];
  return [y * dx - x * dy, y * dy + x * dx, middle[2]];
}

/**
 * How far to move from `start`, the outermost point (the first one, when a whole
 * side is), towards the other ends of the sides that almost face up.
 */
function sideShift(pieces: Piece[], start: XY): XY | undefined {
  // Only what is within the angle, seen from `start`, can be on such a side.
  const slope = Math.tan(BLEND), tiny = 1e-9 * (1 + Math.abs(start[0]) + Math.abs(start[1]));
  const close = pieces.filter(({ points }) => points.some(([x, y]) => start[1] - y <= Math.abs(x - start[0]) * slope + tiny));
  interface Sample { at: XY; of: Array<[piece: number, index: number]> }
  const samples: Sample[] = [];
  close.forEach(({ points, flat }, k) => {
    const n = points.length === 1 ? 0 : flat ? 1 : SAMPLES;
    for (let i = 0; i <= n; i++) samples.push({ at: (i === 0 ? points[0] : i === n ? points[3] : pointAt(points, i / n)) as XY, of: [[k, i]] });
  });
  samples.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);

  // The upper side of the convex outline, from left to right.
  const hull: Sample[] = [];
  for (const s of samples) {
    const last = hull[hull.length - 1];
    if (last && Math.abs(s.at[0] - last.at[0]) <= tiny && Math.abs(s.at[1] - last.at[1]) <= tiny) { last.of.push(...s.of); continue; }
    while (hull.length > 1) {
      const [a, b] = [hull[hull.length - 2].at, hull[hull.length - 1].at];
      if ((b[0] - a[0]) * (s.at[1] - a[1]) - (b[1] - a[1]) * (s.at[0] - a[0]) < 0) break;
      hull.pop();
    }
    hull.push({ at: s.at, of: [...s.of] });
  }

  // On a bent curve the outermost point moves steadily with the direction. On a side it jumps from one end to the other.
  const onCurve = (a: Sample, b: Sample) => a.of.some(([k, i]) => !close[k].flat && b.of.some(([l, j]) => l === k && Math.abs(i - j) === 1));
  const furthest = (s: Sample, nx: number, ny: number): XY => {
    let top = s.at;
    const reach = ([x, y]: XY) => x * nx + y * ny;
    for (const [k, i] of s.of) {
      const { points, flat } = close[k];
      if (flat) continue;
      const [a, b, c, d] = (points as XY[]).map(reach);
      for (const t of turningPoints(a, b, c, d)) {
        if (Math.abs(t * SAMPLES - i) > 1) continue;
        const p = pointAt(points, t) as XY;
        if (reach(p) > reach(top)) top = p;
      }
    }
    return top;
  };
  let moved: XY | undefined;
  for (let i = 0; i + 1 < hull.length; i++) {
    if (onCurve(hull[i], hull[i + 1])) continue;
    let a = hull[i].at, b = hull[i + 1].at;
    for (let round = 0; round < 6; round++) {
      const nx = a[1] - b[1], ny = b[0] - a[0];
      [a, b] = [furthest(hull[i], nx, ny), furthest(hull[i + 1], nx, ny)];
    }
    const angle = Math.atan2(Math.abs(b[1] - a[1]), b[0] - a[0]);
    if (!(angle < BLEND)) continue;
    // Half of the side when it faces up, none at the end of the blend.
    const u = (1 - angle / BLEND) / 2, share = u * u * (3 - 2 * u) * (a[0] + b[0] > 2 * start[0] ? 1 : -1);
    moved = [(moved?.[0] ?? 0) + share * (b[0] - a[0]), (moved?.[1] ?? 0) + share * (b[1] - a[1])];
  }
  return moved;
}
