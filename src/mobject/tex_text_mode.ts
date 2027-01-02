// LaTeX's text mode for `Tex` (#153). MathJax only has math mode, so a text with line breaks, fonts, sizes, or
// lists is turned into the math that draws it: each line a row of an array, each run a \text{...}, \textbf{...}.

import { extractTexDefinitions } from "./tex_template.ts";
import { hasUnicodeScripts, normalizeUnicodeScripts } from "../core/unicode_scripts.ts";

const SIZES: Record<string, string> = {
  tiny: "\\tiny ", scriptsize: "\\scriptsize ", footnotesize: "\\small ", small: "\\small ", normalsize: "\\normalsize ",
  large: "\\large ", Large: "\\Large ", LARGE: "\\LARGE ", huge: "\\huge ", Huge: "\\Huge ",
};
/** Commands with a text: the font for it. */
const FONTS: Record<string, Partial<Look>> = {
  textbf: { bold: true }, textit: { italic: true }, textsl: { italic: true }, texttt: { family: "texttt" }, textsf: { family: "textsf" },
  textsc: { caps: true }, text: {}, textrm: { family: "" }, mbox: {}, textnormal: { bold: false, italic: false, family: "", caps: false },
};
/** Commands for the rest of their group. */
const SWITCHES: Record<string, Partial<Look>> = {
  bfseries: { bold: true }, bf: { bold: true }, mdseries: { bold: false }, itshape: { italic: true }, it: { italic: true }, slshape: { italic: true },
  upshape: { italic: false }, ttfamily: { family: "texttt" }, tt: { family: "texttt" }, sffamily: { family: "textsf" }, rmfamily: { family: "" },
  scshape: { caps: true }, normalfont: FONTS.textnormal,
};
const ALIGNS: Record<string, string> = {
  centering: "c", raggedright: "l", raggedleft: "r", center: "c", flushleft: "l", flushright: "r",
};
const SIGNS: Record<string, string> = {
  textbackslash: "\\backslash ", textbar: "|", textasciitilde: "\\sim ", textbullet: "\\bullet ", dots: "\\ldots ", ldots: "\\ldots ", LaTeX: "\\LaTeX ", TeX: "\\TeX ",
};
const ACCENTS: Record<string, string> = { "'": "\u0301", "`": "\u0300", "^": "\u0302", '"': "\u0308", "~": "\u0303", "=": "\u0304", ".": "\u0307" };
/** MathJax's font has no letters with an accent: each is a letter and the accent on it. */
const MARKS: Record<string, string> = { "\u0301": "acute", "\u0300": "grave", "\u0302": "hat", "\u0308": "ddot", "\u0303": "tilde", "\u0304": "bar", "\u0307": "dot", "\u0306": "breve", "\u030c": "check", "\u030a": "mathring" };
const ACCENTED = /([\u00c0-\u017f\u1e00-\u1eff])/;
const BULLETS = ["\\bullet ", "\\text{\u2013}", "\\ast ", "\\cdot "];

/** What needs this file. Without any of it the text is set as it always was. */
const NEEDED = new RegExp(
  `[\u00c0-\u017f\u1e00-\u1eff]|\\$\\$|\\$[^$]*\\{[^}$]*\\$|\\\\\\\\|\\\\[%&#_$ '"\`^~=.[]|\\n\\s*\\n|--|~|\`\`|''|\\\\(?:${
    [...Object.keys(SIZES), ...Object.keys(FONTS).filter((f) => !["text", "textrm", "mbox"].includes(f)), ...Object.keys(SWITCHES), ...Object.keys(ALIGNS), "emph", "em", "underline", "textcolor", "color", "definecolor", "class", "begin", "item", "par", "newline"].join("|")
  })(?![a-zA-Z])`,
);

interface Look { bold: boolean; italic: boolean; family: string; caps: boolean; size: string; color: string }
/** `nested`: of a list, so it is as far in as it has to be. */
interface Row { tex: string; gap: string; nested?: boolean }

const PLAIN: Look = { bold: false, italic: false, family: "", caps: false, size: "", color: "" };

/** The math for a run of text in one look. */
function run(text: string, look: Look): string {
  if (look.caps) {
    const small = { ...look, caps: false };
    return text.split(/(\p{Ll}+)/u).filter(Boolean).map((t) => (/\p{Ll}/u.test(t) ? `{\\small ${run(t.toUpperCase(), small)}}` : run(t, small))).join("");
  }
  if (ACCENTED.test(text)) {
    return text.split(ACCENTED).filter(Boolean).map((t) => {
      const [letter, mark, more] = t.length === 1 ? t.normalize("NFD") : "";
      return mark && !more && MARKS[mark] ? `\\${MARKS[mark]}{${run(({ i: "\u0131", j: "\u0237" } as Record<string, string>)[letter] ?? letter, look)}}` : ACCENTED.test(t) ? fontOf(t, look) : run(t, look);
    }).join("");
  }
  return fontOf(text, look);
}

/** MathJax's name for the font. */
const variant = (look: Look): string => (look.family === "texttt" ? "monospace" : look.family ? "sans-serif" : look.bold ? (look.italic ? "bold-italic" : "bold") : look.italic ? "italic" : "normal");

/** The same without letters with an accent. */
function fontOf(text: string, look: Look): string {
  // Spaces at the ends stay, which \mmlToken would cut off.
  const font = (t: string): string => {
    if (/[&#_^%$]/.test(t)) return t.split(/([&#_^%$]+)/).filter(Boolean).map((x) => (/[&#_^%$]/.test(x) ? `\\mmlToken{mtext}[mathvariant="${variant(look)}"]{${x}}` : font(x))).join("");
    if (!look.family && look.bold && look.italic) {
      const [, before, inner, after] = /^(\s*)([^]*?)(\s*)$/.exec(t)!;
      return (before && "\\ ") + (inner && `\\mmlToken{mtext}[mathvariant="bold-italic"]{${inner}}`) + (after && "\\ ");
    }
    return `\\${look.family || (look.bold ? "textbf" : look.italic ? "textit" : "text")}{${t}}`;
  };
  if (!hasUnicodeScripts(text)) return font(text);
  return normalizeUnicodeScripts(text).split(/([_^]\{[^}]*\})/).filter(Boolean).map((t) => (/^[_^]\{/.test(t) ? t : font(t))).join("");
}

/** A row as high as a line of text, so that the baselines are 1.2 em apart, as in LaTeX. */
const strut = (row: Row): string => `\\mathstrut ${row.tex}`;
/** Lengths of TeX in em, for letters of 10 pt. */
const EM: Record<string, number> = { em: 1, pt: 0.1, ex: 0.43, cm: 2.845, mm: 0.2845, in: 7.227, pc: 1.2, bp: 0.1004 };
/** What MathJax puts between two rows is 0.2 em too much for that. */
function gapOf(gap: string): number {
  const [, n, unit] = /^\s*(-?[\d.]+)\s*([a-z]+)\s*$/.exec(gap) ?? [];
  if (gap && !(Number.isFinite(Number(n)) && EM[unit])) throw new Error(`Tex: \\\\[${gap}] is not a length`);
  return +((gap ? Number(n) * EM[unit] : 0) - 0.2).toFixed(4);
}
const stack = (rows: Row[], align: string): string => rows.length === 1 ? rows[0].tex
  : `\\begin{array}{${align}}${rows.map((r, i) => strut(r) + (i < rows.length - 1 ? `\\\\[${gapOf(r.gap)}em]` : "")).join("")}\\end{array}`;

/** Whether a command is a macro of the user's. What it is given is text. */
type Macros = (name: string) => boolean;

class TextMode {
  src: string;
  i = 0;
  align = "c";
  /** Every line on its own, for its height. */
  lines: string[] = [];

  macros: Macros;

  constructor(src: string, macros: Macros) { this.src = src; this.macros = macros; }

  fail(why: string): never {
    throw new Error(`Tex: ${why} in ${JSON.stringify(this.src)}`);
  }

  /** The text in braces after a command, as it is. */
  group(): string {
    while (/\s/.test(this.src[this.i] ?? "")) this.i++;
    if (this.src[this.i] !== "{") {
      const one = /^(\\[a-zA-Z]+|\\?[^])/.exec(this.src.slice(this.i))?.[0] ?? this.fail("a command without its text");
      this.i += one.length;
      return one;
    }
    const from = ++this.i;
    for (let depth = 1; this.i < this.src.length; this.i++) {
      const c = this.src[this.i];
      if (c === "\\") this.i++;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return this.src.slice(from, this.i++);
    }
    return this.fail("a { without its }");
  }

  /** The $ that ends the formula that begins at `i`: not \$, and not one of a \text{} in it. */
  mathEnd(i: number): number {
    for (let depth = 0; i < this.src.length; i++) {
      const c = this.src[i];
      if (c === "\\") i++;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === "$" && depth <= 0) return i;
    }
    return this.fail("a $ without its second one");
  }

  /** What a color command is given: `{red}` or `[HTML]{FF0000}`. */
  color(): string {
    const model = this.option();
    return `${model && `[${model}]`}{${this.group()}}`;
  }

  option(): string {
    const m = /^\s*\[([^\]]*)\]/.exec(this.src.slice(this.i));
    if (m) this.i += m[0].length;
    return m?.[1] ?? "";
  }

  /** The body of an environment, whose \begin{name} was read. */
  environment(name: string): string {
    const from = this.i, marks = /\\(begin|end)\s*\{([^}]*)\}/g;
    marks.lastIndex = from;
    for (let depth = 1, m; (m = marks.exec(this.src)); ) {
      if (m[2] !== name) continue;
      depth += m[1] === "begin" ? 1 : -1;
      if (depth === 0) { this.i = marks.lastIndex; return this.src.slice(from, m.index); }
    }
    return this.fail(`\\begin{${name}} without its \\end{${name}}`);
  }

  /** A part of the text in the same look: its rows. */
  inner(src: string, look: Look, inline = false): Row[] {
    const t = new TextMode(src, this.macros), rows = t.rows({ ...look }, 0, 0, inline);
    this.lines.push(...t.lines);
    return rows;
  }

  one(src: string, look: Look): string {
    const rows = this.inner(src, look, true);
    return rows.length === 1 ? rows[0].tex : stack(rows, "l");
  }

  list(name: string, body: string, look: Look, depth: number, numbered = 0): Row[] {
    const items = splitItems(body), rows: Row[] = [], indent = (n: number): string => `\\hspace{${(1.6 * n).toFixed(1)}em}`;
    if (items[0].text.trim()) this.fail(`a text before the first \\item of ${name}`);
    let n = 0;
    const level = name === "enumerate" ? numbered : depth;
    for (const item of items.slice(1)) {
      const label = item.label != null ? this.one(item.label, { ...look, bold: look.bold || name === "description" })
        : name === "enumerate" ? run([`${++n}.`, `(${String.fromCharCode(96 + n)})`, `${ROMAN[n] ?? n}.`, `${String.fromCharCode(64 + n)}.`][Math.min(level, 3)], { ...look, bold: false, italic: false })
        : BULLETS[Math.min(level, 3)];
      const t = new TextMode(item.text, this.macros);
      const own = t.rows({ ...look }, depth + 1, name === "enumerate" ? numbered + 1 : numbered);
      own.forEach((row, k) => {
        const first = k > 0 ? "" : name === "description" ? `${sized(label, look)}\\hspace{.5em}` : `\\llap{${sized(label, look)}\\hspace{.5em}}`;
        rows.push(row.nested ? row : { gap: row.gap, tex: indent(depth + (name === "description" && k === 0 ? 0 : 1)) + first + row.tex, nested: true });
      });
      this.lines.push(...t.lines);
    }
    return rows;
  }

  /** The rows of the text. In an item of a list `depth` is that of the list in it. */
  rows(look: Look, depth = 0, numbered = 0, inline = false): Row[] {
    const rows: Row[] = [];
    let row = "", text = "", began = inline; // a space counts only after something
    const flush = (): void => {
      if (text) row += sized(run(text, look), look);
      text = "";
    };
    const put = (tex: string): void => { flush(); row += sized(tex, look); began = true; };
    const end = (gap = "", last = false): void => {
      if (!last || !inline) text = text.replace(/ +$/, "");
      flush();
      rows.push({ tex: row, gap });
      if (row) this.lines.push(row);
      row = "";
      began = false;
    };
    /** Rows that are ready: after the line before them, if it has something. */
    const add = (more: Row[]): void => {
      if (row || text.trim()) end();
      text = "";
      rows.push(...more);
      began = false;
    };
    /** A formula on a line of its own. */
    const display = (math: string): void => add([{ tex: sized(`\\displaystyle ${normalizeUnicodeScripts(math)}`, look), gap: "" }]);
    const { src } = this;
    while (this.i < src.length) {
      const c = src[this.i], rest = src.slice(this.i, this.i + 3);
      if (c === "\\") {
        const name = /^\\([a-zA-Z]+)/.exec(src.slice(this.i, this.i + 40))?.[1];
        if (!name) {
          const next = src[this.i + 1] ?? "";
          this.i += 2;
          if (next === "\\") {
            if (src[this.i] === "*") this.i++;
            end(this.option());
          } else if ("&#_%$".includes(next) && next) { text += next; began = true; } else if (next === "{" || next === "}") put(`\\${next}`);
          else if (/\s/.test(next)) text += "\u00a0";
          else if (next === "(") {
            const to = src.indexOf("\\)", this.i);
            if (to < 0) this.fail("a \\( without its \\)");
            put(formula(src.slice(this.i, to)));
            this.i = to + 2;
          } else if (next === "[") {
            const to = src.indexOf("\\]", this.i);
            if (to < 0) this.fail("a \\[ without its \\]");
            display(src.slice(this.i, to));
            this.i = to + 2;
          } else if (ACCENTS[next]) { text += (this.group() + ACCENTS[next]).replace(/^\\([ij])/, "$1").normalize("NFC"); began = true; } else if (next === "/") continue;
          else put(`\\${next}`);
          continue;
        }
        this.i += name.length + 1;
        while (/[ \t]/.test(src[this.i] ?? "") || (src[this.i] === "\n" && src[this.i + 1] !== "\n")) this.i++;
        if (name === "par" || name === "newline") { if (row || text.trim()) end(); } else if (name === "noindent") continue;
        else if (name === "item") this.fail("an \\item outside a list");
        else if (SIZES[name]) { flush(); look.size = SIZES[name]; } else if (SWITCHES[name]) { flush(); Object.assign(look, SWITCHES[name]); } else if (name === "em") { flush(); look.italic = !look.italic; } else if (FONTS[name] || name === "emph") {
          flush();
          row += this.one(this.group(), { ...look, ...(FONTS[name] ?? { italic: !look.italic }) });
          began = true;
        } else if (name === "underline") { const t = this.group(); flush(); row += `\\underline{${this.one(t, look)}}`; began = true; } else if (name === "textcolor") {
          const color = this.color(), t = this.group();
          flush();
          row += this.one(t, { ...look, color });
          began = true;
        } else if (name === "class") { // how MathTex marks the source of a part
          const mark = this.group(), t = this.group();
          flush();
          row += `{\\class{${mark}}{${this.one(t, look)}}}`;
          began = true;
        } else if (name === "color") { flush(); look.color = this.color(); } else if (name === "definecolor") {
          flush();
          row += `\\definecolor{${this.group()}}{${this.group()}}{${this.group()}}`;
        } else if (name === "begin") {
          const env = this.group();
          this.option();
          const body = this.environment(env), math = /^(align|gather|equation)\*?$/.exec(env)?.[1];
          if (["itemize", "enumerate", "description"].includes(env)) {
            const items = this.list(env, body, look, depth, numbered);
            // A list stands at the left, also between lines in the middle.
            add(depth > 0 ? items : [{ tex: stack(items, "l"), gap: "" }]);
          } else if (ALIGNS[env]) add(depth > 0 ? this.inner(body, look) : [{ tex: stack(this.inner(body, look), ALIGNS[env]), gap: "" }]);
          else if (math) display(math === "equation" ? body : `\\begin{${math}ed}${body}\\end{${math}ed}`);
          else put(`\\begin{${env}}${body}\\end{${env}}`);
        } else if (ALIGNS[name]) this.align = ALIGNS[name];
        else if (SIGNS[name]) put(SIGNS[name]);
        else {
          // Any other command goes to MathJax as it is, with what it is given.
          const own = this.macros(name);
          let given = "";
          for (let m; (m = /^\s*[[{]/.exec(src.slice(this.i))); ) given += m[0].trim() === "[" ? `[${this.option()}]` : `{${own ? this.one(this.group(), look) : this.group()}}`;
          put(`\\${name}${given || " "}`);
        }
      } else if (c === "$") {
        const two = src[this.i + 1] === "$", to = this.mathEnd(this.i + (two ? 2 : 1));
        if (two) display(src.slice(this.i + 2, to));
        else put(formula(src.slice(this.i + 1, to)));
        this.i = to + (two && src[to + 1] === "$" ? 2 : 1);
      } else if (c === "{") {
        const t = this.group();
        flush();
        row += this.one(t, look);
        began = true;
      } else if (c === "}") this.fail("a } without its {");
      else if (/\s/.test(c) && c !== "\u00a0") {
        const space = /^\s+/.exec(src.slice(this.i))![0];
        this.i += space.length;
        if (/\n\s*\n/.test(space)) { if (row || text.trim()) end(); } else if (began && !/ $/.test(text)) text += " ";
      } else {
        const sign = rest === "---" ? "\u2014" : rest.startsWith("--") ? "\u2013" : rest.startsWith("``") ? "\u201c" : rest.startsWith("''") ? "\u201d" : "";
        text += sign || (c === "~" ? "\u00a0" : c === "`" ? "\u2018" : c === "'" ? "\u2019" : c);
        this.i += sign ? (rest === "---" ? 3 : 2) : 1;
        began = true;
      }
    }
    if (row || text || !rows.length) end("", true);
    return rows;
  }
}

const ROMAN = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
/** A \color in it ends with it. */
const formula = (math: string): string => { const tex = normalizeUnicodeScripts(math); return /\\color(?![a-zA-Z])/.test(tex) ? `{${tex}}` : tex; };
const sized = (tex: string, look: Look): string => (look.size || look.color ? `{${look.color && `\\color${look.color}`}${look.size}${tex}}` : tex);

/** The items of a list, without those of the lists in it. What comes before the first one is the first entry. */
function splitItems(body: string): Array<{ label?: string; text: string }> {
  const items: Array<{ label?: string; text: string }> = [{ text: "" }], marks = /\\(begin|end)\s*\{[^}]*\}|\\item(?![a-zA-Z])\s*(?:\[([^\]]*)\])?|\\[^]/g;
  let depth = 0, from = 0;
  for (let m; (m = marks.exec(body)); ) {
    if (m[1]) { depth += m[1] === "begin" ? 1 : -1; continue; }
    if (depth || !m[0].startsWith("\\item")) continue;
    items[items.length - 1].text = body.slice(from, m.index);
    items.push({ label: m[2], text: "" });
    from = marks.lastIndex;
  }
  items[items.length - 1].text = body.slice(from);
  return items;
}

/**
 * @internal The math for a text in LaTeX's text mode, and for each of its lines. `null` when it has no line
 * breaks, fonts, sizes, lists or signs of LaTeX's text. `macros` tells the commands that the user defined elsewhere.
 */
export function texTextMode(src: string, macros: Macros = () => false): { tex: string; lines: string[] } | null {
  // A macro is defined in front of the text.
  const defined = /\\(?:def|let|(?:re|provide)?(?:new)?command|(?:re)?newenvironment|Declare[a-zA-Z]+)(?![a-zA-Z])/.test(src) ? extractTexDefinitions(src, false).filter((d) => !d.startsWith("\\definecolor")) : [];
  if (defined.length) {
    for (const d of defined) src = src.replace(d, () => "");
    const names = new Set(defined.map((d) => /^\\[a-zA-Z]+\*?\s*\{?\s*\\([a-zA-Z]+)/.exec(d)?.[1])), before = defined.join("");
    const text = new TextMode(src, (name) => names.has(name) || macros(name)), rows = text.rows({ ...PLAIN });
    return { tex: before + stack(rows, text.align), lines: text.lines.map((line) => before + line) };
  }
  // A sign that TeX keeps for itself is set as it is, outside of formulas.
  const bare = !/^\s*\\(text|mathrm|mbox|textrm)\s*\{/.test(src) && /[&_^%#]/.test(src.replace(/\$[^$]*\$|\\\([^]*?\\\)/g, ""));
  const given = [...src.matchAll(/\\([a-zA-Z]+)\s*[[{]/g)].some((m) => macros(m[1]));
  if (!bare && !given && !NEEDED.test(src)) return null;
  const text = new TextMode(src, macros), rows = text.rows({ ...PLAIN });
  return { tex: stack(rows, text.align), lines: text.lines };
}
