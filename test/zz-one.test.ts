// #541, #542: when a part is out of its shape, and what brings it back. The rule is in src/core/drawn_parts.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { addAnimated, enterScene, leaveScene, restOf, shownFamily } from "../src/animation/hand_over.ts";
import { Player } from "../src/player.ts";
import {
  ApplyMethod, Arrow, Broadcast, FadeIn, FadeOut, FlashyFadeIn, Group, Indicate, MoveToTarget, RasterText, ReplacementTransform, Restore, Scene, Square, Succession, Transform, TransformFromCopy, Triangle, VGroup,
} from "../src/index.ts";

const box = (x = 0, sideLength = 1): any => new Square({ sideLength, fillOpacity: 1, strokeWidth: 0 }).moveTo([x, 0, 0]);
const drawn = (scene: any): any[] => scene.getMobjectFamilyMembers().filter((m: any) => m.points.length);
const paths = (scene: any): number => new SVGRenderer(new Camera({ pixelWidth: 160, pixelHeight: 90 }) as any).renderToString(scene.mobjects).match(/<path/g)?.length ?? 0;

/** A box whose label has faded out, and a dot. `most` is how many shapes a frame draws at most. */
async function setting() {
  const scene: any = new Scene({ fps: 4 }), shape = box(0, 2), label = box(), dot = box(3);
  scene.add(shape.add(label), dot);
  await scene.play(new FadeOut(label, { runTime: 0.25 }));
  const seen = { most: 0 };
  scene.frameHandler = async () => { seen.most = Math.max(seen.most, paths(scene)); };
  return { scene, shape, label, dot, seen };
}

const stays: Array<[string, (s: Awaited<ReturnType<typeof setting>>) => unknown, most?: number]> = [
  ["FadeOut of everything in a new group", ({ scene }) => scene.play(new FadeOut(new Group(...scene.mobjects)))],
  ["FadeOut of a new group", ({ scene, shape, dot }) => scene.play(new FadeOut(new VGroup(shape, dot)))],
  ["Indicate of a new group", ({ scene, shape, dot }) => scene.play(new Indicate(new VGroup(shape, dot)))],
  ["a new group moves", ({ scene, shape, dot }) => scene.play(new VGroup(shape, dot).animate.shift([1, 0, 0]))],
  ["ReplacementTransform of the box", ({ scene, shape }) => scene.play(new ReplacementTransform(shape, new Triangle({ fillOpacity: 1 })))],
  ["MoveToTarget with generateTarget()", ({ scene, shape }) => { shape.generateTarget().shift([1, 0, 0]); return scene.play(new MoveToTarget(shape)); }],
  ["Restore of a saved state", ({ scene, shape }) => { shape.saveState(); shape.shift([1, 0, 0]); return scene.play(new Restore(shape)); }],
  [".animate.restore()", ({ scene, shape }) => { shape.saveState(); shape.shift([1, 0, 0]); return scene.play(shape.animate.restore()); }],
  ["Transform into a changed copy of the box", ({ scene, shape }) => scene.play(new Transform(shape, shape.copy().shift([1, 0, 0])))],
  ["Transform into a box whose label is out too", async ({ scene, shape, dot }) => { const inner = box(3, 0.5); dot.add(inner); scene.remove(inner); await scene.play(new Transform(shape, dot)); }],
  [".animate.become() of a box whose label is out too", async ({ scene, shape, dot }) => { const inner = box(3, 0.5); dot.add(inner); scene.remove(inner); await scene.play(shape.animate.become(dot)); }],
  ["Transform into a box without a label", ({ scene, shape }) => scene.play(new Transform(shape, box(3, 2)))],
  ["add() of the box", ({ scene, shape }) => { scene.add(shape); return scene.wait(0.25); }],
  ["bringToFront() and bringToBack() of the box", async ({ scene, shape }) => { scene.bringToFront(shape); await scene.wait(0.25); scene.bringToBack(shape); await scene.wait(0.25); }],
  ["addForegroundMobject() of the box", ({ scene, shape }) => { scene.addForegroundMobject(shape); return scene.wait(0.25); }],
  ["removeAllExcept() the box", async ({ scene, shape }) => { scene.removeAllExcept(shape); assert.equal(paths(scene), 1); await scene.wait(0.25); }, 1],
  ["TransformFromCopy of the box", ({ scene, shape }) => scene.play(new TransformFromCopy(shape, new Triangle({ fillOpacity: 1 }))), 3],
  ["FlashyFadeIn of the box", ({ scene, shape }) => scene.play(new FlashyFadeIn(shape)), 3],
  ["Broadcast of the box", ({ scene, shape }) => scene.play(new Broadcast(shape, { nMobjects: 2 })), 4],
];
for (const [name, act, most = 2] of stays) test(`a label that faded out stays out: ${name}`, async () => {
  const s = await setting();
  await act(s);
  assert.ok(!drawn(s.scene).includes(s.label));
  assert.equal(s.seen.most, most);
});

test("the tip of an arrow that faded out stays out when the arrow is replaced", async () => {
  const scene: any = new Scene({ fps: 4 }), arrow: any = new Arrow([0, 0, 0], [2, 0, 0]);
  scene.add(arrow);
  await scene.play(new FadeOut(arrow.tip));
  let most = 0;
  scene.frameHandler = async () => { most = Math.max(most, paths(scene)); };
  await scene.play(new ReplacementTransform(arrow, box()));
  assert.equal(most, 1);
});

/** What turns the box into another one. */
const comes: Array<[string, (s: any, shape: any, other: any) => any]> = [
  ["Transform", (_, shape, other) => new Transform(shape, other)],
  [".animate.become()", (_, shape, other) => shape.animate.become(other)],
  ["MoveToTarget", (_, shape, other) => { shape.target = other; return new MoveToTarget(shape); }],
  ["ApplyMethod of become()", (_, shape, other) => new ApplyMethod(shape, "become", other)],
  ["ReplacementTransform", (_, shape, other) => new ReplacementTransform(shape, other)],
  ["Transform in a Succession", (_, shape, other) => new Succession([new Transform(shape, other)])],
];
for (const [name, make] of comes) test(`a label of the target fades in for one that is out: ${name} (#545, #548)`, async () => {
  const { scene, shape, label, dot } = await setting(), other = box(3, 2).add(box(3).add(box(3, 0.5)));
  label.add(box(0, 0.5));
  other.submobjects[0].backgroundStrokeOpacity = 1;
  const seen: number[] = [], counts: number[] = [];
  scene.frameHandler = async () => { seen.push(shape.submobjects[0].fillOpacity); counts.push(paths(scene)); };
  await scene.play(make(scene, shape, other), { runTime: 1 });
  assert.ok(seen[0] < 0.5 && seen.every((x, i) => !i || x >= seen[i - 1]), seen.join(" "));
  assert.equal(seen.at(-1), 1);
  assert.equal(counts.at(-1), 4);
  const now = scene.mobjects.find((m: any) => m !== dot);
  assert.deepEqual([drawn(scene).length, paths(scene)], [4, 4]);
  assert.deepEqual([now.submobjects[0].getCenter()[0], now.submobjects[0].fillOpacity, now.submobjects[0].backgroundStrokeOpacity], [3, 1, 1]);
});

test("more labels, a nested one, raster text and the tip of an arrow come in with the target (#548)", async () => {
  const a = await setting();
  await a.scene.play(new Transform(a.shape, box(3, 2).add(box(2), box(3), box(4))));
  assert.equal(paths(a.scene), 5);

  const b = await setting(), group = new VGroup(b.shape);
  await b.scene.play(new Transform(group, new VGroup(box(3, 2).add(box(3)))));
  assert.ok(drawn(b.scene).includes(b.label));

  const scene: any = new Scene({ fps: 4 }), text = new RasterText("one"), shape = box(0, 2).add(text);
  scene.add(shape);
  scene.remove(text);
  const seen: number[] = [];
  scene.frameHandler = async () => { seen.push(text.opacity); };
  await scene.play(new Transform(shape, box(3, 2).add(new RasterText("two"))), { runTime: 1 });
  assert.ok(scene.getMobjectFamilyMembers().includes(text));
  assert.ok(seen[0] < 0.5 && seen.at(-1) === 1, seen.join(" "));

  const arrow: any = new Arrow([0, 0, 0], [2, 0, 0]), arrows: any = new Scene({ fps: 4 });
  arrows.add(arrow);
  await arrows.play(new FadeOut(arrow.tip));
  await arrows.play(new Transform(arrow, new Arrow([0, 0, 0], [0, 2, 0])));
  assert.ok(drawn(arrows).includes(arrow.tip));
});

test("a label that is out of the target fades out, and one that only the target has does not come in (#548)", async () => {
  for (const make of [(m: any, t: any) => new Transform(m, t), (m: any, t: any) => new ReplacementTransform(m, t), (m: any, t: any) => m.animate.become(t), (m: any, t: any) => new ApplyMethod(m, "become", t)]) for (const own of [true, false]) {
    const scene: any = new Scene({ fps: 4 }), shape = box(0, 2), label = box(), target = box(3, 2), other = box(3);
    if (own) shape.add(label);
    scene.add(shape, target.add(other));
    scene.remove(other);
    const seen: number[] = [], most: number[] = [];
    scene.frameHandler = async () => { seen.push(drawn(scene).includes(label) ? label.fillOpacity : 0); most.push(paths(scene)); };
    const copy = target.copy();
    await scene.play(make(shape, target), { runTime: 1 });
    await scene.wait(0.25);
    if (own) assert.ok(seen.every((x, i) => !i || x <= seen[i - 1]) && seen.at(-1) === 0, `${make} ${seen.join(" ")}`);
    else assert.equal(Math.max(...most), 2, String(make));
    assert.equal(other.fillOpacity, copy.submobjects[0].fillOpacity);
  }
});

test("a label stays out when its box has lost another part since the target was made (#548)", async () => {
  for (const group of [VGroup, Group]) {
    const scene: any = new Scene({ fps: 4 }), a = box(-0.5, 0.5), b = box(0.5, 0.5).add(box(0.5, 0.2)), crate = box(0, 2).add(new VGroup(a, b)), line = box(3), tip = box(3, 0.5);
    scene.add(crate, line.add(tip));
    scene.remove(tip, b);
    const move = new group(crate).animate.shift([1, 0, 0]).build();
    await scene.play(new ReplacementTransform(tip, a));
    await scene.play(move);
    assert.ok(!drawn(scene).includes(b));
    assert.equal(paths(scene), 3);
  }
});

test("a part that is in its shape twice comes in when one of its places has one in the target (#548)", async () => {
  for (const alone of [false, true]) for (const target of [[box()], [box(), box()]]) {
    const { scene, shape, label } = await setting();
    shape.submobjects = [label, label];
    if (alone) scene.bringToBack(label);
    await scene.play(new Transform(shape, box(0, 2).add(...target)));
    assert.ok(drawn(scene).includes(label));
  }
});

test("a member that was brought to the front and replaced does not come back when its group is split", () => {
  const scene: any = new Scene({ fps: 4 }), a = box(-1), b = box(0), c = box(1), other = box(3), group = new VGroup(a, b, c);
  scene.add(box(5).add(group));
  scene.remove(group);
  scene.addForegroundMobject(b, group);
  scene.replace(b, other);
  scene.remove(a);
  assert.ok(!drawn(scene).includes(b));
  assert.deepEqual(drawn(scene).length, 3);
});

test("going back before the label came in shows it as it was (#548)", async () => {
  const { scene, shape, label } = await setting(), look = [label.fillOpacity, label.getCenter()[0]];
  const both: any = new Succession([new FadeOut(box(5)), new Transform(shape, box(3, 2).add(box(3)))]);
  addAnimated(scene, [both]); both._enterScene(scene); both.begin(); enterScene(scene, both);
  for (let i = 0; i < 2; i++) {
    both.interpolate(0.9);
    assert.ok(drawn(scene).includes(label));
    both.interpolate(0.1);
    assert.ok(!drawn(scene).includes(label));
    assert.deepEqual([label.fillOpacity, label.getCenter()[0]], look);
  }
});

test("insert() and addToBack() bring a part back, as add() does (#548)", async () => {
  for (const put of [(m: any, p: any) => m.addToBack(p), (m: any, p: any) => m.insert(0, p), (m: any, p: any) => m.add(p)]) {
    const { scene, shape, label } = await setting();
    shape.remove(label);
    put(shape, label);
    assert.ok(drawn(scene).includes(label), String(put));
  }
});

test("a copy keeps out what is out when it begins, not when it was made", async () => {
  const scene: any = new Scene({ fps: 4 }), shape = box(0, 2), label = box(), target = box(3, 2).add(box(3));
  scene.add(shape.add(label));
  const copy = new TransformFromCopy(shape, target);
  await scene.play(new Succession([new FadeOut(label), copy]));
  assert.equal(copy.mobject.submobjects.length, 1, "it turned into the whole target");
  assert.deepEqual(drawn(scene).length, 3);
});

test("what comes in is whole", async () => {
  for (const back of [(s: any, m: any) => s.add(m), (s: any, m: any) => s.play(new FadeIn(m)), (s: any, m: any) => s.play(new FadeIn(new Group(m))), (s: any, m: any) => s.replace(s.mobjects[0], m), (s: any, m: any) => s.bringToFront(m)]) {
    const { scene, shape, label } = await setting();
    scene.remove(shape);
    await back(scene, shape);
    assert.ok(drawn(scene).includes(label), String(back));
  }
});

test("a label that came in while its box was away goes with the box", async () => {
  const { scene, shape, label, dot } = await setting();
  scene.remove(shape);
  scene.add(label);
  assert.deepEqual(scene.mobjects, [dot, label]);
  scene.add(shape);
  assert.deepEqual([scene.mobjects, paths(scene)], [[dot, shape], 3]);
});

test("a part that its shape does not have any more is added on its own (#542)", async () => {
  for (const away of [(m: any, p: any) => m.remove(p), (m: any) => m.become(box(0, 2)), (m: any) => { m.submobjects = []; }]) {
    const { scene, shape, label, dot } = await setting();
    away(shape, label);
    scene.add(label);
    assert.deepEqual([scene.mobjects, paths(scene)], [[shape, dot, label], 3]);
  }
  const { scene, shape, label } = await setting();
  shape.remove(label);
  shape.add(label);
  assert.ok(drawn(scene).includes(label), "added to its shape anew");
});

test("addForegroundMobject() of a part that is out puts it in front, not in its shape (#542)", async () => {
  const { scene, shape, label, dot } = await setting();
  scene.addForegroundMobject(label);
  scene.add(box(5));
  assert.deepEqual([scene.mobjects.at(-1), scene.mobjects.slice(0, 2), paths(scene)], [label, [shape, dot], 4]);
});

test("a player that draws something on top leaves out what is out (#542)", async () => {
  const { scene } = await setting(), player: any = Object.create(Player.prototype);
  let n = 0;
  player._lastMobjects = scene.mobjects;
  player._liveRenderer = { renderScene: (list: any[]) => { n = new SVGRenderer(new Camera() as any).renderToString(list).match(/<path/g)!.length; } };
  player.rerenderCurrentFrame();
  assert.equal(n, 2);
  player.rerenderCurrentFrame([box(5)]);
  assert.equal(n, 3);
});

test("many groups that lose a member take time in proportion (#542)", () => {
  const run = (n: number): number => {
    const scene = new Scene(), t = performance.now();
    for (let i = 0; i < n; i++) {
      const [a, b] = [box(), box()], g = new Group(a, b);
      scene.add(g); scene.remove(a); scene.remove(g);
    }
    return performance.now() - t;
  };
  run(500);
  const few = run(1000), many = run(8000);
  assert.ok(many < few * 30 + 200, `${few} ms for 1000, ${many} ms for 8000`);
});

// --- a saved state goes back to what the shape showed when it was saved (#552) ---

/** Every way back to a saved state. */
const backs: Array<[string, (scene: any, m: any) => unknown]> = [
  ["restore()", (_, m) => m.restore()],
  ["Restore", (scene, m) => scene.play(new Restore(m))],
  [".animate.restore()", (scene, m) => scene.play(m.animate.restore())],
  ["Transform into the saved state", (scene, m) => scene.play(new Transform(m, m.savedState))],
  ["Restore in a Succession", (scene, m) => scene.play(new Succession([new FadeOut(box(5)), new Restore(m)]))],
];
/** What is seen of the scene: how many outlines are drawn that are not transparent. */
const seen = (scene: any): number => drawn(scene).filter((m: any) => m.fillOpacity > 0).length;
for (const [name, back] of backs) {
  test(`a saved state brings back what it had, and keeps out what was out: ${name} (#552)`, async () => {
    for (const nested of [false, true]) {
      const scene: any = new Scene({ fps: 4 }), label = box(0, 0.5), card = box(), shape = box(0, 2).add(nested ? card.add(label) : label), all = nested ? 3 : 2;
      scene.add(shape);
      // Saved with the label.
      shape.saveState();
      await scene.play(new FadeOut(label));
      await scene.play(shape.animate.scale(1.5));
      assert.equal(seen(scene), all - 1);
      await back(scene, shape);
      assert.deepEqual([seen(scene), drawn(scene).length, paths(scene)], [all, all, all], "saved before");
      assert.ok(Math.abs(shape.getWidth() - 2) < 1e-9);
      // A second time.
      await back(scene, shape);
      assert.deepEqual([seen(scene), paths(scene)], [all, all], "restored twice");
      // The same state again, after another fade.
      const now = nested ? shape.submobjects[0].submobjects[0] : shape.submobjects[0];
      await scene.play(new FadeOut(now));
      await back(scene, shape);
      assert.deepEqual([seen(scene), paths(scene)], [all, all], "after another fade");
      // Saved again, without the label.
      await scene.play(new FadeOut(nested ? shape.submobjects[0].submobjects[0] : shape.submobjects[0]));
      shape.saveState();
      for (let i = 0; i < 2; i++) {
        await back(scene, shape.shift([1, 0, 0]));
        assert.deepEqual([seen(scene), paths(scene)], [all - 1, all - 1], "saved after");
      }
      // It came in since: it was not there when the state was saved.
      scene.add(nested ? shape.submobjects[0].submobjects[0] : shape.submobjects[0]);
      assert.equal(paths(scene), all);
      await back(scene, shape);
      assert.equal(seen(scene), all - 1, "came in since");
    }
  });
  test(`the tip of an arrow comes back with its saved state: ${name} (#552)`, async () => {
    const scene: any = new Scene({ fps: 4 }), arrow: any = new Arrow([0, 0, 0], [2, 0, 0]);
    scene.add(arrow);
    arrow.saveState();
    await scene.play(new FadeOut(arrow.tip));
    assert.equal(paths(scene), 1);
    await back(scene, arrow);
    assert.equal(paths(scene), 2);
  });
}

test("a saved state and time that goes back (#552)", async () => {
  for (const after of [false, true]) {
    const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label), dot = box(5);
    scene.add(shape);
    if (after) scene.remove(label);
    shape.saveState();
    if (after) scene.add(label); else scene.remove(label);
    const look = label.fillOpacity, both: any = new Succession([new FadeOut(dot), new Restore(shape)]);
    addAnimated(scene, [both]); both._enterScene(scene); both.begin(); enterScene(scene, both);
    for (let i = 0; i < 2; i++) {
      both.interpolate(0.9);
      assert.ok(after ? label.fillOpacity < 0.5 : label.fillOpacity > 0.5);
      assert.ok(drawn(scene).includes(label));
      both.interpolate(0.1);
      assert.deepEqual([drawn(scene).includes(label), label.fillOpacity], [after, look]);
    }
    both.interpolate(1); both.finish(); leaveScene(scene, both);
    assert.equal(seen(scene), after ? 1 : 2);
  }
});

test("other ways to keep an older copy of a shape (#552)", async () => {
  // A label in front of its box is seen, so the saved state has it; it is not drawn twice.
  const a = await setting();
  a.scene.bringToFront(a.label);
  a.shape.saveState();
  a.shape.restore();
  assert.equal(paths(a.scene), 3);
  a.scene.remove(a.label);
  a.shape.restore();
  assert.equal(paths(a.scene), 3);

  // The box was away when it was saved, or when it was restored: what comes in is whole.
  const b = await setting();
  b.shape.saveState();
  b.scene.remove(b.shape);
  b.shape.restore();
  b.scene.add(b.shape);
  assert.equal(paths(b.scene), 3);
  await b.scene.play(new Transform(b.shape, b.shape.copy().shift([1, 0, 0])));
  assert.equal(seen(b.scene), 3);
  b.scene.remove(b.shape.submobjects[0], b.shape);
  b.shape.saveState();
  b.scene.add(b.shape);
  await b.scene.play(new Restore(b.shape));
  assert.equal(seen(b.scene), 3);

  // After restore() the box is as any other: a copy, a target and .animate keep out what is out now.
  for (const move of [(m: any) => new Transform(m, m.copy().shift([1, 0, 0])), (m: any) => { m.generateTarget().shift([1, 0, 0]); return new MoveToTarget(m); }, (m: any) => m.animate.shift([1, 0, 0])]) {
    const { scene, shape, label } = await setting();
    scene.add(label);
    shape.saveState();
    shape.restore();
    scene.remove(shape.submobjects[0]);
    await scene.play(move(shape));
    assert.equal(paths(scene), 2);
  }

  // A target from before the fade says how the box moves, not what it shows. A copy from before has its label.
  for (const [make, n] of [[(m: any) => { m.generateTarget(); return () => new MoveToTarget(m); }, 1], [(m: any) => { const copy = m.copy(); return () => new Transform(m, copy); }, 2]] as Array<[(m: any) => () => any, number]>) {
    const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label);
    scene.add(shape);
    const later = make(shape);
    await scene.play(new FadeOut(label));
    await scene.play(later());
    assert.equal(paths(scene), n);
  }

  // The scene's own states put back exactly what was there, also around a restore().
  const c = await setting(), state = c.scene.saveState();
  c.scene.add(c.label);
  c.shape.saveState();
  c.scene.remove(c.label);
  c.shape.restore();
  assert.equal(paths(c.scene), 3);
  c.scene.restoreState(state);
  assert.deepEqual([paths(c.scene), c.shape.submobjects], [2, [c.label]]);
  await c.scene.play(new Restore(c.shape));
  assert.equal(paths(c.scene), 3);
});

test("a group that is out is judged by its members when a state is saved (#552)", async () => {
  for (const [, back] of backs) {
    const scene: any = new Scene({ fps: 4 }), a = box(-1), b = box(1), inside = new VGroup(a, b), crate = box(0, 4).add(inside);
    scene.add(crate);
    // The group is out, and its members are drawn on their own: they are seen.
    scene.remove(inside);
    scene.add(a, b);
    crate.saveState();
    await back(scene, crate);
    assert.equal(seen(scene), 3, "not drawn twice");
    scene.remove(a, b);
    assert.equal(seen(scene), 1);
    await back(scene, crate);
    assert.equal(seen(scene), 3, "the members were seen");
    // Only one of them is out.
    scene.remove(crate.submobjects[0].submobjects[0]);
    crate.saveState();
    scene.add(crate.submobjects[0].submobjects[0]);
    assert.equal(seen(scene), 3);
    await back(scene, crate);
    assert.equal(seen(scene), 2, "one member was out");
    // All of the group is out.
    scene.remove(crate.submobjects[0]);
    crate.saveState();
    scene.add(crate.submobjects[0]);
    await back(scene, crate);
    assert.equal(seen(scene), 1, "the group was out");
  }
});

test("a shape in two scenes has one saved state, and each scene goes back to what it showed (#552)", () => {
  const one: any = new Scene(), two: any = new Scene(), label = box(), shape = box(0, 2).add(label);
  one.add(shape); two.add(shape);
  one.remove(label);
  shape.saveState();
  one.add(label); two.remove(label);
  shape.restore();
  assert.deepEqual([paths(one), paths(two)], [1, 2]);
});

// --- random steps against a model of the rule --------------------------------

/** What is drawn, as the rule has it: a set of shapes. A group is its members. */
class Model {
  on = new Set<any>();
  in(m: any): void {
    if (m.points.length) { if (this.on.has(m)) return; this.on.add(m); }
    m.submobjects.forEach((p: any) => this.in(p));
  }
  out(m: any): void { for (const p of m.getFamily()) this.on.delete(p); }
  /** `x` turns into `y`; `gone` are the parts of `y` that are out of it. Returns how opaque the parts are then. */
  become(m: any, target: any, gone: Set<any>, isOut: (shape: any, part: any, comes: boolean) => boolean = () => false): Map<any, number> {
    const looks = new Map<any, number>(), leaves: any[] = [];
    const visit = (x: any, y: any, shown: boolean, whole: boolean, away: boolean, asIs = false, hid = false): void => {
      const from = [...x.submobjects], to = y.submobjects, n = from.length, k = to.length;
      from.forEach((p: any, i: number) => {
        // Fewer to more: spread out. More to fewer: likewise, and some have none.
        const at = n <= k ? Math.ceil((i * k) / n) : Array.from({ length: k }, (_, j) => Math.ceil((j * n) / k)).indexOf(i);
        const q = to[at];
        if (!q) { if (away && !asIs) leaves.push(...p.getFamily()); return; }
        const out = away || gone.has(q);
        const kept = asIs || (out && (hid || (shown && (isOut(x, p, false) || (p.points.length > 0 && !this.on.has(p)))))); // out of both
        if (p.points.length && !kept) { looks.set(p, out ? 0 : 1); if (out) leaves.push(p); }
        if (!p.points.length) visit(p, q, shown, whole, out, kept, hid || (shown && isOut(x, p, !out)));
        else if (this.on.has(p)) visit(p, q, true, false, out, kept);
        else if (!shown) visit(p, q, false, false, out, kept);
        else if (!out) { this.on.add(p); visit(p, q, true, true, false, false, true); }
      });
    };
    visit(m, target, this.on.has(m), false, false);
    this.in(m);
    for (const p of leaves) this.on.delete(p); // it has faded out, so it is out (#554)
    return looks;
  }
  alone(list: any[]): void {
    const was = this.on;
    this.on = new Set();
    const visit = (m: any, kept: boolean): void => {
      if (m.points.length) {
        if (kept && !was.has(m)) return;
        kept = was.has(m);
        this.on.add(m);
      }
      m.submobjects.forEach((p: any) => visit(p, kept));
    };
    for (const m of list) visit(m, false);
  }
}

function randomRun(seed: number, steps: number): Promise<number> {
  let state = seed * 7919 + 1;
  const rnd = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((state / 2 ** 32) * n); };
  const pick = <T>(list: readonly T[]): T => list[rnd(list.length)];
  const scene: any = new Scene({ fps: 4 }), model = new Model(), names = new Map<any, string>(), log: string[] = [];
  const name = (m: any, n: string, ...parts: any[]): any => { names.set(m, n); return parts.length ? m.add(...parts) : m; };
  const [label, note, tip, a, b, x, y, z] = ["label", "note", "tip", "a", "b", "x", "y", "z"].map((n) => name(box(), n));
  const card = name(box(), "card", note), shape = name(box(), "box", label, card), line = name(box(), "line", tip), chip = name(box(), "chip", name(box(), "dot"));
  const inside = new VGroup(a, b), crate = name(box(), "crate", inside), pair = new VGroup(x, y), mixed = new VGroup(shape, z);
  name(inside, "inside"); name(pair, "pair"); name(mixed, "mixed");
  (globalThis as any).T = () => scene.mobjects.map(tree).join(' '); (globalThis as any).N = names;
  const pool = [...names.keys()], shapes = pool.filter((m) => m.points.length);
  // Without the parts that a Transform adds to one of two families that differ: `m.animate` was built before a part of `m` was replaced.
  const text = (list: Iterable<any>): string => [...list].filter((m) => names.has(m) || !m.points.length).map((m) => names.get(m) ?? `(${text(m.submobjects)})`).sort().join(" ");
  const tree = (m: any): string => `${names.get(m) ?? ""}${m.submobjects.length ? `(${m.submobjects.map((p: any) => (restOf(scene).out(m)?.has(p) ? "no " : "") + tree(p)).join(" ")})` : ""}`;
  const check = (what: string): void => { log.push(`${what}  =>  ${scene.mobjects.map(tree).join(" ")}`); assert.equal(text(drawn(scene)), text(model.on), `seed ${seed}:\n${log.join("\n")}`); once(); };
  /** Nothing is drawn twice (#540), unless a mobject was in something twice. */
  let double = false;
  const groups: any[] = [...pool]; // and the new groups of this step: a part can be replaced before one comes in
  const once = (): void => { const all = scene.mobjects.flatMap((m: any) => shownFamily(scene, m)); double ||= groups.some(twice) || scene.mobjects.some(twice); groups.length = pool.length; if (double) return; assert.equal(all.length, new Set(all).size, `seed ${seed}, twice:\n${log.join("\n")}`); };
  const some = (): any[] => [...new Set(Array.from({ length: 1 + rnd(3) }, () => pick(pool)))];
  const sameKind = (m: any, n: any): boolean => m.submobjects.length === n.submobjects.length && !!m.points.length === !!n.points.length && m.submobjects.every((p: any, i: number) => sameKind(p, n.submobjects[i]));
  /** Two that have nothing to do with each other. The first is drawn once or not at all, and no part of it is drawn anywhere else. */
  const twoApart = (): [any, any] | null => {
    const from = pick(shapes), to = pick(shapes), all = new Set(from.getFamily());
    if (from === to || !sameKind(from, to) || to.getFamily().some((m: any) => all.has(m))) return null;
    if (pool.some((m) => m.getFamily().includes(from) && to.getFamily().includes(m))) return null;
    if (pool.some((m) => m.getFamily().includes(to) && from.getFamily().includes(m))) return null;
    if (from.getFamily().some((m: any) => m !== from && scene.mobjects.includes(m))) return null;
    if (from.getFamily().some((m: any) => [...restOf(scene).out(m) ?? []].some((p) => p.getFamily().some((q: any) => model.on.has(q))))) return null;
    if (!model.on.has(from) && from.getFamily().some((m: any) => model.on.has(m))) return null;
    const every = scene.mobjects.flatMap((m: any) => shownFamily(scene, m));
    return every.length === new Set(every).size ? [from, to] : null;
  };
  /** An animation, and what the rule says of it. No replacement after something that may bring in a part of it a second time. */
  /** Something for `m` to turn into, with parts of its own. */
  const other = (m: any, most: number): any => {
    if (!m.points.length) return new VGroup(...m.submobjects.map((p: any) => other(p, most)));
    const parts: any[] = m.submobjects.map((p: any) => other(p, most)), t = box(1);
    if (parts.every((p) => p.points.length)) {
      if (parts.length && !rnd(3)) parts.splice(rnd(parts.length), 1);
      else if (most && !rnd(3)) parts.push(box(1).add(box(1)));
    }
    return parts.length ? t.add(...parts) : t;
  };
  /** By shape with a saved state: the parts of the state that it did not show then. */
  const kept = new Map<any, Set<any>>();
  const keep = (m: any): void => {
    m.saveState();
    const gone = new Set<any>();
    // Of a shape that is away nothing is out: it will come in whole. But a shape in it can be there.
    const walk = (x: any, y: any, there: boolean, away: boolean): void => x.submobjects.forEach((p: any, i: number) => {
      const out = away || (there && p.points.length > 0 && !model.on.has(p));
      if (out) gone.add(y.submobjects[i]);
      walk(p, y.submobjects[i], p.points.length ? model.on.has(p) : there, out);
    });
    walk(m, m.savedState, model.on.has(m), false);
    kept.set(m, gone);
  };
  /** Which parts of `m` are out now. A group that is drawn somewhere else is not when it `comes`, as the target has it: its members are what they are there. */
  const outOf = (m: any): ((x: any, p: any, comes: boolean) => boolean) => {
    const there = new Set(scene.getMobjectFamilyMembers()), out = new Map(m.getFamily().map((x: any) => [x, new Set(there.has(x) ? restOf(scene).out(x) : [])])) as Map<any, Set<any>>;
    return (x, p, comes) => !!out.get(x)?.has(p) && !(comes && !p.points.length && there.has(p));
  };
  /** Whether a mobject is in `m` twice. What of its places the target draws is not defined then. */
  const twice = (m: any): boolean => { const each = (x: any): any[] => [x, ...x.submobjects.flatMap(each)], list = each(m); return list.length > new Set(list).size; };
  const back = (m: any): { a: any; how: string } => (rnd(2) ? { a: new Restore(m), how: "Restore" } : { a: m.animate.restore().build(), how: "animate.restore" });
  const turn = (m: any, t: any): { a: any; how: string } => {
    switch (rnd(4)) {
      case 0: return { a: new Transform(m, t), how: "Transform" };
      case 1: return { a: m.animate.become(t).build(), how: "become" };
      case 2: m.target = t; return { a: new MoveToTarget(m), how: "MoveToTarget" };
      default: return { a: new Transform(m, t.copy()), how: "Transform to a copy" };
    }
  };
  const elsewhere = (): boolean => pool.some((m) => [...restOf(scene).out(m) ?? []].some((p) => p.getFamily().some((q: any) => model.on.has(q))));
  const anim = (before: Array<{ what: string }> = []): { a: any; then: () => void; what: string } => {
    const m = rnd(2) ? pick(pool) : new Group(...some()), it = names.get(m) ?? `Group(${text(m.submobjects)})`, two = before.every((p) => p.what.startsWith("FadeOut")) ? twoApart() : null;
    groups.push(m);
    switch (rnd(two ? 8 : 7)) {
      case 0: return { a: new FadeIn(m), then: () => model.in(m), what: `FadeIn ${it}` };
      case 1: case 2: return { a: new FadeOut(m), then: () => model.out(m), what: `FadeOut ${it}` };
      case 3: return { a: new Indicate(m), then: () => model.in(m), what: `Indicate ${it}` };
      case 4: return { a: m.animate.shift([0.1, 0, 0]).build(), then: () => model.in(m), what: `move ${it}` };
      case 5: case 6: {
        const x = pick(shapes);
        if (kept.has(x) && sameKind(x, x.savedState) && !twice(x) && rnd(2)) {
          const t = x.savedState, gone = kept.get(x)!, { a, how } = back(x);
          // In a Succession it is known only when its turn comes: what is out then is seen just before the scene changes for it.
          let isOut: ReturnType<typeof outOf> | undefined;
          const becomes = a._becomes.bind(a);
          a._becomes = () => { isOut = outOf(x); return becomes(); };
          return { a, then: () => model.become(x, t, gone, isOut), what: `${how} of ${names.get(x)}` };
        }
        const t = other(x, 0), { a, how } = turn(x, t);
        return { a, then: () => model.become(x, t, new Set()), what: `${how} of ${names.get(x)} to ${tree(t)}` };
      }
      default: return { a: new ReplacementTransform(...two!), then: () => { model.out(two![0]); model.in(two![1]); }, what: `replace ${two!.map((n) => names.get(n)).join(" by ")} in a play` };
    }
  };
  let saved: { state: any; on: Set<any> } | null = null;

  const step = async (): Promise<void> => {
    const list = some(), all = list.map((m) => names.get(m)).join(", ");
    switch (rnd(21)) {
      case 0: case 1: scene.add(...list); list.forEach((m) => model.in(m)); return check(`add ${all}`);
      case 2: case 3: scene.remove(...list); list.forEach((m) => model.out(m)); return check(`remove ${all}`);
      case 4: { const g = new Group(...list); groups.push(g); scene.add(g); model.in(g); return check(`add Group(${all})`); }
      case 5: scene.bringToFront(...list); list.forEach((m) => model.in(m)); return check(`front ${all}`);
      case 6: scene.bringToBack(...list); list.forEach((m) => model.in(m)); return check(`back ${all}`);
      case 7: scene.addForegroundMobject(...list); list.forEach((m) => model.in(m)); check(`foreground ${all}`); scene.removeForegroundMobject(...list); return;
      case 8: if (rnd(4) || elsewhere()) return; scene.removeAllExcept(...list); model.alone(list); return check(`alone ${all}`);
      case 9: case 10: { const { a: one, then, what } = anim(); await scene.play(one, { runTime: 0.25 }); then(); return check(what); }
      case 11: {
        const two = twoApart();
        if (!two || !model.on.has(two[0])) return;
        scene.replace(...two); model.out(two[0]); model.in(two[1]);
        return check(`replace ${two.map((m) => names.get(m)).join(" by ")}`);
      }
      case 12: {
        if (saved && rnd(2)) { scene.restoreState(saved.state); model.on = new Set(saved.on); return check("restoreState"); }
        saved = { state: scene.saveState(), on: new Set(model.on) };
        const m = pick([shape, card, line]), part = pick(m.submobjects as any[]);
        if (!part || model.on.has(part) || part.submobjects.length) return;
        m.remove(part);
        check(`${names.get(m)}.remove(${names.get(part)})`);
        if (!rnd(3)) return;
        const way = pick(["add", "addToBack", "insert"]);
        if (way === "insert") m.insert(0, part); else m[way](part);
        if (model.on.has(m)) model.in(part);
        saved = null;
        return check(`${names.get(m)}.${way}(${names.get(part)})`);
      }
      case 13: case 14: { // a target that is in the scene, with some of its parts out
        const m = pick(shapes);
        if (twice(m)) return;
        const t = other(m, 1), gone = new Set<any>(t.getFamily().filter((p: any) => p !== t && !rnd(3)));
        scene.add(t);
        for (const p of gone) scene.remove(p);
        for (const p of [...gone]) for (const q of p.getFamily()) gone.add(q);
        const is = tree(t), { a: one, how } = turn(m, t);
        const had = new Set(m.getFamily());
        const looks = model.become(m, t, gone, outOf(m));
        await scene.play(one, { runTime: 0.25 });
        // What the target has more: a part that was made for it.
        const now = new Set(drawn(scene));
        const made = (x: any, shown: boolean): void => x.submobjects.forEach((p: any) => {
          if (!p.points.length) { made(p, shown); return; }
          if (!had.has(p) && shown && now.has(p)) model.on.add(p);
          made(p, model.on.has(p));
        });
        made(m, true);
        for (const [p] of looks) assert.equal(p.fillOpacity, 1, `seed ${seed}:\n${log.join("\n")}\n${how} of ${names.get(m)} to ${is}: ${names.get(p) ?? "?"}`);
        scene.remove(t);
        return check(`${how} of ${names.get(m)} to ${is}`);
      }
      case 15: { // a copy that an animation shows
        const m = pick(shapes), each = (x: any): any[] => [x, ...x.submobjects.flatMap(each)];
        if (elsewhere() || each(m).length > new Set(each(m)).size) return;
        const copies = new Broadcast(m, { nMobjects: 1 }), like = new Model();
        addAnimated(scene, [copies]);
        like.on = new Set(model.on); like.in(m);
        const n = copies.broadcastCopies[0].getFamily().filter((p: any) => p.points.length).length;
        assert.equal(n, m.getFamily().filter((p: any) => like.on.has(p)).length, `seed ${seed}:\n${log.join("\n")}\na copy of ${names.get(m)}`);
        return;
      }
      case 16: case 17: { const m = pick(shapes); keep(m); return check(`${names.get(m)}.saveState()`); }
      case 18: { // restore() makes new parts, so the scene goes back after it
        const m = [...kept.keys()].filter((x) => model.on.has(x) && sameKind(x, x.savedState))[0], each = (x: any): any[] => [x, ...x.submobjects.flatMap(each)];
        if (!m || elsewhere() || pool.some((p) => p !== m && p.getFamily().includes(m) && p.points.length) || scene.mobjects.filter((p: any) => p.getFamily().includes(m)).length !== 1) return;
        if (each(m).length !== new Set(each(m)).size) return;
        const state = scene.saveState(), gone = kept.get(m)!, before = shownFamily(scene, m).length;
        const shows = (y: any): boolean[] => y.submobjects.flatMap((q: any) => [!gone.has(q), ...shows(q)]), wants = shows(m.savedState);
        m.restore();
        const now = new Set(shownFamily(scene, m)), is = each(m).slice(1);
        is.forEach((p, i) => { if (p.points.length) assert.equal(now.has(p), wants[i], `seed ${seed}:\n${log.join("\n")}\nrestore() of ${names.get(m)}, part ${i}`); });
        scene.restoreState(state);
        assert.equal(shownFamily(scene, m).length, before);
        return check(`${names.get(m)}.restore(), and back`);
      }
      default: { // time that goes forward and back
        const parts: Array<ReturnType<typeof anim>> = [];
        for (let i = 0; i < 3; i++) parts.push(anim(parts));
        const together = new Succession(parts.map((p) => p.a)) as any, before = text(drawn(scene));
        const what = `Succession ${parts.map((p) => p.what).join(", ")}`, at = new Map<number, string>();
        addAnimated(scene, [together]); together._enterScene(scene); together.begin(); enterScene(scene, together);
        const see = (t: number): string => { together.interpolate(t); return text(drawn(scene)); };
        const times = [0.1, 0.2, 0.4, 0.6, 0.8, 0.95];
        for (const t of times) at.set(t, see(t));
        for (let i = 0; i < 6; i++) { const t = pick(times); assert.equal(see(t), at.get(t), `seed ${seed}:\n${log.join("\n")}\n${what} at ${t}, before it ${before}`); }
        together.interpolate(1); together.finish(); leaveScene(scene, together);
        parts.forEach((p) => p.then());
        return check(what);
      }
    }
  };
  return (async () => { for (let i = 0; i < steps; i++) await step(); return log.length; })();
}

test("random steps draw what the rule says", async () => {
  let n = 0;
  const runs = Number(process.env.RUNS ?? 1000);
  for (let seed = 60738; seed <= runs; seed++) {
    n += await randomRun(seed, 40);
    await new Promise((r) => setImmediate(r)); // lets go of what only a WeakRef holds
  }
  assert.ok(n > runs * 20, `${n} steps`);
});
(globalThis as any).D = (f: string, a: any[]) => { const N = (globalThis as any).N, n = (m: any): any => m?.submobjects ? N.get(m) ?? "(" + m.submobjects.map(n) + ")" : Array.isArray(m) ? "[" + m.map(n) + "]" : typeof m === "string" ? m : ""; const e = String(new Error().stack).split("\n")[3]?.trim().split(" ")[1]; console.log("   ", f, a.map(n).join(" | "), " <", e, " now", (globalThis as any).T()); };
