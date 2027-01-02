// Manim CE's TexTemplate (utils/tex.py): the LaTeX document an expression is
// set in. MathTex here typesets with MathJax, which has no document and no
// preamble, so on that path a template contributes what MathJax can take: the
// macro definitions in its preamble. See docs/manim-helpers.md.

import { logMessage } from "../core/log.ts";

/** Fields of a {@link TexTemplate}; all optional. */
export interface TexTemplateConfig {
  /**
   * CE `tex_compiler`: `"latex"` (default), `"pdflatex"`, `"xelatex"`,
   * `"lualatex"` or `"luatex"`. For the LaTeX renderer; MathJax needs none.
   */
  texCompiler?: string | string[];
  /** CE `description`. */
  description?: string;
  /** CE `output_format`: what the compiler writes. Default ".dvi"; xelatex needs ".xdv" or ".pdf". */
  outputFormat?: string;
  /** CE `documentclass`. Default `\documentclass[preview]{standalone}`. */
  documentclass?: string;
  /** Text between the document class and `\begin{document}`. */
  preamble?: string;
  /** What `getTexcodeForExpression` replaces. Default "YourTextHere". */
  placeholderText?: string;
  /** Text put right after `\begin{document}`. */
  postDocCommands?: string;
  /**
   * CE `body`: the whole document as text, with the placeholder in it. It is
   * used as it is; the document class, preamble and commands above are not.
   */
  body?: string;
}

const DEFAULT_PREAMBLE = "\\usepackage[english]{babel}\n\\usepackage{amsmath}\n\\usepackage{amssymb}";

// Definition commands MathJax understands, and how many brace groups follow
// the name. "cs" = the next token is the control sequence being defined (bare
// or in braces); "name" = a braced environment name.
const DEFINITION_COMMANDS: Record<string, { first: "cs" | "name"; groups: number; kind: "command" | "def" | "let" }> = {
  newcommand: { first: "cs", groups: 1, kind: "command" },
  renewcommand: { first: "cs", groups: 1, kind: "command" },
  providecommand: { first: "cs", groups: 1, kind: "command" },
  DeclareMathOperator: { first: "cs", groups: 1, kind: "command" },
  DeclarePairedDelimiter: { first: "cs", groups: 2, kind: "command" },
  newenvironment: { first: "name", groups: 2, kind: "command" },
  renewenvironment: { first: "name", groups: 2, kind: "command" },
  definecolor: { first: "name", groups: 2, kind: "command" },
  def: { first: "cs", groups: 1, kind: "def" },
  let: { first: "cs", groups: 0, kind: "let" },
};

// Packages whose commands MathJax has built in (its `AllPackages` list is
// loaded), and packages that only concern a real LaTeX run.
const MATHJAX_KNOWN_PACKAGES = new Set([
  "amsmath", "amssymb", "amsfonts", "amscd", "amsthm", "amstext", "amsbsy", "amsopn",
  "bbox", "boldsymbol", "braket", "bussproofs", "cancel", "cases", "centernot", "color", "xcolor",
  "colortbl", "empheq", "enclose", "extpfeil", "gensymb", "mathtools", "mhchem", "physics", "textcomp",
  "upgreek", "unicode", "verb", "babel", "inputenc", "fontenc", "standalone", "preview", "geometry",
  "microtype", "lmodern", "mathrsfs", "fixltx2e", "setspace", "ragged2e",
]);

// Macros that choose a text font. MathJax has its own font and does not know them.
const FONT_DEFAULTS = /^\\(?:re)?newcommand\*?\s*\{?\s*\\(?:rm|sf|tt|bf|md|it|sc|up|family|encoding|series|shape)default(?![a-zA-Z])/;

const BEGIN_DOCUMENT = "\\begin{document}";

function stripComments(tex: string): string {
  // A % starts a comment unless it is escaped as \%.
  return tex.replace(/(^|[^\\])((?:\\\\)*)%[^\n]*/g, "$1$2");
}

// Index just past the balanced group that opens at `i` (which holds `open`), or -1.
function skipGroup(s: string, i: number, open: string, close: string): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\") { j++; continue; }
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth === 0) return j + 1; }
  }
  return -1;
}

function skipSpace(s: string, i: number): number {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
}

// Index just past a control sequence (\name or \<symbol>) at `i`, or -1.
function skipControlSequence(s: string, i: number): number {
  if (s[i] !== "\\") return -1;
  const m = /^\\(?:[a-zA-Z@]+|.)/.exec(s.slice(i));
  return m ? i + m[0].length : -1;
}

/**
 * The macro definitions in a piece of TeX (a preamble), in order: every
 * `\newcommand`, `\renewcommand`, `\providecommand`, `\def`, `\let`,
 * `\DeclareMathOperator`, `\DeclarePairedDelimiter`, `\newenvironment` and
 * `\renewenvironment` statement, each as its own string. Everything else
 * (`\usepackage`, font setup, comments) is left out. With `comments: false`
 * a `%` is not the start of a comment.
 */
export function extractTexDefinitions(tex: string, comments = true): string[] {
  const s = comments ? stripComments(tex) : tex;
  const out: string[] = [];
  const re = /\\([a-zA-Z]+)(\*?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const spec = DEFINITION_COMMANDS[m[1]];
    if (!spec) continue;
    const start = m.index;
    let i = skipSpace(s, start + m[0].length);
    // What is being defined.
    if (s[i] === "{") i = skipGroup(s, i, "{", "}");
    else if (spec.first === "cs") i = skipControlSequence(s, i);
    else i = -1;
    if (i < 0) continue;
    if (spec.kind === "let") {
      i = skipSpace(s, i);
      if (s[i] === "=") i = skipSpace(s, i + 1);
      const end = s[i] === "\\" ? skipControlSequence(s, i) : i < s.length ? i + 1 : -1;
      if (end < 0) continue;
      out.push(s.slice(start, end));
      re.lastIndex = end;
      continue;
    }
    if (spec.kind === "def") {
      // Parameter text (#1#2, delimiters) runs up to the body's opening brace.
      while (i < s.length && s[i] !== "{") i++;
    } else {
      // Optional [argument count] and [default].
      for (;;) {
        const j = skipSpace(s, i);
        if (s[j] !== "[") break;
        const k = skipGroup(s, j, "[", "]");
        if (k < 0) break;
        i = k;
      }
    }
    let ok = true;
    for (let g = 0; g < spec.groups; g++) {
      i = skipSpace(s, i);
      if (s[i] !== "{") { ok = false; break; }
      i = skipGroup(s, i, "{", "}");
      if (i < 0) { ok = false; break; }
    }
    if (!ok) continue;
    out.push(s.slice(start, i));
    re.lastIndex = i;
  }
  return out;
}

/** The package names of every `\usepackage` / `\RequirePackage` in a piece of TeX. */
export function extractTexPackages(tex: string): string[] {
  const out: string[] = [];
  const re = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  const s = stripComments(tex);
  while ((m = re.exec(s))) for (const name of m[1].split(",")) if (name.trim()) out.push(name.trim());
  return out;
}

/**
 * Manim CE's `TexTemplate`: a LaTeX document with a placeholder for the
 * expression. Pass one to `MathTex` / `Tex` as `texTemplate`:
 *
 * ```ts
 * const template = new TexTemplate().addToPreamble("\\newcommand{\\R}{\\mathbb{R}}");
 * new MathTex("f : \\R \\to \\R", { texTemplate: template });
 * ```
 *
 * `MathTex` typesets with MathJax, so it uses the preamble's macro definitions
 * ({@link getMathJaxDefinitions}) and nothing else from the template; they are
 * defined for that mobject only.
 */
export class TexTemplate {
  texCompiler: string | string[];
  description: string;
  outputFormat: string;
  documentclass: string;
  preamble: string;
  placeholderText: string;
  postDocCommands: string;
  /** The text given as `body`; not set when the document is put together from its parts. */
  private declare _body?: string;

  constructor(config: TexTemplateConfig = {}) {
    this.texCompiler = config.texCompiler ?? "latex";
    this.description = config.description ?? "";
    this.outputFormat = config.outputFormat ?? ".dvi";
    this.documentclass = config.documentclass ?? "\\documentclass[preview]{standalone}";
    this.preamble = config.preamble ?? DEFAULT_PREAMBLE;
    this.placeholderText = config.placeholderText ?? "YourTextHere";
    this.postDocCommands = config.postDocCommands ?? "";
    if (config.body) this._body = config.body;
  }

  /**
   * Read a template from a file (CE `TexTemplate.from_file`): the whole
   * document, with the placeholder where the expression goes. Needs Node; in a
   * browser, load the text and pass it as `new TexTemplate({ body })`.
   */
  static fromFile(file: string | URL = "tex_template.tex", config: Omit<TexTemplateConfig, "body"> = {}): TexTemplate {
    const fs = (globalThis as any).process?.getBuiltinModule?.("node:fs");
    if (!fs) throw new Error("TexTemplate.fromFile() needs Node. In a browser, load the text and pass it as `new TexTemplate({ body })`.");
    return new TexTemplate({ ...config, body: fs.readFileSync(file, "utf-8") });
  }

  /** The whole document, with the placeholder where the expression goes (CE `body`). Assigning a text fixes it. */
  get body(): string {
    return this._body || [
      this.documentclass,
      this.preamble,
      "\\begin{document}",
      this.postDocCommands,
      this.placeholderText,
      "\\end{document}",
    ].filter((part) => part).join("\n\n");
  }

  set body(value: string) {
    this._body = value;
  }

  private _warnFixed(method: string): void {
    if (this._body) logMessage("WARNING", `TexTemplate.${method}(): this template has a fixed body (from a file or \`body\`), so the text is not used.`);
  }

  /**
   * Add text to the preamble, after what is there or (with `prepend`) before it
   * (CE `add_to_preamble`). Warns and has no effect when the body is fixed.
   */
  addToPreamble(txt: string, prepend = false): this {
    this._warnFixed("addToPreamble");
    this.preamble = prepend ? txt + "\n" + this.preamble : this.preamble + "\n" + txt;
    return this;
  }

  /** Add text right after `\begin{document}` (CE `add_to_document`). Warns and has no effect when the body is fixed. */
  addToDocument(txt: string): this {
    this._warnFixed("addToDocument");
    this.postDocCommands += txt;
    return this;
  }

  /** The document with `expression` in place of the placeholder (CE `get_texcode_for_expression`). */
  getTexcodeForExpression(expression: string): string {
    if (this._body && !this._body.includes(this.placeholderText)) {
      throw new Error(`TexTemplate: the body has no placeholder ${JSON.stringify(this.placeholderText)} for the expression.`);
    }
    return this.body.split(this.placeholderText).join(expression);
  }

  /** As {@link getTexcodeForExpression}, with the expression inside `\begin{environment}` ... `\end{environment}`. */
  getTexcodeForExpressionInEnv(expression: string, environment: string): string {
    // `environment` may carry arguments, e.g. "tabular}{cc" (as in CE).
    const closed = /[}\]]$/.test(environment);
    const begin = "\\begin{" + environment + (closed ? "" : "}");
    const end = "\\end{" + environment.split("}")[0] + "}";
    return this.getTexcodeForExpression([begin, expression, end].join("\n"));
  }

  /** An independent copy (CE `copy`). */
  copy(): TexTemplate {
    const c: TexTemplate = Object.create(Object.getPrototypeOf(this));
    Object.assign(c, this);
    return c;
  }

  /** What stands before `\begin{document}`, or the preamble alone when the body is not fixed. */
  private _effectivePreamble(): string {
    return this._body ? this._body.split(BEGIN_DOCUMENT)[0] : this.preamble;
  }

  /**
   * The preamble's macro definitions as one TeX string, which is what MathJax
   * takes from a template (see {@link extractTexDefinitions}). Empty when the
   * preamble defines nothing. The names of the text fonts (`\rmdefault`,
   * `\familydefault`, ...) are left out.
   */
  getMathJaxDefinitions(): string {
    return extractTexDefinitions(this._effectivePreamble()).filter((d) => !FONT_DEFAULTS.test(d)).join("\n");
  }

  /** The names of the packages the preamble loads. */
  getPackages(): string[] {
    return extractTexPackages(this._effectivePreamble());
  }

  /** The loaded packages MathJax has no counterpart for; their commands will not be known to `MathTex`. */
  getPackagesUnknownToMathJax(): string[] {
    return this.getPackages().filter((name) => !MATHJAX_KNOWN_PACKAGES.has(name));
  }
}
