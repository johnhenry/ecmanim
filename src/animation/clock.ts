// ClockPassesTime (ManimGL): the hands of a Clock turn as hours go by.

import { AnimationGroup } from "./composition.ts";
import { Rotating } from "./extra.ts";
import { functionFingerprint } from "../scene/fingerprint.ts";
import type { AnimationConfig } from "./Animation.ts";
import type { Clock } from "../mobject/icons_composite.ts";
import * as V from "../core/math/vector.ts";

export interface ClockPassesTimeConfig extends AnimationConfig {
  /** Hours that go by (default 12). Negative runs the clock backwards. */
  hoursPassed?: number;
}

/**
 * Turn a clock's hands by `hoursPassed` hours (ManimGL `ClockPassesTime`): the
 * hour hand by a twelfth of a turn an hour, the minute hand by a whole turn.
 * 5 seconds at a constant speed by default. Add the clock to the scene first.
 *
 * ```ts
 * const clock = new Clock();
 * scene.add(clock);
 * await scene.play(new ClockPassesTime(clock, { hoursPassed: 3, runTime: 2 }));
 * ```
 */
export class ClockPassesTime extends AnimationGroup {
  clock: Clock;
  hoursPassed: number;

  constructor(clock: Clock, config: ClockPassesTimeConfig = {}) {
    const { hoursPassed = 12, ...rest } = config;
    if (!Number.isFinite(hoursPassed)) throw new RangeError(`ClockPassesTime: hoursPassed must be a number (got ${hoursPassed})`);
    const runTime = rest.runTime ?? 5;
    const hour = -V.TAU / 12;
    super([
      new Rotating(clock.hourHand, { angle: hoursPassed * hour, runTime }),
      new Rotating(clock.minuteHand, { angle: 12 * hoursPassed * hour, runTime }),
    ], { ...rest, runTime });
    this.clock = clock;
    this.hoursPassed = hoursPassed;
  }

  begin(): this {
    // Where the clock is when the animation starts, not when it was written.
    const center = this.clock.face.getCenter();
    for (const hand of this.animations) hand.aboutPoint = center;
    return super.begin();
  }

  /** Partial-movie-cache fingerprint: the hours decide where the hands go. */
  _hashExtra(): string {
    return `${super._hashExtra()}:hours${this.hoursPassed}:${functionFingerprint(this.rateFunc)}`;
  }
}
