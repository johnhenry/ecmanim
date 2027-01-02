// #534: a part that is taken out of a shape stays a part of it. The scene
// remembers that it is not drawn, until it is added again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadNapiCanvas } from "./_snapshot_util.ts";
import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { collectBuffers } from "../src/renderer/geometry_util.ts";
import {
  Arrow, Camera, Circle, Direction, FadeIn, FadeOut, LabeledDot, ReplacementTransform, Scene, Square, Succession, ThreeDCamera, VGroup, recordScene, slideTransition,
} from "../src/index.ts";
import { snapshotFrame } from "../src/measure/inspect.ts";

const box = (color: string, x = 0, sideLength = 1): any => new Square({ sideLength, color, fillOpacity: 1, strokeWidth: 0 }).moveTo([x, 0, 0]);
const setting = (): any => {
  const scene = new Scene({ fps: 10 }), a = box("#ff0000", 0, 2), b = box("#00ff00");
  scene.add(a.add(b));
  return { scene, a, b };
};
/** Every mobject the scene draws, as often as it does. */
const drawn = (scene: any): any[] => {
  const paths = new SVGRenderer(new Camera({ pixelWidth: 160, pixelHeight: 90 }) as any).renderToString(scene.mobjects).match(/<path/g) ?? [];
  const all = scene.getMobjectFamilyMembers().filter((m: any) => m.points.length);
  assert.equal(paths.length, all.length, "drawn twice");
  return all;
};
const x = (m: any): number => Math.round(m.getCenter()[0] * 100) / 100;

const comebacks: Array<[string, (s: any, m: any) => unknown]> = [
  ["FadeOut, FadeIn", async (s, m) => { await s.play(new FadeOut(m)); await s.play(new FadeIn(m)); }],
  ["remove, add", (s, m) => { s.remove(m); s.add(m); }],
  ["remove, remove and add the shape", (s, m) => { const [top] = s.mobjects; s.remove(m); s.remove(top); s.add(top); }],
  ["bringToFront", (s, m) => s.bringToFront(m)],
  ["bringToBack", (s, m) => s.bringToBack(m)],
  ["both in one Succession", (s, m) => s.play(new Succession([new FadeOut(m), new FadeIn(m)]))],
];
for (const [name, comeback] of comebacks) test(`a part that comes back moves with its shape: ${name}`, async () => {
  const { scene, a, b } = setting();
  await comeback(scene, b);
  assert.deepEqual([a.submobjects, new Set(drawn(scene))], [[b], new Set([a, b])]);
  await scene.play(a.animate.shift([3, 0, 0]));
  assert.deepEqual([x(a), x(b)], [3, 3]);
});

test("the label of a LabeledDot, and the tip of an Arrow", async () => {
  const scene = new Scene({ fps: 10 }), dot: any = new LabeledDot(box("#00ff00", 0, 0.1)), arrow: any = new Arrow([0, 0, 0], [2, 0, 0], { buff: 0 });
  const label = dot.submobjects[0], tip = arrow.tip;
  scene.add(dot, arrow);
  scene.remove(label, tip);
  assert.ok(!drawn(scene).includes(label) && !drawn(scene).includes(tip));
  scene.add(label, tip);
  dot.shift([3, 0, 0]);
  arrow.putStartAndEndOn([0, 1, 0], [4, 1, 0]);
  assert.equal(x(label), 3);
  assert.ok(tip.getCenter()[0] > 3.5 && drawn(scene).includes(tip));
});

test("no renderer draws it, and nothing measures it, while it is out", async (t) => {
  const { scene, a, b } = setting();
  scene.remove(b);
  assert.deepEqual([drawn(scene), scene.mobjects, a.submobjects], [[a], [a], [b]]);
  assert.ok(!new SVGRenderer(new Camera()).renderToString(scene.mobjects).includes("0,255,0"));
  assert.equal(collectBuffers(scene.mobjects).opaque.positions.length, collectBuffers([box("#ff0000", 0, 2)]).opaque.positions.length);
  assert.equal(snapshotFrame(scene.mobjects).items.flatMap((i: any) => i.shape?.paths ?? []).length, 1);
  const napi = await loadNapiCanvas();
  if (!napi) return t.skip("@napi-rs/canvas unavailable");
  for (const camera of [new Camera({ pixelWidth: 160, pixelHeight: 90 }), new ThreeDCamera({ pixelWidth: 160, pixelHeight: 90 })]) {
    const canvas = napi.createCanvas(160, 90);
    new CanvasRenderer(canvas.getContext("2d") as any, camera as any).renderScene(scene.mobjects);
    const [r, g] = canvas.getContext("2d").getImageData(80, 45, 1, 1).data;
    assert.ok(r > 100 && g < 50, `${camera.constructor.name}: ${r} ${g}`);
  }
});

test("a composite group, and a group in a shape", () => {
  const scene = new Scene(), [a, b, c] = [box("#ff0000", -2), box("#00ff00"), box("#0000ff", 2)], inside = new VGroup(b, c);
  scene.add(a.add(inside as any));
  scene.remove(b);
  assert.deepEqual([drawn(scene), inside.submobjects, scene.mobjects], [[a, c], [b, c], [a]]);
  scene.remove(inside as any);
  scene.add(b);
  assert.deepEqual(new Set(drawn(scene)), new Set([a, b]));
  scene.add(inside as any);
  assert.deepEqual(new Set(drawn(scene)), new Set([a, b, c]));
});

test("a group is not split when only a shape in it loses a part", () => {
  const { a, b } = setting(), scene = new Scene(), g = new VGroup(a, box("#0000ff", 3));
  scene.add(g);
  scene.remove(b);
  assert.deepEqual([scene.mobjects, drawn(scene).length], [[g], 2]);
});

test("in two scenes: the part is out in the one where it was taken out", () => {
  const { scene, a, b } = setting(), other = new Scene();
  other.add(a);
  scene.remove(b);
  assert.deepEqual([drawn(scene), drawn(other)], [[a], [a, b]]);
});

test("the shape counts the part in its size, and a copy has it", () => {
  const { scene, a, b } = setting();
  b.moveTo([3, 0, 0]);
  const width = a.getWidth();
  scene.remove(b);
  assert.equal(a.getWidth(), width);
  const copy = a.copy();
  assert.equal(copy.submobjects.length, 1);
  scene.add(copy);
  assert.equal(drawn(scene).length, 3);
});

test("saveState() and restore() of the shape and of the scene", async () => {
  const { scene, a, b } = setting(), whole = scene.saveState();
  a.saveState();
  scene.remove(b);
  const without = scene.saveState();
  a.shift([3, 0, 0]);
  a.restore();
  // restore() gives a shape new parts, as before. The state was saved with the part, so it is drawn (#552).
  assert.deepEqual([x(a), x(a.submobjects[0])], [0, 0]);
  assert.ok(a.submobjects[0] !== b && drawn(scene).length === 2 && drawn(scene).includes(a.submobjects[0]));
  scene.restoreState(whole);
  assert.deepEqual(drawn(scene), [a, b]);
  scene.restoreState(without);
  assert.deepEqual(drawn(scene), [a]);
  scene.add(b);
  assert.deepEqual(drawn(scene), [a, b]);
});

test("become() of a shape without its part", () => {
  const { scene, a, b } = setting();
  scene.remove(b);
  a.become(box("#0000ff", 2, 2).add(box("#ffffff", 2)));
  assert.equal(x(a), 2);
  assert.ok(!scene.getMobjectFamilyMembers().includes(b));
});

test("time that goes back", () => {
  const { scene, a, b } = setting(), c = new Circle();
  const anim: any = new Succession([new FadeOut(b), new FadeIn(c), new FadeIn(b), a.animate.shift([1, 0, 0])]);
  anim._enterScene(scene); anim.begin();
  const at = (t: number): any[] => { anim.interpolate(t); return drawn(scene); };
  const there = [0.1, 0.3, 0.6, 0.9].map(at), back = [0.6, 0.3, 0.1].map(at);
  assert.deepEqual(there, [[a, b], [a, c], [a, b, c], [a, b, c]]);
  assert.deepEqual(back, [there[2], there[1], there[0]]);
});

test("a part that is out and is used in a new group is drawn once", async () => {
  const { scene, a, b } = setting(), c = box("#0000ff", 3);
  await scene.play(new FadeOut(b));
  await scene.play(new FadeIn(new VGroup(b, c)));
  assert.deepEqual(drawn(scene), [a, b, c]);
  await scene.play(new ReplacementTransform(b, box("#ffffff")));
  assert.equal(drawn(scene).length, 3);
});

test("the frames of a recording, and autoAnimateToNextSection(), are without it", async () => {
  const at = async (hide: boolean): Promise<number> => {
    const { scene, b } = setting();
    if (hide) scene.remove(b);
    let first = 0;
    scene.frameHandler = async () => { first ||= drawn(scene).length; };
    await scene.autoAnimateToNextSection("next", () => { scene.add(new Circle()); });
    assert.equal(drawn(scene).length, hide ? 2 : 3);
    return first;
  };
  assert.equal(await at(false) - await at(true), 1);
  const rec = await recordScene(async (s: any) => {
    const { a, b } = setting();
    s.add(a); s.remove(b);
    await s.wait(0.2);
  }, { fps: 10 });
  assert.equal(rec.snapshotAt(0)!.mobjects[0].getFamily().length, 1);
});

test("the cache key says which parts are out", () => {
  const { scene, b } = setting(), before = scene.hashAnimations([], "wait");
  scene.remove(b);
  assert.notEqual(scene.hashAnimations([], "wait"), before);
  scene.add(b);
  assert.equal(scene.hashAnimations([], "wait"), before);
});

test("slideTransition() keeps a part of an old group that the new content uses again (#535)", async () => {
  const [title, one, two] = [box("#ff0000", -3), box("#00ff00"), box("#0000ff", 3)], scene = new Scene({ fps: 10 });
  scene.add(new VGroup(title, one));
  const seen: number[][] = [];
  scene.frameHandler = async () => { assert.equal(drawn(scene).length, 3); seen.push([x(title), x(one)]); };
  await slideTransition(scene, Direction.Left, () => { scene.add(title, two); });
  assert.deepEqual([drawn(scene), x(title), x(two)], [[title, two], -3, 3]);
  assert.ok(seen[2][0] < -3 && seen[2][1] > 0, "the old content goes, the new comes, and the title is a part of the new");
});
