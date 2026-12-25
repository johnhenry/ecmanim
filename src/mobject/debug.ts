// Debug helpers: indexLabels, familyTree and printFamily.
// Ports of Manim CE manim/utils/debug.py (index_labels, print_family).

import { Mobject } from "./Mobject.ts";
import { VGroup } from "./VMobject.ts";
import { Text } from "./text/Text.ts";
import type { TextConfig } from "./text/Text.ts";
import { RasterInteger } from "./value_tracker.ts";
import type { ColorLike } from "../core/types.ts";

export interface IndexLabelsOptions extends TextConfig {
  /** Height of each label in scene units. Default 0.15 (CE `label_height`). */
  labelHeight?: number;
  /** Width of the outline drawn behind each digit. Default 5 (CE `background_stroke_width`). */
  backgroundStrokeWidth?: number;
  /** Colour of that outline. Default black (CE `background_stroke_color`). */
  backgroundStrokeColor?: ColorLike;
  /**
   * Build each label as a `RasterInteger` (canvas text) instead of vector `Text`.
   * Cheaper for a mobject with hundreds of parts, but canvas text has no
   * outline, so the two `backgroundStroke*` options do nothing.
   */
  raster?: boolean;
}

/**
 * Manim CE `index_labels(mobject, label_height, background_stroke_width,
 * background_stroke_color, **kwargs)`: a `VGroup` holding one small number
 * per submobject of `mobject`, each centred on its submobject, so you can see
 * which index is which (for example the glyphs of a `MathTex` before
 * `TransformMatchingTex`, or the parts of an SVG). `labels.submobjects[i]`
 * labels `mobject.submobjects[i]`. Other options are passed to each label's
 * constructor (`color`, `font`, ...).
 */
export function indexLabels(mobject: Mobject, options: IndexLabelsOptions = {}): VGroup {
  const {
    labelHeight = 0.15,
    backgroundStrokeWidth = 5,
    backgroundStrokeColor = "#000000",
    raster = false,
    ...labelConfig
  } = options;
  const labels = new VGroup();
  mobject.submobjects.forEach((submob, n) => {
    let label: Mobject;
    if (raster) {
      label = new RasterInteger(n, labelConfig as any);
    } else {
      const text = new Text(String(n), labelConfig);
      text.setBackgroundStroke({ color: backgroundStrokeColor, width: backgroundStrokeWidth });
      label = text;
    }
    const height = label.getHeight();
    if (height > 0 && labelHeight > 0) label.scale(labelHeight / height);
    label.moveTo(submob.getCenter());
    labels.add(label as any);
  });
  return labels;
}

/**
 * The family of `mobject` as an indented outline, one line per mobject: its
 * index in its parent, its class, its `name` when that differs from the
 * class, and how many submobjects it has. `printFamily` prints this string.
 *
 * ```
 * VGroup (2 submobjects)
 *   [0] Circle
 *   [1] VGroup "pair" (2 submobjects)
 *     [0] Square
 *     [1] Dot
 * ```
 */
export function familyTree(mobject: Mobject, options: { indent?: string } = {}): string {
  const indent = options.indent ?? "  ";
  const lines: string[] = [];
  const seen = new Set<Mobject>();
  const visit = (mob: Mobject, depth: number, index: number | null): void => {
    const cls = mob.constructor?.name || "Mobject";
    const name = mob.name && mob.name !== cls ? ` ${JSON.stringify(mob.name)}` : "";
    const n = mob.submobjects.length;
    const count = n ? ` (${n} submobject${n === 1 ? "" : "s"})` : "";
    const prefix = indent.repeat(depth) + (index == null ? "" : `[${index}] `);
    if (seen.has(mob)) {
      lines.push(`${prefix}${cls}${name} (already listed)`);
      return;
    }
    seen.add(mob);
    lines.push(`${prefix}${cls}${name}${count}`);
    mob.submobjects.forEach((sub, i) => visit(sub, depth + 1, i));
  };
  visit(mobject, 0, null);
  return lines.join("\n");
}

/** Manim's `print_family(mobject)`: log {@link familyTree} to the console. Returns the string it printed. */
export function printFamily(mobject: Mobject, options: { indent?: string } = {}): string {
  const tree = familyTree(mobject, options);
  console.log(tree);
  return tree;
}
