// Lines and arcs that can carry arrow tips (CE `TipableVMobject`).

import { VGroup, VMobject } from "./VMobject.ts";
import { Mobject } from "./Mobject.ts";
import { ArrowTriangleFilledTip, DEFAULT_ARROW_TIP_LENGTH } from "./tips.ts";
import type { ArrowTip, ArrowTipConfig } from "./tips.ts";
import * as V from "../core/math/vector.ts";

/** Options of {@link TipableVMobject.addTip}. */
export interface AddTipOptions {
  /** A tip you built, used at the size it has. Else a new one is made. */
  tip?: ArrowTip;
  /** The class of a new tip. Default `ArrowTriangleFilledTip`. */
  tipShape?: new (config: ArrowTipConfig) => ArrowTip;
  /** Default 0.35, or the whole length when that is less. */
  tipLength?: number;
  /** Default the tip's length. For the triangle tips. */
  tipWidth?: number;
  /** Put it at the start instead of the end. */
  atStart?: boolean;
}

/**
 * Turn `tip` (whose sharp point is `tipPoint` and whose back is centred on
 * `base`) to point along `direction` and put its point on `at`, keeping its
 * size. With a zero `direction` it is only moved. Returns false, and does
 * nothing, for a tip without a length: it has no direction to turn and would
 * stay invisible, so the caller builds a new one.
 */
export function placeTip(tip: VMobject, tipPoint: number[], base: number[], at: number[], direction: number[]): boolean {
  const from = V.sub(tipPoint, base);
  if (V.length(from) < 1e-9) return false;
  if (V.length(direction) > 1e-9) {
    const a = V.normalize(from), b = V.normalize(direction);
    const cross = V.cross(a, b);
    const sin = V.length(cross), cos = V.dot(a, b);
    if (sin > 1e-12) {
      tip.rotate(Math.atan2(sin, cos), { axis: V.scale(cross, 1 / sin), aboutPoint: tipPoint });
    } else if (cos < 0) {
      // Reversed: turn in the plane of the screen, or about any perpendicular
      // axis for an arrow along z.
      const axis = Math.abs(a[2]) < 1 - 1e-9 ? V.OUT : V.UP;
      const across = V.sub(axis, V.scale(a, V.dot(axis, a)));
      tip.rotate(Math.PI, { axis: V.normalize(across), aboutPoint: tipPoint });
    }
  }
  tip.shift(V.sub(at, tipPoint));
  return true;
}

/**
 * An open path that can have a tip at its end and at its start (CE
 * `TipableVMobject`): `Line`, `Arc` and everything built on them.
 *
 * With a tip, `getEnd()` (or `getStart()`) is the point of that tip, and the
 * path itself stops at the tip's base.
 */
export class TipableVMobject extends VMobject {
  /** The tip at the end, once there was one. {@link hasTip} says whether it is attached. */
  declare tip?: VMobject;
  /** The tip at the start, once there was one. */
  declare startTip?: VMobject;

  // --- what there is -------------------------------------------------------

  /** @internal The attached tip at one end. */
  _tipAt(atStart: boolean): VMobject | undefined {
    const tip = atStart ? this.startTip : this.tip;
    return tip && this.submobjects.includes(tip) ? tip : undefined;
  }

  /** @internal */
  _setTipAt(atStart: boolean, tip: VMobject): void {
    if (atStart) this.startTip = tip;
    else this.tip = tip;
  }

  /** @internal The sharp point of a tip and the middle of its back; undefined for a tip without points. */
  _tipEnds(tip: VMobject | undefined): { point: number[]; base: number[] } | undefined {
    const t = tip as ArrowTip | undefined;
    return t?.points.length ? { point: t.getTipPoint(), base: t.getBase() } : undefined;
  }

  /** @internal The first and the last point of the path itself, without tips. */
  _shaftStart(): number[] { return super.getStart(); }
  /** @internal */
  _shaftEnd(): number[] { return super.getEnd(); }

  /** The start: the point of the start tip if there is one (CE `get_start`). */
  getStart(): number[] { return this._tipEnds(this._tipAt(true))?.point ?? this._shaftStart(); }

  /** The end: the point of the tip if there is one (CE `get_end`). */
  getEnd(): number[] { return this._tipEnds(this._tipAt(false))?.point ?? this._shaftEnd(); }

  /** CE `has_tip()`: whether there is a tip at the end. */
  hasTip(): boolean { return this._tipAt(false) !== undefined; }

  /** CE `has_start_tip()`. */
  hasStartTip(): boolean { return this._tipAt(true) !== undefined; }

  /** CE `get_tips()`: a new group with the attached tips, first the one at the end, then the one at the start. */
  getTips(): VGroup {
    return new VGroup([this._tipAt(false), this._tipAt(true)].filter((t): t is VMobject => t !== undefined));
  }

  /** CE `get_tip()`: the tip at the end, else the one at the start. Throws when there is none. */
  getTip(): VMobject {
    const tip = this._tipAt(false) ?? this._tipAt(true);
    if (!tip) throw new Error(`${this.constructor.name}.getTip(): there is no tip.`);
    return tip;
  }

  // --- adding and removing -------------------------------------------------

  /**
   * CE `add_tip(tip, tip_shape, tip_length, tip_width, at_start)`: put a tip at
   * the end, or with `atStart` at the start, in the colour of the stroke. The
   * whole thing stays as long as it is: the path is cut back to the tip's base.
   * A tip that is already there is replaced.
   */
  addTip(options: AddTipOptions = {}): this {
    const { tip: given, tipShape = ArrowTriangleFilledTip, tipLength, tipWidth, atStart = false } = options;
    for (const [name, x] of [["tipLength", tipLength], ["tipWidth", tipWidth]] as const) {
      if (x !== undefined && !(x > 0 && x < Infinity)) throw new RangeError(`${this.constructor.name}.addTip(): ${name} must be a number above 0, not ${x}.`);
    }
    this._dropTip(atStart);
    const at = atStart ? this.getStart() : this.getEnd();
    let tip = given;
    if (!tip) {
      const length = tipLength ?? this._defaultTipLength();
      tip = new tipShape({ tipLength: length, tipWidth: tipWidth ?? length });
      tip.setColor(this.strokeColor); // filled or an outline, as its class says
    }
    const ends = this._tipEnds(tip);
    if (ends) placeTip(tip, ends.point, ends.base, at, this._outward(atStart));
    this._setTipAt(atStart, tip);
    this.add(tip);
    return this.resetEndpointsBasedOnTip(tip, atStart);
  }

  /** A tip at each end, with the same options ({@link addTip}). */
  addBothTips(options: Omit<AddTipOptions, "tip" | "atStart"> = {}): this {
    return this.addTip(options).addTip({ ...options, atStart: true });
  }

  /** CE `pop_tips()`: take the tips off and return them in a group. The path then runs to where their points were. */
  popTips(): VGroup {
    const tips = this.getTips();
    this._dropTip(false);
    this._dropTip(true);
    return tips;
  }

  /** CE `reset_endpoints_based_on_tip(tip, at_start)`: let the path end at the base of `tip`. Nothing happens to one without a length. */
  resetEndpointsBasedOnTip(tip: VMobject, atStart = false): this {
    const from = this._shaftStart(), to = this._shaftEnd(), ends = this._tipEnds(tip);
    if (!ends || V.distance(ends.point, ends.base) < 1e-9 || V.distance(from, to) < 1e-9) return this;
    this._setShaftEnds(atStart ? ends.base : from, atStart ? to : ends.base);
    return this;
  }

  /** @internal CE `get_default_tip_length`. */
  _defaultTipLength(): number {
    const length = V.distance(this.getStart(), this.getEnd());
    return length > 1e-9 ? Math.min(DEFAULT_ARROW_TIP_LENGTH, length) : DEFAULT_ARROW_TIP_LENGTH;
  }

  /** Take one tip off; the path goes on to where its point was. */
  private _dropTip(atStart: boolean): void {
    const tip = this._tipAt(atStart), ends = this._tipEnds(tip);
    if (!tip) return;
    this.remove(tip);
    if (ends && V.distance(this._shaftStart(), this._shaftEnd()) > 1e-9) {
      this._setShaftEnds(atStart ? ends.point : this._shaftStart(), atStart ? this._shaftEnd() : ends.point);
    }
  }

  // --- the path ------------------------------------------------------------

  /** @internal The direction in which the path leaves at one end. Zero when it has no length. */
  _outward(atStart: boolean): number[] {
    const p = this.points, n = p.length;
    const chord = V.sub(this._shaftEnd(), this._shaftStart());
    if (!this._straightPath && n >= 4) {
      const along = atStart ? V.sub(p[0], p[1]) : V.sub(p[n - 1], p[n - 2]);
      if (V.length(along) > 1e-9) return along;
    }
    return atStart ? V.scale(chord, -1) : chord;
  }

  /** @internal Lay the path between two points in the shape it has, leaving the tips and other parts alone. */
  _setShaftEnds(start: number[], end: number[]): void {
    const { submobjects } = this;
    this.submobjects = [];
    try {
      Mobject.prototype.putStartAndEndOn.call(this, start, end);
    } finally {
      this.submobjects = submobjects;
    }
  }

  /**
   * @internal Lay the whole thing between two points: the path, and the tips
   * at their own size with their points on the ends. A tip without a length
   * cannot be turned; it stays, for the caller to replace.
   */
  _layWithTips(start: number[], end: number[]): void {
    const sides = [false, true].map((atStart) => ({ atStart, tip: this._tipAt(atStart) }));
    this._setShaftEnds(start, end);
    if (V.distance(start, end) < 1e-9) {
      for (const { atStart, tip } of sides) {
        const ends = this._tipEnds(tip);
        if (ends) placeTip(tip!, ends.point, ends.base, atStart ? start : end, [0, 0, 0]);
      }
      return;
    }
    const placed = sides.filter(({ atStart, tip }) => {
      const ends = this._tipEnds(tip);
      return ends && placeTip(tip!, ends.point, ends.base, atStart ? start : end, this._outward(atStart));
    });
    for (const { atStart, tip } of placed) this.resetEndpointsBasedOnTip(tip!, atStart);
  }

  /** As `Mobject.become`; the tips are then the copied ones, so the ends stay right. */
  become(mobject: Mobject, options: Parameters<VMobject["become"]>[1] = {}): this {
    const from = mobject instanceof TipableVMobject ? mobject : undefined;
    const at = [false, true].map((atStart) => {
      const tip = from?._tipAt(atStart);
      return tip ? mobject.submobjects.indexOf(tip) : -1;
    });
    super.become(mobject, options);
    at.forEach((i, k) => { if (i >= 0) this._setTipAt(k === 1, this.submobjects[i] as VMobject); });
    return this;
  }
}
