// #154: named themes, backgroundConfig, paragraphConfig and loadCode().
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Code, codeLanguageOf, loadCode, Rectangle } from "../src/node.ts";
import { getDefaultFont, setDefaultFontSync } from "../src/node.ts";
import opentype from "opentype.js";
import { loadCode as loadCodeInBrowser } from "../src/browser.ts";

const SOURCE = "const a = 'x'; // 1\n\treturn 42;";
const hex = (m: any): string => m.fillColor.toHex().toUpperCase();
const tokens = (c: Code): Record<string, string> => Object.fromEntries(c.codeTokens.submobjects.map((t: any) => [t.text, hex(t)]));
const rect = (c: Code): any => (c.background.points.length ? c.background : c.background.submobjects[0]);

test("without the new options a Code is built exactly as before", () => {
  const digest = (config: any) => createHash("sha1").update(JSON.stringify(new Code(SOURCE, config).getFamily().map((m: any) => [
    m.constructor.name, m.points.map((p: number[]) => p.map((v) => Math.round(v * 1e6))), m.fillColor.toHex(), m.strokeColor.toHex(), m.fillOpacity, m.strokeWidth, m.text]))).digest("hex").slice(0, 12);
  // Recorded on main (d8d0fee), with a font that is the same on every machine.
  const saved = getDefaultFont();
  setDefaultFontSync(boxFont());
  try {
    assert.deepEqual([
      digest({}), digest({ language: "python", background: "window", fontSize: 0.5 }),
      digest({ style: { keyword: "#ff0000" }, backgroundColor: "#111111", lineSpacing: 0.3, cornerRadius: 0.2 }),
    ], RECORDED);
  } finally {
    setDefaultFontSync(saved);
  }
});
/** A font whose every printable character is a box, wider from one character to the next. */
function boxFont(): any {
  const glyph = (code: number) => {
    const path = new opentype.Path(), w = 300 + (code % 10) * 40, h = 400 + (code % 7) * 60;
    path.moveTo(50, 0); path.lineTo(50, h); path.lineTo(w, h); path.lineTo(w, 0); path.close();
    return new opentype.Glyph({ name: `g${code}`, unicode: code, advanceWidth: w + 50, path: code === 32 ? new opentype.Path() : path });
  };
  const glyphs = [new opentype.Glyph({ name: ".notdef", advanceWidth: 500, path: new opentype.Path() }), ...Array.from({ length: 95 }, (_, i) => glyph(32 + i))];
  return opentype.parse(new opentype.Font({ familyName: "Ecm Code Box", styleName: "Regular", unitsPerEm: 1000, ascender: 800, descender: -200, glyphs }).toArrayBuffer());
}
const RECORDED = ["4866963aa70c", "ed6919503d65", "145402ba68bd"];

test("theme: the colors of a named style, and its background", () => {
  const c = new Code(SOURCE, { theme: "github-dark" });
  const t = tokens(c);
  assert.deepEqual([t.const, t["'x'"], t["// 1"], t["42"], t.a], ["#FF7B72", "#A5D6FF", "#8B949E", "#A5D6FF", "#E6EDF3"]);
  assert.equal(hex(rect(c)), "#0D1117");
  assert.equal(hex(c.lineNumbers.submobjects[0]), "#6E7681");
  for (const theme of Code.themes) {
    const one = new Code("1", { theme, background: "window" });
    assert.match(Object.values(one.style).join(""), /^(#[0-9A-F]{6}){6}$/, theme);
    assert.notEqual(hex(rect(one)), tokens(one)["1"], theme);
  }
  assert.ok(Code.themes.length >= 15);
});

test("style, backgroundColor and backgroundConfig win over the theme; unknown names throw", () => {
  const c = new Code(SOURCE, { theme: "vs", style: { keyword: "#010203", lineNumber: "#040506" }, backgroundColor: "#070809" });
  assert.deepEqual([tokens(c).const, tokens(c)["'x'"], hex(c.lineNumbers.submobjects[0]), hex(rect(c))], ["#010203", "#A31515", "#040506", "#070809"]);
  assert.equal(hex(rect(new Code("a", { theme: "vs", backgroundConfig: { fillColor: "#0A0B0C" } }))), "#0A0B0C");
  for (const theme of ["nope", "constructor", "__proto__", ""]) assert.throws(() => new Code("a", { theme }), /unknown theme/, theme);
});

test("backgroundConfig: buff, corners and stroke; the size stays the code's", () => {
  const plain = new Code(SOURCE), c = new Code(SOURCE, { backgroundConfig: { buff: 1, strokeWidth: 3, strokeColor: "#ff0000", fillOpacity: 0.5, width: 99 } as any });
  const r = rect(c);
  assert.ok(r instanceof Rectangle);
  assert.ok(Math.abs(r.getWidth() - rect(plain).getWidth() - 1.4) < 1e-9);
  assert.deepEqual([r.strokeWidth, r.strokeColor.toHex(), r.fillOpacity], [3, "#ff0000", 0.5]);
  const round = rect(new Code(SOURCE, { background: "window", backgroundConfig: { cornerRadius: 0.2 } }));
  assert.equal(round.constructor.name, "RoundedRectangle");
  assert.equal(round.cornerRadius, 0.2);
  assert.ok(Math.abs(round.getWidth() - rect(plain).getWidth()) < 1e-9);
});

test("paragraphConfig sets the text, not the colors", () => {
  const same = (a: any, b: any) => assert.deepEqual(new Code(SOURCE, a).getAllPoints(), new Code(SOURCE, b).getAllPoints());
  same({ paragraphConfig: { fontSize: 0.7, lineSpacing: 0.4 } }, { fontSize: 0.7, lineSpacing: 0.4 });
  same({ fontSize: 0.2, paragraphConfig: { fontSize: 0.7 } }, { fontSize: 0.7 });
  assert.deepEqual(tokens(new Code(SOURCE, { paragraphConfig: { color: "#ff0000" } })), tokens(new Code(SOURCE)));
});

test("the options stay through setCode() and edit()", () => {
  const c = new Code("a", { theme: "nord", backgroundConfig: { buff: 0.5 } });
  c.setCode("return 1");
  assert.equal(tokens(c).return, "#81A1C1");
  assert.equal(hex(rect(c)), "#2E3440");
  assert.equal(hex(rect(c.edit(1)`return 2`.target)), "#2E3440");
});

test("codeLanguageOf reads the extension", () => {
  assert.deepEqual(["a.rs", "/x/b.TSX", "c:\\d.h", "https://x.y/e.py?raw=1#L3", "f.tar.go", ".bashrc", "Makefile", "g.xyz", "h.constructor", "x.js/y"].map(codeLanguageOf),
    ["rust", "ts", "c", "python", "go", undefined, undefined, undefined, undefined, undefined]);
});

test("loadCode reads a file; the language is the extension's unless given", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-code-"));
  try {
    const file = join(dir, "main.rs");
    writeFileSync(file, "\uFEFFfn main() {\r\n}\r\n");
    const c = await loadCode(file, { theme: "monokai" });
    assert.equal(c.codeString, "fn main() {\n}", "no mark at the start, \\n line ends, no empty last line");
    assert.equal(c.language, "rust");
    assert.equal(tokens(c).fn, "#66D9EF");
    assert.equal((await loadCode(file, { language: "go" })).language, "go");
    await assert.rejects(loadCode(join(dir, "none.rs")), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("loadCode in the browser fetches, and an error page is not shown as code", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: any) => (String(url).includes("none") ? new Response("<h1>404</h1>", { status: 404 }) : new Response("def f(): pass\n")));
  const c = await loadCodeInBrowser("/src/f.py");
  assert.deepEqual([c.codeString, c.language], ["def f(): pass", "python"]);
  await assert.rejects(loadCodeInBrowser("/none.py"), /404/);
});
