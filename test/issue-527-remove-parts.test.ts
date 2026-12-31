// #527: scene.remove() takes the members of a group out with it, and a part out
// of a group, as Manim CE's restructure_mobjects(). FadeOut gives a mobject its
// opacity back at its end, so what stayed in the scene was drawn again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadNapiCanvas } from "./_snapshot_util.ts";
import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import {
  AnimationGroup, Camera, Circle, DiagramReveal, FadeIn, FadeOut, LaggedStart, MathTex, ReplacementTransform, Scene, Square, Succession, Transform, VGroup, initMathTex,
} from "../src/index.ts";

const COLORS = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255] } as const;
type Name = keyof typeof COLORS;
const PLACES = { red: -3, green: 0, blue: 3 };
const box = (name: Name): any => new Square({ sideLength: 1, color: `#${COLORS[name].map((x) => x.toString(16).padStart(2, "0")).join("")}`, fillOpacity: 1, strokeWidth: 0 }).moveTo([PLACES[name], 0, 0]);

/** Which of the three boxes are seen in a picture of the scene. */
async function seen(scene: any): Promise<string> {
  const canvas = (await loadNapiCanvas())!.createCanvas(160, 90), camera = new Camera({ pixelWidth: 160, pixelHeight: 90, background: "#000000" });
  new CanvasRenderer(canvas.getContext("2d") as any, camera).renderScene(scene.mobjects);
  return (Object.keys(COLORS) as Name[]).filter((name) => {
    const [x, y] = camera.toPixel([PLACES[name], 0, 0]);
    const px = canvas.getContext("2d").getImageData(Math.round(x), Math.round(y), 1, 1).data;
    return COLORS[name].every((c, i) => Math.abs(px[i] - c) < 9);
  }).join(" ");
}

const cases: Array<[string, string, (s: any, a: any, b: any, c: any) => Promise<unknown>]> = [
  ["a new group around what is there", "blue", (s, a, b, c) => { s.add(a, b, c); return s.play(new FadeOut(new VGroup(a, b))); }],
  ["a new group, of which one was never added", "", (s, a, b) => { s.add(a); return s.play(new FadeOut(new VGroup(a, b))); }],
  ["a part of a group", "green", (s, a, b) => { s.add(new VGroup(a, b)); return s.play(new FadeOut(a)); }],
  ["a part of a group in a group", "green blue", (s, a, b, c) => { s.add(new VGroup(new VGroup(a, b), c)); return s.play(new FadeOut(a)); }],
  ["a new group around parts of two groups", "blue", (s, a, b, c) => { s.add(new VGroup(a), new VGroup(b, c)); return s.play(new FadeOut(new VGroup(a, b))); }],
  ["a part of a shape: the shape stays", "red", (s, a, b) => { s.add(a.add(b)); return s.play(new FadeOut(b)); }],
  ["in a LaggedStart", "blue", (s, a, b, c) => { s.add(new VGroup(a, b, c)); return s.play(new LaggedStart([new FadeOut(a), new FadeOut(b)])); }],
  ["in a Succession, and one comes back", "red blue", (s, a, b, c) => {
    s.add(new VGroup(a, b, c));
    return s.play(new Succession([new FadeOut(a), new FadeOut(b), new FadeIn(a)]));
  }],
  ["one goes while its group comes in", "red blue", (s, a, b, c) => { s.add(b); return s.play(new FadeOut(b), new FadeIn(new VGroup(a, c))); }],
  ["ReplacementTransform of a new group", "blue", (s, a, b, c) => { s.add(a, b); return s.play(new ReplacementTransform(new VGroup(a, b), c)); }],
  ["the same in a Succession", "blue", (s, a, b, c) => { s.add(a, b); return s.play(new Succession([new ReplacementTransform(new VGroup(a, b), c), c.animate.shift([0, 0, 0])])); }],
];
for (const [what, expected, play] of cases) test(`after a fade: ${what}`, async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const scene = new Scene({ fps: 10 });
  await play(scene, box("red"), box("green"), box("blue"));
  assert.equal(await seen(scene), expected);
  await scene.wait(0.2);
  assert.equal(await seen(scene), expected);
});

test("the rest takes the place of the group, which keeps all its members and can be added again", async () => {
  const [a, b, c, under, over] = [1, 2, 3, 4, 5].map(() => new Square()), g = new VGroup(a, b, c), s = new Scene();
  s.add(under, g, over);
  s.remove(b);
  assert.deepEqual([s.mobjects, g.submobjects], [[under, a, c, over], [a, b, c]]);
  s.add(g);
  assert.deepEqual(s.mobjects, [under, g, over]);
  s.remove(b);
  await s.play((g as any).animate.shift([1, 0, 0]));
  assert.deepEqual(s.mobjects, [under, g, over]);
  s.remove(b);
  s.remove(g);
  assert.deepEqual(s.mobjects, [under, over]);
});

test("the rest of a foreground group stays in the foreground", () => {
  const [a, b, c] = [new Square(), new Square(), new Square()], s = new Scene();
  s.addForegroundMobject(new VGroup(a, b));
  s.remove(a);
  s.add(c);
  assert.deepEqual(s.mobjects, [c, b]);
});

test("a group that is fixed on the screen, or has an effect, keeps it for the rest", () => {
  const [a, b] = [new Square(), new Square()], g: any = new VGroup(a, b), s = new Scene();
  g._fixedInFrame = true;
  s.add(g);
  s.remove(a);
  assert.deepEqual([s.mobjects, s.getMobjectFamilyMembers(), g.submobjects], [[g], [g, b], [a, b]]);
});

test("time that goes back puts the group back", () => {
  const [a, b, c] = [new Square(), new Square(), new Square()], g = new VGroup(a, b), s: any = new Scene();
  s.add(c, g);
  const anim: any = new Succession([new FadeOut(a), new Transform(c, new Circle())]);
  anim._enterScene(s); anim.begin();
  anim.interpolate(0.75);
  assert.deepEqual(s.mobjects, [c, b]);
  anim.interpolate(0.25);
  assert.deepEqual(s.mobjects, [c, g]);
  anim.interpolate(0.75);
  assert.deepEqual(s.mobjects, [c, b]);
});

test("a part of a formula", async () => {
  await initMathTex();
  const eq: any = new MathTex("a", "+", "b"), s = new Scene({ fps: 10 });
  s.add(eq);
  const [part] = eq.submobjects;
  await s.play(new AnimationGroup([new FadeOut(part)]));
  const family = new Set(s.mobjects.flatMap((m: any) => m.getFamily()));
  assert.ok(part.getFamily().every((m: any) => !family.has(m)));
  assert.ok(eq.submobjects.slice(1).every((m: any) => family.has(m)));
});

test("a DiagramReveal in a Succession leaves the whole diagram in the scene", async () => {
  const [a, b] = [new Square(), new Circle()], diagram = new VGroup(a, b), s = new Scene({ fps: 10 });
  await s.play(new Succession([new DiagramReveal(diagram as any, [new FadeIn(a), new FadeIn(b)]), new FadeIn(new Square())]));
  assert.ok(s.mobjects.includes(diagram));
  assert.ok(!s.mobjects.includes(a) && !s.mobjects.includes(b));
});
