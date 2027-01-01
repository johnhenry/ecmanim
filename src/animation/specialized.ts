// Specialized animations mirroring ManimCommunity manim/animation/specialized.py
// (Broadcast) and manim/animation/speedmodifier.py (ChangeSpeed).

import { numberOptions } from "../core/number_arg.ts";
import { Animation, _groupOf, _isMobjectLike } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { LaggedStart, AnimationGroup } from "./composition.ts";
import { copyToShow, likeCopy } from "./hand_over.ts";
import { Transform } from "./Animation.ts";
import * as V from "../core/math/vector.ts";
import { linear, smooth } from "./rate_functions.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import type { RateFunc, Vec3 } from "../core/types.ts";

/** Config for Broadcast. */
export interface BroadcastConfig extends AnimationConfig {
  focalPoint?: Vec3 | number[];
  nMobjects?: number;
  initialOpacity?: number;
  finalOpacity?: number;
  initialWidth?: number;
  finalWidth?: number;
}

/** As CE: what has a fill fades fill and stroke, what has none stays without and fades its stroke. */
function setRingOpacity(mobject: any, opacity: number): void {
  for (const m of mobject.getFamily()) {
    if (m.fillOpacity === undefined || m.fillOpacity > 0) m.opacity = opacity;
    if (m.fillOpacity > 0) m.fillOpacity = opacity;
    if (m.strokeOpacity !== undefined) m.strokeOpacity = opacity;
  }
}

/**
 * Broadcast: concentric copies of `mobject` expand outward from `focalPoint`
 * while fading out, like a ripple. Built as a LaggedStart of Transforms, each
 * growing a small copy into a large faded one, eased with `smooth` as in CE unless
 * `rateFunc` is given. A mobject without a fill, such as a plain `Circle`, makes
 * rings; one with a fill makes discs. Remover: all temporary copies
 * are removed when the animation finishes.
 */
export class Broadcast extends LaggedStart {
  broadcastCopies: any[];

  constructor(mobject: Mobject, config: BroadcastConfig = {}) {
    numberOptions("Broadcast", config, "nMobjects", "initialOpacity", "finalOpacity", "initialWidth", "finalWidth");
    const focalPoint = config.focalPoint ?? V.ORIGIN;
    const nMobjects = config.nMobjects ?? 5;
    const initialOpacity = config.initialOpacity ?? 1;
    const finalOpacity = config.finalOpacity ?? 0;
    const initialWidth = config.initialWidth ?? 0;
    const finalWidth = config.finalWidth ?? (mobject.getWidth() || 1);

    const copies: any[] = [];
    const anims: any[] = [];
    for (let i = 0; i < nMobjects; i++) {
      const start: any = copyToShow(mobject);
      start.moveTo(focalPoint);
      // Start tiny and (mostly) opaque; end large and faded.
      const w0 = Math.max(1e-3, initialWidth || 1e-3);
      if (start.getWidth() > 0) start.setWidth(w0);
      setRingOpacity(start, initialOpacity);

      const target: any = likeCopy(start.copy(), start);
      if (target.getWidth() > 0) target.setWidth(Math.max(1e-3, finalWidth));
      target.moveTo(focalPoint);
      setRingOpacity(target, finalOpacity);

      copies.push(start);
      anims.push(new Transform(start, target, { runTime: config.runTime ?? 3, rateFunc: config.rateFunc ?? smooth }));
    }

    super(anims, { lagRatio: config.lagRatio ?? 0.2, ...config });
    // The concentric copies are what get introduced and removed.
    this.remover = true;
    this.introducer = true;
    this.broadcastCopies = copies;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.broadcastCopies;
  }

  getMobjectsToRemove(): Mobject[] {
    return this.broadcastCopies;
  }
}

/** A piecewise speed specification: { time: speed }. */
export type SpeedInfo = Record<number, number>;

/** Config for ChangeSpeed. */
export interface ChangeSpeedConfig extends AnimationConfig {
  rateFunc?: RateFunc;
}

/**
 * ChangeSpeed: wrap one or more animations and remap time by a piecewise-linear
 * speed function given as { t: speed } pairs (t normalized in [0, 1]). The
 * effective runTime is scaled by the average inverse speed, and playback alpha
 * is remapped so the wrapped animation runs faster/slower over its duration.
 */
export class ChangeSpeed extends Animation {
  wrapped: any;
  speedTimes: number[];
  speedValues: number[];
  private _cumDist: number[]; // cumulative "distance" (progress) at each knot
  private _totalDist: number;

  constructor(
    animation: any | any[],
    speedinfoDict: SpeedInfo,
    config: ChangeSpeedConfig = {},
  ) {
    // Allow a list of animations (played together) or a single animation.
    const wrapped = Array.isArray(animation)
      ? new AnimationGroup(animation)
      : animation;

    // Sort the knots by time.
    const times = Object.keys(speedinfoDict).map(Number).sort((a, b) => a - b);
    if (times.length === 0 || times[0] > 0) times.unshift(0);
    const values = times.map((t) => {
      // Nearest defined speed at/after this knot (fallback 1).
      if (t in speedinfoDict) return speedinfoDict[t];
      // linear default
      return 1;
    });
    // Ensure at least the endpoints are covered.
    if (times[times.length - 1] < 1) {
      times.push(1);
      values.push(values[values.length - 1]);
    }

    super(wrapped.mobject ?? null, config);
    this.wrapped = wrapped;
    this.speedTimes = times;
    this.speedValues = values;

    // Precompute cumulative progress covered by integrating speed over time.
    // progress(t) = ∫ speed dt. We invert this so equal *real* time steps map to
    // faster/slower *virtual* progress.
    this._cumDist = [0];
    for (let i = 1; i < times.length; i++) {
      const dt = times[i] - times[i - 1];
      const avg = (values[i] + values[i - 1]) / 2;
      this._cumDist.push(this._cumDist[i - 1] + avg * dt);
    }
    this._totalDist = this._cumDist[this._cumDist.length - 1] || 1;

    // Scale the reported runTime by the mean speed (higher speed -> shorter).
    const meanSpeed = this._totalDist / (times[times.length - 1] - times[0] || 1);
    this.runTime = (config.runTime ?? this.wrapped.runTime ?? 1) / (meanSpeed || 1);
  }

  /** @internal */
  _enterScene(scene: any, again = false): void { this.wrapped._enterScene?.(scene, again); }
  /** @internal */
  get _inner(): any { return this.wrapped; }
  /** @internal */
  _rewind(): void { if (this.wrapped._rewind) this.wrapped._rewind(); else this.wrapped.interpolate(0); }

  begin(): this {
    this.started = true;
    this.wrapped.begin();
    this.interpolate(0);
    return this;
  }

  // Map real alpha -> virtual alpha via the integrated speed profile.
  private mapAlpha(alpha: number): number {
    const a = Math.max(0, Math.min(1, alpha));
    const target = a * this._totalDist;
    const t = this.speedTimes;
    const cd = this._cumDist;
    // Find the segment where cumulative distance reaches `target`.
    for (let i = 1; i < cd.length; i++) {
      if (target <= cd[i] || i === cd.length - 1) {
        const segDist = cd[i] - cd[i - 1] || 1e-9;
        const frac = (target - cd[i - 1]) / segDist;
        return t[i - 1] + frac * (t[i] - t[i - 1]);
      }
    }
    return 1;
  }

  interpolate(alpha: number): void {
    const eased = this.rateFunc(Math.max(0, Math.min(1, alpha)));
    this.wrapped.interpolate(this.mapAlpha(eased));
  }

  finish(): this {
    this.wrapped.finish();
    this.finished = true;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.wrapped.getMobjectsToIntroduce ? this.wrapped.getMobjectsToIntroduce() : [];
  }

  getMobjectsToRemove(): Mobject[] {
    return this.wrapped.getMobjectsToRemove ? this.wrapped.getMobjectsToRemove() : [];
  }
}

// ---------------------------------------------------------------------------
// UpdateFromFunc / UpdateFromAlphaFunc (manim parity)
// ---------------------------------------------------------------------------

/**
 * Calls `updateFunction(mobject)` every frame of the animation — manim's
 * escape hatch for driving one mobject from another mid-play (e.g.
 * MovingZoomedSceneAround keeps a backdrop glued to the zoomed display while
 * it scales). The function receives NO alpha; use UpdateFromAlphaFunc for
 * alpha-driven variants.
 */
export class UpdateFromFunc extends Animation {
  updateFunction: (mob: any) => void;

  constructor(mobject: any, updateFunction: (mob: any) => void, config: any = {}) {
    // CE/GL updaters/update.py: suspend_mobject_updating defaults to False.
    super(mobject, { suspendMobjectUpdating: false, ...config });
    this.updateFunction = updateFunction;
  }

  interpolateMobject(_alpha: number): void {
    this.updateFunction(this.mobject);
  }
}

/** Like UpdateFromFunc, but the callback also receives the eased alpha. */
export class UpdateFromAlphaFunc extends Animation {
  updateFunction: (mob: any, alpha: number) => void;

  constructor(mobject: any, updateFunction: (mob: any, alpha: number) => void, config: any = {}) {
    // CE/GL updaters/update.py: suspend_mobject_updating defaults to False.
    super(mobject, { suspendMobjectUpdating: false, ...config });
    this.updateFunction = updateFunction;
  }

  interpolateMobject(alpha: number): void {
    this.updateFunction(this.mobject, alpha);
  }
}

// ---------------------------------------------------------------------------
// MaintainPositionRelativeTo, Wait, Add (manim parity, #142)
// ---------------------------------------------------------------------------

/**
 * CE `MaintainPositionRelativeTo(mobject, tracked_mobject)`: while it plays,
 * `mobject` keeps the offset from `trackedMobject`'s centre that it had when
 * the animation was built, so it follows whatever moves the tracked mobject
 * in the same `play()`. List it after the animation that moves the tracked
 * mobject.
 */
export class MaintainPositionRelativeTo extends Animation {
  trackedMobject: any;
  diff: number[];

  constructor(mobject: any, trackedMobject: any, config: AnimationConfig = {}) {
    super(mobject, config);
    this.trackedMobject = trackedMobject;
    this.diff = V.sub(mobject.getCenter(), trackedMobject.getCenter());
  }

  interpolateMobject(_alpha: number): void {
    const target = this.trackedMobject.getCenter();
    const location = this.mobject.getCenter();
    this.mobject.shift(V.add(V.sub(target, location), this.diff));
  }
}

/**
 * CE `Wait(run_time=1)`: an animation that does nothing for `runTime` seconds.
 * For a pause inside a `Succession` / `AnimationGroup`, or beside other
 * animations in one `play()`; on its own, `scene.wait()` is the same thing.
 * `new Wait(2)` and `new Wait({ runTime: 2 })` are equivalent. CE's
 * `stop_condition` and `frozen_frame` are not taken.
 */
export class Wait extends Animation {
  constructor(runTime?: number | AnimationConfig, config: AnimationConfig = {}) {
    if (typeof runTime !== "object") numberOptions("Wait", { runTime }, "runTime");
    const cfg: AnimationConfig = typeof runTime === "number"
      ? { ...config, runTime }
      : { ...config, ...(runTime ?? {}) };
    super(null, { ...cfg, rateFunc: cfg.rateFunc ?? linear });
  }

  begin(): this {
    this.started = true;
    return this;
  }

  interpolate(_alpha: number): void {}

  finish(): this {
    this.finished = true;
    return this;
  }
}

/**
 * CE `Add(*mobjects, run_time=0)`: adds the mobjects to the scene without
 * animating them, so that "now show this" can be a step in a `Succession` or
 * sit beside other animations in one `play()`. Several mobjects go before the
 * optional config: `new Add(a, b, { runTime: 0.5 })`.
 *
 * A group adds its children's mobjects to the scene when the group starts, so
 * until this animation's own turn comes the mobjects are kept invisible
 * (opacities at 0) and then set back to what they were.
 */
export class Add extends Animation {
  addMobjects: Mobject[];
  private _saved: Array<{ m: any; opacity: any; fill: any; stroke: any }> | null = null;

  constructor(...args: Array<Mobject | AnimationConfig | undefined>) {
    const list = args.filter((a) => a != null);
    let config: AnimationConfig = {};
    const last = list[list.length - 1];
    if (list.length && typeof last === "object" && !Array.isArray(last) && !_isMobjectLike(last)) config = list.pop() as AnimationConfig;
    if (list.length === 0) throw new TypeError("Add needs at least one mobject.");
    for (const m of list) {
      if (!_isMobjectLike(m)) throw new TypeError("Add takes mobjects, then an optional config object as the last argument.");
    }
    const mobjects = list as Mobject[];
    super(mobjects.length === 1 ? mobjects[0] : _groupOf(mobjects), {
      ...config, runTime: config.runTime ?? 0, rateFunc: config.rateFunc ?? linear, introducer: true,
    });
    this.addMobjects = mobjects;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.introducer ? [...this.addMobjects] : [];
  }

  getMobjectsToRemove(): Mobject[] {
    return this.remover ? [...this.addMobjects] : [];
  }

  begin(): this {
    this.started = true;
    this._saved = this.mobject.getFamily().map((m: any) => ({
      m, opacity: m.opacity, fill: m.fillOpacity, stroke: m.strokeOpacity,
    }));
    this.interpolate(0);
    return this;
  }

  // Raw progress, not the eased one: hidden at exactly 0, shown after.
  interpolate(alpha: number): void {
    if (!this._saved) return;
    const show = alpha > 0;
    for (const s of this._saved) {
      if (s.opacity !== undefined) s.m.opacity = show ? s.opacity : 0;
      if (s.fill !== undefined) s.m.fillOpacity = show ? s.fill : 0;
      if (s.stroke !== undefined) s.m.strokeOpacity = show ? s.stroke : 0;
    }
  }

  finish(): this {
    this.interpolate(1);
    this._saved = null;
    this.finished = true;
    return this;
  }
}
