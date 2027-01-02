// Vector field mobjects: VectorField (base), ArrowVectorField and StreamLines.
// Ports of ManimCommunity manim/mobject/vector_field.py.
//
// A field function `func` maps a point [x, y, z] to a vector [vx, vy, vz]. The
// arrow field samples the function on a grid, drawing one arrow per sample,
// scaled and colored by magnitude. Stream lines integrate the field from seed
// points to trace flow paths.

import { Fingerprinter } from "../scene/fingerprint.ts";
import { VMobject, VGroup } from "./VMobject.ts";
import type { CopyOptions, Mobject } from "./Mobject.ts";
import * as V from "../core/math/vector.ts";
import { Arrow } from "./geometry.ts";
import { Vector } from "./vectors.ts";
import { Color, BLUE_E, GREEN, YELLOW, RED } from "../core/color.ts";
import { rangeArg } from "../core/number_arg.ts";
import { FRAME_WIDTH, FRAME_HEIGHT } from "../core/constants.ts";
import type { ColorLike, Vec3 } from "../core/types.ts";
import { Animation, Create } from "../animation/Animation.ts";
import { AnimationGroup } from "../animation/composition.ts";
import { ShowPassingFlash } from "../animation/indication_extra.ts";
import type { PassingFlashConfig } from "../animation/indication_extra.ts";
import { linear, easeOutSine } from "../animation/rate_functions.ts";

type FieldFunc = (point: any) => number[];

// Default magnitude color ramp (low -> high).
const DEFAULT_COLORS: ColorLike[] = [BLUE_E, GREEN, YELLOW, RED];

// Interpolate a color from a ramp based on a normalized value in [0, 1].
function colorFromRamp(colors: ColorLike[], alpha: number): Color {
  if (colors.length === 0) return Color.parse("#FFFFFF");
  if (colors.length === 1) return Color.parse(colors[0]);
  const a = Math.max(0, Math.min(1, alpha));
  const scaled = a * (colors.length - 1);
  const lo = Math.floor(scaled);
  const hi = Math.min(colors.length - 1, lo + 1);
  return Color.lerp(colors[lo], colors[hi], scaled - lo);
}

/**
 * Sample the solution of the autonomous system `dstate/dt = func(state)`
 * starting from `state0` (ManimGL's `ode_solution_points`). Returns the state
 * at t = 0, dt, 2dt, ... for every t < `time`, so the first entry is a copy
 * of `state0` and there are ceil(time / dt) entries.
 *
 * The state may have any length (a 3D point, or a longer phase-space vector).
 * Integration is fixed-step 4th-order Runge-Kutta with step `dt`; ManimGL
 * uses SciPy's adaptive RK45, so results agree to the solver's accuracy, not
 * bit for bit. A pure function: the same inputs give the same points.
 */
export function odeSolutionPoints(
  func: (state: number[]) => number[],
  state0: number[],
  time: number,
  dt = 0.01,
): number[][] {
  if (!(dt > 0) || !Number.isFinite(dt)) throw new RangeError(`odeSolutionPoints: dt must be a positive number, got ${dt}`);
  if (!Number.isFinite(time)) throw new RangeError(`odeSolutionPoints: time must be finite, got ${time}`);
  const count = Math.max(0, Math.ceil(time / dt - 1e-9));
  const n = state0.length;
  const axpy = (y: number[], k: number[], h: number): number[] => {
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = y[i] + h * (k[i] ?? 0);
    return out;
  };
  const out: number[][] = [];
  let y = state0.slice();
  for (let step = 0; step < count; step++) {
    out.push(y.slice());
    const k1 = func(y);
    const k2 = func(axpy(y, k1, dt / 2));
    const k3 = func(axpy(y, k2, dt / 2));
    const k4 = func(axpy(y, k3, dt));
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      next[i] = y[i] + (dt / 6) * ((k1[i] ?? 0) + 2 * (k2[i] ?? 0) + 2 * (k3[i] ?? 0) + (k4[i] ?? 0));
    }
    y = next;
  }
  return out;
}

export interface VectorFieldConfig {
  colorScheme?: (point: number[]) => number; // maps point -> scalar to color by
  minColorScheme?: number;
  maxColorScheme?: number;
  colors?: ColorLike[];
  /** One color for the whole field, in place of `colors` (CE `color`). */
  color?: ColorLike;
  [key: string]: any;
}

export class VectorField extends VGroup {
  func: FieldFunc;
  colors: ColorLike[];
  minColorScheme: number;
  maxColorScheme: number;
  colorScheme: (point: number[]) => number;
  private _movement: ((mob: Mobject, dt: number) => void) | null = null;

  constructor(funcXY: FieldFunc, config: VectorFieldConfig = {}) {
    super();
    // Normalize the field function to always accept/return a 3-vector.
    this.func = (point: any): Vec3 => {
      const p = point as number[];
      const out = funcXY([p[0], p[1] ?? 0, p[2] ?? 0]);
      return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0];
    };
    Object.assign(this.func, { hashExtra: (print: Pick<Fingerprinter, "value">) => print.value(funcXY, "func") });
    this.colors = config.colors ?? (config.color != null ? [config.color] : DEFAULT_COLORS);
    // By default color by vector magnitude at a point.
    this.colorScheme = config.colorScheme ?? ((p: number[]) => V.length(this.func(p)));
    this.minColorScheme = config.minColorScheme ?? 0;
    this.maxColorScheme = config.maxColorScheme ?? 2;
  }

  // Normalize a scalar value into [0, 1] across the color scheme range.
  protected normalizeScalar(value: number): number {
    const lo = this.minColorScheme;
    const hi = this.maxColorScheme;
    if (hi === lo) return 0;
    return (value - lo) / (hi - lo);
  }

  colorForPoint(point: number[]): Color {
    return colorFromRamp(this.colors, this.normalizeScalar(this.colorScheme(point)));
  }

  // Build a single colored arrow representing the field at `point`.
  getVector(point: number[]): Vector {
    const p: Vec3 = [point[0], point[1] ?? 0, point[2] ?? 0];
    const v = this.func(p);
    const color = this.colorForPoint(p).toHex();
    const vec = new Vector(v, { color, strokeColor: color });
    vec.shift(V.sub(p, vec.getStart()));
    return vec;
  }

  /** CE `shift_func`: `func` moved by `shiftVector`. */
  static shiftFunc(func: FieldFunc, shiftVector: number[]): FieldFunc {
    return (p: number[]) => func(V.sub(p, shiftVector));
  }

  /** CE `scale_func`: `func` of `scalar` times the point, so 2 makes the field half as large. */
  static scaleFunc(func: FieldFunc, scalar: number): FieldFunc {
    return (p: number[]) => func(V.scale(p, scalar));
  }

  /** CE `fit_to_coordinate_system`: every point of the field is read as coordinates of `coordinateSystem`, and goes there. */
  fitToCoordinateSystem(coordinateSystem: Pick<FieldCoordinateSystem, "coordsToPoint">): this {
    return this.applyFunction((p) => coordinateSystem.coordsToPoint(p[0], p[1], p[2]));
  }

  /**
   * CE `nudge`: move `mob` along the field for `dt` seconds, in `substeps` steps of Runge-Kutta. With `pointwise`
   * each of its points flows, so that its shape changes. Where the field has no finite value nothing moves.
   */
  nudge(mob: Mobject, dt = 1, substeps = 1, pointwise = false): this {
    if (!Number.isFinite(dt)) throw new RangeError(`nudge(): dt must be a finite number, got ${dt}`);
    if (!Number.isInteger(substeps) || substeps < 1) throw new RangeError(`nudge(): substeps must be a whole number from 1, got ${substeps}`);
    const size = dt / substeps;
    const step = (p: number[]): number[] => {
      const k1 = this.func(p), k2 = this.func(V.add(p, V.scale(k1, size / 2))), k3 = this.func(V.add(p, V.scale(k2, size / 2))), k4 = this.func(V.add(p, V.scale(k3, size)));
      const by = p.map((_, i) => (size / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
      return by.every(Number.isFinite) ? by : [0, 0, 0];
    };
    for (let i = 0; i < substeps; i++) {
      if (pointwise) mob.applyFunction((p) => V.add(p, step(p)));
      else mob.shift(step(mob.getCenter()));
    }
    return this;
  }

  /** CE `nudge_submobjects`: {@link nudge} each arrow or line of the field along the field. */
  nudgeSubmobjects(dt = 1, substeps = 1, pointwise = false): this {
    for (const mob of [...this.submobjects]) this.nudge(mob, dt, substeps, pointwise);
    return this;
  }

  /**
   * CE `get_nudge_updater`: an updater that moves the mobject it is added to along this field.
   * `dot.addUpdater(field.getNudgeUpdater())`. The place depends on every earlier frame.
   */
  getNudgeUpdater(speed = 1, pointwise = false): (mob: Mobject, dt: number) => void {
    return Object.assign((mob: Mobject, dt: number) => { this.nudge(mob, dt * speed, 1, pointwise); }, {
      hashExtra: (print: Pick<Fingerprinter, "value"> = new Fingerprinter()) => `nudge:${speed}:${pointwise}:${print.value(this.func, "func")}`,
    });
  }

  /** CE `start_submobject_movement`: the arrows or lines move along the field from now on, `speed` times as fast. */
  startSubmobjectMovement(speed = 1, pointwise = false): this {
    this.stopSubmobjectMovement();
    const nudge = this.getNudgeUpdater(speed, pointwise) as ReturnType<VectorField["getNudgeUpdater"]> & { hashExtra: () => string };
    this._movement = Object.assign((m: Mobject, dt: number) => { for (const mob of [...m.submobjects]) nudge(mob, dt); }, { hashExtra: nudge.hashExtra });
    return this.addUpdater(this._movement);
  }

  /** CE `stop_submobject_movement`. */
  stopSubmobjectMovement(): this {
    if (this._movement) this.removeUpdater(this._movement);
    this._movement = null;
    return this;
  }
}

export interface ArrowVectorFieldConfig extends VectorFieldConfig {
  xRange?: number[];
  yRange?: number[];
  /** Arrows in depth too (CE `z_range`). Default one layer at z = 0. */
  zRange?: number[];
  step?: number;
  lengthFunc?: (norm: number) => number;
  minColor?: ColorLike;
  maxColor?: ColorLike;
  strokeWidth?: number;
  vectorConfig?: Record<string, any>;
  [key: string]: any;
}

// Saturating length function: long vectors are compressed so the field stays
// readable. Mirrors manim's default (arctan-based scaling).
function defaultLengthFunc(norm: number): number {
  return 0.45 * Math.sqrt(2) * (2 / Math.PI) * Math.atan(norm);
}

export class ArrowVectorField extends VectorField {
  xRange: number[];
  yRange: number[];
  zRange: number[];
  step: number;
  lengthFunc: (norm: number) => number;

  constructor(func: FieldFunc, config: ArrowVectorFieldConfig = {}) {
    // Merge minColor/maxColor into a color ramp if provided.
    let colors = config.colors;
    if (!colors && (config.minColor || config.maxColor)) {
      colors = [config.minColor ?? BLUE_E, config.maxColor ?? RED];
    }
    super(func, { ...config, colors });

    this.step = config.step ?? 0.5;
    this.xRange = config.xRange ?? [-3, 3, this.step];
    this.yRange = config.yRange ?? [-3, 3, this.step];
    // Ensure a step component in each range.
    if (this.xRange[2] == null) this.xRange = [this.xRange[0], this.xRange[1], this.step];
    if (this.yRange[2] == null) this.yRange = [this.yRange[0], this.yRange[1], this.step];
    rangeArg("ArrowVectorField: xRange", this.xRange);
    rangeArg("ArrowVectorField: yRange", this.yRange);
    this.zRange = config.zRange ?? [0, 0];
    if (this.zRange[2] == null) this.zRange = [this.zRange[0], this.zRange[1], this.step];
    rangeArg("ArrowVectorField: zRange", this.zRange);
    this.lengthFunc = config.lengthFunc ?? defaultLengthFunc;

    this._buildArrows(config);
  }

  private _buildArrows(config: ArrowVectorFieldConfig): void {
    const [x0, x1, dx] = this.xRange;
    const [y0, y1, dy] = this.yRange;
    const [z0, z1, dz] = this.zRange;
    const eps = 1e-9;
    for (let x = x0; x <= x1 + eps; x += dx) {
      for (let y = y0; y <= y1 + eps; y += dy) {
        for (let z = z0; z <= z1 + eps; z += dz) this.add(this._arrowAt([x, y, z], config));
      }
    }
  }

  /** Build the arrow for one grid point from the field's current function. */
  protected _arrowAt(point: Vec3, config: ArrowVectorFieldConfig): Arrow {
    const eps = 1e-9;
    const [x, y, z] = point;
    const v = this.func(point);
    const norm = V.length(v);
    const color = this.colorForPoint(point).toHex();

    // Scale the drawn vector length via the saturating length function.
    let drawn: Vec3;
    if (norm < eps) {
      drawn = [0, 0, 0];
    } else {
      const targetLen = this.lengthFunc(norm);
      drawn = V.scale(V.normalize(v), targetLen);
    }
    const end: Vec3 = [x + drawn[0], y + drawn[1], z + drawn[2]];

    const arrow = new Arrow(point, end, {
      color,
      strokeColor: color,
      buff: 0,
      strokeWidth: config.strokeWidth ?? 2,
      tipLength: Math.min(0.2, this.step * 0.4),
      ...(config.vectorConfig ?? {}),
    });
    (arrow as any).fieldPoint = point;
    (arrow as any).fieldVector = v;
    return arrow;
  }
}

/** A clock for `TimeVaryingVectorField`'s `time` option: a `ValueTracker` (anything with `getValue()`) or a function. */
export type FieldClock = { getValue(): number } | (() => number);

export interface TimeVaryingVectorFieldConfig extends ArrowVectorFieldConfig {
  /**
   * Where the field's time comes from.
   *
   * Omitted (default, as ManimGL): the field keeps its own `time`, starting at
   * 0 and advanced by an updater that adds each frame's `dt`. Drop-in for
   * ported code, but the state depends on every earlier frame, so seeking
   * replays from the start.
   *
   * A `ValueTracker` or a `() => number`: the field is a pure function of
   * that clock. Each frame it reads the clock and draws the field at that
   * time, whatever happened before, so it is seek-safe if the clock is.
   */
  time?: FieldClock;
}

/**
 * An arrow field whose function also takes a time: `func(point, time)`
 * (ManimGL's `TimeVaryingVectorField`). The arrows are redrawn in place when
 * the time changes; each arrow keeps its place in `submobjects`.
 */
export class TimeVaryingVectorField extends ArrowVectorField {
  /** The field function, `(point, time) => vector`. */
  timeFunc: (point: number[], time: number) => number[];
  /** True when the field reads a clock passed as `time` (the pure, seek-safe mode). */
  readonly usesClock: boolean;
  private _clock: { t: number };
  private _source: (() => number) | null;
  private _clockSource: unknown;
  private _arrowConfig: ArrowVectorFieldConfig;

  constructor(timeFunc: (point: number[], time: number) => number[], config: TimeVaryingVectorFieldConfig = {}) {
    if (typeof timeFunc !== "function") throw new TypeError("TimeVaryingVectorField: expected a function (point, time) => vector");
    const { time: source, ...arrowConfig } = config;
    let read: (() => number) | null = null;
    if (source !== undefined && source !== null) {
      if (typeof source === "function") read = source;
      else if (typeof (source as any).getValue === "function") read = () => (source as { getValue(): number }).getValue();
      else throw new TypeError("TimeVaryingVectorField: `time` must be a ValueTracker (an object with getValue()) or a function returning a number");
    }
    // The arrows are built inside super(), before `this` exists, so the time
    // the field function reads lives in a holder created first.
    const clock = { t: read ? finiteTime(read()) : 0 };
    super((p: number[]) => timeFunc(p, clock.t), arrowConfig);
    this.timeFunc = timeFunc;
    this._clock = clock;
    this._source = read;
    this._clockSource = source;
    this._arrowConfig = arrowConfig;
    this.usesClock = read !== null;
    this._installTimeUpdater();
  }

  private _installTimeUpdater(index?: number): void {
    const read = this._source;
    // Pure mode: the drawn state is a function of the clock alone.
    // ManimGL mode: accumulate dt; hashExtra keeps a cached hold from being
    // reused for a different accumulated time.
    const fn = read
      ? () => { this.setTime(read()); }
      : (_m: any, dt: number) => { this.incrementTime(dt); };
    timeUpdaters.add(fn);
    this.addUpdater(fn, {
      // The field's function and a function as clock are read by their own `hashExtra`; without one a hold is drawn every time.
      hashExtra: (print: Pick<Fingerprinter, "mobject" | "value"> = new Fingerprinter()) =>
        `tvvf:${read ? `${read()}:${print.value(this._clockSource, "time")}` : this._clock.t}:${print.value(this.timeFunc, "timeFunc")}:${print.value(this._arrowConfig)}`,
      index,
    });
  }

  /**
   * A copy has its own time (starting at this field's current time) and its
   * own time updater. Other updaters are copied only with `keepUpdaters`, as
   * for any mobject.
   */
  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    // A kept time updater would drive the original: replace it in place.
    const at = c.updaters.findIndex((fn) => timeUpdaters.has(fn));
    if (at >= 0) c.updaters.splice(at, 1);
    const clock = { t: this._clock.t };
    const timeFunc = this.timeFunc;
    c._clock = clock;
    c.func = (point: any): Vec3 => {
      const out = timeFunc([point[0], point[1] ?? 0, point[2] ?? 0], clock.t);
      return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0];
    };
    // The default colour scheme reads the field function; point it at the copy's.
    if (this._arrowConfig.colorScheme === undefined) c.colorScheme = (p: number[]) => V.length(c.func(p));
    c._installTimeUpdater(at >= 0 ? at : undefined);
    return c;
  }

  /** The time the arrows are currently drawn at. */
  get time(): number { return this._clock.t; }
  set time(t: number) { this.setTime(t); }

  /** Draw the field at time `t`. In clock mode the next frame reads the clock again. */
  setTime(t: number): this {
    const next = finiteTime(t);
    if (next === this._clock.t) return this;
    this._clock.t = next;
    return this.updateVectors();
  }

  /** Advance the field's time by `dt` (ManimGL's `increment_time`). */
  incrementTime(dt: number): this {
    return this.setTime(this._clock.t + dt);
  }

  /** Redraw every arrow from the field function at the current time. */
  updateVectors(): this {
    for (const arrow of this.submobjects as any[]) {
      const point = arrow.fieldPoint as Vec3 | undefined;
      if (!point) continue;
      arrow.become(this._arrowAt(point, this._arrowConfig));
    }
    return this;
  }
}

/** The updaters TimeVaryingVectorField installs itself. */
const timeUpdaters = new WeakSet<object>();

function finiteTime(t: unknown): number {
  if (typeof t !== "number" || !Number.isFinite(t)) throw new TypeError(`TimeVaryingVectorField: time must be a finite number (got ${String(t)})`);
  return t;
}

export interface StreamLinesConfig extends VectorFieldConfig {
  xRange?: number[];
  yRange?: number[];
  step?: number;
  strokeWidth?: number;
  maxAnchorsPerLine?: number;
  dt?: number;
  virtualTime?: number;
  nRepeats?: number;
  noisePad?: number;
  /**
   * How each line is integrated. `"rk4"` (the default) is ecmanim's own
   * 4th-order Runge-Kutta over `xRange` / `yRange`. `"euler"` reproduces Manim
   * CE's `StreamLines`: start points on the grid with seeded noise, forward
   * Euler steps of `dt`, a line stops when it leaves the box padded by
   * `padding`, and the kept points are joined with a smooth curve.
   */
  integrator?: "rk4" | "euler" | (string & {});
  /** Euler only. CE `noise_factor`: size of the random offset of each start point. Default `yRange[2] / 2`. */
  noiseFactor?: number;
  /** Euler only. CE `padding`: how far outside the ranges a line may run before it stops. Default 3. */
  padding?: number;
  /** Euler only. CE `z_range`: start points in depth too. Default one layer at z = 0. */
  zRange?: number[];
  /** Euler only. CE `three_dimensions`: use `yRange` as the z range when `zRange` is not given. */
  threeDimensions?: boolean;
  [key: string]: any;
}

export class StreamLines extends VectorField {
  xRange: number[];
  yRange: number[];
  step: number;
  declare strokeWidth: number;
  maxAnchorsPerLine: number;
  dt: number;
  virtualTime: number;
  nRepeats: number;
  streamLines: VMobject[];
  /** `"rk4"` (default) or `"euler"` (Manim CE's stepping). Set at construction. */
  integrator: string;
  /** Euler only: CE `noise_factor`. */
  noiseFactor?: number;
  /** Euler only: CE `padding`. */
  padding?: number;
  /** Euler only: CE `z_range` as `[min, max, step]`. */
  zRange?: number[];

  constructor(func: FieldFunc, config: StreamLinesConfig = {}) {
    super(func, config);

    this.step = config.step ?? 0.5;
    this.integrator = config.integrator ?? "rk4";
    if (this.integrator !== "rk4" && this.integrator !== "euler") {
      throw new RangeError(`StreamLines: integrator must be "rk4" or "euler", got ${JSON.stringify(config.integrator)}`);
    }
    if (this.integrator === "euler") {
      // CE defaults: the frame, rounded outwards to whole units.
      this.xRange = (config.xRange ?? [Math.floor(-FRAME_WIDTH / 2), Math.ceil(FRAME_WIDTH / 2)]).slice();
      this.yRange = (config.yRange ?? [Math.floor(-FRAME_HEIGHT / 2), Math.ceil(FRAME_HEIGHT / 2)]).slice();
      if (this.xRange[2] == null) this.xRange[2] = this.step;
      if (this.yRange[2] == null) this.yRange[2] = this.step;
      this.zRange = config.zRange ? config.zRange.slice() : config.threeDimensions ? this.yRange.slice() : [0, 0];
      if (this.zRange[2] == null) this.zRange[2] = this.step;
      for (const [name, r] of [["xRange", this.xRange], ["yRange", this.yRange], ["zRange", this.zRange]] as const) {
        if (!(r[2] > 0) || !Number.isFinite(r[0]) || !Number.isFinite(r[1])) {
          throw new RangeError(`StreamLines: ${name} must be [min, max, step > 0], got ${JSON.stringify(r)}`);
        }
      }
      this.strokeWidth = config.strokeWidth ?? 1;
      this.maxAnchorsPerLine = config.maxAnchorsPerLine ?? 100;
      this.dt = config.dt ?? 0.05;
      this.virtualTime = config.virtualTime ?? 3;
      this.nRepeats = config.nRepeats ?? 1;
      this.noiseFactor = config.noiseFactor ?? this.yRange[2] / 2;
      this.padding = config.padding ?? 3;
      this.streamLines = [];
      this._buildLinesEuler();
      return;
    }
    this.xRange = config.xRange ?? [-3, 3, this.step];
    this.yRange = config.yRange ?? [-3, 3, this.step];
    if (this.xRange[2] == null) this.xRange = [this.xRange[0], this.xRange[1], this.step];
    if (this.yRange[2] == null) this.yRange = [this.yRange[0], this.yRange[1], this.step];
    rangeArg("StreamLines: xRange", this.xRange);
    rangeArg("StreamLines: yRange", this.yRange);
    this.strokeWidth = config.strokeWidth ?? 1;
    this.maxAnchorsPerLine = config.maxAnchorsPerLine ?? 100;
    this.dt = config.dt ?? 0.05;
    this.virtualTime = config.virtualTime ?? 3;
    this.nRepeats = config.nRepeats ?? 1;
    this.streamLines = [];

    this._buildLines();
  }

  // Integrate the field with 4th-order Runge-Kutta to advance a point.
  private _rk4Step(p: Vec3, dt: number): Vec3 {
    const f = (q: Vec3): Vec3 => this.func(q) as Vec3;
    const k1 = f(p);
    const k2 = f(V.add(p, V.scale(k1, dt / 2)) as Vec3);
    const k3 = f(V.add(p, V.scale(k2, dt / 2)) as Vec3);
    const k4 = f(V.add(p, V.scale(k3, dt)) as Vec3);
    const incr = V.scale(
      [
        k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0],
        k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1],
        k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2],
      ],
      dt / 6,
    );
    return V.add(p, incr) as Vec3;
  }

  private _buildLines(): void {
    const [x0, x1, dx] = this.xRange;
    const [y0, y1, dy] = this.yRange;
    const eps = 1e-9;
    const nSteps = Math.max(1, Math.floor(this.virtualTime / this.dt));

    for (let rep = 0; rep < this.nRepeats; rep++) {
      for (let x = x0; x <= x1 + eps; x += dx) {
        for (let y = y0; y <= y1 + eps; y += dy) {
          const anchors: Vec3[] = [];
          let p: Vec3 = [x, y, 0];
          anchors.push(V.clone(p));

          for (let s = 0; s < nSteps && anchors.length < this.maxAnchorsPerLine; s++) {
            const next = this._rk4Step(p, this.dt);
            if (!Number.isFinite(next[0]) || !Number.isFinite(next[1]) || !Number.isFinite(next[2])) {
              break;
            }
            // Stop if the point escapes far past the domain.
            if (next[0] < x0 - 5 || next[0] > x1 + 5 || next[1] < y0 - 5 || next[1] > y1 + 5) {
              anchors.push(V.clone(next));
              break;
            }
            p = next;
            anchors.push(V.clone(p));
          }

          if (anchors.length < 2) continue;

          const line = new VMobject({ strokeWidth: this.strokeWidth });
          line.setPointsAsCorners(anchors);
          line.fillOpacity = 0;
          this._colorLineByLength(line, anchors);
          (line as any).seedPoint = [x, y, 0];
          // CE: line.duration = max_steps * dt, max_steps = ceil(virtual_time / dt) + 1.
          (line as any).duration = (Math.ceil(this.virtualTime / this.dt) + 1) * this.dt;
          this.streamLines.push(line);
          this.add(line);
        }
      }
    }
  }

  /**
   * Manim CE's construction (`vector_field.py`, `StreamLines.__init__`):
   * start points on the grid `arange(min, max + step, step)` per axis, each
   * moved by `noiseFactor * (random - 0.5)` per coordinate from NumPy's
   * generator seeded with 0; forward Euler steps `p + dt * func(p)` for at
   * most `ceil(virtualTime / dt) + 1` steps, stopping before the first point
   * outside the ranges grown by `padding`; every k-th point kept so that at
   * most about `maxAnchorsPerLine` remain; a smooth curve through those.
   */
  private _buildLinesEuler(): void {
    const noise = this.noiseFactor!;
    const padding = this.padding!;
    const dt = this.dt;
    // CE grows each range's upper end by one step, then samples it half-open.
    const ranges = [this.xRange, this.yRange, this.zRange!].map(([lo, hi, st]) => [lo, hi + st, st]);
    const [xs, ys, zs] = ranges.map(([lo, hi, st]) => {
      const n = Math.max(0, Math.ceil((hi - lo) / st));
      return Array.from({ length: n }, (_, i) => lo + i * st);
    });
    const outsideBox = (p: Vec3): boolean =>
      p[0] < ranges[0][0] - padding || p[0] > ranges[0][1] + padding - ranges[0][2] ||
      p[1] < ranges[1][0] - padding || p[1] > ranges[1][1] + padding - ranges[1][2] ||
      p[2] < ranges[2][0] - padding || p[2] > ranges[2][1] + padding - ranges[2][2];
    const halfNoise = noise / 2;
    const random = numpyRandom(0);
    const maxSteps = Math.ceil(this.virtualTime / dt) + 1;

    for (let rep = 0; rep < this.nRepeats; rep++) {
      for (const x of xs) {
        for (const y of ys) {
          for (const z of zs) {
            const start: Vec3 = [
              x - halfNoise + noise * random(),
              y - halfNoise + noise * random(),
              z - halfNoise + noise * random(),
            ];
            const points: Vec3[] = [start];
            for (let s = 0; s < maxSteps; s++) {
              const last = points[points.length - 1];
              const v = this.func(last);
              const next: Vec3 = [last[0] + dt * v[0], last[1] + dt * v[1], last[2] + dt * v[2]];
              // A non-finite point compares false with every bound; stop there too.
              if (outsideBox(next) || !Number.isFinite(next[0] + next[1] + next[2])) break;
              points.push(next);
            }
            const every = Math.max(1, Math.trunc(points.length / this.maxAnchorsPerLine));
            const anchors = points.filter((_, i) => i % every === 0);

            const line = new VMobject({ strokeWidth: this.strokeWidth });
            line.setPointsSmoothly(anchors);
            line.fillOpacity = 0;
            this._colorLineByLength(line, anchors);
            (line as any).seedPoint = [x, y, z];
            (line as any).duration = maxSteps * dt;
            this.streamLines.push(line);
            this.add(line);
          }
        }
      }
    }
  }

  // Color the polyline: use the average field magnitude along its anchors so
  // each line reads as a single magnitude-mapped hue (finite, stable).
  private _colorLineByLength(line: VMobject, anchors: Vec3[]): void {
    let total = 0;
    for (const a of anchors) total += V.length(this.func(a));
    const avg = anchors.length ? total / anchors.length : 0;
    const color = colorFromRamp(this.colors, this.normalizeScalar(avg));
    line.strokeColor = color;
    (line as any).color = color;
  }

  getLines(): VMobject[] {
    return this.streamLines;
  }

  // --- animations (CE vector_field.py StreamLines.create/start_animation/end_animation) ---

  /** True while startAnimation()'s flow updater is installed. */
  private _flow: {
    updater: (m: any, dt: number) => void;
    speed: number;
    timeWidth: number;
    elapsed: number;
    t0: Map<VMobject, number>;
  } | null = null;
  /** Public CE attribute names (`flow_animation`, `flow_speed`, `time_width`). */
  flowSpeed = 1;
  timeWidth = 0.3;

  /**
   * CE `StreamLines.create(lag_ratio, run_time)`: an AnimationGroup of one
   * Create per line, in a (seeded, hence deterministic) random order.
   * `runTime` defaults to `virtualTime` and may be a function of it;
   * `lagRatio` defaults to runTime / 2 / number-of-lines.
   */
  create(config: { lagRatio?: number; runTime?: number | ((virtualTime: number) => number); [k: string]: any } = {}): AnimationGroup {
    const { lagRatio: lagIn, runTime: rtIn, ...rest } = config;
    const rt = rtIn ?? this.virtualTime;
    const runTime = Number(typeof rt === "function" ? rt(this.virtualTime) : rt);
    const lagRatio = lagIn ?? runTime / 2 / Math.max(1, this.submobjects.length);
    const anims = this.streamLines.map((line) => new Create(line, { ...rest, runTime }));
    const rand = mulberry32(0);
    for (let i = anims.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [anims[i], anims[j]] = [anims[j], anims[i]];
    }
    return new AnimationGroup(anims, { lagRatio });
  }

  /** Line flow clock: CE `line.time`, in closed form of the elapsed flow time. */
  private _lineTime(t0: number, elapsed: number, speed: number): number {
    const t = t0 + elapsed * speed;
    return t >= this.virtualTime ? ((t % this.virtualTime) + this.virtualTime) % this.virtualTime : t;
  }

  /**
   * CE `StreamLines.start_animation(warm_up, flow_speed, time_width, rate_func,
   * line_animation_class)`: installs an updater that makes the lines flow
   * continuously (each line runs a ShowPassingFlash-style window along itself,
   * wrapping every `virtualTime`). Start offsets come from a seeded generator
   * and each line's phase is a closed-form function of the accumulated
   * updater time, so playback is deterministic and identical however it is
   * stepped or re-played.
   */
  startAnimation(config: {
    warmUp?: boolean; warm_up?: boolean;
    flowSpeed?: number; flow_speed?: number;
    timeWidth?: number; time_width?: number;
    rateFunc?: (t: number) => number; rate_func?: (t: number) => number;
    lineAnimationClass?: new (m: any, c?: any) => any; line_animation_class?: new (m: any, c?: any) => any;
    [k: string]: any;
  } = {}): this {
    const {
      warmUp: w1, warm_up: w2, flowSpeed: f1, flow_speed: f2, timeWidth: t1, time_width: t2,
      rateFunc: r1, rate_func: r2, lineAnimationClass: c1, line_animation_class: c2, ...kwargs
    } = config;
    const warmUp = w1 ?? w2 ?? true;
    const flowSpeed = f1 ?? f2 ?? 1;
    const timeWidth = t1 ?? t2 ?? 0.3;
    const rateFunc = r1 ?? r2 ?? linear;
    const LineAnim = c1 ?? c2 ?? ShowPassingFlash;
    if (this._flow) this.removeUpdater(this._flow.updater);

    const rand = mulberry32(0);
    const t0 = new Map<VMobject, number>();
    for (const line of this.streamLines as any[]) {
      const runTime = line.duration / flowSpeed;
      const anim = new LineAnim(line, { ...kwargs, runTime, rateFunc, timeWidth });
      line.anim = anim;
      anim.begin();
      const start = rand() * this.virtualTime * (warmUp ? -1 : 1);
      t0.set(line, start);
      line.time = start;
      this._applyFlow(line);
    }
    const flow = {
      speed: flowSpeed, timeWidth, elapsed: 0, t0,
      updater: (_m: any, dt: number) => {
        flow.elapsed += dt;
        for (const line of this.streamLines as any[]) {
          line.time = this._lineTime(flow.t0.get(line)!, flow.elapsed, flow.speed);
          this._applyFlow(line);
        }
      },
    };
    this._flow = flow;
    this.addUpdater(flow.updater, {
      // Each line's animation holds the whole line; on screen is only the part that flows.
      hashExtra: (print: Pick<Fingerprinter, "mobject" | "value"> = new Fingerprinter()) =>
        `${flow.elapsed}:${flow.speed}:${this.virtualTime}:${print.value((this.streamLines as any[]).map((line) => [flow.t0.get(line), line.duration, line.anim]))}`,
    });
    this.flowSpeed = flowSpeed;
    this.timeWidth = timeWidth;
    return this;
  }

  /** CE: `line.anim.interpolate(clip(line.time / line.anim.run_time, 0, 1))`. */
  private _applyFlow(line: any): void {
    line.anim.interpolate(Math.min(1, Math.max(0, line.time / line.anim.runTime)));
  }

  /**
   * CE `StreamLines.end_animation()`: stops the flow updater and returns an
   * animation that finishes each line's current flash cycle (or waits out its
   * warm-up) and then draws the whole line with an ease-out-sine Create, so
   * the stream lines end up fully displayed without a visible cut. Throws if
   * startAnimation() has not been called. The settle is a closed-form function
   * of the animation's progress (CE accumulates a fixed 1/frame_rate per
   * frame; at constant frame rate the two agree).
   */
  endAnimation(): AnimationGroup {
    const flow = this._flow;
    if (!flow) throw new Error("You have to start the animation before fading it out.");
    const speed = flow.speed;
    const maxRunTime = this.virtualTime / speed;
    // creation_run_time makes the Create start at the speed of the flash.
    const creationStartingSpeed = easeOutSine(0.001) * 1000;
    const creationRunTime = (maxRunTime / (1 + flow.timeWidth)) * creationStartingSpeed;
    this.removeUpdater(flow.updater);
    this._flow = null;
    const anims = (this.streamLines as any[]).map((line) => {
      const pre = line.time <= 0 ? -line.time / speed : maxRunTime - line.time / speed;
      return new StreamLineSettle(line, { time0: line.time, speed, pre, creationRunTime });
    });
    return new AnimationGroup(anims);
  }
}

/** Config of {@link AnimatedStreamLines}. */
export interface AnimatedStreamLinesConfig {
  /** Each line waits a random time from 0 to this many seconds before its first run (default 4). */
  lagRange?: number;
  /** How many times faster than the field the lines flow (default 1). */
  rateMultiple?: number;
  /** Options of the `ShowPassingFlash` of each line. Default `{ rateFunc: linear, timeWidth: 1 }`. */
  lineAnimConfig?: PassingFlashConfig;
}

interface Flowing { anim: ShowPassingFlash; phase: number }

/** The updaters AnimatedStreamLines installs itself. */
const flowUpdaters = new WeakSet<object>();

/**
 * AnimatedStreamLines (ManimGL): the lines of a `StreamLines`, each with a
 * flash that runs along it again and again for as long as this is in the scene.
 * Add this, not the `StreamLines`: it shows the same line objects. The waits
 * come from a seeded generator, so every run gives the same picture.
 */
export class AnimatedStreamLines extends VGroup {
  /** The `StreamLines` the lines are from. */
  streamLines: StreamLines;
  lagRange: number;
  rateMultiple: number;
  /** Seconds this has been flowing. */
  elapsed: number;
  private _lineAnimConfig: PassingFlashConfig;
  private _flowing: Flowing[];

  constructor(streamLines: StreamLines, config: AnimatedStreamLinesConfig = {}) {
    const { lagRange = 4, rateMultiple = 1, lineAnimConfig = {} } = config;
    if (!(lagRange >= 0) || !Number.isFinite(lagRange)) throw new RangeError(`AnimatedStreamLines: lagRange must be 0 or more, got ${lagRange}`);
    if (!(rateMultiple > 0) || !Number.isFinite(rateMultiple)) throw new RangeError(`AnimatedStreamLines: rateMultiple must be more than 0, got ${rateMultiple}`);
    super(...streamLines.getLines());
    this.streamLines = streamLines;
    this.lagRange = lagRange;
    this.rateMultiple = rateMultiple;
    this.elapsed = 0;
    this._lineAnimConfig = { rateFunc: linear, timeWidth: 1, ...lineAnimConfig };
    const rand = mulberry32(0);
    this._flowing = [];
    this._flow(streamLines.getLines().map(() => -lagRange * rand()));
  }

  /** Give each line its flash, and add the updater. */
  private _flow(phases: number[], index?: number): void {
    const runTime = this.streamLines.virtualTime / this.rateMultiple;
    this._flowing = phases.map((phase, i) => {
      const anim = new ShowPassingFlash(this.submobjects[i], { ...this._lineAnimConfig, runTime });
      anim.begin();
      return { anim, phase };
    });
    this._draw();
    const fn = (_m: any, dt: number) => { this.elapsed += dt; this._draw(); };
    flowUpdaters.add(fn);
    this.addUpdater(fn, {
      // Each line's animation holds the whole line; on screen is only the part that flows.
      hashExtra: (print: Pick<Fingerprinter, "mobject" | "value"> = new Fingerprinter()) =>
        `asl:${this.elapsed}:${print.value(this._flowing.map((f) => [f.phase, f.anim.runTime, f.anim]))}`,
      index,
    });
  }

  /** The picture is a function of `elapsed` alone. */
  private _draw(): void {
    for (const { anim, phase } of this._flowing) {
      anim.interpolate((Math.max(0, phase + this.elapsed) % anim.runTime) / anim.runTime);
    }
  }

  /** A copy flows on by itself from where this one is. */
  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    // A kept flow updater would drive the original's lines: replace it in place.
    const at = c.updaters.findIndex((fn) => flowUpdaters.has(fn));
    if (at >= 0) c.updaters.splice(at, 1);
    c._flow(this._flowing.map((f) => f.phase), at >= 0 ? at : undefined);
    return c;
  }
}

/** `func(point) * dt`; no step where the field has no finite value. */
function fieldStep(func: FieldFunc, point: number[], dt: number): number[] | null {
  const v = func(point);
  const step = [(v[0] ?? 0) * dt, (v[1] ?? 0) * dt, (v[2] ?? 0) * dt];
  return Number.isFinite(step[0] + step[1] + step[2]) ? step : null;
}

/** Add `nudge` as an updater. What it does is told by `parts`; where the mobject is, is in every key already. */
function addFieldUpdater<T extends Mobject>(mobject: T, kind: string, parts: unknown[], nudge: (m: any, dt: number) => void): T {
  mobject.addUpdater(nudge, {
    hashExtra: (print: Pick<Fingerprinter, "mobject" | "value"> = new Fingerprinter()) =>
      `${kind}:${parts.map((part, i) => print.value(part, i === 0 ? "func" : undefined)).join(":")}`,
  });
  return mobject;
}

/**
 * ManimGL's `move_along_vector_field(mobject, func)`: from now on the mobject
 * moves with velocity `func(center)`. Adds an updater and returns the mobject.
 * The place depends on every earlier frame, so this is not seek-safe.
 */
export function moveAlongVectorField<T extends Mobject>(mobject: T, func: FieldFunc): T {
  return addFieldUpdater(mobject, "along-field", [func], (m, dt) => {
    const step = fieldStep(func, m.getCenter(), dt);
    if (step) m.shift(step);
  });
}

/**
 * ManimGL's `move_submobjects_along_vector_field(mobject, func)`: each direct
 * child moves with velocity `func(its center)`, until it is a frame width or
 * height away from the origin. See {@link moveAlongVectorField}.
 */
export function moveSubmobjectsAlongVectorField<T extends Mobject>(mobject: T, func: FieldFunc): T {
  return addFieldUpdater(mobject, "submobjects-along-field", [func], (m, dt) => {
    for (const child of m.submobjects) {
      const center = child.getCenter();
      if (!(Math.abs(center[0]) < FRAME_WIDTH && Math.abs(center[1]) < FRAME_HEIGHT)) continue;
      const step = fieldStep(func, center, dt);
      if (step) child.shift(step);
    }
  });
}

/** What {@link movePointsAlongVectorField} needs of `Axes`, `NumberPlane` or `ThreeDAxes`. */
export interface FieldCoordinateSystem {
  coordsToPoint(x: number, y: number, z?: number): number[];
  pointToCoords(point: number[]): number[];
}

/**
 * ManimGL's `move_points_along_vector_field(mobject, func, coordinate_system)`:
 * every point of the mobject flows, so its shape changes. `func` takes and
 * returns coordinates of `coordinateSystem`: `(x, y) => [dx, dy]`. See
 * {@link moveAlongVectorField}.
 */
export function movePointsAlongVectorField<T extends Mobject>(
  mobject: T,
  func: (...coords: number[]) => number[],
  coordinateSystem: FieldCoordinateSystem,
): T {
  const cs = coordinateSystem;
  return addFieldUpdater(mobject, "points-along-field", [func, cs], (m, dt) => {
    const origin = cs.coordsToPoint(0, 0, 0);
    const velocity = (p: number[]): number[] => {
      const [x, y, z] = func(...cs.pointToCoords(p));
      return V.sub(cs.coordsToPoint(x, y, z ?? 0), origin);
    };
    m.applyFunction((p: number[]) => {
      const step = fieldStep(velocity, p, dt);
      return step ? V.add(p, step) : p;
    });
  });
}

/** Seeded PRNG (mulberry32): CE uses Python's `random`; ecmanim must be deterministic. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * NumPy's `np.random.default_rng(seed).random()` stream: a PCG64 generator
 * (128-bit LCG, XSL-RR output) whose state comes from `SeedSequence(seed)`,
 * one 53-bit double per 64-bit output. CE seeds it with 0 for the stream-line
 * start points; reproducing it is what makes the Euler lines start where
 * CE's do. `seed` is one unsigned 32-bit integer.
 */
function numpyRandom(seed: number): () => number {
  // SeedSequence: mix the entropy into a pool of four 32-bit words...
  let hashConst = 0x43b0d7e5;
  const hashmix = (value: number): number => {
    value = (value ^ hashConst) >>> 0;
    hashConst = Math.imul(hashConst, 0x931e8875) >>> 0;
    value = Math.imul(value, hashConst) >>> 0;
    return (value ^ (value >>> 16)) >>> 0;
  };
  const mix = (x: number, y: number): number => {
    const r = (Math.imul(0xca01f9dd, x) - Math.imul(0x4973f715, y)) >>> 0;
    return (r ^ (r >>> 16)) >>> 0;
  };
  const entropy = [seed >>> 0];
  const pool = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) pool[i] = hashmix(entropy[i] ?? 0);
  for (let src = 0; src < 4; src++) {
    for (let dst = 0; dst < 4; dst++) {
      if (src !== dst) pool[dst] = mix(pool[dst], hashmix(pool[src]));
    }
  }
  // ...then draw eight words from it: four 64-bit values, low word first.
  hashConst = 0x8b51f9dd;
  const words: bigint[] = [];
  for (let i = 0; i < 8; i++) {
    let v = (pool[i % 4] ^ hashConst) >>> 0;
    hashConst = Math.imul(hashConst, 0x58f38ded) >>> 0;
    v = Math.imul(v, hashConst) >>> 0;
    words.push(BigInt((v ^ (v >>> 16)) >>> 0));
  }
  const u64 = (i: number): bigint => (words[2 * i + 1] << 32n) | words[2 * i];
  const MASK128 = (1n << 128n) - 1n;
  const MASK64 = (1n << 64n) - 1n;
  const MULT = 0x2360ed051fc65da44385df649fccf645n;
  const inc = ((((u64(2) << 64n) | u64(3)) << 1n) | 1n) & MASK128;
  let state = 0n;
  const step = (): void => { state = (state * MULT + inc) & MASK128; };
  step();
  state = (state + ((u64(0) << 64n) | u64(1))) & MASK128;
  step();
  return () => {
    step();
    const x = ((state >> 64n) ^ state) & MASK64;
    const rot = state >> 122n;
    const out = rot === 0n ? x : ((x >> rot) | (x << (64n - rot))) & MASK64;
    return Number(out >> 11n) / 9007199254740992;
  };
}

/**
 * One line's end_animation: phase 1 (`pre` seconds) hides a warming-up line
 * (time <= 0, CE hide_and_wait) or finishes the running flash cycle (CE
 * finish_updater_cycle); phase 2 is `Create(line, ease_out_sine)`.
 */
class StreamLineSettle extends Animation {
  private time0: number;
  private speed: number;
  private pre: number;
  private create: Create;
  private origOpacity: number;

  constructor(line: any, cfg: { time0: number; speed: number; pre: number; creationRunTime: number }) {
    super(line, { runTime: cfg.pre + cfg.creationRunTime, rateFunc: linear });
    this.time0 = cfg.time0;
    this.speed = cfg.speed;
    this.pre = cfg.pre;
    this.create = new Create(line, { runTime: cfg.creationRunTime, rateFunc: easeOutSine });
    this.origOpacity = line.strokeOpacity ?? 1;
  }

  /** Cache-key text: the line's own animation is a field of the line, not of this. */
  _hashExtra(print: Pick<Fingerprinter, "value">): string { return print.value(this.mobject.anim); }

  begin(): this {
    this.started = true;
    this.create.setup();
    this.interpolate(0);
    return this;
  }

  interpolateMobject(alpha: number): void {
    const line = this.mobject;
    const t = alpha * this.runTime; // seconds into the settle
    if (t < this.pre || (this.pre === 0 && alpha === 0)) {
      if (this.time0 <= 0) {
        line.strokeOpacity = 0; // hide_and_wait(alpha == 0)
        line.strokeStart = 0; line.strokeEnd = 0;
      } else {
        line.strokeOpacity = this.origOpacity;
        line.time = this.time0 + t * this.speed;
        line.anim.interpolate(Math.min(1, line.time / line.anim.runTime));
      }
      return;
    }
    // Phase 2.
    line.strokeOpacity = this.origOpacity; // hide_and_wait(alpha == 1)
    line.strokeStart = 0;
    const span = this.runTime - this.pre;
    this.create.interpolate(span > 0 ? (t - this.pre) / span : 1);
  }

  finish(): this {
    this.mobject.strokeOpacity = this.origOpacity;
    this.mobject.strokeStart = 0;
    this.create.finish();
    this.finished = true;
    return this;
  }
}
