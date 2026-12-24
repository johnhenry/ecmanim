// `@johnhenry/ecmanim/earth`: a globe drawn from real coastlines.
//
// Its own entry point, imported by nothing else, because it carries about
// 12 KB of outline data (src/earth_data.ts, Natural Earth, public domain) that
// a page without a globe should not load.

import { VGroup, VMobject } from "./mobject/VMobject.ts";
import type { VMobjectConfig } from "./mobject/VMobject.ts";
import { Circle } from "./mobject/geometry.ts";
import { arcBezierPoints } from "./core/math/bezier.ts";
import * as V from "./core/math/vector.ts";
import { BLUE_C, GREEN } from "./core/color.ts";
import type { ColorLike } from "./core/types.ts";
import { EARTH_LAND, EARTH_LAND_SCALE } from "./earth_data.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
let decoded: number[][][] | null = null;

/** The outlines as unit vectors (x to 0 E, y to 90 E, z to the north pole). Decoded once, on first use. */
function landRings(): number[][][] {
  return decoded ??= EARTH_LAND.map((text) => {
    const ring: number[][] = [];
    let at = 0, lon = 0, lat = 0;
    const next = (): number => {
      let v = 0, unit = 1, digit: number;
      do { digit = ALPHABET.indexOf(text[at++]); v += (digit & 31) * unit; unit *= 32; } while (digit & 32);
      return v % 2 ? -(v + 1) / 2 : v / 2;
    };
    while (at < text.length) {
      lon += next();
      lat += next();
      const a = (lon / EARTH_LAND_SCALE) * V.DEGREES, b = (lat / EARTH_LAND_SCALE) * V.DEGREES;
      ring.push([Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]);
    }
    return ring;
  });
}

/** Options of {@link VectorizedEarth}. */
export interface VectorizedEarthConfig {
  /** Diameter of the globe in scene units (default 2). */
  height?: number;
  /** Where the globe's center goes (default: the origin). */
  point?: number[];
  /** `[longitude, latitude]` in degrees of the place facing the viewer, east and north positive (default `[-40, 25]`, the North Atlantic). */
  view?: [number, number];
  /** Style of the land (default filled `GREEN`, no outline). */
  land?: VMobjectConfig;
  /** Style of the disc behind it (default `BLUE_C` with a `GREEN` rim 3 wide). */
  ocean?: VMobjectConfig;
  /** Short for `land: { color }`. */
  landColor?: ColorLike;
  /** Short for `ocean: { fillColor }`. */
  oceanColor?: ColorLike;
}

/**
 * The Earth as a flat drawing (ManimGL's `VectorizedEarth`): a disc and, over
 * it, the land of the hemisphere that faces the viewer, seen from far away
 * (an orthographic projection). `view` turns the globe.
 *
 * ```ts
 * import { VectorizedEarth } from "@johnhenry/ecmanim/earth";
 * const earth = new VectorizedEarth({ height: 4, view: [139.7, 35.7] }); // Tokyo in the middle
 * ```
 *
 * Coastlines: Natural Earth, 1:110m, public domain.
 */
export class VectorizedEarth extends VGroup {
  /** The disc. */
  ocean: Circle;
  /** The visible land: one mobject, one closed subpath per piece of coast. */
  land: VMobject;
  /** The place facing the viewer, `[longitude, latitude]` in degrees. */
  readonly view: readonly [number, number];

  constructor(config: VectorizedEarthConfig = {}) {
    super();
    const [lon, lat] = config.view ?? [-40, 25];
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) {
      throw new RangeError(`VectorizedEarth: view must be [longitude, latitude] in degrees with a latitude from -90 to 90 (got ${lon}, ${lat})`);
    }
    const height = config.height ?? 2;
    if (!(height > 0 && Number.isFinite(height))) throw new RangeError(`VectorizedEarth: height must be greater than 0 (got ${height})`);
    this.view = [lon, lat];
    const point = config.point ?? V.ORIGIN;
    const radius = height / 2;
    const center = [point[0], point[1], point[2] ?? 0];
    this.ocean = new Circle({
      strokeColor: config.ocean?.color ?? GREEN, strokeWidth: 3,
      fillColor: config.oceanColor ?? config.ocean?.color ?? BLUE_C, fillOpacity: 1,
      ...config.ocean, radius, arcCenter: center,
    });
    this.land = new VMobject({ color: config.landColor ?? GREEN, fillOpacity: 1, strokeWidth: 0, ...config.land });
    drawLand(this.land, lon * V.DEGREES, lat * V.DEGREES, radius, center);
    this.add(this.ocean, this.land);
  }

  /** Partial-movie-cache fingerprint: two views can have equally many points. */
  _fingerprintExtra(): string {
    return `earth:${this.view.join(",")}`;
  }
}

function drawLand(out: VMobject, lon: number, lat: number, radius: number, center: number[]): void {
  // The viewer's axes on the unit sphere: right (east), up (north), and towards the viewer.
  const sinA = Math.sin(lon), cosA = Math.cos(lon), sinB = Math.sin(lat), cosB = Math.cos(lat);
  const right = [-sinA, cosA, 0], up = [-sinB * cosA, -sinB * sinA, cosB], out3 = [cosB * cosA, cosB * sinA, sinB];
  const place = (p: number[]): number[] => [center[0] + radius * p[0], center[1] + radius * p[1], center[2]];

  // The parts of coast in front, each running from where it comes over the horizon to where it goes under.
  const parts: Array<{ points: number[][]; from: number; to: number }> = [];
  for (const ring of landRings()) {
    const seen = ring.map((p) => [V.dot(p, right), V.dot(p, up), V.dot(p, out3)]);
    const start = seen.findIndex((p, i) => p[2] <= 0 && seen[(i + 1) % seen.length][2] > 0);
    if (start < 0) {
      if (seen[0][2] > 0) { // the whole ring is in front
        out.startNewPath(place(seen[0]));
        for (let i = 1; i < seen.length; i++) out.addLineTo(place(seen[i]));
        out.close();
      }
      continue;
    }
    const horizon = (a: number[], b: number[]): number[] => {
      const t = a[2] / (a[2] - b[2]);
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, n = Math.hypot(x, y);
      return [x / n, y / n, 0];
    };
    let part: number[][] | null = null;
    for (let k = 0; k < seen.length; k++) {
      const a = seen[(start + k) % seen.length], b = seen[(start + k + 1) % seen.length];
      if (a[2] <= 0 && b[2] > 0) part = [horizon(a, b)];
      if (b[2] > 0) part!.push(b);
      else if (part) {
        part.push(horizon(a, b));
        const angle = (p: number[]): number => Math.atan2(p[1], p[0]);
        parts.push({ points: part, from: angle(part[0]), to: angle(part[part.length - 1]) });
        part = null;
      }
    }
  }

  // Land lies on the left of its coast, so where a coast goes under, the land's edge follows the horizon
  // counter-clockwise to the next coast that comes over it.
  const ahead = (from: number, to: number): number => {
    const d = ((to - from) % V.TAU + V.TAU) % V.TAU;
    return d > V.TAU - 1e-9 ? 0 : d; // the same place, up to rounding: not once around
  };
  while (parts.length) {
    const first = parts.shift()!;
    out.startNewPath(place(first.points[0]));
    for (let part = first; ;) {
      for (const p of part.points.slice(1)) out.addLineTo(place(p));
      let next = -1, sweep = ahead(part.to, first.from);
      parts.forEach((p, i) => { const d = ahead(part.to, p.from); if (d < sweep) { sweep = d; next = i; } });
      // Cut where the disc touches its bounding box, so no curve handle lies outside that box.
      for (let a = part.to, left = sweep; left > 1e-9;) {
        const quarter = V.TAU / 4;
        const step = Math.min(left, (Math.floor(a / quarter + 1e-9) + 1) * quarter - a);
        out.points.push(...arcBezierPoints(radius, a, step, center).slice(1));
        a += step;
        left -= step;
      }
      if (next < 0) break;
      part = parts.splice(next, 1)[0];
    }
    out.close();
  }
}
