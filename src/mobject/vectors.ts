// Vector-style arrows. Mirrors ManimCommunity's manim/mobject/geometry/line.py
// Vector and DoubleArrow classes (the arrowhead-bearing lines).

import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Arrow, Line } from "./geometry.ts";
import { ArrowTip } from "./tips.ts";
import type { ArrowTipConfig } from "./tips.ts";
import type { AddTipOptions } from "./tipable.ts";
import type { ArrowConfig } from "./geometry.ts";
import { Text } from "./text/Text.ts";
import * as V from "../core/math/vector.ts";

export interface VectorConfig extends ArrowConfig {
  buff?: number;
}

/** An Arrow from the origin to `direction`. */
export class Vector extends Arrow {
  direction: number[];

  constructor(direction: number[] = V.RIGHT, config: VectorConfig = {}) {
    // manim's Vector defaults buff to 0 so getEnd() lands exactly on `direction`.
    super(V.ORIGIN, direction, { ...config, buff: config.buff ?? 0 });
    this.direction = V.clone(direction);
  }

  /**
   * A label showing the vector's components. Returns a Text (a full Matrix is
   * out of scope here); positioned to the right of the arrow's tip.
   */
  coordinateLabel(config: { fontSize?: number } = {}): Text {
    const end = this.getEnd();
    const x = Math.round(end[0] * 100) / 100;
    const y = Math.round(end[1] * 100) / 100;
    const label = new Text(`[${x}, ${y}]`, { fontSize: config.fontSize ?? 0.4 });
    label.nextTo(this, V.RIGHT, 0.1);
    return label;
  }
}

export interface DoubleArrowConfig extends ArrowConfig {
  /** Gap left at each end (default 0.25, as CE); 0 makes the tips touch `start` and `end`. */
  buff?: number;
  tipLength?: number;
  /** The class of both tips, as `ArrowCircleFilledTip`. Default: a filled triangle. */
  tipShape?: ArrowConfig["tipShape"];
}

/** A line with an arrowhead at BOTH ends. The shaft runs between the bases of the two tips. */
export class DoubleArrow extends Line {
  tipLength: number;
  tipStart: VMobject;
  tipEnd: VMobject;
  private _fullTipLength: number;
  private _tipRatio: number;
  private _tipShape?: new (config: ArrowTipConfig) => ArrowTip;

  constructor(
    start: number[] = V.LEFT,
    end: number[] = V.RIGHT,
    config: DoubleArrowConfig = {},
  ) {
    const asOptions = start && !Array.isArray(start) ? (start as DoubleArrowConfig) : undefined; // Line's ({ start, end, ... }) form
    if (asOptions) config = asOptions;
    super(
      asOptions ? { ...config, buff: config.buff ?? 0.25 } as any : start,
      end,
      { ...config, buff: config.buff ?? 0.25 }, // CE: DoubleArrow inherits Arrow's MED_SMALL_BUFF
    );
    // manim DEFAULT_ARROW_TIP_LENGTH, clamped by max_tip_length_to_length_ratio (0.25).
    const ratio = config.maxTipLengthToLengthRatio ?? 0.25;
    this._fullTipLength = config.tipLength ?? 0.35;
    this._tipRatio = ratio;
    this._tipShape = config.tipShape;
    const from = this._shaftStart(), to = this._shaftEnd();
    this.tipLength = Math.min(this._fullTipLength, ratio * V.distance(from, to));
    // Along the shaft, also of a curved one.
    const [back, front] = this.pathArc ? [V.sub(from, this._outward(true)), V.sub(to, this._outward(false))] : [to, from];
    this.tipStart = this._buildTipAt(from, back);
    this.tipEnd = this._buildTipAt(to, front);
    this.add(this.tipStart, this.tipEnd);
    this._retractShaft();
  }

  _tipAt(atStart: boolean): VMobject | undefined {
    const tip = atStart ? this.tipStart : this.tipEnd;
    return tip && this.submobjects.includes(tip) ? tip : undefined;
  }

  _setTipAt(atStart: boolean, tip: VMobject): void {
    if (atStart) this.tipStart = tip;
    else this.tipEnd = tip;
  }

  /** The outline of the tips built here is [point, back corner, back corner, point]. */
  _tipEnds(tip: VMobject | undefined): { point: number[]; base: number[] } | undefined {
    if (tip instanceof ArrowTip) return super._tipEnds(tip);
    const p = tip?.points;
    return p && p.length >= 7 ? { point: p[0], base: V.midpoint(p[3], p[6]) } : undefined;
  }

  _defaultTipLength(): number {
    return Math.min(this._fullTipLength, this._tipRatio * V.distance(this.getStart(), this.getEnd()));
  }

  addTip(options: AddTipOptions = {}): this {
    return super.addTip({ ...options, tipShape: options.tipShape ?? this._tipShape });
  }

  /** Cut the shaft back from the points of the attached tips to their bases (CE `add_tip`). */
  private _retractShaft(): void {
    for (const atStart of [true, false]) {
      const tip = this._tipAt(atStart);
      if (tip) this.resetEndpointsBasedOnTip(tip, atStart);
    }
  }

  /**
   * CE `put_start_and_end_on`: the arrow runs exactly from `start` to `end`, and
   * both tips move with it at their own size, their points on the two ends.
   * `buff` is not applied again.
   */
  putStartAndEndOn(start: number[], end: number[]): this {
    super.putStartAndEndOn(start, end);
    // An arrow built without a length has tips without one: size them now.
    const fresh = [true, false].filter((atStart) => {
      const ends = this._tipEnds(this._tipAt(atStart));
      return ends && V.distance(ends.point, ends.base) < 1e-9;
    });
    if (!fresh.length) return this;
    this.tipLength = Math.min(this._fullTipLength, this._tipRatio * V.distance(start, end));
    for (const atStart of fresh) this._tipAt(atStart)!.points = this._buildTipAt(atStart ? start : end, atStart ? end : start).points;
    this._retractShaft();
    return this;
  }

  // Build a filled triangular tip located AT `at`, pointing away from `from`.
  private _buildTipAt(at: number[], from: number[]): VMobject {
    const dir = V.normalize(V.sub(at, from));
    if (this._tipShape) {
      const shaped = new this._tipShape({ tipLength: this.tipLength });
      shaped.setColor(this.strokeColor);
      shaped.rotate(V.angleOf(dir) - shaped.getTipAngle(), { aboutPoint: shaped.getTipPoint() });
      return shaped.shift(V.sub(at, shaped.getTipPoint()));
    }
    const back = V.scale(dir, -this.tipLength);
    const perp = [-dir[1], dir[0], 0];
    const base = V.add(at, back);
    const p1 = V.add(base, V.scale(perp, this.tipLength * 0.5));
    const p2 = V.sub(base, V.scale(perp, this.tipLength * 0.5));
    const tip = new VMobject({ fillOpacity: 1 });
    tip.setColor(this.strokeColor);
    tip.setPointsAsCorners([at, p1, p2, at]);
    tip.fillOpacity = 1;
    return tip;
  }
}
