// Labeled lines/arrows: a Line or Arrow carrying a label at a proportion along
// it, inside a small background frame; the framed Label on its own, and a
// Polygram with one where it has the most room. Mirrors ManimCommunity's
// manim/mobject/geometry/labeled.py.

import { VGroup } from "./VMobject.ts";
import type { VMobject, VMobjectConfig } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { Line, Arrow } from "./geometry.ts";
import type { LineConfig, ArrowConfig } from "./geometry.ts";
import { Text } from "./text/Text.ts";
import { BackgroundRectangle, SurroundingRectangle } from "./shape_matchers.ts";
import type { BackgroundRectangleConfig, SurroundingRectangleConfig } from "./shape_matchers.ts";
import { Polygram } from "./polygram.ts";
import { polylabel } from "../core/math/polylabel.ts";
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

export interface LabelConfig {
  /** Options for the `Text` built from a string (CE `label_config`). */
  labelConfig?: Record<string, any>;
  /** Options for the box behind the label (CE `box_config`; default black and opaque, `buff` 0.05, `strokeWidth` 0.5). */
  boxConfig?: BackgroundRectangleConfig;
  /** Options for the outline around it (CE `frame_config`; default white, `buff` 0.05, `strokeWidth` 0.5). */
  frameConfig?: SurroundingRectangleConfig;
}

/**
 * A label on a box with an outline (CE `Label`). A string is drawn as `Text`,
 * as in `LabeledLine`; pass a `MathTex` for a formula. Unlike `LabeledLine`,
 * the outline is always there.
 */
export class Label extends VGroup {
  /** The text or mobject inside. */
  renderedLabel: Mobject;
  backgroundRect: BackgroundRectangle;
  frame: SurroundingRectangle;

  constructor(label: string | Mobject, config: LabelConfig = {}) {
    super();
    this.renderedLabel = typeof label === "string" ? new Text(label, { fontSize: 0.4, ...(config.labelConfig ?? {}) }) : label;
    this.backgroundRect = new BackgroundRectangle(this.renderedLabel, { buff: 0.05, fillOpacity: 1, strokeWidth: 0.5, ...(config.boxConfig ?? {}) });
    this.frame = new SurroundingRectangle(this.renderedLabel, { color: "#FFFFFF", buff: 0.05, strokeWidth: 0.5, ...(config.frameConfig ?? {}) });
    this.add(this.backgroundRect, this.renderedLabel, this.frame);
  }
}

export interface LabeledPolygramConfig extends VMobjectConfig, LabelConfig {
  label: string | Mobject;
  /** How close to the best place the label must be, in scene units. Default 0.01. */
  precision?: number;
}

/**
 * A `Polygram` with a `Label` at its pole of inaccessibility: the point inside
 * it that is furthest from the outline (CE `LabeledPolygram`). Vertex groups
 * inside another are holes.
 */
export class LabeledPolygram extends Polygram {
  label: Label;
  /** Where the label is. */
  pole: number[];
  /** The radius of the largest circle around `pole` inside the polygram. */
  radius: number;

  constructor(vertexGroups: number[][][], config: LabeledPolygramConfig) {
    const { label, precision, labelConfig, boxConfig, frameConfig, ...style } = config;
    super(vertexGroups, style);
    this.label = new Label(label, { labelConfig, boxConfig, frameConfig });
    const found = polylabel(vertexGroups, precision);
    this.pole = found.point;
    this.radius = found.distance;
    this.label.moveTo(this.pole);
    this.add(this.label);
  }
}

// Keep the config interface referenced so it isn't flagged as unused.
export type { VMobjectConfig };
