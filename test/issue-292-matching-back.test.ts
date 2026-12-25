// After a matching transform the target is in the scene and the source looks
// as before, as in Manim CE's TransformMatchingAbstractBase.clean_up_from_scene.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { TransformMatchingShapes, TransformMatchingStrings, TransformMatchingTex } from "../src/animation/transform_matching.ts";
import { TransformMatchingAuto } from "../src/animation/auto_matching.ts";
import { AnimationGroup, Succession } from "../src/animation/composition.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { Scene } from "../src/scene/Scene.ts";

before(async () => { await loadVectorFont(); await initMathTex(); });

const look = (m: any) => m.getFamily().map((p: any) => [p.points, p.fillColor.toHex(), p.fillOpacity, p.strokeOpacity, p.opacity]);
const quick = { runTime: 0.1 };
const makers = { Text: (s: string) => new Text(s), MathTex: (s: string) => new MathTex(s) };

for (const Kind of [TransformMatchingTex, TransformMatchingShapes, TransformMatchingAuto, TransformMatchingStrings] as any[]) {
  for (const [name, make] of Object.entries(makers)) {
    test(`${Kind.name}, ${name}: there and back, and on to a third`, async () => {
      const a = make("a+b"), b = make("b+c+a"), c = make("c"), scene = new Scene();
      const looks = [a, b, c].map(look);
      const parts = [...a.submobjects];
      scene.add(new Square(), a);
      for (const [from, to] of [[a, b], [b, a], [a, b], [b, c]]) {
        await scene.play(new Kind(from, to, quick));
        assert.deepEqual(scene.mobjects.slice(1), [to]);
        [a, b, c].forEach((m, i) => assert.deepEqual(look(m), looks[i]));
      }
      assert.deepEqual(a.submobjects, parts, "the same parts, not copies");
    });
  }
}

test("during the animation it is the source that moves", async () => {
  const a = new Text("ab"), b = new Text("ba").shift([0, 2, 0]), scene = new Scene();
  scene.add(a);
  const seen: number[] = [];
  scene.frameHandler = Object.assign(async () => { seen.push(a.getCenter()[1]); }, {}) as any;
  await scene.play(new TransformMatchingShapes(a, b, { runTime: 0.5 }));
  assert.ok(seen.length > 5 && seen[seen.length - 1] > 1.5, String(seen));
  assert.ok(Math.abs(a.getCenter()[1]) < 1e-9);
});

test("in a group of animations, and in a Succession with its way back", async () => {
  const a = new Text("a+b"), b = new Text("b+c+a"), other = new Square(), was = look(a), scene = new Scene();
  scene.add(a);
  await scene.play(new AnimationGroup([new TransformMatchingShapes(a, b, quick)]));
  assert.deepEqual(scene.mobjects, [b]);
  await scene.play(new Succession([new TransformMatchingShapes(b, a, quick), new TransformMatchingShapes(other, new Square(), quick)]));
  assert.ok(scene.mobjects.includes(a) && !scene.mobjects.includes(b));
  assert.deepEqual(look(a), was);
});

test("a source that is part of a mobject in the scene: the target takes its place there", async () => {
  for (const Kind of [TransformMatchingShapes, TransformMatchingStrings] as any[]) {
    const a = new Text("a+b"), b = new Text("b+c+a").shift([0, 2, 0]), other = new Square(), slide = new VGroup(a, other), scene = new Scene();
    const looks = [a, b].map(look);
    scene.add(new VGroup(slide));
    const [top] = scene.mobjects;
    for (const [from, to] of [[a, b], [b, a], [a, b]]) {
      await scene.play(new Kind(from, to, quick));
      assert.deepEqual(scene.mobjects, [top], "drawn once");
      assert.deepEqual(slide.submobjects, [to, other]);
      [a, b].forEach((m, i) => assert.deepEqual(look(m), looks[i]));
    }
  }
});
