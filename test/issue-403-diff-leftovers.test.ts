// #403: the tokens Code.diffTo() adds belong to the code afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnimationGroup, Code, FadeIn, FadeOut, Repeat, Scene, Square } from "../src/node.ts";

const code = (s: string) => new Code(s, { language: "js", lineNumbers: false });
const visible = (scene: Scene) => scene.mobjects.flatMap((m: any) => m.getFamily()).filter((m: any) => m.text && m.fillOpacity > 0 && m.opacity !== 0);
const texts = (scene: Scene) => visible(scene).map((m: any) => m.text).join("").replaceAll(" ", "");

test("removing or fading out the code takes the new tokens along", async () => {
  for (const how of ["fade", "fade both", "remove"]) {
    const s = new Scene({ fps: 10 }), a = code("f(a, b)"), b = code("f(a, b, c)");
    s.add(a);
    await s.play(a.diffTo(b), { runTime: 0.5 });
    assert.deepEqual(s.mobjects, [a], "nothing loose in the scene");
    const shown = visible(s);
    assert.ok(shown.some((m: any) => m.text === "c"), "the new token is seen");
    assert.equal(new Set(shown).size, shown.length, "nothing is drawn twice");
    if (how === "remove") s.remove(a);
    else await s.play(...(how === "fade" ? [new FadeOut(a)] : [new FadeOut(a), new FadeOut(b)]), { runTime: 0.3 });
    assert.equal(texts(s), "", how);
  }
});

test("in a group, and played more than once", async () => {
  const s = new Scene({ fps: 10 }), a = code("f(a, b)"), b = code("f(a, b, c)"), sq = new Square();
  s.add(a);
  await s.play(new AnimationGroup([a.diffTo(b), new FadeIn(sq)]), { runTime: 0.5 });
  assert.equal(s.mobjects.length, 2);
  assert.ok(texts(s).includes("c"));
  const s2 = new Scene({ fps: 10 }), c = code("f(a, b)"), d = code("f(a, b, c)"), size = c.submobjects.length;
  s2.add(c);
  await s2.play(new Repeat(c.diffTo(d), { count: 2 }), { runTime: 1 });
  assert.deepEqual(s2.mobjects, [c]);
  const all = c.getFamily();
  assert.equal(new Set(all).size, all.length);
  assert.equal(c.submobjects.length, size);
  assert.ok(texts(s2).includes("c"));
  const s3 = new Scene({ fps: 10 }), e = code("f(a, b)"), diff: any = e.diffTo(code("f(a, b, c)"));
  s3.add(e);
  await s3.play(diff, { runTime: 0.5 });
  assert.equal(e.codeString, "f(a, b, c)");
  diff._rewind();
  assert.equal(e.codeTokens.submobjects.map((t: any) => t.text).join(""), "f(a, b)", "taken back");
  assert.equal(e.codeString, "f(a, b)");
});

test("code that is not in the scene takes nothing, and edit() still swaps", async () => {
  const s = new Scene({ fps: 10 }), a = code("f(a, b)"), b = code("f(a, b, c)"), size = a.submobjects.length;
  await s.play(a.diffTo(b), { runTime: 0.5 });
  assert.equal(a.submobjects.length, size);
  assert.ok(texts(s).includes("c"));
  const s2 = new Scene({ fps: 10 }), c = code("let x = 1;");
  s2.add(c);
  const { animation, target } = c.edit(0.5)`let x = ${"1"};`;
  await s2.play(animation);
  assert.deepEqual(s2.mobjects, [target]);
});

test("the two codes have nothing in common afterwards", async () => {
  const s = new Scene({ fps: 10 }), a = code("f(a, b)"), b = code("f(a, b, c)");
  s.add(a);
  await s.play(a.diffTo(b), { runTime: 0.5 });
  const parts = new Set<any>(a.getFamily());
  assert.ok(!b.getFamily().some((m: any) => parts.has(m)));
  const at = b.codeTokens.submobjects.map((t: any) => t.getCenter()), fill = b.codeTokens.submobjects.map((t: any) => t.fillColor.toHex());
  a.shift([0, 3, 0]).setColor("#ff0000");
  assert.deepEqual(b.codeTokens.submobjects.map((t: any) => t.getCenter()), at);
  assert.deepEqual(b.codeTokens.submobjects.map((t: any) => t.fillColor.toHex()), fill);
  a.codeTokens.submobjects.forEach((t: any, i: number) => assert.ok(Math.abs(t.getCenter()[1] - at[i][1] - 3) < 1e-9, t.text));
  s.remove(a);
  s.add(b);
  assert.equal(texts(s), "f(a,b,c)");
});

test("one diff after another starts from what is shown", async () => {
  const sources = ["f(a, b, c)", "f(a, b)", "f(a, b, c, d)", "g(a);\nlet x = 1;", "f(a, b)"];
  const s = new Scene({ fps: 10 }), a = code("f(a, b)");
  s.add(a);
  for (const source of sources) {
    const next = code(source);
    await s.play(a.diffTo(next), { runTime: 0.3 });
    assert.deepEqual(s.mobjects, [a]);
    assert.equal(a.codeString, source);
    // Where and what the tokens of the new code are, once each.
    const place = (m: any) => `${m.text}@${m.getCenter().map((c: number) => (c + 0).toFixed(6).replace("-0.000000", "0.000000"))}`;
    const seen = visible(s).filter((m: any) => m.text.trim()).map(place).sort();
    assert.deepEqual(seen, next.codeTokens.submobjects.filter((m: any) => m.text.trim()).map(place).sort(), source);
    assert.equal(a.codeLines.submobjects.length, source.split("\n").length);
  }
  assert.equal(a.findFirstRange("b")!.startCol, 5);
});
