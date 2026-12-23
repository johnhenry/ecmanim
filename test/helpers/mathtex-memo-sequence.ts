// Run by test/issue-171-mathtex-memo.test.ts in two fresh processes, once
// with the glyph-record memo on and once with it off. Prints everything a
// caller can observe from a fixed sequence of TeX constructions; the two
// outputs must be the same bytes.
import { createHash } from "node:crypto";
import { MathTex, Tex, SingleStringMathTex, texToVGroup, texToSVG, initMathTex, _setMathTexMemo, _mathTexMemoInfo } from "../../src/mobject/mathtex.ts";
import { TexTemplate } from "../../src/mobject/tex_template.ts";

const memo = process.argv[2] !== "off";
await initMathTex();
_setMathTexMemo(memo);

const lines: string[] = [];
const describe = (m: any): string => {
  const fam = m.getFamily();
  const h = createHash("sha256");
  for (const f of fam) {
    h.update(`${f.constructor.name}|${f.id}|${JSON.stringify(f.points)}|${JSON.stringify(f.subpathStarts ?? null)}|`);
    h.update(`${f.fillColor?.toHex?.()}|${f.fillOpacity}|${f.strokeWidth}|${f.strokeOpacity}|${f.submobjects.length};`);
  }
  return `${fam.length} ${h.digest("hex")}`;
};
const put = (label: string, m: any) => lines.push(`${label}: ${describe(m)}`);

const template = new TexTemplate().addToPreamble("\\newcommand{\\half}{\\frac{1}{2}}");

// Repeats, parts, colours, text mode, environments.
put("a1", new MathTex("x^2 + y^2 = z^2"));
put("a2", new MathTex("x^2 + y^2 = z^2"));
put("a3", new MathTex("x^2", "+", "y^2", { texToColorMap: { "+": "#FF0000" } }));
put("a4", new MathTex("x^2", "+", "y^2", { fontSize: 1.2, color: "#00FF00" }));
put("b1", new Tex("Hello $x^2$ world"));
put("b2", new Tex("Hello $x^2$ world"));
put("c1", new SingleStringMathTex("\\int_0^1 x\\,dx"));
put("c2", texToVGroup("\\int_0^1 x\\,dx"));
put("c3", new MathTex("a &= b \\\\ c &= d"));
put("c4", new MathTex("a &= b \\\\ c &= d", { texEnvironment: "gather*" }));
lines.push("svg1: " + await texToSVG("x^2 + y^2 = z^2"));

// Definitions made in a string persist; a later redefinition must show.
put("d1", new MathTex("\\foo"));
put("d2", new MathTex("\\def\\foo{1}"));
put("d3", new MathTex("\\foo"));
put("d4", new MathTex("\\foo"));
put("d5", new MathTex("\\def\\foo{22}"));
put("d6", new MathTex("\\foo"));
put("d7", new MathTex("\\newcommand{\\bax}[1]{#1^2}"));
put("d8", new MathTex("\\bax{q} + \\foo"));
put("d9", new MathTex("\\renewcommand{\\bax}[1]{#1_3}"));
put("d10", new MathTex("\\bax{q} + \\foo"));
put("d11", new MathTex("\\DeclareMathOperator{\\sgn}{sgn}\\sgn x"));
put("d12", new MathTex("\\sgn x"));
put("d13", new MathTex("\\let\\qq=\\alpha \\qq"));
put("d14", new MathTex("\\qq"));

// Numbered and labelled equations.
put("e1", new MathTex("E = mc^2 \\label{e}", { texEnvironment: "equation" }));
put("e2", new MathTex("E = mc^2 \\label{e}", { texEnvironment: "equation" }));
put("e3", new MathTex("x \\tag{7}"));
put("e4", new MathTex("x \\tag{7}"));

// Templates, and the same strings without one afterwards.
put("t1", new MathTex("\\half + \\half", { texTemplate: template }));
put("t2", new MathTex("\\half + \\half", { texTemplate: template }));
put("t3", new MathTex("\\half + \\half"));
put("t4", new MathTex("\\half", "+", "x", { texTemplate: template }));
put("t5", new Tex("one $\\half$", { texTemplate: template }));

// Errors render as MathJax's error box either way.
put("x1", new MathTex("\\undefinedmacro{3}"));
put("x2", new MathTex("\\frac{1}{"));
put("x3", new MathTex("\\frac{1}{"));

lines.push("svg2: " + await texToSVG("x^2 + y^2 = z^2"));
lines.push("svg3: " + await texToSVG("\\foo + \\bax{z}"));
put("z1", new MathTex("x^2 + y^2 = z^2"));

process.stdout.write(lines.join("\n") + "\n");
process.stderr.write(JSON.stringify(_mathTexMemoInfo()) + "\n");
