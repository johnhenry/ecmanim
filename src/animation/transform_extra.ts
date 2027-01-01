// Additional transform-style animations ported from ManimCommunity's
// manim/animation/transform.py. These mostly compose the existing Transform /
// FadeIn / FadeOut primitives from Animation.ts; a few (FadeTransform,
// CyclicReplace) are thin Animation subclasses in their own right.
//
// Kept additive: this module imports from Animation.ts / composition.ts and
// does not modify them.

import { isNamed, numberArg, numberOptions } from "../core/number_arg.ts";
import { alignFamilies, blendRest } from "./align_families.ts";
import { copyToShow } from "./hand_over.ts";
import { targetFrom } from "../core/drawn_parts.ts";
import { Animation, Transform, FadeToColor } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { AnimationGroup } from "./composition.ts";
import { smooth, squishRateFunc } from "./rate_functions.ts";
import { setRetargetAfterHold } from "./retarget.ts";
import * as V from "../core/math/vector.ts";
import type { Mobject } from "../mobject/Mobject.ts";

// Re-export FadeToColor so callers importing "extra" transforms find it here too.
// (The class itself is defined in Animation.ts; we do NOT redefine it.)
export { FadeToColor };

// --- copy / path variants --------------------------------------------------

// Transform a COPY of `mobject` into `target`, introducing the copy while the
// original stays on screen. Matches manim's TransformFromCopy.
export class TransformFromCopy extends Transform {
  constructor(mobject: Mobject, target: Mobject, config: AnimationConfig = {}) {
    // Animate the copy so the original is untouched; the copy is introduced.
    super(copyToShow(mobject), target, config);
    this.introducer = true;
    // The animated copy is taken now; an anchored play() retakes it after
    // its hold so the copy starts where the original is when the play starts.
    setRetargetAfterHold(this, () => {
      this.mobject = copyToShow(mobject);
    }, { key: [mobject] });
  }
}

// Transform along a clockwise arc (pathArc = -PI).
export class ClockwiseTransform extends Transform {
  constructor(mobject: Mobject, target: Mobject, config: AnimationConfig = {}) {
    super(mobject, target, { pathArc: -Math.PI, ...config });
  }
}

// Transform along a counterclockwise arc (pathArc = +PI).
export class CounterclockwiseTransform extends Transform {
  constructor(mobject: Mobject, target: Mobject, config: AnimationConfig = {}) {
    super(mobject, target, { pathArc: Math.PI, ...config });
  }
}

// --- target / state transforms ---------------------------------------------

// Transform a mobject into its previously generated `.target`. Requires
// generateTarget() to have been called.
export class MoveToTarget extends Transform {
  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    if (!(mobject as any).target) {
      throw new Error(
        "MoveToTarget requires a target; call mobject.generateTarget() and mutate mobject.target first.",
      );
    }
    super(mobject, (mobject as any).target, config);
  }
}

// Transform a mobject back to a previously saved state. Requires saveState().
export class Restore extends Transform {
  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    if (!(mobject as any).savedState) {
      throw new Error("Restore requires a saved state; call mobject.saveState() first.");
    }
    super(mobject, (mobject as any).savedState, config);
  }
}

// --- function / matrix transforms ------------------------------------------

// Transform `mobject` into a copy with `fn` applied via applyFunction.
export class ApplyFunction extends Transform {
  constructor(fn: (p: number[]) => number[], mobject: Mobject, config: AnimationConfig = {}) {
    const target: any = targetFrom(mobject);
    target.applyFunction(fn);
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.applyFunction(fn);
      this.target = t;
    }, { key: [fn] });
  }
}

// Apply a pointwise function to every point (manim's ApplyPointwiseFunction).
// Semantically the same as ApplyFunction here; kept as a distinct name.
export class ApplyPointwiseFunction extends Transform {
  constructor(fn: (p: number[]) => number[], mobject: Mobject, config: AnimationConfig = {}) {
    const target: any = targetFrom(mobject);
    target.applyFunction(fn);
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.applyFunction(fn);
      this.target = t;
    }, { key: [fn] });
  }
}

// Move `mobject` so its center follows `fn` (manim's
// ApplyPointwiseFunctionToCenter). Only the center is transformed; the shape
// is shifted rigidly to that new center.
export class ApplyPointwiseFunctionToCenter extends Transform {
  constructor(fn: (p: number[]) => number[], mobject: Mobject, config: AnimationConfig = {}) {
    const target: any = targetFrom(mobject);
    const newCenter = fn(mobject.getCenter());
    target.moveTo(newCenter);
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.moveTo(fn(mobject.getCenter()));
      this.target = t;
    }, { key: [fn] });
  }
}

// Transform `mobject` into a copy with `matrix` applied (about aboutPoint).
export class ApplyMatrix extends Transform {
  constructor(
    matrix: number[][],
    mobject: Mobject,
    config: AnimationConfig & { aboutPoint?: number[] } = {},
  ) {
    const target: any = targetFrom(mobject);
    const aboutPoint = config.aboutPoint ?? V.ORIGIN;
    target.applyMatrix(matrix, { aboutPoint });
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.applyMatrix(matrix, { aboutPoint: config.aboutPoint ?? V.ORIGIN });
      this.target = t;
    }, { key: [matrix, config.aboutPoint] });
  }
}

// Transform `mobject` into a copy with the complex function `fn` applied.
export class ApplyComplexFunction extends Transform {
  constructor(
    fn: (z: { re: number; im: number }) => { re: number; im: number } | number[],
    mobject: Mobject,
    config: AnimationConfig = {},
  ) {
    const target: any = targetFrom(mobject);
    target.applyComplexFunction(fn);
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.applyComplexFunction(fn);
      this.target = t;
    }, { key: [fn] });
  }
}

// --- scale-in-place --------------------------------------------------------

// Scale a mobject by `scaleFactor` about its own center (manim's
// ScaleInPlace). ShrinkToCenter already lives in extra.ts — do not redefine.
export class ScaleInPlace extends Transform {
  constructor(mobject: Mobject, scaleFactor: number | (AnimationConfig & { scaleFactor: number }), config: AnimationConfig = {}) {
    if (isNamed(scaleFactor) && scaleFactor.scaleFactor !== undefined) {
      config = { ...config, ...scaleFactor };
      scaleFactor = scaleFactor.scaleFactor;
    }
    numberArg(scaleFactor, "ScaleInPlace: the scale factor");
    const target: any = targetFrom(mobject);
    target.scale(scaleFactor, { aboutPoint: mobject.getCenter() });
    super(mobject, target, config);
    setRetargetAfterHold(this, () => {
      const t: any = targetFrom(mobject);
      t.scale(scaleFactor, { aboutPoint: mobject.getCenter() });
      this.target = t;
    }, { key: [scaleFactor] });
  }
}

// --- fade transform --------------------------------------------------------

// Fade `mobject` out while `target` fades in, morphing their bounding boxes so
// each appears to become the other. Mirrors manim's FadeTransform. Introduces
// the target and removes the source.
export class FadeTransform extends Transform {
  toFadeOut: any;
  toFadeIn: any;
  stretch: boolean;
  dimToMatch: number;
  group: any;
  startFillOut!: number;
  startStrokeOut!: number;
  startFillIn!: number;
  startStrokeIn!: number;

  constructor(
    mobject: Mobject,
    target: Mobject,
    config: AnimationConfig & { stretch?: boolean; dimToMatch?: number } = {},
  ) {
    // The animated mobject is `mobject`; `target` is faded in on top.
    super(mobject, mobject, config);
    this.toFadeOut = mobject;
    this.toFadeIn = target;
    this.stretch = config.stretch ?? true;
    numberOptions(this.constructor.name, config, "dimToMatch");
    this.dimToMatch = config.dimToMatch ?? 1;
    this.introducer = true;
    this.remover = true;
  }

  begin(): this {
    this.started = true;
    this.startState = this.mobject.copy();
    this.startFillOut = this.toFadeOut.fillOpacity ?? this.toFadeOut.opacity ?? 1;
    this.startStrokeOut = this.toFadeOut.strokeOpacity ?? this.toFadeOut.opacity ?? 1;
    this.startFillIn = this.toFadeIn.fillOpacity ?? this.toFadeIn.opacity ?? 1;
    this.startStrokeIn = this.toFadeIn.strokeOpacity ?? this.toFadeIn.opacity ?? 1;
    // Start the incoming mobject invisible.
    this.setOpacity(this.toFadeIn, 0, 0);
    this.interpolate(0);
    return this;
  }

  setup(): void {}

  /** A cross-fade of two wholes: a `lagRatio` does not spread it. */
  usesSubmobjectStagger(): boolean {
    return false;
  }

  private setOpacity(m: any, fill: number, stroke: number): void {
    if (m.fillOpacity != null) m.fillOpacity = fill;
    if (m.strokeOpacity != null) m.strokeOpacity = stroke;
    m.opacity = Math.max(fill, stroke);
  }

  interpolate(alpha: number): void {
    const a = this.rateFunc(Math.max(0, Math.min(1, alpha)));
    // Cross-fade: source out, target in.
    this.setOpacity(this.toFadeOut, this.startFillOut * (1 - a), this.startStrokeOut * (1 - a));
    this.setOpacity(this.toFadeIn, this.startFillIn * a, this.startStrokeIn * a);
  }

  finish(): this {
    this.interpolate(1);
    this.finished = true;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return [this.toFadeIn];
  }

  getMobjectsToRemove(): Mobject[] {
    return [this.toFadeOut];
  }
}

// Per-submobject FadeTransform: pairs up submobjects of source and target and
// cross-fades each pair. Built as an AnimationGroup of FadeTransforms.
export class FadeTransformPieces extends AnimationGroup {
  constructor(
    mobject: Mobject,
    target: Mobject,
    config: AnimationConfig & { stretch?: boolean; dimToMatch?: number } = {},
  ) {
    const src = (mobject as any).submobjects?.length ? (mobject as any).submobjects : [mobject];
    const tgt = (target as any).submobjects?.length ? (target as any).submobjects : [target];
    const n = Math.min(src.length, tgt.length);
    const pieces: any[] = [];
    for (let i = 0; i < n; i++) pieces.push(new FadeTransform(src[i], tgt[i], config));
    super(pieces, config);
  }
}

// --- cyclic replace --------------------------------------------------------

// Each mobject moves to the position of the next one, cyclically (the last
// moves to the first). Movement follows an arc (pathArc default PI/2). Built as
// an AnimationGroup of Transforms toward copies at the next positions.
export class CyclicReplace extends AnimationGroup {
  constructor(...args: any[]) {
    // Optional trailing config object (detected by a `pathArc`/anim key).
    let config: AnimationConfig & { pathArc?: number } = {};
    if (
      args.length &&
      typeof args[args.length - 1] === "object" &&
      args[args.length - 1] != null &&
      !(args[args.length - 1] as any).getFamily
    ) {
      config = args.pop();
    }
    const mobjects: any[] = args.flat().filter(Boolean);
    const pathArc = config.pathArc ?? Math.PI / 2;
    const targets = (): any[] => {
      const centers = mobjects.map((m) => m.getCenter());
      return mobjects.map((m, i) => targetFrom(m).moveTo(centers[(i + 1) % mobjects.length]));
    };
    const { lagRatio: _lagRatio, ...each } = config; // that of the group
    const anims: any[] = targets().map((t, i) => new Transform(mobjects[i], t, { pathArc, ...each }));
    super(anims, config);
    setRetargetAfterHold(this, () => { targets().forEach((t, i) => { anims[i].target = t; }); });
  }
}

// Swap two mobjects' positions (CyclicReplace of exactly two).
export class Swap extends CyclicReplace {
  constructor(a: Mobject, b: Mobject, config: AnimationConfig & { pathArc?: number } = {}) {
    super(a, b, config);
  }
}

/**
 * CE's `TransformAnimations(start_anim, end_anim)`: play two animations at the
 * same time and turn the picture of the first into that of the second. Both
 * run for the whole time (the longer of the two run times, or `runTime`);
 * `rateFunc` is how the picture moves over, by default in the middle fifth.
 *
 * The first animation's mobject shows all of this and stays in the scene; the
 * second animation runs on a copy, so its own mobject is not touched.
 *
 * ```ts
 * await scene.play(new TransformAnimations(new Rotate(square, Math.PI), circle.animate.shift([0, 1, 0])));
 * ```
 */
export class TransformAnimations extends Animation {
  /** The two animations as they run: copies, on copies of their mobjects. */
  startAnim: any;
  endAnim: any;
  private _introduce: boolean;
  private _remove: boolean;
  private _grown = false;

  constructor(startAnim: any, endAnim: any, config: AnimationConfig = {}) {
    const [start, end] = [startAnim, endAnim].map((a) => (a && a._isAnimateBuilder ? a.build() : a));
    for (const a of [start, end]) {
      if (!(a instanceof Animation) || !a.mobject?.getFamily) {
        throw new TypeError("TransformAnimations takes two animations of one mobject each, not groups of animations.");
      }
    }
    super(start.mobject, {
      ...config,
      runTime: config.runTime ?? Math.max(start.runTime, end.runTime),
      rateFunc: config.rateFunc ?? squishRateFunc(smooth),
    });
    this.startAnim = start;
    this.endAnim = end;
    this._introduce = start.getMobjectsToIntroduce().includes(start.mobject);
    this._remove = end.remover;
  }

  setup(): void {
    this._grown = false;
    this.startAnim = this.startAnim.copy().setRunTime(this.runTime);
    this.endAnim = this.endAnim.copy().setRunTime(this.runTime);
    this.startAnim.begin();
    this.endAnim.begin();
  }

  interpolate(alpha: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    this.startAnim.interpolate(t);
    this.endAnim.interpolate(t);
    super.interpolate(t);
  }

  interpolateMobject(share: number): void {
    // Each animation may have changed its own mobject's points in any way, so
    // the two pictures are matched up again for every frame.
    const from = this.startAnim.mobject.copy(), to = this.endAnim.mobject.copy();
    // The mobject itself gets the members it lacks once.
    const aligned = from.alignPointsWith && to.alignPointsWith && alignFamilies(this._grown ? from.copy() : this.mobject, from, to);
    if (aligned) this._grown = true;
    const live = this.mobject.getFamily(), starts = from.getFamily(), ends = to.getFamily();
    const n = Math.min(live.length, starts.length);
    for (let i = 0; i < n; i++) {
      const a: any = starts[i], b: any = ends[i];
      if (b && a.alignPointsWith && b.alignPointsWith) a._alignBoth(b);
      live[i].points = a.points.map((p: number[]) => [...p]);
      if (a.subpathStarts) live[i].subpathStarts = [...a.subpathStarts];
      for (const key of ["strokeStart", "strokeEnd"]) {
        if (a[key] !== undefined || b?.[key] !== undefined) {
          const fallback = key === "strokeEnd" ? 1 : 0;
          const x = a[key] ?? fallback, y = b?.[key] ?? fallback;
          live[i][key] = x + (y - x) * share;
        }
      }
    }
    this.mobject.interpolate(from, to, share);
    if (aligned) blendRest(this.mobject, from, to, () => share);
  }

  finish(): this {
    this.startAnim.finish();
    this.endAnim.finish();
    return super.finish();
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this._introduce || this.introducer ? [this.mobject] : [];
  }

  getMobjectsToRemove(): Mobject[] {
    return this._remove || this.remover ? [this.mobject] : [];
  }

  // The scene's cache key only sees the first mobject as it starts.
  _hashExtra(): string {
    const drawn = [this.startAnim, this.endAnim].map((a) => [
      a.constructor.name, typeof a._hashExtra === "function" ? a._hashExtra() : "",
      [a.mobject, a.targetCopy].map((m) => (m?.getFamily?.() ?? []).map((f: any) => [f.fillColor?.toHex?.(), f.points])),
    ]);
    let hash = 0x811c9dc5;
    for (const c of JSON.stringify(drawn)) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return hash.toString(16);
  }
}
