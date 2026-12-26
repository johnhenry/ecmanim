// Updater helpers from manim's animation/updaters/mobject_update_utils.py.
// Each attaches an updater to the mobject and returns the mobject.
// alwaysShift / alwaysRotate integrate dt, so their result depends on the
// frames played so far (as any dt updater does), not on the scene time alone.
// always / fAlways call a method with absolute arguments each frame.
// turnAnimationIntoUpdater / cycleAnimation add up dt too, but set the state
// from the total, so frames of any length lead to the same picture.

import type { Mobject } from "./Mobject.ts";
import type { Animation } from "../animation/Animation.ts";
import * as V from "../core/math/vector.ts";
import { foreignOwner } from "../scene/fingerprint.ts";
import { byName, isNamed, numberArg } from "../core/number_arg.ts";

/**
 * CE `always_shift(mobject, direction=RIGHT, rate=0.1)`: move the mobject along
 * `direction` (normalized) at `rate` scene units per second.
 */
export function alwaysShift<T extends Mobject>(mobject: T, direction: number[] = V.RIGHT, rate: number | { rate: number } = 0.1): T {
  rate = numberArg(byName<number>(rate, "rate"), "alwaysShift(): the rate");
  const unit = V.normalize(direction);
  mobject.addUpdater((m: Mobject, dt: number) => {
    m.shift(V.scale(unit, dt * (rate as number)));
  }, { hashExtra: () => `shift:${unit}:${rate}` });
  return mobject;
}

/**
 * CE `always_rotate(mobject, rate=20*DEGREES, **kwargs)`: rotate the mobject at
 * `rate` radians per second. `opts` is passed to `rotate()` (`axis`, `aboutPoint`).
 */
export function alwaysRotate<T extends Mobject>(
  mobject: T,
  rate: number | { rate?: number; axis?: number[]; aboutPoint?: number[] } = 20 * V.DEGREES,
  opts: { axis?: number[]; aboutPoint?: number[] } = {},
): T {
  if (isNamed(rate)) {
    const { rate: value = 20 * V.DEGREES, ...rest } = rate;
    return alwaysRotate(mobject, value, { ...rest, ...opts });
  }
  numberArg(rate, "alwaysRotate(): the rate");
  mobject.addUpdater((m: Mobject, dt: number) => {
    m.rotate(dt * (rate as number), opts);
  }, { hashExtra: (print) => `rotate:${rate}:${print.value(opts)}` });
  return mobject;
}

/** The names of `T`'s methods (properties whose value is a function). */
export type MethodName<T> = {
  [K in keyof T]-?: T[K] extends (...args: any[]) => any ? K : never;
}[keyof T] & string;

/** The argument list of method `K` of `T`. */
export type MethodArgs<T, K extends keyof T> = T[K] extends (...args: infer A extends unknown[]) => any ? A : never;

/** One zero-argument function per argument in the list `A`, as `fAlways` takes them. */
export type ArgGenerators<A extends unknown[]> = { [I in keyof A]: () => A[I] };

/** One zero-argument function per argument of method `K` of `T`. */
export type MethodArgGenerators<T, K extends keyof T> = ArgGenerators<MethodArgs<T, K>>;

/**
 * CE `always(method, *args, **kwargs)`: call a method of the mobject with the
 * same arguments on every frame.
 *
 * CE reads the receiver off the bound method (`always(mob.next_to, other, UP)`);
 * JavaScript cannot, so the mobject and the method name are separate arguments:
 * `always(mob, "nextTo", other, UP)`. The name and the arguments are type-checked
 * against the method. Keyword arguments go in the method's own options object.
 *
 * The updater calls the method on the mobject it is run for, so it also works
 * on a copy that kept its updaters. As in CE, the method is not called at once:
 * it first runs on the next update.
 */
export function always<T extends Mobject, K extends MethodName<T>>(mobject: T, method: K, ...args: MethodArgs<T, K>): T {
  assertMethod(mobject, method, "always");
  mobject.addUpdater((m: Mobject) => {
    (m as any)[method](...(args as unknown[]));
  }, {
    hashExtra: (print) => {
      const owner = foreignOwner(mobject, method);
      if (owner) print.cannotRead(`${owner}.${method}() in always()`);
      return `always:${method}:${print.value(args)}`;
    },
  });
  return mobject;
}

/**
 * CE `f_always(method, *arg_generators, **kwargs)`: as {@link always}, but each
 * argument is a function called on every frame to produce the value, so the
 * call follows values that change: `fAlways(dot, "setX", () => tracker.getValue())`.
 */
export function fAlways<T extends Mobject, K extends MethodName<T>>(
  mobject: T,
  method: K,
  ...argGenerators: MethodArgGenerators<T, K>
): T {
  assertMethod(mobject, method, "fAlways");
  const generators = argGenerators as unknown as Array<() => unknown>;
  for (let i = 0; i < generators.length; i++) {
    if (typeof generators[i] !== "function") {
      throw new TypeError(`fAlways: argument ${i + 1} for "${method}" must be a function returning the value (use always() for fixed values)`);
    }
  }
  mobject.addUpdater((m: Mobject) => {
    (m as any)[method](...generators.map((generate) => generate()));
  });
  return mobject;
}

/**
 * What `mob.always` and `mob.fAlways` return (ManimGL's `_UpdaterBuilder`):
 * every method call on it adds an updater through `add` and gives it back.
 * @internal
 */
export function _updaterBuilder(mobject: Mobject, add: (mobject: any, method: any, ...args: any[]) => unknown): any {
  const builder: any = new Proxy({}, {
    get(_target, name) {
      // `then`: a builder that is awaited or returned from an async function is not a promise.
      if (typeof name !== "string" || name === "then") return undefined;
      return (...args: unknown[]) => {
        add(mobject, name, ...args);
        return builder;
      };
    },
  });
  return builder;
}

/** Options of {@link turnAnimationIntoUpdater}. */
export interface AnimationUpdaterOptions {
  /** Start again at every end instead of stopping (CE `cycle`). Default false. */
  cycle?: boolean;
  /** Seconds to wait before the animation moves (CE `delay`). Default 0. */
  delay?: number;
}

/**
 * CE `turn_animation_into_updater(animation, cycle=False, delay=0)`: let the
 * animation run by itself, as an updater of its mobject, while the scene plays
 * other things or waits. Returns the mobject; add it to the scene yourself.
 *
 * ```ts
 * scene.add(turnAnimationIntoUpdater(new Write(words, { runTime: 0.9 })));
 * await scene.wait(0.5);
 * await scene.play(new FadeIn(logo));   // the writing goes on
 * ```
 *
 * The animation begins at once, so its mobject has the starting look from here
 * on. When it ends, the updater removes itself. Nothing is added to or taken
 * out of the scene: after a `FadeOut` the mobject is still there, transparent.
 *
 * Each frame shows the animation at the time of that frame, as `play()` does;
 * CE is one frame behind.
 */
export function turnAnimationIntoUpdater(animation: Animation, { cycle = false, delay = 0 }: AnimationUpdaterOptions = {}): Mobject {
  // `mob.animate.shift(...)` stands for an animation, as in play().
  const anim: Animation = (animation as any)?._isAnimateBuilder ? (animation as any).build() : animation;
  const mobject: Mobject | undefined = anim?.mobject;
  if (typeof mobject?.addUpdater !== "function") {
    throw new TypeError(`turnAnimationIntoUpdater: ${anim?.constructor?.name ?? typeof anim} has no mobject of its own to update; turn the animations inside it into updaters one by one`);
  }
  anim.suspendMobjectUpdating = false;
  anim.begin();
  let elapsed = -delay;
  const update = (m: Mobject, dt: number): void => {
    elapsed += dt;
    if (elapsed < 0) return;
    const runTime = anim.getRunTime();
    let turns = runTime > 0 ? elapsed / runTime : 1;
    // 30 times 1/30 is not exactly 1: do not let that decide between two rounds.
    if (Math.abs(turns - Math.round(turns)) < 1e-9) turns = Math.round(turns);
    if (turns >= 1 && !(cycle && runTime > 0)) {
      // finish() of a FadeOut puts the look back, for a mobject that has left
      // the scene. This one is still in it.
      if (anim.remover) anim.interpolate(1);
      else anim.finish();
      anim.finished = true;
      m.removeUpdater(update);
      return;
    }
    anim.interpolate(turns % 1);
  };
  mobject.addUpdater(update, {
    // What the animation does and how far it is. `print` reads each object once,
    // so an animation that holds its own mobject, or shares it, is no loop.
    hashExtra: (print) => `animation:${elapsed.toFixed(6)}:${cycle}:${print.animation(anim)}`,
  });
  return mobject;
}

/** CE `cycle_animation(animation)`: {@link turnAnimationIntoUpdater} that starts again at every end. */
export function cycleAnimation(animation: Animation, options: Omit<AnimationUpdaterOptions, "cycle"> = {}): Mobject {
  return turnAnimationIntoUpdater(animation, { ...options, cycle: true });
}

function assertMethod(mobject: Mobject, method: string, caller: string): void {
  if (typeof (mobject as any)?.[method] !== "function") {
    throw new TypeError(`${caller}: ${mobject?.constructor?.name ?? typeof mobject} has no method "${method}"`);
  }
}
