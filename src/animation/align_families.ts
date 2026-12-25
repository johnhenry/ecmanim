// Two families of different shape, made the same shape so that Transform can
// morph them member by member (Manim CE 0.22.1's Mobject.align_data, without
// the points).

import type { VMobject } from "../mobject/VMobject.ts";

const drawn = (m: VMobject): boolean => m.points.length > 0;

/** Whether every member can be copied and morphed by its points. */
function isVectorFamily(root: any): boolean {
  return root.getFamily().every((m: any) => typeof m.alignPointsWith === "function" && !m._isText && !m._isImage && !m._isParticles && !m._isDotCloud);
}

/** Two mobjects whose `interpolate()` pairs their children itself (VectorDecimalNumber: digits fade in place). */
const pairThemselves = (a: any, b: any): boolean => a._pairsOwnChildren === true && b._pairsOwnChildren === true;

function sameShape(a: VMobject, b: VMobject): boolean {
  return pairThemselves(a, b) || drawn(a) === drawn(b) && a.submobjects.length === b.submobjects.length &&
    a.submobjects.every((m, i) => sameShape(m as VMobject, b.submobjects[i] as VMobject));
}

function invisible(m: VMobject): VMobject {
  for (const part of m.getFamily() as VMobject[]) part.fillOpacity = part.strokeOpacity = part.backgroundStrokeOpacity = 0;
  return m;
}

/** A mobject with an outline and one without: the outline becomes the first child. */
function pushIntoChildren(m: VMobject): void {
  const kids = m.submobjects;
  m.submobjects = [];
  const outline = m.copy();
  m.points = [];
  m.subpathStarts = [];
  m.submobjects = [outline, ...kids];
}

/** Give `m` `count` children: invisible copies of the ones it has, next to them, or invisible points. */
function growTo(m: VMobject, count: number): void {
  const kids = m.submobjects as VMobject[], have = kids.length;
  if (have >= count) return;
  if (have === 0) {
    const at = drawn(m) ? m.getCenter() : [0, 0, 0];
    m.submobjects = Array.from({ length: count }, () => {
      const point = m.copy();
      point.points = [[...at]];
      point.subpathStarts = [0];
      return invisible(point);
    });
    return;
  }
  const out: VMobject[] = [];
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * have) / count);
    const isFirst = i === 0 || Math.floor(((i - 1) * have) / count) !== from;
    out.push(isFirst ? kids[from] : invisible(kids[from].copy()));
  }
  m.submobjects = out;
}

// What a morph does not blend, for a member that was not there before.
const NOT_BLENDED = ["opacity", "lineJoin", "lineCap", "fillRule", "backgroundStrokeColor", "backgroundStrokeWidth", "zIndex"] as const;

function walk(live: VMobject, start: VMobject, target: VMobject): void {
  if (pairThemselves(start, target)) return;
  if (drawn(start) && !drawn(target)) {
    pushIntoChildren(live);
    pushIntoChildren(start);
  } else if (drawn(target) && !drawn(start)) pushIntoChildren(target);
  const count = Math.max(start.submobjects.length, target.submobjects.length);
  const before = new Set(live.submobjects);
  growTo(live, count);
  growTo(start, count);
  growTo(target, count);
  for (let i = 0; i < count; i++) {
    const child = live.submobjects[i] as VMobject, to = target.submobjects[i] as VMobject;
    walk(child, start.submobjects[i] as VMobject, to);
    if (before.has(child)) continue;
    const family = child.getFamily() as any[], wanted = to.getFamily() as any[];
    family.forEach((m, k) => { for (const key of NOT_BLENDED) if (wanted[k][key] !== undefined) m[key] = wanted[k][key]; });
  }
}

/**
 * Give `live`, its copy `start` and `target` families of one shape. Members
 * that one side lacks are added to it, invisible. Families that have the same
 * shape already, and ones with members that are not vector outlines (raster
 * text, images), are left alone. `live` keeps the members it gets, as in CE.
 */
export function alignFamilies(live: VMobject, start: VMobject, target: VMobject): void {
  if (sameShape(start, target)) return;
  if (!isVectorFamily(start) || !isVectorFamily(target)) return;
  walk(live, start, target);
}
