import { Color } from "./color.ts";
import type { ColorLike } from "./types.ts";
import { CSS_NAMED_COLORS } from "./css_colors.ts";
import { registry } from "../plugins/registry.ts";

/** The red, green and blue of a background colour, 0 to 255. Black for "transparent". */
export function backgroundRgb(background: any): [number, number, number] {
  if (typeof background === "string" && background.trim().toLowerCase() === "transparent") return [0, 0, 0];
  const { r, g, b } = Color.parse(background ?? "#000000");
  return [r, g, b].map((v) => (Number.isFinite(v) ? Math.round(Math.max(0, Math.min(1, v)) * 255) : 0)) as [number, number, number];
}

/** The alpha of a background colour, 0 to 1. Something that cannot be read as a colour counts as opaque. */
export function backgroundAlpha(background: any): number {
  if (typeof background === "string" && background.trim().toLowerCase() === "transparent") return 0;
  const { a } = Color.parse(background ?? "#000000");
  return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
}

// rgb(255, 0, 0), hsl(120deg 50% 50% / 0.5): three numbers, and one more for the opacity.
const NUMBER = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:%|deg)?";
const FUNCTION = new RegExp(`^(?:rgb|hsl)a?\\(\\s*${NUMBER}(?:[\\s,]+${NUMBER}){2}(?:[\\s,/]+${NUMBER})?\\s*\\)$`, "i");

/** A background color as a text that every renderer reads. A text that is no color is an error, and not black. */
export function backgroundText(color: ColorLike | Color): string {
  if (typeof color === "string") {
    color = color.trim();
    if (color.toLowerCase() === "transparent") return "transparent";
    const known = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) || FUNCTION.test(color) ||
      registry.colors.get(color) != null || Object.hasOwn(CSS_NAMED_COLORS, color.toLowerCase());
    if (!known) throw new TypeError(`${JSON.stringify(color)} is not a color: take a name such as "navy", "#rrggbb", or "#rrggbbaa" for one with an opacity`);
  } else if (color == null || typeof color !== "object") throw new TypeError(`${String(color)} is not a color`);
  const c = Color.parse(color);
  return c.toHex(c.a < 1);
}
