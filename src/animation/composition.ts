// Composite animations (AnimationGroup, LaggedStart, Succession) and the
// ergonomic `.animate` builder that mirrors manim's `mob.animate.shift(...)`.

import { Fingerprinter } from "../scene/fingerprint.ts";
import { Animation, Transform } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { running, smooth, linear } from "./rate_functions.ts";
import { setRetargetAfterHold } from "./retarget.ts";
import type { Mobject } from "../mobject/Mobject.ts";

// Interpolate a scalar (used for timing math).
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

interface Timing {
  anim: any;
  start: number;
  end: number;
}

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

  /** @internal Called by the scene before `begin()`. */
  _enterScene(scene: { mobjects: Mobject[] }): void {
    for (const anim of this.animations) anim._enterScene?.(scene);
  }

  begin(): this {
    this.started = true;
    for (const { anim } of this.timings) anim.begin();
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

  interpolate(alpha: number): void {
    // Apply the group's rate function, then dispatch to each child by its window.
    const t = this.rateFunc(Math.max(0, Math.min(1, alpha)));
    for (const { anim, start, end } of this.scaledTimings) {
      const span = end - start || 1e-9;
      const local = Math.max(0, Math.min(1, (t - start) / span));
      anim.interpolate(local);
    }
  }

  finish(): this {
    for (const { anim } of this.timings) anim.finish();
    this.finished = true;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.animations.flatMap((a) => a.getMobjectsToIntroduce());
  }

  getMobjectsToRemove(): Mobject[] {
    return this.animations.flatMap((a) => a.getMobjectsToRemove());
  }

  /** Partial-movie-cache content fingerprint: recurse into children so two
   *  same-shaped groups with different tween targets/closures hash apart
   *  (found by the D3 ports: grouped transitions silently replayed each
   *  other's cached clips). */
  _hashExtra(print = new Fingerprinter()): string {
    return this.animations
      .map((a: any, i: number) => `${i}:${a?.constructor?.name}:${typeof a?._hashExtra === "function" ? a._hashExtra(print) : ""}${Array.isArray(a?.timeSpan) ? `:span${a.timeSpan[0]}-${a.timeSpan[1]}` : ""}`)
      .join(";");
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
  let target = mob.copy();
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
      });
      return transform;
    },
    // Recompute the target from the mobject's CURRENT state by replaying the
    // recorded edits (a play() anchored with at/offset calls this after its
    // hold, so the target reflects updaters that ran meanwhile).
    _retarget() {
      target = mob.copy();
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
