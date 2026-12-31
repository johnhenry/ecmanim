// Animations that drive a DecimalNumber's displayed value. Mirrors
// manim.animation.numbers (ChangingDecimal / ChangeDecimalToValue). Each frame
// the eased alpha is turned into a number via a user function and pushed onto
// the decimal via setValue.

import { isNamed, numberArg } from "../core/number_arg.ts";
import { Animation } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import type { Mobject } from "../mobject/Mobject.ts";

export type NumberUpdateFunc = (alpha: number) => number;

export class ChangingDecimal extends Animation {
  decimalMob: any;
  numberUpdateFunc: NumberUpdateFunc;

  constructor(decimalMob: Mobject, numberUpdateFunc: NumberUpdateFunc, config: AnimationConfig = {}) {
    // manim suspends the decimal's own updaters while animating its value.
    super(decimalMob, { suspendMobjectUpdating: false, ...config });
    this.decimalMob = decimalMob;
    this.numberUpdateFunc = numberUpdateFunc;
  }

  interpolateMobject(alpha: number): void {
    this.decimalMob.setValue(this.numberUpdateFunc(alpha));
  }
}

export class ChangeDecimalToValue extends ChangingDecimal {
  startValue: number;
  targetValue: number;

  constructor(decimalMob: any, targetValue: number | (AnimationConfig & { targetNumber: number }), config: AnimationConfig = {}) {
    // CE's name for it is `target_number`.
    if (isNamed(targetValue) && targetValue.targetNumber !== undefined) {
      config = { ...config, ...targetValue };
      targetValue = targetValue.targetNumber;
    }
    const target = numberArg(targetValue, "ChangeDecimalToValue: the target number") as number;
    // Capture the start value at construction (matching manim, which reads
    // number_start_at at __init__ time).
    const startValue = decimalMob.getValue();
    super(decimalMob, (a: number) => startValue + (target - startValue) * a, config);
    this.startValue = startValue;
    this.targetValue = target;
  }
}

/**
 * ManimGL `CountInFrom(decimal_mob, source_number=0)`: the number counts from
 * `sourceNumber` up (or down) to the value it has when the animation is built,
 * and ends on exactly that value.
 */
export class CountInFrom extends ChangingDecimal {
  sourceNumber: number;
  targetValue: number;

  constructor(decimalMob: any, source: number | (AnimationConfig & { sourceNumber?: number }) = 0, config: AnimationConfig = {}) {
    if (isNamed(source)) {
      config = { ...config, ...source };
      source = source.sourceNumber ?? 0;
    }
    const sourceNumber = numberArg(source, "CountInFrom: the source number") as number;
    const targetValue = decimalMob.getValue();
    super(decimalMob, (a: number) => {
      const t = Math.max(0, Math.min(1, a));
      return sourceNumber + (targetValue - sourceNumber) * t;
    }, config);
    this.sourceNumber = sourceNumber;
    this.targetValue = targetValue;
  }
}
