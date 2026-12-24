// #171 step 1: a bounded memo of MathJax glyph records. Its requirement is
// that nothing observable changes, so most of this file is about equality.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MathTex, initMathTex, texToSVG, _setMathTexMemo, _mathTexMemoInfo } from "../src/mobject/mathtex.ts";

before(async () => { await initMathTex(); });

const points = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => f.points));

test("memo on and memo off give byte-identical output over a sequence with repeats, definitions, labels, templates and errors", () => {
  const script = fileURLToPath(new URL("./helpers/mathtex-memo-sequence.ts", import.meta.url));
  const run = (mode: string) => {
    const r = spawnSync(process.execPath, ["--no-warnings", script, mode], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const on = run("on"), off = run("off");
  assert.ok(on.stdout.length > 2000);
  assert.equal(on.stdout, off.stdout);
  const info = JSON.parse(on.stderr.trim().split("\n").pop()!);
  assert.ok(info.hits > 5, `the memo was used (hits ${info.hits})`);
  assert.equal(JSON.parse(off.stderr.trim().split("\n").pop()!).hits, 0);
});

test("a memo hit builds new mobjects: changing one MathTex does not reach the next", () => {
  _setMathTexMemo(true);
  const a = new MathTex("p^2 + q");
  const reference = points(a);
  const before = _mathTexMemoInfo().hits;
  a.shift([3, 1, 0]).scale(2);
  for (const g of a.glyphs()) g.points[0][0] = 1e6;
  const b = new MathTex("p^2 + q");
  assert.ok(_mathTexMemoInfo().hits > before, "the second construction was a memo hit");
  assert.equal(points(b), reference);
  for (const [i, g] of b.glyphs().entries()) {
    assert.notEqual(g, a.glyphs()[i]);
    assert.notEqual(g.points, a.glyphs()[i].points);
  }
});

test("a definition empties the memo and is never served from it", () => {
  _setMathTexMemo(true);
  const count = (tex: string) => new MathTex(tex).glyphs().length;
  new MathTex("\\def\\memoA{1}");
  assert.equal(count("\\memoA"), 1);
  assert.equal(count("\\memoA"), 1);
  assert.ok(_mathTexMemoInfo().size > 0);
  new MathTex("\\def\\memoA{234}");
  assert.equal(_mathTexMemoInfo().size, 0, "the redefinition emptied the memo");
  assert.equal(count("\\memoA"), 3, "the redefinition shows");
  new MathTex("\\renewcommand{\\memoA}{56}");
  assert.equal(count("\\memoA"), 2);
  // The defining string itself is not stored.
  const sizeBefore = _mathTexMemoInfo().size;
  new MathTex("\\newcommand{\\memoB}{7}");
  assert.equal(_mathTexMemoInfo().size, 0);
  assert.ok(sizeBefore > 0);
});

test("numbered and labelled equations bypass the memo", () => {
  _setMathTexMemo(true);
  const bypassed = _mathTexMemoInfo().bypassed;
  new MathTex("u = v \\label{memo-eq}", { texEnvironment: "equation" });
  new MathTex("u = v \\tag{3}");
  assert.ok(_mathTexMemoInfo().bypassed >= bypassed + 2);
});

test("the memo is bounded", () => {
  _setMathTexMemo(true);
  const { max } = _mathTexMemoInfo();
  assert.ok(max >= 64 && max <= 4096);
  for (let i = 0; i < max + 40; i++) new MathTex(`k_{${i}}`);
  const info = _mathTexMemoInfo();
  assert.ok(info.size <= max, `size ${info.size} <= ${max}`);
  assert.ok(info.size > 0);
});

test("turning the memo off empties it, and output is the same either way", async () => {
  _setMathTexMemo(true);
  const on = points(new MathTex("\\sum_{i=1}^n i^2"));
  const again = points(new MathTex("\\sum_{i=1}^n i^2"));
  _setMathTexMemo(false);
  assert.equal(_mathTexMemoInfo().size, 0);
  const off = points(new MathTex("\\sum_{i=1}^n i^2"));
  _setMathTexMemo(true);
  assert.equal(on, again);
  assert.equal(on, off);
});

test("texToSVG's glyph ids advance by one per MathTex conversion whether or not it was a memo hit", async () => {
  _setMathTexMemo(true);
  const id = async () => Number(/MJX-(\d+)-/.exec(await texToSVG("w"))![1]);
  new MathTex("r + s");
  const first = await id();
  new MathTex("r + s"); // hits: one conversion for the whole string, one for its only part
  const second = await id();
  _setMathTexMemo(false);
  new MathTex("r + s");
  const third = await id();
  _setMathTexMemo(true);
  assert.equal(second - first, third - second);
});

test("a definition made through texToSVG, or on the document initMathTex() returns, reaches later MathTex", async () => {
  _setMathTexMemo(true);
  const count = (tex: string) => new MathTex(tex).glyphs().length;
  await texToSVG("\\def\\memoSvg{1}");
  assert.equal(count("\\memoSvg"), 1);
  await texToSVG("\\def\\memoSvg{234}");
  assert.equal(count("\\memoSvg"), 3);
  const { doc } = (await initMathTex()) as any;
  doc.convert("\\def\\memoSvg{56}", { display: true });
  assert.equal(count("\\memoSvg"), 2);
});
