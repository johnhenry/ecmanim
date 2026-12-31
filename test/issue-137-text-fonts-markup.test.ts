// t2f, the tags of MarkupText, and the alignment of single lines of a Paragraph (#137).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import opentype from "opentype.js";
import { MarkupText, Paragraph, Text, fontSizePt, measureText, registerFont, unregisterFont } from "../src/node.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";

/** A font in which every letter is the same box, with its own places for the lines. */
function boxFont(width = 500, line = 50): any {
  const box = () => { const p = new opentype.Path(); p.moveTo(0, 0); p.lineTo(0, 700); p.lineTo(width, 700); p.lineTo(width, 0); p.close(); return p; };
  const glyphs = [new opentype.Glyph({ name: ".notdef", unicode: 0, advanceWidth: 650, path: new opentype.Path() }),
    new opentype.Glyph({ name: "space", unicode: 32, advanceWidth: 600, path: new opentype.Path() })];
  for (const ch of "abcdefgHx12<&λ") glyphs.push(new opentype.Glyph({ name: `u${ch.charCodeAt(0)}`, unicode: ch.charCodeAt(0), advanceWidth: 600, path: box() }));
  const font: any = new opentype.Font({ familyName: "Box", styleName: "Regular", unitsPerEm: 1000, ascender: 800, descender: -200, glyphs });
  font.tables.post = { ...font.tables.post, underlinePosition: -100, underlineThickness: line };
  font.tables.os2 = { ...font.tables.os2, yStrikeoutPosition: 300, yStrikeoutSize: line };
  font.kerningPairs = {}; // a font read from a file has this
  return font;
}
const font = boxFont(), wide = boxFont(200);
const M = (markup: string, config: any = {}): any => new MarkupText(markup, { font, fontSize: 1, ...config });
const EM = 1.4; // of fontSize 1
const near = (a: number, b: number, what = "", eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not ${b}`);
const glyphs = (t: any): any[] => t.chars.submobjects;
const shape = (t: any) => JSON.stringify(t.getFamily().map((m: any) => [m.points, m.fillColor.toHex(), m.strokeColor.toHex(), m.strokeWidth, m.strokeOpacity]));
const colors = (t: any): string[] => glyphs(t).map((m) => m.fillColor.toHex());

before(async () => { await loadVectorFont(); });

test("text without tags, and Text without t2f, are laid out as before", () => {
  const plain = new Text("Hello, AV world\nTo fi", { fontSize: 0.6 });
  assert.equal(shape(new MarkupText("Hello, AV world\nTo fi", { fontSize: 0.6 })), shape(plain));
  assert.equal(shape(new Text("Hello, AV world\nTo fi", { fontSize: 0.6, t2f: {} })), shape(plain));
  assert.equal(shape(new Text("Hello, AV world\nTo fi", { fontSize: 0.6, t2f: { nothing: font } })), shape(plain));
  // A colour does not move a glyph.
  const red = new MarkupText('Hello, <color col="#ff0000">AV</color> world\nTo fi', { fontSize: 0.6 });
  assert.deepEqual(glyphs(red).map((m) => m.points), glyphs(plain).map((m) => m.points));
});

test("t2f: a font for each occurrence of a substring", () => {
  const t: any = new Text("ab ab", { font, fontSize: 1, t2f: { b: wide } });
  assert.deepEqual(glyphs(t).map((m) => Math.round(m.getWidth() / EM * 1000)), [500, 200, 0, 500, 200]);
  const plain: any = new Text("ab ab", { font, fontSize: 1 });
  const left = (x: any, i: number) => glyphs(x)[i].getLeft()[0] - glyphs(x)[0].getLeft()[0];
  for (const i of [1, 3, 4]) near(left(t, i), left(plain, i), `glyph ${i}`);
  registerFont(wide, "Ecm Wide 137");
  try {
    assert.equal(shape(new Text("ab ab", { font, fontSize: 1, t2f: { b: "ecm wide 137" } })), shape(t));
    assert.equal(shape(M('a<span font_family="Ecm Wide 137">b</span> a<span face="Ecm Wide 137">b</span>')), shape(t));
  } finally { unregisterFont("Ecm Wide 137"); }
  assert.equal(shape(new Text("ab ab", { font, fontSize: 1, t2f: { b: "Not Registered 137" } })), shape(plain));
});

test("a tag styles its own text and no other", () => {
  // "a" is there three times; up to 0.27 all of them were coloured.
  const seen = colors(M('a <color col="#00ff00">a</color> a'));
  assert.deepEqual(seen.map((c) => c === seen[2]), [false, false, true, false, false]);
  assert.deepEqual(glyphs(M("a<b>a</b>a")).map((m) => m.strokeWidth > 0), [false, true, false]);
  const [red, blue, white] = ["#ff0000", "#0000ff", "#ffffff"].map((c) => colors(new Text("a", { font, color: c }))[0]);
  assert.deepEqual(colors(M('a<color col="#ff0000">b<span foreground="#0000ff">c</span>d</color>e')), [white, red, blue, red, white], "the inner one counts");
  assert.deepEqual(colors(M('<b>a<color col="#ff0000">b</b>c</color>d')), [white, red, red, white], "each ends at its own closing tag");
  assert.ok(glyphs(M("<b>a\nb</b>")).filter((m) => m.points.length).every((m) => m.strokeWidth > 0), "over a line break");
  assert.deepEqual(colors(M('<color col="#ff0000">ab')), [white, white], "a tag that is not closed does nothing");
  assert.deepEqual(colors(M('<color col="#ff0000">ab</color>', { t2c: { b: "#0000ff" } })), [red, blue], "t2c comes on top");
});

test("&lt; and the like", () => {
  assert.equal(M("a &lt;b&gt; &amp;amp; &quot;&apos;&nbsp;&#955;&#x3bb;").text, "a <b> &amp; \"'\u00a0λλ");
  assert.equal(M("a & b &unknown; &#0; &#x110000; &constructor;").text, "a & b &unknown; &#0; &#x110000; &constructor;");
  const t = M('&lt;<color col="#ff0000">a</color>');
  assert.notEqual(colors(t)[0], colors(t)[1]);
  assert.equal(glyphs(t).length, 2);
});

test("sub, sup, big, small and font_size: the size of the glyphs and where they stand", () => {
  const height = (markup: string, i = 1, config = {}) => glyphs(M(markup, config))[i].getHeight() / 0.7;
  const rise = (markup: string) => { const g = glyphs(M(markup)); return (g[1].getBottom()[1] - g[0].getBottom()[1]) / EM; };
  near(height("a<big>b</big>"), 1.2 * EM);
  near(height("a<small>b</small>"), EM / 1.2);
  near(height("a<big><big>b</big></big>"), 1.44 * EM);
  near(height("a<sub>b</sub>"), 0.7 * EM);
  near(rise("a<sub>b</sub>"), -0.15);
  near(rise("a<sup>b</sup>"), 0.35);
  near(rise("a<sup><sup>b</sup></sup>"), 0.35 + 0.35 * 0.7);
  near(rise("a<big>b</big>"), 0, "on the same baseline");
  near(height('a<span font_size="150%">b</span>'), 1.5 * EM);
  near(height('a<span font_size="24pt">b</span>'), fontSizePt(24) * 1.4);
  near(height('a<span size="24576">b</span>'), fontSizePt(24) * 1.4);
  near(height('a<span font_size="x-large">b</span>'), 1.44 * EM);
  near(height('a<span font_size="x-large">b</span>', 1, { fontSize: 0.5 }), 0.72 * EM);
  for (const bad of ["0", "-3", "much", "", "NaN", "constructor", "9".repeat(400), "9".repeat(400) + "%", "1" + "0".repeat(300) + "pt", "2097152pt"]) near(height(`a<span font_size="${bad}">b</span>`), EM, bad);
  // One after the other, without a gap or an overlap.
  const g = glyphs(M("a<sup>b</sup>c"));
  near(g[1].getLeft()[0] - g[0].getLeft()[0], 0.6 * EM);
  near(g[2].getLeft()[0] - g[1].getLeft()[0], 0.6 * 0.7 * EM);
});

test("u and s: one line under or through the text, where the font says", () => {
  const t = M('a<u>b c</u>d');
  assert.equal(glyphs(t).length, 5);
  assert.equal(t.submobjects.length, 6, "the line is not one of the chars");
  const line = t.submobjects[5], g = glyphs(t);
  near(line.getLeft()[0], g[1].getLeft()[0]);
  near(line.getWidth(), 3 * 0.6 * EM);
  near(line.getTop()[1], g[1].getBottom()[1] - 0.1 * EM);
  near(line.getHeight(), 0.05 * EM);
  assert.equal(line.fillOpacity, 1);
  const s = M("a<s>b</s>");
  near(s.submobjects[2].getTop()[1], glyphs(s)[0].getBottom()[1] + 0.3 * EM);
  assert.equal(M("<u>a\nb</u>").submobjects.length - glyphs(M("<u>a\nb</u>")).length, 2, "one for each line of text");
  assert.equal(M("<u><s>a</s></u>").submobjects.length, 3);
  assert.equal(M('<span underline="single" strikethrough="true">a</span>').submobjects.length, 3);
  assert.equal(M('<span underline="none" strikethrough="false">a</span>').submobjects.length, 1);
  // In the colour of the text.
  const two = M('<u>a<color col="#ff0000">b</color></u>');
  assert.deepEqual(two.submobjects.slice(2).map((m: any) => m.fillColor.toHex()), colors(two));
});

test("copy() keeps chars and lines apart, and a wrapped text keeps its styles", () => {
  const c = M("<u>ab</u>").copy();
  assert.equal(c.chars.submobjects.length, 2);
  assert.equal(c.submobjects.length, 3);
  const w = M('aaa bbb <color col="#ff0000">ccc  ddd</color> eee', { width: 3.6 });
  assert.ok(w.text.includes("\n"));
  const red = colors(M('<color col="#ff0000">a</color>'))[0];
  const text = w.text.replace(/\n/g, "");
  assert.equal([...text].filter((ch, i) => ch !== " " && colors(w)[i] === red).join(""), "cccddd");
});

test("measureText and baselineOffset know the pieces", () => {
  for (const markup of ["a<sup>b</sup>", "<u>ab</u>", "a<big>b</big>c", "ab"]) {
    const t = M(markup), g = glyphs(t), m: any = measureText(t);
    near(t.getCenter()[1] + t.baselineOffset, g[0].getBottom()[1], `${markup}: baseline`);
    near(m.lines[0].baseline, g[0].getBottom()[1], `${markup}: measured baseline`);
    near(Math.hypot(t.getCenter()[0], t.getCenter()[1]), 0, `${markup}: centred`);
  }
  near((measureText(M("a<sup>b</sup>")) as any).lines[0].advance, (0.6 + 0.42) * EM);
  near((measureText(M("ab")) as any).lines[0].advance, 1.2 * EM);
});

test("Paragraph: the alignment of all lines and of one", () => {
  const p: any = new Paragraph("a", "aaaa", "aa", { font, fontSize: 1 });
  const lefts = () => p.lines.submobjects.map((m: any) => m.getLeft()[0]), y = () => p.lines.submobjects.map((m: any) => m.getCenter()[1]);
  const start = lefts(), heights = y(), box = [p.getLeft()[0], p.getRight()[0]];
  p.setLineAlignment("right", 0);
  near(p.lines.get(0).getRight()[0], p.getRight()[0]);
  assert.deepEqual(lefts().slice(1), start.slice(1), "no other line moves");
  p.setLineAlignment("center", -1);
  near(p.lines.get(2).getCenter()[0], p.getCenter()[0]);
  for (const alignment of ["right", "center", "left"] as const) {
    p.setAllLinesAlignments(alignment);
    const fresh: any = new Paragraph("a", "aaaa", "aa", { font, fontSize: 1, alignment });
    p.lines.submobjects.forEach((m: any, i: number) => near(m.getLeft()[0], fresh.lines.get(i).getLeft()[0], `${alignment} ${i}`));
    assert.equal(p.alignment, alignment);
  }
  y().forEach((v: number, i: number) => near(v, heights[i]));
  near(p.getLeft()[0], box[0]);
  near(p.getRight()[0], box[1]);
  assert.throws(() => p.setLineAlignment("top" as any, 0), RangeError);
  for (const line of [3, -4, 0.5, NaN]) assert.throws(() => p.setLineAlignment("left", line), RangeError, String(line));
  assert.equal(p.chars.get(1).get(3), p.lines.get(1).chars.get(3), "the glyphs of a line");
});

test("sizes inside sizes stay finite", () => {
  const deep = M('<span font_size="100000%">'.repeat(200) + "a" + "</span>".repeat(200));
  assert.ok(Number.isFinite(deep.getHeight()) && deep.getHeight() > 0);
});

test("a long markup with tags that do not end, or do not begin, is read in one pass", () => {
  const n = 60_000, started = performance.now();
  const parse = (markup: string) => (MarkupText as any)._parse(markup);
  assert.deepEqual(parse("<a ".repeat(n)), { plain: "<a ".repeat(n), runs: [] });
  assert.equal(parse("<b>x</b>" + "<a ".repeat(n)).runs.length, 1);
  assert.equal(parse("<b>".repeat(n) + "</i>".repeat(n)).plain, "");
  assert.equal(parse(`<span ${"a".repeat(4 * n)}>x</span>`).plain, "x");
  // Each took more than ten seconds here before, and takes a few hundredths now.
  assert.ok(performance.now() - started < 5000);
});

test("each closing tag closes the last open one of its name", () => {
  const { runs } = (MarkupText as any)._parse('<b>1<i>2<b>3</b>4</b>5</i>6<span a-color="x" color = "RED">7</span>');
  assert.deepEqual(runs.map((r: any) => [r.start, r.end, r.bold ? "b" : r.italic ? "i" : r.color]), [[0, 4, "b"], [1, 5, "i"], [2, 3, "b"], [6, 7, "RED"]]);
});
