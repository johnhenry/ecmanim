// What a mobject in a group is replaced by takes its place in the group, and nothing is drawn twice (#369).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AnimationGroup, Circle, Code, ReplacementTransform, Scene, Square, Succession, ThreeDScene, VGroup } from "../src/node.ts";
import { exchange } from "../src/animation/hand_over.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";

before(async () => { await loadVectorFont(); });

/** How often each of `mobjects` is drawn in a frame: one that is in the scene and in a group there, twice. */
const drawn = (scene: any, mobjects: any[]) => mobjects.map((m) => scene.mobjects.flatMap((top: any) => top.getFamily()).filter((x: any) => x === m).length);

function setting(scene: any = new Scene({ fps: 10 })) {
  const a = new Square(), b = new Circle({ radius: 2 }), other = new Square().shift([5, 0, 0]), top = new Circle();
  const box = new VGroup(a, other), outer = new VGroup(box);
  scene.add(outer, top);
  const frames: number[][] = [];
  scene.frameHandler = (async () => { frames.push(drawn(scene, [a, b])); }) as any;
  return { scene, a, b, other, top, box, outer, frames };
}

const replaced = ({ scene, a, b, other, top, box, outer, frames }: ReturnType<typeof setting>, length: number) => {
  assert.equal(frames.length, length);
  // The source is on screen until the end of the animation, once. (The last frame of a part of a group can have the target.)
  frames.forEach((f, i) => assert.equal(f[0] + f[1], 1, `frame ${i}: ${JSON.stringify(f)}`));
  assert.ok(box.submobjects.length === 2 && box.submobjects[0] === (b as any) && box.submobjects[1] === other, "b is where a was");
  assert.ok(scene.mobjects.length === 2 && scene.mobjects[0] === outer && scene.mobjects[1] === top, "the draw order of the scene is as before");
  assert.deepEqual(drawn(scene, [a, b]), [0, 1]);
};

test("ReplacementTransform in play()", async () => {
  const s = setting();
  await s.scene.play(new ReplacementTransform(s.a, s.b));
  replaced(s, 10);
  s.box.shift([1, 0, 0]);
  assert.ok(Math.abs(s.b.getCenter()[0] - 1) < 1e-9, "b moves with the group");
});

test("the same in an AnimationGroup and a Succession", async () => {
  for (const wrap of [(x: any) => new AnimationGroup([x]), (x: any) => new Succession([x]), (x: any) => new Succession([new ReplacementTransform(new Square(), new Square()), x])]) {
    const s = setting();
    const anim = wrap(new ReplacementTransform(s.a, s.b));
    await s.scene.play(anim);
    s.scene.mobjects = s.scene.mobjects.filter((m: any) => m === s.outer || m === s.top); // the first one of the Succession
    replaced(s, Math.round(anim.runTime * 10));
  }
});

test("the same in moveCamera() of a 3D scene", async () => {
  const s = setting(new ThreeDScene({ fps: 10 }));
  await s.scene.moveCamera({ phi: 0.5 }, { runTime: 1, addedAnims: [new ReplacementTransform(s.a, s.b)] });
  replaced(s, 10);
});

test("in a task of spawn(): the target comes in, in a group and outside one", async () => {
  const s = setting();
  s.scene.spawn(function* () { yield new ReplacementTransform(s.a, s.b, { runTime: 0.5 }); });
  await s.scene.wait(1);
  replaced(s, 10);
  const scene = new Scene({ fps: 10 }), a = new Square(), b = new Circle();
  scene.frameHandler = async () => {};
  scene.add(a);
  scene.spawn(function* () { yield new ReplacementTransform(a, b, { runTime: 0.5 }); });
  await scene.wait(1);
  assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === b);
});

test("Code.edit() of a Code in a group", async () => {
  const code = new Code("let x = 1", { language: "js", lineNumbers: false }), other = new Square(), box = new VGroup(code, other);
  const scene = new Scene({ fps: 10 });
  scene.frameHandler = async () => {};
  scene.add(box);
  const { animation, target } = code.edit(0.5)`let x = 1${{ __codeEdit: "insert", text: " + 2" } as any}`;
  await scene.play(animation);
  assert.ok(box.submobjects.length === 2 && box.submobjects[0] === (target as any) && box.submobjects[1] === other);
  assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === box, "no loose tokens are left");
});

test("directly in the scene nothing changes: the source is on screen, and the target goes on top at the end", async () => {
  const scene = new Scene({ fps: 10 }), a = new Square(), b = new Circle(), top = new Square();
  const seen: any[] = [];
  scene.frameHandler = (async () => { seen.push([...scene.mobjects]); }) as any;
  scene.add(a, top);
  await scene.play(new ReplacementTransform(a, b));
  assert.ok(seen.every((m) => m.length === 2 && m[0] === a && m[1] === top));
  assert.ok(scene.mobjects.length === 2 && scene.mobjects[0] === top && scene.mobjects[1] === b);
  // Not in the scene before: it comes in by itself, as before.
  const c = new Square(), d = new Circle(), empty = new Scene({ fps: 10 });
  let first: any;
  empty.frameHandler = (async () => { first ??= [...empty.mobjects]; }) as any;
  await empty.play(new ReplacementTransform(c, d));
  assert.ok(first.length === 1 && first[0] === c && empty.mobjects.length === 1 && empty.mobjects[0] === d);
});

test("a target that is on screen already leaves its old place, and has it again when the animation is played back (#497)", async () => {
  const cases: Array<[string, (s: any) => any]> = [
    ["by itself", (s) => { s.scene.mobjects = [s.b, ...s.scene.mobjects]; return null; }],
    ["in another group", (s) => { const g = new VGroup(new Square(), s.b, new Square()); s.scene.add(g); return g; }],
    ["in the same group", (s) => { s.box.add(s.b); return null; }],
  ];
  const wraps: Array<(x: any) => any> = [(x) => x, (x) => new AnimationGroup([x]), (x) => new Succession([x])];
  for (const [name, put] of cases) for (const wrap of wraps) {
    const s = setting(), group = put(s);
    await s.scene.play(wrap(new ReplacementTransform(s.a, s.b)));
    assert.deepEqual(drawn(s.scene, [s.a, s.b]), [0, 1], name);
    assert.ok(s.box.submobjects.length === 2 && s.box.submobjects[0] === (s.b as any) && s.box.submobjects[1] === s.other, name);
    if (group) assert.equal(group.submobjects.length, 2);
  }
  for (const [name, put] of cases) {
    const s = setting();
    put(s);
    const tree = () => s.scene.mobjects.map((m: any) => m.getFamily()), before = tree();
    const back = exchange(s.scene, s.a, s.b);
    exchange(s.scene, s.b, s.a);
    back();
    const after = tree();
    assert.ok(before.length === after.length && before.every((f: any, i: number) => f.length === after[i].length && f.every((m: any, j: number) => m === after[i][j])), name);
  }
});

test("a target that holds the source, and one in another group when the source is not in a group, stay where they are (#497)", () => {
  const scene = new Scene({ fps: 10 }), a = new Square(), b = new VGroup(a, new Square()), top = new VGroup(b);
  scene.add(top);
  exchange(scene, a, b);
  assert.ok(top.submobjects.length === 1 && top.submobjects[0] === b);
  const c = new Square(), d = new Circle(), g = new VGroup(d), other = new Scene({ fps: 10 });
  other.add(c, g);
  exchange(other, c, d);
  assert.ok(g.submobjects.length === 1 && other.mobjects.length === 2);
});
