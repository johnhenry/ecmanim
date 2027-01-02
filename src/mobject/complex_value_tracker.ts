// ComplexValueTracker mirrors ManimCommunity manim/mobject/value_tracker.py.
// It stores a complex value as a single point [re, im, 0], so the standard
// interpolate machinery tweens both the real and imaginary components.

import { ValueTracker } from "./value_tracker.ts";
import { toReIm } from "../core/math/complex.ts";
import type { ComplexLike } from "../core/math/complex.ts";

export type { Complex, ComplexLike } from "../core/math/complex.ts";

/**
 * ComplexValueTracker: like ValueTracker but the stored point holds a complex
 * value (real in x, imaginary in y). getValue() returns { re, im }; setValue
 * accepts an object, a [re, im] tuple, or a real number.
 */
export class ComplexValueTracker extends ValueTracker {
  constructor(value: ComplexLike = { re: 0, im: 0 }) {
    super(0);
    const [re, im] = toReIm(value);
    this.points = [[re, im, 0]];
  }

  getValue(): any {
    return { re: this.points[0][0], im: this.points[0][1] };
  }

  setValue(z: ComplexLike): this {
    const [re, im] = toReIm(z);
    this.points[0][0] = re;
    this.points[0][1] = im;
    return this;
  }

  getCenterOfMass(): any {
    return { re: this.points[0][0], im: this.points[0][1] };
  }

  interpolate(start: any, target: any, alpha: number): this {
    const ar = start.points[0][0];
    const ai = start.points[0][1];
    const br = target.points[0][0];
    const bi = target.points[0][1];
    this.points[0][0] = ar + (br - ar) * alpha;
    this.points[0][1] = ai + (bi - ai) * alpha;
    return this;
  }
}
