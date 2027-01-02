// Base class for every object in a scene. Holds a transform-able point cloud
// plus a tree of submobjects. VMobject extends this with bezier drawing.

import { copied, joined, ownParts, savedFrom, showAsSaved, targetFrom } from "../core/drawn_parts.ts";
import * as V from "../core/math/vector.ts";
import { Color, colorGradient } from "../core/color.ts";
import { makeAnimateBuilder } from "../animation/composition.ts";
import { _registerGroupFactory } from "../animation/Animation.ts";
import { always, fAlways, _updaterBuilder } from "./updater_utils.ts";
import { copyMemberwiseStyle } from "./copy_style.ts";
import { checkPlane, checkShare, interpolateLook, withShading } from "./three_d_look.ts";
import type { SurfaceMaterial } from "./three_d_look.ts";
import { lerpEffects } from "../core/effects.ts";
import type { Effect } from "../core/effects.ts";
import type { Vec3, ColorLike } from "../core/types.ts";
import { work } from "../core/work.ts";
import { random } from "../core/random.ts";
import { byName, isNamed, isNumeric, notANumber } from "../core/number_arg.ts";
import type { Fingerprinter } from "../scene/fingerprint.ts";

let _idCounter = 0;

/**
 * Run `fn` and give back the mobject IDs it consumed, so scratch geometry (a diagnostic overlay, a preview) does not
 * shift the IDs of the objects the author creates next. Anything `fn` builds must not be added to a scene: its IDs
 * will be handed out again. Internal: not exported from the package entry points.
 */
export function preserveMobjectIds<T>(fn: () => T): T {
  const saved = _idCounter;
  try { return fn(); } finally { _idCounter = saved; }
}

// Nesting depth of Mobject.copy() calls: copy() recurses into submobjects,
// and only the outermost call repoints family references.
let _copyDepth = 0;
// [copy, key, copy, key, ...] noted during the outermost copy() in progress.
let _copyPending: any[] = [];
// Whether the copy() in progress keeps updaters (`copy({ keepUpdaters: true })`).
let _copyKeepUpdaters = false;

// Own properties that never hold a reference to a family member to repoint:
// the tree itself, numeric data, callbacks, and the two slots that hold a
// separate copy of the whole mobject.
const COPY_REPOINT_SKIP = new Set(["submobjects", "points", "updaters", "effects", "savedState", "target"]);
// How deep to look inside arrays, plain objects, Maps and Sets. `mob_matrix`
// is an array of arrays; nothing in the library nests further.
const COPY_REPOINT_DEPTH = 3;

/**
 * After `copy` was made from `orig` (same tree shape), make every own
 * property on a member of the copy that references a member of the
 * original's family reference the matching member of the copy instead.
 * Looks inside arrays, plain objects, Maps and Sets, and inside "view
 * groups": a Mobject that is not in the family but whose members all are
 * (`axes.coordinateLabels`, `code.codeTokens`). A container is replaced by a
 * new one only when something in it changed, so data the copy shared with
 * the original before is still shared. References to anything outside the
 * family are left alone.
 */
function repointFamilyReferences(orig: Mobject, copy: Mobject, pending: any[]): void {
  const map = new Map<Mobject, Mobject>();
  const pair = (a: Mobject, b: Mobject) => {
    map.set(a, b);
    // A subclass copy() may rebuild its children; only pair trees that still line up.
    if (a.submobjects.length !== b.submobjects.length) return;
    for (let i = 0; i < a.submobjects.length; i++) pair(a.submobjects[i], b.submobjects[i]);
  };
  pair(orig, copy);
  const views = new Map<Mobject, Mobject | null>();

  // A Mobject outside the family whose leaves are all family members: return
  // a shallow clone holding the copy's members, or null if it is not one.
  const remapView = (v: Mobject): Mobject | null => {
    const hit = map.get(v);
    if (hit) return hit;
    if (views.has(v)) return views.get(v)!;
    views.set(v, null); // guards against a cycle while we look inside
    if (v.submobjects.length === 0) return null;
    const subs: Mobject[] = [];
    for (const s of v.submobjects) {
      const r = remapView(s);
      if (!r) return null;
      subs.push(r);
    }
    // Keeps the view's id: it is not a scene member, and taking a new id
    // would shift the ids of every mobject created afterwards.
    const clone = Object.create(Object.getPrototypeOf(v));
    Object.assign(clone, v);
    clone.submobjects = subs;
    views.set(v, clone);
    return clone;
  };

  const remap = (v: any, depth: number): any => {
    if (v === null || typeof v !== "object") return v;
    if (v instanceof Mobject) return map.get(v) ?? remapView(v) ?? v;
    if (depth >= COPY_REPOINT_DEPTH) return v;
    if (Array.isArray(v)) {
      if (v.length === 0) return v;
      // Numeric data (a point, a point list, a value grid): nothing to repoint.
      const first = v[0];
      if (typeof first !== "object" || first === null) return v;
      if (Array.isArray(first) && (first.length === 0 || typeof first[0] === "number")) return v;
      let out: any[] | undefined;
      for (let i = 0; i < v.length; i++) {
        const r = remap(v[i], depth + 1);
        if (r !== v[i]) (out ??= v.slice())[i] = r;
      }
      return out ?? v;
    }
    if (v instanceof Map) {
      let changed = false;
      const entries: [any, any][] = [];
      for (const [k, x] of v) {
        const rk = remap(k, depth + 1), rx = remap(x, depth + 1);
        if (rk !== k || rx !== x) changed = true;
        entries.push([rk, rx]);
      }
      return changed ? new Map(entries) : v;
    }
    if (v instanceof Set) {
      let changed = false;
      const items: any[] = [];
      for (const x of v) {
        const r = remap(x, depth + 1);
        if (r !== x) changed = true;
        items.push(r);
      }
      return changed ? new Set(items) : v;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v; // a class instance: not ours to rewrite
    let out: Record<string, any> | undefined;
    for (const k of Object.keys(v)) {
      const r = remap(v[k], depth + 1);
      if (r !== v[k]) (out ??= Object.assign(Object.create(proto), v))[k] = r;
    }
    return out ?? v;
  };

  for (let i = 0; i < pending.length; i += 2) {
    const own = pending[i], key = pending[i + 1];
    const value = own[key];
    const r = remap(value, 0);
    if (r !== value) own[key] = r;
  }
}

/**
 * Write the state of `source` into `target` member by member, keeping the
 * identity (and updaters) of every member of `target`'s family. This is what
 * `Scene.restoreState()` uses: `become()` copies the top mobject's data but
 * replaces its children with copies, which would detach every child the scene
 * code still holds.
 *
 * `source` must be a throwaway copy with the tree shape `target` had when
 * `children` was recorded (`children` maps a member to its submobject list at
 * that time). Data and extra fields are taken from `source` (not copied
 * again), each member gets its recorded children back, and properties that
 * name a family member (`axes.xAxis`) are pointed at `target`'s own members.
 * Where the shapes no longer line up, that subtree takes `source`'s children,
 * as `become()` does. Internal: not exported from the package entry points.
 */
export function transplantFamilyState(target: Mobject, source: Mobject, children: Map<Mobject, Mobject[]>): void {
  const pending: any[] = [];
  const walk = (o: Mobject, f: Mobject): void => {
    o.points = f.points;
    (o as any)._color = (f as any)._color;
    copyMemberwiseStyle(o, f);
    for (const key of Object.keys(f)) {
      const value = (f as any)[key];
      if (typeof value === "object" && value !== null && mayReferenceMobjects(value) && !COPY_REPOINT_SKIP.has(key)) pending.push(o, key);
    }
    const kids = children.get(o);
    if (kids && kids.length === f.submobjects.length) {
      o.submobjects = kids.slice();
      for (let i = 0; i < kids.length; i++) walk(kids[i], f.submobjects[i]);
    } else {
      o.submobjects = f.submobjects;
    }
  };
  walk(target, source);
  if (pending.length > 0) repointFamilyReferences(source, target, pending);
}

/**
 * Could this own-property value hold a reference to a mobject? True for a
 * Mobject, a Map, a Set, a plain object, and an array of objects that is not
 * a list of points. Colours, numbers, strings, functions, point lists and
 * other class instances are not.
 */
function mayReferenceMobjects(v: object): boolean {
  if (Array.isArray(v)) {
    if (v.length === 0) return false;
    const first = v[0];
    if (typeof first !== "object" || first === null) return false;
    return !(Array.isArray(first) && (first.length === 0 || typeof first[0] === "number"));
  }
  if (v instanceof Mobject) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null || proto === Map.prototype || proto === Set.prototype;
}

/** Base configuration accepted by every Mobject constructor. */
export interface MobjectConfig {
  name?: string;
  color?: ColorLike;
  opacity?: number;
  zIndex?: number;
  [key: string]: any;
}

/** An updater callback invoked each frame with the mobject and a time delta. */
export type Updater = (mob: Mobject, dt: number) => void;

/** Options of `Mobject.copy()`. */
export interface CopyOptions {
  /** Keep the updaters on the copy (and on its family). Default false: a copy has no updaters. */
  keepUpdaters?: boolean;
}

/**
 * Updaters registered with `{ stage: "after-placement" }` (see
 * `Mobject.addUpdater`); the scene only walks the family for them while this
 * count is non-zero, so scenes that never use the stage pay nothing.
 */
export const afterPlacementClock = { count: 0 };

/** An axis-aligned bounding box in world space. */
export interface BoundingBox {
  min: number[];
  max: number[];
}

/** Keyword options for `Mobject.nextTo` / `Mobject.arrange` (Manim CE `next_to` kwargs). */
export interface NextToOptions {
  buff?: number;
  alignedEdge?: number[];
  submobjectToAlign?: Mobject | null;
  indexOfSubmobjectToAlign?: number | null;
  coorMask?: number[];
}

function ownField(m: object, key: string, value: unknown): void {
  Object.defineProperty(m, key, { value, writable: true, enumerable: true, configurable: true });
}

export class Mobject {
  id: number;
  points: number[][];
  /** The parts of it. Change them with `add()`, `insert()`, `addToBack()` and `remove()`. After a change of the list by hand, `scene.add(part)` draws a part that was taken out of the scene. */
  submobjects: Mobject[];
  name: string;
  /**
   * Backing field for `.color`. Subclasses (e.g. VMobject.setColor) write
   * here directly to avoid re-entering the `color` setter below.
   */
  protected _color: Color;
  opacity: number;
  zIndex: number;
  updaters: Updater[];
  updatingSuspended: boolean;
  savedState?: Mobject;
  target?: Mobject;
  /** Opt-in marker read by CanvasRenderer's static-subtree render cache
   *  (set via cacheStatic()). Mainly helps static-camera scenes with many
   *  unchanging elements (dense axis labels, background grids). */
  _cacheStatic?: boolean;
  /** Visual effects (blur/glow/shadow/colorAdjust/noise) applied by the
   *  renderer at draw time -- see the fluent helpers in the style section
   *  below and src/core/effects.ts for renderer support notes. */
  effects?: Effect[];
  /** Canvas blend mode for this mobject's own draw (Motion Canvas
   *  `compositeOperation`), e.g. "multiply", "screen", "destination-out".
   *  Applies against whatever is already on the canvas beneath it; scope it
   *  with a CompositeGroup to blend only against siblings. Canvas backends
   *  only. */
  compositeOperation?: GlobalCompositeOperation;

  constructor(config: MobjectConfig = {}) {
    this.id = _idCounter++;
    this.points = []; // array of [x,y,z]
    this.submobjects = [];
    this.name = config.name || this.constructor.name;
    this._color = Color.parse(config.color ?? "#FFFFFF");
    this.opacity = config.opacity ?? 1;
    this.zIndex = config.zIndex ?? 0;
    this.updaters = [];
    this.updatingSuspended = false;
  }

  /**
   * Raw assignment (`mob.color = "#E8833A"`) forwards to `setColor()` so it
   * actually recolors the render (subclasses like VMobject read
   * strokeColor/fillColor, not this field, for drawing) instead of silently
   * updating a field nothing downstream looks at.
   */
  get color(): Color {
    return this._color;
  }

  set color(value: ColorLike) {
    this.setColor(value);
  }

  // --- tree ---------------------------------------------------------------
  add(...mobs: (Mobject | Mobject[])[]): this {
    const list = mobs.flat();
    // Manim CE raises ValueError when a mobject is added to itself
    // (mobject.py Mobject.add / _assert_valid_submobjects). We also reject
    // adding an ancestor, which would create a cycle and make getFamily()
    // recurse forever.
    list.forEach((m, i) => {
      if (!m) return;
      if (m === this) {
        throw new Error(`Cannot add ${this.constructor.name} as a submobject of itself (at index ${i}).`);
      }
      if (m.submobjects.length > 0 && m.getFamily().includes(this)) {
        throw new Error(
          `Cannot add ${m.constructor.name} as a submobject of ${this.constructor.name}: it already contains it (cycle, at index ${i}).`,
        );
      }
    });
    for (const m of list) {
      if (!m || this.submobjects.includes(m)) continue;
      this.submobjects.push(m);
      joined(this, m);
    }
    return this;
  }

  remove(...mobs: (Mobject | Mobject[])[]): this {
    const set = new Set(mobs.flat());
    this.submobjects = this.submobjects.filter((m) => !set.has(m));
    return this;
  }

  // Iterate direct submobjects (matches Python manim's VGroup __iter__ —
  // shallow, not the recursive family). Lets `for (const m of group)` and
  // `[...group]` work directly, without needing `.submobjects`.
  [Symbol.iterator](): Iterator<Mobject> {
    return this.submobjects[Symbol.iterator]();
  }

  // All mobjects in this subtree that actually carry points (family members).
  getFamily(): Mobject[] {
    const out: Mobject[] = [this];
    // One by one: a large family is more than a call takes arguments.
    for (const s of this.submobjects) for (const m of s.getFamily()) out.push(m);
    return out;
  }

  // Every point across the whole family — the basis for transforms & bounds.
  *allPoints(): Generator<number[]> {
    for (const m of this.getFamily()) {
      for (const p of m.points) yield p;
    }
  }

  // --- transforms ---------------------------------------------------------
  applyToPoints(fn: (p: number[]) => number[]): this {
    for (const m of this.getFamily()) {
      for (let i = 0; i < m.points.length; i++) m.points[i] = fn(m.points[i]);
      if (work) work.pointsComputed += m.points.length;
    }
    return this;
  }

  shift(...vectors: number[][]): this {
    const total = vectors
      .filter((v) => Array.isArray(v))
      .reduce((acc, v) => V.add(acc, v), [0, 0, 0] as number[]);
    return this.applyToPoints((p) => V.add(p, total));
  }

  moveTo(pointOrMobject: Mobject | number[], aboutEdge: number[] = V.ORIGIN): this {
    const target = pointOrMobject instanceof Mobject
      ? pointOrMobject.getCenter()
      : pointOrMobject;
    const ref = this.getBoundaryPoint(aboutEdge);
    return this.shift(V.sub(target, ref));
  }

  /**
   * @internal Refuses a value that would turn the points into NaN. NaN for a
   * mobject without points, as in `scale(width / emptyGroup.getWidth())`, is let through:
   * there is nothing to lose.
   */
  protected _checkNumber(v: unknown, what: string): void {
    if (isNumeric(v) || (typeof v === "number" && !this.getFamily().some((m) => m.points.length > 0))) return;
    throw notANumber(what, v);
  }

  /**
   * Scale about the centre, or about `aboutPoint`. The factor can be given by
   * name, as `scale(scale_factor=2)` in CE: `scale({ scaleFactor: 2 })`. The
   * radii of a `DotCloud` in the group are scaled too, unless `scaleRadii` is
   * false. One factor per axis leaves them.
   */
  scale(factor: number | number[] | { scaleFactor: number | number[]; aboutPoint?: number[]; scaleRadii?: boolean }, opts: { aboutPoint?: number[]; scaleRadii?: boolean } = {}): this {
    if (isNamed(factor) && factor.scaleFactor !== undefined) return this.scale(factor.scaleFactor, { ...factor, ...opts });
    if (Array.isArray(factor)) for (const f of factor) this._checkNumber(f ?? 1, "scale(): each factor");
    else this._checkNumber(factor, "scale(): the factor");
    const center = opts.aboutPoint ?? this.getCenter();
    // manim parity: a VECTOR factor scales each axis independently by its
    // literal component (`frame.animate.scale([0.5, 1.5, 0])` — a 0 flattens
    // that axis, exactly as manim does).
    if (Array.isArray(factor)) {
      const f = factor;
      return this.applyToPoints((p) => [
        center[0] + (p[0] - center[0]) * (f[0] ?? 1),
        center[1] + (p[1] - center[1]) * (f[1] ?? 1),
        center[2] + (p[2] - center[2]) * (f[2] ?? 1),
      ]);
    }
    this.applyToPoints((p) => V.add(center, V.scale(V.sub(p, center), factor as number)));
    if (opts.scaleRadii !== false) for (const m of new Set<any>(this.getFamily())) m._scaleRadii?.(Math.abs(factor as number));
    return this;
  }

  stretch(factor: number, dim: number, { aboutPoint }: { aboutPoint?: number[] } = {}): this {
    this._checkNumber(factor, "stretch(): the factor");
    const center = aboutPoint ?? this.getCenter();
    return this.applyToPoints((p) => {
      const q = V.clone(p);
      q[dim] = center[dim] + (q[dim] - center[dim]) * factor;
      return q;
    });
  }

  /** Motion-Canvas parity (findAll): every descendant (including self)
   *  matching the predicate — e.g. `findAll(view, (m) => m instanceof Text)`. */
  findAll<T extends Mobject = Mobject>(predicate: (m: Mobject) => boolean): T[] {
    return this.getFamily().filter(predicate) as T[];
  }

  /** manim parity (replace): move onto `other` and match its size along
   *  `dimToMatch` (0=width, 1=height); `stretch` matches BOTH dimensions. */
  replace(other: Mobject, { dimToMatch = 0, stretch = false }: { dimToMatch?: number; stretch?: boolean } = {}): this {
    if (stretch) {
      const w = other.getWidth() / Math.max(1e-12, this.getWidth());
      const h = other.getHeight() / Math.max(1e-12, this.getHeight());
      this.scale([w, h, 1]);
    } else {
      const ratio = dimToMatch === 1
        ? other.getHeight() / Math.max(1e-12, this.getHeight())
        : other.getWidth() / Math.max(1e-12, this.getWidth());
      this.scale(ratio);
    }
    return this.moveTo(other.getCenter());
  }

  /** manim parity: rotate about the world origin (not the mobject center). */
  rotateAboutOrigin(angle: number | { angle: number; axis?: number[] }, axis: number[] = V.OUT): this {
    if (isNamed(angle)) return this.rotate({ axis, ...angle, aboutPoint: V.ORIGIN });
    return this.rotate(angle, { axis, aboutPoint: V.ORIGIN });
  }

  /** Rotate by `angle` radians about the centre, or about `aboutPoint`. The angle can be given by name, as `rotate(angle=PI)` in CE: `rotate({ angle: PI, axis: RIGHT })`. */
  rotate(angle: number | { angle: number; axis?: number[]; aboutPoint?: number[] }, opts: { axis?: number[]; aboutPoint?: number[] } = {}): this {
    if (isNamed(angle) && angle.angle !== undefined) return this.rotate(angle.angle, { ...angle, ...opts });
    this._checkNumber(angle, "rotate(): the angle");
    const { axis = V.OUT, aboutPoint } = opts;
    const center = aboutPoint ?? this.getCenter();
    return this.applyToPoints((p) =>
      V.add(center, V.rotateVector(V.sub(p, center), angle as number, axis)));
  }

  flip(axis: number[] = V.UP, opts: { aboutPoint?: number[] } = {}): this {
    return this.rotate(Math.PI, { axis, ...opts });
  }

  // --- bounds -------------------------------------------------------------
  getBoundingBox(): BoundingBox {
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    let any = false;
    for (const m of this.getFamily()) {
      const dots = (m as any)._isDotCloud ? (m as any) : null;
      for (let j = 0; j < m.points.length; j++) {
        const p = m.points[j];
        const r = dots ? dots.radiusAt(j) : 0; // the points of a DotCloud are the centres of its dots
        any = true;
        for (let i = 0; i < 3; i++) {
          if (p[i] - r < min[i]) min[i] = p[i] - r;
          if (p[i] + r > max[i]) max[i] = p[i] + r;
        }
      }
    }
    if (!any) return { min: [0, 0, 0], max: [0, 0, 0] };
    return { min, max };
  }

  getCenter(): Vec3 {
    const { min, max } = this.getBoundingBox();
    return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  }

  // A point on the bounding box in the given direction (e.g. UP-edge, corner).
  getBoundaryPoint(direction: number[]): Vec3 {
    const { min, max } = this.getBoundingBox();
    const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    return [
      direction[0] === 0 ? center[0] : direction[0] > 0 ? max[0] : min[0],
      direction[1] === 0 ? center[1] : direction[1] > 0 ? max[1] : min[1],
      direction[2] === 0 ? center[2] : direction[2] > 0 ? max[2] : min[2],
    ];
  }

  getWidth(): number {
    const { min, max } = this.getBoundingBox();
    return max[0] - min[0];
  }

  getHeight(): number {
    const { min, max } = this.getBoundingBox();
    return max[1] - min[1];
  }

  getDepth(): number {
    const { min, max } = this.getBoundingBox();
    return max[2] - min[2];
  }

  getTop(): Vec3 { return this.getBoundaryPoint(V.UP); }
  getBottom(): Vec3 { return this.getBoundaryPoint(V.DOWN); }
  getLeft(): Vec3 { return this.getBoundaryPoint(V.LEFT); }
  getRight(): Vec3 { return this.getBoundaryPoint(V.RIGHT); }
  getCorner(dir: number[]): Vec3 { return this.getBoundaryPoint(dir); }

  // --- manim bounding-box getters (CE mobject.py get_critical_point & co) ---
  /** CE `get_critical_point(direction)`: the bounding-box point picked per axis by the sign of `direction` (min, centre or max). */
  getCriticalPoint(direction: number[]): Vec3 { return this.getBoundaryPoint(direction); }
  /** CE `get_edge_center(direction)`: the centre of the bounding-box edge (or face) in `direction`. */
  getEdgeCenter(direction: number[]): Vec3 { return this.getBoundaryPoint(direction); }
  /** CE `get_zenith()`: the centre of the bounding box's +z face. */
  getZenith(): Vec3 { return this.getBoundaryPoint(V.OUT); }
  /** CE `get_nadir()`: the centre of the bounding box's -z face. */
  getNadir(): Vec3 { return this.getBoundaryPoint(V.IN); }

  // --- manim point-count queries (own points only, not the family's) -------
  /** CE `get_num_points()`: how many points this mobject itself has. */
  getNumPoints(): number { return this.points.length; }
  /** CE `has_points()`. */
  hasPoints(): boolean { return this.points.length > 0; }
  /** CE `has_no_points()`. */
  hasNoPoints(): boolean { return this.points.length === 0; }
  /** CE `family_members_with_points()`: the family members that have points of their own. */
  familyMembersWithPoints(): Mobject[] { return this.getFamily().filter((m) => m.points.length > 0); }
  /** CE `nonempty_submobjects()`: direct submobjects that have points or submobjects. */
  nonemptySubmobjects(): Mobject[] {
    return this.submobjects.filter((m) => m.submobjects.length !== 0 || m.points.length !== 0);
  }

  setWidth(w: number | { width: number; stretch?: boolean }, stretch = false): this {
    if (isNamed(w) && w.width !== undefined) return this.setWidth(w.width, w.stretch ?? stretch);
    return this.rescaleToFit(w as number, 0, stretch);
  }

  setHeight(h: number | { height: number; stretch?: boolean }, stretch = false): this {
    if (isNamed(h) && h.height !== undefined) return this.setHeight(h.height, h.stretch ?? stretch);
    return this.rescaleToFit(h as number, 1, stretch);
  }

  // --- positioning helpers ------------------------------------------------
  toEdge(edge: number[], buff: number | { buff?: number } = 0.5, frame: { width: number; height: number } = { width: 14.222, height: 8 }): this {
    buff = this._borderBuff(buff, "toEdge()");
    const target = [
      edge[0] * (frame.width / 2 - buff),
      edge[1] * (frame.height / 2 - buff),
      0,
    ];
    const ref = this.getBoundaryPoint(edge);
    // Only shift along the non-zero components of edge.
    const delta = V.sub(target, ref);
    for (let i = 0; i < 3; i++) if (edge[i] === 0) delta[i] = 0;
    return this.shift(delta);
  }

  /** @internal The gap of toEdge() and its kind: a number, or `{ buff }` as `to_edge(UP, buff=0.3)` in CE. */
  private _borderBuff(given: number | { buff?: number }, name: string): number {
    const buff = isNamed(given) && (given.buff !== undefined || Object.keys(given).length === 0) ? given.buff ?? 0.5 : given;
    this._checkNumber(buff, `${name}: buff`);
    return buff as number;
  }

  toCorner(corner: number[], buff: number | { buff?: number } = 0.5, frame?: { width: number; height: number }): this {
    return this.toEdge(corner, buff, frame);
  }

  center(): this {
    return this.shift(V.neg(this.getCenter()));
  }

  // Manim CE Mobject.next_to (mobject.py ~1809):
  //   target_point = target.get_critical_point(aligned_edge + direction)
  //   point_to_align = aligner.get_critical_point(aligned_edge - direction)
  //   self.shift((target_point - point_to_align + buff * direction) * coor_mask)
  // Accepts positional args (`nextTo(b, RIGHT, 0.25, UP)`) or an options
  // object in the buff or alignedEdge slot (`nextTo(b, RIGHT, { buff, alignedEdge })`),
  // which is what py2ts folds Python keyword args into.
  nextTo(
    mobjectOrPoint: Mobject | number[],
    direction: number[] = V.RIGHT,
    buff: number | NextToOptions = 0.25,
    alignedEdge: number[] | NextToOptions | null = null,
    submobjectToAlign?: Mobject | null,
    indexOfSubmobjectToAlign?: number | null,
    coorMask?: number[],
  ): this {
    let opts: NextToOptions = {};
    if (typeof buff === "object" && buff !== null) opts = { ...buff };
    else opts.buff = buff;
    if (alignedEdge && !Array.isArray(alignedEdge)) opts = { ...opts, ...alignedEdge };
    else if (Array.isArray(alignedEdge)) opts.alignedEdge = alignedEdge;
    if (submobjectToAlign != null) opts.submobjectToAlign = submobjectToAlign;
    if (indexOfSubmobjectToAlign != null) opts.indexOfSubmobjectToAlign = indexOfSubmobjectToAlign;
    if (coorMask != null) opts.coorMask = coorMask;
    const edge = opts.alignedEdge ?? [0, 0, 0];
    const gap = opts.buff ?? 0.25;
    const mask = opts.coorMask ?? [1, 1, 1];
    this._checkNumber(gap, "nextTo(): buff");

    let targetPoint: number[];
    if (mobjectOrPoint instanceof Mobject) {
      const aligner = opts.indexOfSubmobjectToAlign != null
        ? mobjectOrPoint.submobjects[opts.indexOfSubmobjectToAlign]
        : mobjectOrPoint;
      targetPoint = aligner.getBoundaryPoint(V.add(edge, direction));
    } else {
      targetPoint = mobjectOrPoint;
    }
    const alignMob = opts.submobjectToAlign
      ?? (opts.indexOfSubmobjectToAlign != null ? this.submobjects[opts.indexOfSubmobjectToAlign] : this);
    const pointToAlign = alignMob.getBoundaryPoint(V.sub(edge, direction));
    const delta = V.add(V.sub(targetPoint, pointToAlign), V.scale(direction, gap));
    return this.shift([delta[0] * mask[0], delta[1] * mask[1], delta[2] * mask[2]]);
  }

  // --- style --------------------------------------------------------------
  setColor(color: ColorLike): this {
    this._color = Color.parse(color);
    for (const m of this.submobjects) m.setColor(color);
    return this;
  }

  /** setColor() on this mobject only, leaving its submobjects' colours alone. */
  private _setOwnColor(color: Color): void {
    const subs = this.submobjects;
    this.submobjects = [];
    try { this.setColor(color); } finally { this.submobjects = subs; }
    // A flat colour replaces a gradient, which the renderers would otherwise prefer.
    if ((this as any).gradientColors) (this as any).gradientColors = undefined;
    if ((this as any).gradientShape) (this as any).gradientShape = undefined;
  }

  /** CE `VMobject.get_color()`: the fill colour when there is a fill, else the stroke colour. */
  private _drawnColor(): Color {
    const vm = this as any;
    return (vm._isText || vm.fillOpacity > 0 ? vm.fillColor : vm.strokeColor) ?? this._color;
  }

  /** Family members that draw something themselves: those with points, and raster text. */
  private _colorableFamily(): Mobject[] {
    return this.getFamily().filter((m) => m.points.length > 0 || (m as any)._isText === true);
  }

  /**
   * CE `set_submobject_colors_by_gradient(*colors)`: colour the family members
   * that draw something in sequence, evenly spaced along the gradient through
   * `colors`. Each member gets one flat colour. One colour is the same as
   * `setColor`.
   */
  setSubmobjectColorsByGradient(...colors: ColorLike[]): this {
    if (colors.length === 0) throw new Error("setSubmobjectColorsByGradient needs at least one color.");
    if (colors.length === 1) return this.setColor(colors[0]);
    const mobs = this._colorableFamily();
    const steps = colorGradient(colors, mobs.length);
    mobs.forEach((m, i) => m._setOwnColor(steps[i]));
    return this;
  }

  /**
   * CE `set_submobject_colors_by_radial_gradient(center, radius, inner_color,
   * outer_color)`: colour each family member by how far its centre is from
   * `center` (default this mobject's centre), from `innerColor` there to
   * `outerColor` at `radius` and beyond.
   */
  setSubmobjectColorsByRadialGradient(
    center: number[] | null = null,
    radius = 1,
    innerColor: ColorLike = "#FFFFFF",
    outerColor: ColorLike = "#000000",
  ): this {
    const c = center ?? this.getCenter();
    for (const m of this._colorableFamily()) {
      const t = Math.min(V.distance(m.getCenter(), c) / radius, 1);
      m._setOwnColor(Color.lerp(innerColor, outerColor, t));
    }
    return this;
  }

  /** CE `set_colors_by_radial_gradient`: same as {@link setSubmobjectColorsByRadialGradient}. */
  setColorsByRadialGradient(
    center: number[] | null = null,
    radius = 1,
    innerColor: ColorLike = "#FFFFFF",
    outerColor: ColorLike = "#000000",
  ): this {
    return this.setSubmobjectColorsByRadialGradient(center, radius, innerColor, outerColor);
  }

  /**
   * CE `fade_to(color, alpha, family=True)`: move each family member's own
   * colour the fraction `alpha` of the way to `color`. As in CE a shape's
   * colour is its fill colour when it has a fill, otherwise its stroke colour,
   * and the result is set on both.
   */
  fadeTo(color: ColorLike, alpha: number, family = true): this {
    const mobs = family ? this._colorableFamily() : this._colorableFamily().filter((m) => m === this);
    for (const m of mobs) {
      m._setOwnColor(Color.lerp(m._drawnColor(), color, alpha));
    }
    return this;
  }

  /** CE `to_original_color()`: give the whole family this mobject's own colour (its fill colour when it has a fill, else its stroke colour). */
  toOriginalColor(): this {
    return this.setColor(this._drawnColor());
  }

  setOpacity(o: number): this {
    this.opacity = o;
    for (const m of this.submobjects) m.setOpacity(o);
    return this;
  }

  fade(darkness = 0.5): this {
    return this.setOpacity(this.opacity * (1 - darkness));
  }

  // --- visual effects (src/core/effects.ts) --------------------------------
  // Renderer support varies: CanvasRenderer applies these per-mobject via an
  // offscreen composite (2D path; in 3D scenes only overlay text/images and
  // fixed-in-frame mobjects -- z-buffered solid geometry is skipped);
  // SVGRenderer emits native <filter> defs; ThreeRenderer ignores them (use
  // its post-processing pipeline instead). See docs/renderers.md.
  addEffect(...effects: Effect[]): this {
    (this.effects ??= []).push(...effects);
    return this;
  }

  clearEffects(): this {
    this.effects = undefined;
    return this;
  }

  blur(radius: number): this {
    return this.addEffect({ type: "blur", radius });
  }

  glow(radius: number, color?: ColorLike, strength?: number): this {
    return this.addEffect({ type: "glow", radius, color, strength });
  }

  dropShadow(opts: { blur?: number; color?: ColorLike; offsetX?: number; offsetY?: number } = {}): this {
    return this.addEffect({
      type: "shadow", blur: opts.blur ?? 8, color: opts.color,
      offsetX: opts.offsetX, offsetY: opts.offsetY,
    });
  }

  colorAdjust(opts: { brightness?: number; contrast?: number; saturate?: number; hueRotate?: number; grayscale?: number }): this {
    return this.addEffect({ type: "colorAdjust", ...opts });
  }

  noise(amount: number, opts: { monochrome?: boolean; seed?: number } = {}): this {
    return this.addEffect({ type: "noise", amount, ...opts });
  }

  // Ergonomic animation builder: `scene.play(mob.animate.shift(RIGHT).scale(2))`.
  // Also callable with animation options (CE `mob.animate(run_time=2)`):
  // `mob.animate({ runTime: 2, rateFunc: linear }).shift(RIGHT)`; see AnimateOptions.
  get animate(): any {
    return makeAnimateBuilder(this);
  }

  /**
   * GL `mob.always.method(...)`: call the method on every frame.
   * `label.always.nextTo(dot, UP)` is `always(label, "nextTo", dot, UP)`. Each
   * call gives the builder back, so calls can be chained. Untyped, like
   * `animate`; the function form checks the name and the arguments.
   */
  get always(): any {
    return _updaterBuilder(this, always);
  }
  // A subclass that has a field of this name keeps it.
  set always(value: any) { ownField(this, "always", value); }

  /**
   * GL `mob.f_always.method(...)`: as {@link always}, with a function for each
   * argument that is called on every frame: `dot.fAlways.setX(() => x.getValue())`.
   */
  get fAlways(): any {
    return _updaterBuilder(this, fAlways);
  }
  set fAlways(value: any) { ownField(this, "fAlways", value); }

  // --- updaters (for continuous animation) --------------------------------
  /**
   * What an updater does is hidden in its function, so while one runs, the
   * segments are drawn on every render and not taken from the partial-movie
   * cache. `config.hashExtra` returns, as text, everything the updater reads
   * besides the mobjects on screen; with it the segments are cached, and a
   * change of that text draws them again:
   *
   * ```ts
   * flock.addUpdater((_m, dt) => flock.step(dt), {
   *   hashExtra: () => `${flock.perceptionRadius}:${flock.maxForce}`,
   * });
   * ```
   *
   * It is called once per segment, before the segment's first frame, with an
   * object whose `mobject(m)` and `value(v)` turn a mobject or an option into
   * text. Leaving something out of the text can replay old frames.
   */
  addUpdater(
    fn: Updater,
    config?: {
      hashExtra?: (print: Pick<Fingerprinter, "mobject" | "animation" | "value" | "cannotRead">) => string;
      stage?: "update" | "after-placement";
      /** CE `add_updater(index=...)`: insert at this position in the updater list instead of appending (negative counts from the end, as `Array.prototype.splice`). */
      index?: number;
      /** CE `add_updater(call_updater=True)`: also run the updater once now, with `dt = 0`. */
      callUpdater?: boolean;
    },
  ): this {
    if (config?.hashExtra) (fn as any).hashExtra = config.hashExtra;
    // `stage: "after-placement"` runs the updater after the placement hook
    // (see `attachPlacementHook`), so it reads placed geometry (a leader line
    // that must follow a placed label, an `alwaysRedraw` that depends on one).
    // The default is the ordinary stage, before camera effects, tracks and
    // the placement hook, exactly as before.
    if (config?.stage === "after-placement") {
      (fn as any).stage = "after-placement";
      afterPlacementClock.count++;
    }
    if (config?.index == null) this.updaters.push(fn);
    else this.updaters.splice(config.index, 0, fn);
    if (config?.callUpdater) fn(this, 0);
    return this;
  }

  clearUpdaters(): this {
    this.updaters = [];
    for (const m of this.submobjects) m.clearUpdaters();
    return this;
  }

  update(dt: number): this {
    if (work) work.mobjectsVisited++;
    if (this.updatingSuspended) return this;
    for (const fn of this.updaters) {
      if ((fn as any).stage !== "after-placement") {
        fn(this, dt);
        if (work) work.mobjectUpdates++;
      }
    }
    for (const m of this.submobjects) m.update(dt);
    return this;
  }

  /** Run only the `stage: "after-placement"` updaters (family-deep), as the scene does after the placement hook. */
  updateAfterPlacement(dt: number): this {
    if (work) work.mobjectsVisited++;
    if (this.updatingSuspended) return this;
    for (const fn of this.updaters) {
      if ((fn as any).stage === "after-placement") {
        fn(this, dt);
        if (work) work.mobjectUpdates++;
      }
    }
    for (const m of this.submobjects) m.updateAfterPlacement(dt);
    return this;
  }

  /** Opt into CanvasRenderer's static-subtree render cache: on an
   *  unchanged frame (same geometry/style AND camera state), the renderer
   *  blits a cached bitmap instead of re-walking this mobject's bezier
   *  path. Best for elements that rarely change (dense axis labels,
   *  background grids) in a mostly-static-camera scene. */
  cacheStatic(enabled = true): this {
    this._cacheStatic = enabled;
    return this;
  }

  hasUpdaters(): boolean {
    if (this.updaters.length) return true;
    return this.submobjects.some((m) => m.hasUpdaters());
  }

  // --- become / state -----------------------------------------------------
  // Make this mobject become a deep copy of another's geometry & style. This is
  // the primitive behind always_redraw and transform-less morphs.
  become(
    mobject: Mobject,
    {
      matchHeight = false,
      matchWidth = false,
      matchDepth = false,
      matchCenter = false,
      stretch = false,
    }: {
      matchHeight?: boolean;
      matchWidth?: boolean;
      matchDepth?: boolean;
      matchCenter?: boolean;
      stretch?: boolean;
    } = {},
  ): this {
    const src = mobject.copy();
    if (stretch) {
      if (matchHeight) src.matchHeight(this);
      if (matchWidth) src.matchWidth(this);
      if (matchDepth) src.matchDepth(this);
    } else {
      const dims = [matchWidth, matchHeight, matchDepth];
      for (let dim = 0; dim < 3; dim++) {
        if (dims[dim]) src.rescaleToFit(this.lengthOverDim(dim), dim, false);
      }
    }
    if (matchCenter) src.moveTo(this.getCenter());

    // Copy geometry/style member-wise across the family, growing/shrinking the
    // submobject list to match.
    this.points = src.points.map((p) => [p[0], p[1], p[2]]);
    this._color = Color.parse(src.color);
    this.opacity = src.opacity;
    this.zIndex = src.zIndex;
    // Copy any extra style fields subclasses added (fill/stroke/etc.) --
    // the primitive behind always_redraw and transform-less morphs.
    copyMemberwiseStyle(this, src);
    this.submobjects = src.submobjects;
    ownParts(this);
    return this;
  }

  /**
   * Draw this mobject (and its family) in screen space, ignoring the 3D
   * camera, like a HUD or title (ManimGL's `fix_in_frame`). Sets the same
   * flag as `ThreeDScene.addFixedInFrameMobjects()`, on every family member,
   * but does not add the mobject to a scene. It only has an effect where
   * that flag is read: under a 3D camera, in the Canvas renderer's z-buffer
   * path and in the Three/WebGL renderer.
   */
  fixInFrame(): this {
    for (const m of this.getFamily()) (m as any)._fixedInFrame = true;
    return this;
  }

  /** Undo `fixInFrame()` for this mobject and its family (ManimGL's `unfix_from_frame`). */
  unfixFromFrame(): this {
    for (const m of this.getFamily()) (m as any)._fixedInFrame = false;
    return this;
  }

  /** Whether `fixInFrame()` (or `addFixedInFrameMobjects`) flagged this mobject itself. */
  isFixedInFrame(): boolean {
    return !!(this as any)._fixedInFrame;
  }

  /**
   * Keep this mobject (and its family) turned to the viewer: its centre moves
   * with the 3D camera, but it is not turned or drawn in perspective, like a
   * label at a point. Sets the same flag as
   * `ThreeDScene.addFixedOrientationMobjects()`, on every family member, and
   * is read in the same places as that of {@link Mobject.fixInFrame}. It does
   * not add the mobject to a scene.
   */
  fixOrientation(): this {
    for (const m of this.getFamily()) (m as any)._fixedOrientation = true;
    return this;
  }

  /** Undo `fixOrientation()` for this mobject and its family. */
  unfixOrientation(): this {
    for (const m of this.getFamily()) (m as any)._fixedOrientation = false;
    return this;
  }

  /** Whether `fixOrientation()` (or `addFixedOrientationMobjects`) flagged this mobject itself. */
  isFixedOrientation(): boolean {
    return !!(this as any)._fixedOrientation;
  }

  /**
   * How light changes the fill under a 3D camera (ManimGL's `set_shading`), for this mobject and its family.
   * `reflectiveness` brightens what faces the light, `gloss` adds a bright spot where the light is mirrored to the
   * camera, and `shadow` darkens what faces away; 0 is none of it, and values around 0.2 to 0.5 are usual. One that
   * is left out stays as it is. A first call starts from ManimGL's 0.3, 0.2, 0.4 for a surface or a solid, and from
   * zeros for anything else. The light is `camera.lightSource`. Without a call, a surface keeps the simpler light of
   * its own options. With `lit: true` the lights of the WebGL renderer shade instead; see {@link Mobject.setMaterial}.
   */
  setShading(reflectiveness?: number, gloss?: number, shadow?: number): this {
    const values = [reflectiveness, gloss, shadow];
    for (const v of values) if (v !== undefined && !Number.isFinite(v)) throw new TypeError(`setShading() takes numbers, got ${v}`);
    for (const m of this.getFamily() as any[]) m._shading = withShading(m, values);
    return this;
  }

  /** `[reflectiveness, gloss, shadow]` as {@link Mobject.setShading} set them, or null. */
  getShading(): [number, number, number] | null {
    const s = (this as any)._shading;
    return s ? [s[0], s[1], s[2]] : null;
  }

  setReflectiveness(value: number): this { return this.setShading(value); }
  setGloss(value: number): this { return this.setShading(undefined, value); }
  setShadow(value: number): this { return this.setShading(undefined, undefined, value); }
  getReflectiveness(): number { return this.getShading()?.[0] ?? 0; }
  getGloss(): number { return this.getShading()?.[1] ?? 0; }
  getShadow(): number { return this.getShading()?.[2] ?? 0; }

  /**
   * What the lights of a WebGL renderer with `lit: true` do with this mobject and its family: `roughness`
   * (default 0.6) and `metalness` (default 0), both 0 to 1. Other renderers do not use it.
   */
  setMaterial(material: SurfaceMaterial): this {
    checkShare("roughness", material.roughness);
    checkShare("metalness", material.metalness);
    for (const m of this.getFamily() as any[]) m._material = { ...m._material, ...material };
    return this;
  }

  /**
   * Show only the part of this mobject and its family where `dot(point, vect) + threshold` is not negative
   * (ManimGL's `set_clip_plane`): `setClipPlane([1, 0, 0], 2)` keeps what is right of x = -2. The plane stays where
   * it is when the mobject moves. Of several planes, this sets the first.
   */
  setClipPlane(vect: number[], threshold: number): this {
    const plane = checkPlane(vect, threshold, "setClipPlane()");
    for (const m of this.getFamily() as any[]) m._clipPlanes = [plane, ...(m._clipPlanes ?? []).slice(1)];
    return this;
  }

  /** Show only what every plane keeps; each is `[vect, threshold]` as in {@link Mobject.setClipPlane}. */
  setClipPlanes(...planes: Array<[vect: number[], threshold: number]>): this {
    const all = planes.map(([vect, threshold]) => checkPlane(vect, threshold, "setClipPlanes()"));
    for (const m of this.getFamily() as any[]) m._clipPlanes = all;
    return this;
  }

  /** Show the whole of this mobject and its family again. */
  deactivateClipPlane(): this {
    for (const m of this.getFamily() as any[]) delete m._clipPlanes;
    return this;
  }

  /** Show only what is inside the left, right, lower and upper edge of `box` as they are now (ManimGL's `clip_to_box`). */
  clipToBox(box: Mobject): this {
    return this.setClipPlanes(
      [[1, 0, 0], -box.getLeft()[0]], [[-1, 0, 0], box.getRight()[0]],
      [[0, 1, 0], -box.getBottom()[1]], [[0, -1, 0], box.getTop()[1]],
    );
  }

  /**
   * Under a 3D camera, draw this mobject and its family over everything that has a depth, also where something is in
   * front of it. Several such mobjects cover each other in the order of the scene.
   */
  deactivateDepthTest(): this {
    for (const m of this.getFamily() as any[]) m._depthTest = false;
    return this;
  }

  /** Let depth decide again what covers this mobject and its family. This is how every mobject starts. */
  applyDepthTest(): this {
    for (const m of this.getFamily() as any[]) delete m._depthTest;
    return this;
  }

  // Store a deep copy of the current state; restore() reverts to it.
  saveState(): this {
    this.savedState = savedFrom(this);
    return this;
  }

  restore(): this {
    if (!this.savedState) throw new Error("Trying to restore without having saved.");
    const saved = this.savedState;
    showAsSaved(this, () => this.become(saved));
    return this;
  }

  // Create and store a copy to be mutated as an animation target.
  generateTarget(useDeepcopy = true): Mobject {
    this.target = useDeepcopy ? targetFrom(this) : this;
    return this.target;
  }

  // --- alignment ----------------------------------------------------------
  /** CE / GL `length_over_dim(dim)`: the bounding-box extent along axis `dim` (0 = x, 1 = y, 2 = z). */
  lengthOverDim(dim: number): number {
    const { min, max } = this.getBoundingBox();
    return max[dim] - min[dim];
  }

  // Align this mobject's edge in `direction` to the other's same edge (or point).
  alignTo(mobjectOrPoint: Mobject | number[], direction: number[] = V.UP): this {
    for (let dim = 0; dim < 3; dim++) {
      if (direction[dim] !== 0) {
        this.setCoord(this.getCoordFromRef(mobjectOrPoint, dim, direction), dim, direction);
      }
    }
    return this;
  }

  private getCoordFromRef(mobjectOrPoint: Mobject | number[], dim: number, direction: number[]): number {
    if (mobjectOrPoint instanceof Mobject) return mobjectOrPoint.getBoundaryPoint(direction)[dim];
    return mobjectOrPoint[dim];
  }

  // --- match family -------------------------------------------------------
  matchColor(mobject: Mobject): this {
    return this.setColor(mobject.color);
  }

  matchDimSize(mobject: Mobject, dim: number): this {
    return this.rescaleToFit(mobject.lengthOverDim(dim), dim, false);
  }

  matchWidth(mobject: Mobject): this {
    return this.matchDimSize(mobject, 0);
  }

  matchHeight(mobject: Mobject): this {
    return this.matchDimSize(mobject, 1);
  }

  matchDepth(mobject: Mobject): this {
    return this.matchDimSize(mobject, 2);
  }

  matchCoord(mobject: Mobject, dim: number, direction: number[] = V.ORIGIN): this {
    return this.setCoord(mobject.getCoord(dim, direction), dim, direction);
  }

  matchX(mobject: Mobject, direction: number[] = V.ORIGIN): this {
    return this.matchCoord(mobject, 0, direction);
  }

  matchY(mobject: Mobject, direction: number[] = V.ORIGIN): this {
    return this.matchCoord(mobject, 1, direction);
  }

  matchZ(mobject: Mobject, direction: number[] = V.ORIGIN): this {
    return this.matchCoord(mobject, 2, direction);
  }

  matchPoints(mobject: Mobject): this {
    this.points = mobject.points.map((p) => [p[0], p[1], p[2]]);
    return this;
  }

  // --- coordinates --------------------------------------------------------
  getCoord(dim: number, direction: number[] = V.ORIGIN): number {
    return this.getBoundaryPoint(direction)[dim];
  }

  setCoord(value: number, dim: number, direction: number[] = V.ORIGIN): this {
    this._checkNumber(value, `${["setX", "setY", "setZ"][dim] ?? "setCoord"}(): the coordinate`);
    const cur = this.getCoord(dim, direction);
    const shift = [0, 0, 0];
    shift[dim] = value - cur;
    return this.shift(shift);
  }

  getX(direction: number[] = V.ORIGIN): number {
    return this.getCoord(0, direction);
  }

  getY(direction: number[] = V.ORIGIN): number {
    return this.getCoord(1, direction);
  }

  getZ(direction: number[] = V.ORIGIN): number {
    return this.getCoord(2, direction);
  }

  setX(x: number | { x: number; direction?: number[] }, direction: number[] = V.ORIGIN): this {
    if (isNamed(x) && x.x !== undefined) return this.setCoord(x.x, 0, x.direction ?? direction);
    return this.setCoord(x as number, 0, direction);
  }

  setY(y: number | { y: number; direction?: number[] }, direction: number[] = V.ORIGIN): this {
    if (isNamed(y) && y.y !== undefined) return this.setCoord(y.y, 1, y.direction ?? direction);
    return this.setCoord(y as number, 1, direction);
  }

  setZ(z: number | { z: number; direction?: number[] }, direction: number[] = V.ORIGIN): this {
    if (isNamed(z) && z.z !== undefined) return this.setCoord(z.z, 2, z.direction ?? direction);
    return this.setCoord(z as number, 2, direction);
  }

  // --- scale/stretch to fit ----------------------------------------------
  rescaleToFit(length: number, dim: number, stretch: boolean): this {
    const oldLength = this.lengthOverDim(dim);
    if (oldLength === 0) return this;
    this._checkNumber(length, `The new ${["width", "height", "depth"][dim] ?? "length"} (setWidth, scaleToFitHeight, ...)`);
    if (stretch) {
      this.stretch(length / oldLength, dim);
    } else {
      this.scale(length / oldLength);
    }
    return this;
  }

  scaleToFitWidth(w: number | { width: number }): this {
    return this.rescaleToFit(byName<number>(w, "width"), 0, false);
  }

  scaleToFitHeight(h: number | { height: number }): this {
    return this.rescaleToFit(byName<number>(h, "height"), 1, false);
  }

  scaleToFitDepth(d: number | { depth: number }): this {
    return this.rescaleToFit(byName<number>(d, "depth"), 2, false);
  }

  stretchToFitWidth(w: number | { width: number }): this {
    return this.rescaleToFit(byName<number>(w, "width"), 0, true);
  }

  stretchToFitHeight(h: number | { height: number }): this {
    return this.rescaleToFit(byName<number>(h, "height"), 1, true);
  }

  stretchToFitDepth(d: number | { depth: number }): this {
    return this.rescaleToFit(byName<number>(d, "depth"), 2, true);
  }

  // --- point functions ----------------------------------------------------
  applyPointsFunctionAboutPoint(
    fn: (points: number[][]) => number[][],
    aboutPoint?: number[],
  ): this {
    const about = aboutPoint ?? this.getCenter();
    for (const m of this.getFamily()) {
      if (!m.points.length) continue;
      const shifted = m.points.map((p) => V.sub(p, about));
      const transformed = fn(shifted);
      for (let i = 0; i < m.points.length; i++) m.points[i] = V.add(transformed[i], about);
    }
    return this;
  }

  applyFunction(fn: (p: number[]) => number[]): this {
    return this.applyToPoints((p) => {
      const r = fn(p);
      return [r[0], r[1] ?? 0, r[2] ?? 0];
    });
  }

  // Apply a 2x2 or 3x3 matrix (about a point, default center).
  applyMatrix(matrix: number[][], { aboutPoint }: { aboutPoint?: number[] } = {}): this {
    // Normalize a 2x2 matrix into 3x3.
    let m3: number[][];
    if (matrix.length === 2) {
      m3 = [
        [matrix[0][0], matrix[0][1], 0],
        [matrix[1][0], matrix[1][1], 0],
        [0, 0, 1],
      ];
    } else {
      m3 = matrix;
    }
    return this.applyPointsFunctionAboutPoint(
      (points) => points.map((p) => V.matrixVectorProduct(m3, p)),
      aboutPoint ?? this.getCenter(),
    );
  }

  // Treat (x, y) as a complex number and apply fn; z stays fixed.
  applyComplexFunction(
    fn: (z: { re: number; im: number }) => { re: number; im: number } | number[],
    { aboutPoint }: { aboutPoint?: number[] } = {},
  ): this {
    return this.applyFunction((p) => {
      const z = V.R3ToComplex(p);
      const w = fn(z);
      const out = V.complexToR3(w as any);
      return [out[0], out[1], p[2]];
    });
  }

  // --- submobject ops -----------------------------------------------------
  addToBack(...mobs: (Mobject | Mobject[])[]): this {
    const flat = mobs.flat().filter((m) => m && !this.submobjects.includes(m));
    this.submobjects = [...flat, ...this.submobjects];
    for (const m of flat) joined(this, m);
    return this;
  }

  insert(index: number, mob: Mobject): this {
    this.submobjects.splice(index, 0, mob);
    joined(this, mob);
    return this;
  }

  sort(fn?: (mob: Mobject) => number): this {
    const key = fn ?? ((m: Mobject) => {
      const c = m.getCenter();
      return c[0] * 1e6 + c[1];
    });
    this.submobjects.sort((a, b) => key(a) - key(b));
    return this;
  }

  /** Put the submobjects in a random order. It follows the seed of the scene, see `random()`. */
  shuffle(): this {
    for (let i = this.submobjects.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [this.submobjects[i], this.submobjects[j]] = [this.submobjects[j], this.submobjects[i]];
    }
    return this;
  }

  invert(): this {
    this.submobjects.reverse();
    return this;
  }

  // Lay out submobjects in a line along `direction`, then (by default) recenter.
  // Manim CE Mobject.arrange(direction, buff, center=True, **next_to_kwargs)
  // (mobject.py ~2738): every submobject is next_to'd its predecessor with the
  // same kwargs, then the group is recentered.
  arrange(
    direction: number[] = V.RIGHT,
    buff: number | (NextToOptions & { center?: boolean }) = 0.25,
    options: NextToOptions & { center?: boolean } = {},
  ): this {
    const merged: NextToOptions & { center?: boolean } = typeof buff === "object" && buff !== null
      ? { ...buff, ...options }
      : { buff, ...options };
    const { center = true, ...nextToOpts } = merged;
    for (let i = 1; i < this.submobjects.length; i++) {
      this.submobjects[i].nextTo(this.submobjects[i - 1], direction, nextToOpts);
    }
    if (center) this.center();
    return this;
  }

  arrangeInGrid(
    {
      rows,
      cols,
      buff = 0.25,
      rowHeights,
      colWidths,
      flowOrder = "rd",
      cellAlignment = V.ORIGIN,
      rowAlignments,
      colAlignments,
      uniformCells = false,
    }: {
      rows?: number;
      cols?: number;
      buff?: number | [number, number];
      rowHeights?: number[];
      colWidths?: number[];
      /** Fill order (CE `flow_order`): "rd", "dr", "ld", "dl", "ru", "ur",
       *  "lu" or "ul". "rd" fills rightwards, then downwards. */
      flowOrder?: string;
      /** Which side or corner of its cell each member sits at, e.g. `UL` (CE
       *  `cell_alignment`). Default centred. */
      cellAlignment?: number[];
      /** One letter per row, top to bottom: "u", "c" or "d" (CE
       *  `row_alignments`). Wins over `cellAlignment`; also sets the number of
       *  rows when `rows` is not given. */
      rowAlignments?: string;
      /** One letter per column, left to right: "l", "c" or "r" (CE
       *  `col_alignments`). Wins over `cellAlignment`; also sets the number of
       *  columns when `cols` is not given. */
      colAlignments?: string;
      /** Give every cell the width of the widest and the height of the tallest
       *  member. Default false: each column is as wide as its own widest member
       *  and each row as tall as its own tallest one, as in CE. */
      uniformCells?: boolean;
    } = {},
  ): this {
    const mobs = this.submobjects;
    const n = mobs.length;
    if (n === 0) return this;

    // Resolve rows/cols.
    let r = rows ?? rowAlignments?.length ?? (uniformCells ? undefined : rowHeights?.length);
    let c = cols ?? colAlignments?.length ?? (uniformCells ? undefined : colWidths?.length);
    if (r === undefined && c === undefined) {
      c = Math.ceil(Math.sqrt(n));
      r = Math.ceil(n / c);
    } else if (r === undefined) {
      r = Math.ceil(n / (c as number));
    } else if (c === undefined) {
      c = Math.ceil(n / r);
    }

    const [bx, by] = Array.isArray(buff) ? buff : [buff, buff];
    const alignX = gridAlignments(colAlignments, c as number, { l: -1, c: 0, r: 1 }, "colAlignments", cellAlignment[0]);
    const alignY = gridAlignments(rowAlignments, r as number, { u: 1, c: 0, d: -1 }, "rowAlignments", cellAlignment[1]);

    // The grid position of the k-th member.
    const cellOf = (k: number): [number, number] => {
      // "d" / "u" first: down (or up) the columns; otherwise along the rows.
      const byColumn = flowOrder[0] === "d" || flowOrder[0] === "u";
      let row = byColumn ? k % (r as number) : Math.floor(k / (c as number));
      let col = byColumn ? Math.floor(k / (r as number)) : k % (c as number);
      if (flowOrder.includes("l")) col = (c as number) - 1 - col;
      if (flowOrder.includes("u")) row = (r as number) - 1 - row;
      return [row, col];
    };

    if (!uniformCells) {
      if ((r as number) * (c as number) < n) throw new RangeError(`arrangeInGrid: ${r} rows and ${c} columns are too few for ${n} submobjects.`);
      // CE: each column is as wide as its widest member, each row as tall as its tallest.
      const sizes = (given: (number | null)[] | undefined, count: number, axis: 0 | 1, name: string): number[] => {
        if (given && given.length !== count) throw new RangeError(`arrangeInGrid: ${name} has ${given.length} entries for ${count} cells.`);
        const out = new Array(count).fill(0);
        mobs.forEach((m, k) => {
          const i = cellOf(k)[axis === 0 ? 1 : 0];
          out[i] = Math.max(out[i], axis === 0 ? m.getWidth() : m.getHeight());
        });
        return out.map((v, i) => given?.[i] ?? v);
      };
      const widths = sizes(colWidths, c as number, 0, "colWidths");
      const heights = sizes(rowHeights, r as number, 1, "rowHeights");
      const centres = (list: number[], gap: number): number[] => {
        let at = 0;
        return list.map((size) => { const mid = at + size / 2; at += size + gap; return mid; });
      };
      const xs = centres(widths, bx), ys = centres(heights, by);
      mobs.forEach((m, k) => {
        const [row, col] = cellOf(k);
        const ax = alignX[col], ay = alignY[row];
        m.moveTo([xs[col] + (ax * widths[col]) / 2, -ys[row] + (ay * heights[row]) / 2, 0], ax || ay ? [ax, ay, 0] : undefined);
      });
      this.center();
      return this;
    }

    // Cell sizes: use max width/height of submobjects (or provided arrays).
    let cellW = 0;
    let cellH = 0;
    for (const m of mobs) {
      cellW = Math.max(cellW, m.getWidth());
      cellH = Math.max(cellH, m.getHeight());
    }
    const stepX = (colWidths ? undefined : cellW + bx);
    const stepY = (rowHeights ? undefined : cellH + by);

    // Precompute column x-offsets and row y-offsets (top-to-bottom).
    const colX: number[] = [];
    let acc = 0;
    for (let j = 0; j < (c as number); j++) {
      colX.push(acc);
      acc += colWidths ? (colWidths[j] ?? cellW) + bx : (stepX as number);
    }
    const rowY: number[] = [];
    acc = 0;
    for (let i = 0; i < (r as number); i++) {
      rowY.push(acc);
      acc += rowHeights ? (rowHeights[i] ?? cellH) + by : (stepY as number);
    }

    for (let k = 0; k < n; k++) {
      const [row, col] = cellOf(k);
      const ax = alignX[col] ?? 0;
      const ay = alignY[row] ?? 0;
      if (ax === 0 && ay === 0) {
        mobs[k].moveTo([colX[col], -rowY[row], 0]);
      } else {
        // Put the member's edge (or corner) on the same edge of its cell.
        const w = colWidths?.[col] ?? cellW;
        const h = rowHeights?.[row] ?? cellH;
        mobs[k].moveTo([colX[col] + (ax * w) / 2, -rowY[row] + (ay * h) / 2, 0], [ax, ay, 0]);
      }
    }
    this.center();
    return this;
  }

  // --- queries ------------------------------------------------------------
  getAllPoints(): number[][] {
    const out: number[][] = [];
    for (const p of this.allPoints()) out.push(p);
    return out;
  }

  getStartAndEnd(): [Vec3, Vec3] {
    const pts = this.getAllPoints();
    if (!pts.length) return [[0, 0, 0], [0, 0, 0]];
    const s = pts[0];
    const e = pts[pts.length - 1];
    return [[s[0], s[1], s[2]], [e[0], e[1], e[2]]];
  }

  getMidpoint(): Vec3 {
    const p = this.pointFromProportion(0.5);
    return [p[0], p[1], p[2] ?? 0];
  }

  // Fallback proportion: linear interpolation over the ordered point list.
  pointFromProportion(alpha: number): number[] {
    const pts = this.getAllPoints();
    if (!pts.length) return [0, 0, 0];
    if (pts.length === 1) return [pts[0][0], pts[0][1], pts[0][2]];
    const a = Math.max(0, Math.min(1, alpha));
    const scaled = a * (pts.length - 1);
    const i = Math.floor(scaled);
    if (i >= pts.length - 1) {
      const last = pts[pts.length - 1];
      return [last[0], last[1], last[2]];
    }
    return V.lerp(pts[i], pts[i + 1], scaled - i);
  }

  getCenterOfMass(): Vec3 {
    return V.centerOfMass(this.getAllPoints());
  }

  // --- updaters (extended) ------------------------------------------------
  removeUpdater(fn: Updater): this {
    this.updaters = this.updaters.filter((u) => u !== fn);
    return this;
  }

  getUpdaters(): Updater[] {
    return this.updaters;
  }

  /**
   * CE `match_updaters(mobject)`: clear this mobject's updaters (family-deep,
   * as `clearUpdaters()`), then add `mobject`'s own updaters in order. The
   * functions are shared, not copied: an updater that works through its `mob`
   * argument now acts on this mobject, one that closes over the other mobject
   * still acts on that one.
   */
  matchUpdaters(mobject: Mobject): this {
    const theirs = [...mobject.getUpdaters()];
    this.clearUpdaters();
    for (const fn of theirs) this.updaters.push(fn);
    return this;
  }

  /** CE `get_family_updaters()`: the updaters of this mobject and every family member, in family order. */
  getFamilyUpdaters(): Updater[] {
    const out: Updater[] = [];
    for (const m of this.getFamily()) for (const fn of m.updaters) out.push(fn);
    return out;
  }

  /**
   * CE `has_time_based_updater()`: true if one of this mobject's own updaters
   * takes `dt`. CE reads the parameter name; JavaScript has only
   * `Function.length`, so this is `fn.length >= 2`. That is wrong for an
   * updater that declares `dt` with a default value or as a rest parameter
   * (`(m, dt = 0) => ...` and `(m, ...rest) => ...` both have length 1), and
   * for a two-parameter function that never reads `dt`.
   */
  hasTimeBasedUpdater(): boolean {
    return this.updaters.some((fn) => fn.length >= 2);
  }

  suspendUpdating(): this {
    this.updatingSuspended = true;
    for (const m of this.submobjects) m.suspendUpdating();
    return this;
  }

  resumeUpdating(): this {
    this.updatingSuspended = false;
    for (const m of this.submobjects) m.resumeUpdating();
    return this;
  }

  // --- z-index ------------------------------------------------------------
  setZIndex(value: number): this {
    this.zIndex = value;
    for (const m of this.submobjects) m.setZIndex(value);
    return this;
  }

  // --- manim helpers (#130): endpoints, corners, placement, sizing ---------
  /** CE `get_start()`: a copy of this mobject's own first point. Throws when it has no points of its own (a group). */
  getStart(): number[] {
    if (!this.points.length) throw new Error(`${this.constructor.name}.getStart(): this mobject has no points of its own.`);
    const p = this.points[0];
    return [p[0], p[1], p[2] ?? 0];
  }

  /** CE `get_end()`: a copy of this mobject's own last point. Throws when it has no points of its own (a group). */
  getEnd(): number[] {
    if (!this.points.length) throw new Error(`${this.constructor.name}.getEnd(): this mobject has no points of its own.`);
    const p = this.points[this.points.length - 1];
    return [p[0], p[1], p[2] ?? 0];
  }

  /**
   * CE `put_start_and_end_on(start, end)`: scale, turn and move this mobject,
   * submobjects included, so that its own first point is on `start` and its last
   * on `end`. A closed shape has no direction to turn, so it is only moved to
   * `start`, as in CE. Throws when it has no points of its own (a group).
   */
  putStartAndEndOn(start: number[], end: number[]): this {
    if (!this.points.length) throw new Error(`${this.constructor.name}.putStartAndEndOn(): this mobject has no points of its own.`);
    const from = V.clone(this.getStart());
    const current = V.sub(this.getEnd(), from), target = V.sub(end, start);
    const length = V.length(current);
    if (length > 1e-9) {
      const cross = V.cross(current, target);
      const angle = Math.atan2(V.length(cross), V.dot(current, target));
      let axis: number[] = cross;
      if (V.length(cross) <= 1e-12 * length * V.length(target)) {
        // Same or opposite direction: turn in the plane of the screen, or about
        // any perpendicular axis when the mobject points along z.
        const across = V.cross(current, V.cross(V.OUT, current));
        axis = V.length(across) > 1e-9 * length * length ? across : V.UP;
      }
      this.scale(V.length(target) / length, { aboutPoint: from });
      if (angle > 0) this.rotate(angle, { aboutPoint: from, axis: V.normalize(axis) });
    }
    return this.shift(V.sub(start, from));
  }

  /** GL `get_bounding_box_point(direction)`: same as {@link getCriticalPoint}. */
  getBoundingBoxPoint(direction: number[]): Vec3 { return this.getBoundaryPoint(direction); }

  /**
   * GL `get_all_corners()`: the eight corners of the bounding box, in
   * ManimGL's order: y varies slowest, then x, then z (so the first four are
   * the bottom face: min-x min-z, min-x max-z, max-x min-z, max-x max-z).
   */
  getAllCorners(): Vec3[] {
    const { min, max } = this.getBoundingBox();
    const out: Vec3[] = [];
    for (const y of [min[1], max[1]]) for (const x of [min[0], max[0]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
    return out;
  }

  /** GL `pfp(alpha)`: short for {@link pointFromProportion}. */
  pfp(alpha: number): number[] { return this.pointFromProportion(alpha); }

  /** CE `apply_to_family(func)`: call `func` on every family member that has points. */
  applyToFamily(func: (mob: Mobject) => void): this {
    for (const m of this.familyMembersWithPoints()) func(m);
    return this;
  }

  /** CE `apply_function_to_position(function)`: move the centre to `function(centre)`, without changing the shape. */
  applyFunctionToPosition(fn: (p: number[]) => number[]): this {
    const r = fn(this.getCenter());
    return this.moveTo([r[0], r[1] ?? 0, r[2] ?? 0]);
  }

  /** CE `apply_function_to_submobject_positions(function)`: {@link applyFunctionToPosition} on each direct submobject. */
  applyFunctionToSubmobjectPositions(fn: (p: number[]) => number[]): this {
    for (const m of this.submobjects) m.applyFunctionToPosition(fn);
    return this;
  }

  /** CE `stretch_about_point(factor, dim, point)`: {@link stretch} about `point`. */
  stretchAboutPoint(factor: number, dim: number, point: number[]): this {
    return this.stretch(factor, dim, { aboutPoint: point });
  }

  /** GL `stretch_in_place(factor, dim)`: {@link stretch} about the centre. */
  stretchInPlace(factor: number, dim: number): this {
    return this.stretch(factor, dim);
  }

  /**
   * CE `space_out_submobjects(factor=1.5)`: scale the whole mobject by
   * `factor`, then scale each direct submobject back by `1 / factor`, so the
   * submobjects keep their size and move apart.
   */
  spaceOutSubmobjects(factor: number | { factor?: number; aboutPoint?: number[] } = 1.5, opts: { aboutPoint?: number[] } = {}): this {
    if (isNamed(factor)) return this.spaceOutSubmobjects(factor.factor ?? 1.5, { ...factor, ...opts });
    this._checkNumber(factor, "spaceOutSubmobjects(): the factor");
    this.scale(factor, opts);
    for (const m of this.submobjects) m.scale(1 / factor);
    return this;
  }

  /**
   * CE `align_on_border(direction, buff=0.5)`: move so that the edge (or
   * corner) in `direction` is `buff` inside that edge of the frame. Only the
   * axes `direction` is non-zero on move. `frame` defaults to the standard
   * 14.222 x 8 frame, as for {@link toEdge}.
   */
  alignOnBorder(direction: number[], buff: number | { buff?: number } = 0.5, frame: { width: number; height: number } = { width: 14.222, height: 8 }): this {
    const gap = this._borderBuff(buff, "alignOnBorder()");
    const half = [frame.width / 2, frame.height / 2, 0];
    const point = this.getBoundaryPoint(direction);
    const delta = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const sign = Math.sign(direction[i] ?? 0);
      if (sign !== 0) delta[i] = sign * half[i] - point[i] - gap * direction[i];
    }
    return this.shift(delta);
  }

  /**
   * CE `shift_onto_screen(buff=0.5)`: for each frame edge this mobject sticks
   * out past (less `buff`), move it back inside with {@link alignOnBorder}.
   */
  shiftOntoScreen(opts: { buff?: number; frame?: { width: number; height: number } } = {}): this {
    const buff = opts.buff ?? 0.5;
    const frame = opts.frame ?? { width: 14.222, height: 8 };
    const half = [frame.width / 2, frame.height / 2];
    for (const vect of [V.UP, V.DOWN, V.LEFT, V.RIGHT]) {
      const dim = vect[0] !== 0 ? 0 : 1;
      const edge = this.getBoundaryPoint(vect);
      if (edge[dim] * vect[dim] > half[dim] - buff) this.alignOnBorder(vect, buff, frame);
    }
    return this;
  }

  /** CE `is_off_screen()`: true when the bounding box lies wholly outside the frame. */
  isOffScreen(frame: { width: number; height: number } = { width: 14.222, height: 8 }): boolean {
    const { min, max } = this.getBoundingBox();
    const hx = frame.width / 2, hy = frame.height / 2;
    return min[0] > hx || max[0] < -hx || min[1] > hy || max[1] < -hy;
  }

  /**
   * CE `repeat(count)`: repeat each family member's points `count` times, so
   * its path is traced that many times over (it looks the same). Used to give
   * a mobject more points before a transform.
   */
  repeat(count: number): this {
    const n = Math.floor(count);
    if (!(n > 1)) return this;
    for (const m of this.familyMembersWithPoints()) m._repeatOwnPoints(n);
    return this;
  }

  /** @internal Repeat this mobject's own points (VMobject also repeats its subpaths). */
  _repeatOwnPoints(count: number): void {
    const base = this.points;
    const out: number[][] = [];
    for (let k = 0; k < count; k++) for (const p of base) out.push([p[0], p[1], p[2]]);
    this.points = out;
  }

  /**
   * CE `surround(mobject, dim_to_match=0, stretch=False, buff=0.25)`: move and
   * resize this mobject to sit over `mobject` ({@link replace}), then scale it
   * so it is `buff` larger along `dimToMatch`.
   */
  surround(mobject: Mobject, { dimToMatch = 0, stretch = false, buff = 0.25 }: { dimToMatch?: number; stretch?: boolean; buff?: number } = {}): this {
    this.replace(mobject, { dimToMatch, stretch });
    const length = mobject.lengthOverDim(dimToMatch);
    if (length > 0) this.scale((length + buff) / length);
    return this;
  }

  /** The rectangle {@link addBackgroundRectangle} added, if any. */
  declare backgroundRectangle?: Mobject;

  /**
   * CE `add_background_rectangle(color=None, opacity=0.75)`: put a
   * `BackgroundRectangle` sized to this mobject behind its submobjects
   * (`addToBack`) and keep it in `backgroundRectangle`. Extra `config` keys go
   * to `BackgroundRectangle` (`buff`, ...). As in CE, a mobject that has
   * points of its own is drawn under the rectangle, since submobjects draw
   * after their parent.
   */
  addBackgroundRectangle(config: { color?: ColorLike; opacity?: number; [key: string]: any } = {}): this {
    if (!backgroundRectangleFactory) {
      throw new Error("addBackgroundRectangle needs BackgroundRectangle: import it (or anything from the package root) first.");
    }
    const { color, opacity = 0.75, ...rest } = config;
    const rectConfig: Record<string, any> = { ...rest, fillOpacity: opacity };
    if (color != null) rectConfig.color = color;
    this.backgroundRectangle = backgroundRectangleFactory(this, rectConfig);
    return this.addToBack(this.backgroundRectangle);
  }

  /** CE `add_background_rectangle_to_submobjects()`: {@link addBackgroundRectangle} on each direct submobject. */
  addBackgroundRectangleToSubmobjects(config: { color?: ColorLike; opacity?: number; [key: string]: any } = {}): this {
    for (const m of [...this.submobjects]) m.addBackgroundRectangle(config);
    return this;
  }

  /** CE `add_background_rectangle_to_family_members_with_points()`: {@link addBackgroundRectangle} on every family member that has points. */
  addBackgroundRectangleToFamilyMembersWithPoints(config: { color?: ColorLike; opacity?: number; [key: string]: any } = {}): this {
    for (const m of this.familyMembersWithPoints()) m.addBackgroundRectangle(config);
    return this;
  }

  // --- ManimGL sizing helpers ------------------------------------------------
  /** CE / GL `set_depth(depth, stretch=False)`: as {@link setWidth}, along z. */
  setDepth(d: number | { depth: number; stretch?: boolean }, stretch = false): this {
    if (isNamed(d) && d.depth !== undefined) return this.setDepth(d.depth, d.stretch ?? stretch);
    return this.rescaleToFit(d as number, 2, stretch);
  }

  /** GL `set_max_width(max_width)`: shrink to `maxWidth` if wider; otherwise unchanged. */
  setMaxWidth(maxWidth: number, stretch = false): this {
    return this.getWidth() > maxWidth ? this.setWidth(maxWidth, stretch) : this;
  }

  /** GL `set_max_height(max_height)`. */
  setMaxHeight(maxHeight: number, stretch = false): this {
    return this.getHeight() > maxHeight ? this.setHeight(maxHeight, stretch) : this;
  }

  /** GL `set_max_depth(max_depth)`. */
  setMaxDepth(maxDepth: number, stretch = false): this {
    return this.getDepth() > maxDepth ? this.setDepth(maxDepth, stretch) : this;
  }

  /** GL `set_min_width(min_width)`: grow to `minWidth` if narrower; otherwise unchanged. */
  setMinWidth(minWidth: number, stretch = false): this {
    return this.getWidth() < minWidth ? this.setWidth(minWidth, stretch) : this;
  }

  /** GL `set_min_height(min_height)`. */
  setMinHeight(minHeight: number, stretch = false): this {
    return this.getHeight() < minHeight ? this.setHeight(minHeight, stretch) : this;
  }

  /** GL `set_min_depth(min_depth)`. */
  setMinDepth(minDepth: number, stretch = false): this {
    return this.getDepth() < minDepth ? this.setDepth(minDepth, stretch) : this;
  }

  /** GL `set_shape(width, height, depth)`: stretch to each size given; `null` / omitted leaves that axis alone. */
  setShape(width?: number | null, height?: number | null, depth?: number | null): this {
    if (width != null) this.setWidth(width, true);
    if (height != null) this.setHeight(height, true);
    if (depth != null) this.setDepth(depth, true);
    return this;
  }

  /**
   * GL `arrange_to_fit_dim(length, dim, about_edge=ORIGIN)`: lay the direct
   * submobjects out along axis `dim`, in order, with equal gaps chosen so the
   * whole spans `length`; the point at `aboutEdge` stays where it was. With
   * fewer than two submobjects nothing moves.
   */
  arrangeToFitDim(length: number, dim: number, aboutEdge: number[] = V.ORIGIN): this {
    const n = this.submobjects.length;
    if (n <= 1) return this;
    this._checkNumber(length, `The new ${["width", "height", "depth"][dim] ?? "length"} (arrangeToFitWidth, ...)`);
    const ref = this.getBoundaryPoint(aboutEdge);
    let total = 0;
    for (const m of this.submobjects) total += m.lengthOverDim(dim);
    const buff = (length - total) / (n - 1);
    const back = [0, 0, 0];
    back[dim] = -1;
    let x = 0;
    for (const m of this.submobjects) {
      m.setCoord(x, dim, back);
      x += m.lengthOverDim(dim) + buff;
    }
    return this.moveTo(ref, aboutEdge);
  }

  /** GL `arrange_to_fit_width(width, about_edge=ORIGIN)`. */
  arrangeToFitWidth(width: number, aboutEdge: number[] = V.ORIGIN): this {
    return this.arrangeToFitDim(width, 0, aboutEdge);
  }

  /** GL `arrange_to_fit_height(height, about_edge=ORIGIN)`. */
  arrangeToFitHeight(height: number, aboutEdge: number[] = V.ORIGIN): this {
    return this.arrangeToFitDim(height, 1, aboutEdge);
  }

  /** GL `arrange_to_fit_depth(depth, about_edge=ORIGIN)`. */
  arrangeToFitDepth(depth: number, aboutEdge: number[] = V.ORIGIN): this {
    return this.arrangeToFitDim(depth, 2, aboutEdge);
  }

  /** @internal The container `replicate` / `getGrid` build: Group here, VGroup for a VMobject. */
  _makeGroup(mobs: Mobject[]): Mobject {
    return new Group(...mobs);
  }

  /** GL `replicate(n)`: a group of `n` copies of this mobject (a `VGroup` for a VMobject, else a `Group`). */
  replicate(n: number): Mobject {
    const copies: Mobject[] = [];
    for (let i = 0; i < n; i++) copies.push(this.copy());
    return this._makeGroup(copies);
  }

  /**
   * GL `get_grid(n_rows, n_cols)`: `nRows * nCols` copies of this mobject laid
   * out with {@link arrangeInGrid} (row by row; `buff` and the other
   * `arrangeInGrid` options pass through). `height` / `width` then size the
   * whole grid. `groupByRows` / `groupByCols` return a group of row (or
   * column) groups instead of a flat one; `groupByCols` also fills column by
   * column.
   */
  getGrid(
    nRows: number,
    nCols: number,
    opts: {
      height?: number;
      width?: number;
      groupByRows?: boolean;
      groupByCols?: boolean;
      buff?: number | [number, number];
      rowHeights?: number[];
      colWidths?: number[];
      flowOrder?: string;
      cellAlignment?: number[];
      rowAlignments?: string;
      colAlignments?: string;
      uniformCells?: boolean;
    } = {},
  ): Mobject {
    const { height, width, groupByRows = false, groupByCols = false, ...gridOpts } = opts;
    const total = nRows * nCols;
    const grid = this.replicate(total);
    if (groupByCols && gridOpts.flowOrder === undefined) gridOpts.flowOrder = "dr";
    grid.arrangeInGrid({ rows: nRows, cols: nCols, ...gridOpts });
    if (height != null) grid.setHeight(height);
    if (width != null) grid.setWidth(width);
    const members = grid.submobjects;
    const chunk = groupByRows ? nCols : groupByCols ? nRows : 0;
    if (!chunk) return grid;
    const groups: Mobject[] = [];
    for (let i = 0; i < total; i += chunk) groups.push(this._makeGroup(members.slice(i, i + chunk)));
    return this._makeGroup(groups);
  }

  // --- copy / interpolate -------------------------------------------------
  /**
   * A deep copy. Updaters are dropped unless `options.keepUpdaters` is true
   * (CE copies them); with it, every family member's copy gets the same
   * updater functions in the same order. The functions are shared, so one that
   * works through its `mob` argument drives the copy, and one that closes over
   * the original still drives the original.
   */
  copy(options?: CopyOptions): this {
    const c = Object.create(Object.getPrototypeOf(this));
    // Object.assign(c, this), written out as a loop so the same pass can note
    // which properties might name a family member (repointFamilyReferences
    // below). Same keys, same order, same [[Get]]/[[Set]] as Object.assign.
    const outermost = _copyDepth === 0;
    // An explicit option wins; a member copied during an outer copy() follows
    // the outer call, also through a subclass copy() that does not pass it on.
    const keepUpdaters = options?.keepUpdaters ?? (outermost ? false : _copyKeepUpdaters);
    const outerKeep = _copyKeepUpdaters;
    const pending: any[] = outermost ? (_copyPending = []) : _copyPending;
    const keys = Object.keys(this);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const value = (this as any)[key];
      c[key] = value;
      if (typeof value === "object" && value !== null && mayReferenceMobjects(value) && !COPY_REPOINT_SKIP.has(key)) {
        pending.push(c, key);
      }
    }
    const symbols = Object.getOwnPropertySymbols(this);
    for (let i = 0; i < symbols.length; i++) {
      if (Object.prototype.propertyIsEnumerable.call(this, symbols[i])) c[symbols[i]] = (this as any)[symbols[i]];
    }
    c.id = _idCounter++;
    c.points = this.points.map((p) => [p[0], p[1], p[2]]);
    c._color = Color.parse(this.color);
    c.updaters = keepUpdaters ? this.updaters.slice() : [];
    _copyDepth++;
    _copyKeepUpdaters = keepUpdaters;
    try {
      c.submobjects = this.submobjects.map((m) => m.copy());
    } finally {
      _copyDepth--;
      _copyKeepUpdaters = outerKeep;
    }
    copied(this, c);
    // Object.assign copies the effects ARRAY by reference -- deep-clone so a
    // later mutation on the copy (e.g. animating a blur radius) can't
    // retroactively change the original.
    if (this.effects) c.effects = this.effects.map((e: Effect) => ({ ...e }));
    // Object.assign also copies every property that names a child
    // (`axes.xAxis`, `arrow.tip`, `matrix.mob_matrix`, ...) by reference, so
    // on the copy it would still name the ORIGINAL's child (#237). Once the
    // whole family is copied (the outermost call), point those at the copy's
    // own members.
    if (outermost) {
      _copyPending = [];
      if (pending.length > 0) repointFamilyReferences(this, c, pending);
    }
    return c;
  }

  // Blend this mobject's state from `start` toward `target` by alpha in [0,1].
  // Base class handles points, color and opacity; VMobject extends for fill.
  interpolate(start: Mobject, target: Mobject, alpha: number): this {
    const n = Math.min(this.points.length, start.points.length, target.points.length);
    for (let i = 0; i < n; i++) {
      this.points[i] = V.lerp(start.points[i], target.points[i], alpha);
    }
    if (work) work.pointsComputed += n;
    this._color = Color.lerp(start.color, target.color, alpha);
    this.opacity = start.opacity + (target.opacity - start.opacity) * alpha;
    interpolateLook(this as any, start as any, target as any, alpha);
    if (start.effects || target.effects) {
      this.effects = lerpEffects(start.effects, target.effects, alpha);
    }
    const sn = Math.min(this.submobjects.length, start.submobjects.length, target.submobjects.length);
    for (let i = 0; i < sn; i++) {
      this.submobjects[i].interpolate(start.submobjects[i], target.submobjects[i], alpha);
    }
    return this;
  }
}

// A plain (non-vector) container. Groups several mobjects so they can be
// transformed and arranged together, without any drawing of its own.
export class Group extends Mobject {
  constructor(...mobs: (Mobject | Mobject[])[]) {
    super();
    this.add(...mobs);
  }
}

/** arrangeInGrid's per-row / per-column alignment: one sign per cell line. */
function gridAlignments(letters: string | undefined, count: number, signs: Record<string, number>, name: string, fallback = 0): number[] {
  if (letters === undefined) return new Array(count).fill(Math.sign(fallback));
  if (letters.length !== count) throw new RangeError(`arrangeInGrid: ${name} has ${letters.length} letters for ${count} cells.`);
  return [...letters].map((ch) => {
    if (!(ch in signs)) throw new RangeError(`arrangeInGrid: ${name} takes the letters ${Object.keys(signs).join(", ")}, got "${ch}".`);
    return signs[ch];
  });
}

// BackgroundRectangle lives in shape_matchers.ts, which imports VMobject (and
// so this file); it registers itself here when it loads.
let backgroundRectangleFactory: ((mobject: Mobject, config: Record<string, any>) => Mobject) | null = null;

/** @internal Called once by shape_matchers.ts. */
export function _registerBackgroundRectangle(fn: (mobject: Mobject, config: Record<string, any>) => Mobject): void {
  backgroundRectangleFactory = fn;
}

// Animations that take several mobjects (FadeIn(a, b), Add(a, b)) wrap them in
// a Group; Animation.ts cannot import this file, so it is handed the class.
_registerGroupFactory((mobs) => new Group(...mobs));

/**
 * A Group whose children render into their own offscreen layer, so their
 * `compositeOperation`s blend against SIBLINGS only (Motion Canvas's
 * layer-scoped compositing: a "destination-out" child cuts a hole in the
 * group, not in the whole scene). The finished layer is then drawn onto the
 * scene normally (honoring the group's own opacity/compositeOperation).
 * Canvas backends only; where no offscreen canvas exists the children draw
 * unscoped (documented degradation, same convention as effects).
 */
export class CompositeGroup extends Group {
  readonly _isCompositeGroup = true;
}
