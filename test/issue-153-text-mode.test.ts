// Tex in LaTeX's text mode: lines, fonts, sizes, lists (#153).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MathTex, Tex, TexTemplate, initMathTex } from "../src/index.ts";
import { texTextMode } from "../src/mobject/tex_text_mode.ts";

await initMathTex();

/** The letters in rows, from the top: a letter belongs to the row whose middle is near. */
function rows(mob: any): any[][] {
  const out: any[][] = [];
  for (const g of mob.glyphs().filter((g: any) => g.points.length)) {
    const row = out.find((r) => r.some((o) => Math.min(o.getTop()[1], g.getTop()[1]) - Math.max(o.getBottom()[1], g.getBottom()[1]) > 0));
    if (row) row.push(g); else out.push([g]);
  }
  return out.sort((a, b) => b[0].getCenter()[1] - a[0].getCenter()[1]);
}
const left = (row: any[]): number => Math.min(...row.map((g) => g.getLeft()[0]));
const right = (row: any[]): number => Math.max(...row.map((g) => g.getRight()[0]));
const near = (a: number, b: number, by = 0.02): void => assert.ok(Math.abs(a - b) < by, `${a} ~ ${b}`);
const height = (g: any): number => g.getHeight();

test("a text without LaTeX's commands is set as before", () => {
  for (const t of ["hello", "one $\\frac{1}{2}$ two", "This is some \\LaTeX", "T[$^\\circ C$]", "\\text{a} b", "\\text{v}_0", "a $x_1$ b"]) assert.equal(texTextMode(t), null, t);
});

test("\\\\ and an empty line begin a line, in the middle; the letters keep their size", () => {
  const one = new Tex("hhh"), two = new Tex("hhhh \\\\ hh"), three = new Tex("hh\n\nhhh \\newline h");
  assert.deepEqual([rows(two).map((r) => r.length), rows(three).map((r) => r.length)], [[4, 2], [2, 3, 1]]);
  const [a, b] = rows(two);
  near(left(a) + right(a), left(b) + right(b));
  near(height(a[0]), height(one.glyphs()[0]), 1e-6);
  // The baselines are 1.2 em apart; an h is 0.694 em high.
  const em = height(a[0]) / 0.694, apart = (t: any): number => { const [p, q] = rows(t); return (p[0].getBottom()[1] - q[0].getBottom()[1]) / em; };
  near(apart(two), 1.2);
  near(apart(new Tex("hh \\\\[1em] hh")), 2.2);
  near(apart(new Tex("hh \\\\[5pt] hh")), 1.7);
});

test("\\centering, \\raggedright, \\raggedleft and their environments", () => {
  for (const [how, same] of [["\\raggedright ", left], ["\\raggedleft ", right]] as const) {
    const [a, b] = rows(new Tex(`${how}hhhh \\\\ hh`));
    near(same(a), same(b), 0.03);
  }
  const [a, b] = rows(new Tex("\\begin{flushleft}hhhh \\\\ hh\\end{flushleft}"));
  near(left(a), left(b), 0.03);
});

test("fonts: for a text, for a group, and together", () => {
  const width = (t: string): number => new Tex(t, "").getWidth() / new Tex(t).getHeight();
  assert.ok(width("\\textbf{hello}") > width("hello") * 1.05);
  const shape = (t: string): string => JSON.stringify(new Tex(t).glyphs().map((g: any) => g.points.length));
  for (const [x, y] of [["{\\bfseries hello}", "\\textbf{hello}"], ["\\textit{hello}", "\\emph{hello}"], ["\\emph{\\emph{hello}}", "{hello} "], ["\\textbf{\\textit{hi}}", "{\\itshape\\bfseries hi}"]]) {
    assert.equal(texTextMode(x)!.tex.trim(), (texTextMode(y)?.tex ?? "\\text{hello}").trim());
  }
  const all = ["hello", "\\textbf{hello}", "\\textit{hello}", "\\texttt{hello}", "\\textsf{hello}", "\\textbf{\\textit{hello}}"].map(shape);
  assert.equal(new Set(all).size, all.length, "each has its own letters");
  assert.equal(new Tex("a \\textbf{b} c").glyphs().length, 3);
  // The spaces beside and in the braces stay.
  const gap = (t: string): number => { const [p, q] = new Tex(t).glyphs(); return q.getLeft()[0] - p.getRight()[0]; };
  near(gap("h\\textbf{ h}"), gap("h \\textbf{h}"), 0.03);
  near(gap("\\textbf{\\textit{h }}h"), gap("\\textbf{\\textit{h}} h"), 0.03);
});

test("sizes", () => {
  const [small, large] = new Tex("{\\small h}{\\Large h}").glyphs();
  near(height(large) / height(small), 1.44 / 0.85);
  const [a, b] = new Tex("\\huge h {\\tiny h}").glyphs();
  near(height(a) / height(b), 2.07 / 0.5, 0.05);
  const [x, , y] = new Tex("h {\\Large $h$} h").glyphs();
  near(height(x), height(y), 1e-6);
});

test("itemize and enumerate: a sign for each item, lists in lists further in, lines under their text", () => {
  const list = rows(new Tex("\\begin{itemize}\\item hh \\item h \\\\ hh \\begin{enumerate}\\item hhh\\item hh\\end{enumerate}\\item h\\end{itemize}"));
  // • hh, • h, hh, 1. hhh, 2. hh, • h
  assert.deepEqual(list.map((r) => r.length), [3, 2, 2, 5, 4, 2]);
  const text = list.map((r) => left(r.filter((g) => height(g) > height(list[0][1]) * 0.98 && g.getWidth() > 0)));
  near(text[0], text[5], 0.03);
  near(text[1], text[2], 0.03);
  assert.ok(left(list[3]) > text[1] - 0.01, "the inner list is further in");
  const named = new Tex("\\begin{description}\\item[h] hh\\end{description}");
  assert.equal(named.glyphs().length, 3);
  const centered = rows(new Tex("hh \\\\ \\begin{itemize}\\item hhhhhh\\item h\\end{itemize}"));
  assert.equal(centered.length, 3);
});

test("signs: escapes, dashes, quotes and accents", () => {
  for (const [tex, out] of [["a \\& b", "\\text{a }\\mmlToken{mtext}[mathvariant=\"normal\"]{&}\\text{ b}"], ["a -- b --- c", "\\text{a \u2013 b \u2014 c}"], ["``a'' it's", "\\text{\u201ca\u201d it\u2019s}"], ["caf\\'e \\\"{u} \\~n", "\\text{caf}\\acute{\\text{e}}\\text{ }\\ddot{\\text{u}}\\text{ }\\tilde{\\text{n}}"], ["a~b", "\\text{a\u00a0b}"]]) assert.equal(texTextMode(tex)!.tex, out);
  assert.equal(new Tex("5\\% \\$3").glyphs().length, 4);
});

test("colors, underline and other commands still work, and mistakes are named", () => {
  assert.equal(new Tex("\\textbf{a} \\textcolor{red}{bc} \\LaTeX $x^2$").glyphs().length, 3 + new Tex("\\LaTeX").glyphs().length + 2);
  assert.ok(new Tex("\\underline{ab}").glyphs().length >= 3);
  assert.throws(() => new Tex("\\textbf{a"), /Tex: a \{ without its \} in/);
  assert.throws(() => new Tex("\\begin{itemize}\\item a"), /without its \\end\{itemize\}/);
  assert.throws(() => new Tex("\\item a"), /outside a list/);
  assert.throws(() => new Tex("\\begin{itemize} a \\item b\\end{itemize}"), /before the first \\item/);
  assert.throws(() => new Tex("a \\\\[3] b"), /is not a length/);
});

test("letters with an accent are drawn, also when they are written as such", () => {
  const shapes = (t: string): number[] => new Tex(t).glyphs().map((g: any) => g.points.length);
  assert.equal(shapes("caf\\'e").length, 5);
  for (const [a, b] of [["caf\u00e9", "caf\\'e"], ["\u00dcber", '\\"Uber'], ["ma\u00f1ana", "ma\\~nana"]]) assert.deepEqual(shapes(a), shapes(b));
  // The accent is above its letter.
  const gs = new Tex("h\u00e9h").glyphs() as any[], [e, mark] = gs.slice(1, 3).sort((a, b) => a.getCenter()[1] - b.getCenter()[1]);
  near(e.getCenter()[0], mark.getCenter()[0], 0.1);
  assert.ok(mark.getBottom()[1] > e.getTop()[1]);
  assert.equal(new Tex("\\textbf{\u00e9} \\textit{\u00e9} \\textbf{\\textit{\u00e9}} \\texttt{\u00e9} \\textsc{\u00e9} \u00ed \\'\\i").glyphs().length, 14);
});

test("\\color and \\textcolor color their part, and nothing else", () => {
  const colors = (m: any): string[] => m.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase());
  assert.deepEqual(colors(new MathTex("a\\textcolor{red}{b}c", { color: "#00ff00" })), ["#00ff00", "#ff0000", "#00ff00"]);
  assert.deepEqual(colors(new Tex("\\textbf{a} \\textcolor{yellow}{b}")), ["#ffffff", "#ffff00"]);
  assert.deepEqual(colors(new MathTex("{\\color{#0000ff}\\frac{1}{2}}")), ["#0000ff", "#0000ff", "#0000ff"]);
});

test("a sign that MathJax's font does not have is named", () => {
  const warn = console.warn, seen: string[] = [];
  console.warn = (...a: any[]) => { seen.push(a.join(" ")); };
  try { new Tex("a \u6f22"); } finally { console.warn = warn; }
  assert.ok(seen.some((s) => /no shape for "\u6f22"/.test(s)), seen.join());
});

test("the parts of a Tex are still found", () => {
  const t = new Tex("\\textbf{one}", " two");
  assert.deepEqual(t.parts.map((p: any) => p.submobjects.length), [3, 3]);
});

test("a stretched sign is as long as it should be, and its middle is in place", () => {
  for (const body of ["\\text{left}", "abc", "\\text{a long piece of text}"]) {
    const gs = new MathTex(`\\underline{${body}}`).glyphs(), n = new MathTex(body).glyphs().length;
    const letters = gs.slice(0, n), line = gs.slice(n);
    assert.ok(line.length >= 1);
    const wide = (list: any[]) => Math.max(...list.map((g) => g.getRight()[0])) - Math.min(...list.map((g) => g.getLeft()[0]));
    assert.ok(wide(line) < wide(letters) * 1.1 + 0.05 && wide(line) > wide(letters) * 0.9, `${body}: ${wide(line)} for ${wide(letters)}`);
  }
  // A tall bracket: its pieces touch, and none is above or below the others' ends.
  const rows = Array(8).fill("x").join("\\\\ "), gs = new MathTex(`\\left[\\begin{matrix}${rows}\\end{matrix}\\right]`).glyphs();
  const left = Math.min(...gs.map((g) => g.getLeft()[0])), pieces = gs.filter((g) => g.getLeft()[0] < left + 0.05).map((g) => [g.getBottom()[1], g.getTop()[1]]).sort((a, b) => a[0] - b[0]);
  assert.ok(pieces.length >= 3, JSON.stringify(pieces));
  for (let i = 1, top = pieces[0][1]; i < pieces.length; top = Math.max(top, pieces[i++][1])) assert.ok(pieces[i][0] <= top + 0.02, `a gap in ${JSON.stringify(pieces)}`);
  const all = gs.filter((g) => g.getLeft()[0] >= left + 0.05 && g.getRight()[0] < Math.max(...gs.map((h) => h.getRight()[0])) - 0.05);
  assert.ok(pieces[0][0] <= Math.min(...all.map((g) => g.getBottom()[1])) && pieces.at(-1)![1] >= Math.max(...all.map((g) => g.getTop()[1])));
});

const W = "#ffffff", told = (run: () => void): string => {
  const warn = console.warn, seen: string[] = [];
  console.warn = (...a: any[]) => { seen.push(a.join(" ")); };
  try { run(); } finally { console.warn = warn; }
  return seen.join("\n");
};

test("a table of texts: how many signs are drawn, in which colors, and which ones", () => {
  const acme = { texTemplate: new TexTemplate({ preamble: "\\definecolor{acme}{HTML}{FF8800}" }) };
  /** The text, its colors in their order, and a formula with the same signs. */
  const table: Array<[string, string[], string, object?]> = [
    ["A \\& B", [W], "\\text{A}\\&\\text{B}"], ["C\\#", [W], "\\text{C}\\#"], ["snake\\_case", [W], "\\text{snake}\\_\\text{case}"], ["A & B", [W], "\\text{A}\\&\\text{B}"],
    ["a_b", [W], "\\text{a}\\_\\text{b}"], ["50% - a", [W], "\\text{50}\\%\\text{-a}"], ["5\\% \\$3", [W], "\\text{5}\\%\\$\\text{3}"], ["item #1", [W], "\\text{item}\\#\\text{1}"],
    ["\\textbf{a\\&b}", [W], "\\textbf{a}\\mathbf{\\&}\\textbf{b}"], ["\\textsc{A & b}", [W], "\\text{A}\\&{\\small\\text{B}}"], ["\\{x\\} 1\\ 2", [W], "\\{\\text{x}\\}\\text{12}"],
    ["x and a\u00b2", [W], "\\text{xanda}^2"], ["\\text{v}_0", [W], "\\text{v}_0"], ["\\alpha_1", [W], "\\alpha\\_\\text{1}"], ["$\\$5$ or \\$6", [W], "\\$5\\text{or}\\$\\text{6}"],
    ["$a \\text{ if $b$}$ c", [W], "a\\text{if}b\\text{c}"], ["a $$\\frac{1}{2}$$ b", [W], "\\text{a}\\frac{1}{2}\\text{b}"], ["a \\[x\\] b", [W], "\\text{a}x\\text{b}"],
    ["a \\begin{align*}x&=1\\\\y&=2\\end{align*}", [W], "\\text{a}x=1y=2"], ["\u00e8\u00e9", [W], "\\grave{\\text{e}}\\acute{\\text{e}}"], ["\\LaTeX", [W], "\\LaTeX"],
    ["\\color{red} all red", ["#ff0000"], "\\text{allred}"], ["{\\color{green} grp} w", ["#00ff00", W], "\\text{grpw}"], ["{\\Large \\color{blue!50} big} a", ["#8080ff", W], "\\text{biga}"],
    ["\\textbf{\\textcolor{red!30}{b} c}", ["#ffb3b3", W], "\\textbf{bc}"], ["\\textcolor[HTML]{00FF00}{html} x", ["#00ff00", W], "\\text{htmlx}"], ["\\textcolor[rgb]{1,.5,0}{rgb}", ["#ff8000"], "\\text{rgb}"],
    ["\\textcolor[RGB]{255,0,255}{RGB}", ["#ff00ff"], "\\text{RGB}"], ["\\textcolor[cmyk]{0,1,1,0}{k}", ["#ff0000"], "\\text{k}"], ["\\textcolor{ForestGreen!100}{k}", ["#228b22"], "\\text{k}"],
    ["\\definecolor{mine}{rgb}{0,0.5,1}\\textcolor{mine}{m} x", ["#0080ff", W], "\\text{mx}"], ["\\color{acme} ac", ["#ff8800"], "\\text{ac}", acme], ["\\textcolor{acme!50!black}{ac}", ["#804400"], "\\text{ac}", acme],
    ["$\\color{red!50!blue} x$ y", ["#800080", W], "x\\text{y}"], ["\\textcolor{red}{a \\textcolor{blue}{b} c}", ["#ff0000", "#0000ff", "#ff0000"], "\\text{abc}"],
  ];
  const signs = (m: any): string => m.glyphs().map((g: any) => `${g.points.length}`).sort().join(" ");
  for (const [text, colors, same, config] of table) {
    let m: any;
    assert.equal(told(() => { m = new Tex(text, config ?? {}); }), "", text);
    const seen: string[] = m.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase());
    assert.deepEqual(seen.filter((c, i) => c !== seen[i - 1]), colors, text);
    assert.equal(signs(m), signs(new MathTex(same)), text);
    for (const g of m.glyphs()) assert.ok(g.getWidth() < m.getWidth() * 0.999 || m.glyphs().length === 1 || /\\\\|\\\[|\$\$|align/.test(text), `${text}: no bar over all of it`);
  }
});

test("an unknown color gives the normal one and a warning with its name; one of a template stays in it", () => {
  const white = (m: any): boolean => m.glyphs().length > 0 && m.glyphs().every((g: any) => g.fillColor.toHex().toLowerCase() === W);
  for (const [make, name] of [[() => new MathTex("\\textcolor{nocolor}{x}+y"), /"nocolor"/], [() => new Tex("\\color{red!x!blue} a"), /"red!x!blue"/], [() => new Tex("\\textcolor[HTML]{zz}{a}"), /"zz \(HTML\)"/], [() => new Tex("\\color{acme} a"), /"acme"/]] as const) {
    let m: any;
    assert.match(told(() => { m = make(); }), name);
    assert.ok(white(m), String(name));
  }
});

test("TeX that MathJax cannot read is named with its message, and no box is drawn", () => {
  let m: any;
  assert.match(told(() => { m = new Tex("\\begin{tabular}{c}a\\end{tabular}"); }), /cannot set .*tabular.*Unknown environment 'tabular'/);
  assert.equal(m.glyphs().length, 0);
  assert.match(told(() => { m = new MathTex("\\frac{1"); }), /Missing close brace/);
  assert.equal(m.glyphs().length, 0);
});

test("a grave accent is as high as an acute one", () => {
  for (const [g, a] of [["\\grave{e}", "\\acute{e}"], ["\\text{h}\\grave{\\text{e}}", "\\text{h}\\acute{\\text{e}}"]]) {
    const top = (t: string): number => { const gs = new MathTex(t, { fontSize: 1 }).glyphs() as any[], e = gs.at(-2), mark = gs.at(-1); return (mark.getTop()[1] - e.getTop()[1]) / e.getHeight(); };
    near(top(g), top(a), 0.1);
  }
});

test("texToColorMap reaches a word inside a command", () => {
  const t = new Tex("\\textbf{one two one}", { texToColorMap: { one: "#ff0000" } }) as any;
  assert.deepEqual(t.parts.map((p: any) => p.submobjects.length), [3, 3, 3]);
  assert.deepEqual(t.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase()), [..."rrrwwwrrr"].map((c) => (c === "r" ? "#ff0000" : W)));
  assert.equal(t.getPartsByTex("one").length ?? t.getPartsByTex("one").submobjects.length, 2);
});

test("colors in macros: with an argument, in the text, in a template, and as the argument", () => {
  const R = "#ff0000", A = "#ff8800", { raw } = String;
  const own = { texTemplate: new TexTemplate({ preamble: raw`\definecolor{acme}{HTML}{FF8800}\newcommand{\ta}[1]{\textcolor{acme}{#1}}\newcommand{\cc}[2]{\textcolor{#1}{#2}}\def\td#1{{\color{acme}#1}}` }) };
  const table: Array<[any, string, string[], object?]> = [
    [MathTex, raw`\newcommand{\hla}[1]{\textcolor{red}{#1}} \hla{x} + y`, [R, W, W]], [MathTex, raw`\def\hlb#1{\textcolor{red}{#1}} \hlb{x} + y`, [R, W, W]],
    [MathTex, raw`\newcommand{\hlc}[1]{{\color{blue}#1}} \hlc{x} + y`, ["#0000ff", W, W]], [MathTex, raw`\hla{x} + y`, [R, W, W]],
    [MathTex, raw`\ta{x} + y`, [A, W, W], own], [MathTex, raw`\td{x} + y`, [A, W, W], own], [MathTex, raw`\cc{acme}{x} + y`, [A, W, W], own], [MathTex, raw`\cc{acme!50!black}{x} + y`, ["#804400", W, W], own],
    [Tex, raw`a \hla{b} c`, [W, R, W]], [Tex, raw`\newcommand{\hld}[1]{\textcolor{red}{#1}}a \hld{b} c`, [W, R, W]], [Tex, raw`a \ta{b} c`, [W, A, W], own], [Tex, raw`\cc{acme}{x} y`, [A, W], own],
    [MathTex, raw`\newcommand{\hle}[2]{\textcolor{#1}{#2}} \hle{red}{x}`, [R]], [MathTex, raw`\definecolor{red}{rgb}{0,0,1}\hle{red}{x}\textcolor{red}{y}`, ["#0000ff", "#0000ff"]], [MathTex, raw`\hle{red}{x}`, [R]],
  ];
  for (const [Kind, tex, colors, config] of table) {
    let m: any;
    assert.equal(told(() => { m = new Kind(tex, config ?? {}); }), "", tex);
    assert.deepEqual(m.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase()), colors, tex);
  }
});

test("a key that is also the name of a color does not match the name in \\textcolor", () => {
  const t = new Tex("\\textcolor{red}{one} red", { texToColorMap: { red: "#00ff00" } }) as any;
  assert.deepEqual(t.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase()), [..."rrrggg"].map((c) => (c === "r" ? "#ff0000" : "#00ff00")));
});

test("a macro that a text defines keeps its color in later texts", () => {
  const colors = (m: any): string => m.glyphs().map((g: any) => g.fillColor.toHex()).join(" ");
  const W = "#ffffff", R = "#ff0000";
  for (const [first, config] of [
    ["\\newcommand{\\hba}[1]{\\textcolor{red}{#1}}a \\hba{b}", {}],
    ["\\newcommand{\\hbb}[1]{\\textcolor{red}{#1}}a \\hbb{b}\\\\c", {}],
    ["\\newcommand{\\hbc}[1]{\\textcolor{red}{#1}}a \\hbc{b}", { texToColorMap: { b: "#00ff00" } }],
  ] as const) {
    const name = /\\hb./.exec(first)![0];
    new Tex(first, config as any);
    assert.equal(colors(new Tex(`a ${name}{b} c`)), `${W} ${R} ${W}`, first);
    assert.equal(colors(new MathTex(`${name}{x}+z`)), `${R} ${W} ${W}`, first);
  }
});

test("the color of a key in the argument of a macro is only for the key", () => {
  const colors = (m: any): string => m.glyphs().map((g: any) => g.fillColor.toHex()).join(" ");
  const W = "#ffffff", R = "#ff0000", G = "#00ff00";
  new MathTex("\\newcommand{\\hbd}[1]{\\textcolor{red}{#1}}\\hbd{b}");
  assert.equal(colors(new MathTex("\\hbd{x} + y", { texToColorMap: { x: G } })), `${G} ${W} ${W}`);
  assert.equal(colors(new MathTex("\\hbd{x + w} + y", { texToColorMap: { x: G } })), `${G} ${R} ${R} ${W} ${W}`);
  assert.equal(colors(new MathTex("\\frac{a}{b} + y", { texToColorMap: { a: G, b: R } })).split(" ").sort().join(" "), [G, R, W, W, W].sort().join(" "));
  assert.equal(new MathTex("x^{a}+", { isolate: ["a"] }).getPartsByTex("+").length, 1, "where the parts were right they stay");
});
