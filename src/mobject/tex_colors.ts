// The colors of TeX (#153): `\color`, `\textcolor` and `\definecolor` with the names, models and mixes of xcolor.
// MathJax knows few of them, so they are turned into "#rrggbb" before it sees them.

import { Color } from "../core/color.ts";
import { logMessage } from "../core/log.ts";

/** The names of xcolor. Some have another color in CSS. */
const NAMES: Record<string, number[]> = {
  red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], cyan: [0, 1, 1], magenta: [1, 0, 1], yellow: [1, 1, 0], black: [0, 0, 0], white: [1, 1, 1],
  gray: [0.5, 0.5, 0.5], darkgray: [0.25, 0.25, 0.25], lightgray: [0.75, 0.75, 0.75], brown: [0.75, 0.5, 0.25], lime: [0.75, 1, 0], olive: [0.5, 0.5, 0],
  orange: [1, 0.5, 0], pink: [1, 0.75, 0.75], purple: [0.75, 0, 0.25], teal: [0, 0.5, 0.5], violet: [0.5, 0, 0.5],
};
type Defined = Map<string, number[]>;

const warned = new Set<string>();
function warnColor(color: string): void {
  if (warned.has(color)) return;
  warned.add(color);
  logMessage("WARNING", `MathTex: the color ${JSON.stringify(color)} is not known, so its part has the normal color.`);
}

/** `rgb`, `RGB`, `HTML`, `gray`, `cmy` and `cmyk`. */
function ofModel(model: string, spec: string): number[] | null {
  if (model === "HTML") return /^[0-9a-f]{6}$/i.test(spec.trim()) ? [0, 2, 4].map((i) => parseInt(spec.trim().slice(i, i + 2), 16) / 255) : null;
  const n = spec.split(",").map((s) => (s.trim() ? Number(s) : NaN)), most = model === "RGB" ? 255 : 1;
  const count = new Map([["rgb", 3], ["RGB", 3], ["cmy", 3], ["gray", 1], ["cmyk", 4]]).get(model);
  if (n.length !== count || !n.every((x) => x >= 0 && x <= most)) return null;
  if (model === "gray") return [n[0], n[0], n[0]];
  if (model === "cmy" || model === "cmyk") return n.slice(0, 3).map((x) => 1 - Math.min(1, x + (n[3] ?? 0)));
  return n.map((x) => x / most);
}

function named(name: string, defined?: Defined): number[] | null {
  const own = defined?.get(name) ?? (Object.hasOwn(NAMES, name) ? NAMES[name] : null);
  if (own) return own;
  const c = Color.named(name);
  return c && [c.r, c.g, c.b];
}

/** `red`, `#ff0000`, or a mix such as `red!30!blue` and `red!30`, which has white for the rest. */
function rgbOf(spec: string, defined?: Defined): number[] | null {
  const [first, ...rest] = spec.split("!").map((s) => s.trim());
  let rgb = named(first, defined);
  for (let i = 0; i < rest.length && rgb; i += 2) {
    const share = rest[i] ? Number(rest[i]) / 100 : NaN, other = rest[i + 1] === undefined ? NAMES.white : named(rest[i + 1], defined);
    rgb = share >= 0 && share <= 1 && other ? rgb.map((x, k) => x * share + other[k] * (1 - share)) : null;
  }
  return rgb;
}

const hex = (rgb: number[]): string => `#${rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;

/** @internal The color that MathJax gave a glyph, or `null` with a warning. */
export function colorOfFill(fill: string): Color | null {
  const rgb = rgbOf(fill);
  if (!rgb) warnColor(fill);
  return rgb && new Color(rgb[0], rgb[1], rgb[2]);
}

const DEFINE = /\\definecolor\s*\{([^{}]*)\}\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g;
const USE = /\\(color|textcolor)\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g;

/**
 * @internal The TeX with colors that MathJax can read. `definitions` is the preamble of a template. Its own
 * `\definecolor` are taken out, so that they count for this text only.
 */
export function withTexColors(tex: string, definitions = ""): { tex: string; definitions: string } {
  if (!/\\(?:definecolor|color|textcolor)(?![a-zA-Z])/.test(tex + definitions)) return { tex, definitions };
  const defined: Defined = new Map();
  const read = (model: string, spec: string): number[] | null => (model === "named" ? rgbOf(spec, defined) : ofModel(model, spec));
  const define = (keep: boolean) => (_: string, name: string, model: string, spec: string): string => {
    const rgb = read(model.trim(), spec);
    if (!rgb) { warnColor(`${spec} (${model})`); return ""; }
    defined.set(name.trim(), rgb);
    return keep ? `\\definecolor{${name.trim()}}{RGB}{${rgb.map((x) => Math.round(x * 255)).join(",")}}` : "";
  };
  const use = (all: string, command: string, model: string | undefined, spec: string): string => {
    if (/^\s*#\d?\s*$/.test(spec)) return all; // of a macro with a color as its argument
    const rgb = model ? read(model.trim(), spec) : rgbOf(spec, defined);
    if (rgb) return `\\${command}{${hex(rgb)}}`;
    // A plain name can be one of MathJax, or of an earlier \definecolor. What is unknown there too ends in colorOfFill().
    if (!model && !spec.includes("!")) return all;
    warnColor(model ? `${spec} (${model})` : spec);
    return `\\${command}{currentColor}`;
  };
  const before = definitions.replace(DEFINE, define(false)).replace(USE, use);
  return { tex: tex.replace(DEFINE, define(true)).replace(USE, use), definitions: before };
}
