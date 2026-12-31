// Paragraph: multiple lines of Text arranged vertically with a shared
// alignment. Mirrors manim.mobject.text.text_mobject.Paragraph. Each argument
// line becomes a Text; `.lines` is a VGroup of those line mobjects, and
// `.chars` has the same lines: `.chars.get(1).get(0)` is the first glyph of the
// second line (vector text; raster text has no glyphs).

import { VGroup } from "../VMobject.ts";
import { Text } from "./Text.ts";
import type { TextConfig } from "./Text.ts";
import * as V from "../../core/math/vector.ts";

type Alignment = "left" | "center" | "right";

export interface ParagraphConfig extends TextConfig {
  lineSpacing?: number;
  alignment?: Alignment;
}

export class Paragraph extends VGroup {
  lines: VGroup;
  chars: VGroup;
  alignment: string;
  lineSpacing: number;

  constructor(...args: any[]) {
    super();

    // The trailing argument may be a config object; the rest are line strings.
    let config: ParagraphConfig = {};
    if (
      args.length &&
      typeof args[args.length - 1] === "object" &&
      args[args.length - 1] !== null &&
      !Array.isArray(args[args.length - 1])
    ) {
      config = args.pop();
    }
    const lineStrings: string[] = args.map((a) => String(a));

    this.alignment = config.alignment ?? "left";
    // manim default line_spacing is derived from font size; -1 means auto.
    this.lineSpacing = config.lineSpacing ?? 0.15;

    const textConfig: TextConfig = { ...config };
    delete (textConfig as any).lineSpacing;
    delete (textConfig as any).alignment;

    const lineMobs = lineStrings.map((s) => new Text(s, textConfig));

    this.lines = new VGroup(...lineMobs);
    this.chars = new VGroup(...lineMobs);

    // Stack the lines vertically.
    for (let i = 1; i < lineMobs.length; i++) {
      lineMobs[i].nextTo(lineMobs[i - 1], V.DOWN, this.lineSpacing);
    }
    this._applyAlignment();

    this.add(...lineMobs);
    this.center();
  }

  /**
   * Align every line to the left, the centre or the right of the paragraph (CE
   * `set_all_lines_alignments`). Lines keep their height; the paragraph has to be level.
   */
  setAllLinesAlignments(alignment: Alignment): this {
    this.lines.submobjects.forEach((_, i) => this.setLineAlignment(alignment, i));
    this.alignment = alignment;
    return this;
  }

  /** Align one line, counted from 0, or from -1 for the last (CE `set_line_alignment`). */
  setLineAlignment(alignment: Alignment, lineNo: number): this {
    if (alignment !== "left" && alignment !== "center" && alignment !== "right") {
      throw new RangeError(`Paragraph: the alignment must be "left", "center" or "right", got ${JSON.stringify(alignment)}`);
    }
    const line = Number.isInteger(lineNo) ? this.lines.submobjects.at(lineNo) : undefined;
    if (!line) throw new RangeError(`Paragraph: there is no line ${lineNo}, there are ${this.lines.submobjects.length}`);
    const at = (m: any): number => (alignment === "left" ? m.getLeft() : alignment === "right" ? m.getRight() : m.getCenter())[0];
    line.shift([at(this) - at(line), 0, 0]);
    return this;
  }

  private _applyAlignment(): void {
    const mobs = this.lines.submobjects;
    if (mobs.length === 0) return;
    if (this.alignment === "left") {
      const x = Math.min(...mobs.map((m) => m.getLeft()[0]));
      for (const m of mobs) m.alignTo([x, 0, 0], V.LEFT);
    } else if (this.alignment === "right") {
      const x = Math.max(...mobs.map((m) => m.getRight()[0]));
      for (const m of mobs) m.alignTo([x, 0, 0], V.RIGHT);
    } else {
      // center: align each line's center x to the group center x.
      const c = this.getCenter()[0];
      for (const m of mobs) {
        const dx = c - m.getCenter()[0];
        m.shift([dx, 0, 0]);
      }
    }
  }
}
