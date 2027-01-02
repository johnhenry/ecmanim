// OPTIONAL Node-only backend: render LaTeX with a REAL TeX toolchain instead of
// MathJax. Some constructs (exotic packages, precise kerning, custom fonts) only
// render correctly through actual LaTeX. This backend shells out to
// `latex`/`pdflatex` to produce a DVI/PDF, then `dvisvgm --no-fonts` to convert
// that to an SVG whose glyphs are real vector paths. The SVG is then turned into
// animatable VMobjects via the shared SVGMobject path.
//
//   REQUIRES a TeX distribution (`latex` + `dvisvgm`) on PATH. Neither is
//   installed in every environment. When the toolchain is absent,
//   `texToSVGViaDvisvgm` throws a clear, actionable error, and callers should
//   fall back to MathTex (MathJax). `mathTexDvisvgmOrFallback` does exactly
//   that.
//
// Results are cached on disk keyed by a hash of the (wrapped) tex source, so
// repeated renders of the same equation skip the expensive toolchain run.

import { VGroup } from "./VMobject.ts";
import { SVGMobject } from "./svg_mobject.ts";
import { MathTex, initMathTex } from "./mathtex.ts";
import { Color, WHITE } from "../core/color.ts";
import { warnOnce } from "../core/warn_once.ts";
import type { MathTexConfig } from "./mathtex.ts";
import type { TexTemplate } from "./tex_template.ts";

// Lazy Node builtins (kept out of module top-level so a browser bundle that
// merely imports the types doesn't choke on node: specifiers).
async function nodeModules() {
  const [fs, os, path, crypto, cp] = await Promise.all([
    import("node:fs"),
    import("node:os"),
    import("node:path"),
    import("node:crypto"),
    import("node:child_process"),
  ]);
  return { fs, os, path, crypto, cp };
}

function isNode(): boolean {
  return typeof process !== "undefined" && !!(process as any).versions?.node;
}

// Return the absolute path of `cmd` if it exists on PATH, else null. Uses a
// cross-platform `which`/`where` lookup; caches nothing (cheap, called rarely).
async function whichBin(cmd: string): Promise<string | null> {
  const { cp } = await nodeModules();
  const finder = process.platform === "win32" ? "where" : "which";
  return await new Promise<string | null>((resolve) => {
    const child = cp.execFile(finder, [cmd], (err: any, stdout: string) => {
      if (err) return resolve(null);
      const first = String(stdout).split(/\r?\n/).find((l) => l.trim().length);
      resolve(first ? first.trim() : null);
    });
    child.on("error", () => resolve(null));
  });
}

/** Which TeX->SVG binaries are available. Both must be present to render. */
export interface DvisvgmToolchain {
  latex: string | null;   // `latex` (dvi) preferred; `pdflatex` fallback
  pdflatex: string | null;
  dvisvgm: string | null;
  available: boolean;     // true iff (latex||pdflatex) && dvisvgm
}

/** For every compiler. The document must not run programs, whatever the TeX installation allows. */
const TEX_FLAGS = ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error"];

/** The engines a template may name as `texCompiler`. */
const COMPILERS = ["latex", "pdflatex", "xelatex", "lualatex", "luatex"];

interface Compiler { bin: string; args: string[]; ext: string }

/** The compilers a template asks for, in their order, or `null` for the default: latex, or pdflatex when there is none. */
function compilersOf(template?: TexTemplate): Compiler[] | null {
  const bins = template?.texCompiler ?? "latex";
  if (!Array.isArray(bins)) return compilerOf(bins, template);
  if (!bins.length) throw new Error("TexTemplate: texCompiler is an empty list.");
  return bins.flatMap((bin) => compilerOf(bin, template) ?? [{ bin, args: ["-output-format=dvi"], ext: ".dvi" }]);
}

function compilerOf(bin: string, template?: TexTemplate): Compiler[] | null {
  const format = template?.outputFormat ?? ".dvi";
  if (!COMPILERS.includes(bin)) throw new Error(`TexTemplate: texCompiler must be one of ${COMPILERS.join(", ")}, got ${JSON.stringify(bin)}.`);
  if (bin === "xelatex") {
    if (format !== ".xdv" && format !== ".pdf") throw new Error(`TexTemplate: xelatex writes ".xdv" or ".pdf", so outputFormat cannot be ${JSON.stringify(format)}.`);
    return [{ bin, args: format === ".xdv" ? ["-no-pdf"] : [], ext: format }];
  }
  if (format !== ".dvi" && format !== ".pdf") throw new Error(`TexTemplate: ${bin} writes ".dvi" or ".pdf", so outputFormat cannot be ${JSON.stringify(format)}.`);
  if (bin === "latex" && format === ".dvi") return null;
  return [{ bin, args: ["-output-format=" + format.slice(1)], ext: format }];
}

/** Detect the on-PATH TeX toolchain. */
export async function detectDvisvgmToolchain(): Promise<DvisvgmToolchain> {
  if (!isNode()) {
    return { latex: null, pdflatex: null, dvisvgm: null, available: false };
  }
  const [latex, pdflatex, dvisvgm] = await Promise.all([
    whichBin("latex"),
    whichBin("pdflatex"),
    whichBin("dvisvgm"),
  ]);
  return {
    latex,
    pdflatex,
    dvisvgm,
    available: !!(latex || pdflatex) && !!dvisvgm,
  };
}

/**
 * @internal The LaTeX document for one equation: a minimal standalone one, or
 * the given template's (its preamble, document class and document commands).
 */
export function _buildLatexDoc(tex: string, texEnvironment?: string, template?: TexTemplate): string {
  const body = texEnvironment
    ? `\\begin{${texEnvironment}}${tex}\\end{${texEnvironment}}`
    : `\\[${tex}\\]`;
  if (template) return template.getTexcodeForExpression(body) + "\n";
  return [
    "\\documentclass[preview]{standalone}",
    "\\usepackage{amsmath}",
    "\\usepackage{amssymb}",
    "\\usepackage{amsfonts}",
    "\\begin{document}",
    body,
    "\\end{document}",
    "",
  ].join("\n");
}

async function cacheDir(): Promise<string> {
  const { os, path, fs } = await nodeModules();
  const dir = path.join(os.tmpdir(), "ecmanim-dvisvgm-cache");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function hashTex(doc: string): Promise<string> {
  const { crypto } = await nodeModules();
  return crypto.createHash("sha256").update(doc).digest("hex").slice(0, 32);
}

function runProcess(
  cp: any,
  bin: string,
  args: string[],
  cwd: string,
): Promise<{ code: number; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = cp.spawn(bin, args, { cwd });
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code: number) => resolve({ code: code ?? 0, stdout, stderr }));
  });
}

/**
 * Render `tex` to an SVG string via a real TeX toolchain (latex/pdflatex +
 * dvisvgm --no-fonts), with an on-disk cache keyed by the tex source.
 *
 * @throws a clear "TeX toolchain not found; falls back to MathJax" error when
 *         `latex`/`pdflatex`/`dvisvgm` are not installed, so the caller can
 *         degrade to MathTex.
 */
export async function texToSVGViaDvisvgm(
  tex: string,
  config: MathTexConfig = {},
): Promise<string> {
  if (!isNode()) {
    throw new Error(
      "texToSVGViaDvisvgm is a Node-only backend (needs a TeX toolchain); " +
      "falls back to MathJax in the browser.",
    );
  }
  const { fs, path, cp } = await nodeModules();
  const compilers = compilersOf(config.texTemplate);
  const tc = await detectDvisvgmToolchain();
  const paths = compilers ? await Promise.all(compilers.map((c) => whichBin(c.bin))) : [tc.latex || tc.pdflatex];
  const lacking = paths.findIndex((p) => !p), named = compilers?.[Math.max(0, lacking)].bin;
  if (lacking >= 0 || !tc.dvisvgm) {
    const missing = [
      lacking >= 0 ? named ?? "latex/pdflatex" : null,
      !tc.dvisvgm ? "dvisvgm" : null,
    ].filter(Boolean).join(" and ");
    throw new Error(
      `TeX toolchain not found (missing ${missing}); falls back to MathJax. ` +
      `Install a TeX distribution (e.g. TeX Live) providing \`${named ?? "latex"}\` and \`dvisvgm\` to use this backend.`,
    );
  }

  const doc = _buildLatexDoc(String(tex), config.texEnvironment, config.texTemplate);
  const key = await hashTex(compilers ? [...compilers.flatMap((c) => [c.bin, ...c.args]), doc].join("\n") : doc);
  const dir = await cacheDir();
  const cachedSvg = path.join(dir, key + ".svg");
  if (fs.existsSync(cachedSvg)) {
    return fs.readFileSync(cachedSvg, "utf-8");
  }

  // Scratch working directory for this compile.
  const work = fs.mkdtempSync(path.join(dir, "work-"));
  const jobname = "eq";
  const texFile = path.join(work, jobname + ".tex");
  fs.writeFileSync(texFile, doc, "utf-8");

  try {
    let svgSource = ""; // path to the dvi or pdf dvisvgm will read
    if (compilers) {
      // One after the other in the same folder, as CE does: a later one finds what an earlier one wrote.
      for (const [i, compiler] of compilers.entries()) {
        const r = await runProcess(cp, paths[i]!, [
          ...compiler.args, ...TEX_FLAGS, jobname + ".tex",
        ], work);
        svgSource = path.join(work, jobname + compiler.ext);
        if (r.code !== 0 || !fs.existsSync(svgSource)) {
          throw new Error(`${compiler.bin} failed:\n` + (r.stdout || r.stderr).slice(-2000));
        }
      }
    } else if (tc.latex) {
      const r = await runProcess(cp, tc.latex, [
        ...TEX_FLAGS, jobname + ".tex",
      ], work);
      const dvi = path.join(work, jobname + ".dvi");
      if (r.code !== 0 || !fs.existsSync(dvi)) {
        throw new Error("latex failed:\n" + (r.stdout || r.stderr).slice(-2000));
      }
      svgSource = dvi;
    } else {
      // pdflatex -> PDF; dvisvgm reads PDF with --pdf.
      const r = await runProcess(cp, tc.pdflatex!, [
        ...TEX_FLAGS, jobname + ".tex",
      ], work);
      const pdf = path.join(work, jobname + ".pdf");
      if (r.code !== 0 || !fs.existsSync(pdf)) {
        throw new Error("pdflatex failed:\n" + (r.stdout || r.stderr).slice(-2000));
      }
      svgSource = pdf;
    }

    const outSvg = path.join(work, jobname + ".svg");
    const dvisvgmArgs = svgSource.endsWith(".pdf")
      ? ["--pdf", "--no-fonts", "-o", outSvg, svgSource]
      : ["--no-fonts", "-o", outSvg, svgSource];
    const dr = await runProcess(cp, tc.dvisvgm!, dvisvgmArgs, work);
    if (dr.code !== 0 || !fs.existsSync(outSvg)) {
      throw new Error("dvisvgm failed:\n" + (dr.stdout || dr.stderr).slice(-2000));
    }

    const svg = fs.readFileSync(outSvg, "utf-8");
    fs.writeFileSync(cachedSvg, svg, "utf-8"); // populate cache
    return svg;
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Animatable LaTeX math rendered through a real TeX toolchain. Because the
 * toolchain is optional and slow, construct it with the async factory
 * `mathTexDvisvgm(tex, config)` (below). The class extends VGroup and holds the
 * glyph VMobjects parsed from the dvisvgm SVG.
 */
export class MathTexDvisvgm extends VGroup {
  tex: string;

  constructor(tex: string, svgMobject?: SVGMobject) {
    super();
    this.tex = String(tex);
    if (svgMobject) this.add(...svgMobject.submobjects);
  }
}

/**
 * Async factory: render `tex` with the TeX toolchain and build VMobjects from
 * the resulting SVG (reusing SVGMobject's path parser). Sizes by
 * `config.fontSize` (default 0.7, matching MathTex). Black when no color is given.
 * From a PDF, fraction bars stay black and thin; {@link mathTex} colors and scales them.
 *
 * @throws the toolchain-not-found error from texToSVGViaDvisvgm when latex/
 *         dvisvgm are unavailable. Use `mathTexDvisvgmOrFallback` to degrade to
 *         MathTex automatically.
 */
export async function mathTexDvisvgm(
  tex: string,
  config: MathTexConfig = {},
): Promise<MathTexDvisvgm> {
  return fromSVG(tex, await texToSVGViaDvisvgm(tex, config), config);
}

// `factory`: for mathTex(), where bars from a PDF grow with the formula and `strokeColor` is for the glyphs only.
function fromSVG(tex: string, svg: string, config: MathTexConfig, factory = false): MathTexDvisvgm {
  const fontSize = config.fontSize ?? 0.7;
  const svgMob = new SVGMobject(svg, {
    height: fontSize,
    color: config.color as any,
    fillColor: config.fillColor as any,
    strokeColor: factory ? undefined : config.strokeColor as any,
    point: config.point,
    scaleStroke: factory,
  });
  const { fillOpacity, strokeWidth, strokeOpacity = strokeWidth ? 1 : 0 } = config;
  // A color fills every shape, also a bar without a fill of its own (#438): what is a glyph is then in the file.
  const colored = (config.color ?? config.fillColor) != null && (fillOpacity != null || strokeWidth != null);
  const inFile = colored ? new SVGMobject(svg).getFamily() as any[] : null;
  for (const [i, m] of (svgMob.getFamily() as any[]).entries()) {
    const glyph = (inFile ? inFile[i] : m).fillOpacity > 0;
    if (!glyph && !(m.strokeOpacity > 0 && m.strokeWidth > 0)) continue;
    // A fraction bar from a PDF is a stroke: it goes with the fill of the glyphs, and stays as thick as it is.
    if (fillOpacity != null) m[glyph ? "fillOpacity" : "strokeOpacity"] = fillOpacity;
    if (!glyph) continue;
    if (config.strokeColor != null) m.strokeColor = Color.parse(config.strokeColor);
    else if (strokeWidth != null) m.strokeColor = m.fillColor;
    if (strokeWidth == null) continue;
    m.strokeWidth = strokeWidth;
    m.strokeOpacity = strokeOpacity;
  }
  const mob = new MathTexDvisvgm(tex, svgMob);
  if (config.point) mob.moveTo(config.point);
  else mob.center();
  return mob;
}

/**
 * Try the dvisvgm (real TeX) backend; if the toolchain isn't installed (or any
 * render error occurs), gracefully fall back to a normal MathTex (MathJax).
 * Warns once per cause when TeX is there and the formula or the template failed.
 * Always resolves to an animatable VGroup-derived mobject.
 */
export async function mathTexDvisvgmOrFallback(
  tex: string,
  config: MathTexConfig = {},
): Promise<MathTexDvisvgm | MathTex> {
  try {
    return await mathTexDvisvgm(tex, config);
  } catch (error) {
    const reason = String((error as Error)?.message ?? error);
    // Of a failed TeX run the lines that say what is wrong ("! ...") and where ("l.7 ..."), not the whole log.
    const errors = reason.split("\n").filter((l) => /^(!|l\.\d)/.test(l));
    const why = errors.length ? [reason.split("\n")[0], ...errors].join(" ") : reason.slice(0, 300);
    if (isNode() && !reason.startsWith("TeX toolchain not found")) {
      warnOnce("dvisvgm-fallback:" + reason, `mathTexDvisvgmOrFallback(): typeset with MathJax instead, because the LaTeX renderer failed. ${why}`);
    }
    // Toolchain missing or render failed — degrade to the MathJax path. Note
    // MathTex is synchronous but requires initMathTex(); callers that use this
    // fallback should ensure `await initMathTex()` has run.
    return new MathTex(tex, config);
  }
}

/** Options of {@link mathTex}. */
export interface MathTexFactoryConfig extends MathTexConfig {
  /** `"mathjax"` (default) gives a {@link MathTex}, `"latex"` runs a real LaTeX and gives a {@link MathTexDvisvgm}. */
  renderer?: "mathjax" | "latex";
}

/**
 * Typeset `tex` with the renderer you choose. It waits for MathJax by itself.
 * With `renderer: "latex"` and no LaTeX or dvisvgm installed it throws; for a
 * fallback to MathJax see {@link mathTexDvisvgmOrFallback}. White when no
 * color is given, with either renderer. With LaTeX, what `\textcolor` colors
 * in the formula keeps its color, also beside a `color`, as in Manim CE.
 * An outline needs a `strokeWidth`; `strokeColor` alone shows none.
 */
export async function mathTex(tex: string, config: MathTexFactoryConfig & { renderer: "latex" }): Promise<MathTexDvisvgm>;
export async function mathTex(tex: string, config?: MathTexFactoryConfig & { renderer?: "mathjax" }): Promise<MathTex>;
export async function mathTex(tex: string, config: MathTexFactoryConfig = {}): Promise<MathTex | MathTexDvisvgm> {
  const { renderer = "mathjax", ...rest } = config;
  if (renderer === "latex") {
    // As CE: the color is for what is black, and what TeX colored stays. dvisvgm writes no fill for
    // black glyphs, so theirs comes from the root; from a PDF it draws fraction bars as black strokes.
    const { color, fillColor, ...others } = rest;
    const base = Color.parse(color ?? fillColor ?? WHITE), hex = base.toHex(base.a < 1);
    const svg = (await texToSVGViaDvisvgm(tex, rest))
      .replace(/\b(fill|stroke)=(['"])#0{3}(?:0{3})?\2/g, `$1="${hex}"`)
      .replace(/<svg\b/, `<svg fill="${hex}"`);
    return fromSVG(tex, svg, others, true);
  }
  if (renderer !== "mathjax") throw new TypeError(`mathTex: renderer must be "mathjax" or "latex", got ${JSON.stringify(renderer)}.`);
  await initMathTex();
  return new MathTex(tex, rest);
}
