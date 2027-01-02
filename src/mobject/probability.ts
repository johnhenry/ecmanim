// Probability / statistics mobjects: BarChart and SampleSpace.
// Ports of ManimCommunity manim/mobject/graphing/probability.py.
//
// BarChart extends Axes and draws one Rectangle bar per value, positioned on
// the axes. SampleSpace extends Rectangle and can be subdivided horizontally or
// vertically into proportioned sub-rectangles (a unit square of probability).

import { VMobject, VGroup } from "./VMobject.ts";
import * as V from "../core/math/vector.ts";
import { Rectangle, Line } from "./geometry.ts";
import { Axes } from "./coordinate_systems.ts";
import type { AxesConfig } from "./coordinate_systems.ts";
import { Text } from "./text/Text.ts";
import { Brace } from "./brace.ts";
import { MathTex } from "./mathtex.ts";
import { Color, BLUE, GREEN, RED, YELLOW, WHITE } from "../core/color.ts";
import type { ColorLike, Vec3 } from "../core/types.ts";
import type { CopyOptions, Mobject } from "./Mobject.ts";

const DEFAULT_BAR_COLORS: ColorLike[] = [BLUE, YELLOW, RED, GREEN];

export interface BarChartConfig extends AxesConfig {
  barNames?: string[];
  yRange?: number[];
  xLength?: number;
  yLength?: number;
  barColors?: ColorLike[];
  barWidthRatio?: number;
  /** CE's name for `barWidthRatio`: the width of a bar, where 1 is the distance between two bars. */
  barWidth?: number;
  barFillOpacity?: number;
  barStrokeWidth?: number;
  /** Write the `barNames` at the x axis, as CE does: above it for a negative bar. Off by default. */
  includeBarNames?: boolean;
  /** Makes the names and the numbers from a string. Default: a `Text`. */
  labelConstructor?: (text: string) => Mobject;
  [key: string]: any;
}

export interface BarValueLabelConfig {
  /** Default: the color of the bar. */
  color?: ColorLike;
  /** Only for the default `Text` labels. */
  fontSize?: number;
  buff?: number;
  labelConstructor?: (text: string) => Mobject;
}

export class BarChart extends Axes {
  values: number[];
  barNames: string[];
  barColors: ColorLike[];
  barWidthRatio: number;
  barFillOpacity: number;
  barStrokeWidth: number;
  bars!: VGroup;
  /** The names at the x axis, with `includeBarNames`. */
  barNameLabels?: VGroup;
  private _labelConstructor?: (text: string) => Mobject;

  constructor(values: number[], config: BarChartConfig = {}) {
    const nBars = values.length;
    const barNames = config.barNames ?? [];
    // Default y range spans 0..max(values), with a sensible step.
    const maxVal = values.length ? Math.max(...values, 0) : 1;
    const yRange = config.yRange ?? [0, maxVal, Math.max(1, Math.ceil(maxVal / 5))];
    // The x-axis holds the bars: one unit per bar, indexed 0..nBars.
    const xRange = [0, nBars, 1];
    const xLength = config.xLength ?? Math.max(1, nBars);
    const yLength = config.yLength ?? 6;

    // CE BarChart passes tips=False; keep tip-less axes unless asked.
    super({
      tips: false,
      ...config,
      xRange,
      yRange,
      xLength,
      yLength,
    });

    this.values = [...values];
    this.barNames = barNames;
    this.barColors = config.barColors ?? DEFAULT_BAR_COLORS;
    this.barWidthRatio = config.barWidthRatio ?? config.barWidth ?? 0.6;
    this.barFillOpacity = config.barFillOpacity ?? 0.7;
    this.barStrokeWidth = config.barStrokeWidth ?? 3;

    this._labelConstructor = config.labelConstructor;
    this._addBars(this.values);
    if (config.includeBarNames) {
      this.barNameLabels = new VGroup(...(barNames.slice(0, nBars).map((name, i) =>
        this._label(name, this.coordsToPoint(i + 0.5, 0), values[i] < 0 ? V.UP : V.DOWN)) as any[]));
      this.add(this.barNameLabels);
    }
  }

  private _label(text: string, at: Mobject | number[], direction: number[], config: BarValueLabelConfig = {}): Mobject {
    const make = config.labelConstructor ?? this._labelConstructor;
    const label = make ? make(text) : new Text(text, { fontSize: config.fontSize ?? 0.3, color: WHITE });
    if (config.color !== undefined) label.setColor(config.color);
    return label.nextTo(at as any, direction, config.buff ?? 0.15);
  }

  /** The value of each bar, above it, or below a negative one: CE's `get_bar_labels()`. They have the color of their bar. Add them to the scene yourself. */
  getBarValueLabels(config: BarValueLabelConfig = {}): VGroup {
    return new VGroup(...(this.bars.submobjects.map((bar: any, i) =>
      this._label(String(this.values[i]), bar, this.values[i] < 0 ? V.DOWN : V.UP, { ...config, color: config.color ?? bar.fillColor })) as any[]));
  }

  /** Give every bar the color of `barColors` again. */
  updateColors(): this {
    this.bars.submobjects.forEach((bar: any, i) => { bar.fillColor = Color.parse(this._colorFor(i)); bar.strokeColor = Color.parse(this._colorFor(i)); });
    return this;
  }

  // World width (per unit x) for one bar slot.
  private _unitWidth(): number {
    return this.xAxis.unit;
  }

  private _colorFor(index: number): ColorLike {
    const colors = this.barColors;
    if (!colors.length) return WHITE;
    return colors[index % colors.length];
  }

  // One bar for slot `i`: base on y=0, top at y=value, centred on the slot.
  private _makeBar(i: number, value: number): Rectangle {
    const barWidth = this._unitWidth() * this.barWidthRatio;
    const xCenter = i + 0.5;
    const base = this.coordsToPoint(xCenter, 0);
    const top = this.coordsToPoint(xCenter, value);
    const height = Math.abs(top[1] - base[1]);
    const color = this._colorFor(i);

    const bar = new Rectangle({
      width: barWidth,
      height: height <= 0 ? 1e-6 : height,
      fillColor: color,
      fillOpacity: this.barFillOpacity,
      strokeColor: color,
      strokeWidth: this.barStrokeWidth,
    });
    // Position: horizontally centered on the slot, resting on the axis.
    const cy = (base[1] + top[1]) / 2;
    bar.moveTo([base[0], cy, 0]);
    (bar as any).barValue = value;
    return bar;
  }

  private _addBars(values: number[]): void {
    this.bars = new VGroup();
    for (let i = 0; i < values.length; i++) this.bars.add(this._makeBar(i, values[i]));
    this.add(this.bars);
  }

  // `bars` must name the copy's own bar group, not the original's: `.animate`
  // edits a copy, and changeBarValues() reshapes `this.bars` in place.
  copy(options?: CopyOptions): this {
    const c = super.copy(options);
    const i = this.submobjects.indexOf(this.bars);
    if (i !== -1) (c as any).bars = c.submobjects[i];
    (c as any).values = [...this.values];
    return c;
  }

  getBars(): VGroup {
    return this.bars;
  }

  // Labels drawn under each bar (using barNames, if given).
  getBarLabels(config: { fontSize?: number; color?: ColorLike; buff?: number } = {}): VGroup {
    const fontSize = config.fontSize ?? 0.3;
    const color = config.color ?? WHITE;
    const buff = config.buff ?? 0.25;
    const labels = new VGroup();
    for (let i = 0; i < this.bars.submobjects.length; i++) {
      const name = this.barNames[i] ?? String(i);
      const bar = this.bars.submobjects[i];
      const label = new Text(name, { fontSize, color });
      // Place below the bar's base (on the x-axis).
      const base = this.coordsToPoint(i + 0.5, 0);
      label.moveTo([base[0], base[1] - buff, 0]);
      labels.add(label);
    }
    return labels;
  }

  /**
   * CE `change_bar_values(values, update_colors=True)`: give the bars new
   * values. With the same number of values the existing bar mobjects are
   * reshaped in place (so references to them stay valid and
   * `chart.animate.changeBarValues(...)` interpolates the heights);
   * `updateColors` (default true) re-applies `barColors`. A different number
   * of values rebuilds the bar group.
   */
  changeBarValues(values: number[], opts: { updateColors?: boolean } = {}): this {
    this.values = [...values];
    const bars = this.bars.submobjects as any[];
    if (values.length !== bars.length) {
      // Remove old bars from submobjects.
      const idx = this.submobjects.indexOf(this.bars);
      if (idx !== -1) this.submobjects.splice(idx, 1);
      this._addBars(this.values);
      return this;
    }
    for (let i = 0; i < bars.length; i++) {
      const fresh = this._makeBar(i, values[i]);
      bars[i].points = fresh.points;
      bars[i].subpathStarts = fresh.subpathStarts;
      bars[i].barValue = values[i];
      if (opts.updateColors ?? true) {
        bars[i].fillColor = fresh.fillColor;
        bars[i].strokeColor = fresh.strokeColor;
      }
    }
    return this;
  }
}

export interface SampleSpaceConfig {
  height?: number;
  width?: number;
  fillColor?: ColorLike;
  fillOpacity?: number;
  strokeWidth?: number;
  strokeColor?: ColorLike;
  [key: string]: any;
}

export interface SampleSpaceDivideConfig {
  colors?: ColorLike[];
  vect?: number[];
  strokeWidth?: number;
  [key: string]: any;
}

export interface SampleSpaceBraceConfig {
  /** The space between a part, its brace and its label. */
  buff?: number;
  /** Makes a label from a string. Default: a `MathTex`, which needs `await initMathTex()` before. */
  labelConstructor?: (text: string) => Mobject;
}

export class SampleSpace extends Rectangle {
  horizontalParts?: VGroup;
  verticalParts?: VGroup;
  title?: Text;
  labels?: VGroup;
  /** The braces and labels that the `get...BracesAndLabels()` methods made last, by what they are for. */
  private _bracesAndLabels: { horizontal?: VGroup; vertical?: VGroup } = {};

  constructor(config: SampleSpaceConfig = {}) {
    super({
      height: config.height ?? 3,
      width: config.width ?? 3,
      fillColor: config.fillColor ?? (BLUE as ColorLike),
      fillOpacity: config.fillOpacity ?? 1,
      strokeWidth: config.strokeWidth ?? 0.5,
      strokeColor: config.strokeColor ?? WHITE,
    });
  }

  private _defaultColors(n: number): ColorLike[] {
    const stops: ColorLike[] = [GREEN, BLUE, YELLOW, RED];
    const out: ColorLike[] = [];
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0 : i / (n - 1);
      const scaled = t * (stops.length - 1);
      const lo = Math.floor(scaled);
      const hi = Math.min(stops.length - 1, lo + 1);
      out.push(Color.lerp(stops[lo], stops[hi], scaled - lo).toHex());
    }
    return out;
  }

  // Build proportioned sub-rectangles along a given axis. `vect` points along
  // the direction the parts stack (default DOWN for horizontal divisions,
  // meaning the parts stack vertically producing horizontal cut lines).
  private _getSubdivision(pList: number[], vect: number[], colors?: ColorLike[]): VGroup {
    const parts = new VGroup();
    const total = pList.reduce((a, b) => a + b, 0) || 1;
    const cols = colors ?? this._defaultColors(pList.length);

    const fullWidth = this.getWidth();
    const fullHeight = this.getHeight();
    // Determine which dimension is being split by the vect direction.
    const splitVertical = Math.abs(vect[1]) >= Math.abs(vect[0]);

    // Start at the appropriate corner (top for downward stacking, left for
    // rightward stacking).
    let cursor: Vec3;
    if (splitVertical) {
      cursor = V.clone(this.getTop());
    } else {
      cursor = V.clone(this.getLeft());
    }
    const sign = splitVertical ? -1 : 1; // downward or rightward
    let offset = 0;

    for (let i = 0; i < pList.length; i++) {
      const frac = pList[i] / total;
      const color = cols[i % cols.length];
      let w: number, h: number;
      if (splitVertical) {
        w = fullWidth;
        h = fullHeight * frac;
      } else {
        w = fullWidth * frac;
        h = fullHeight;
      }
      const part = new Rectangle({
        width: w <= 0 ? 1e-6 : w,
        height: h <= 0 ? 1e-6 : h,
        fillColor: color,
        fillOpacity: this.fillOpacity,
        strokeColor: this.strokeColor.toHex(),
        strokeWidth: this.strokeWidth,
      });
      if (splitVertical) {
        const cy = cursor[1] + sign * (offset + h / 2);
        part.moveTo([this.getCenter()[0], cy, 0]);
        offset += h;
      } else {
        const cx = cursor[0] + sign * (offset + w / 2);
        part.moveTo([cx, this.getCenter()[1], 0]);
        offset += w;
      }
      parts.add(part);
    }
    return parts;
  }

  divideHorizontally(pList: number[], config: SampleSpaceDivideConfig = {}): VGroup {
    // Horizontal division = horizontal cut lines = parts stacked vertically.
    const parts = this._getSubdivision(pList, config.vect ?? V.DOWN, config.colors);
    this.horizontalParts = parts;
    this.add(parts);
    return parts;
  }

  divideVertically(pList: number[], config: SampleSpaceDivideConfig = {}): VGroup {
    // Vertical division = vertical cut lines = parts stacked horizontally.
    const parts = this._getSubdivision(pList, config.vect ?? V.RIGHT, config.colors);
    this.verticalParts = parts;
    this.add(parts);
    return parts;
  }

  // Braces spanning each subdivision along the given direction.
  getSubdivisionBraces(
    parts: VGroup,
    direction: number[] = V.LEFT,
    config: { buff?: number } = {},
  ): VGroup {
    const braces = new VGroup();
    for (const part of parts.submobjects) {
      const brace = new Brace(part as any, { direction, buff: config.buff ?? 0.1 });
      braces.add(brace);
    }
    return braces;
  }

  /** The probabilities with the one that is missing to 1 at the end: `completePList(0.3)` is `[0.3, 0.7]`. */
  completePList(pList: number | number[]): number[] {
    const list = [pList].flat(), rest = 1 - list.reduce((sum, p) => sum + p, 0);
    return Math.abs(rest) > 1e-4 ? [...list, rest] : list;
  }

  /** A brace at each part, and a label at each brace. A string is set as a formula. There can be fewer labels than parts: the others get no brace. */
  getSubdivisionBracesAndLabels(parts: VGroup, labels: Array<string | Mobject>, direction: number[], config: SampleSpaceBraceConfig = {}): VGroup {
    const make = config.labelConstructor ?? ((text: string) => new MathTex(text)), buff = config.buff ?? 0.1;
    const braces = new VGroup(), made = new VGroup();
    parts.submobjects.slice(0, labels.length).forEach((part, i) => {
      const brace = new Brace(part, { direction, buff }), given = labels[i];
      braces.add(brace);
      made.add((typeof given === "string" ? make(given) : given).nextTo(brace, direction, buff) as any);
    });
    const both = new VGroup(braces, made);
    if (parts === this.horizontalParts) this._bracesAndLabels.horizontal = both;
    if (parts === this.verticalParts) this._bracesAndLabels.vertical = both;
    return both;
  }

  private _partsOf(what: "horizontalParts" | "verticalParts", method: string): VGroup {
    const parts = this[what];
    if (!parts) throw new Error(`SampleSpace.${method}(): call ${what === "horizontalParts" ? "divideHorizontally" : "divideVertically"}() first`);
    return parts;
  }

  /** Braces and labels at the side of the parts of `divideHorizontally()`, by default the left one. Returns a group of the braces and the labels. */
  getSideBracesAndLabels(labels: Array<string | Mobject>, direction: number[] = V.LEFT, config: SampleSpaceBraceConfig = {}): VGroup {
    return this.getSubdivisionBracesAndLabels(this._partsOf("horizontalParts", "getSideBracesAndLabels"), labels, direction, config);
  }

  /** Braces and labels above the parts of `divideVertically()`. */
  getTopBracesAndLabels(labels: Array<string | Mobject>, config: SampleSpaceBraceConfig = {}): VGroup {
    return this.getSubdivisionBracesAndLabels(this._partsOf("verticalParts", "getTopBracesAndLabels"), labels, V.UP, config);
  }

  /** Braces and labels below the parts of `divideVertically()`. */
  getBottomBracesAndLabels(labels: Array<string | Mobject>, config: SampleSpaceBraceConfig = {}): VGroup {
    return this.getSubdivisionBracesAndLabels(this._partsOf("verticalParts", "getBottomBracesAndLabels"), labels, V.DOWN, config);
  }

  /** Add the braces and labels that were made last for the horizontal and the vertical parts. */
  addBracesAndLabels(): this {
    for (const both of [this._bracesAndLabels.horizontal, this._bracesAndLabels.vertical]) if (both) this.add(both);
    return this;
  }

  addTitle(title: string, scaleFactor = 1): Text {
    const t = new Text(title, { fontSize: 0.4 * scaleFactor });
    t.moveTo([this.getCenter()[0], this.getTop()[1] + 0.3, 0]);
    this.title = t;
    this.add(t);
    return t;
  }

  addLabel(label: Text | string, position: number[] = V.LEFT, buff = 0.25): Text {
    const t = typeof label === "string" ? new Text(label, { fontSize: 0.35 }) : label;
    const anchor = this.getBoundaryPoint(position);
    t.moveTo(V.add(anchor, V.scale(V.normalize(position), buff)));
    if (!this.labels) this.labels = new VGroup();
    this.labels.add(t);
    this.add(t);
    return t;
  }
}
