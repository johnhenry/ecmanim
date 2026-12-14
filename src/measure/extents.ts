// Tight extents of cubic Bezier outlines (internal helper for measure/*).
// `getBoundingBox()` uses control points, which over-reports curved paths;
// visible ink needs the true curve extents.

type P = number[];

function cubicAt(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

/** Parameters in (0, 1) where the derivative of one cubic coordinate is zero. */
function criticalTs(a: number, b: number, c: number, d: number): number[] {
  // B'(t) = 3[(b-a)(1-t)^2 + 2(c-b)(1-t)t + (d-c)t^2] -> quadratic At^2 + Bt + C.
  const A = -a + 3 * b - 3 * c + d;
  const B = 2 * (a - 2 * b + c);
  const C = b - a;
  const out: number[] = [];
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) out.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      out.push((-B + s) / (2 * A), (-B - s) / (2 * A));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

/** Running min/max over xy. */
export class Extents {
  minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
  get empty(): boolean { return this.minX > this.maxX; }
  add(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }
  merge(o: Extents): void {
    if (o.empty) return;
    this.add(o.minX, o.minY);
    this.add(o.maxX, o.maxY);
  }
}

/**
 * Add the exact extents of the cubic segments of one subpath (points laid out
 * anchor, handle, handle, anchor, handle, handle, anchor, ...). A trailing
 * incomplete segment (or a one-point path) contributes its raw points.
 */
export function addSubpathExtents(sp: P[], ex: Extents): void {
  if (sp.length === 0) return;
  const nc = Math.floor((sp.length - 1) / 3);
  if (nc < 1) {
    for (const p of sp) ex.add(p[0], p[1]);
    return;
  }
  for (let i = 0; i < nc; i++) {
    const [p0, p1, p2, p3] = [sp[3 * i], sp[3 * i + 1], sp[3 * i + 2], sp[3 * i + 3]];
    ex.add(p0[0], p0[1]);
    ex.add(p3[0], p3[1]);
    for (const t of criticalTs(p0[0], p1[0], p2[0], p3[0])) {
      ex.add(cubicAt(p0[0], p1[0], p2[0], p3[0], t), cubicAt(p0[1], p1[1], p2[1], p3[1], t));
    }
    for (const t of criticalTs(p0[1], p1[1], p2[1], p3[1])) {
      ex.add(cubicAt(p0[0], p1[0], p2[0], p3[0], t), cubicAt(p0[1], p1[1], p2[1], p3[1], t));
    }
  }
}
