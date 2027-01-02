// #153: TexTemplate with a fixed body, TexTemplateLibrary, TexFontTemplates,
// the compiler of a template, and mathTex({ renderer }).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MathTex, MathTexDvisvgm, TexFontTemplates, TexTemplate, TexTemplateLibrary, initMathTex, mathTex, mathTexDvisvgm, mathTexDvisvgmOrFallback, texToSVGViaDvisvgm } from "../src/node.ts";

/** Runs `f` and gives back what was warned. */
const warned = (f: () => void): string[] => {
  const out: string[] = [], warn = console.warn;
  console.warn = (...a: any[]) => out.push(a.join(" "));
  try { f(); } finally { console.warn = warn; }
  return out;
};
const BODY = "\\documentclass{article}\n\\usepackage{tikz}\n\\newcommand{\\R}{\\mathbb{R}}\n\\begin{document}\n\\newcommand{\\late}{1}\nYourTextHere\n\\end{document}\n";

test("fromFile and body: the document is used as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-tpl-"));
  try {
    writeFileSync(join(dir, "t.tex"), BODY);
    const t = TexTemplate.fromFile(join(dir, "t.tex"), { description: "mine" });
    assert.equal(t.body, BODY);
    assert.equal(t.description, "mine");
    assert.equal(t.getTexcodeForExpression("$x$"), BODY.replace("YourTextHere", () => "$x$"));
    assert.equal(t.copy().body, BODY);
    // MathJax and the package list take what is before \begin{document}.
    assert.equal(t.getMathJaxDefinitions(), "\\newcommand{\\R}{\\mathbb{R}}");
    assert.deepEqual(t.getPackages(), ["tikz"]);
    assert.match(warned(() => t.addToPreamble("x")).join(), /fixed body/);
    assert.match(warned(() => t.addToDocument("x")).join(), /fixed body/);
    assert.equal(t.body, BODY);
    t.body = "no place";
    assert.throws(() => t.getTexcodeForExpression("x"), /no placeholder "YourTextHere"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(warned(() => new TexTemplate().addToPreamble("x").addToDocument("y")), []);
  assert.ok(!Object.hasOwn(new TexTemplate(), "_body"));
});

test("the templates are those of Manim CE, text for text", () => {
  const text = (t: TexTemplate) => [t.description, t.preamble, t.postDocCommands, t.texCompiler, t.outputFormat].join("\0");
  const all = [...Object.entries(TexTemplateLibrary), ...Object.entries(TexFontTemplates)];
  assert.equal(all.length, 4 + 52);
  // The same hash made by Python from CE's tex_templates.py.
  assert.equal(createHash("sha256").update(all.map(([k, t]) => k + "\0" + text(t as TexTemplate)).join("\n")).digest("hex"), "4cf8e759b10930ddb0a84bfa7b55ffd63a75f1232098811cca15b6537272d598");
  assert.equal(TexTemplateLibrary.ctex.texCompiler, "xelatex");
  assert.equal(TexFontTemplates.comicSans.description, "Comic Sans MS");
});

test("every read gives a template of its own", () => {
  TexTemplateLibrary.simple.addToPreamble("changed");
  assert.ok(!TexTemplateLibrary.simple.preamble.includes("changed"));
  assert.notEqual(TexFontTemplates.palatino, TexFontTemplates.palatino);
});

test("MathTex takes every template without an error from MathJax", async () => {
  await mathTex("x");
  const said = warned(() => {
    for (const t of [...Object.values(TexTemplateLibrary), ...Object.values(TexFontTemplates)]) {
      assert.equal(new MathTex("x^2", { texTemplate: t as TexTemplate }).submobjects.length > 0, true);
    }
  });
  assert.deepEqual(said.filter((m) => /could not read/.test(m)), []);
});

test("mathTex: the renderer", async () => {
  assert.ok((await mathTex("x^2")) instanceof MathTex);
  assert.equal((await mathTex("x^2", { renderer: "mathjax", fontSize: 1.4 })).fontSize, 1.4);
  await assert.rejects(mathTex("x", { renderer: "tex" as any }), /renderer must be "mathjax" or "latex", got "tex"/);
});

// Stand-ins for the programs: a compiler writes its own name and arguments, dvisvgm draws a square.
test("the LaTeX renderer runs the compiler of the template", { skip: process.platform === "win32" && "the compilers here are POSIX shell scripts" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-tex-")), log = join(dir, "log");
  const old = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
  const program = (name: string, script: string) => { writeFileSync(join(dir, name), "#!/bin/sh\n" + script); chmodSync(join(dir, name), 0o755); };
  const compiler = (name: string, ext: string) => program(name, `echo "${name} $*" >> "${log}"\ncase "$*" in *format=pdf*) e=pdf;; *) e=${ext};; esac\necho x > "eq.$e"\n`);
  process.env.TMPDIR = dir;
  // Nothing else on the PATH: the machine may have a real TeX. The lookup itself needs `which`.
  const which = (old.PATH ?? "").split(":").map((d) => join(d, "which")).find((f) => existsSync(f));
  assert.ok(which, "this test needs `which`");
  symlinkSync(which, join(dir, "which"));
  process.env.PATH = dir;
  try {
    program("dvisvgm", `echo "dvisvgm $*" >> "${log}"\nwhile [ "$1" != -o ]; do shift; done\necho '<svg><path d="M0 0H1V1Z"/></svg>' > "$2"\n`);
    compiler("latex", "dvi"); compiler("lualatex", "dvi"); compiler("xelatex", "xdv");
    const run = async (config: any = {}) => {
      writeFileSync(log, "");
      const mob = await mathTex("x^2", { renderer: "latex", ...config });
      assert.ok(mob instanceof MathTexDvisvgm && mob.submobjects.length === 1);
      return readFileSync(log, "utf-8").trim().split("\n");
    };
    const rest = "-no-shell-escape -interaction=nonstopmode -halt-on-error eq.tex";
    assert.equal((await run())[0], "latex " + rest);
    assert.deepEqual(await run(), [""], "from the cache");
    const x = await run({ texTemplate: TexTemplateLibrary.ctex });
    assert.equal(x[0], "xelatex -no-pdf " + rest);
    assert.match(x[1], /^dvisvgm --no-fonts .*eq\.xdv$/);
    const base = { preamble: "\\usepackage{amsmath}" };
    assert.equal((await run({ texTemplate: new TexTemplate(base) }))[0], "latex " + rest);
    // The same document from another compiler is another picture.
    const l = await run({ texTemplate: new TexTemplate({ ...base, texCompiler: "lualatex", outputFormat: ".pdf" }) });
    assert.equal(l[0], "lualatex -output-format=pdf " + rest);
    assert.match(l[1], /^dvisvgm --pdf .*eq\.pdf$/);
    // Several run in turn, and the picture is that of the last one.
    const both = await run({ texTemplate: new TexTemplate({ ...base, texCompiler: ["latex", "lualatex"] }) });
    assert.deepEqual(both.slice(0, 2), ["latex -output-format=dvi " + rest, "lualatex -output-format=dvi " + rest]);
    assert.match(both[2], /^dvisvgm --no-fonts .*eq\.dvi$/);
    await assert.rejects(texToSVGViaDvisvgm("x", { texTemplate: new TexTemplate({ texCompiler: [] }) }), /an empty list/);
    await assert.rejects(texToSVGViaDvisvgm("x", { texTemplate: new TexTemplate({ texCompiler: ["latex", "pdflatex"] }) }), /missing pdflatex/);
    await assert.rejects(texToSVGViaDvisvgm("x", { texTemplate: new TexTemplate({ texCompiler: "sh" }) }), /texCompiler must be one of/);
    await assert.rejects(texToSVGViaDvisvgm("x", { texTemplate: new TexTemplate({ texCompiler: "xelatex" }) }), /outputFormat cannot be "\.dvi"/);
    // White like MathTex, unless a color is given.
    const color = async (config: any) => ((await mathTex("x^2", { renderer: "latex", ...config })).submobjects[0] as any).fillColor.toHex().toLowerCase();
    assert.equal(await color({}), "#ffffff");
    assert.equal(await color({ color: "#ff0000" }), "#ff0000");
    assert.equal(await color({ fillColor: "#00ff00" }), "#00ff00");
    // \textcolor: dvisvgm writes a fill for the colored glyphs only.
    program("dvisvgm", `while [ "$1" != -o ]; do shift; done\necho "<svg version='1.1'><g id='page1'><path d='M0 0H1V1Z'/><g fill='#f00'><path d='M2 0H3V1Z'/></g></g></svg>" > "$2"\n`);
    const colors = async (config: any) => (await mathTex("y\\textcolor{red}{x}", { renderer: "latex", ...config })).submobjects.map((m: any) => m.fillColor.toHex().toLowerCase());
    assert.deepEqual(await colors({}), ["#ffffff", "#ff0000"]);
    assert.deepEqual(await colors({ color: "#00ff00" }), ["#00ff00", "#ff0000"], "as in CE, the color is for what is black");
    assert.deepEqual(await colors({ fillColor: "#0000ff" }), ["#0000ff", "#ff0000"]);
    // From a PDF dvisvgm draws a fraction bar as a stroke.
    program("dvisvgm", `while [ "$1" != -o ]; do shift; done\necho "<svg version='1.1'><g id='page1'><path d='M0 0H1V1Z'/><path d='M0 2H3' stroke='#000' fill='none' stroke-width='.4'/><path d='M0 3H3' stroke='#f00' fill='none'/></g></svg>" > "$2"\n`);
    const pdf = { texTemplate: new TexTemplate({ texCompiler: "lualatex", outputFormat: ".pdf" }) };
    const strokes = async (config: any) => (await mathTex("\\frac{1}{2}", { renderer: "latex", ...pdf, ...config })).submobjects.map((m: any) => [m.fillOpacity > 0 ? m.fillColor.toHex().toLowerCase() : "none", m.strokeColor.toHex().toLowerCase()].join(" "));
    assert.deepEqual((await strokes({})).slice(1), ["none #ffffff", "none #ff0000"]);
    assert.deepEqual((await strokes({ color: "#00ff00" })).slice(1), ["none #00ff00", "none #ff0000"]);
    assert.deepEqual(await strokes({ color: "#00ff00", strokeColor: "#0000ff" }), ["#00ff00 #0000ff", "none #00ff00", "none #ff0000"], "strokeColor is the outline of the glyphs");
    // The bar grows with the formula; without a stroke in the file nothing has a width.
    const widths = async (config: any) => (await mathTex("\\frac{1}{2}", { renderer: "latex", ...pdf, ...config })).submobjects.map((m: any) => m.strokeWidth);
    const [glyph, bar] = await widths({ fontSize: 0.7 });
    assert.equal(glyph, 0);
    // 3 high in the file, 0.7 in the scene, which is 8 high on 1080 lines.
    assert.ok(Math.abs(bar - 0.4 * (0.7 / 3) * (1080 / 8)) < 1e-9, String(bar));
    assert.ok(Math.abs((await widths({ fontSize: 1.4 }))[1] - 2 * bar) < 1e-9);
    assert.deepEqual((await mathTexDvisvgm("\\frac{1}{2}", pdf)).submobjects.map((m: any) => m.strokeWidth), [0, 0.4, 4], "mathTexDvisvgm is as it was");
    // #422: the outline and the opacity, as with MathJax. A bar is as thick as it was.
    const drawn = async (config: any, make: any = mathTex) => (await make("\\frac{1}{2}", { renderer: "latex", ...pdf, fontSize: 0.7, ...config })).submobjects.slice(0, 2)
      .map((m: any) => [m.fillOpacity, m.strokeOpacity, +m.strokeWidth.toFixed(3), m.strokeColor.toHex().toLowerCase()].join(" "));
    assert.deepEqual(await drawn({}), ["1 0 0 #000000", "0 1 12.6 #ffffff"]);
    assert.deepEqual(await drawn({ strokeWidth: 2, strokeColor: "#0000ff" }), ["1 1 2 #0000ff", "0 1 12.6 #ffffff"]);
    assert.deepEqual(await drawn({ strokeWidth: 2, strokeOpacity: 0.5, color: "#00ff00" }), ["1 0.5 2 #00ff00", "0 1 12.6 #00ff00"]);
    assert.deepEqual(await drawn({ fillOpacity: 0, strokeWidth: 2, strokeColor: "#0000ff" }), ["0 1 2 #0000ff", "0 0 12.6 #ffffff"]);
    assert.deepEqual(await drawn({ fillOpacity: 0.3 }), ["0.3 0 0 #000000", "0 0.3 12.6 #ffffff"]);
    assert.deepEqual(await drawn({ strokeWidth: 2 }, mathTexDvisvgm), ["1 1 2 #000000", "0 1 0.4 #000000"]);
    // #438: and with a color, which mathTexDvisvgm gives to the fill of every shape.
    for (const fill of [{}, { color: "#00ff00" }, { fillColor: "#00ff00" }, { color: "#ff0000", fillColor: "#00ff00" }]) for (const stroke of [{}, { strokeColor: "#0000ff" }]) for (const strokeWidth of [undefined, 0, 2]) {
      const config = { ...fill, ...stroke, ...(strokeWidth == null ? {} : { strokeWidth }) }, what = JSON.stringify(config);
      const [glyph, bar] = (await mathTexDvisvgm("\\frac{1}{2}", { ...pdf, ...config })).submobjects as any[];
      assert.deepEqual([glyph.strokeWidth, bar.strokeWidth, bar.strokeOpacity], [strokeWidth ?? 0, 0.4, 1], what);
      assert.equal(glyph.strokeColor.toHex().toLowerCase(), "strokeColor" in stroke ? "#0000ff" : strokeWidth != null && Object.keys(fill).length ? "#00ff00" : "#000000", what);
    }
    const [half, faint] = (await mathTexDvisvgm("\\frac{1}{2}", { ...pdf, color: "#00ff00", fillOpacity: 0.5 })).submobjects as any[];
    assert.deepEqual([half.fillOpacity, faint.strokeOpacity], [0.5, 0.5], "the bar goes with the glyphs");
    // The fallback says why, once, when TeX is there.
    await initMathTex();
    const said: string[] = [], warn = console.warn;
    console.warn = (m: string) => { said.push(m); };
    try {
      for (let i = 0; i < 2; i++) assert.ok(await mathTexDvisvgmOrFallback("x", { texTemplate: new TexTemplate({ texCompiler: "xelatex" }) }) instanceof MathTex);
      assert.equal(said.length, 1);
      assert.match(said[0], /MathJax instead.*outputFormat cannot be "\.dvi"/);
      program("lualatex", "echo 'This is LuaTeX'; echo '! Undefined control sequence.'; echo 'l.7 foo'; echo ' more'; exit 1\n");
      await mathTexDvisvgmOrFallback("w", pdf);
      assert.match(said[1], /lualatex failed: ! Undefined control sequence\. l\.7 foo$/);
      said.length = 1;
      rmSync(join(dir, "dvisvgm"));
      assert.ok(await mathTexDvisvgmOrFallback("x") instanceof MathTex);
      assert.equal(said.length, 1, "no TeX is what the fallback is for");
    } finally { console.warn = warn; }
    program("dvisvgm", "");
    // Without latex, pdflatex steps in.
    rmSync(join(dir, "latex"));
    compiler("pdflatex", "pdf");
    writeFileSync(log, "");
    await assert.rejects(texToSVGViaDvisvgm("z"), /dvisvgm failed/);
    assert.equal(readFileSync(log, "utf-8").trim(), "pdflatex " + rest);
    rmSync(join(dir, "xelatex"));
    await assert.rejects(texToSVGViaDvisvgm("y", { texTemplate: TexTemplateLibrary.ctex }), /TeX toolchain not found \(missing xelatex\)/);
  } finally {
    process.env.PATH = old.PATH;
    if (old.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = old.TMPDIR;
    rmSync(dir, { recursive: true, force: true });
  }
});
