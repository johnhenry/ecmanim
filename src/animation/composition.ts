// Composite animations (AnimationGroup, LaggedStart, Succession) and the
// ergonomic `.animate` builder that mirrors manim's `mob.animate.shift(...)`.

import { Fingerprinter } from "../scene/fingerprint.ts";
import { Animation, Transform } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { running, smooth, linear } from "./rate_functions.ts";
import { retargetInTurn, retargetKeys, setRetargetAfterHold } from "./retarget.ts";
import { targetFrom } from "../core/drawn_parts.ts";
import { Turn, activeSwap, noteChains, sourcesOf, targetsOf, touches } from "./hand_over.ts";
import type { Mobject } from "../mobject/Mobject.ts";

// Interpolate a scalar (used for timing math).
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

interface Timing {
  anim: any;
  start: number;
  end: number;
}

type Stage = "waiting" | "running" | "over";
// Kept beside the animations, as their fields are part of the cache key.
const scenes = new WeakMap<object, any>();
interface Stages { stage: Stage[]; waits: Array<boolean | null>; turns: Array<Turn | null> }
const stages = new WeakMap<object, Stages>();
const EPS = 1e-9;

/** @internal The scene an animation was told it plays in. */
export const sceneOf = (anim: object): any => scenes.get(anim);

export class AnimationGroup extends Animation {
  animations: any[];
  groupRunTime: number | null;
  timings!: Timing[];
  maxEnd!: number;
  scaledTimings!: Timing[];

  constructor(animations: any[], config: AnimationConfig = {}) {
    // The group's own mobject is a stand-in; real work is delegated. manim's
    // AnimationGroup defaults to a linear group rate function.
    super(null, { ...config, rateFunc: config.rateFunc ?? linear });
    this.animations = animations.flat().filter(Boolean).map((a) =>
      a && a._isAnimateBuilder ? a.build() : a);
    this.lagRatio = config.lagRatio ?? 0;
    this.groupRunTime = config.runTime ?? null;
    this._buildTimings();
    if (this.groupRunTime == null) this.runTime = this.maxEnd;
    else this.runTime = this.groupRunTime;
    // A group's own timeSpan (never set by default): its run time is at least the window's end.
    if (this.timeSpan) this.runTime = Math.max(this.runTime, this.timeSpan[1]);
  }

  _buildTimings(): void {
    // Mirror manim: next start = start + lagRatio * run_time.
    let curr = 0;
    let maxEnd = 0;
    this.timings = [];
    for (const anim of this.animations) {
      const start = curr;
      const end = start + anim.runTime;
      this.timings.push({ anim, start, end });
      maxEnd = Math.max(maxEnd, end);
      curr = mix(start, end, this.lagRatio);
    }
    this.maxEnd = maxEnd || 1;
  }

  /** @internal Called by the scene before `begin()`; `again` for a part that begins later than the rest. */
  _enterScene(scene: any, again = false): void {
    if (!again) noteChains(this);
    scenes.set(this, scene);
    for (const anim of this.animations) anim._enterScene?.(scene, true);
  }

  begin(): this {
    this.started = true;
    this.finished = false;
    stages.delete(this);
    const scene = scenes.get(this), waits = this._waits(!!scene);
    const stage = this.timings.map((_, i): Stage => (waits[i] ? "waiting" : "running"));
    const turns = this.timings.map(({ anim }, i) => (waits[i] === false ? new Turn(anim, scene) : null));
    if (waits.length) stages.set(this, { stage, waits, turns });
    this.timings.forEach(({ anim }, i) => { if (stage[i] === "running") anim.begin(); });
    // Rescale timings into [0,1] against the span of the built timings. This is
    // correct whether or not an explicit group runTime was given: with no
    // groupRunTime, runTime === maxEnd so windows map 1:1 to seconds; with one,
    // children compress/stretch proportionally into it (manim semantics).
    const scale = this.maxEnd;
    this.scaledTimings = this.timings.map(({ anim, start, end }) => ({
      anim,
      start: start / scale,
      end: end / scale,
    }));
    this.interpolate(0);
    return this;
  }

  /**
   * An animation that puts one mobject in the scene in the place of another
   * (hand_over.ts) ends when its time is over, and one that comes after
   * everything before it begins only then: the next one may go on with its
   * target. So does an animation of a mobject that came in this way. In a
   * `Succession` every animation does, as in Manim CE (#381).
   * For each animation: null when it runs from the start to the end of the
   * group, as it does in a group without a swap; false when it ends in its
   * turn; true when it begins in its turn too. Empty when all are null.
   */
  private _waits(inScene: boolean): Array<boolean | null> {
    const oneByOne = this._oneByOne;
    if (!inScene || !(oneByOne || this.timings.some(({ anim }) => targetsOf(anim).length))) return [];
    const came = new Set<Mobject>();
    let end = 0;
    const waits = this.timings.map((t): boolean | null => {
      const targets = targetsOf(t.anim), after = t.start > EPS && t.start >= end - EPS;
      const part = oneByOne || targets.length > 0 || (after && touches(t.anim, came));
      end = Math.max(end, t.end);
      for (const target of targets) for (const m of target.getFamily()) came.add(m);
      return part ? after : null;
    });
    // What moved the source of a swap before it is over by then, or it would move it again at the end of the group.
    this.timings.forEach(({ anim, start }, i) => {
      if (!waits[i]) return;
      const source = new Set(sourcesOf(anim).flatMap((m) => m.getFamily()));
      for (let k = 0; k < i; k++) if (waits[k] === null && this.timings[k].end <= start + EPS && touches(this.timings[k].anim, source)) waits[k] = false;
    });
    return waits;
  }

  /** @internal Whether each animation begins when the one before it is over: a `Succession` of two or more. */
  get _oneByOne(): boolean { return false; }

  interpolate(alpha: number): void {
    // Apply the group's rate function, then dispatch to each child by its window.
    const t = this.rateFunc(Math.max(0, Math.min(1, alpha)));
    const all = stages.get(this), stage = all?.stage;
    if (all) this._takeTurns(all, t);
    this.scaledTimings.forEach(({ anim, start, end }, i) => {
      if (stage?.[i] === "waiting" || stage?.[i] === "over") return;
      const span = end - start || 1e-9;
      const local = Math.max(0, Math.min(1, (t - start) / span));
      anim.interpolate(local);
    });
  }

  private _takeTurns(all: Stages, t: number): void {
    const { stage, waits, turns } = all;
    // The time can also go back, with a rate function such as thereAndBack.
    for (let i = stage.length - 1; i >= 0; i--) {
      const { start, end } = this.scaledTimings[i];
      if (stage[i] === "waiting" || waits[i] === null) continue;
      const early = waits[i] && t < start - EPS;
      if (!early && !(stage[i] === "over" && t < end - EPS)) continue;
      turns[i]!.undo();
      stage[i] = "waiting";
    }
    this.scaledTimings.forEach(({ anim, start, end }, i) => {
      if (waits[i] === null) return;
      if (stage[i] === "waiting" && !(waits[i] && t < start - EPS)) {
        // What is over has to be at its end before this one looks at its mobject.
        this.scaledTimings.forEach((other, k) => { if (waits[k] === null && t >= other.end - EPS) other.anim.interpolate(1); });
        this._beginNow(all, i);
      }
      if (stage[i] === "running" && t >= end - EPS && end < 1 - EPS) {
        anim.interpolate(1);
        turns[i]!.end();
        stage[i] = "over";
      }
    });
  }

  private _beginNow({ stage, turns }: Stages, i: number): void {
    const { anim } = this.timings[i], scene = scenes.get(this);
    anim._enterScene?.(scene, true); // what it finds now, not when the group began
    if (this._oneByOne) retargetInTurn(anim);
    const turn = turns[i] = new Turn(anim, scene);
    turn.begin();
    stage[i] = "running";
  }

  /** @internal Everything as before `begin()`. */
  _rewind(): void {
    const all = stages.get(this);
    for (let i = this.timings.length - 1; i >= 0; i--) {
      if (all?.stage[i] === "waiting") continue;
      const turn = all?.turns[i];
      if (turn) turn.undo();
      else this.timings[i].anim.interpolate(0);
    }
    this.finished = false;
  }

  finish(): this {
    const all = stages.get(this);
    this.timings.forEach(({ anim }, i) => {
      if (all?.stage[i] === "over") return;
      if (all?.stage[i] === "waiting") this._beginNow(all, i);
      const turn = all?.turns[i];
      if (turn) turn.end();
      else anim.finish();
      if (all) all.stage[i] = "over";
    });
    this.finished = true;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    const all = stages.get(this);
    return this.animations.flatMap((a, i) => (all && (all.stage[i] === "waiting" || (all.stage[i] === "over" && all.turns[i])) ? [] : a.getMobjectsToIntroduce()));
  }

  getMobjectsToRemove(): Mobject[] {
    const all = stages.get(this);
    return this.animations.flatMap((a, i) => (all?.stage[i] === "over" && all.turns[i] ? all.turns[i].removed() : a.getMobjectsToRemove()));
  }

  /** Partial-movie-cache content fingerprint: recurse into children so two
   *  same-shaped groups with different tween targets/closures hash apart
   *  (found by the D3 ports: grouped transitions silently replayed each
   *  other's cached clips). */
  _hashExtra(print = new Fingerprinter()): string {
    // One that ends in its turn draws other frames than it did up to 0.21.1.
    const inTurn = this.animations.some((a) => { const swap = activeSwap(a); return swap && !swap.own; });
    return (this._oneByOne ? "one by one;" : inTurn ? "in turn;" : "") + this.animations
      .map((a: any, i: number) => `${i}:${a?.constructor?.name}:${typeof a?._hashExtra === "function" ? a._hashExtra(print) : ""}${Array.isArray(a?.timeSpan) ? `:span${a.timeSpan[0]}-${a.timeSpan[1]}` : ""}`)
      .join(";") + (this._oneByOne ? this.animations.flatMap(retargetKeys).map((k) => `;at its turn:${print.value(k)}`).join("") : "");
  }
}

export class LaggedStart extends AnimationGroup {
  constructor(animations: any[], config: AnimationConfig = {}) {
    super(animations, { lagRatio: config.lagRatio ?? 0.05, ...config });
  }
}

export class Succession extends AnimationGroup {
  constructor(animations: any[], config: AnimationConfig = {}) {
    super(animations, { lagRatio: 1, ...config });
  }

  get _oneByOne(): boolean { return this.animations.length > 1; }
}

// Apply the same animation factory to many mobjects with a stagger. The
// factory receives (mobject, index, total) -- existing single-arg factories
// are unaffected (they simply ignore the extra args) -- so stagger.ts's
// cycle()/staggerRange() helpers can key off index/total directly.
export class LaggedStartMap extends LaggedStart {
  constructor(animFactory: (m: any, index: number, total: number) => any, mobjects: any[], config: AnimationConfig = {}) {
    super(mobjects.map((m, i) => animFactory(m, i, mobjects.length)), config);
  }
}

// --- the `.animate` builder ------------------------------------------------
// Returns a chainable proxy; each method call mutates a copy of the mobject.
// When handed to Scene.play it is converted to a Transform via build().
//
// The proxy is ALSO callable (manim CE `_AnimationBuilder.__call__`,
// mobject.py ~3575): `mob.animate({runTime: 2, rateFunc: linear}).shift(UP)`.
// Like CE, animation options may be passed once and only BEFORE any method;
// otherwise it throws. Additive extra (ManimGX): `mob.animate(m => m.grow(2))`
// applies the function to the animated copy, and counts as a method call.

/** Options accepted by the callable `.animate(...)` form. */
export type AnimateOptions = AnimationConfig;
/** A function applied to the animated copy: `box.animate((b) => b.scale(2))`. */
export type AnimateFn<T = any> = (target: T) => unknown;

/**
 * The type of the `.animate` builder for a mobject of type `M`: every method
 * of `M`, returning the builder again so calls chain, plus the call form
 * (`animate({ runTime: 2 })`, `animate((m) => ...)`) and `build()`. A method
 * `M` does not have, or wrong arguments, is a type error:
 *
 * ```ts
 * const a = animateOf(circle);
 * a.shift([1, 0, 0]).scale(2);   // ok
 * a.shfit([1, 0, 0]);            // error: no such method
 * ```
 *
 * `mob.animate` itself stays typed `any` for now (methods a plugin adds at
 * run time are not known to this type); use {@link animateOf} to opt in.
 */
export type Animate<M> = {
  [K in keyof M as M[K] extends (...args: any[]) => any ? K : never]:
    M[K] extends (...args: infer A) => any ? (...args: A) => Animate<M> : never;
} & {
  /** Animation options (once, before any method), or a function applied to the animated copy. */
  (arg?: AnimateOptions | AnimateFn<M>): Animate<M>;
  /** The `Transform` this builder stands for; `Scene.play()` calls it for you. */
  build(): Transform;
};

/**
 * `mob.animate`, typed: the same builder object, as {@link Animate}`<M>`.
 * With `options` it is `mob.animate(options)`.
 */
export function animateOf<M extends { animate: any }>(mob: M, options?: AnimateOptions): Animate<M> {
  return options === undefined ? mob.animate : mob.animate(options);
}

export function makeAnimateBuilder(mob: any, config: AnimationConfig = {}): any {
  let target = targetFrom<any>(mob);
  let cannotPassArgs = false;
  // Every edit applied to the target, so _retarget() can redo them on a
  // fresh copy (used by an anchored play(), which holds before it starts).
  const edits: Array<(t: any) => void> = [];
  const state: any = {
    _isAnimateBuilder: true,
    _mob: mob,
    _target: target,
    _config: { rateFunc: smooth, ...config },
    build() {
      const transform = new Transform(mob, target, this._config);
      // Built early (inside an AnimationGroup / LaggedStart / Succession,
      // or ahead of the play() call): an anchored play() re-derives the
      // target after its hold, the same as for an unbuilt builder.
      setRetargetAfterHold(transform, () => {
        state._retarget();
        transform.target = state._target;
      }, { written: true });
      return transform;
    },
    // Recompute the target from the mobject's CURRENT state by replaying the
    // recorded edits (a play() anchored with at/offset calls this after its
    // hold, so the target reflects updaters that ran meanwhile).
    _retarget() {
      target = targetFrom<any>(mob);
      state._target = target;
      for (const edit of edits) edit(target);
    },
  };
  const call = (arg?: AnimateOptions | AnimateFn): any => {
    if (cannotPassArgs) {
      throw new Error(
        "Animation arguments must be passed before accessing methods and can only be passed once",
      );
    }
    cannotPassArgs = true;
    if (typeof arg === "function") {
      edits.push((t) => arg(t));
      arg(target);
    } else if (arg != null) {
      for (const [k, v] of Object.entries(arg)) if (v !== undefined) state._config[k] = v;
    }
    return proxy;
  };
  const proxy: any = new Proxy(call, {
    get(_t: any, prop: string | symbol) {
      if (prop in state) return state[prop];
      // CE `override_animate`: a method with an animation of its own. It has to be the only one.
      const own = typeof prop === "string" ? mob._ownAnimation?.(prop) : undefined;
      if (own || state._own) {
        return (...args: any[]) => {
          if (edits.length || state._own) throw new Error(`.animate: ${String(state._own ?? prop)}() cannot be chained with another method`);
          cannotPassArgs = true;
          state._own = prop;
          let made: any;
          state.build = () => (made ??= own!(args, state._config));
          return proxy;
        };
      }
      const value = target[prop];
      if (typeof value === "function") {
        return (...args: any[]) => {
          cannotPassArgs = true;
          edits.push((t) => t[prop](...args));
          value.apply(target, args);
          return proxy;
        };
      }
      return value;
    },
  });
  return proxy;
}
