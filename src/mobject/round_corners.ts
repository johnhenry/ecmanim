// Arc fillets for the corners of a bezier path (Manim CE Polygram.round_corners),
// used by VMobject.roundCorners. Works in any plane: each fillet is built from
// the two edge directions at its corner, not from an assumed z normal.

import * as V from "../core/math/vector.ts";
import { straightControlPoints } from "../core/math/bezier.ts";

const EPS = 1e-9;

/** True when a cubic's handles lie on its chord, i.e. it draws a straight segment. */
function isStraight(p0: number[], h1: number[], h2: number[], p3: number[]): boolean {
  const chord = V.sub(p3, p0);
  const len = V.length(chord);
  if (len < EPS) return false;
  const off = (h: number[]) => V.length(V.cross(V.sub(h, p0), chord)) / len;
  return off(h1) <= 1e-6 * len && off(h2) <= 1e-6 * len;
}

/**
 * The fillet at corner `v` between the edges from `prev` and to `next`, as
 * [anchor, handle, handle, anchor, ...], or null when there is nothing to round
 * (radius 0, no turn, or an edge folding straight back). As in CE the arc turns
 * by the angle between the edges, starts `|radius| * tan(angle / 2)` before the
 * corner, and that cut-off is limited to half the shorter edge. A negative
 * radius bends the arc inwards.
 */
function fillet(prev: number[], v: number[], next: number[], radius: number): number[][] | null {
  if (!radius) return null;
  const e1 = V.sub(v, prev), e2 = V.sub(next, v);
  const l1 = V.length(e1), l2 = V.length(e2);
  if (l1 < EPS || l2 < EPS) return null;
  const u1 = V.scale(e1, 1 / l1), u2 = V.scale(e2, 1 / l2);
  const angle = Math.acos(Math.max(-1, Math.min(1, V.dot(u1, u2))));
  if (angle < 1e-6 || Math.PI - angle < 1e-6) return null;
  const cut = Math.min(Math.abs(radius) * Math.tan(angle / 2), l1 / 2, l2 / 2);
  const r = cut / Math.tan(angle / 2);
  const a = V.sub(v, V.scale(u1, cut));
  const b = V.add(v, V.scale(u2, cut));
  // In-plane normal at `a`, pointing to the arc's centre.
  const n = V.normalize(V.sub(u2, V.scale(u1, Math.cos(angle))));
  const centre = V.add(a, V.scale(n, r));
  const at = (t: number): number[] => V.add(centre, V.scale(V.sub(V.scale(u1, Math.sin(t)), V.scale(n, Math.cos(t))), r));
  const tangent = (t: number): number[] => V.add(V.scale(u1, Math.cos(t)), V.scale(n, Math.sin(t)));
  // One cubic per quarter turn, with the usual circle constant (0.5523 r at 90 degrees).
  const pieces = Math.max(1, Math.ceil(angle / (Math.PI / 2) - 1e-9));
  const d = angle / pieces;
  const k = (4 / 3) * Math.tan(d / 4) * r;
  const out: number[][] = [a];
  for (let i = 0; i < pieces; i++) {
    const t0 = i * d, t1 = (i + 1) * d;
    out.push(
      V.add(at(t0), V.scale(tangent(t0), k)),
      V.sub(at(t1), V.scale(tangent(t1), k)),
      i === pieces - 1 ? b : at(t1),
    );
  }
  if (radius > 0) return out;
  // Concave: the same arc mirrored in its chord.
  const m = V.midpoint(a, b);
  const w = V.normalize(V.sub(v, m));
  return out.map((p, i) => (i === 0 || i === out.length - 1 ? p : V.sub(p, V.scale(w, 2 * V.dot(V.sub(p, m), w)))));
}

/**
 * One subpath with its corners rounded. A corner is an anchor between two
 * straight segments; curved segments are kept as they are. `radii` is repeated
 * as needed. On a closed path the vertices take radii in CE's order: the first
 * entry goes to the second vertex and the last one round to the first vertex.
 * On an open path the first entry goes to the first interior anchor.
 */
export function roundedSubpath(sp: number[][], radii: number[]): number[][] {
  const nc = Math.floor((sp.length - 1) / 3);
  if (nc < 2 || radii.length === 0) return sp.map((p) => V.clone(p));
  const closed = V.equals(sp[0], sp[3 * nc]);
  const straight: boolean[] = [];
  for (let i = 0; i < nc; i++) straight.push(isStraight(sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]));
  // corners[i] is the fillet at the start anchor of segment i.
  const corners: (number[][] | null)[] = [];
  for (let i = 0; i < nc; i++) {
    const before = i === 0 ? nc - 1 : i - 1;
    if ((i === 0 && !closed) || !straight[before] || !straight[i]) { corners.push(null); continue; }
    corners.push(fillet(sp[3 * before], sp[3 * i], sp[3 * i + 3], radii[(i === 0 ? nc - 1 : i - 1) % radii.length]));
  }
  if (corners.every((c) => c === null)) return sp.map((p) => V.clone(p));

  const out: number[][] = [];
  const first = corners[0];
  if (first) out.push(...first.map((p) => V.clone(p)));
  else out.push(V.clone(sp[0]));
  for (let i = 0; i < nc; i++) {
    const next = i + 1 < nc ? corners[i + 1] : closed ? corners[0] : null;
    const end = next ? next[0] : sp[3 * i + 3];
    if (corners[i] || next) {
      const from = out[out.length - 1];
      // Two fillets that meet halfway along an edge leave no segment between them.
      if (!V.equals(from, end) || (i === nc - 1 && closed)) {
        const [h1, h2] = straightControlPoints(from, end);
        out.push(h1, h2, V.clone(end));
      }
    } else {
      out.push(V.clone(sp[3 * i + 1]), V.clone(sp[3 * i + 2]), V.clone(end));
    }
    if (next && i + 1 < nc) out.push(...next.slice(1).map((p) => V.clone(p)));
  }
  return out;
}
