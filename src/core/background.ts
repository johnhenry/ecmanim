import { Color } from "./color.ts";

/** The alpha of a background colour, 0 to 1. Something that cannot be read as a colour counts as opaque. */
export function backgroundAlpha(background: any): number {
  if (typeof background === "string" && background.trim().toLowerCase() === "transparent") return 0;
  const { a } = Color.parse(background ?? "#000000");
  return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
}
