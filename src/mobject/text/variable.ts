// Variable: a labeled, live-updating number bound to a ValueTracker. Mirrors
// manim.mobject.text.numbers.Variable. Layout is  <label> = <number> arranged
// horizontally, the first two as TeX; the number is a DecimalNumber (or Integer) whose value follows
// `this.tracker` via an updater.

import { VGroup } from "../VMobject.ts";
import { Text } from "./Text.ts";
import { MathTex } from "../mathtex.ts";
import { DecimalNumber, ValueTracker } from "../value_tracker.ts";
import type { DecimalNumberConfig } from "../value_tracker.ts";
import * as V from "../../core/math/vector.ts";

export interface VariableConfig extends DecimalNumberConfig {
  varType?: any; // DecimalNumber | Integer constructor
  numDecimalPlaces?: number;
}

/**
 * CE `Variable`: `label` = the number of `tracker`. A string is TeX, set with
 * `MathTex`, so in the browser and in a script without a scene
 * `await initMathTex()` comes first. A mobject is used as it is; with a `Text`
 * the "=" is a `Text` too, and MathJax is not needed.
 */
export class Variable extends VGroup {
  tracker: ValueTracker;
  label: any;
  value: DecimalNumber;
  private _equals: any;

  constructor(value = 0, label: any = "x", config: VariableConfig = {}) {
    super();

    this.tracker = new ValueTracker(value);

    const VarType = config.varType ?? DecimalNumber;
    const numDecimalPlaces = config.numDecimalPlaces ?? 2;

    // The label may be passed as a string or a prebuilt mobject.
    this.label = typeof label === "string" || typeof label === "number"
      ? new MathTex(String(label))
      : label;

    this._equals = this.label instanceof Text ? new Text("=") : new MathTex("=");

    const numConfig: DecimalNumberConfig = { ...config, numDecimalPlaces };
    delete (numConfig as any).varType;
    this.value = new VarType(value, numConfig);

    this.add(this.label, this._equals, this.value);
    this._equals.nextTo(this.label, V.RIGHT, 0.25);
    this.value.nextTo(new VGroup(this.label, this._equals), V.RIGHT, 0.25);
    this.center();

    // Keep the displayed number in sync with the tracker every frame.
    this.value.addUpdater(() => {
      this.value.setValue(this.tracker.getValue());
    });
  }

  getValue(): number {
    return this.tracker.getValue();
  }
}
