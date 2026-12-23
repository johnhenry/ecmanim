// Updater helpers from manim's animation/updaters/mobject_update_utils.py.
// Each attaches a dt-based updater to the mobject and returns the mobject.
// They integrate dt, so the result depends on the frames played so far (as any
// dt updater does), not on the scene time alone.

import type { Mobject } from "./Mobject.ts";
import * as V from "../core/math/vector.ts";

/**
 * CE `always_shift(mobject, direction=RIGHT, rate=0.1)`: move the mobject along
 * `direction` (normalized) at `rate` scene units per second.
 */
export function alwaysShift<T extends Mobject>(mobject: T, direction: number[] = V.RIGHT, rate = 0.1): T {
  const unit = V.normalize(direction);
  mobject.addUpdater((m: Mobject, dt: number) => {
    m.shift(V.scale(unit, dt * rate));
  });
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
  });
  return mobject;
}
