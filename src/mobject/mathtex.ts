// LaTeX math as real cubic-Bezier glyph OUTLINES (a VGroup of VMobjects), so
// Write traces the strokes and Transform morphs the math into other shapes.
// Pure JS: MathJax (mathjax-full) converts TeX -> SVG in Node's lite-DOM (no
// browser), then the SVG glyph paths are turned into VMobjects via the shared
// svg_path parser. No LaTeX binary required.
//
// This module mirrors ManimCommunity's mobject/text/tex_mobject.py at the
// glyph level:
//   - SingleStringMathTex : atomic unit, one tex string -> glyph VMobjects.
//   - MathTex             : *many* tex strings -> addressable PART VGroups,
//                           split by the isolated substrings / individual args.
//   - Tex                 : text mode (upright prose wrapped in \text{...}).

import { VMobject, VGroup } from "./VMobject.ts";
import type { Mobject } from "./Mobject.ts";
import { DecimalNumber } from "./value_tracker.ts";
import type { DecimalNumberConfig } from "./value_tracker.ts";
import { TransformMatchingTex } from "../animation/transform_matching.ts";
import { sceneOf } from "../animation/composition.ts";
import { Color, WHITE } from "../core/color.ts";
import { parsePathToSubpaths } from "./svg_path.ts";
import { texTextMode } from "./tex_text_mode.ts";
import { colorCommandAt, colorOfFill, withTexColors, withoutColors } from "./tex_colors.ts";
import { normalizeUnicodeScripts, hasUnicodeScripts } from "../core/unicode_scripts.ts";
import type { ColorLike } from "../core/types.ts";
import type { TexTemplate } from "./tex_template.ts";
import { logMessage } from "../core/log.ts";

/** Configuration accepted by MathTex / Tex / texToVGroup. */
export interface MathTexConfig {
  color?: ColorLike;
  fillColor?: ColorLike;
  strokeColor?: ColorLike;
  fillOpacity?: number;
  strokeWidth?: number;
  strokeOpacity?: number;
  fontSize?: number;
  point?: number[];
  /** Environment the string is wrapped in, e.g. "align*" (math) or "center". */
  texEnvironment?: string;
  /** Substrings that MathTex should isolate as their own addressable parts. */
  substringsToIsolate?: string[];
  /** Alias accepted by manim; merged with substringsToIsolate. */
  isolate?: string[];
  /** Map of tex substring -> color, applied to matching parts on construction. */
  texToColorMap?: Record<string, ColorLike>;
  /** Separator joined between the individual tex string args. */
  argSeparator?: string;
  /**
   * CE `tex_template`. The macro definitions in the template's preamble
   * (`\newcommand`, `\def`, `\DeclareMathOperator`, ...) are available to this
   * mobject's TeX and to nothing built after it. Without one, nothing changes.
   */
  texTemplate?: TexTemplate;
  [key: string]: any;
}

// --- lazy, cached MathJax document -----------------------------------------
let _mj: any = null;

// MathJax modules are imported once, lazily, and memoized. Building a MathTex
// is synchronous once this promise has resolved (it resolves fast; the first
// convert warms the font cache).
let _initPromise: Promise<any> | null = null;

// True once we have fallen back to the browser CDN MathJax (window.MathJax).
// In that mode `_mj` stays null (there is no liteAdaptor / lite-DOM), and the
// glyph builder uses the browser DOM to walk the produced <svg> instead.
let _cdnMathJax: any = null;

function isNode(): boolean {
  return typeof process !== "undefined" && !!(process as any).versions?.node
    && typeof document === "undefined";
}

export function initMathTex(): Promise<any> {
  if (_initPromise) return _initPromise;
  _initPromise = (async () => {
    // --- Node path (primary): mathjax-full + liteAdaptor, unchanged. ---------
    // Only attempt the bundler-style npm import when we're clearly in Node. In
    // the browser this import needs a bundler and MathJax's global handler
    // registration can be broken by code-splitting, so we prefer the CDN there.
    if (isNode()) {
      const [{ mathjax }, { TeX }, { SVG }, { liteAdaptor }, { RegisterHTMLHandler }, { AllPackages }] =
        await Promise.all([
          import("mathjax-full/js/mathjax.js"),
          import("mathjax-full/js/input/tex.js"),
          import("mathjax-full/js/output/svg.js"),
          import("mathjax-full/js/adaptors/liteAdaptor.js"),
          import("mathjax-full/js/handlers/html.js"),
          import("mathjax-full/js/input/tex/AllPackages.js"),
        ]);
      const adaptor = liteAdaptor();
      RegisterHTMLHandler(adaptor);
      const input = new TeX({ packages: AllPackages });
      // fontCache "local" emits per-equation <defs><path> glyph definitions.
      const output = new SVG({ fontCache: "local" });
      const doc = mathjax.document("", { InputJax: input, OutputJax: output });
      _mj = { adaptor, doc };
      return _mj;
    }

    // --- Browser path: try the bundled npm import first, then CDN. -----------
    // If a bundler resolved mathjax-full, we can still use the liteAdaptor in
    // the browser. But bundler code-splitting is a known footgun: MathJax
    // registers its handler on a module-level singleton, and if that singleton
    // is duplicated/reset by chunk boundaries, `RegisterHTMLHandler` silently
    // fails to register and `mathjax.document(...)` throws "Handler ... not
    // found". So after wiring it up we verify by producing a trivial SVG; if
    // that fails, we discard it and fall back to the CDN <script> path.
    try {
      const [{ mathjax }, { TeX }, { SVG }, { liteAdaptor }, { RegisterHTMLHandler }, { AllPackages }] =
        await Promise.all([
          import("mathjax-full/js/mathjax.js"),
          import("mathjax-full/js/input/tex.js"),
          import("mathjax-full/js/output/svg.js"),
          import("mathjax-full/js/adaptors/liteAdaptor.js"),
          import("mathjax-full/js/handlers/html.js"),
          import("mathjax-full/js/input/tex/AllPackages.js"),
        ]);
      const adaptor = liteAdaptor();
      RegisterHTMLHandler(adaptor);
      const input = new TeX({ packages: AllPackages });
      const output = new SVG({ fontCache: "local" });
      const doc = mathjax.document("", { InputJax: input, OutputJax: output });
      // VERIFY the handler/singleton actually registered before trusting it.
      const probe = doc.convert("x", { display: true });
      if (!probe || !findSvg(adaptor, probe)) {
        throw new Error("MathJax handler not registered (code-splitting)");
      }
      _mj = { adaptor, doc };
      return _mj;
    } catch {
      // Fall through to the CDN loader below.
    }

    _cdnMathJax = await loadCdnMathJax();
    return { cdn: _cdnMathJax };
  })();
  return _initPromise;
}

// Load MathJax v3 (tex-svg) from a CDN <script> tag and wait until its startup
// document is ready. Returns the global `window.MathJax`. Used only in the
// browser when mathjax-full can't be resolved or its handler registration is
// broken by bundling.
function loadCdnMathJax(
  url = "https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js",
): Promise<any> {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("CDN MathJax requires a browser DOM (document is undefined)."));
  }
  const w = window as any;
  if (w.MathJax?.startup?.document) return Promise.resolve(w.MathJax);

  return new Promise((resolve, reject) => {
    // Configure MathJax before the script evaluates (v3 reads window.MathJax).
    if (!w.MathJax) {
      // "html" is for \class, which selectParts() needs at once, and not when MathJax has loaded it by itself.
      w.MathJax = { startup: { typeset: false }, loader: { load: ["[tex]/html"] }, tex: { packages: { "[+]": ["html"] } } };
    }
    const finish = () => {
      const ready = w.MathJax?.startup?.promise ?? Promise.resolve();
      ready.then(() => {
        if (w.MathJax?.tex2svg || w.MathJax?.startup?.document) resolve(w.MathJax);
        else reject(new Error("MathJax loaded but tex2svg/startup.document is unavailable."));
      }).catch(reject);
    };
    // Reuse an existing tag if present.
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${url}"]`);
    if (existing) {
      if (w.MathJax?.startup?.document) resolve(w.MathJax);
      else existing.addEventListener("load", finish, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", () => reject(new Error("Failed to load MathJax from " + url)));
    document.head.appendChild(script);
  });
}

// Produce a raw MathJax SVG string for a tex expression. This is the shared
// entry point used by the raster (mathtex_image) and dvisvgm backends. It works
// in Node (liteAdaptor) and the browser (bundled liteAdaptor OR CDN tex2svg).
// `await initMathTex()` must have resolved first.
export async function texToSVG(tex: string, config: MathTexConfig = {}): Promise<string> {
  await initMathTex();
  const wrapped = String(wrapEnvironment(normalizeUnicodeScripts(String(tex)), config.texEnvironment));

  // Node / bundled-liteAdaptor path.
  if (_mj) {
    const { adaptor, doc } = _mj;
    const container = doc.convert(wrapped, { display: true });
    if (STATEFUL_TEX.test(wrapped)) clearMemo();
    const svgNode = findSvg(adaptor, container);
    if (!svgNode) throw new Error("MathJax produced no <svg> for: " + tex);
    return adaptor.outerHTML(svgNode);
  }

  // Browser CDN path: window.MathJax.tex2svg returns an mjx-container element.
  if (_cdnMathJax) {
    const container = _cdnMathJax.tex2svg(wrapped, { display: true });
    if (STATEFUL_TEX.test(wrapped)) clearMemo();
    const svgEl = container?.querySelector?.("svg") ?? container;
    if (!svgEl) throw new Error("CDN MathJax produced no <svg> for: " + tex);
    return svgEl.outerHTML as string;
  }

  throw new Error("MathTex: no MathJax backend available; call `await initMathTex()` first.");
}

// --- 2x3 affine transform helpers ------------------------------------------
// Row-major [a, b, c, d, e, f] mapping (x,y) -> (a*x + c*y + e, b*x + d*y + f),
// matching SVG's transform matrix(a b c d e f).
type Affine = [number, number, number, number, number, number];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

function compose(m: Affine, n: Affine): Affine {
  // Apply n then m (m is the outer/parent transform): result = m * n.
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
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

// Parse an SVG transform attribute (translate/scale/matrix, possibly chained)
// into a single composed 2x3 affine.
function parseTransform(str: string): Affine {
  if (!str) return IDENTITY;
  let m = IDENTITY;
  const re = /(translate|scale|matrix)\s*\(([^)]*)\)/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    const kind = match[1];
    const nums = match[2].split(/[\s,]+/).filter((s) => s.length).map(Number);
    let t: Affine = IDENTITY;
    if (kind === "translate") {
      t = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
    } else if (kind === "scale") {
      const sx = nums[0] ?? 1;
      const sy = nums[1] ?? sx;
      t = [sx, 0, 0, sy, 0, 0];
    } else if (kind === "matrix") {
      t = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    }
    m = compose(m, t);
  }
  return m;
}

// --- lite-DOM walk ----------------------------------------------------------
// Collect id -> path `d` from all <defs><path>, then instantiate every <use>
// and <rect> under the accumulated transform. Emits {type, ...} draw records.
/**
 * Typeset a formula in part or once more, for its glyphs only: what TeX defines then does not stay. A `\newcommand` was
 * read with the whole formula before, and here it can come without its colors or with the marks of a part in it.
 */
function onlyLooking<T>(look: () => T): T {
  const maps = definitionMaps(), before = _definitionsVersion, saved = maps?.map((m) => [...m.entries()]);
  try { return look(); } finally {
    if (maps && saved && _definitionsVersion !== before) maps.forEach((m, i) => { m.clear(); for (const [name, value] of saved[i]) m.set(name, value); });
  }
}

/** The class around the glyphs of a part that is looked for by its place in the source. */
const PART_MARK = "ecmanim-part";

function collectGlyphs(adaptor: any, svgNode: any): any[] {
  const defs: Record<string, string> = {};

  // liteAdaptor's childNodes() THROWS on text nodes (LiteText has no children
  // array) rather than returning [] -- and MathJax output can contain text
  // nodes (e.g. inside <merror> or title elements). Guard every descent.
  const kids = (node: any): any[] => {
    const kind = adaptor.kind(node);
    if (kind === "#text" || kind === "#comment" || kind === "#cdata") return [];
    try { return adaptor.childNodes(node) || []; } catch { return []; }
  };

  function scanDefs(node: any) {
    if (adaptor.kind(node).startsWith("#")) return;
    if (adaptor.kind(node) === "path") {
      const id = adaptor.getAttribute(node, "id");
      const d = adaptor.getAttribute(node, "d");
      if (id && d) defs[id] = d;
    }
    for (const child of kids(node)) scanDefs(child);
  }
  scanDefs(svgNode);

  const records: any[] = [];

  function walk(node: any, transform: Affine, fill: string | null, clip: number[] | null, marked: boolean) {
    const kind = adaptor.kind(node);
    if (kind.startsWith("#")) return; // text/comment nodes: no attrs, no children
    marked ||= String(adaptor.getAttribute(node, "class") ?? "").split(/\s+/).includes(PART_MARK);
    const from = records.length;
    const error = adaptor.getAttribute(node, "data-mjx-error");
    if (error) { records.push({ type: "error", error }); return; } // MathJax shows the TeX in a box
    const own = node === svgNode ? null : adaptor.getAttribute(node, "fill");
    if (own && own !== "currentColor" && own !== "none") fill = own; // \color and \textcolor
    if (kind === "text") {
      const t = String(adaptor.textContent?.(node) ?? "").trim();
      if (t) warnOnce(`MathTex: MathJax's font has no shape for ${JSON.stringify(t)}, so it is not drawn. Text draws it with any font that has it.`);
      return;
    }
    // Accumulate this node's own transform (present on <g> and sometimes <use>).
    let m = transform;
    const tAttr = adaptor.getAttribute(node, "transform");
    if (tAttr) m = compose(m, parseTransform(tAttr));

    if (kind === "svg" && node !== svgNode) {
      // The middle of a stretched sign (a tall bracket, a long underline): a glyph drawn too long, in an <svg> of its
      // own that is put in place by x and y and shows only its viewBox.
      const num = (name: string): number => Number(adaptor.getAttribute(node, name) || 0);
      const box = String(adaptor.getAttribute(node, "viewBox") ?? "").split(/[\s,]+/).map(Number);
      const w = num("width"), h = num("height");
      if (box.length === 4 && box.every(Number.isFinite) && w > 0 && h > 0 && box[2] > 0 && box[3] > 0) {
        m = compose(m, [w / box[2], 0, 0, h / box[3], num("x") - box[0] * w / box[2], num("y") - box[1] * h / box[3]]);
        const [x0, y0] = applyAffine(m, box[0], box[1]), [x1, y1] = applyAffine(m, box[0] + box[2], box[1] + box[3]);
        clip = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
      }
    } else if (kind === "use") {
      // <use> may carry x/y offsets in addition to (or instead of) transform.
      const x = Number(adaptor.getAttribute(node, "x") || 0);
      const y = Number(adaptor.getAttribute(node, "y") || 0);
      if (x || y) m = compose(m, [1, 0, 0, 1, x, y]);
      let href = adaptor.getAttribute(node, "xlink:href") || adaptor.getAttribute(node, "href");
      if (href) {
        const id = href.replace(/^#/, "");
        const d = defs[id];
        if (d) records.push({ type: "path", d, m, ...(fill ? { fill } : {}), ...(clip ? { clip } : {}) });
      }
    } else if (kind === "rect") {
      const x = Number(adaptor.getAttribute(node, "x") || 0);
      const y = Number(adaptor.getAttribute(node, "y") || 0);
      const w = Number(adaptor.getAttribute(node, "width") || 0);
      const h = Number(adaptor.getAttribute(node, "height") || 0);
      records.push({ type: "rect", x, y, w, h, m, ...(fill ? { fill } : {}) });
    }
    if (marked) for (const r of records.slice(from)) r.marked = true;

    for (const child of kids(node)) walk(child, m, fill, clip, marked);
  }
  walk(svgNode, IDENTITY, null, null, false);
  return records;
}

// Find the <svg> element inside the returned <mjx-container>.
function findSvg(adaptor: any, node: any): any {
  const kind = adaptor.kind(node);
  if (kind === "svg") return node;
  if (kind === "#text" || kind === "#comment") return null;
  let children: any[];
  try { children = adaptor.childNodes(node) || []; } catch { return null; }
  for (const child of children) {
    const found = findSvg(adaptor, child);
    if (found) return found;
  }
  return null;
}

// A DOMAdaptor-shaped shim (kind/getAttribute/childNodes -- the only three
// methods collectGlyphs()/findSvg() actually call) over a REAL browser
// Element tree, for CDN-loaded MathJax's output. mathjax-full's own
// liteAdaptor (used by `_mj`) is a *virtual* lite-DOM; CDN MathJax
// (`_cdnMathJax`, loaded via loadCdnMathJax() below) hands back genuine
// `HTMLElement`s from `tex2svg()`, which don't share that interface --
// this shim lets collectGlyphs()/findSvg() work unmodified against either.
// Exported so the glyph-building path is testable with a hand-built fake
// element tree, without needing jsdom or a real browser (see
// test/mathtex-cdn-glyphs.test.ts).
export const domAdaptor = {
  kind: (n: any): string | undefined => (n?.tagName ? String(n.tagName).toLowerCase() : undefined),
  getAttribute: (n: any, name: string): string | null => n?.getAttribute?.(name) ?? null,
  childNodes: (n: any): any[] => Array.from(n?.children ?? []),
  textContent: (n: any): string => n?.textContent ?? "",
};

// --- environment wrapping ----------------------------------------------------
// manim wraps the tex string in an environment (default "align*") before
// handing it to LaTeX. MathJax doesn't need the environment for plain math,
// but honoring it keeps alignment (`&`, `\\`) and text environments working.
function wrapEnvironment(texString: string, env?: string): string {
  if (!env) return texString;
  // "align*" et al. are math environments MathJax understands; "center" and
  // friends are text environments used by Tex — MathJax has no \begin{center},
  // so we degrade those to a bare \text{...} at the call site (see Tex).
  const mathEnvs = new Set([
    "align", "align*", "aligned", "gather", "gather*", "gathered",
    "equation", "equation*", "array", "matrix", "cases",
  ]);
  if (mathEnvs.has(env)) {
    return `\\begin{${env}}${texString}\\end{${env}}`;
  }
  return texString;
}

// --- raw glyph builder -------------------------------------------------------
// Render one tex string to a FLAT list of glyph VMobjects in raw font units
// (y already negated to world y-up, but NOT scaled or centered). Keeping this
// unscaled and uncentered is what makes glyph *counts* stable across separate
// renders, which is how MathTex slices the full expression into parts.
const UNIT = 1 / 1000;

function styleGlyph(mob: VMobject, fill: Color, stroke: Color, fo: number, sw: number, so: number) {
  mob.fillColor = Color.parse(fill);
  mob.strokeColor = Color.parse(stroke);
  mob.fillOpacity = fo;
  mob.strokeWidth = sw;
  mob.strokeOpacity = so;
}

// Turn structural glyph records (from collectGlyphs, either lite-adaptor or
// real-DOM sourced -- the records are backend-agnostic {type, ...} shapes)
// into styled VMobjects. Shared by both the Node/lite-adaptor and browser/CDN
// paths in texToGlyphList() below, and independently unit-testable.
/** `marks`: gets for each glyph whether it is in the part that was looked for. */
function recordsToGlyphs(records: any[], config: MathTexConfig, marks?: boolean[]): VMobject[] {
  const fillColor = Color.parse(config.color ?? config.fillColor ?? WHITE);
  const strokeColor = Color.parse(config.strokeColor ?? config.color ?? WHITE);
  const fillOpacity = config.fillOpacity ?? 1;
  const strokeWidth = config.strokeWidth ?? 0;
  const strokeOpacity = config.strokeOpacity ?? (strokeWidth ? 1 : 0);

  const glyphs: VMobject[] = [];
  for (const rec of records) {
    const mob = new VMobject();
    if (rec.type === "path") {
      const subs = parsePathToSubpaths(rec.d);
      for (const sp of subs) {
        if (sp.length < 1) continue;
        mob.subpathStarts.push(mob.points.length);
        for (const p of sp) {
          let [x, y] = applyAffine(rec.m, p[0], p[1]);
          // Such a middle is a straight bar: what is past its box is taken to the edge of it.
          if (rec.clip) { x = Math.min(Math.max(x, rec.clip[0]), rec.clip[2]); y = Math.min(Math.max(y, rec.clip[1]), rec.clip[3]); }
          mob.points.push([x * UNIT, -y * UNIT, 0]);
        }
      }
    } else if (rec.type === "rect") {
      // Filled rectangle (fraction bar, sqrt vinculum) as a 4-corner subpath.
      const corners = [
        [rec.x, rec.y],
        [rec.x + rec.w, rec.y],
        [rec.x + rec.w, rec.y + rec.h],
        [rec.x, rec.y + rec.h],
      ].map(([cx, cy]) => applyAffine(rec.m, cx, cy));
      const pts = corners.map(([x, y]) => [x * UNIT, -y * UNIT, 0]);
      const loop = [...pts, pts[0]];
      mob.subpathStarts.push(0);
      mob.points.push(loop[0]);
      for (let i = 1; i < loop.length; i++) {
        const a = loop[i - 1], b = loop[i];
        const c1 = [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, 0];
        const c2 = [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3, 0];
        mob.points.push(c1, c2, b);
      }
    }
    if (mob.points.length) {
      let own = fillColor;
      if (rec.fill) own = colorOfFill(rec.fill) ?? fillColor;
      styleGlyph(mob, own, strokeColor, fillOpacity, strokeWidth, strokeOpacity);
      glyphs.push(mob);
      marks?.push(!!rec.marked);
    }
  }
  return glyphs;
}

/**
 * Build glyph VMobjects directly from a real browser `<svg>` Element (as
 * produced by CDN MathJax's `tex2svg()`), via the domAdaptor shim above.
 * Exported so this is independently testable with a hand-built fake element
 * tree -- see test/mathtex-cdn-glyphs.test.ts.
 */
export function glyphsFromDomSvg(svgElement: any, config: MathTexConfig = {}): VMobject[] {
  return recordsToGlyphs(collectGlyphs(domAdaptor, svgElement), config);
}

// One conversion: TeX in, glyph records out, on whichever MathJax is loaded.
function convertToRecords(wrapped: string, texString: string): any[] {
  if (_mj) {
    const { adaptor, doc } = _mj;
    const container = doc.convert(String(wrapped), { display: true });
    const svgNode = findSvg(adaptor, container);
    if (!svgNode) throw new Error("MathJax produced no <svg> for: " + texString);
    return collectGlyphs(adaptor, svgNode);
  }

  // CDN MathJax's tex2svg() returns a real <mjx-container> HTMLElement (not
  // a lite-adaptor virtual node) -- find its <svg> with a plain DOM query
  // rather than the adaptor-based findSvg(), then walk it with the same
  // collector every other path uses, via the domAdaptor shim.
  const container = _cdnMathJax.tex2svg(String(wrapped), { display: true });
  const svgEl = container?.querySelector?.("svg") ?? null;
  if (!svgEl) throw new Error("MathJax produced no <svg> for: " + texString);
  return collectGlyphs(domAdaptor, svgEl);
}

// --- TeX state that outlives one conversion ------------------------------------
// Every conversion runs on one MathJax document, and a definition made in one
// string (\def, \newcommand, \let, \DeclareMathOperator, \newenvironment, ...)
// stays defined for every later string (test/issue-153-tex-template.test.ts
// pins that). MathJax keeps them in three maps on the TeX input jax.
const DEFINITION_MAPS = ["new-Command", "new-Delimiter", "new-Environment"];
let _definitionMaps: Array<Map<string, any>> | null | undefined;
// Bumped whenever one of those maps is written to.
let _definitionsVersion = 0;

// The three maps, or null when this MathJax build does not expose them.
function definitionMaps(): Array<Map<string, any>> | null {
  if (_definitionMaps !== undefined) return _definitionMaps;
  _definitionMaps = null;
  try {
    const jax = _mj ? _mj.doc.inputJax?.[0] : _cdnMathJax?.startup?.document?.inputJax?.[0];
    const handlers = jax?.parseOptions?.handlers;
    // \grave has the sign "`", which MathJax takes for a prime and sets too high. The accent itself is right.
    const grave = handlers?.retrieve?.("macros")?.map?.get?.("grave");
    if (Array.isArray(grave?._args)) grave._args = ["02CB"];
    const maps: any[] = DEFINITION_MAPS.map((name) => handlers.retrieve(name)?.map);
    if (maps.every((m) => m && typeof m.set === "function" && typeof m.clear === "function" && typeof m.entries === "function")) {
      for (const m of maps) {
        for (const method of ["set", "delete", "clear"]) {
          const original = m[method];
          m[method] = function (this: any, ...args: any[]) {
            _definitionsVersion++;
            return original.apply(this, args);
          };
        }
      }
      _definitionMaps = maps;
    }
  } catch {
    _definitionMaps = null;
  }
  return _definitionMaps;
}

// A string that can change what a LATER string renders as (a definition, a
// package load, a colour or tag-form definition), or whose own output depends
// on the conversions before it (equation numbers, labels and references).
// Deliberately broad: a false match only costs a memo entry.
const STATEFUL_TEX = new RegExp(
  "\\\\(?:[egx]?def|let|global|require|label|tag|eqref|ref|notag|nonumber|mathtoolsset|Newextarrow" +
  "|(?:re)?new[a-zA-Z]+|provide[a-zA-Z]+|[Dd]eclare[a-zA-Z]+|define[a-zA-Z]+|use[a-zA-Z]+|set(?!minus(?![a-zA-Z]))[a-zA-Z]+)(?![a-zA-Z])" +
  "|\\\\begin\\s*\\{(?:equation|align|gather|multline|eqnarray|alignat|flalign|xalignat|xxalignat|numcases|subnumcases|empheq)\\}",
);

// --- memo of glyph records (#171) -------------------------------------------------
// One MathTex converts its string once in full and once per part, and scenes
// repeat strings, so the records of a conversion are kept by the string that
// produced them. A hit still builds fresh VMobjects (recordsToGlyphs), so
// nothing is shared between mobjects. A stateful string (above) is never
// stored and empties the memo, as does any write to the definition maps.
const MEMO_MAX_ENTRIES = 512;
const _memo = new Map<string, any[]>();
let _memoEnabled = true;
// The definitions the memo's entries were made under.
let _memoVersion = 0;
const _memoStats = { hits: 0, misses: 0, bypassed: 0, clears: 0 };

function clearMemo(): void {
  if (_memo.size === 0) return;
  _memo.clear();
  _memoStats.clears++;
}

function memoStore(key: string, records: any[]): void {
  if (_memo.size >= MEMO_MAX_ENTRIES) clearMemo();
  _memo.set(key, records);
}

// MathJax numbers the glyph ids of each conversion (MJX-<n>-...), which shows
// in texToSVG()'s output. A memo hit skips conversions, so it advances the
// counter by as many, and the ids stay what they would have been.
function skipConversionIds(count: number): void {
  const cache = _mj ? _mj.doc.outputJax?.fontCache : _cdnMathJax?.startup?.output?.fontCache;
  if (cache && typeof cache.nextID === "number") cache.nextID += count;
}

/** @internal Turn the glyph-record memo on or off (tests); turning it off empties it. */
export function _setMathTexMemo(enabled: boolean): void {
  _memoEnabled = enabled;
  if (!enabled) _memo.clear();
}

/** @internal Size, bound and counters of the glyph-record memo (tests). */
export function _mathTexMemoInfo(): { enabled: boolean; size: number; max: number; hits: number; misses: number; bypassed: number; clears: number } {
  return { enabled: _memoEnabled, size: _memo.size, max: MEMO_MAX_ENTRIES, ..._memoStats };
}

const _warned = new Set<string>();
function warnOnce(message: string): void {
  if (_warned.has(message)) return;
  _warned.add(message);
  logMessage("WARNING", message);
}

// Typeset a template's definitions so the expression that follows can use them.
function typesetDefinitions(definitions: string, template: TexTemplate): void {
  for (const name of template.getPackagesUnknownToMathJax()) {
    warnOnce(`TexTemplate: MathJax has no "${name}" package; commands from it will not be known to MathTex.`);
  }
  let error: string | null = null;
  if (_mj) {
    const html: string = _mj.adaptor.outerHTML(_mj.doc.convert(definitions, { display: true }));
    error = /data-mjx-error="([^"]*)"/.exec(html)?.[1] ?? null;
  } else {
    const container = _cdnMathJax.tex2svg(definitions, { display: true });
    error = container?.querySelector?.("[data-mjx-error]")?.getAttribute?.("data-mjx-error") ?? null;
  }
  if (error) warnOnce(`TexTemplate: MathJax could not read the preamble's definitions (${error}).`);
}

function texToRecords(wrapped: string, texString: string, template?: TexTemplate): any[] {
  const colored = withTexColors(wrapped, template ? template.getMathJaxDefinitions() : "");
  const records = typeset(colored.tex, colored.definitions.trim(), texString, template);
  return records.some((r) => r.fill) ? records.map((r) => (r.fill ? { ...r, fill: colored.fill(r.fill) } : r)) : records;
}

function typeset(wrapped: string, definitions: string, texString: string, template?: TexTemplate): any[] {
  if (!_mj && !_cdnMathJax) {
    throw new Error("MathTex requires MathJax; call `await initMathTex()` once before constructing.");
  }
  const maps = definitionMaps();
  // A conversion outside this function (texToSVG, or a caller using the
  // document initMathTex() returns) may have defined something since.
  if (_memoVersion !== _definitionsVersion) {
    clearMemo();
    _memoVersion = _definitionsVersion;
  }
  const stateful = STATEFUL_TEX.test(wrapped);

  if (!definitions) {
    if (!_memoEnabled || stateful) {
      if (_memoEnabled) _memoStats.bypassed++;
      try {
        return convertToRecords(wrapped, texString);
      } finally {
        if (stateful) clearMemo();
      }
    }
    const hit = _memo.get(wrapped);
    if (hit) {
      _memoStats.hits++;
      skipConversionIds(1);
      return hit;
    }
    _memoStats.misses++;
    const before = _definitionsVersion;
    const records = convertToRecords(wrapped, texString);
    // Something was defined by a route the pattern above does not know.
    if (_definitionsVersion !== before) clearMemo();
    else memoStore(wrapped, records);
    return records;
  }

  // With a template: define, convert, then put the definition maps back as
  // they were, so the template's macros do not reach any other mobject.
  const key = "\u0001" + definitions + "\u0001" + wrapped;
  const cacheable = _memoEnabled && maps !== null && !stateful;
  if (cacheable) {
    const hit = _memo.get(key);
    if (hit) {
      _memoStats.hits++;
      skipConversionIds(2);
      return hit;
    }
    _memoStats.misses++;
  } else if (_memoEnabled) {
    _memoStats.bypassed++;
  }
  const saved = maps ? maps.map((m) => [...m.entries()]) : null;
  const versionBefore = _definitionsVersion;
  try {
    typesetDefinitions(definitions, template!);
    const records = convertToRecords(wrapped, texString);
    if (cacheable) memoStore(key, records);
    return records;
  } finally {
    if (maps && saved) {
      maps.forEach((m, i) => {
        m.clear();
        for (const [k, v] of saved[i]) m.set(k, v);
      });
      _definitionsVersion = versionBefore;
      if (stateful) clearMemo();
    } else {
      warnOnce("TexTemplate: this MathJax build does not expose its macro tables, so the template's definitions stay defined for later MathTex mobjects.");
      clearMemo();
    }
  }
}

function texToGlyphList(texString: string, config: MathTexConfig): VMobject[] {
  const wrapped = wrapEnvironment(texString, config.texEnvironment);
  const records = texToRecords(String(wrapped), texString, config.texTemplate), failed = records.find((r) => r.type === "error");
  if (failed) warnOnce(`MathTex: MathJax cannot set ${JSON.stringify(texString)}, so nothing of it is drawn: ${failed.error}.`);
  return recordsToGlyphs(records, config);
}

// --- legacy public helper: build a scaled/centered VGroup from a tex string --
// Retained for backwards compatibility (index.ts re-exports it). Delegates to
// the raw glyph builder, then scales + positions like before.
export function texToVGroup(tex: string, config: MathTexConfig = {}): VGroup {
  const glyphs = texToGlyphList(String(tex), config);
  const group = new VGroup();
  group.add(...glyphs);

  const fillColor = Color.parse(config.color ?? config.fillColor ?? WHITE);
  const strokeColor = Color.parse(config.strokeColor ?? config.color ?? WHITE);
  const fillOpacity = config.fillOpacity ?? 1;
  const strokeWidth = config.strokeWidth ?? 0;
  const strokeOpacity = config.strokeOpacity ?? (strokeWidth ? 1 : 0);

  const fontSize = config.fontSize ?? 0.7;
  if (group.getHeight() > 1e-9) group.setHeight(fontSize);
  if (config.point) group.moveTo(config.point);
  else group.center();

  styleGlyph(group as any, fillColor, strokeColor, fillOpacity, strokeWidth, strokeOpacity);
  return group;
}

// --- SingleStringMathTex -----------------------------------------------------
// The atomic unit (manim: SingleStringMathTex). Renders exactly one tex string
// to glyph VMobjects. It is itself a VGroup whose submobjects are the glyphs.
export class SingleStringMathTex extends VGroup {
  tex: string;
  texEnvironment: string;

  constructor(texString = "", config: MathTexConfig = {}) {
    super();
    this.tex = String(texString);
    this.texEnvironment = config.texEnvironment ?? "align*";
    this.fillColor = Color.parse(config.color ?? config.fillColor ?? WHITE);
    this.strokeColor = Color.parse(config.strokeColor ?? config.color ?? WHITE);
    const glyphs = texToGlyphList(normalizeUnicodeScripts(this.tex), { ...config, texEnvironment: this.texEnvironment });
    this.add(...glyphs);
    this.fillOpacity = config.fillOpacity ?? 1;
    this.strokeWidth = config.strokeWidth ?? 0;
    this.strokeOpacity = config.strokeOpacity ?? (this.strokeWidth ? 1 : 0);
  }

  setStyle(style: any): this {
    for (const g of this.submobjects) (g as any).setStyle?.(style);
    return this;
  }
}

// --- MathTex (multi-string, part-addressable) --------------------------------
// Separate the trailing config object (if any) from the variadic tex strings.
function splitArgs(args: any[]): { texStrings: string[]; config: MathTexConfig } {
  let config: MathTexConfig = {};
  const strs = args.slice();
  const last = strs[strs.length - 1];
  if (strs.length > 0 && last !== null && typeof last === "object" && !Array.isArray(last)) {
    config = last as MathTexConfig;
    strs.pop();
  }
  return { texStrings: strs.map((s) => String(s)), config };
}

// Given the ordered break-substrings, count how many glyphs each one renders
// to on its own; those counts slice the full glyph list into parts. This
// mirrors manim's break_up_by_substrings, but at the glyph level: instead of
// SVG-path matching we render each part independently and trust MathJax to be
// deterministic about glyph counts.
function countGlyphs(part: () => string, config: MathTexConfig): number {
  try {
    const texString = part();
    if (texString.trim().length === 0) return 0;
    const records = texToRecords(String(wrapEnvironment(texString, config.texEnvironment)), texString, config.texTemplate);
    // A part such as "{a" is no TeX on its own. It counts as one, and the minus says so.
    return records.some((r) => r.type === "error") ? -1 : recordsToGlyphs(records, config).length;
  } catch {
    return 0;
  }
}

/** What the `...ByTex` part selectors accept: a substring, a RegExp, or an array of either. */
export type TexSelector = string | RegExp | ReadonlyArray<string | RegExp>;

/** What `selectParts()` and the methods beside it accept: also a range `[start, end]` of the source, or an array of ranges. */
export type TexPartSelector = TexSelector | readonly [number, number] | ReadonlyArray<string | RegExp | readonly [number, number]>;

// How high a formula is before it is scaled to `fontSize`, in the units of the TeX
// font. Beside the formulas, as their fields are part of the cache key.
const naturalHeights = new WeakMap<object, number>();

/** @internal The height of a formula as TeX set it. Two formulas whose `fontSize` is in this proportion have letters of one size. */
export function _naturalHeight(formula: MathTex): number {
  return naturalHeights.get(formula) ?? 0;
}

export class MathTex extends VGroup {
  tex: string;
  texStrings: string[];
  texEnvironment: string;
  argSeparator: string;
  substringsToIsolate: string[];
  texToColorMap: Record<string, ColorLike>;
  /** Each entry is a VGroup of the glyphs belonging to one addressable part. */
  parts: VGroup[];
  /** CE `tex_template`: the template given as `texTemplate`. Not set when none was given. */
  declare texTemplate?: TexTemplate;
  private _partTex: string[];
  /** The place of each part in the source, once they were sorted in another way. */
  declare private _partOrder?: number[];
  /** Backing value of {@link MathTex.fontSize}. */
  private _fontSizeValue!: number;

  /**
   * The size the formula was built at, in scene units: the `fontSize` option
   * (default 0.7), which is the height the whole formula is scaled to, not a
   * per-glyph size. Assigning a new size scales the formula about its centre
   * by `new / old` (as Manim CE's `font_size` setter rescales). The value is
   * the size last given: `scale()` does not change it. A size that is not a
   * positive finite number throws a `RangeError`.
   */
  get fontSize(): number {
    return this._fontSizeValue;
  }
  set fontSize(size: number) {
    if (!(typeof size === "number" && Number.isFinite(size) && size > 0)) {
      throw new RangeError(`MathTex.fontSize must be a positive finite number, got ${size}`);
    }
    const old = this._fontSizeValue;
    if (size === old) return;
    if (Number.isFinite(old) && old > 0) this.scale(size / old);
    this._fontSizeValue = size;
  }

  /** The TeX source: the strings the formula was built from, joined by its separator (ManimGL's `get_tex()`). Same as the `tex` field. */
  getTex(): string {
    return this.tex;
  }

  /** Manim CE's name for {@link MathTex.getTex} (`get_tex_string()`). */
  getTexString(): string {
    return this.tex;
  }

  // Backwards compatible: `new MathTex("x^2", { fontSize })` still works.
  // New:                  `new MathTex("x^2", "+", "1", { texToColorMap })`.
  constructor(...args: any[]) {
    super();
    const { texStrings, config } = splitArgs(args);

    this.texEnvironment = config.texEnvironment ?? "align*";
    this.argSeparator = config.argSeparator ?? this.defaultArgSeparator();
    this.substringsToIsolate = [
      ...(config.substringsToIsolate ?? []),
      ...(config.isolate ?? []),
    ];
    this.texToColorMap = config.texToColorMap ?? {};
    if (config.texTemplate) this.texTemplate = config.texTemplate;
    this.texStrings = texStrings.length ? texStrings : [""];

    // Full combined tex string (what actually gets rendered).
    this.tex = this.texStrings.join(this.argSeparator);

    this.fillColor = Color.parse(config.color ?? config.fillColor ?? WHITE);
    this.strokeColor = Color.parse(config.strokeColor ?? config.color ?? WHITE);

    // 1. Render the full expression to a flat glyph list.
    const renderConfig: MathTexConfig = { ...config, texEnvironment: this.texEnvironment };
    const allGlyphs = texToGlyphList(this.preprocessTex(this.tex), renderConfig);

    // 2. Determine the ordered list of "parts" (the break-substrings). Start
    //    from the individual tex string args, then further split each by the
    //    isolated substrings + texToColorMap keys.
    const isolateKeys = [
      ...this.substringsToIsolate,
      ...Object.keys(this.texToColorMap),
    ].filter((k) => k.length > 0);
    const partTex: string[] = [];
    for (const s of this.texStrings) {
      for (const piece of breakBySubstrings(s, isolateKeys)) {
        if (piece.length) partTex.push(piece);
      }
    }
    if (partTex.length === 0) partTex.push(this.tex);

    // 3. Count each part's glyphs by rendering it independently, then slice
    //    the full glyph list by those counts. If the counts don't line up with
    //    the full render (spacing/kerning glyphs, \text runs, etc.), fall back
    //    to a single part holding all glyphs so nothing is dropped.
    const counted = onlyLooking(() => partTex.map((p) => countGlyphs(() => this.preprocessTex(p), renderConfig))), counts = counted.map((c) => Math.abs(c));
    const total = counts.reduce((a, b) => a + b, 0);
    let marked = total === allGlyphs.length && !counted.some((c) => c < 0) ? null : onlyLooking(() => this.markedParts(isolateKeys, renderConfig, allGlyphs.length));
    // Parts such as "\\hl{" are only guessed to be one glyph. Often that is right, and then they stay.
    const keyOf = (list: Array<{ tex: string; count: number }>): string => JSON.stringify(list.flatMap(({ tex, count }) => Array(count).fill(isolateKeys.includes(tex) ? tex : "")));
    if (marked && total === allGlyphs.length && keyOf(marked) === keyOf(partTex.map((tex, i) => ({ tex, count: counts[i] })))) marked = null;

    this.parts = [];
    this._partTex = [];
    if (!marked && total === allGlyphs.length && partTex.length > 0) {
      let idx = 0;
      for (let i = 0; i < partTex.length; i++) {
        const part = new VGroup();
        part.add(...allGlyphs.slice(idx, idx + counts[i]));
        idx += counts[i];
        this.parts.push(part);
        this._partTex.push(partTex[i]);
      }
    } else if (marked) {
      let idx = 0;
      for (const { tex, count } of marked) {
        this.parts.push(new VGroup(...allGlyphs.slice(idx, idx += count)));
        this._partTex.push(tex);
      }
    } else {
      // Counts didn't reconcile: keep one part per tex-string arg if we can,
      // else a single all-glyph part. Glyphs are distributed proportionally.
      const part = new VGroup();
      part.add(...allGlyphs);
      this.parts.push(part);
      this._partTex.push(this.tex);
    }

    // 4. Attach the glyphs. For a SINGLE part (the common `new MathTex("x^2")`
    //    case) keep the legacy behavior: `submobjects` are the flat glyphs, so
    //    existing code / tests that index glyphs directly keep working. For
    //    multiple parts, `submobjects` are the part VGroups. Either way the
    //    part API (getPartByTex, ...) works off `this.parts`, and flat glyph
    //    access is available via `glyphs()`.
    if (this.parts.length <= 1) {
      this.add(...allGlyphs);
    } else {
      this.add(...this.parts);
    }

    this.fillOpacity = config.fillOpacity ?? 1;
    this.strokeWidth = config.strokeWidth ?? 0;
    this.strokeOpacity = config.strokeOpacity ?? (this.strokeWidth ? 1 : 0);

    // 5. Scale + position (was previously done inside texToVGroup).
    const fontSize = config.fontSize ?? 0.7, natural = this.getHeight();
    naturalHeights.set(this, natural);
    if (natural > 1e-9) this.setHeight(fontSize * onlyLooking(() => this.linesHigh(natural, renderConfig)));
    this._fontSizeValue = fontSize;
    if (config.point) this.moveTo(config.point);
    else this.center();

    // 6. Apply colors from texToColorMap on construction.
    if (Object.keys(this.texToColorMap).length) {
      this.setColorByTexToColorMap(this.texToColorMap);
    }
  }

  /** How many times as high it is as its highest line. Only a `Tex` has lines. */
  protected linesHigh(_natural: number, _config: MathTexConfig): number {
    return 1;
  }

  /**
   * The parts when they can't be set one by one, as in `\textbf{one two}` or `\hl{x} + y`: gives each place of a key a
   * color of its own, and reads from the glyphs where it is.
   */
  private markedParts(keys: string[], config: MathTexConfig, glyphs: number): Array<{ tex: string; count: number }> | null {
    const found: string[] = [], mark = (n: number): string => `#${(0x123000 + n).toString(16)}`;
    const any = [...keys].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!any.length) return null;
    const tex = this.tex.replace(new RegExp(`(${any.join("|")})|\\\\(?:(?:text)?color\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^{}]*\\}|definecolor(?:\\s*\\{[^{}]*\\}){3}|[a-zA-Z]+|[^])`, "g"), (all, key) => (key ? `\\textcolor{${mark(found.push(key))}}{${key}}` : all));
    let all: VMobject[];
    try { all = recordsToGlyphs(texToRecords(String(wrapEnvironment(this.preprocessTex(tex), config.texEnvironment)), tex, config.texTemplate), config); } catch { return null; }
    if (!found.length || all.length !== glyphs) return null;
    const names = new Map(found.map((key, i) => [mark(i + 1), key])), parts: Array<{ tex: string; count: number; at: string }> = [];
    for (const g of all) {
      const hex = g.fillColor.toHex().toLowerCase(), at = names.has(hex) ? hex : "", last = parts.at(-1);
      if (last?.at === at) last.count++;
      else parts.push({ tex: names.get(at) ?? "", count: 1, at });
    }
    return parts;
  }

  // Overridden by Tex (text mode) to wrap prose in \text{...}.
  protected defaultArgSeparator(): string {
    return " ";
  }

  // Hook for subclasses (Tex) to transform a tex piece before rendering.
  protected preprocessTex(tex: string): string {
    // MathJax draws Unicode super/subscripts (a², x₁) as blank glyphs.
    return normalizeUnicodeScripts(tex);
  }

  // --- flat glyph access (kept for compatibility & animations) --------------
  glyphs(): VMobject[] {
    const out: VMobject[] = [];
    for (const part of this.parts) {
      for (const g of part.submobjects) out.push(g as VMobject);
    }
    return out;
  }

  // --- part API (mirrors manim) ---------------------------------------------
  // A selector is a substring, a RegExp tested against each part's TeX source,
  // or an array of either (a part matches when any of them does), as in
  // ManimGL's string_mobject selectors. A plain string behaves as before.
  private _partMatches(i: number, selector: TexSelector): boolean {
    if (Array.isArray(selector)) return selector.some((s) => this._partMatches(i, s));
    if (selector instanceof RegExp) {
      selector.lastIndex = 0; // a /g or /y regex would otherwise remember the previous part
      return selector.test(this._partTex[i]);
    }
    const key = String(selector), part = this._partTex[i];
    return (key.includes("\\") ? part : withoutColors(part)).includes(key); // "red" is not in \textcolor{red}{x}
  }

  getPartsByTex(tex: TexSelector): VGroup[] {
    const out: VGroup[] = [];
    for (let i = 0; i < this.parts.length; i++) {
      if (this._partMatches(i, tex)) out.push(this.parts[i]);
    }
    return out;
  }

  getPartByTex(tex: TexSelector, config: { substringToIsolate?: string } = {}): VGroup | null {
    const needle: TexSelector = config.substringToIsolate ?? tex;
    for (let i = 0; i < this.parts.length; i++) {
      if (this._partMatches(i, needle)) return this.parts[i];
    }
    return null;
  }

  indexOfPart(part: VGroup): number {
    return this.parts.indexOf(part);
  }

  indexOfPartByTex(tex: string): number {
    const part = getFirstMatch(this._partTex, String(tex));
    return part;
  }

  setColorByTex(tex: TexSelector, color: ColorLike): this {
    for (const part of this.getPartsByTex(tex)) {
      (part as any).setColor(color);
    }
    return this;
  }

  setColorByTexToColorMap(map: Record<string, ColorLike>): this {
    for (const [tex, color] of Object.entries(map)) {
      this.setColorByTex(tex, color);
    }
    return this;
  }

  /**
   * The parts of the formula that `selector` names in its source, `getTex()`, whether they were isolated or not
   * (ManimGL's `select_parts`): every place of a text, every match of a RegExp, or a range `[start, end]`. Each
   * is a `VGroup` of glyphs that are still those of the formula. A place inside the name of a command is left
   * out; a range that cuts through a command is an error.
   */
  selectParts(selector: TexPartSelector): VGroup {
    const out = new VGroup();
    for (const [start, end, exact] of this._spans(selector)) {
      const glyphs = this._glyphsOf(start, end);
      if (glyphs?.length) out.add(new VGroup(...glyphs));
      else if (exact && !glyphs) throw new Error(`MathTex.selectParts(): [${start}, ${end}] cuts through a command: ${JSON.stringify(this.tex.slice(start, end))} in ${JSON.stringify(this.tex)}`);
    }
    return out;
  }

  /** The part number `index` of `selectParts()`, or `null`. A negative index counts from the end. */
  selectPart(selector: TexPartSelector, index = 0): VGroup | null {
    return (this.selectParts(selector).submobjects.at(index) as VGroup | undefined) ?? null;
  }

  /** ManimGL's `select_unisolated_substring`. Here `selectParts()` needs no isolated texts either, so it is the same. */
  selectUnisolatedSubstring(pattern: string | RegExp): VGroup {
    return this.selectParts(pattern);
  }

  /** Color what `selector` names, as in {@link MathTex.selectParts}. */
  setPartsColor(selector: TexPartSelector, color: ColorLike): this {
    for (const part of this.selectParts(selector).submobjects) (part as VGroup).setColor(color);
    return this;
  }

  /** `setPartsColor()` for each text of `map`. */
  setPartsColorByDict(map: Record<string, ColorLike>): this {
    for (const [tex, color] of Object.entries(map)) this.setPartsColor(tex, color);
    return this;
  }

  /**
   * Put a {@link DecimalNumber} in the place of a number of the formula (ManimGL's `make_number_changeable`), and give
   * it back: it looks the same and can change, with `setValue()` or `ChangeDecimalToValue`. `index` is the place to
   * take when the number is there several times; with `replaceAll` a `VGroup` with one for each place is given back.
   * The other options are those of `DecimalNumber`. What is beside the number does not move when it gets wider.
   * `null`, or an empty group, when the formula does not have the number.
   */
  makeNumberChangeable(value: number | string, config: DecimalNumberConfig & { replaceAll: true }): VGroup;
  makeNumberChangeable(value: number | string, config?: DecimalNumberConfig & { index?: number; replaceAll?: false }): DecimalNumber | null;
  makeNumberChangeable(value: number | string, { index = 0, replaceAll = false, ...config }: DecimalNumberConfig & { index?: number; replaceAll?: boolean } = {}): VGroup | DecimalNumber | null {
    const text = String(value).trim(), number = Number(text);
    if (!text || !Number.isFinite(number)) throw new TypeError(`MathTex.makeNumberChangeable(): ${JSON.stringify(value)} is not a number`);
    const all = this.selectParts(text).submobjects as VGroup[], parts = replaceAll ? all : all.slice(index).slice(0, 1);
    const made = parts.map((part) => {
      const glyphs = part.submobjects as VMobject[], first = glyphs[0];
      if (first instanceof DecimalNumber) return first;
      const decimal = new DecimalNumber(number, {
        numDecimalPlaces: text.split(".")[1]?.length ?? 0, groupWithCommas: false, mobClass: MathTex, color: first.fillColor as any,
        fillOpacity: first.fillOpacity, strokeWidth: first.strokeWidth, strokeOpacity: first.strokeOpacity, ...config,
      });
      const width = (m: Mobject): number => m.getRight()[0] - m.getLeft()[0], digits = decimal.submobjects.filter((m) => m !== decimal.backgroundRectangle);
      if (config.fontSize == null) decimal.fontSize *= Math.hypot(width(first), first.getHeight()) / Math.hypot(width(digits[0]), digits[0].getHeight());
      decimal.shift([0, 1, 2].map((k) => [first.getLeft()[0], first.getBottom()[1], first.getCenter()[2]][k] - [digits[0].getLeft()[0], digits[0].getBottom()[1], digits[0].getCenter()[2]][k]));
      for (const list of new Set([this, ...this.parts])) {
        const at = list.submobjects.indexOf(first);
        if (at >= 0) list.submobjects = list.submobjects.flatMap((m) => (m === first ? [decimal] : glyphs.includes(m as VMobject) ? [] : [m]));
      }
      (this._numbers ??= new Map()).set(decimal, glyphs.length);
      return decimal;
    });
    return replaceAll ? new VGroup(...made) : made[0] ?? null;
  }

  /** The places in the source that a selector names, and whether each was given as a range. */
  private _spans(selector: TexPartSelector): Array<[number, number, boolean]> {
    const { tex } = this;
    if (typeof selector === "string") {
      const out: Array<[number, number, boolean]> = [];
      if (selector) for (let i = tex.indexOf(selector); i >= 0; i = tex.indexOf(selector, i + selector.length)) out.push([i, i + selector.length, false]);
      return out;
    }
    if (selector instanceof RegExp) {
      return [...tex.matchAll(new RegExp(selector.source, selector.flags.replace(/[gy]/g, "") + "g"))].filter((m) => m[0]).map((m) => [m.index, m.index + m[0].length, false]);
    }
    const list = selector as readonly any[];
    if (!Array.isArray(list)) throw new TypeError("MathTex.selectParts(): the selector is a text, a RegExp, a range [start, end], or an array of these");
    if (list.length !== 2 || !list.every((n) => typeof n === "number")) return list.flatMap((s) => this._spans(s));
    const [start, end] = list.map((n) => (n < 0 ? n + tex.length : n));
    if (!(Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start < end && end <= tex.length)) {
      throw new RangeError(`MathTex.selectParts(): [${list}] is not a range of the source, which has ${tex.length} characters`);
    }
    return [[start, end, true]];
  }

  /**
   * The glyphs of a range of the source: the formula is set once more, with a mark around the range, and only the
   * numbers of the marked glyphs are taken, so nothing moves. `null` when the range is not a piece of its own.
   */
  private _glyphsOf(start: number, end: number): VMobject[] | null {
    const { tex } = this, all = this._inSource();
    for (const name of tex.matchAll(/\\([a-zA-Z]+|[^])/g)) {
      const to = name.index + name[0].length;
      if ((start > name.index && start < to) || (end > name.index && end < to)) return null;
    }
    const mark = `\\class{${PART_MARK}}{${tex.slice(start, end)}}`;
    // In braces for a place that takes one thing, as in x^2. Without them first, as braces can take the space around a sign.
    for (const piece of [mark, `{${mark}}`]) {
      try {
        const wrapped = wrapEnvironment(this.preprocessTex(tex.slice(0, start) + piece + tex.slice(end)), this.texEnvironment);
        const marks: boolean[] = [];
        onlyLooking(() => recordsToGlyphs(texToRecords(String(wrapped), tex, this.texTemplate), {}, marks));
        if (marks.length === all.length) return [...new Set(all.filter((_, i) => marks[i]))];
      } catch { /* not a piece of its own, in this way */ }
    }
    return null;
  }

  /** For each number that can change, how many glyphs it took the place of. */
  declare private _numbers?: Map<Mobject, number>;

  /** The glyphs in the order of the source, one for each that TeX set, also after `sortAlphabetically()`. */
  private _inSource(): VMobject[] {
    const order = this._partOrder;
    const parts = order ? this.parts.map((p, i) => ({ p, at: order[i] })).sort((a, b) => a.at - b.at).map((x) => x.p) : this.parts;
    return parts.flatMap((p) => p.submobjects.flatMap((m) => Array<VMobject>(this._numbers?.get(m) ?? 1).fill(m as VMobject)));
  }

  setOpacityByTex(tex: TexSelector, opacity = 0.5): this {
    for (const part of this.getPartsByTex(tex)) {
      (part as any).setOpacity(opacity);
    }
    return this;
  }

  sortAlphabetically(): this {
    const order = this.parts
      .map((p, i) => ({ p, t: this._partTex[i], at: this._partOrder?.[i] ?? i }))
      .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    this.parts = order.map((o) => o.p);
    this._partTex = order.map((o) => o.t);
    this._partOrder = order.map((o) => o.at);
    if (this.parts.length > 1) this.submobjects = this.parts.slice();
    return this;
  }

  setStyle(style: any): this {
    for (const part of this.parts) (part as any).setStyle?.(style);
    return this;
  }
}

// index of the first part whose tex contains `needle`, or -1.
function getFirstMatch(partTex: string[], needle: string): number {
  for (let i = 0; i < partTex.length; i++) {
    if (partTex[i].includes(needle)) return i;
  }
  return -1;
}

// Break a single tex string into ordered pieces at the given substrings,
// keeping the substrings themselves as pieces (manim: break_up_by_substrings).
function breakBySubstrings(texString: string, substrings: string[]): string[] {
  // Longest-first so nested/overlapping isolate keys match greedily.
  const keys = substrings.filter((s) => s.length).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return [texString];

  const pieces: string[] = [];
  let i = 0;
  let buffer = "";
  while (i < texString.length) {
    let matched = "";
    for (const k of keys) {
      if (texString.startsWith(k, i)) { matched = k; break; }
    }
    if (matched) {
      if (buffer) { pieces.push(buffer); buffer = ""; }
      pieces.push(matched);
      i += matched.length;
    } else {
      // A key that is also the name of a color: not in \\textcolor{red}.
      const n = texString[i] === "\\" ? colorCommandAt(texString, i) || 1 : 1;
      buffer += texString.slice(i, i + n);
      i += n;
    }
  }
  if (buffer) pieces.push(buffer);
  return pieces;
}

// --- Tex (text mode) ---------------------------------------------------------
// Renders content as upright PROSE rather than italic math. MathJax has no
// LaTeX text mode of its own, so we wrap plain runs in \text{...} (which uses
// the upright roman font) and leave $...$ / \(...\) math untouched.
export class Tex extends MathTex {
  constructor(...args: any[]) {
    super(...args);
  }

  protected defaultArgSeparator(): string {
    return "";
  }

  // Wrap prose in \text{...} so it renders upright. Runs already inside math
  // delimiters ($...$) or already \text{...} are left as-is.
  protected preprocessTex(tex: string): string {
    return toTextMode(tex, this.macros());
  }

  /** The commands that the template or an earlier text defined. */
  private macros(): (name: string) => boolean {
    const template = this.texTemplate?.getMathJaxDefinitions() ?? "", earlier = definitionMaps()?.[0];
    return (name) => !!earlier?.has(name) || new RegExp(`^\\\\[a-zA-Z]+\\*?\\s*\\{?\\s*\\\\${name}(?![a-zA-Z])`, "m").test(template);
  }

  // `fontSize` is the height of the highest line, so that a second line does not make the letters smaller.
  protected linesHigh(natural: number, config: MathTexConfig): number {
    const lines = texTextMode(this.tex, this.macros())?.lines ?? [];
    if (lines.length < 2) return 1;
    // Without colors: a line on its own does not know those that another line defines.
    const highest = Math.max(...lines.map((line) => {
      const records = texToRecords(String(wrapEnvironment(withoutColors(line), config.texEnvironment)), line, config.texTemplate);
      return new VGroup(...recordsToGlyphs(records.map((r) => ({ ...r, fill: null })), config)).getHeight();
    }));
    return highest > 1e-9 ? natural / highest : 1;
  }
}

/**
 * ManimGL's name for the text-mode class. In ManimGL `Tex` is math mode and
 * `TexText` is text mode; here (as in Manim CE) `MathTex` is math mode and
 * `Tex` is text mode, so a GL scene's `TexText(...)` is this library's `Tex`.
 */
export const TexText = Tex;
export type TexText = Tex;

// Wrap a command-free prose run in \text{...}, hoisting TeX control
// sequences (\LaTeX, \alpha, ...) OUT of the wrapper -- base MathJax does
// not expand macros inside \text{} (that needs the textmacros extension),
// so \text{This is some \LaTeX} renders an error box instead of the logo.
// Plain prose -> \text{...}; Unicode script runs are lifted out of the \text
// wrapper into real math scripts (\text{a}^{2}) so they actually render.
function wrapPlain(part: string): string {
  if (!hasUnicodeScripts(part)) return `\\text{${part}}`;
  const norm = normalizeUnicodeScripts(part);
  return norm
    .split(/([_^]\{[^}]*\})/)
    .filter((x) => x.length)
    .map((x) => (/^[_^]\{/.test(x) ? x : `\\text{${x}}`))
    .join("");
}

function wrapProse(run: string): string {
  const parts = run.split(/(\\[a-zA-Z]+\s*)/);
  return parts
    .filter((part) => part.length)
    .map((part) => (part.startsWith("\\") ? part : wrapPlain(part)))
    .join("");
}

// Convert a Tex string to something MathJax renders upright. If the string has
// no math delimiters and isn't already a \text/\mathrm command, wrap the whole
// thing in \text{...}. If it contains $...$ segments, wrap only the non-math
// runs.
function toTextMode(tex: string, macros: (name: string) => boolean): string {
  if (tex.length === 0) return tex;
  const text = texTextMode(tex, macros);
  if (text) return text.tex;
  if (/^\s*\\(text|mathrm|mbox|textrm)\s*\{/.test(tex)) return tex;

  if (!tex.includes("$")) {
    return wrapProse(tex);
  }

  // Mixed prose + inline math: split on $...$ and wrap prose runs only.
  const out: string[] = [];
  let inMath = false;
  let buf = "";
  for (let i = 0; i < tex.length; i++) {
    const ch = tex[i];
    if (ch === "$") {
      if (inMath) {
        out.push(normalizeUnicodeScripts(buf)); // math run

      } else if (buf.length) {
        out.push(wrapProse(buf));
      }
      buf = "";
      inMath = !inMath;
    } else {
      buf += ch;
    }
  }
  if (buf.length) out.push(inMath ? normalizeUnicodeScripts(buf) : wrapProse(buf));
  return out.join("");
}

// ---------------------------------------------------------------------------
// matchTex — Motion Canvas parity (MC6): MC's `Latex.tex(newStr, duration)`
// animates a LaTeX string in place, treating `{{...}}` as match groups. Here
// the `{{...}}` groups become substringsToIsolate on a fresh MathTex and the
// morph is a TransformMatchingTex. Play the returned animation, then keep
// using `anim.target` (the old mobject is replaced on screen by the match).
// ---------------------------------------------------------------------------

/** Parse MC-style `{{group}}` markers: returns the tex with markers stripped
 *  plus the list of isolated group strings. */
export function parseTexGroups(tex: string): { tex: string; isolate: string[] } {
  // Balanced-brace scan, NOT a non-greedy regex: `{{\frac{1}{2}}}` must
  // capture the whole fraction — /\{\{(.*?)\}\}/ stopped at the first `}}`
  // inside it, producing unbalanced isolate keys that corrupted the tex
  // (found by the 3b1b Taylor-series recreation).
  const isolate: string[] = [];
  let out = "";
  let i = 0;
  while (i < tex.length) {
    if (tex[i] === "{" && tex[i + 1] === "{") {
      // Find the matching `}}` tracking brace depth from AFTER the marker.
      let depth = 0;
      let j = i + 2;
      for (; j < tex.length; j++) {
        if (tex[j] === "{") depth++;
        else if (tex[j] === "}") {
          if (depth === 0 && tex[j + 1] === "}") break;
          depth--;
        }
      }
      if (j < tex.length) {
        const inner = tex.slice(i + 2, j);
        const t = inner.trim();
        if (t.length) isolate.push(t);
        out += inner;
        i = j + 2;
        continue;
      }
    }
    out += tex[i];
    i++;
  }
  return { tex: out, isolate };
}

export interface MatchTexResult {
  animation: TransformMatchingTex;
  target: MathTex;
}

/**
 * Build the target MathTex for `newTexString` (with `{{...}}` groups
 * isolated, MC-style) and a TransformMatchingTex morphing `old` into it.
 * Extra isolate keys and the old mobject's isolate list are honored so
 * shared substrings pair up. Usage:
 *
 * ```ts
 * const { animation, target } = matchTex(eq, "{{a^2}} + {{b^2}} = c^2");
 * await scene.play(animation);   // `target` is now on screen
 * ```
 */
export function matchTex(
  old: MathTex,
  newTexString: string,
  config: MathTexConfig & { keyMap?: Record<string, string>; runTime?: number } = {},
): MatchTexResult {
  const { keyMap, runTime, ...texConfig } = config as any;
  const parsed = parseTexGroups(newTexString);
  const target = new MathTex(parsed.tex, {
    ...texConfig,
    substringsToIsolate: [
      ...parsed.isolate,
      ...(texConfig.substringsToIsolate ?? []),
      ...old.substringsToIsolate,
    ],
  });
  // Keep the new expression where the old one sits (MC edits in place).
  target.moveTo(old.getCenter());
  const animation = new TransformMatchingTex(old, target, { keyMap, runTime });
  // Fulfill the "old is replaced by target" contract for real: after the
  // morph, drop the old mobject AND the loose target parts the child
  // FadeIns introduced, and put the actual `target` on the scene (their
  // geometries coincide at alpha 1, so the swap is invisible). Without
  // this, chaining morphs animated an off-screen mobject while stale
  // glyphs piled up -- the cleanup gotcha diffTo()'s doc comment warns
  // about, now handled inside the wrapper.
  const introduced = animation.getMobjectsToIntroduce();
  // hashExtra: both are in the cache key already, as fields of the animation.
  // In a scene the matching transform swaps them by itself, also as part of a group.
  const remove = animation.getMobjectsToRemove;
  (animation as any).getMobjectsToRemove = Object.assign(() => (sceneOf(animation) ? remove.call(animation) : [...introduced, old]), { hashExtra: () => "swap" });
  (animation as any).introduced = target;
  return { animation, target };
}
