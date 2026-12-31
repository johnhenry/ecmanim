// Additional indication animations mirroring ManimCommunity
// manim/animation/indication.py (ShowPassingFlash & friends, ApplyWave, Blink).

import { numberOptions } from "../core/number_arg.ts";
import { Animation, alphaOf, Create, FadeIn, FadeOut, Transform } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { AnimationGroup, Succession } from "./composition.ts";
import { copyToShow } from "./hand_over.ts";
import { targetFrom } from "../core/drawn_parts.ts";
import { setRetargetAfterHold } from "./retarget.ts";
import { Wiggle } from "./extra.ts";
import { functionFingerprint } from "../scene/fingerprint.ts";
import { fixWith } from "../renderer/fixed_with.ts";
import { strokeFingerprint } from "../scene/stroke_fingerprint.ts";
import { Circle } from "../mobject/geometry.ts";
import { SurroundingRectangle, Underline } from "../mobject/shape_matchers.ts";
import { YELLOW } from "../core/color.ts";
import * as V from "../core/math/vector.ts";
import * as rf from "./rate_functions.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import type { Vec3 } from "../core/types.ts";
import { forEachCopied } from "./copied_points.ts";

/** Config accepted by the passing-flash animations. */
export interface PassingFlashConfig extends AnimationConfig {
  timeWidth?: number;
  nSegments?: number;
}

/**
 * ShowPassingFlash: a bright segment of the outline slides from the start of the
 * mobject to the end. Implemented by sliding a [strokeStart, strokeEnd] window
 * of width `timeWidth` from just before 0 to just past 1. Remover: the temporary
 * highlight is removed and the mobject fully restored when done.
 */
export class ShowPassingFlash extends Animation {
  timeWidth: number;
  startStroke: Array<{ start: number; end: number }>;

  constructor(vmobject: Mobject, config: PassingFlashConfig = {}) {
    super(vmobject, { ...config, remover: true });
    numberOptions(this.constructor.name, config, "timeWidth");
    this.timeWidth = config.timeWidth ?? 0.1;
    this.startStroke = [];
  }

  /** Partial-movie cache-key salt: the window's length, the outline it runs along (also inside a group), and the easing. */
  _hashExtra(): string {
    return JSON.stringify([
      this.timeWidth, this.mobject.getFamily().map((m: any) => strokeFingerprint(m)), functionFingerprint(this.rateFunc),
    ]);
  }

  setup(): void {
    this.startStroke = this.mobject.getFamily().map((m: any) => ({
      start: m.strokeStart ?? 0,
      end: m.strokeEnd ?? 1,
    }));
  }

  interpolateMobject(alpha: number): void {
    const tw = this.timeWidth;
    // The window's upper edge sweeps from 0 to 1 + tw; its lower edge trails by
    // tw. Clamp both into [0, 1] so only the visible slice is drawn.
    this.mobject.getFamily().forEach((m: any) => {
      const upper = alphaOf(this, m, alpha) * (1 + tw);
      m.strokeStart = Math.max(0, Math.min(1, upper - tw));
      m.strokeEnd = Math.max(0, Math.min(1, upper));
    });
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }

  finish(): this {
    // Restore the original stroke window before removal.
    this.mobject.getFamily().forEach((m: any, i: number) => {
      const s = this.startStroke[i];
      if (s) {
        m.strokeStart = s.start;
        m.strokeEnd = s.end;
      }
    });
    this.finished = true;
    return this;
  }
}

/**
 * ShowPassingFlashWithThinningStrokeWidth: like ShowPassingFlash, but the flash
 * segment's stroke width tapers toward its trailing edge. `nSegments` controls
 * the resolution of the taper (here approximated by scaling the whole stroke
 * width by a triangular envelope over the sweep).
 */
export class ShowPassingFlashWithThinningStrokeWidth extends ShowPassingFlash {
  nSegments: number;
  startWidths: number[];

  constructor(vmobject: Mobject, config: PassingFlashConfig = {}) {
    super(vmobject, config);
    numberOptions(this.constructor.name, config, "nSegments");
    this.nSegments = config.nSegments ?? 10;
    this.startWidths = [];
  }

  setup(): void {
    super.setup();
    this.startWidths = this.mobject.getFamily().map((m: any) => m.strokeWidth ?? 4);
  }

  interpolateMobject(alpha: number): void {
    super.interpolateMobject(alpha);
    // Taper: full width at the sweep's midpoint, thinning toward the ends.
    this.mobject.getFamily().forEach((m: any, i: number) => {
      const envelope = rf.thereAndBack(alphaOf(this, m, alpha));
      m.strokeWidth = this.startWidths[i] * (0.05 + 0.95 * envelope);
    });
  }

  finish(): this {
    super.finish();
    this.mobject.getFamily().forEach((m: any, i: number) => {
      if (this.startWidths[i] != null) m.strokeWidth = this.startWidths[i];
    });
    return this;
  }
}

/** Config for ApplyWave. */
export interface ApplyWaveConfig extends AnimationConfig {
  direction?: Vec3 | number[];
  amplitude?: number;
  /** Selects the sine wave, of this wavelength, unless `waveFunc` or `ripples` is given too. */
  wavelength?: number;
  timeWidth?: number;
  /** The shape of one flank of a wave, a function from [0, 1] to [0, 1] (CE
   *  `wave_func`). Default `smooth`. */
  waveFunc?: (t: number) => number;
  /** How many ripples the wave has, alternately along and against `direction`
   *  (CE `ripples`). Default 1. */
  ripples?: number;
}

/** CE `ApplyWave`'s wave: `ripples` ripples built from `waveFunc`, over t in [0, 1], 0 outside it. */
function rippleWave(t: number, ripples: number, waveFunc: (t: number) => number): number {
  t = 1 - t;
  if (t >= 1 || t <= 0) return 0;
  const phases = ripples * 2;
  const phase = Math.floor(t * phases);
  if (phase === 0) return waveFunc(t * phases); // first flank, rising
  if (phase === phases - 1) return (1 - waveFunc((t - phase / phases) * phases)) * (2 * (ripples % 2) - 1); // last flank, back to 0
  // Between two ripples: one longer flank from one crest to the opposite one.
  const n = Math.floor((phase - 1) / 2);
  return (1 - 2 * waveFunc((t - (2 * n + 1) / phases) * ripples)) * (1 - 2 * (n % 2));
}

/**
 * ApplyWave: a transverse wave passes through the mobject, which returns to its
 * original shape at alpha=1. As in CE, `ripples` ripples whose flanks have the
 * shape `waveFunc` (default `smooth`), `timeWidth` mobject widths long
 * altogether, run through it from left to right and displace it along
 * `direction`.
 *
 * With `wavelength`, and neither `waveFunc` nor `ripples`, each point is instead
 * displaced by a sine whose phase depends on its position along the axis
 * perpendicular to `direction` and on the there-and-back alpha.
 */
export class ApplyWave extends Animation {
  direction: number[];
  amplitude: number;
  wavelength: number;
  timeWidth: number;
  waveFunc: ((t: number) => number) | null;
  ripples: number | null;
  startPoints: number[][][];
  axisMin: number;
  axisSpan: number;

  constructor(mobject: Mobject, config: ApplyWaveConfig = {}) {
    super(mobject, {
      ...config,
      runTime: config.runTime ?? 2,
    });
    numberOptions(this.constructor.name, config, "amplitude", "wavelength", "timeWidth", "ripples");
    this.direction = config.direction ?? V.UP;
    this.amplitude = config.amplitude ?? 0.2;
    this.wavelength = config.wavelength ?? 1;
    this.timeWidth = config.timeWidth ?? 1;
    const ceWave = config.waveFunc != null || config.ripples != null || config.wavelength == null;
    this.waveFunc = ceWave ? config.waveFunc ?? rf.smooth : null;
    this.ripples = ceWave ? Math.max(1, Math.round(config.ripples ?? 1)) : null;
    this.startPoints = [];
    this.axisMin = 0;
    this.axisSpan = 1;
  }

  /** Partial-movie cache-key salt: every option. */
  _hashExtra(): string {
    return JSON.stringify([
      this.direction, this.amplitude, this.wavelength, this.timeWidth, this.ripples,
      this.waveFunc && functionFingerprint(this.waveFunc), functionFingerprint(this.rateFunc),
    ]);
  }

  setup(): void {
    this.startPoints = this.mobject.getFamily().map((m: any) => m.points.map((p: number[]) => [...p]));
    // Wave travels along the axis perpendicular to `direction`. Measure the
    // span of the mobject along that propagation axis to normalize the phase.
    const propAxis = this._propagationAxis();
    let min = Infinity;
    let max = -Infinity;
    for (const p of this.mobject.getAllPoints()) {
      const s = V.dot(p, propAxis);
      if (s < min) min = s;
      if (s > max) max = s;
    }
    if (!isFinite(min)) { min = 0; max = 1; }
    this.axisMin = min;
    this.axisSpan = max - min || 1;
  }

  usesSubmobjectStagger(): boolean {
    return true;
  }

  private _propagationAxis(): number[] {
    if (this.waveFunc) return [1, 0, 0]; // CE measures along x whatever the direction
    // Perpendicular (in-plane) to the displacement direction.
    const d = V.normalize(this.direction);
    const perp: number[] = [-d[1], d[0], 0];
    if (V.length(perp) === 0) return [1, 0, 0];
    return V.normalize(perp);
  }

  interpolateMobject(alpha: number): void {
    const dir = V.normalize(this.direction);
    const propAxis = this._propagationAxis();
    const waveFunc = this.waveFunc;
    if (waveFunc) {
      forEachCopied(this.mobject, this.startPoints, (m, start, i) => {
        const lower = alphaOf(this, m, alpha) * (1 + this.timeWidth) - this.timeWidth;
        for (let j = 0; j < m.points.length; j++) {
          const relative = (V.dot(start[j], propAxis) - this.axisMin) / this.axisSpan;
          const nudge = this.amplitude * rippleWave((relative - lower) / this.timeWidth, this.ripples!, waveFunc);
          m.points[j] = V.add(start[j], V.scale(dir, nudge));
        }
      });
      return;
    }
    // Envelope so the wave grows in and settles back to zero (restoring shape).
    forEachCopied(this.mobject, this.startPoints, (m, start, i) => {
      const a = alphaOf(this, m, alpha), env = rf.thereAndBack(a);
      // The wave crest position sweeps across the mobject as alpha advances.
      const phaseShift = a * V.TAU * this.timeWidth;
      for (let j = 0; j < m.points.length; j++) {
        const p = start[j];
        const s = (V.dot(p, propAxis) - this.axisMin) / this.axisSpan;
        const disp = this.amplitude * env * Math.sin((V.TAU * s) / this.wavelength - phaseShift);
        m.points[j] = V.add(p, V.scale(dir, disp));
      }
    });
  }

  finish(): this {
    // Restore exactly to the original geometry.
    forEachCopied(this.mobject, this.startPoints, (m, start, i) => {
      if (m.points.length) m.points = start.map((p) => [...p]); // a Transform into a group empties it
    });
    this.finished = true;
    return this;
  }
}

/** Config for Blink. */
export interface BlinkConfig extends AnimationConfig {
  timeOn?: number;
  timeOff?: number;
  blinks?: number;
  hideAtEnd?: boolean;
}

/**
 * Blink: toggle the mobject's opacity on and off `blinks` times. Each cycle
 * lasts timeOn + timeOff; the mobject is visible during the first timeOn slice.
 */
export class Blink extends Animation {
  timeOn: number;
  timeOff: number;
  blinks: number;
  hideAtEnd: boolean;
  startOpacities: Array<{ fill: number; stroke: number; op: number }>;

  constructor(mobject: Mobject, config: BlinkConfig = {}) {
    numberOptions("Blink", config, "timeOn", "timeOff", "blinks");
    const timeOn = config.timeOn ?? 0.5;
    const timeOff = config.timeOff ?? 0.5;
    const blinks = config.blinks ?? 1;
    super(mobject, {
      runTime: config.runTime ?? (timeOn + timeOff) * blinks,
      rateFunc: config.rateFunc ?? rf.linear,
      ...config,
    });
    this.timeOn = timeOn;
    this.timeOff = timeOff;
    this.blinks = blinks;
    this.hideAtEnd = config.hideAtEnd ?? false;
    this.startOpacities = [];
  }

  /** Partial-movie cache-key salt: every option. */
  _hashExtra(): string {
    return JSON.stringify([this.timeOn, this.timeOff, this.blinks, this.hideAtEnd, functionFingerprint(this.rateFunc)]);
  }

  setup(): void {
    this.startOpacities = this.mobject.getFamily().map((m: any) => ({
      fill: m.fillOpacity ?? m.opacity ?? 1,
      stroke: m.strokeOpacity ?? m.opacity ?? 1,
      op: m.opacity ?? 1,
    }));
  }

  private _visibleAt(alpha: number): boolean {
    const period = this.timeOn + this.timeOff;
    const total = period * this.blinks;
    const t = alpha * total;
    const phase = t % period;
    return phase < this.timeOn;
  }

  interpolateMobject(alpha: number): void {
    const on = this._visibleAt(alpha);
    this.mobject.getFamily().forEach((m: any, i: number) => {
      const s = this.startOpacities[i];
      if (!s) return; // added since, by an animation at the same time (#375)
      const f = on ? 1 : 0;
      m.fillOpacity = s.fill * f;
      m.strokeOpacity = s.stroke * f;
      m.opacity = s.op * f;
    });
  }

  finish(): this {
    // Restore full visibility (unless hideAtEnd) at the end of the blink.
    this.mobject.getFamily().forEach((m: any, i: number) => {
      const s = this.startOpacities[i];
      if (!s) return; // added since, by an animation at the same time (#375)
      const f = this.hideAtEnd ? 0 : 1;
      m.fillOpacity = s.fill * f;
      m.strokeOpacity = s.stroke * f;
      m.opacity = s.op * f;
    });
    this.finished = true;
    return this;
  }
}

/** A path drawn about a fixed-in-frame (or fixed-orientation) mobject, or a part of one, is fixed the same way. */
function matchFixedFlags(path: any, mobject: any): any {
  if (mobject._fixedInFrame) path._fixedInFrame = true;
  if (mobject._fixedOrientation) path._fixedOrientation = true;
  fixWith(path, mobject);
  return path;
}

/** Config of {@link FlashAround} and {@link FlashUnder}. */
export interface FlashAroundConfig extends PassingFlashConfig {
  /** Gap between the mobject and the path (default 0.1). */
  buff?: number;
  /** Path colour (default YELLOW). */
  color?: any;
  /** Path stroke width (default 4). */
  strokeWidth?: number;
}

/**
 * FlashAround (ManimGL): a flash runs once around a rectangle drawn about
 * `mobject`. The rectangle is a temporary path (`.path`), added when the
 * animation starts and removed when it ends; the mobject itself is not
 * changed. `timeWidth` defaults to 1, as in ManimGL, so the whole outline is
 * lit mid-way. ManimGL's `taper_width` is not ported: the flash has one
 * stroke width along its length.
 */
export class FlashAround extends ShowPassingFlash {
  /** The temporary path the flash runs along. */
  path: any;

  constructor(mobject: Mobject, config: FlashAroundConfig = {}) {
    numberOptions("FlashAround", config, "buff", "strokeWidth");
    const { buff = 0.1, color = YELLOW, strokeWidth = 4, ...rest } = config;
    const path = matchFixedFlags(new.target.buildPath(mobject, buff, color, strokeWidth), mobject);
    super(path, { timeWidth: 1, ...rest, introducer: true });
    this.path = path;
  }

  /** The path for `mobject`: a surrounding rectangle here, an underline in {@link FlashUnder}. */
  static buildPath(mobject: Mobject, buff: number, color: any, strokeWidth: number): any {
    return new SurroundingRectangle(mobject, { buff, color, strokeWidth });
  }
}

/** FlashUnder (ManimGL): {@link FlashAround} along a line under the mobject. */
export class FlashUnder extends FlashAround {
  static buildPath(mobject: Mobject, buff: number, color: any, strokeWidth: number): any {
    return new Underline(mobject, { buff, color, strokeWidth });
  }
}

/**
 * ShowCreationThenFadeOut (ManimGL): draw the mobject, then fade it out, and
 * remove it from the scene at the end. A `Succession` of `Create` and
 * `FadeOut`, each with its own default run time (so 2 s in all unless
 * `runTime` is given, which the two share in proportion).
 */
export class ShowCreationThenFadeOut extends Succession {
  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    super([new Create(mobject), new FadeOut(mobject)], config);
  }
}

/**
 * ShowCreationThenDestruction (ManimGL): {@link ShowPassingFlash} with a
 * window twice as long as the path (`timeWidth: 2`), so the mobject is drawn
 * from its start, is whole mid-way, and is erased from its start. It is
 * removed from the scene at the end.
 */
export class ShowCreationThenDestruction extends ShowPassingFlash {
  constructor(vmobject: Mobject, config: PassingFlashConfig = {}) {
    super(vmobject, { timeWidth: 2, ...config });
  }
}

/**
 * The rectangle goes about the mobject as it is when the animation begins, also
 * in a Succession, and moves with it from then on, as with ManimGL's updater
 * (#163). As there it keeps its size and does not turn. It moves last in each
 * frame, after everything that can move the mobject.
 */
function staysAround(anim: Animation & { path: any }, mobject: Mobject, buff: number = 0.1): void {
  const { path } = anim;
  // Its points where the mobject was at `at`. A fade puts back the points that it found, so each frame counts from these.
  let at = mobject.getCenter(), from: number[][] | null = null;
  path.addUpdater(() => {
    from ??= path.points.map((p: number[]) => [...p]) as number[][];
    const by = mobject.getCenter().map((v, i) => v - at[i]);
    if (by.every(Number.isFinite)) path.points = from.map((p) => p.map((v, i) => v + by[i]));
  }, { stage: "after-placement", hashExtra: (print: any) => `about:${print.mobject(mobject)}` });
  setRetargetAfterHold(anim, () => {
    path.points = new SurroundingRectangle(mobject, { buff }).points.map((p) => [...p]);
    at = mobject.getCenter();
    from = null;
  }, { key: [mobject, "moves with it"] });
}

/** ShowPassingFlashAround (ManimGL): {@link FlashAround} with a short flash (`timeWidth` 0.1) on a thinner path (`strokeWidth` 2). The rectangle moves with the mobject. */
export class ShowPassingFlashAround extends FlashAround {
  constructor(mobject: Mobject, config: FlashAroundConfig = {}) {
    super(mobject, { timeWidth: 0.1, strokeWidth: 2, suspendMobjectUpdating: false, ...config });
    staysAround(this, mobject, config.buff);
  }
}

/** ShowCreationThenDestructionAround (ManimGL): {@link ShowCreationThenDestruction} of a rectangle about the mobject (`strokeWidth` 2), which moves with it. */
export class ShowCreationThenDestructionAround extends FlashAround {
  constructor(mobject: Mobject, config: FlashAroundConfig = {}) {
    super(mobject, { timeWidth: 2, strokeWidth: 2, suspendMobjectUpdating: false, ...config });
    staysAround(this, mobject, config.buff);
  }
}

/** Config of {@link ShowCreationThenFadeAround} and {@link CircleIndicate}: the path's look, and the animation options. */
export interface AroundConfig extends AnimationConfig {
  /** Gap between the mobject and the path (default 0.1; {@link CircleIndicate} 0.25). */
  buff?: number;
  /** Path colour (default YELLOW). */
  color?: any;
  /** Path stroke width (default 2; {@link CircleIndicate} 3). */
  strokeWidth?: number;
}

/** ShowCreationThenFadeAround (ManimGL): {@link ShowCreationThenFadeOut} of a rectangle about the mobject, which moves with it. The mobject itself is not changed. */
export class ShowCreationThenFadeAround extends ShowCreationThenFadeOut {
  /** The temporary rectangle. */
  path: any;

  constructor(mobject: Mobject, config: AroundConfig = {}) {
    numberOptions("ShowCreationThenFadeAround", config, "buff", "strokeWidth");
    const { buff = 0.1, color = YELLOW, strokeWidth = 2, ...rest } = config;
    const path = matchFixedFlags(new SurroundingRectangle(mobject, { buff, color, strokeWidth }), mobject);
    super(path, rest);
    this.path = path;
    for (const part of this.animations) part.suspendMobjectUpdating = rest.suspendMobjectUpdating ?? false;
    staysAround(this, mobject, buff);
  }
}

/** Config of {@link CircleIndicate}. */
export interface CircleIndicateConfig extends AroundConfig {
  /** The circle grows by this factor to its full size and back (default 1.2). */
  scaleFactor?: number;
}

/**
 * CircleIndicate (ManimGL): a circle about the mobject grows and appears, then
 * shrinks and disappears again. As in ManimGL the circle is as wide as the
 * mobject plus `buff` on each side, whatever the mobject's height.
 */
export class CircleIndicate extends Transform {
  /** The temporary circle that is animated. */
  path: any;

  constructor(mobject: Mobject, config: CircleIndicateConfig = {}) {
    numberOptions("CircleIndicate", config, "buff", "strokeWidth", "scaleFactor");
    const { buff = 0.25, color = YELLOW, strokeWidth = 3, scaleFactor = 1.2, ...rest } = config;
    const circle: any = matchFixedFlags(new Circle({ radius: mobject.getWidth() / 2 + buff, color, strokeWidth }), mobject);
    circle.moveTo(mobject.getCenter());
    const start: any = matchFixedFlags(circle.copy(), mobject);
    start.strokeWidth = 0;
    start.scale(1 / scaleFactor);
    super(start, circle, { rateFunc: rf.thereAndBack, ...rest, introducer: true, remover: true });
    this.path = start;
  }
}

/** WiggleOutThenIn: ManimGL's name for {@link Wiggle}. The same class. */
export const WiggleOutThenIn = Wiggle;

/**
 * TurnInsideOut (ManimGL): each outline changes places with itself, its points
 * in the opposite order, along an arc (`pathArc`, default a quarter turn). The
 * mobject turns inside out on the way and looks the same at the end.
 */
export class TurnInsideOut extends Transform {
  constructor(mobject: Mobject, config: AnimationConfig = {}) {
    const target = (): any => {
      const t: any = targetFrom(mobject);
      for (const m of t.getFamily()) m.reversePoints?.();
      return t;
    };
    super(mobject, target(), { pathArc: 90 * V.DEGREES, ...config });
    setRetargetAfterHold(this, () => { this.target = target(); });
  }
}

/** Config of {@link FlashyFadeIn}. */
export interface FlashyFadeInConfig extends AnimationConfig {
  /** Stroke width of the flash (default 2). */
  strokeWidth?: number;
  /** The fade starts after this fraction of the time, 0 to 1 (default 0). */
  fadeLag?: number;
  /** Length of the flash, as a fraction of each outline (default 1). */
  timeWidth?: number;
}

/**
 * FlashyFadeIn (ManimGL): the mobject fades in while a flash runs along its
 * outlines, then the flash is gone. As in ManimGL `rateFunc` (default smooth)
 * is that of the fade. ManimGL thins the flash towards its ends; here it has
 * one width, as in {@link FlashAround}.
 */
export class FlashyFadeIn extends AnimationGroup {
  /** The temporary copy, without fill, that the flash runs along. */
  outline: any;
  fadeLag: number;

  constructor(vmobject: Mobject, config: FlashyFadeInConfig = {}) {
    numberOptions("FlashyFadeIn", config, "strokeWidth", "fadeLag", "timeWidth");
    const { strokeWidth = 2, fadeLag = 0, timeWidth = 1, rateFunc: rate = rf.smooth, ...rest } = config;
    if (!(fadeLag >= 0 && fadeLag < 1)) throw new RangeError(`FlashyFadeIn: fadeLag must be at least 0 and less than 1 (got ${fadeLag})`);
    const outline: any = copyToShow(vmobject);
    for (const m of outline.getFamily()) {
      m.fillOpacity = 0;
      if (m.setStroke) { m.strokeWidth = strokeWidth; m.strokeOpacity = 1; }
    }
    super([
      new FadeIn(vmobject, { rateFunc: fadeLag > 0 ? rf.squishRateFunc(rate, fadeLag, 1) : rate }),
      new ShowPassingFlash(outline, { timeWidth, introducer: true }),
    ], rest);
    this.outline = outline;
    this.fadeLag = fadeLag;
  }

  /** Partial-movie cache-key salt: the lag is inside the rate function of the fade. */
  _hashExtra(print?: any): string {
    return `${super._hashExtra(print)};lag${this.fadeLag}`;
  }
}
