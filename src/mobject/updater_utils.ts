// Updater helpers from manim's animation/updaters/mobject_update_utils.py.
// Each attaches an updater to the mobject and returns the mobject.
// alwaysShift / alwaysRotate integrate dt, so their result depends on the
// frames played so far (as any dt updater does), not on the scene time alone.
// always / fAlways call a method with absolute arguments each frame.

import type { Mobject } from "./Mobject.ts";
import * as V from "../core/math/vector.ts";
import { foreignOwner } from "../scene/fingerprint.ts";

/**
 * CE `always_shift(mobject, direction=RIGHT, rate=0.1)`: move the mobject along
 * `direction` (normalized) at `rate` scene units per second.
 */
export function alwaysShift<T extends Mobject>(mobject: T, direction: number[] = V.RIGHT, rate = 0.1): T {
  const unit = V.normalize(direction);
  mobject.addUpdater((m: Mobject, dt: number) => {
    m.shift(V.scale(unit, dt * rate));
  }, { hashExtra: () => `shift:${unit}:${rate}` });
  return mobject;
}

/**
 * CE `always_rotate(mobject, rate=20*DEGREES, **kwargs)`: rotate the mobject at
 * `rate` radians per second. `opts` is passed to `rotate()` (`axis`, `aboutPoint`).
 */
export function alwaysRotate<T extends Mobject>(
  mobject: T,
  rate: number = 20 * V.DEGREES,
  opts: { axis?: number[]; aboutPoint?: number[] } = {},
): T {
  mobject.addUpdater((m: Mobject, dt: number) => {
    m.rotate(dt * rate, opts);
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

function assertMethod(mobject: Mobject, method: string, caller: string): void {
  if (typeof (mobject as any)?.[method] !== "function") {
    throw new TypeError(`${caller}: ${mobject?.constructor?.name ?? typeof mobject} has no method "${method}"`);
  }
}
