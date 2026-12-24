// Vector-style arrows. Mirrors ManimCommunity's manim/mobject/geometry/line.py
// Vector and DoubleArrow classes (the arrowhead-bearing lines).

import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { Arrow, Line, placeTip } from "./geometry.ts";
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
}

/** A line with an arrowhead at BOTH ends. The shaft runs between the bases of the two tips. */
export class DoubleArrow extends Line {
  tipLength: number;
  tipStart: VMobject;
  tipEnd: VMobject;
  private _fullTipLength: number;
  private _tipRatio: number;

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
    const from = super.getStart(), to = super.getEnd();
    this.tipLength = Math.min(this._fullTipLength, ratio * V.distance(from, to));
    this.tipStart = this._buildTipAt(from, to);
    this.tipEnd = this._buildTipAt(to, from);
    this.add(this.tipStart, this.tipEnd);
    this._retractShaft();
  }

  /** The point of the start tip (CE `get_start`). */
  getStart(): number[] {
    return this._tipPoint(this.tipStart) ?? super.getStart();
  }

  /** The point of the end tip (CE `get_end`). */
  getEnd(): number[] {
    return this._tipPoint(this.tipEnd) ?? super.getEnd();
  }

  private _tipPoint(tip: VMobject | undefined): number[] | undefined {
    return tip && tip.points.length && this.submobjects.includes(tip) ? tip.points[0] : undefined;
  }

  /** As `Mobject.become`; `tipStart` and `tipEnd` are then the copied tips, so the ends stay right. */
  become(mobject: Mobject, options: Parameters<VMobject["become"]>[1] = {}): this {
    const other = mobject as DoubleArrow;
    const from = mobject.submobjects.indexOf(other.tipStart), to = mobject.submobjects.indexOf(other.tipEnd);
    super.become(mobject, options);
    if (from >= 0) this.tipStart = this.submobjects[from] as VMobject;
    if (to >= 0) this.tipEnd = this.submobjects[to] as VMobject;
    return this;
  }

  /** Cut the shaft back from the points of the attached tips to their bases (CE `add_tip`). */
  private _retractShaft(): void {
    const base = (tip: VMobject) => (this.submobjects.includes(tip) ? V.midpoint(tip.points[3], tip.points[6]) : undefined);
    const from = super.getStart(), to = super.getEnd();
    if (V.distance(from, to) < 1e-9) return;
    this._setShaftEnds(base(this.tipStart) ?? from, base(this.tipEnd) ?? to);
  }

  /**
   * CE `put_start_and_end_on`: the arrow runs exactly from `start` to `end`, and
   * both tips move with it at their own size, their points on the two ends.
   * `buff` is not applied again.
   */
  putStartAndEndOn(start: number[], end: number[]): this {
    super.putStartAndEndOn(start, end);
    this._moveTip(this.tipStart, start, end);
    this._moveTip(this.tipEnd, end, start);
    this._retractShaft();
    return this;
  }

  // Put the tip's point on `at`, pointing away from `from`. The outline is [point, back corner, back corner, point].
  private _moveTip(tip: VMobject, at: number[], from: number[]): void {
    const p = tip.points;
    if (p.length >= 7 && placeTip(tip, p[0], V.midpoint(p[3], p[6]), at, V.sub(at, from))) return;
    // An arrow built without a length has tips without one: size them now.
    this.tipLength = Math.min(this._fullTipLength, this._tipRatio * V.distance(at, from));
    tip.points = this._buildTipAt(at, from).points;
  }

  // Build a filled triangular tip located AT `at`, pointing away from `from`.
  private _buildTipAt(at: number[], from: number[]): VMobject {
    const dir = V.normalize(V.sub(at, from));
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
