// Labeled lines/arrows: a Line or Arrow carrying a label at a proportion along
// it, inside a small background frame. Mirrors ManimCommunity's
// manim/mobject/geometry/labeled.py (LabeledLine, LabeledArrow).

import type { VMobject, VMobjectConfig } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { Line, Arrow } from "./geometry.ts";
import type { LineConfig, ArrowConfig } from "./geometry.ts";
import { Text } from "./text/Text.ts";
import { BackgroundRectangle, SurroundingRectangle } from "./shape_matchers.ts";
import type { BackgroundRectangleConfig, SurroundingRectangleConfig } from "./shape_matchers.ts";
import * as V from "../core/math/vector.ts";

export interface LabeledLineConfig extends LineConfig {
  /** A string, drawn as `Text`, or a mobject such as a `MathTex` / `Tex`, used as it is. */
  label?: string | Mobject;
  labelPosition?: number; // proportion along the line, 0..1
  fontSize?: number;
  frameFill?: string;
  frameFillOpacity?: number;
  labelBuff?: number;
  /** Options for the `Text` built from a string label (CE `label_config`); they win over `fontSize`. */
  labelConfig?: Record<string, any>;
  /** Options for the box behind the label (CE `box_config`); they win over `frameFill`, `frameFillOpacity` and `labelBuff`. */
  boxConfig?: BackgroundRectangleConfig;
  /** Draws an outline around the label with these options (CE `frame_config`,
   *  defaults white, `buff` 0.05, `strokeWidth` 0.5). No outline unless given. */
  frameConfig?: SurroundingRectangleConfig;
}

interface LabelParts {
  label: Text;
  frame: BackgroundRectangle;
  labelFrame?: SurroundingRectangle;
}

/** Build the label, its box and its optional outline, centred on `point`, and add them to `line`. */
function attachLabel(line: VMobject, point: number[], config: LabeledLineConfig): LabelParts {
  const given = config.label ?? "";
  const label = typeof given === "string"
    ? new Text(given, { fontSize: config.fontSize ?? 0.4, ...(config.labelConfig ?? {}) })
    : (given as Text);
  const frame = new BackgroundRectangle(label, {
    buff: config.labelBuff ?? 0.05,
    color: config.frameFill ?? "#000000",
    fillOpacity: config.frameFillOpacity ?? 0.75,
    ...(config.boxConfig ?? {}),
  });
  const parts: LabelParts = { label, frame };
  if (config.frameConfig) {
    parts.labelFrame = new SurroundingRectangle(label, { color: "#FFFFFF", buff: 0.05, strokeWidth: 0.5, ...config.frameConfig });
  }
  label.moveTo(point);
  frame.moveTo(point);
  parts.labelFrame?.moveTo(point);
  line.add(frame, label, ...(parts.labelFrame ? [parts.labelFrame] : []));
  return parts;
}

/** A Line with a framed label placed at a proportion along its length. */
export class LabeledLine extends Line {
  /** The label. Typed as the default `Text`; it is the mobject you passed when `label` was one. */
  label: Text;
  /** The box behind the label. */
  frame: BackgroundRectangle;
  /** The outline around the label, when `frameConfig` was given. */
  declare labelFrame?: SurroundingRectangle;
  labelPosition: number;

  constructor(
    start: number[] = V.LEFT,
    end: number[] = V.RIGHT,
    config: LabeledLineConfig = {},
  ) {
    super(start, end, config);
    this.labelPosition = config.labelPosition ?? 0.5;
    const parts = attachLabel(this, this.pointFromProportion(this.labelPosition), config);
    this.label = parts.label;
    this.frame = parts.frame;
    if (parts.labelFrame) this.labelFrame = parts.labelFrame;
  }

  protected _placeLabel(): this {
    const point = this.pointFromProportion(this.labelPosition);
    this.label.moveTo(point);
    this.frame.moveTo(point);
    this.labelFrame?.moveTo(point);
    return this;
  }
}

export interface LabeledArrowConfig extends ArrowConfig, LabeledLineConfig {}

/** An Arrow with a framed label placed at a proportion along its length. */
export class LabeledArrow extends Arrow {
  /** The label. Typed as the default `Text`; it is the mobject you passed when `label` was one. */
  label: Text;
  /** The box behind the label. */
  frame: BackgroundRectangle;
  /** The outline around the label, when `frameConfig` was given. */
  declare labelFrame?: SurroundingRectangle;
  labelPosition: number;

  constructor(
    start: number[] = V.LEFT,
    end: number[] = V.RIGHT,
    config: LabeledArrowConfig = {},
  ) {
    super(start, end, config);
    this.labelPosition = config.labelPosition ?? 0.5;
    // CE measures from the start to the tip's point, not along the shaft, which stops at the tip's base.
    const parts = attachLabel(this, V.lerp(this.getStart(), this.getEnd(), this.labelPosition), config);
    this.label = parts.label;
    this.frame = parts.frame;
    if (parts.labelFrame) this.labelFrame = parts.labelFrame;
  }
}

// Keep the config interface referenced so it isn't flagged as unused.
export type { VMobjectConfig };
