// Highlights (Circumscribe, Flash and the like) drawn about a mobject that a 3D
// scene keeps flat on the screen, or about a part of one. A label with a fixed
// orientation is placed as one, by its own centre (#482), so what is drawn about
// a glyph of it has to be placed by the same centre, else it sits beside it (#496).

import { partsDrawn } from "../core/drawn_parts.ts";
/** By highlight: the mobject it is drawn about. A copy of the highlight does not have it. */
const targets = new WeakMap<object, any>();

/** Place `highlight` on the screen as `target` is, also when only a group around `target` is fixed. */
export function fixWith(highlight: object, target: object): void { targets.set(highlight, target); }

export const isFixedWith = (highlight: object): boolean => targets.has(highlight);

/**
 * Call `draw` with a camera that looks at the frame from the front, so that something lies flat on the screen.
 * With `center`, the middle of a label with a fixed orientation, it lies about where the camera sees that point.
 */
export function drawFlat<T>(camera: any, center: number[] | null, draw: () => T): T {
  const flat = (p: number[]): [number, number] => [
    ((p[0] - camera.frameCenter[0]) / camera.frameWidth + 0.5) * camera.pixelWidth,
    (0.5 - (p[1] - camera.frameCenter[1]) / camera.frameHeight) * camera.pixelHeight,
  ];
  const [sx, sy] = center ? camera.toPixel(center) : [0, 0], [fx, fy] = center ? flat(center) : [0, 0];
  const own = Object.getOwnPropertyDescriptor(camera, "toPixel");
  camera.toPixel = (p: number[]): [number, number] => {
    const [x, y] = flat(p);
    return [x + sx - fx, y + sy - fy];
  };
  try { return draw(); } finally {
    if (own) Object.defineProperty(camera, "toPixel", own);
    else delete camera.toPixel;
  }
}

/** How a mobject is fixed: `label` is the outermost mobject with a fixed orientation around it. */
export interface FixedPlace { frame: boolean; label: any }

/** The place of each highlight in the tree that is drawn about something in the tree. Null when there is none. */
export function highlightPlaces(mobjects: any[]): Map<any, FixedPlace> | null {
  const highlights: any[] = [];
  const find = (m: any): void => {
    if (targets.has(m)) highlights.push(m);
    for (const s of partsDrawn(m)) find(s);
  };
  for (const m of mobjects) find(m);
  if (!highlights.length) return null;
  const places = new Map<any, FixedPlace>();
  const walk = (m: any, frame: boolean, label: any): void => {
    const f = frame || !!m._fixedInFrame, l = label ?? (m._fixedOrientation ? m : null);
    if (f || l) places.set(m, { frame: f, label: l });
    for (const s of partsDrawn(m)) walk(s, f, l);
  };
  for (const m of mobjects) walk(m, false, null);
  const out = new Map<any, FixedPlace>();
  for (const h of highlights) {
    const place = places.get(targets.get(h));
    if (place) out.set(h, place);
  }
  return out;
}
