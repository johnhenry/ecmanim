// #541, #542: when a part is out of its shape, and what brings it back. The rule is in src/core/drawn_parts.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { addAnimated, enterScene, leaveScene, restOf } from "../src/animation/hand_over.ts";
import { Player } from "../src/player.ts";
import {
  Arrow, Broadcast, FadeIn, FadeOut, FlashyFadeIn, Group, Indicate, ReplacementTransform, Scene, Square, Succession, TransformFromCopy, Triangle, VGroup,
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

// --- random steps against a model of the rule --------------------------------

/** What is drawn, as the rule has it: a set of shapes. A group is its members. */
class Model {
  on = new Set<any>();
  in(m: any): void {
    if (m.points.length) { if (this.on.has(m)) return; this.on.add(m); }
    m.submobjects.forEach((p: any) => this.in(p));
  }
  out(m: any): void { for (const p of m.getFamily()) this.on.delete(p); }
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
  const pool = [...names.keys()], shapes = pool.filter((m) => m.points.length);
  // Without the parts that a Transform adds to one of two families that differ: `m.animate` was built before a part of `m` was replaced.
  const text = (list: Iterable<any>): string => [...list].filter((m) => names.has(m) || !m.points.length).map((m) => names.get(m) ?? `(${text(m.submobjects)})`).sort().join(" ");
  const tree = (m: any): string => `${names.get(m) ?? ""}${m.submobjects.length ? `(${m.submobjects.map((p: any) => (restOf(scene).out(m)?.has(p) ? "no " : "") + tree(p)).join(" ")})` : ""}`;
  const check = (what: string): void => { log.push(`${what}  =>  ${scene.mobjects.map(tree).join(" ")}`); assert.equal(text(drawn(scene)), text(model.on), `seed ${seed}:\n${log.join("\n")}`); };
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
    return paths(scene) === drawn(scene).length ? [from, to] : null;
  };
  /** An animation, and what the rule says of it. No replacement after something that may bring in a part of it a second time. */
  const anim = (before: Array<{ what: string }> = []): { a: any; then: () => void; what: string } => {
    const m = rnd(2) ? pick(pool) : new Group(...some()), it = names.get(m) ?? `Group(${text(m.submobjects)})`, two = before.every((p) => p.what.startsWith("FadeOut")) ? twoApart() : null;
    switch (rnd(two ? 6 : 5)) {
      case 0: return { a: new FadeIn(m), then: () => model.in(m), what: `FadeIn ${it}` };
      case 1: case 2: return { a: new FadeOut(m), then: () => model.out(m), what: `FadeOut ${it}` };
      case 3: return { a: new Indicate(m), then: () => model.in(m), what: `Indicate ${it}` };
      case 4: return { a: m.animate.shift([0.1, 0, 0]).build(), then: () => model.in(m), what: `move ${it}` };
      default: return { a: new ReplacementTransform(...two!), then: () => { model.out(two![0]); model.in(two![1]); }, what: `replace ${two!.map((n) => names.get(n)).join(" by ")} in a play` };
    }
  };
  let saved: { state: any; on: Set<any> } | null = null;

  const step = async (): Promise<void> => {
    const list = some(), all = list.map((m) => names.get(m)).join(", ");
    switch (rnd(14)) {
      case 0: case 1: scene.add(...list); list.forEach((m) => model.in(m)); return check(`add ${all}`);
      case 2: case 3: scene.remove(...list); list.forEach((m) => model.out(m)); return check(`remove ${all}`);
      case 4: { const g = new Group(...list); scene.add(g); model.in(g); return check(`add Group(${all})`); }
      case 5: scene.bringToFront(...list); list.forEach((m) => model.in(m)); return check(`front ${all}`);
      case 6: scene.bringToBack(...list); list.forEach((m) => model.in(m)); return check(`back ${all}`);
      case 7: scene.addForegroundMobject(...list); list.forEach((m) => model.in(m)); check(`foreground ${all}`); scene.removeForegroundMobject(...list); return;
      case 8: if (rnd(4) || pool.some((m) => [...restOf(scene).out(m) ?? []].some((p) => p.getFamily().some((q: any) => model.on.has(q))))) return; scene.removeAllExcept(...list); model.alone(list); return check(`alone ${all}`);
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
        m.add(part); if (model.on.has(m)) model.in(part);
        saved = null;
        return check(`${names.get(m)}.add(${names.get(part)})`);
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
  for (let seed = 1; seed <= runs; seed++) n += await randomRun(seed, 40);
  assert.ok(n > runs * 20, `${n} steps`);
});
