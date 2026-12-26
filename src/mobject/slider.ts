// Slider (ManimGL number_line.py): a number line with a tip that points at the
// value of a tracker, and the value written beside the tip.

import { Fingerprinter } from "../scene/fingerprint.ts";
import { VGroup } from "./VMobject.ts";
import { NumberLine } from "./coordinate_systems.ts";
import type { NumberLineConfig } from "./coordinate_systems.ts";
import { MathTex } from "./mathtex.ts";
import { ArrowTriangleFilledTip } from "./tips.ts";
import type { ArrowTipConfig } from "./tips.ts";
import { VectorDecimalNumber } from "./vector_value_tracker.ts";
import type { VectorDecimalNumberConfig } from "./vector_value_tracker.ts";
import type { ValueTracker } from "./value_tracker.ts";
import * as V from "../core/math/vector.ts";
import { YELLOW } from "../core/color.ts";
import type { ColorLike } from "../core/types.ts";

/** How tall a digit is, as a part of its font size. */
const DIGIT_HEIGHT = 0.73;

/** Config of {@link Slider}. */
export interface SliderConfig {
  /** `[min, max, step]` of the number line. Default [-5, 5]. */
  xRange?: number[];
  /** A name to write before the value, as TeX: `"x"` gives "x = 1.00". Default none. */
  varName?: string;
  /** Length of the number line. Default 3. */
  width?: number;
  /** Width and length of the tip. Default 0.15 each. */
  arrowWidth?: number;
  arrowLength?: number;
  /** Colour of the tip and of the name. Default yellow. */
  arrowColor?: ColorLike;
  /** Size of the name and the value. Default 0.25. */
  fontSize?: number;
  /** Gap between the tip and the value. Default 0.1. */
  labelBuff?: number;
  /** Default 2. */
  numDecimalPlaces?: number;
  /** Half the length of a tick. Default 0.05. */
  tickSize?: number;
  /** More options for the parts. They win over the ones above. */
  numberLineConfig?: NumberLineConfig;
  arrowTipConfig?: ArrowTipConfig;
  decimalConfig?: VectorDecimalNumberConfig;
  /** Turn the line by this angle, in radians. Default 0. */
  angle?: number;
  /** The side of the line with the tip and the value. Default up, turned by `angle`. */
  labelDirection?: number[];
  /** Write numbers at the ticks, on the other side. Default true. */
  addTickLabels?: boolean;
  /** Default 0.17. */
  tickLabelFontSize?: number;
}

/**
 * Slider (ManimGL): shows the value of a `ValueTracker` on a number line. The
 * tip and the number follow the tracker on every frame, so animate the tracker:
 * `play(tracker.animate.setValue(2))`. The picture depends on the tracker's
 * value and on where the line is, and on nothing else.
 */
export class Slider extends VGroup {
  valueTracker: ValueTracker;
  numberLine: NumberLine;
  tip: ArrowTriangleFilledTip;
  /** The value, with its name in front if there is one. */
  label: VGroup;
  decimal: VectorDecimalNumber;
  labelBuff: number;
  labelDirection: number[];
  /** Length of one unit of the line as it was built, to see how much the slider was scaled since. */
  private _unit: number;

  constructor(valueTracker: ValueTracker, config: SliderConfig = {}) {
    if (typeof valueTracker?.getValue !== "function") throw new TypeError("Slider: the first argument must be a ValueTracker.");
    const {
      xRange = [-5, 5], varName, width = 3, arrowWidth = 0.15, arrowLength = 0.15, arrowColor = YELLOW,
      fontSize = 0.25, labelBuff = 0.1, numDecimalPlaces = 2, tickSize = 0.05, angle = 0,
      labelDirection = V.rotateVector(V.UP, angle), addTickLabels = true, tickLabelFontSize = 0.17,
    } = config;
    super();
    this.valueTracker = valueTracker;
    this.labelBuff = labelBuff;
    this.labelDirection = V.normalize(labelDirection);
    const away = V.neg(this.labelDirection);
    this.numberLine = new NumberLine({
      xRange, length: width, tickSize, rotation: angle, includeNumbers: addTickLabels,
      fontSize: tickLabelFontSize, labelDirection: away, lineToNumberBuff: 2 * tickSize, ...config.numberLineConfig,
    });
    this._unit = this._unitNow();
    this.tip = new ArrowTriangleFilledTip({ tipLength: arrowLength, tipWidth: arrowWidth, color: arrowColor, ...config.arrowTipConfig });
    this.tip.rotate(V.angleOf(away) - this.tip.getTipAngle());
    this.decimal = new VectorDecimalNumber(valueTracker.getValue(), { fontSize, numDecimalPlaces, ...config.decimalConfig });
    this.label = new VGroup();
    if (varName != null) {
      // Set with a zero, which tells the size and the place of the value.
      const tex = new MathTex(varName, "=", "0");
      const [name, equals, zero] = tex.submobjects;
      tex.scale((DIGIT_HEIGHT * fontSize) / zero.getHeight());
      name.setColor(arrowColor);
      this.decimal.shift([zero.getLeft()[0] - this.decimal.getLeft()[0], zero.getCenter()[1] - this.decimal.getCenter()[1], 0]);
      this.label.add(name as any, equals as any);
    }
    this.label.add(this.decimal);
    this.add(this.numberLine, this.tip, this.label);
    this.showValue();
    this.addUpdater((m: any) => { m.showValue(); }, {
      hashExtra: (print: Pick<Fingerprinter, "mobject" | "value"> = new Fingerprinter()) =>
        `slider:${this.valueTracker.getValue()}:${this.labelBuff}:${print.value(this.labelDirection)}`,
    });
  }

  /** Put the tip and the number at the tracker's value now. The slider does this itself on every frame. */
  showValue(): this {
    const value = this.valueTracker.getValue();
    this.tip.shift(V.sub(this.numberLine.numberToPoint(value), this.tip.getTipPoint()));
    this.decimal.setValue(value);
    // The digits are new and have the size they were made with.
    const scale = this._unitNow() / this._unit;
    if (Math.abs(scale - 1) > 1e-9) this.decimal.scale(scale, { aboutPoint: this.decimal.getBoundaryPoint(this.decimal.edgeToFix) });
    this.label.nextTo(this.tip, this.labelDirection, this.labelBuff * scale);
    return this;
  }

  private _unitNow(): number {
    return V.length(V.sub(this.numberLine.numberToPoint(1), this.numberLine.numberToPoint(0)));
  }
}
