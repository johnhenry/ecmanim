// Animation base class plus the core concrete animations. An Animation mutates
// its target mobject each frame given interpolated alpha in [0,1].

import { alignFamilies, blendRest, invisible } from "./align_families.ts";
import { smooth, linear, running } from "./rate_functions.ts";
import { Color } from "../core/color.ts";
import * as V from "../core/math/vector.ts";
import { pathAlongArc, straightPath, type PathFunc } from "../core/math/paths.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import type { RateFunc } from "../core/types.ts";
import { targetFrom } from "../core/drawn_parts.ts";
import { atLeast, forEachCopied } from "./copied_points.ts";
import { numberOptions } from "../core/number_arg.ts";

/** Configuration accepted by Animation constructors. */
export interface AnimationConfig {
  runTime?: number;
  rateFunc?: RateFunc;
  remover?: boolean;
  introducer?: boolean;
  lagRatio?: number;
  /** When true, wrap the rate function as t => rate(1 - t) (manim's reverse_rate_function). A group is played backwards as a whole; CE ignores it there. */
  reverseRateFunc?: boolean;
  /** Arc angle (radians) along which Transform-style animations move points. Default 0 (straight). */
  pathArc?: number;
  /** Explicit path function; overrides pathArc when given. */
  pathFunc?: PathFunc;
  /**
   * For `Transform` and what is made of it: let every closed outline of the
   * target start where its points are nearest to those of the outline it comes
   * from (each measured from its own middle), instead of at its first point.
   * Letters and other shapes then twist less on the way. A turn disappears
   * with it: a square to itself, a quarter turn on, does not move, also with
   * `.animate({ matchStarts: true }).rotate(...)`, `ApplyMatrix` or
   * `ClockwiseTransform`. Outlines with dashes or with a stroke drawn in part
   * keep their start. `FadeIn`, `FadeTransform`, `ApplyMethod`, `matchTex` and
   * `TransformAnimations` ignore it. Default false.
   */
  matchStarts?: boolean;
  /** When true (default), Scene.play suspends the mobject's updaters while the anim runs. */
  suspendMobjectUpdating?: boolean;
  /**
   * `[start, end]` in seconds (ManimGL's `time_span`): the animation does its
   * whole motion inside that window of its run time. Before `start` it stays
   * at its beginning, after `end` at its end, and the rate function is spread
   * over the window. The run time is at least `end`: `max(runTime, end)`,
   * also when `play(..., { runTime })` overrides it, so the window is never
   * cut short. Default: none (the whole run time, as before).
   */
  timeSpan?: [number, number];
  [key: string]: any;
}

/**
 * The progress an animation with a `timeSpan` is at when its run time is at
 * `alpha` (0..1): 0 until the window starts, 1 once it has ended, linear in
 * between (ManimGL's `time_spanned_alpha`). `runTime` shorter than the
 * window's end is treated as the end. Without a `timeSpan`, `alpha` unchanged.
 */
export function timeSpannedAlpha(alpha: number, runTime: number, timeSpan?: readonly [number, number] | null): number {
  if (!timeSpan) return alpha;
  const [start, end] = timeSpan;
  const total = Math.max(runTime, end);
  return Math.max(0, Math.min(1, (total * alpha - start) / (end - start)));
}

// Duck-typed rather than `instanceof Mobject` to avoid adding a value import
// of Mobject here (Mobject.ts -> composition.ts -> Animation.ts is already a
// cycle; a value import back to Mobject would close a second loop through
// this file). Most Animation subclasses build their super() config via
// `{ ...config, introducer: true }` before this constructor ever runs, and a
// plain-object spread only copies OWN enumerable properties -- prototype
// methods like shift()/getCenter() don't survive it, but Mobject's own
// instance fields (set via `this.foo = ...` in its constructor) do. So this
// checks those own fields instead of methods, to still catch the corrupted
// value after it's been spread into a fresh plain object.
function isMobjectLike(v: any): boolean {
  return v != null && typeof v === "object" &&
    Array.isArray(v.points) &&
    Array.isArray(v.submobjects) &&
    typeof v.opacity === "number";
}

/** @internal True for a Mobject (see the note above on why this is duck-typed). */
export function _isMobjectLike(v: any): boolean {
  return isMobjectLike(v);
}

// Group is defined in Mobject.ts, which this file must not import as a value
// (see above), so Mobject.ts hands its Group constructor over when it loads.
// Anything that passes several mobjects to an animation has loaded Mobject.ts.
let groupFactory: ((mobs: Mobject[]) => Mobject) | null = null;

/** @internal Called once by Mobject.ts. */
export function _registerGroupFactory(fn: (mobs: Mobject[]) => Mobject): void {
  groupFactory = fn;
}

/** @internal A plain Group around `mobs` (manim's `Group(*mobjects)`). */
export function _groupOf(mobs: Mobject[]): Mobject {
  if (!groupFactory) throw new Error("No Group class is registered; import a Mobject before grouping animations' mobjects.");
  return groupFactory(mobs);
}

// Deep copy for Animation.copy(): mobjects through their own copy(), nested
// animations through theirs, arrays / plain objects / Maps / Sets structurally.
// Functions and other class instances (Color, a scene) are shared. `memo`
// keeps one copy per original, so two fields that held the same mobject (or
// one of its family members) still hold the same copy.
function cloneForCopy(v: any, memo: Map<any, any>): any {
  if (v === null || typeof v !== "object") return v;
  if (memo.has(v)) return memo.get(v);
  if (v instanceof Animation) return v._copyWith(memo);
  if (isMobjectLike(v) && typeof v.copy === "function") {
    const c = v.copy();
    memo.set(v, c);
    const from = typeof v.getFamily === "function" ? v.getFamily() : [v];
    const to = typeof c.getFamily === "function" ? c.getFamily() : [c];
    if (from.length === to.length) from.forEach((m: any, i: number) => { if (!memo.has(m)) memo.set(m, to[i]); });
    return c;
  }
  if (Array.isArray(v)) {
    const out: any[] = [];
    memo.set(v, out);
    for (const x of v) out.push(cloneForCopy(x, memo));
    return out;
  }
  if (v instanceof Map) {
    const out = new Map();
    memo.set(v, out);
    for (const [k, x] of v) out.set(cloneForCopy(k, memo), cloneForCopy(x, memo));
    return out;
  }
  if (v instanceof Set) {
    const out = new Set();
    memo.set(v, out);
    for (const x of v) out.add(cloneForCopy(x, memo));
    return out;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) {
    const out: any = Object.create(proto);
    memo.set(v, out);
    for (const k of Object.keys(v)) out[k] = cloneForCopy(v[k], memo);
    return out;
  }
  return v;
}

// The function each reversed one was made from, for getRateFunc().
const reversedFrom = new WeakMap<RateFunc, RateFunc>();

// How far each member is in the frame that is being drawn, while a `lagRatio`
// spreads the animation over them.
const memberAlphas = new WeakMap<Animation, Map<any, number>>();

/**
 * The eased progress of one member of the family in this frame: its own while a
 * `lagRatio` spreads the animation over the members, else `alpha`, that of the
 * whole animation.
 * @internal
 */
export function alphaOf(anim: Animation, member: any, alpha: number): number {
  return memberAlphas.get(anim)?.get(member) ?? alpha;
}

/**
 * The eased value an animation ends at: `rateFunc(1)`. Exactly 0 or 1 when a
 * rate function only misses it by rounding, so that the end is exact.
 * @internal
 */
export function endAlpha(anim: { rateFunc: RateFunc }): number {
  const end = anim.rateFunc(1);
  return Math.abs(end - 1) < 1e-9 ? 1 : Math.abs(end) < 1e-9 ? 0 : end;
}

// Animations keep what they need of each family member (points, opacities) in
// lists by position, taken when they begin. A DecimalNumber that something else
// counts meanwhile changes its family: 9 becomes 10, a digit more. So around
// every step of an animation such a number shows the digits it began with, and
// then goes back to its current ones, which take over place, size and style.
// Only touches animations whose mobject holds a DecimalNumber when they begin.
const holding = new WeakSet<Animation>();
const held = new WeakMap<Animation, Array<{ m: any; text: string }>>();
function holdLiveNumbers(anim: Animation): void {
  const family: any[] = typeof anim.mobject?.getFamily === "function" ? anim.mobject.getFamily() : [];
  const numbers = family.filter((m) => typeof m._show === "function" && !m._isText).map((m) => ({ m, text: m.text as string }));
  held.set(anim, numbers);
  if (!numbers.length || holding.has(anim)) return;
  holding.add(anim);
  for (const step of ["interpolate", "finish"] as const) {
    const inner = anim[step] as (...args: any[]) => any;
    Object.defineProperty(anim, step, {
      configurable: true, writable: true, enumerable: false,
      value: (...args: any[]) => {
        const list = held.get(anim)!;
        const current = list.map(({ m, text }) => {
          const live: string = m.text;
          if (live !== text) m._show(text, true);
          return { live, layouts: m._layouts as number };
        });
        const result = inner.apply(anim, args);
        list.forEach((entry, i) => {
          // The animation set the number itself (ChangeDecimalToValue): that stands.
          if (entry.m._layouts !== current[i].layouts) entry.text = entry.m.text;
          else if (current[i].live !== entry.text) entry.m._show(current[i].live, true);
        });
        return result;
      },
    });
  }
}
export class Animation {
  // Typed `any` because animations reach into VMobject-specific fields
  // (alignPointsWith, strokeEnd, fillOpacity, _isText, ...) heterogeneously.
  mobject: any;
  runTime: number;
  rateFunc: RateFunc;
  remover: boolean;
  introducer: boolean;
  lagRatio: number;
  suspendMobjectUpdating: boolean;
  started: boolean;
  finished: boolean;
  startState: any;
  /** The `timeSpan` option, when one was given: see {@link AnimationConfig.timeSpan}. Read-only after construction. */
  declare timeSpan?: [number, number];
  /** Set when the `reverseRateFunc` option was: `rateFunc` is then the reversed function. Read-only after construction. */
  declare reverseRateFunc?: boolean;

  // `null` is allowed for group/composite animations whose own mobject is a
  // stand-in (AnimationGroup delegates all real work to its children).
  constructor(mobject: Mobject | null, config: AnimationConfig = {}) {
    if (isMobjectLike(config)) {
      throw new TypeError(
        "Animation constructors take a single Mobject; to animate multiple " +
        "mobjects together, wrap them in a Group: new FadeIn(new Group(a, b, c))",
      );
    }
    numberOptions(this.constructor.name, config, "runTime", "lagRatio");
    this.mobject = mobject;
    this.runTime = config.runTime ?? 1;
    // reverse_rate_function: play the eased curve backwards (manim semantics).
    // Kept, because it also goes for a rate function set later.
    if (config.reverseRateFunc) this.reverseRateFunc = true;
    this.rateFunc = running(config.rateFunc ?? smooth);
    if (this.reverseRateFunc) this._reverse(this.rateFunc);
    this.remover = config.remover ?? false; // remove mobject from scene when done
    this.introducer = config.introducer ?? false; // add mobject to scene at start
    this.lagRatio = config.lagRatio ?? 0;
    this.suspendMobjectUpdating = config.suspendMobjectUpdating ?? true;
    this.started = false;
    this.finished = false;
    if (config.timeSpan != null) this._applyTimeSpan(config.timeSpan);
  }

  // Only reached with a `timeSpan`: an animation without one is built exactly as before.
  private _applyTimeSpan(span: [number, number]): void {
    const [start, end] = Array.isArray(span) ? span : [NaN, NaN];
    if (!(Array.isArray(span) && span.length === 2 && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start)) {
      throw new RangeError(`Animation timeSpan must be [start, end] in seconds with 0 <= start < end, got ${JSON.stringify(span)}`);
    }
    this.timeSpan = [start, end];
    this.runTime = Math.max(this.runTime, end);
    // Remap here, on the instance, so every driver (Scene.play, spawned tasks,
    // groups, timelines, a hand-driven begin/interpolate/finish) and every
    // subclass that overrides interpolate() gets the window.
    const inner = this.interpolate;
    Object.defineProperty(this, "interpolate", {
      configurable: true, writable: true, enumerable: false,
      value: (alpha: number) => inner.call(this, timeSpannedAlpha(alpha, this.runTime, this.timeSpan)),
    });
  }

  /**
   * CE `get_sub_alpha()`: the eased progress of submobject `index` when the
   * whole animation is at `alpha` of its time. With lag L and n submobjects the
   * run time is divided into (n-1)*L + 1 parts, and submobject i has the one
   * that starts at i*L. The time is shared out first, then the rate function
   * goes over each part, so each submobject is eased by itself.
   */
  getSubAlpha(alpha: number, index: number, numSubmobjects: number): number {
    if (alpha >= 1) return this.rateFunc(1); // also where rounding misses it
    const lag = this.lagRatio;
    const fullLength = (numSubmobjects - 1) * lag + 1;
    return this.rateFunc(Math.max(0, Math.min(1, alpha * fullLength - index * lag)));
  }

  // Called once when the animation starts playing.
  begin(): this {
    this.started = true;
    this.startState = this.mobject.copy();
    this.setup();
    holdLiveNumbers(this);
    this.interpolate(0);
    return this;
  }

  setup(): void {}

  finish(): this {
    this.interpolate(1);
    this.finished = true;
    return this;
  }

  // alpha is raw progress in [0,1]; subclasses override interpolateMobject.
  // When lagRatio > 0 and the animation staggers, each member of the family that
  // has points gets a turn, as in CE (family_members_with_points). The rest (an
  // empty group, or something drawn without points) goes by the whole.
  interpolate(alpha: number): void {
    const time = Math.max(0, Math.min(1, alpha));
    const eased = this.rateFunc(time);
    if (!(this.lagRatio > 0) || !this.usesSubmobjectStagger()) {
      this.interpolateMobject(eased);
      return;
    }
    const members = this.staggerOrder(familyWithPoints(this.mobject));
    const alphas = new Map<any, number>(members.map((m, i) => [m, this.getSubAlpha(time, i, members.length)]));
    if (this.interpolateSubmobject !== Animation.prototype.interpolateSubmobject) {
      this.mobject.getFamily().forEach((m: any, i: number) => this.interpolateSubmobject(m, alphas.get(m) ?? eased, i));
      return;
    }
    memberAlphas.set(this, alphas);
    try { this.interpolateMobject(eased); } finally { memberAlphas.delete(this); }
  }

  // Subclasses that stagger override this; the default (returns false) keeps the
  // global single-alpha path so lagRatio has no effect unless opted in. They
  // either override interpolateSubmobject as well, or ask for the progress of
  // each member in interpolateMobject (`alphaOf`).
  usesSubmobjectStagger(): boolean {
    return false;
  }

  /** The members in the order of their turns. */
  protected staggerOrder(members: any[]): any[] {
    return members;
  }

  // Per-family-member hook used only on the staggered path. `subAlpha` is the
  // already-eased local alpha for `submob` (family member at `index`).
  interpolateSubmobject(_submob: any, _subAlpha: number, _index: number): void {}

  interpolateMobject(_alpha: number): void {}

  getMobjectsToIntroduce(): Mobject[] {
    return this.introducer ? [this.mobject] : [];
  }

  getMobjectsToRemove(): Mobject[] {
    return this.remover ? [this.mobject] : [];
  }

  // --- manim Animation helpers (CE animation.py) ----------------------------
  /** CE `get_run_time()`: the duration in seconds. */
  getRunTime(): number {
    return this.timeSpan ? Math.max(this.runTime, this.timeSpan[1]) : this.runTime;
  }

  /** CE `set_run_time(run_time)`. Call it before the animation is played. With a `timeSpan`, never less than the window's end. */
  setRunTime(runTime: number): this {
    this.runTime = this.timeSpan ? Math.max(runTime, this.timeSpan[1]) : runTime;
    return this;
  }

  /** CE `get_rate_func()`: the rate function as it was given, also with `reverseRateFunc`. */
  getRateFunc(): RateFunc {
    return reversedFrom.get(this.rateFunc) ?? this.rateFunc;
  }

  /**
   * CE `set_rate_func(rate_func)`: a function, or a registered name such as
   * `"linear"`. An animation built with `reverseRateFunc`, such as `Uncreate`
   * or `Unwrite`, plays it backwards too, so it still removes its mobject.
   * `scene.play(animation, { rateFunc })` does the same.
   */
  setRateFunc(rateFunc: RateFunc | string): this {
    const rate = running(rateFunc);
    if (this.reverseRateFunc) this._reverse(rate);
    else this.rateFunc = rate;
    return this;
  }

  private _reverse(base: RateFunc): void {
    this.rateFunc = this._backwards(base);
    reversedFrom.set(this.rateFunc, base);
  }

  /** @internal `base` played backwards, for `reverseRateFunc`. */
  protected _backwards(base: RateFunc): RateFunc {
    return (t: number) => base(1 - t);
  }

  /** CE `is_remover()`: whether the mobject leaves the scene when the animation ends. */
  isRemover(): boolean {
    return this.remover;
  }

  /** CE `is_introducer()`: whether the mobject is added to the scene when the animation starts. */
  isIntroducer(): boolean {
    return this.introducer;
  }

  /**
   * CE `clean_up_from_scene(scene)`: remove from `scene` what this animation
   * removes when it ends ({@link getMobjectsToRemove}). For code that drives
   * an animation by hand with `begin()` / `interpolate()` / `finish()`;
   * `Scene.play()` already does this.
   */
  cleanUpFromScene(scene: { remove(...mobjects: any[]): unknown }): void {
    for (const m of this.getMobjectsToRemove()) scene.remove(m);
  }

  /**
   * CE `copy()`: a deep copy. The mobject (and any other mobject or animation
   * this one holds, such as a Transform's target or a group's children) is
   * copied too, so playing the copy leaves the original's mobject alone.
   * Functions are shared, so a callback that closes over the original mobject
   * still points at it.
   */
  copy(): this {
    return this._copyWith(new Map());
  }

  /** @internal */
  _copyWith(memo: Map<any, any>): this {
    const c = Object.create(Object.getPrototypeOf(this));
    memo.set(this, c);
    for (const key of Object.keys(this)) c[key] = cloneForCopy((this as any)[key], memo);
    return c;
  }
}

// --- transform-style animations -------------------------------------------

/** Blend the mobject of `anim` from `start` to `target`: as a whole, or each member at its own progress while a `lagRatio` spreads them. */
function blendFamily(anim: Animation, start: any, target: any, alpha: number): void {
  if (!memberAlphas.has(anim)) {
    anim.mobject.interpolate(start, target, alpha);
    return;
  }
  // Each blends its children along, which then get their own turn.
  const visit = (m: any, a: any, b: any): void => {
    // A number sets its own digits, so it is one thing: it goes with its first digit.
    const whole = !!m._pairsOwnChildren;
    m.interpolate(a, b, alphaOf(anim, whole ? familyWithPoints(m)[0] : m, alpha));
    if (whole) return;
    const n = Math.min(m.submobjects.length, a.submobjects.length, b.submobjects.length);
    for (let i = 0; i < n; i++) visit(m.submobjects[i], a.submobjects[i], b.submobjects[i]);
  };
  visit(anim.mobject, start, target);
}

// `matchStarts`: by place in the family, the points of the source and the target as they are without it.
// Kept beside the animations, as their fields are part of the cache key.
const ownStarts = new WeakMap<object, Map<number, [number[][], number[][]]>>();

/** Put the points of `mobject` where `path` has them at `alpha`, between those of `start` and `target`. */
function movePoints(anim: Animation, start: any, target: any, path: PathFunc, alpha: number): void {
  const mobject = anim.mobject;
  const live = mobject.getFamily(), starts = start.getFamily(), targets = target.getFamily();
  const nm = Math.min(live.length, starts.length, targets.length);
  for (let k = 0; k < nm; k++) {
    const lp = live[k].points;
    const sp = starts[k].points;
    const tp = targets[k].points;
    const n = Math.min(lp.length, sp.length, tp.length);
    if (n === 0) continue;
    const moved = path(sp.slice(0, n), tp.slice(0, n), alphaOf(anim, live[k], alpha));
    for (let i = 0; i < n; i++) lp[i] = moved[i] as number[];
  }
}

/** @internal For hand_over.ts. `change` is called when parts come in or go; `away` are those that the target does not draw. */
export interface Becomes { target: any; aligned?: boolean; change?: (away: Set<any>) => void }
/** By animation that is about to begin: the parts of its target that fade out. */
const fading = new WeakMap<object, Set<any>>();
function fadeAway(anim: object, target: any, copy: any): void {
  const away = fading.get(anim), members = away && copy.getFamily();
  fading.delete(anim);
  gone.delete(anim);
  if (!members) return;
  const looks = new Map<any, any>();
  target.getFamily().forEach((m: any, i: number) => {
    if (!members[i] || !away!.has(m)) return;
    looks.set(members[i], Object.fromEntries(OPACITIES.filter((key) => key in m).map((key) => [key, m[key]])));
    invisible(members[i]);
  });
  gone.set(anim, looks);
}
const OPACITIES = ["opacity", "fillOpacity", "strokeOpacity", "backgroundStrokeOpacity"];
/** By animation: the members of `targetCopy` that were made invisible, and how opaque they were. */
const gone = new WeakMap<object, Map<any, any>>();
/** @internal A part that has faded out as the target does not draw it, and the opacities of the target there. */
export type Faded = { part: Mobject; look: Record<string, unknown> };
function fadedParts(anim: any): Faded[] {
  const looks = gone.get(anim), found: Faded[] = [];
  const visit = (m: any, t: any): void => m.submobjects.forEach((part: any, i: number) => {
    const to = t.submobjects[i];
    if (!to) return;
    // A rate function that ends at the start, as thereAndBack, leaves it as it was.
    if (looks!.has(to) && OPACITIES.every((key) => !(key in to) || to[key] !== 0 || Math.abs(part[key]) < 1e-9)) found.push({ part, look: looks!.get(to) });
    visit(part, to);
  });
  if (looks?.size) visit(anim.mobject, anim.targetCopy);
  gone.delete(anim); // once: in a Succession another animation can have moved them when the whole is over
  return found;
}
/** The targets that an ApplyMethod has made for hand_over.ts just before it begins. */
const made = new WeakMap<object, any>();

export class Transform extends Animation {
  target: any;
  replace: boolean;
  targetCopy: any;
  startCopy: any;
  pathArc: number;
  pathFunc: PathFunc | null;
  /** Only there when the families had to be made alike, so that other cache keys stay as they are. */
  private declare _aligned?: true;
  /** `matchStarts`; only there when it is on, for the same reason. */
  declare matchStarts?: true;

  constructor(mobject: Mobject, target: Mobject, config: AnimationConfig & { replace?: boolean } = {}) {
    super(mobject, config);
    numberOptions(this.constructor.name, config, "pathArc");
    this.target = target;
    this.replace = config.replace ?? false;
    this.pathArc = config.pathArc ?? 0;
    // Explicit pathFunc wins; else derive from pathArc (straight when 0).
    this.pathFunc = config.pathFunc ?? (this.pathArc !== 0 ? pathAlongArc(this.pathArc) : null);
    if (config.matchStarts) this.matchStarts = true;
  }

  /** @internal What the mobject turns into, before `begin()`. */
  _becomes(): Becomes { return { target: this.target, aligned: true, change: (away) => { this._aligned = true; fading.set(this, away); } }; }
  /** @internal */
  _takeFaded(): Faded[] { return fadedParts(this); }

  setup(): void {
    // Align point counts so interpolation is well defined.
    if (this.mobject.alignPointsWith && this.target.alignPointsWith) {
      this.targetCopy = this.target.copy();
      fadeAway(this, this.target, this.targetCopy);
      this.startCopy = this.startState.copy();
      if (alignFamilies(this.mobject, this.startCopy, this.targetCopy)) this._aligned = true;
      const own = new Map<number, [number[][], number[][]]>();
      const align = (a: any, b: any, i: number): void => {
        const points = a._alignBoth(b, this.matchStarts);
        if (points) own.set(i, points);
      };
      align(this.startCopy, this.targetCopy, 0);
      // FAMILY members must align too: interpolate() walks the families in
      // parallel and truncates each pair to min(points.length), so a VGroup
      // whose children had mismatched counts kept only the leading fraction
      // of each child's target (curves dissolved into dashes — found by the
      // 3b1b Hilbert-morph recreation). Align positionally paired children.
      const startFam = this.startCopy.getFamily?.() ?? [];
      const targetFam = this.targetCopy.getFamily?.() ?? [];
      const n = Math.min(startFam.length, targetFam.length);
      for (let i = 0; i < n; i++) {
        const a = startFam[i], b = targetFam[i];
        if (a === this.startCopy || b === this.targetCopy) continue;
        if (a.alignPointsWith && b.alignPointsWith && (this.matchStarts || a.points.length !== b.points.length || String(a.subpathStarts) !== String(b.subpathStarts))) align(a, b, i);
      }
      if (own.size) ownStarts.set(this, own);
      else ownStarts.delete(this);
      // Reset the live mobject to the aligned start geometry (family-deep).
      const liveFam = this.mobject.getFamily?.() ?? [this.mobject];
      const alignedFam = this.startCopy.getFamily?.() ?? [this.startCopy];
      const m = Math.min(liveFam.length, alignedFam.length);
      for (let i = 0; i < m; i++) {
        liveFam[i].points = alignedFam[i].points.map((p: number[]) => [...p]);
        if (alignedFam[i].subpathStarts) liveFam[i].subpathStarts = [...alignedFam[i].subpathStarts];
      }
      this.startState = this.startCopy;
    } else {
      this.targetCopy = this.target.copy();
    }
  }

  interpolateMobject(alpha: number): void {
    // Interpolate color/opacity/etc. via the mobject's own blend...
    blendFamily(this, this.startState, this.targetCopy, alpha);
    if (this._aligned) blendRest(this.mobject, this.startState, this.targetCopy, (m) => alphaOf(this, m, alpha));
    // ...then, when a curved path is active, override the point positions so
    // each point travels along the path function rather than a straight line.
    if (this.pathFunc) movePoints(this, this.startState, this.targetCopy, this.pathFunc, alpha);
    // At either end the outlines are the source's or the target's own again, for
    // what comes next: a stroke, a Create. Also when a there-and-back ends here.
    const own = this.matchStarts && ownStarts.get(this);
    if (!own) return;
    const live = this.mobject.getFamily();
    for (const [i, points] of own) {
      const a = alphaOf(this, live[i], alpha), end = Math.abs(a) < 1e-9 ? 0 : Math.abs(a - 1) < 1e-9 ? 1 : null;
      if (end !== null && live[i]?.points.length === points[end].length) live[i].points = points[end].map((p) => [...p]);
    }
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }
}

export class ReplacementTransform extends Transform {
  introduced: any;

  constructor(mobject: Mobject, target: Mobject, config: AnimationConfig = {}) {
    super(mobject, target, { ...config, replace: true });
    this.remover = true;
    this.introducer = true;
    this.introduced = target;
  }

  /** @internal What it does to the scene at its end (hand_over.ts). */
  get _swap(): { source: Mobject; target: Mobject } | undefined {
    return this.introduced ? { source: this.mobject, target: this.introduced } : undefined;
  }

  finish(): this {
    super.finish();
    // Leave the target geometry in place under the original mobject.
    return this;
  }
}

// --- creation animations ---------------------------------------------------

/**
 * Family members that actually draw something (manim's
 * `family_members_with_points()`): vector members with points, plus Text
 * (which reveals as a unit). Empty VGroup shells are excluded, so they don't
 * occupy a slot in the staggered (lagRatio) timeline.
 * @internal
 */
export function familyWithPoints(mobject: any): any[] {
  return mobject.getFamily().filter((m: any) => m._isText || (m.points && m.points.length > 0));
}

/** Configuration for {@link Write}. */
export interface WriteConfig extends AnimationConfig {
  /** Draw the family last-to-first (manim's `Write(reverse=True)`); also makes it a remover. */
  reverse?: boolean;
}

export class Create extends Animation {
  origFill!: number[]; // assigned in setup() (begin() guarantees it runs first)

  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    // CE creation.py Create: lag_ratio defaults to 1.0 (children draw in sequence).
    super(mobject, { rateFunc: config.rateFunc ?? smooth, lagRatio: config.lagRatio ?? 1, ...config, introducer: true });
    // `...config` may carry an explicit `lagRatio: undefined`; re-apply the default.
    if (config.lagRatio === undefined) this.lagRatio = 1;
  }

  setup(): void {
    this.origFill = this.mobject.getFamily().map((m: any) => m.fillOpacity ?? 0);
  }

  // Draw a single family member at its local alpha. Shared by the global and
  // the per-submobject (staggered) code paths so behavior is identical for a
  // single mobject (family length 1) regardless of lagRatio.
  protected drawMember(m: any, index: number, a: number): void {
    if (m._isText) {
      m.revealFraction = a; // typewriter reveal for Text
      return;
    }
    m.strokeEnd = a;
    // Fade fill in only over the final stretch so the outline draws first.
    if (m.fillOpacity != null) m.fillOpacity = this.origFill[index] * Math.max(0, (a - 0.5) * 2);
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }

  interpolateSubmobject(submob: any, subAlpha: number, index: number): void {
    this.drawMember(submob, index, subAlpha);
  }

  interpolateMobject(alpha: number): void {
    const fam = this.mobject.getFamily();
    fam.forEach((m: any, i: number) => this.drawMember(m, i, alpha));
  }

  finish(): this {
    if (endAlpha(this) !== 1) return Animation.prototype.finish.call(this) as this; // CE: interpolate(1)
    const fam = this.mobject.getFamily();
    fam.forEach((m: any, i: number) => {
      if (m._isText) { m.revealFraction = 1; return; }
      m.strokeEnd = 1;
      if (m.fillOpacity != null) m.fillOpacity = this.origFill[i];
    });
    this.finished = true;
    return this;
  }
}

/**
 * manim CE `Write` (a DrawBorderThenFill): each member's outline is traced
 * first (stroke width 2, in the member's stroke colour, or its fill colour when
 * it has no stroke), then the fill fades in and the outline settles back to the
 * member's own stroke. Defaults follow `_set_default_config_from_length`:
 * `runTime = 1` below 15 drawing members, else 2; `lagRatio = min(4/max(1,n), 0.2)`.
 */
export class Write extends Create {
  reverse: boolean;
  private orig!: Array<{ sw: number; sc: Color; so: number; fc: Color } | null>;

  constructor(mobject: Mobject, config: WriteConfig = {}) {
    const length = familyWithPoints(mobject).length;
    const reverse = config.reverse ?? false;
    super(mobject, {
      ...config,
      runTime: config.runTime ?? (length < 15 ? 1 : 2),
      rateFunc: config.rateFunc ?? linear,
      lagRatio: config.lagRatio ?? Math.min(4 / Math.max(1, length), 0.2),
    });
    this.reverse = reverse;
    this.remover = config.remover ?? reverse;
    this.introducer = config.introducer ?? !reverse;
  }

  setup(): void {
    super.setup();
    this.orig = this.mobject.getFamily().map((m: any) => {
      if (m._isText || m.strokeWidth == null || !m.strokeColor) return null;
      return { sw: m.strokeWidth, sc: m.strokeColor, so: m.strokeOpacity ?? 1, fc: m.fillColor ?? m.strokeColor };
    });
  }

  protected staggerOrder(members: any[]): any[] {
    return this.reverse ? [...members].reverse() : members;
  }

  protected drawMember(m: any, index: number, a: number): void {
    if (m._isText) {
      m.revealFraction = a;
      return;
    }
    const o = this.orig[index];
    // CE DrawBorderThenFill.get_outline: width 2, stroke colour if it has a
    // visible stroke, else the member's own colour (its fill colour).
    const outlineColor = o ? (o.sw > 0 ? o.sc : o.fc) : null;
    if (a <= 0.5) {
      m.strokeEnd = a * 2;
      if (m.fillOpacity != null) m.fillOpacity = 0;
      if (o && outlineColor) { m.strokeWidth = 2; m.strokeColor = outlineColor; m.strokeOpacity = o.sw > 0 ? o.so : 1; }
    } else {
      const k = (a - 0.5) * 2;
      m.strokeEnd = 1;
      if (m.fillOpacity != null) m.fillOpacity = this.origFill[index] * k;
      if (o && outlineColor) {
        m.strokeWidth = 2 + (o.sw - 2) * k;
        m.strokeColor = Color.lerp(outlineColor, o.sc, k);
        m.strokeOpacity = (o.sw > 0 ? o.so : 1) + (o.so - (o.sw > 0 ? o.so : 1)) * k;
      }
    }
  }

  finish(): this {
    super.finish();
    if (endAlpha(this) !== 1) return this;
    this.mobject.getFamily().forEach((m: any, i: number) => {
      const o = this.orig?.[i];
      if (!o) return;
      m.strokeWidth = o.sw; m.strokeColor = o.sc; m.strokeOpacity = o.so;
    });
    return this;
  }
}

/** Create, backwards. With a `lagRatio` (default 1) the first member goes first, as in CE. */
export class Uncreate extends Create {
  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    // reverse_rate_function turns the 0->1 Create draw into a 1->0 erase.
    super(mobject, { ...config, reverseRateFunc: true });
    this.remover = true;
    this.introducer = false;
  }

  finish(): this {
    if (endAlpha(this) !== 0) return Animation.prototype.finish.call(this) as this; // CE: interpolate(1)
    this.mobject.getFamily().forEach((m: any) => (m.strokeEnd = 0));
    this.finished = true;
    return this;
  }
}

// --- fading ----------------------------------------------------------------
/** Configuration for {@link FadeIn} and {@link FadeOut} (CE `_Fade`). */
export interface FadeConfig extends AnimationConfig {
  /** Vector the mobject moves by while fading: in along it, out along it. */
  shift?: number[];
  /** Size, relative to the mobject, it fades in from or out to. Default 1. */
  scale?: number;
  /**
   * CE `target_position`: a point, or a mobject (its centre is used). FadeIn
   * starts there and moves into place; FadeOut ends there. Overrides `shift`.
   * Read when the animation begins.
   */
  targetPosition?: number[] | Mobject;
}


function fadeTargetPoint(target: number[] | Mobject): number[] {
  const p = isMobjectLike(target) ? (target as Mobject).getCenter() : (target as number[]);
  return [p[0], p[1], p[2] ?? 0];
}

/**
 * Split the arguments of FadeIn / FadeOut: mobjects, then an optional config
 * object last (manim's `FadeIn(*mobjects, **kwargs)`). One mobject is used as
 * is; several are wrapped in a Group so they fade as one.
 */
function fadeArgs(name: string, args: Array<Mobject | FadeConfig | undefined>): { mobject: Mobject; mobjects: Mobject[]; config: FadeConfig } {
  // A mobject, as opposed to a mobject spread into a config object by a
  // subclass (see isMobjectLike): that copy has the fields but no methods, and
  // the Animation constructor rejects it.
  const isMobject = (v: any): boolean => isMobjectLike(v) && typeof v.getFamily === "function";
  // (mobject, config?) is passed through untouched, as it always was.
  if (args.length <= 2 && !isMobject(args[1])) {
    const mobject = args[0] as Mobject;
    return { mobject, mobjects: [mobject], config: (args[1] as FadeConfig | undefined) ?? {} };
  }
  const list = args.filter((a) => a != null);
  let config: FadeConfig = {};
  const last = list[list.length - 1];
  if (typeof last === "object" && !Array.isArray(last) && !isMobjectLike(last)) config = list.pop() as FadeConfig;
  for (const m of list) {
    if (!isMobject(m)) throw new TypeError(`${name} takes mobjects, then an optional config object as the last argument.`);
  }
  const mobjects = list as Mobject[];
  return { mobject: mobjects.length === 1 ? mobjects[0] : _groupOf(mobjects), mobjects, config };
}

/**
 * Fade a mobject in. Several mobjects can be given before the optional config,
 * `new FadeIn(a, b, c, { shift: UP })` (manim's `FadeIn(*mobjects)`): they fade
 * as one Group, so `shift`, `scale` and `targetPosition` apply to the group as
 * a whole, and each one is added to the scene as its own top-level mobject.
 */
export class FadeIn extends Animation {
  shiftVec: number[];
  scaleFactor: number;
  /** CE `target_position`; when set it replaces `shiftVec` at begin(). */
  targetPosition: number[] | Mobject | null;
  targetOpacities!: Array<{ fill: number; stroke: number; op: number }>;
  finalPoints!: number[][][];
  startPoints!: number[][][];
  /** The mobjects as given: one, or the several that were grouped. */
  fadeMobjects: Mobject[];

  constructor(mobject: Mobject, config?: FadeConfig);
  constructor(...mobjectsThenConfig: Array<Mobject | FadeConfig>);
  constructor(...args: Array<Mobject | FadeConfig | undefined>) {
    const { mobject, mobjects, config } = fadeArgs("FadeIn", args);
    numberOptions("FadeIn", config, "scale");
    super(mobject, { ...config, introducer: true });
    this.fadeMobjects = mobjects;
    this.shiftVec = config.shift ?? [0, 0, 0];
    this.scaleFactor = config.scale ?? 1;
    this.targetPosition = config.targetPosition ?? null;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.fadeMobjects.length > 1 && this.introducer ? [...this.fadeMobjects] : super.getMobjectsToIntroduce();
  }

  getMobjectsToRemove(): Mobject[] {
    return this.fadeMobjects.length > 1 && this.remover ? [...this.fadeMobjects] : super.getMobjectsToRemove();
  }

  setup(): void {
    const fam = this.mobject.getFamily();
    this.targetOpacities = fam.map((m: any) => ({
      fill: m.fillOpacity ?? m.opacity ?? 1,
      stroke: m.strokeOpacity ?? m.opacity ?? 1,
      op: m.opacity ?? 1,
    }));
    this.finalPoints = fam.map((m: any) => m.points.map((p: number[]) => [...p]));
    // The mobject fades in from a state scaled by `scale` about its center and
    // shifted by `-shift` (manim's _Fade). Precompute that start geometry.
    const c = this.mobject.getCenter();
    // CE target_position: start AT the target, i.e. shifted by (target - center).
    if (this.targetPosition != null) this.shiftVec = V.sub(c, fadeTargetPoint(this.targetPosition));
    const s = this.scaleFactor;
    this.startPoints = this.finalPoints.map((pts) => pts.map((p) => [
      c[0] + (p[0] - c[0]) * s - this.shiftVec[0],
      c[1] + (p[1] - c[1]) * s - this.shiftVec[1],
      c[2] + (p[2] - c[2]) * s - this.shiftVec[2],
    ]));
  }

  protected fadeMember(m: any, i: number, a: number): void {
    const start = atLeast(this.startPoints[i], m.points.length);
    const final = atLeast(this.finalPoints[i], m.points.length);
    if (!start || !final) return;
    const t = this.targetOpacities[i];
    m.fillOpacity = t.fill * a;
    m.strokeOpacity = t.stroke * a;
    m.opacity = t.op;
    for (let j = 0; j < m.points.length; j++) m.points[j] = V.lerp(start[j], final[j], a);
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }

  interpolateSubmobject(submob: any, subAlpha: number, index: number): void {
    this.fadeMember(submob, index, subAlpha);
  }

  interpolateMobject(alpha: number): void {
    const fam = this.mobject.getFamily();
    fam.forEach((m: any, i: number) => this.fadeMember(m, i, alpha));
  }

  finish(): this {
    if (endAlpha(this) !== 1) return Animation.prototype.finish.call(this) as this; // CE: interpolate(1)
    // Force the fully-faded-in end state regardless of lag windows.
    const fam = this.mobject.getFamily();
    fam.forEach((m: any, i: number) => this.fadeMember(m, i, 1));
    this.finished = true;
    return this;
  }
}

/**
 * Fade a mobject out and remove it from the scene. Several mobjects can be
 * given before the optional config, `new FadeOut(a, b, c)` (manim's
 * `FadeOut(*mobjects)`): they fade as one Group and each one is removed.
 */
export class FadeOut extends Animation {
  shiftVec: number[];
  scaleFactor: number;
  /** CE `target_position`; when set it replaces `shiftVec` at begin(). */
  targetPosition: number[] | Mobject | null;
  startOpacities!: Array<{ fill: number; stroke: number }>;
  startPoints!: number[][][];
  endPoints!: number[][][];
  /** The mobjects as given: one, or the several that were grouped. */
  fadeMobjects: Mobject[];

  constructor(mobject: Mobject, config?: FadeConfig);
  constructor(...mobjectsThenConfig: Array<Mobject | FadeConfig>);
  constructor(...args: Array<Mobject | FadeConfig | undefined>) {
    const { mobject, mobjects, config } = fadeArgs("FadeOut", args);
    numberOptions("FadeOut", config, "scale");
    super(mobject, { ...config, remover: true });
    this.fadeMobjects = mobjects;
    this.shiftVec = config.shift ?? [0, 0, 0];
    this.scaleFactor = config.scale ?? 1;
    this.targetPosition = config.targetPosition ?? null;
  }

  setup(): void {
    const fam = this.mobject.getFamily();
    this.startOpacities = fam.map((m: any) => ({
      fill: m.fillOpacity ?? m.opacity ?? 1,
      stroke: m.strokeOpacity ?? m.opacity ?? 1,
    }));
    this.startPoints = fam.map((m: any) => m.points.map((p: number[]) => [...p]));
    // Fades out toward a state scaled by `scale` about center and shifted by `shift`.
    const c = this.mobject.getCenter();
    // CE target_position: end AT the target.
    if (this.targetPosition != null) this.shiftVec = V.sub(fadeTargetPoint(this.targetPosition), c);
    const s = this.scaleFactor;
    this.endPoints = this.startPoints.map((pts) => pts.map((p) => [
      c[0] + (p[0] - c[0]) * s + this.shiftVec[0],
      c[1] + (p[1] - c[1]) * s + this.shiftVec[1],
      c[2] + (p[2] - c[2]) * s + this.shiftVec[2],
    ]));
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.fadeMobjects.length > 1 && this.introducer ? [...this.fadeMobjects] : super.getMobjectsToIntroduce();
  }

  getMobjectsToRemove(): Mobject[] {
    return this.fadeMobjects.length > 1 && this.remover ? [...this.fadeMobjects] : super.getMobjectsToRemove();
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }

  interpolateMobject(alpha: number): void {
    forEachCopied(this.mobject, this.startPoints, (m, start, i) => {
      const s = this.startOpacities[i], a = alphaOf(this, m, alpha);
      m.fillOpacity = s.fill * (1 - a);
      m.strokeOpacity = s.stroke * (1 - a);
      const end = atLeast(this.endPoints[i], m.points.length)!;
      for (let j = 0; j < m.points.length; j++) m.points[j] = V.lerp(start[j], end[j], a);
    });
  }

  finish(): this {
    this.interpolateMobject(1);
    // manim parity: restore the family's opacities (and geometry) AFTER the
    // removal state is reached — the mobject has left the scene, so this is
    // invisible, but a later FadeIn re-showing the same mobject would
    // otherwise capture opacity 0 as its target and animate to invisible
    // (found by the D3 circle-packing port's zoom-out label restore).
    forEachCopied(this.mobject, this.startPoints, (m, start, i) => {
      const s = this.startOpacities[i];
      m.fillOpacity = s.fill;
      m.strokeOpacity = s.stroke;
      for (let j = 0; j < m.points.length; j++) m.points[j] = [...start[j]];
    });
    this.finished = true;
    return this;
  }
}

// --- movement / method animations -----------------------------------------
export class ApplyMethod extends Animation {
  method: string | ((...args: any[]) => any);
  args: any[];
  targetCopy: any;
  /** From `pathFunc` or `pathArc`; only there when one was given. */
  declare pathFunc?: PathFunc;

  // Records the effect of calling `method(...args)` on a copy, then tweens to it.
  constructor(mobject: Mobject, method: string | ((...args: any[]) => any), ...args: any[]) {
    // Drop a trailing undefined/null (from optional config params in factories).
    while (args.length && args[args.length - 1] == null) args.pop();
    let config: AnimationConfig = {};
    if (args.length && typeof args[args.length - 1] === "object" && args[args.length - 1]?._animConfig) {
      config = args.pop();
    }
    super(mobject, config);
    numberOptions(this.constructor.name, config, "pathArc");
    this.method = method;
    this.args = args;
    if (config.pathFunc) this.pathFunc = config.pathFunc;
    else if (config.pathArc) this.pathFunc = pathAlongArc(config.pathArc);
  }

  /** Only there when a part comes in or goes, so that other cache keys stay as they are. */
  private declare _changes?: true;

  private _make(): any {
    const target: any = targetFrom(this.mobject);
    const fn = typeof this.method === "string" ? target[this.method] : this.method;
    fn.apply(target, this.args);
    return target;
  }

  /** @internal */
  _becomes(): Becomes {
    const target = this._make();
    made.set(this, target);
    return { target, change: (away) => { this._changes = true; fading.set(this, away); } };
  }
  /** @internal */
  _takeFaded(): Faded[] { return fadedParts(this); }

  setup(): void {
    this.targetCopy = made.get(this) ?? this._make();
    made.delete(this);
    fadeAway(this, this.targetCopy, this.targetCopy);
    if (this.mobject.alignPointsWith) {
      this.startState._alignBoth(this.targetCopy);
      this.mobject.points = this.startState.points.map((p: number[]) => [...p]);
      this.mobject.subpathStarts = [...(this.startState.subpathStarts ?? [])];
    }
  }

  interpolateMobject(alpha: number): void {
    blendFamily(this, this.startState, this.targetCopy, alpha);
    if (this._changes) blendRest(this.mobject, this.startState, this.targetCopy, (m) => alphaOf(this, m, alpha));
    if (this.pathFunc) movePoints(this, this.startState, this.targetCopy, this.pathFunc, alpha);
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }
}

/** Marked, so that `ApplyMethod` does not take the options for an argument of the method. */
const options = (config?: AnimationConfig | null): AnimationConfig => ({ ...config, _animConfig: true });

// Convenience factories mirroring manim's mobject.animate syntax.
export const Shift = (mob: Mobject, vec: number[], config?: AnimationConfig) => new ApplyMethod(mob, "shift", vec, options(config));
export const MoveTo = (mob: Mobject, pt: number[], config?: AnimationConfig) => new ApplyMethod(mob, "moveTo", pt, options(config));
/** `config` goes to `scale()` too, for its `aboutPoint` and `scaleStroke`. */
export const ScaleAnim = (mob: Mobject, f: number, config?: AnimationConfig) => new ApplyMethod(mob, "scale", f, ...(config ? [config] : []), options(config));
// NOTE: the animated `Rotate` lives in ./extra.js (a full Animation subclass with
// about_point support). Do not re-add a factory named `Rotate` here — it caused a
// duplicate-export collision.

export class FadeToColor extends ApplyMethod {
  constructor(mobject: Mobject, color: any, config: AnimationConfig = {}) {
    super(mobject, "setColor", color, options(config));
  }
}
