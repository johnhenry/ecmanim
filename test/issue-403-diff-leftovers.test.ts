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
  assert.ok(c.submobjects.length > size);
  const s3 = new Scene({ fps: 10 }), e = code("f(a, b)"), diff: any = e.diffTo(code("f(a, b, c)"));
  s3.add(e);
  await s3.play(diff, { runTime: 0.5 });
  diff._rewind();
  assert.equal(e.submobjects.length, size, "taken back");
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
