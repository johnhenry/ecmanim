// Load an SVG document (as a string) into a VGroup of VMobjects — one per
// drawable element — so an SVG can be animated with Write / Create / Transform
// like any other mobject. Works in Node AND the browser: the SVG is parsed with
// a tiny built-in XML parser (no DOM / DOMParser dependency). Path data is
// turned into cubic-Bezier subpaths via the shared svg_path parser; shapes
// (rect/circle/ellipse/line/poly) are synthesized directly.

import { VMobject, VGroup, radialGradientShape } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Color } from "../core/color.ts";
import { parsePath, parsePathToSubpaths } from "./svg_path.ts";
import { arcBezierPoints } from "../core/math/bezier.ts";
import { Intersection } from "./boolean_ops.ts";
import { boxOf, payForClip, sidesOf } from "./clip_cost.ts";
import type { ClipBudget } from "./clip_cost.ts";
import { MAX_DASHES, dashCount, isDashPattern, makeStrokeDash, outlineLength } from "../core/stroke_dash.ts";
import type { StrokeDash } from "../core/stroke_dash.ts";
import { FRAME_HEIGHT } from "../core/constants.ts";
import type { ColorLike } from "../core/types.ts";
import { logMessage } from "../core/log.ts";

/** A parsed XML element node. */
export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Concatenated direct character data (entity-decoded), for <text>/<tspan>
   *  extraction. Element children's text is NOT included. */
  text?: string;
}

/** Configuration accepted by SVGMobject. */
export interface SVGMobjectConfig {
  height?: number;
  width?: number;
  point?: number[];
  fillColor?: ColorLike;
  strokeColor?: ColorLike;
  color?: ColorLike;
  /**
   * What to do where the file does not say. By default ecmanim's own look is
   * kept: round line caps and joins, stroke width 4, each renderer's fill rule,
   * and `height`/`width` as the size of the drawn shapes. `"svg"` uses the SVG
   * defaults (butt caps, miter joins up to 4 stroke widths, stroke width 1,
   * `nonzero` fills) and
   * makes `height`/`width`/`point` size and place the file's
   * `viewBox`/`width`/`height` box, so its margins are kept.
   */
  fidelity?: "svg" | (string & {});
  /**
   * CE `should_center`. `false` leaves the middle of the drawing where the file
   * has it (with y as in the file: `(50, 20)` stays `(50, 20)`), instead of at
   * the origin. The drawing is turned upright and scaled about it. Without effect together
   * with `point` or `fidelity: "svg"`.
   */
  shouldCenter?: boolean;
  /** CE `stroke_width`: the width of every line, instead of the file's. */
  strokeWidth?: number;
  /**
   * Make the lines as wide in the picture as they are in the file: their
   * widths follow the size of the drawing. Default false: the number in the
   * file is taken as an ecmanim stroke width. `strokeWidth` is not scaled. Under
   * a `transform` that scales x and y differently a line has one, mean width.
   */
  scaleStroke?: boolean;
  [key: string]: any;
}

/** A row-major 2x3 affine [a,b,c,d,e,f]. */
type Affine = [number, number, number, number, number, number];

// ---------------------------------------------------------------------------
// 1. Minimal XML parser -> { tag, attrs, children } tree. Text nodes ignored.
// Handles: elements, self-closing <x/>, nesting, single/double-quoted attrs,
// comments <!-- -->, <?xml ?>, <!DOCTYPE>, and <![CDATA[ ]]> (all skipped, but
// CDATA directly inside <style> is kept as its text).
// ---------------------------------------------------------------------------
export function parseXML(str: string): XmlNode {
  let i = 0;
  const n = str.length;

  // Parse an attribute list starting at i, up to (but not consuming) `>` or `/`.
  const parseAttrs = (): Record<string, string> => {
    const attrs: Record<string, string> = {};
    while (i < n) {
      // skip whitespace
      while (i < n && /\s/.test(str[i])) i++;
      if (i >= n || str[i] === ">" || str[i] === "/") break;
      // attribute name
      let name = "";
      while (i < n && !/[\s=/>]/.test(str[i])) name += str[i++];
      while (i < n && /\s/.test(str[i])) i++;
      let value = "";
      if (str[i] === "=") {
        i++; // consume '='
        while (i < n && /\s/.test(str[i])) i++;
        const q = str[i];
        if (q === '"' || q === "'") {
          i++; // opening quote
          while (i < n && str[i] !== q) value += str[i++];
          i++; // closing quote
        } else {
          while (i < n && !/[\s/>]/.test(str[i])) value += str[i++];
        }
      }
      if (name) attrs[name] = decodeEntities(value);
    }
    return attrs;
  };

  // The elements that are open, each with its children and direct character data
  // so far. Not by recursion, so that the depth of a file has no limit.
  const root: XmlNode = { tag: "", attrs: {}, children: [], text: "" };
  const open: XmlNode[] = [root];
  const close = (): void => {
    const node = open.pop()!;
    node.text = decodeEntities(node.text!);
  };
  while (i < n) {
    const parent = open[open.length - 1];
    if (str[i] !== "<") { parent.text += str[i++]; continue; }
    // Comment / declaration / CDATA — skip wholesale.
    if (str.startsWith("<!--", i)) { i = skipTo(str, i, "-->"); continue; }
    if (str.startsWith("<![CDATA[", i)) {
      const end = skipTo(str, i, "]]>");
      // Drawing programs wrap a stylesheet in CDATA.
      if (parent.tag === "style") parent.text += str.slice(i + 9, end).replace(/\]\]>$/, "");
      i = end;
      continue;
    }
    if (str[i + 1] === "?") { i = skipTo(str, i, "?>"); continue; }
    if (str[i + 1] === "!") { i = skipTo(str, i, ">"); continue; } // <!DOCTYPE ...>
    if (str[i + 1] === "/") { // close tag
      i = skipTo(str, i, ">");
      if (parent === root) break;
      close();
      continue;
    }
    // Opening tag.
    i++; // consume '<'
    let tag = "";
    while (i < n && !/[\s/>]/.test(str[i])) tag += str[i++];
    const node: XmlNode = { tag, attrs: parseAttrs(), children: [], text: "" };
    parent.children.push(node);
    if (str[i] === "/") i = skipTo(str, i, ">"); // self-closing
    else { i++; open.push(node); } // consume '>'
  }
  while (open.length > 1) close();

  const roots = root.children;
  // Return the first real element (usually <svg>); fall back to a wrapper.
  const svg = roots.find((r) => r.tag === "svg") || roots[0];
  return svg || { tag: "svg", attrs: {}, children: [] };
}

// Advance past the next occurrence of `end`, returning the index after it.
function skipTo(str: string, from: number, end: string): number {
  const idx = str.indexOf(end, from);
  return idx === -1 ? str.length : idx + end.length;
}

// Decode the handful of XML entities that appear in attribute values.
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// ---------------------------------------------------------------------------
// 2. Transform parsing. Affines are row-major [a,b,c,d,e,f] mapping
//    (x,y) -> (a*x + c*y + e, b*x + d*y + f) — matching SVG matrix(a b c d e f).
// ---------------------------------------------------------------------------
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

// Multiply two affines: apply `child` first, then `parent` (result = parent*child).
export function compose(parent: Affine, child: Affine): Affine {
  const [a, b, c, d, e, f] = parent;
  const [a2, b2, c2, d2, e2, f2] = child;
  return [
    a * a2 + c * b2,
    b * a2 + d * b2,
    a * c2 + c * d2,
    b * c2 + d * d2,
    a * e2 + c * f2 + e,
    b * e2 + d * f2 + f,
  ];
}

function applyAffine(m: Affine, x: number, y: number): number[] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

// Parse an SVG transform attribute (chained translate/scale/rotate/matrix) into
// one composed affine.
export function parseTransform(str: string): Affine {
  if (!str) return IDENTITY.slice() as Affine;
  let m = IDENTITY.slice() as Affine;
  const re = /(translate|scale|rotate|matrix)\s*\(([^()]*)\)/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    const kind = match[1];
    const nums = match[2].split(/[\s,]+/).filter((s) => s.length).map(Number);
    let t: Affine = IDENTITY.slice() as Affine;
    if (kind === "translate") {
      t = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
    } else if (kind === "scale") {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      t = [sx, 0, 0, sy, 0, 0];
    } else if (kind === "rotate") {
      const rad = ((nums[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const rot: Affine = [cos, sin, -sin, cos, 0, 0];
      if (nums.length >= 3) {
        // rotate(deg, cx, cy) = translate(cx,cy) * rot * translate(-cx,-cy)
        const cx = nums[1], cy = nums[2];
        t = compose(compose([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
      } else {
        t = rot;
      }
    } else if (kind === "matrix") {
      t = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    }
    m = compose(m, t);
  }
  return m;
}

// ---------------------------------------------------------------------------
// 3. Style handling. SVG defaults: fill black (opaque), no stroke. Presentation
//    attributes are overridden by inline `style="..."`. Style inherits down the
//    tree; children override parents.
// ---------------------------------------------------------------------------
const DRAWABLE = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);

// Definition-only containers: their contents are referenced (by id, via
// url(#id)/clip-path) rather than rendered in place. Previously NOT excluded
// from the render walk, so e.g. a <rect> inside a <clipPath> was incorrectly
// drawn as ordinary visible content.
const NON_RENDERING_CONTAINERS = new Set([
  "defs", "clipPath", "linearGradient", "radialGradient", "symbol", "mask", "pattern",
]);

/** Longer values than this say nothing that a shorter one does not. */
const MAX_VALUE_LENGTH = 1000;

// A value that every shape in a group, and every copy of an element, reads
// again: without needless spaces and digits, and not longer than any real one.
function shorten(value: string): string {
  if (value.length <= 200) return value;
  value = value.trim();
  if (value.startsWith("url(")) return value; // the name of an element, see `nameIn`
  return value.replace(/\s+/g, " ").replace(/[\d.]{40,}/g, (n) => {
    const x = String(Number(n));
    return /^[\d.]+$/.test(x) ? x : n;
  }).slice(0, MAX_VALUE_LENGTH);
}
/** The attributes that are read once for an element, or may be long. */
const READ_ONCE = new Set(["d", "points", "style", "class", "id", "href", "xlink:href", "transform", "gradientTransform", "stroke-dasharray"]);

/** `read`, once for each element. */
function perNode<T>(read: (node: XmlNode) => T): (node: XmlNode) => T {
  const known = new WeakMap<XmlNode, { value: T }>();
  return (node) => {
    let entry = known.get(node);
    if (!entry) known.set(node, (entry = { value: read(node) }));
    return entry.value;
  };
}

/** `root` and everything in it, in the order of the document. */
function* allNodes(root: XmlNode): Generator<XmlNode> {
  const next = [root];
  while (next.length) {
    const node = next.pop()!;
    yield node;
    for (let k = (node.children?.length ?? 0) - 1; k >= 0; k--) next.push(node.children[k]);
  }
}

// Walk the whole tree once (regardless of tag) recording every id'd node, so
// url(#id)/clip-path references can resolve regardless of document order
// (SVG allows a reference to appear before its <defs> definition).
function collectDefs(root: XmlNode): Map<string, XmlNode> {
  const defs = new Map<string, XmlNode>();
  for (const node of allNodes(root)) if (node.attrs?.id) defs.set(node.attrs.id, node);
  return defs;
}

// Parse a CSS style string ("fill:#f00;stroke:none") into a plain object.
function parseStyleString(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s) return out;
  for (const decl of s.split(";")) {
    const idx = decl.indexOf(":");
    if (idx === -1) continue;
    const k = decl.slice(0, idx).trim();
    const v = decl.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

/** Computes a node's own style props: presentation attributes, then `<style>` rules, then inline style. */
type StyleReader = (node: XmlNode) => Record<string, string>;

const STYLE_KEYS = [
  "fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "opacity",
  "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset",
  "stop-color", "stop-opacity", "color",
];

/** A tag, an id and classes that one element has to have. */
interface CssCompound {
  tag: string | null;
  id: string | null;
  classes: string[];
}

interface CssRule extends CssCompound {
  /** What has to be above the element, the nearest last; `child` when the next one is directly inside it. */
  above: Array<CssCompound & { child: boolean }>;
  specificity: number;
  decls: Record<string, string>;
  important: Record<string, string>;
}

// Comments become spaces; one that is never closed runs to the end. By hand,
// as a regular expression rescans the rest of the text from every open "/*".
function stripCssComments(css: string): string {
  let out = "", i = 0;
  for (;;) {
    const start = css.indexOf("/*", i);
    if (start === -1) return out + css.slice(i);
    out += css.slice(i, start) + " ";
    const end = css.indexOf("*/", start + 2);
    if (end === -1) return out;
    i = end + 2;
  }
}

// The value in "<value> !important", or null for a value without the flag. By
// hand too: a regular expression takes quadratic time on a long run of spaces.
function importantValue(value: string): string | null {
  const v = value.trimEnd();
  if (v.slice(-9).toLowerCase() !== "important") return null;
  const rest = v.slice(0, -9).trimEnd();
  return rest.endsWith("!") ? rest.slice(0, -1).trimEnd() : null;
}

/** Declarations by lower-case name, those marked `!important` apart and without the flag. */
function splitImportant(style: Record<string, string>): { decls: Record<string, string>; important: Record<string, string> } {
  const decls: Record<string, string> = {}, important: Record<string, string> = {};
  for (const [k, v] of Object.entries(style)) {
    const forced = importantValue(v);
    if (forced !== null) important[k.toLowerCase()] = forced;
    else decls[k.toLowerCase()] = v;
  }
  return { decls, important };
}

/** Selectors with more parts than this are not read. */
const MAX_SELECTOR_PARTS = 16;
/** How many rules the elements of a file are tried against, all together. */
const MAX_RULE_TRIES = 2_000_000;
/** How many ancestors, and class names on them, the rules of a file can look at, all together. */
const MAX_ANCESTOR_STEPS = 5_000_000;

function parseCompound(text: string): CssCompound | null {
  const m = /^(\*|[A-Za-z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(text);
  if (!m || m[0] === "") return null;
  const parts = m[2].match(/[.#][\w-]+/g) ?? [];
  const ids = parts.filter((t) => t[0] === "#").map((t) => t.slice(1));
  if (ids.length > 1) return null;
  return { tag: m[1] && m[1] !== "*" ? m[1] : null, id: ids[0] ?? null, classes: parts.filter((t) => t[0] === ".").map((t) => t.slice(1)) };
}

// `g.a > .b path` as its compounds, or null for a selector that is not read.
function parseSelector(text: string): Omit<CssRule, "decls" | "important"> | null {
  const tokens = text.replace(/>/g, " > ").trim().split(/\s+/);
  if (tokens.length > 2 * MAX_SELECTOR_PARTS) return null;
  const chain: Array<CssCompound & { child: boolean }> = [];
  let expected = true; // a compound, as at the start and after ">"
  for (const token of tokens) {
    if (token === ">") {
      if (expected) return null;
      chain[chain.length - 1].child = true;
      expected = true;
      continue;
    }
    const compound = parseCompound(token);
    if (!compound) return null;
    chain.push({ ...compound, child: false });
    expected = false;
  }
  if (expected || chain.length > MAX_SELECTOR_PARTS) return null;
  const specificity = chain.reduce((n, c) => n + (c.id ? 1e6 : 0) + c.classes.length * 1e3 + (c.tag ? 1 : 0), 0);
  const { child: _child, ...subject } = chain.pop()!;
  return { ...subject, above: chain, specificity };
}

// Read the tree's <style> blocks. Only selectors made of a tag, an id and
// classes are understood (`path`, `.a`, `#b`, `rect.a.b`, `*`), also one inside
// another (`.a .b`, `.a > .b`), and comma lists of them; a rule with a sibling
// combinator, an attribute selector or a pseudo-class
// is skipped, and so is everything inside an at-rule such as @media. Returned
// in cascade order: by specificity, then by position.
function collectCssRules(root: XmlNode): CssRule[] {
  let css = "";
  for (const node of allNodes(root)) if (node.tag === "style") css += (node.text ?? "") + "\n";
  const rules: CssRule[] = [];
  if (!css.trim()) return rules;
  css = stripCssComments(css);

  let i = 0, semi = -2;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    // Looked up again only once passed: a file without any must not be searched to its end per rule.
    if (semi !== -1 && semi < i) semi = css.indexOf(";", i);
    // A statement without a block (@import, @charset).
    if (semi !== -1 && (open === -1 || semi < open)) { i = semi + 1; continue; }
    if (open === -1) break;
    let depth = 1, end = open + 1;
    while (end < css.length && depth > 0) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}") depth--;
      end++;
    }
    const prelude = css.slice(i, open).trim();
    const body = css.slice(open + 1, depth === 0 ? end - 1 : end);
    i = end;
    if (prelude.startsWith("@") || body.includes("{")) continue;
    const { decls, important } = splitImportant(parseStyleString(body));
    // Every element that the rule matches reads these again.
    for (const values of [decls, important]) for (const k in values) if (k !== "stroke-dasharray") values[k] = shorten(values[k]);
    for (const selector of prelude.split(",")) {
      const parsed = parseSelector(selector);
      if (parsed) rules.push({ ...parsed, decls, important });
    }
  }
  return rules.sort((a, b) => a.specificity - b.specificity); // stable: ties keep file order
}

function makeStyleReader(rules: CssRule[], root: XmlNode): StyleReader {
  const parents = new Map<XmlNode, XmlNode>();
  if (rules.some((r) => r.above.length > 0)) {
    for (const node of allNodes(root)) for (const child of node.children || []) parents.set(child, node);
  }
  let steps = 0, tries = 0, warned = false;
  const tooLong = (what: "rules" | "nested selectors"): void => {
    if (!warned) logMessage("WARNING", `[ecmanim] SVGMobject: the ${what} of the file's <style> take too long; the rest of them are ignored.`);
    warned = true;
  };
  // Every rule under one thing that its element must have: the id, else a
  // class, else the tag, else nothing ("*"). By place in the cascade.
  const index = new Map<string, number[]>();
  rules.forEach((r, at) => {
    const key = r.id !== null ? `#${r.id}` : r.classes.length ? `.${r.classes[0]}` : r.tag ?? "*";
    const list = index.get(key);
    if (list) list.push(at);
    else index.set(key, [at]);
  });
  // The rules an element can match, in the order of the cascade.
  const rulesFor = (node: XmlNode): CssRule[] => {
    if (rules.length === 0) return [];
    const keys = new Set([`#${node.attrs?.id}`, ...[...classesOf(node)].map((name) => `.${name}`), node.tag, "*"]);
    const lists = [...keys].map((key) => index.get(key)).filter((list) => list !== undefined);
    for (const list of lists) tries += list.length;
    if (tries > MAX_RULE_TRIES) { tooLong("rules"); return []; }
    const places = lists.length === 1 ? lists[0] : lists.flat().sort((a, b) => a - b);
    return places.map((at) => rules[at]);
  };
  const classSets = new Map<XmlNode, Set<string>>();
  const classesOf = (node: XmlNode): Set<string> => {
    let classes = classSets.get(node);
    if (!classes) {
      classSets.set(node, classes = new Set(node.attrs?.class ? node.attrs.class.split(/\s+/) : []));
      steps += classes.size;
    }
    return classes;
  };
  const isMatch = (c: CssCompound, node: XmlNode): boolean => {
    if ((c.tag !== null && c.tag !== node.tag) || (c.id !== null && c.id !== node.attrs?.id)) return false;
    if (c.classes.length === 0) return true;
    steps += c.classes.length;
    const classes = classesOf(node);
    return c.classes.every((name) => classes.has(name));
  };
  // Walk up once. `open[k]`: everything after above[k] has been found, so an
  // element may be matched against it; a child combinator asks for the next one up.
  const isInside = (rule: CssRule, node: XmlNode): boolean => {
    const { above } = rule;
    if (above.length === 0) return true;
    let open = above.map((_, k) => k === above.length - 1);
    for (let at = parents.get(node); at; at = parents.get(at)) {
      if (++steps > MAX_ANCESTOR_STEPS) {
        tooLong("nested selectors");
        return false;
      }
      const next = above.map((c, k) => open[k] && !c.child); // still looked for further up
      for (let k = 0; k < above.length; k++) {
        if (!open[k] || !isMatch(above[k], at)) continue;
        if (k === 0) return true;
        next[k - 1] = true;
      }
      open = next;
      if (!open.includes(true)) return false;
    }
    return false;
  };
  const read = new Map<XmlNode, Record<string, string>>(); // a <use> comes back to the same elements
  return (node) => {
    const known = read.get(node);
    if (known) return known;
    const attrs = node.attrs || {};
    const props: Record<string, string> = {};
    const layer = (from: Record<string, string>) => {
      for (const k of STYLE_KEYS) if (from[k] !== undefined) props[k] = from[k];
    };
    layer(attrs);
    const matching = rulesFor(node).filter((r) => isMatch(r, node) && isInside(r, node));
    for (const r of matching) layer(r.decls);
    const inline = splitImportant(attrs.style ? parseStyleString(attrs.style) : {});
    layer(inline.decls);
    for (const r of matching) layer(r.important);
    layer(inline.important);
    // Back to the parent's value: `inherit`, and `color: currentColor`, which means the same.
    for (const k of Object.keys(props)) {
      const v = props[k].trim().toLowerCase();
      if (v === "inherit" || (k === "color" && v === "currentcolor")) delete props[k];
    }
    for (const k in props) if (k !== "stroke-dasharray") props[k] = shorten(props[k]);
    read.set(node, props);
    return props;
  };
}

// A keyword property's value when it is one of `allowed`, else undefined.
function keyword<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  const v = value?.trim().toLowerCase() as T;
  return allowed.includes(v) ? v : undefined;
}

/** A dash or gap: a number, with or without a unit, or a percentage (of the viewport). */
interface DashLength { value: number; percent: boolean }

/** Longer `stroke-dasharray` lists than this are not read. */
const MAX_DASH_ENTRIES = 1000;
/** The most dashes of all shapes of a file, and the most numbers in their patterns. */
const MAX_FILE_DASHES = 20_000;
const MAX_FILE_DASH_ENTRIES = 500_000;

function parseDashLength(token: string): DashLength | null {
  const value = parseFloat(token);
  return Number.isFinite(value) ? { value, percent: token.endsWith("%") } : null;
}

// A `stroke-dasharray` value; null for `none` and for a list that is not valid.
function parseDashList(value: string): DashLength[] | null {
  const list = value.trim().split(/[\s,]+/);
  if (list.length > MAX_DASH_ENTRIES) return null;
  const lengths = list.map(parseDashLength);
  return lengths.every((l) => l !== null) ? (lengths as DashLength[]) : null;
}

// Parse a color token: none / #rgb / #rrggbb (with or without the '#') /
// rgb()/rgba()/hsl()/hsla() / a CSS color name / currentColor, which is the
// value of the `color` property and black without one. Returns { color, isNone }.
function parseColorToken(tok: string | null | undefined, currentColor?: string): { color: Color | null; isNone: boolean } {
  if (tok == null) return { color: null, isNone: false };
  const t = String(tok).slice(0, MAX_VALUE_LENGTH).trim().toLowerCase(); // only a url() is longer
  if (t === "none" || t === "transparent") return { color: null, isNone: true };
  if (t === "currentcolor") return parseColorToken(currentColor ?? "#000000");
  // Functional notation, CSS names and hex: Color.parse handles all of them.
  return { color: Color.parse(t), isNone: false };
}

// Turn an inherited+merged style object into VMobject fill/stroke values.
function resolveStyle(
  style: Record<string, string>,
  overrideFill: ColorLike | null,
  overrideStroke: ColorLike | null,
  defaultStrokeWidth = 4,
): { fillColor: Color; fillOpacity: number; strokeColor: Color; strokeWidth: number; strokeOpacity: number } {
  const fillTok = style.fill;                       // may be undefined -> SVG default black
  const strokeTok = style.stroke;                   // undefined -> no stroke
  const groupOpacity = style.opacity !== undefined ? Number(style.opacity) : 1;

  // Fill: default is black & opaque. `none` -> transparent.
  let fillColor = Color.parse("#000000");
  let fillOpacity = 1;
  const f = parseColorToken(fillTok === undefined ? "#000000" : fillTok, style.color);
  if (f.isNone) { fillOpacity = 0; }
  else if (f.color) { fillColor = f.color; fillOpacity = 1; }
  if (style["fill-opacity"] !== undefined) fillOpacity = Number(style["fill-opacity"]);

  // Stroke: default is none.
  let strokeColor = Color.parse("#000000");
  let strokeOpacity = 0;
  let strokeWidth = 0;
  if (strokeTok !== undefined) {
    const s = parseColorToken(strokeTok, style.color);
    if (s.isNone) { strokeOpacity = 0; strokeWidth = 0; }
    else if (s.color) { strokeColor = s.color; strokeOpacity = 1; strokeWidth = defaultStrokeWidth; }
  }
  if (style["stroke-width"] !== undefined) strokeWidth = parseFloat(style["stroke-width"]);
  if (style["stroke-opacity"] !== undefined) strokeOpacity = Number(style["stroke-opacity"]);

  // Config-level overrides win over the SVG's own colors.
  if (overrideFill != null) { fillColor = Color.parse(overrideFill); if (fillOpacity === 0) fillOpacity = 1; }
  if (overrideStroke != null) { strokeColor = Color.parse(overrideStroke); }

  // Group opacity multiplies both channels.
  fillOpacity *= groupOpacity;
  strokeOpacity *= groupOpacity;

  return { fillColor, fillOpacity, strokeColor, strokeWidth, strokeOpacity };
}

// ---------------------------------------------------------------------------
// Geometry helpers: build flat cubic-Bezier subpaths (y-down space) for each
// primitive, so the same "apply affine + flip Y" path handles everything.
// ---------------------------------------------------------------------------
const num = (v: string | undefined, d = 0): number => { const x = parseFloat(v as string); return Number.isFinite(x) ? x : d; };

// Corner list -> single closed/open cubic subpath (straight segments).
function cornersToSubpath(corners: number[][], close: boolean): number[][] {
  if (corners.length === 0) return [];
  const pts = corners.map((c) => [c[0], c[1], 0]);
  const loop = close ? [...pts, pts[0]] : pts;
  const sp = [loop[0]];
  for (let k = 1; k < loop.length; k++) {
    const a = loop[k - 1], b = loop[k];
    sp.push(
      [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, 0],
      [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3, 0],
      [b[0], b[1], 0],
    );
  }
  return sp;
}

// Parse a "x,y x,y ..." points string into [[x,y],...].
function parsePoints(s: string): number[][] {
  const nums = (s || "").split(/[\s,]+/).filter((t) => t.length).map(Number);
  const pts: number[][] = [];
  for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k], nums[k + 1]]);
  return pts;
}

// A rect's corner radii: a missing (or invalid) rx or ry takes the other's
// value, and neither exceeds half the side.
function rectRadii(attrs: Record<string, string>, w: number, h: number): [number, number] {
  const read = (v: string | undefined): number | null => {
    const x = parseFloat(v as string);
    return Number.isFinite(x) && x >= 0 ? x : null;
  };
  const rx = read(attrs.rx), ry = read(attrs.ry);
  return [Math.min(rx ?? ry ?? 0, w / 2), Math.min(ry ?? rx ?? 0, h / 2)];
}

// Clockwise on screen from the end of the top left corner, as SVG draws it.
function roundedRectSubpath(x: number, y: number, w: number, h: number, rx: number, ry: number): number[][] {
  const K = 0.5522847498307936; // quarter ellipse as one cubic
  const sp: number[][] = [[x + rx, y, 0]];
  const line = (tx: number, ty: number) => {
    const [ax, ay] = sp[sp.length - 1];
    if (Math.abs(tx - ax) < 1e-12 && Math.abs(ty - ay) < 1e-12) return;
    sp.push(...cornersToSubpath([[ax, ay], [tx, ty]], false).slice(1));
  };
  // From the current point to (tx, ty); (cx, cy) is the square corner between them.
  const corner = (cx: number, cy: number, tx: number, ty: number) => {
    const [ax, ay] = sp[sp.length - 1];
    sp.push(
      [ax + (cx - ax) * K, ay + (cy - ay) * K, 0],
      [tx + (cx - tx) * K, ty + (cy - ty) * K, 0],
      [tx, ty, 0],
    );
  };
  const r = x + w, b = y + h;
  line(r - rx, y); corner(r, y, r, y + ry);
  line(r, b - ry); corner(r, b, r - rx, b);
  line(x + rx, b); corner(x, b, x, b - ry);
  line(x, y + ry); corner(x, y, x + rx, y);
  return sp;
}

// Build the y-down subpaths for one drawable element (before any transform).
function elementSubpaths(tag: string, attrs: Record<string, string>): number[][][] {
  switch (tag) {
    case "path":
      return parsePathToSubpaths(attrs.d || "");
    case "rect": {
      const x = num(attrs.x), y = num(attrs.y), w = num(attrs.width), h = num(attrs.height);
      const [rx, ry] = rectRadii(attrs, w, h);
      if (rx > 0 && ry > 0) return [roundedRectSubpath(x, y, w, h, rx, ry)];
      return [cornersToSubpath([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true)];
    }
    case "circle": {
      const cx = num(attrs.cx), cy = num(attrs.cy), r = num(attrs.r);
      return [arcBezierPoints(r, 0, 2 * Math.PI, [cx, cy, 0])];
    }
    case "ellipse": {
      const cx = num(attrs.cx), cy = num(attrs.cy), rx = num(attrs.rx), ry = num(attrs.ry);
      // Unit circle then stretch to (rx, ry) about the center.
      const sp = arcBezierPoints(1, 0, 2 * Math.PI, [0, 0, 0]);
      return [sp.map((p) => [cx + p[0] * rx, cy + p[1] * ry, 0])];
    }
    case "line": {
      const x1 = num(attrs.x1), y1 = num(attrs.y1), x2 = num(attrs.x2), y2 = num(attrs.y2);
      return [cornersToSubpath([[x1, y1], [x2, y2]], false)];
    }
    case "polyline":
      return [cornersToSubpath(parsePoints(attrs.points), false)];
    case "polygon":
      return [cornersToSubpath(parsePoints(attrs.points), true)];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// 3.5 Gradient (<linearGradient> fill) and <clipPath> resolution.
// ---------------------------------------------------------------------------

/** The outlines of a drawable element, in its own coordinates, and whether each is closed. */
function readOutline(node: XmlNode): { subpaths: number[][][]; closed: boolean[] } {
  const attrs = node.attrs || {};
  if (node.tag === "path") return parsePath(attrs.d || "");
  const subpaths = elementSubpaths(node.tag, attrs);
  return { subpaths, closed: subpaths.map(() => node.tag !== "line" && node.tag !== "polyline") };
}
// For elements that are drawn more than once.
const outlineOf = perNode(readOutline);
const transformOf = perNode((node) => parseTransform(node.attrs.transform));
const gradientTransformOf = perNode((node) => parseTransform(node.attrs.gradientTransform));

// Gradient x1/y1/x2/y2 (and clipPath content) commonly use bare fractions or
// percentages of the referencing element's bounding box -- unlike num()'s
// plain parseFloat, "50%" here must become 0.5, not 50.
function pctOrFrac(v: string | undefined, d: number): number {
  if (v == null) return d;
  const s = v.trim();
  if (s.endsWith("%")) { const x = parseFloat(s); return Number.isFinite(x) ? x / 100 : d; }
  const x = parseFloat(s);
  return Number.isFinite(x) ? x : d;
}

// Apply only the linear (rotation/scale/skew) part of an affine to a
// direction vector -- no translation, since a direction isn't a position.
function applyAffineLinear(m: Affine, dx: number, dy: number): number[] {
  return [m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy];
}

// A <stop>'s color, from its attribute, a <style> rule or inline style.
function parseStopColor(stop: XmlNode, styleOf: StyleReader): Color {
  const style = styleOf(stop);
  const { color } = parseColorToken(style["stop-color"] ?? "#000000", style.color);
  return color ?? Color.parse("#000000");
}

/**
 * How many gradient stops the shapes of one file may use together: every shape
 * has all stops of its gradient, in every frame. A shape over it has one color.
 */
const MAX_FILE_GRADIENT_STOPS = 200_000;

/** The gradients of one file, each read once. Shapes with the same one share its colors. */
interface GradientsRead {
  linear: Map<XmlNode, Color[]>;
  radial: Map<XmlNode, { attrs: Record<string, string>; transform: Affine; colors: Color[]; offsets: readonly number[] }>;
  /** The stops of an element, also for the gradients whose `href` names it. */
  stops: Map<XmlNode, { colors: Color[]; offsets: readonly number[] }>;
  /** The ids in the values of `fill`, for a <linearGradient> and for a <radialGradient>. */
  names: [Names, Names];
}

/** The id that a `url(#id)` names, by the whole value. */
type Names = Map<string, string | null>;
// Every shape in a group reads the value of the group, which may be long.
function nameIn(value: string, pattern: RegExp, known: Names): string | null {
  let name = known.get(value);
  if (name === undefined) known.set(value, (name = pattern.exec(value.trim())?.[1] ?? null));
  return name;
}

// Resolve a `fill: url(#id)` reference to a <linearGradient>'s stop colors
// and a direction vector (world/VMobject sheen-direction convention). Scope:
// <linearGradient> only (no <radialGradient> -- no renderer anywhere has
// createRadialGradient support yet, a separate, bigger follow-up) and
// objectBoundingBox-style fractional x1/y1/x2/y2 (gradientTransform and
// gradientUnits="userSpaceOnUse" aren't handled -- direction-only, not a
// full coordinate remap, is enough to make most authored gradients render
// with plausible orientation rather than not at all).
function resolveGradientFill(
  fillTok: string,
  defs: Map<string, XmlNode>,
  m: Affine,
  styleOf: StyleReader,
  read: GradientsRead,
): { colors: Color[]; direction: number[] } | null {
  const name = nameIn(fillTok, /^url\(#([^)]+)\)$/, read.names[0]);
  if (name === null) return null;
  const node = defs.get(name);
  if (!node || node.tag !== "linearGradient") return null;
  let colors = read.linear.get(node);
  if (!colors) read.linear.set(node, (colors = (node.children || []).filter((c) => c.tag === "stop").map((s) => parseStopColor(s, styleOf))));
  if (colors.length === 0) return null;
  const x1 = pctOrFrac(node.attrs.x1, 0), y1 = pctOrFrac(node.attrs.y1, 0);
  const x2 = pctOrFrac(node.attrs.x2, 1), y2 = pctOrFrac(node.attrs.y2, 0);
  const [dx, dy] = applyAffineLinear(m, x2 - x1, y2 - y1);
  // Pre-negate y: this direction is stored on the mobject separately from
  // .points, so it isn't touched by SVGMobject's later single global Y-flip
  // of all point geometry -- negating now keeps it consistent with the
  // (soon-to-be-flipped) visible shape.
  return { colors, direction: [dx, -dy] };
}

// `fill: url(#id)` to a <radialGradient>: its colors, and its circle as a
// matrix from the unit circle to the coordinates the shape was written in.
// Attributes and stops that it does not have come from the gradient its `href`
// names. No stops, no color: nothing is filled. A circle of radius 0 has one
// color and no matrix. Outside the circle the last color goes on (`spreadMethod="pad"`), also
// when the file asks for another one, and `fr` is not read.
function resolveRadialFill(
  fillTok: string,
  defs: Map<string, XmlNode>,
  subpaths: number[][][],
  userSpace: Viewport | null,
  styleOf: StyleReader,
  known: GradientsRead,
): { colors: Color[]; offsets: readonly number[]; matrix?: Affine; focus: number[] } | null {
  const name = nameIn(fillTok, /^url\(\s*["']?#([^)"']+)(?:["']\s*)?\)/, known.names[1]);
  const node = name === null ? undefined : defs.get(name.trimEnd());
  if (!node || node.tag !== "radialGradient") return null;
  let gradient = known.radial.get(node);
  if (!gradient) known.radial.set(node, (gradient = readRadialGradient(node, defs, styleOf, known)));
  const { attrs, transform, colors, offsets } = gradient;
  if (colors.length === 0) return { colors, offsets, focus: [] }; // no fill
  const inUserSpace = attrs.gradientUnits === "userSpaceOnUse";
  const size = inUserSpace ? userSpace ?? { width: 0, height: 0 } : { width: 1, height: 1 };
  const read = (v: string | undefined, whole: number, d: number): number =>
    v == null ? d : v.trim().endsWith("%") ? (num(v) / 100) * whole : num(v, d);
  const cx = read(attrs.cx, size.width, size.width / 2), cy = read(attrs.cy, size.height, size.height / 2);
  const diagonal = Math.hypot(size.width, size.height) / Math.SQRT2;
  const r = read(attrs.r, diagonal, diagonal / 2);
  if (!(r > 0)) return { colors: colors.slice(-1), offsets: [], focus: [] }; // flat, in the last color
  const fx = read(attrs.fx, size.width, cx), fy = read(attrs.fy, size.height, cy);
  let matrix: Affine = compose(transform, [r, 0, 0, r, cx, cy]);
  if (!inUserSpace) {
    const [minX, minY, maxX, maxY] = boundsOf(subpaths);
    if (!(maxX > minX && maxY > minY)) return null;
    matrix = compose([maxX - minX, 0, 0, maxY - minY, minX, minY], matrix);
  }
  return { colors, offsets, matrix, focus: [(fx - cx) / r, (fy - cy) / r] };
}

/** How many gradients one may refer to through each other. */
const MAX_GRADIENT_LINKS = 100;
const RADIAL_ATTRS = ["gradientUnits", "gradientTransform", "cx", "cy", "r", "fx", "fy"];

/** The attributes, colors and offsets of a <radialGradient>, with what it takes from the ones its `href` names. */
function readRadialGradient(from: XmlNode, defs: Map<string, XmlNode>, styleOf: StyleReader, known: GradientsRead): { attrs: Record<string, string>; transform: Affine; colors: Color[]; offsets: readonly number[] } {
  const attrs: Record<string, string> = {};
  let transform = IDENTITY;
  let read: { colors: Color[]; offsets: readonly number[] } = { colors: [], offsets: [] };
  let node: XmlNode | undefined = from;
  for (const seen = new Set<XmlNode>(); node && seen.size < MAX_GRADIENT_LINKS && !seen.has(node) && /^(radial|linear)Gradient$/.test(node.tag);) {
    seen.add(node);
    if (!("gradientTransform" in attrs) && node.attrs.gradientTransform !== undefined) transform = gradientTransformOf(node);
    for (const k of RADIAL_ATTRS) if (!(k in attrs) && node.attrs[k] !== undefined) attrs[k] = node.attrs[k];
    if (read.colors.length === 0) {
      const own = known.stops.get(node) ?? readStops(node, styleOf);
      known.stops.set(node, own);
      read = own;
    }
    const href: string = node.attrs.href ?? node.attrs["xlink:href"] ?? "";
    node = href.trim().startsWith("#") ? defs.get(href.trim().slice(1)) : undefined;
  }
  return { attrs, transform, ...read };
}

function readStops(node: XmlNode, styleOf: StyleReader): { colors: Color[]; offsets: readonly number[] } {
  const stops = (node.children || []).filter((c) => c.tag === "stop");
  const colors = stops.map((stop) => {
    const c = parseStopColor(stop, styleOf);
    return new Color(c.r, c.g, c.b, c.a * Math.max(0, Math.min(1, pctOrFrac(styleOf(stop)["stop-opacity"], 1))));
  });
  return { colors, offsets: radialGradientShape(IDENTITY, [0, 0], stops.map((stop) => pctOrFrac(stop.attrs.offset, 0))).offsets };
}

/** `[minX, minY, maxX, maxY]` of all points. */
function boundsOf(subpaths: number[][][]): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sp of subpaths) {
    for (const p of sp) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  return [minX, minY, maxX, maxY];
}

// The element a <use> points at: `href`, or the older `xlink:href`, to an id
// in the same document.
const hrefOf = perNode((node) => (node.attrs.href ?? node.attrs["xlink:href"] ?? "").trim());
function useTarget(node: XmlNode, defs: Map<string, XmlNode>): XmlNode | null {
  const href = hrefOf(node);
  return href.startsWith("#") ? defs.get(href.slice(1)) ?? null : null;
}

/**
 * How many elements, and points in their shapes, the <use>s of one document may
 * copy: nested ones multiply, so a small file can ask for billions. What the
 * document draws in place is not counted.
 */
const MAX_USE_ELEMENTS = 100_000;
const MAX_USE_POINTS = 2_000_000;

interface Viewport { width: number; height: number }

function parseViewBox(v: string | undefined): [number, number, number, number] | null {
  const n = (v ?? "").trim().split(/[\s,]+/).map(Number);
  return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? (n as [number, number, number, number]) : null;
}

// A width/height attribute in absolute units; null when missing or a percentage.
function absoluteLength(v: string | undefined): number | null {
  if (v == null || v.trim().endsWith("%")) return null;
  const x = parseFloat(v);
  return Number.isFinite(x) && x > 0 ? x : null;
}

// Map a viewBox onto a viewport at the origin, as preserveAspectRatio says.
function viewBoxTransform([bx, by, bw, bh]: [number, number, number, number], view: Viewport, preserve = ""): Affine {
  let sx = view.width / bw, sy = view.height / bh;
  const mode = preserve.trim();
  if (!/^none\b/.test(mode)) sx = sy = /\bslice\b/.test(mode) ? Math.max(sx, sy) : Math.min(sx, sy);
  const at = (axis: "x" | "Y"): number => {
    const m = new RegExp(`${axis}(Min|Mid|Max)`).exec(mode);
    return m?.[1] === "Min" ? 0 : m?.[1] === "Max" ? 1 : 0.5;
  };
  return [sx, 0, 0, sy, (view.width - bw * sx) * at("x") - bx * sx, (view.height - bh * sy) * at("Y") - by * sy];
}

/**
 * The most work for the clip paths of a file, and how many pairs of sides are
 * looked at: see `payForClip`. A file with many shapes and points may have more,
 * by `drawnCharacters`: a plot with a clip needs about 9 for a point, which
 * takes 10 or more to write.
 */
const MAX_CLIP_WORK = 400_000;
const CLIP_WORK_PER_CHARACTER = 1;
const MAX_CLIP_PAIRS = 20_000_000;
const CLIP_PAIRS_PER_CHARACTER = 40;

/**
 * How many characters of a file are for what it draws: its shapes and copies,
 * and the numbers of their outlines, each with a usual length. Comments, text
 * and spaces do not count. Not more than the `characters` that it has.
 */
function drawnCharacters(tree: XmlNode, characters: number): number {
  let n = 0;
  for (const node of allNodes(tree)) {
    if (!DRAWABLE.has(node.tag) && node.tag !== "use") continue;
    n += 100;
    const outline = node.attrs?.d ?? node.attrs?.points ?? "";
    let inNumber = false;
    for (let i = 0; i < outline.length; i++) {
      const c = outline.charCodeAt(i), digit = (c > 47 && c < 58) || c === 46;
      if (digit && !inNumber) n += 8;
      inNumber = digit;
    }
  }
  return Math.min(n, characters);
}

/** An outline made of the contents of a <clipPath>, under one transform. */
interface ClipOutline { transform: string; mob: VMobject; sides: Float64Array; finite: boolean }

/** The clip paths of one file: its budget, and the last outline of each. */
class Clips {
  private budget: ClipBudget;
  private outlines = new Map<XmlNode, ClipOutline>();
  private names: Names = new Map();
  private warned = false;
  private defs: Map<string, XmlNode>;

  constructor(defs: Map<string, XmlNode>, characters: number) {
    this.defs = defs;
    this.budget = {
      work: Math.max(MAX_CLIP_WORK, CLIP_WORK_PER_CHARACTER * characters),
      pairs: Math.max(MAX_CLIP_PAIRS, CLIP_PAIRS_PER_CHARACTER * characters),
    };
  }

  private leftOut(mob: VMobject): VMobject {
    if (!this.warned) logMessage("WARNING", "[ecmanim] SVGMobject: a clip-path of the file cannot be computed or is too much work; it is left out.");
    this.warned = true;
    return mob;
  }

  // The drawable children (rect/circle scope, matching elementSubpaths' own
  // coverage) as one outline. Null when there is no budget for it.
  private outline(node: XmlNode, m: Affine): ClipOutline | null {
    const transform = m.join();
    const last = this.outlines.get(node);
    if (last?.transform === transform) return last;
    const clipMob = new VMobject();
    for (let child of node.children || []) {
      if (--this.budget.work < 0) return null;
      let childM = m;
      if (child.attrs?.transform) childM = compose(m, transformOf(child));
      if (child.tag === "use") {
        // A <use> in a <clipPath> may only point at a shape.
        const target = useTarget(child, this.defs);
        if (!target) continue;
        childM = compose(childM, [1, 0, 0, 1, num(child.attrs.x), num(child.attrs.y)]);
        if (target.attrs?.transform) childM = compose(childM, transformOf(target));
        child = target;
      }
      if (!DRAWABLE.has(child.tag)) continue;
      for (const sp of outlineOf(child).subpaths) {
        if (!sp || sp.length < 1) continue;
        // Six sides for each curve; made again when the transform is another one.
        if ((this.budget.work -= (last ? 6 : 1) * (sp.length / 3)) < 0) return null;
        clipMob.subpathStarts.push(clipMob.points.length);
        for (const p of sp) {
          const [x, y] = applyAffine(childM, p[0], p[1]);
          clipMob.points.push([x, y, 0]);
        }
      }
    }
    const made = { transform, mob: clipMob, sides: sidesOf(clipMob), finite: isFinitePoints(clipMob) };
    this.outlines.set(node, made);
    return made;
  }

  // `mob` inside the clip that `clipPathAttr` names. clipPathUnits defaults to
  // userSpaceOnUse, so the clip content shares the SAME accumulated transform
  // `m` as whatever references it.
  apply(mob: VMobject, clipPathAttr: string, m: Affine): VMobject {
    const name = nameIn(clipPathAttr, /^url\(#([^)]+)\)$/, this.names);
    const node = name === null ? undefined : this.defs.get(name);
    if (!node || node.tag !== "clipPath") return mob;
    const clip = this.outline(node, m);
    this.budget.pairs -= 10 * mob.points.length;
    if (!clip || this.budget.pairs < 0) return this.leftOut(mob);
    if (clip.mob.points.length === 0) return mob;
    // Numbers out of range, for which there is no intersection.
    if (!clip.finite || !isFinitePoints(mob)) return mob;
    const sides = sidesOf(mob);
    const a = boxOf(sides), b = boxOf(clip.sides);
    if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) return new VMobject(); // nothing is left
    if (!payForClip(sides, clip.sides, this.budget)) return this.leftOut(mob);
    try {
      // Polygons: their cost stays within the reader's limits for a file from elsewhere.
      return new Intersection(mob, clip.mob, { curves: false });
    } catch (e: any) {
      if (/^Boolean ops require/.test(e?.message)) throw e;
      return this.leftOut(mob);
    }
  }
}

const isFinitePoints = (mob: VMobject): boolean => mob.points.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));

// ---------------------------------------------------------------------------
// 4. SVGMobject: walk the tree with accumulated transform + inherited style,
//    build a VMobject per drawable element, flip Y once, then size & place.
// ---------------------------------------------------------------------------
export class SVGMobject extends VGroup {
  config: SVGMobjectConfig;
  /** Drawable mobjects keyed by their SVG element id (or nearest ancestor
   *  <g id>). One id can map to several mobjects (a <g id> containing many
   *  drawables). Ids inside <defs>/<clipPath>/... never appear here -- those
   *  are consumed for url(#id) resolution, not rendered content. What a <use>
   *  draws is listed under the <use>'s id (or its nearest ancestor's), not
   *  under the ids of the elements it copies. */
  readonly ids = new Map<string, VMobject[]>();
  /** Bounds of the parsed geometry in the SVG's OWN (y-down) coordinate
   *  space, before the y-flip / world fit. Lets loaders (mermaid text
   *  extraction) map additional SVG coordinates through the same transform
   *  the geometry received. Null when the SVG had no drawable geometry. */
  readonly sourceBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;

  // new SVGMobject(svgString, { height, width, point, fillColor, strokeColor, color })
  constructor(svgString = "", config: SVGMobjectConfig = {}) {
    super();
    this.config = config;
    const tree = parseXML(String(svgString));
    for (const { attrs } of allNodes(tree)) for (const k in attrs) if (!READ_ONCE.has(k)) attrs[k] = shorten(attrs[k]);
    const defs = collectDefs(tree);
    const styleOf = makeStyleReader(collectCssRules(tree), tree);
    const specDefaults = config.fidelity === "svg";
    const viewBox = parseViewBox(tree.attrs?.viewBox);
    const rootWidth = absoluteLength(tree.attrs?.width), rootHeight = absoluteLength(tree.attrs?.height);
    // The document's own viewport, when it declares one.
    const viewport: Viewport | null = rootWidth && rootHeight
      ? { width: rootWidth, height: rootHeight }
      : viewBox && { width: viewBox[2], height: viewBox[3] };
    // Its size in the units the shapes use: what "100%" means in the file.
    const userSpace: Viewport | null = viewBox ? { width: viewBox[2], height: viewBox[3] } : viewport;

    const overrideFill = config.fillColor ?? config.color ?? null;
    const overrideStroke = config.strokeColor ?? null;

    const mobs: VMobject[] = [];
    // How much the transforms in the file enlarge a shape.
    const fileScale = new Map<VMobject, number>();

    // Draw one element and make its children the next ones (see `levels`),
    // accumulating transform (parent->child), style, and the
    // nearest id (an element's own id wins over an inherited <g id>).
    // `instance` is set inside a <use>: the ids of the copied elements name the
    // originals, so everything in the copy is recorded under the <use>'s id.
    const walk = (
      node: XmlNode, transform: Affine, parentStyle: Record<string, string>, inheritedId: string | null, instance = false,
    ) => {
      // Definition-only containers (<defs>, <clipPath>, <linearGradient>,
      // ...): their contents are referenced by id elsewhere, not rendered
      // in place -- don't descend into them at all.
      if (NON_RENDERING_CONTAINERS.has(node.tag)) return;
      if (instance && !countCopy(1, 0)) return;

      const attrs = node.attrs || {};
      const effectiveId = (!instance && attrs.id) || inheritedId;
      // Accumulate this node's own transform (present on <g> and any element).
      let m = transform;
      if (attrs.transform) m = compose(m, transformOf(node));
      // Merge inherited style with this node's props (child overrides).
      const style = { ...parentStyle, ...styleOf(node) };

      if (node.tag === "use") {
        const target = useTarget(node, defs);
        enter({ node, children: [], next: 0, m, style, id: effectiveId, instance });
        if (target) instantiate(node, target, m, style, effectiveId);
        return;
      }

      if (DRAWABLE.has(node.tag)) {
        const { subpaths, closed } = instance ? outlineOf(node) : readOutline(node);
        let mob = new VMobject();
        mob._closed = closed.slice();
        for (const sp of subpaths) {
          if (!sp || sp.length < 1) continue;
          mob.subpathStarts.push(mob.points.length);
          for (const p of sp) {
            const [x, y] = applyAffine(m, p[0], p[1]);
            mob.points.push([x, y, 0]); // still y-down; flipped globally later
          }
        }
        if (instance && !countCopy(0, mob.points.length)) return;
        if (mob.points.length) {
          let dash = readDash(style, attrs.pathLength, subpaths);
          const gradient = style.fill ? resolveGradientFill(style.fill, defs, m, styleOf, gradients) : null;
          // A url(#...) fill isn't a color resolveStyle understands; resolve
          // stroke/opacity normally, then layer the gradient's colors on top
          // (config-level overrideFill still wins over an SVG-authored fill,
          // gradient or otherwise -- matching the existing override contract).
          let radial = !gradient && style.fill ? resolveRadialFill(style.fill, defs, subpaths, userSpace, styleOf, gradients) : null;
          const blends = overrideFill == null && (gradient || radial?.matrix) ? countStops((gradient ?? radial)!.colors.length) : true;
          if (radial && !blends) radial = { colors: radial.colors.slice(0, 1), offsets: [], focus: [] };
          let styleForResolve = style;
          if (gradient || radial) { const { fill: _fill, ...rest } = style; styleForResolve = rest; }
          const s = resolveStyle(styleForResolve, overrideFill, overrideStroke, specDefaults ? 1 : 4);
          mob.fillColor = s.fillColor;
          mob.fillOpacity = s.fillOpacity;
          mob.strokeColor = s.strokeColor;
          mob.strokeWidth = s.strokeWidth;
          mob.strokeOpacity = s.strokeOpacity;
          if (gradient && overrideFill == null) {
            mob.fillColor = gradient.colors[0];
            if (blends) mob.gradientColors = gradient.colors;
            mob.sheenDirection = gradient.direction;
          }
          if (radial && overrideFill == null) {
            if (radial.colors.length === 0) mob.fillOpacity = 0;
            else mob.fillColor = radial.colors[0];
            if (radial.matrix) mob.gradientColors = radial.colors;
            else if (radial.colors.length) { mob.fillOpacity *= radial.colors[0].a; mob.fillColor = new Color(radial.colors[0].r, radial.colors[0].g, radial.colors[0].b); }
          }
          const fillRule = keyword(style["fill-rule"], ["nonzero", "evenodd"]) ?? (specDefaults ? "nonzero" : undefined);
          if (fillRule) mob.fillRule = fillRule;
          if (attrs["clip-path"]) {
            const whole = mob;
            mob = clips.apply(mob, attrs["clip-path"], m);
            if (dash && mob !== whole) {
              // The same dashes on an outline of another length.
              const change = outlineLength(whole.getSubpaths()) / outlineLength(mob.getSubpaths());
              dash = Number.isFinite(change) ? { pattern: dash.pattern.map((v) => v * change), offset: dash.offset * change } : null;
            }
          }
          // Set on the final mobject: clipping builds a new one.
          if (radial?.matrix && overrideFill == null) {
            const [minX, minY, maxX, maxY] = boundsOf([mob.points]);
            // From the file's coordinates to parts of the box, and y up.
            const w = maxX - minX || 1, h = maxY - minY || 1;
            const toBox = compose([1 / w, 0, 0, -1 / h, -minX / w, maxY / h], compose(m, radial.matrix));
            mob.gradientShape = { ...radialGradientShape(toBox, radial.focus, []), offsets: radial.offsets };
          }
          if (config.strokeWidth != null) mob.strokeWidth = config.strokeWidth;
          // Round caps would fill the gaps between dashes, so dashes have SVG's own.
          const gaps = dash?.pattern.some((v, i) => i % 2 === 1 && v > 0);
          const cap = keyword(style["stroke-linecap"], ["butt", "round", "square"]) ?? (specDefaults || gaps ? "butt" : undefined);
          const join = keyword(style["stroke-linejoin"], ["miter", "round", "bevel"]) ?? (specDefaults ? "miter" : undefined);
          if (cap) mob.lineCap = cap;
          if (join) mob.lineJoin = join;
          const miter = Number(style["stroke-miterlimit"] ?? NaN);
          if (miter >= 1 && Number.isFinite(miter)) mob.miterLimit = miter;
          else if (specDefaults) mob.miterLimit = 4;
          if (dash) mob.strokeDash = dash;
          if (mob.points.length) {
            mobs.push(mob);
            if (config.scaleStroke) fileScale.set(mob, Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])));
            // Record on the FINAL mob (a clip may have replaced it).
            if (effectiveId) {
              const list = this.ids.get(effectiveId) ?? [];
              list.push(mob);
              this.ids.set(effectiveId, list);
            }
          }
        }
      }

      enter({ node, children: node.children || [], next: 0, m, style, id: effectiveId, instance });
    };

    // `stroke-dasharray` and `stroke-dashoffset` of a shape, measured in the
    // units of its own coordinates (or of its `pathLength`).
    const dashLists = new Map<string, DashLength[] | null>(); // a long list on a <g> is read once, not per shape
    let dashes = 0, dashEntries = 0, tooManyDashes = false;
    const tooMany = (): null => {
      if (!tooManyDashes) {
        logMessage("WARNING", `[ecmanim] SVGMobject: more than ${MAX_DASHES} dashes on a line or ${MAX_FILE_DASHES} in the file; those lines are drawn solid.`);
      }
      tooManyDashes = true;
      return null;
    };
    const readDash = (style: Record<string, string>, pathLength: string | undefined, subpaths: number[][][]): StrokeDash | null => {
      const value = style["stroke-dasharray"];
      if (value === undefined) return null;
      let list = dashLists.get(value);
      if (list === undefined) dashLists.set(value, (list = parseDashList(value)));
      if (!list) return null;
      // Known without looking at the numbers, which takes long for a long list.
      const entries = list.length * (list.length % 2 ? 2 : 1);
      if (dashEntries + entries > MAX_FILE_DASH_ENTRIES) return tooMany();
      const percentOf = userSpace ? Math.hypot(userSpace.width, userSpace.height) / Math.SQRT2 : NaN;
      const length = (l: DashLength): number => (l.percent ? (l.value * percentOf) / 100 : l.value);
      const lengths = list.map(length);
      if (!isDashPattern(lengths)) return null;
      const stated = Number(pathLength ?? NaN);
      const offset = parseDashLength((style["stroke-dashoffset"] ?? "0").trim());
      const dash = makeStrokeDash(lengths, offset ? length(offset) : 0, stated > 0 ? stated : outlineLength(subpaths));
      if (!dash) return null;
      // A line that is over a limit is not counted, so it does not cost the
      // others their dashes.
      const count = dashCount(dash);
      if (count <= MAX_DASHES && dashes + count <= MAX_FILE_DASHES) {
        dashes += count;
        dashEntries += entries;
        return dash;
      }
      return tooMany();
    };

    const clips = new Clips(defs, drawnCharacters(tree, String(svgString).length));
    const gradients: GradientsRead = { linear: new Map(), radial: new Map(), stops: new Map(), names: [new Map(), new Map()] };
    let gradientStops = 0, tooManyStops = false;
    // A shape that is over the limit is not counted, so it does not cost the others their gradients.
    const countStops = (stops: number): boolean => {
      if (gradientStops + stops <= MAX_FILE_GRADIENT_STOPS) {
        gradientStops += stops;
        return true;
      }
      if (!tooManyStops) logMessage("WARNING", `[ecmanim] SVGMobject: the shapes use more than ${MAX_FILE_GRADIENT_STOPS} gradient stops; the rest have the first color of their gradient.`);
      tooManyStops = true;
      return false;
    };

    // The elements being drawn right now, from the root down through any <use>.
    const open = new Set<XmlNode>();
    interface Level { node: XmlNode; children: XmlNode[]; next: number; m: Affine; style: Record<string, string>; id: string | null; instance: boolean }
    const levels: Level[] = [];
    const enter = (level: Level): void => {
      open.add(level.node);
      levels.push(level);
    };
    // What the <use>s have copied so far. False once that is over a limit:
    // nothing more is copied then, and the warning is given once.
    let copiedElements = 0, copiedPoints = 0, full = false;
    const countCopy = (elements: number, points: number): boolean => {
      if (full) return false;
      copiedElements += elements;
      copiedPoints += points;
      if (copiedElements <= MAX_USE_ELEMENTS && copiedPoints <= MAX_USE_POINTS) return true;
      full = true;
      logMessage("WARNING", `[ecmanim] SVGMobject: the <use> elements copy more than ${MAX_USE_ELEMENTS} elements or ${MAX_USE_POINTS} points; the rest are not drawn.`);
      return false;
    };
    // Draw a <use>'s target in its place: moved by the <use>'s x and y, and
    // with a <symbol>'s (or <svg>'s) viewBox fitted to its width and height.
    const instantiate = (use: XmlNode, target: XmlNode, m: Affine, style: Record<string, string>, id: string | null) => {
      if (open.has(target)) return; // refers to itself or to something it is inside
      if (full) return;
      let at = compose(m, [1, 0, 0, 1, num(use.attrs.x), num(use.attrs.y)]);
      if (target.tag !== "symbol" && target.tag !== "svg") {
        walk(target, at, style, id, true);
        return;
      }
      if (!countCopy(1, 0)) return;
      const t = target.attrs || {};
      if (t.transform) at = compose(at, transformOf(target));
      const box = parseViewBox(t.viewBox);
      if (box) {
        // Without a size, a symbol fills the space the document's shapes are drawn in.
        const width = absoluteLength(use.attrs.width) ?? absoluteLength(t.width) ?? userSpace?.width ?? box[2];
        const height = absoluteLength(use.attrs.height) ?? absoluteLength(t.height) ?? userSpace?.height ?? box[3];
        at = compose(at, viewBoxTransform(box, { width, height }, t.preserveAspectRatio));
      }
      const inner = { ...style, ...styleOf(target) };
      enter({ node: target, children: target.children || [], next: 0, m: at, style: inner, id, instance: true });
    };

    // Root style seeds the SVG defaults (fill black, no stroke) plus any style
    // declared on the <svg> element itself.
    walk(tree, IDENTITY.slice() as Affine, styleOf(tree), null);
    // Its children, theirs and so on: not by recursion, so that the depth has no limit.
    for (let level = levels.at(-1); level; level = levels.at(-1)) {
      if (level.next < level.children.length) {
        walk(level.children[level.next++], level.m, level.style, level.id, level.instance);
      } else {
        open.delete(level.node);
        levels.pop();
      }
    }

    // Not add(...mobs): a large file has more shapes than a call takes
    // arguments. They are new and distinct, so add()'s checks have nothing to find.
    for (const mob of mobs) this.submobjects.push(mob);

    // Record the geometry's bounds in SVG space (points are still y-down
    // here), for loaders that need the svg->world mapping afterwards.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const mob of mobs) {
      for (const p of mob.points) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
    if (minX <= maxX) this.sourceBounds = { minX, minY, maxX, maxY };

    // An ecmanim stroke width is a pixel of a picture 1080 high.
    const scaleStrokes = (scale: number): void => {
      if (!config.scaleStroke || config.strokeWidth != null) return;
      for (const mob of mobs) mob.strokeWidth *= fileScale.get(mob)! * scale * (1080 / FRAME_HEIGHT);
    };

    if (specDefaults && viewport) {
      // Fit the document's box, not its shapes: y-down user space -> viewport
      // -> world, with the box centred on `point`.
      const fit = viewBox ? viewBoxTransform(viewBox, viewport, tree.attrs.preserveAspectRatio) : IDENTITY;
      const scale = config.width != null ? config.width / viewport.width : (config.height ?? 2) / viewport.height;
      scaleStrokes(fit[0] * scale);
      const c = config.point ?? [0, 0, 0];
      this.applyToPoints((p) => {
        const [x, y] = applyAffine(fit, p[0], p[1]);
        return [c[0] + (x - viewport.width / 2) * scale, c[1] - (y - viewport.height / 2) * scale, c[2] ?? 0];
      });
      return;
    }

    // The SVG coordinate space is y-DOWN. Flip Y exactly once so the result is
    // upright in manim's y-UP world. (Small SVG-y -> large world-y.)
    // With `shouldCenter: false` about its own middle, as in CE.
    const turnAt = config.shouldCenter === false && !config.point && minX <= maxX ? minY + maxY : 0;
    this.applyToPoints((p) => [p[0], turnAt - p[1], p[2]]);

    // Size to world units (preserve aspect) and place.
    const before = Math.hypot(this.getWidth(), this.getHeight());
    if (config.width != null && this.getWidth() > 1e-9) {
      this.setWidth(config.width);
    } else {
      const h = config.height ?? 2;
      if (this.getHeight() > 1e-9) this.setHeight(h);
      else if (this.getWidth() > 1e-9) this.setWidth(h);
    }

    if (before > 1e-9) scaleStrokes(Math.hypot(this.getWidth(), this.getHeight()) / before);

    if (config.point) this.moveTo(config.point);
    else if (config.shouldCenter !== false) this.center();
  }

  hasId(id: string): boolean {
    return this.ids.has(id);
  }

  /** The mobjects for an SVG element id (or nearest <g id>), wrapped in a
   *  VGroup so `svg.byId("sun").setColor(...)` / `.animate` compose
   *  naturally. The children are the SAME instances already in this
   *  SVGMobject's tree -- style/transform mutations show up in place. */
  byId(id: string): VGroup {
    const list = this.ids.get(id);
    if (!list) {
      const available = [...this.ids.keys()].join(", ") || "(none)";
      throw new Error(`SVGMobject.byId: no drawable element with id "${id}". Available ids: ${available}`);
    }
    const group = new VGroup();
    for (const mob of list) group.submobjects.push(mob); // as in the constructor: may be too many to spread
    return group;
  }
}

/**
 * CE `VMobjectFromSVGPath`: one mobject from the `d` of an SVG `<path>`, with
 * the numbers as they are. SVG's y axis points down, so what `SVGMobject`
 * shows upright is upside down here; `flip([1, 0, 0])` turns it over.
 *
 * ```ts
 * new VMobjectFromSVGPath("M 0 0 L 2 0 L 1 2 Z", { color: BLUE, fillOpacity: 1 });
 * ```
 */
export class VMobjectFromSVGPath extends VMobject {
  /** The path it was made from. */
  readonly pathData: string;

  constructor(pathData: string, config: VMobjectConfig = {}) {
    super(config);
    this.pathData = String(pathData);
    const { subpaths, closed } = parsePath(this.pathData);
    this._closed = closed;
    for (const subpath of subpaths) {
      if (subpath.length === 0) continue;
      this.subpathStarts.push(this.points.length);
      for (const p of subpath) this.points.push([p[0], p[1], 0]);
    }
  }
}

export default SVGMobject;
