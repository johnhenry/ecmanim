// #153 slice 1: TexTemplate and the `texTemplate` option on MathTex / Tex.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { MathTex, Tex, SingleStringMathTex, texToVGroup, initMathTex } from "../src/mobject/mathtex.ts";
import { _buildLatexDoc } from "../src/mobject/mathtex_dvisvgm.ts";
import { TexTemplate, extractTexDefinitions, extractTexPackages } from "../src/mobject/tex_template.ts";

before(async () => { await initMathTex(); });

const points = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => f.points));
const count = (tex: string, config: any = {}) => new MathTex(tex, config).glyphs().length;

// The test the issue asks for first: it decides how a template has to be applied.
test("without a template, a definition made in one MathTex is visible to the next (one shared MathJax document)", () => {
  const undefinedCount = count("\\leakprobe");
  new MathTex("\\newcommand{\\leakprobe}{abc}");
  assert.equal(count("\\leakprobe"), 3, "the definition leaked into a later mobject");
  assert.notEqual(undefinedCount, 3);
  // Braces do not scope it either.
  new MathTex("{\\newcommand{\\leakprobeB}{ab}}");
  assert.equal(count("\\leakprobeB"), 2);
});

test("texTemplate: preamble macros are available to the mobject", () => {
  const template = new TexTemplate().addToPreamble("\\newcommand{\\R}{\\mathbb{R}}");
  const plain = new MathTex("f : \\mathbb{R} \\to \\mathbb{R}");
  const viaMacro = new MathTex("f : \\R \\to \\R", { texTemplate: template });
  assert.equal(points(viaMacro), points(plain));
  assert.equal(viaMacro.texTemplate, template);
});

test("texTemplate: the macros do not leak to mobjects built afterwards", () => {
  const template = new TexTemplate().addToPreamble("\\newcommand{\\tplOnly}{abcde}");
  const before = points(new MathTex("\\tplOnly"));
  assert.equal(count("\\tplOnly", { texTemplate: template }), 5);
  assert.equal(points(new MathTex("\\tplOnly")), before, "still undefined without the template");
  assert.equal(count("\\tplOnly", { texTemplate: template }), 5, "and still defined with it");
});

test("texTemplate: definitions already made stay, and a template's redefinition does not replace them", () => {
  new MathTex("\\def\\tplGlobal{12}");
  const template = new TexTemplate().addToPreamble("\\renewcommand{\\tplGlobal}{3456}");
  assert.equal(count("\\tplGlobal"), 2);
  assert.equal(count("\\tplGlobal", { texTemplate: template }), 4);
  assert.equal(count("\\tplGlobal"), 2, "the earlier definition is back");
});

test("texTemplate: two templates defining the same name differently do not interfere", () => {
  const a = new TexTemplate().addToPreamble("\\newcommand{\\clash}{1}");
  const b = new TexTemplate().addToPreamble("\\newcommand{\\clash}{234}");
  assert.equal(count("\\clash", { texTemplate: a }), 1);
  assert.equal(count("\\clash", { texTemplate: b }), 3);
  assert.equal(count("\\clash", { texTemplate: a }), 1);
});

test("texTemplate: arguments, \\def, \\DeclareMathOperator and \\let all work", () => {
  const template = new TexTemplate()
    .addToPreamble("\\newcommand{\\sq}[1]{#1^2}")
    .addToPreamble("\\def\\dd{\\mathrm{d}}")
    .addToPreamble("\\DeclareMathOperator{\\rank}{rank}")
    .addToPreamble("\\let\\eps=\\varepsilon");
  assert.equal(points(new MathTex("\\sq{x} \\dd \\rank \\eps", { texTemplate: template })),
    points(new MathTex("x^2 \\mathrm{d} \\operatorname{rank} \\varepsilon")));
});

test("texTemplate: works with parts, Tex, SingleStringMathTex and texToVGroup", () => {
  const template = new TexTemplate().addToPreamble("\\newcommand{\\half}{\\frac{1}{2}}");
  const m = new MathTex("\\half", "+", "x", { texTemplate: template });
  assert.equal(m.parts.length, 3);
  assert.equal(points(m), points(new MathTex("\\frac{1}{2}", "+", "x")));
  assert.equal(points(new Tex("one $\\half$", { texTemplate: template })), points(new Tex("one $\\frac{1}{2}$")));
  assert.equal(points(new SingleStringMathTex("\\half", { texTemplate: template })), points(new SingleStringMathTex("\\frac{1}{2}")));
  assert.equal(points(texToVGroup("\\half", { texTemplate: template })), points(texToVGroup("\\frac{1}{2}")));
});

test("no template, or a template that defines nothing, builds exactly what it did before", () => {
  const a = new MathTex("x^2 + \\frac{a}{b}");
  const b = new MathTex("x^2 + \\frac{a}{b}", { texTemplate: new TexTemplate() });
  assert.equal(points(a), points(b));
  assert.ok(!Object.keys(a).includes("texTemplate"), "no new own property without a template");
});

test("texTemplate: a definition inside the expression is local to it too", () => {
  const template = new TexTemplate().addToPreamble("\\newcommand{\\unusedHere}{0}");
  new MathTex("\\def\\insideTpl{99} \\insideTpl", { texTemplate: template });
  assert.notEqual(count("\\insideTpl"), 2);
});

// --- the TexTemplate object ------------------------------------------------------

test("TexTemplate: defaults and body", () => {
  const t = new TexTemplate();
  assert.equal(t.texCompiler, "latex");
  assert.equal(t.outputFormat, ".dvi");
  assert.equal(t.documentclass, "\\documentclass[preview]{standalone}");
  assert.equal(t.placeholderText, "YourTextHere");
  assert.match(t.preamble, /\\usepackage\{amsmath\}/);
  assert.equal(t.body, [
    "\\documentclass[preview]{standalone}",
    t.preamble,
    "\\begin{document}",
    "YourTextHere",
    "\\end{document}",
  ].join("\n\n"));
  assert.equal(t.getMathJaxDefinitions(), "");
});

test("TexTemplate: addToPreamble (append and prepend), addToDocument, chaining", () => {
  const t = new TexTemplate({ preamble: "\\usepackage{amsmath}" });
  assert.equal(t.addToPreamble("\\usepackage{mathrsfs}"), t);
  assert.equal(t.preamble, "\\usepackage{amsmath}\n\\usepackage{mathrsfs}");
  t.addToPreamble("% first", true);
  assert.equal(t.preamble, "% first\n\\usepackage{amsmath}\n\\usepackage{mathrsfs}");
  assert.equal(t.addToDocument("\\boldmath"), t);
  t.addToDocument("\\large");
  assert.equal(t.postDocCommands, "\\boldmath\\large");
  assert.ok(t.body.indexOf("\\boldmath\\large") > t.body.indexOf("\\begin{document}"));
  assert.ok(t.body.indexOf("\\boldmath\\large") < t.body.indexOf("YourTextHere"));
});

test("TexTemplate: getTexcodeForExpression and getTexcodeForExpressionInEnv", () => {
  const t = new TexTemplate({ preamble: "" });
  assert.equal(t.getTexcodeForExpression("x^2"),
    "\\documentclass[preview]{standalone}\n\n\\begin{document}\n\nx^2\n\n\\end{document}");
  assert.match(t.getTexcodeForExpressionInEnv("a &= b", "align*"), /\\begin\{align\*\}\na &= b\n\\end\{align\*\}/);
  assert.match(t.getTexcodeForExpressionInEnv("a & b", "tabular}{cc"), /\\begin\{tabular\}\{cc\}\na & b\n\\end\{tabular\}/);
});

test("TexTemplate: copy is independent", () => {
  const t = new TexTemplate().addToPreamble("\\newcommand{\\a}{1}");
  const c = t.copy();
  assert.ok(c instanceof TexTemplate);
  assert.equal(c.preamble, t.preamble);
  c.addToPreamble("\\newcommand{\\b}{2}");
  c.addToDocument("\\large");
  assert.ok(!t.preamble.includes("\\b}"));
  assert.equal(t.postDocCommands, "");
});

test("extractTexDefinitions: takes the definitions, in order, and nothing else", () => {
  const preamble = [
    "\\usepackage[english]{babel}",
    "\\usepackage{amsmath} % \\newcommand{\\commented}{no}",
    "\\newcommand{\\R}{\\mathbb{R}}",
    "\\newcommand*{\\norm}[1]{\\left\\lVert #1 \\right\\rVert}",
    "\\renewcommand\\vec[1]{\\mathbf{#1}}",
    "\\providecommand{\\opt}[2][x]{#1 + {#2}}",
    "\\DeclareMathOperator*{\\argmax}{arg\\,max}",
    "\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}",
    "\\newenvironment{boxed2}[1]{\\begin{array}{#1}}{\\end{array}}",
    "\\def\\dd#1{\\mathrm{d}#1}",
    "\\let\\eps=\\varepsilon",
    "\\let\\phi\\varphi",
    "\\setlength{\\parindent}{0pt}",
    "\\newcommand{\\broken}{unbalanced",
  ].join("\n");
  assert.deepEqual(extractTexDefinitions(preamble), [
    "\\newcommand{\\R}{\\mathbb{R}}",
    "\\newcommand*{\\norm}[1]{\\left\\lVert #1 \\right\\rVert}",
    "\\renewcommand\\vec[1]{\\mathbf{#1}}",
    "\\providecommand{\\opt}[2][x]{#1 + {#2}}",
    "\\DeclareMathOperator*{\\argmax}{arg\\,max}",
    "\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}",
    "\\newenvironment{boxed2}[1]{\\begin{array}{#1}}{\\end{array}}",
    "\\def\\dd#1{\\mathrm{d}#1}",
    "\\let\\eps=\\varepsilon",
    "\\let\\phi\\varphi",
  ]);
  assert.deepEqual(extractTexDefinitions("50\\% of \\newcommand{\\x}{1}"), ["\\newcommand{\\x}{1}"]);
});

test("extractTexPackages and getPackagesUnknownToMathJax", () => {
  const t = new TexTemplate({ preamble: "\\usepackage[utf8]{inputenc}\n\\usepackage{amsmath, mathrsfs}\n\\usepackage{tikz}\n% \\usepackage{nope}" });
  assert.deepEqual(extractTexPackages(t.preamble), ["inputenc", "amsmath", "mathrsfs", "tikz"]);
  assert.deepEqual(t.getPackages(), ["inputenc", "amsmath", "mathrsfs", "tikz"]);
  assert.deepEqual(t.getPackagesUnknownToMathJax(), ["mathrsfs", "tikz"]);
});

test("texTemplate: an unknown package and an unreadable definition warn once, and the expression still renders", () => {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: any[]) => { warnings.push(args.join(" ")); };
  try {
    const t = new TexTemplate().addToPreamble("\\usepackage{tikz}\n\\newcommand{\\ok}{1}");
    assert.equal(count("\\ok", { texTemplate: t }), 1);
    assert.equal(count("\\ok", { texTemplate: t }), 1);
    assert.equal(warnings.filter((w) => w.includes("tikz")).length, 1);
    const bad = new TexTemplate().addToPreamble("\\renewenvironment{neverDefinedEnv}{a}{b}");
    assert.equal(count("x", { texTemplate: bad }), 1);
  } finally {
    console.warn = original;
  }
});

test("the dvisvgm backend builds the template's document; without a template its document is what it was", () => {
  assert.equal(_buildLatexDoc("x^2"), [
    "\\documentclass[preview]{standalone}",
    "\\usepackage{amsmath}",
    "\\usepackage{amssymb}",
    "\\usepackage{amsfonts}",
    "\\begin{document}",
    "\\[x^2\\]",
    "\\end{document}",
    "",
  ].join("\n"));
  const t = new TexTemplate({ preamble: "\\usepackage{amsmath}\n\\usepackage{tikz}" }).addToDocument("\\large");
  assert.equal(_buildLatexDoc("x^2", undefined, t), t.body.replace("YourTextHere", () => "\\[x^2\\]") + "\n");
  assert.match(_buildLatexDoc("a &= b", "align*", t), /\\usepackage\{tikz\}[^]*\\large[^]*\\begin\{align\*\}a &= b\\end\{align\*\}/);
});
