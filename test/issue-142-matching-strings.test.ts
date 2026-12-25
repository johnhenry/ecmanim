// #142: ManimGL's TransformMatchingStrings and CE's TransformAnimations.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  TransformMatchingStrings, TransformAnimations, AnimationGroup, FadeIn, Rotate, Create, Text, MathTex, initMathTex,
  Circle, Square, VGroup, Scene, Transform, FadeOut, RED, BLUE,
} from "../src/node.ts";
import { linear } from "../src/animation/rate_functions.ts";

before(() => initMathTex());

const text = (s: string) => new Text(s);
const near = (a: number[], b: number[], eps = 1e-6) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps, `${a} vs ${b}`);
/** What the animation pairs, as strings: ["ab>ab", "-c", "+d"]. */
const plan = (anim: any, a: any, b: any): string[] => {
  const chars = (owner: any) => new Map(owner.chars.submobjects.map((m: any, i: number) => [m, owner._plainText.slice(owner._charSource[i], owner._charSource[i + 1] ?? Infinity)]));
  const from = chars(a), to = chars(b);
  const read = (map: Map<any, any>, m: any): string => (map.get(m) ?? m.submobjects.map((s: any) => map.get(s)).join("")) as string;
  return anim.animations.map((x: any) => {
    if (x.constructor === Transform) return `${read(from, x.mobject)}>${read(to, x.target)}`;
    return x.introducer ? `+${read(to, x.mobject)}` : `-${read(from, x.mobject)}`;
  });
};
const match = (s: string, t: string, config = {}) => {
  const a = text(s), b = text(t);
  return plan(new TransformMatchingStrings(a, b, config), a, b);
};

test("the longest common run first, then the rest; spaces do not count", () => {
  assert.deepEqual(match("hello world", "world hello"), ["hello>hello", "world>world"]);
  assert.deepEqual(match("abcd", "xbcdy"), ["bcd>bcd", "-a", "+x", "+y"]);
  assert.deepEqual(match("a b", "ab"), ["ab>ab"]);
  assert.deepEqual(match("aab", "ba"), ["a>a", "b>b", "-a"]);
  assert.deepEqual(match("abc", "xyz"), ["-a", "-b", "-c", "+x", "+y", "+z"]);
});

test("ManimGL's example: every letter of \"the morse code\" moves to \"here come dots\"", () => {
  const steps = match("the morse code", "here come dots");
  assert.equal(steps.filter((s) => /^[-+]/.test(s)).length, 0, String(steps));
  assert.equal(steps.join("").replace(/[^>]/g, "").length, steps.length);
  for (const s of steps) { const [a, b] = s.split(">"); assert.equal(a, b); }
});

test("keyMap and matchedKeys come first, occurrence by occurrence", () => {
  assert.deepEqual(match("ab ab", "ab cd", { keyMap: { ab: "cd" } }), ["ab>cd", "ab>ab"]);
  assert.deepEqual(match("one two", "two one one", { matchedKeys: ["one"] }), ["one>one", "two>two", "+o", "+n", "+e"]);
  assert.deepEqual(match("ab", "ab", { keyMap: { q: "a", a: "q", "": "b" }, matchedKeys: ["zz"] }), ["ab>ab"], "unknown keys do nothing");
  assert.deepEqual(match("abc", "xy", { keyMap: { abc: "xy" } }), ["a>x", "b>y", "-c"], "runs of another length");
  assert.deepEqual(match("a", "xyz", { keyMap: { a: "xyz" } }), ["a>x", "+y", "+z"]);
});

test("matchedPairs pairs mobjects", () => {
  const a = text("ab"), b = text("ba");
  const anim = new TransformMatchingStrings(a, b, { matchedPairs: [[a.chars.submobjects[0], b.chars.submobjects[0]]] });
  assert.deepEqual(plan(anim, a, b), ["a>b", "b>a"].slice(0, 1).concat(["-b", "+a"]));
});

test("formulas: glyphs are compared by outline, at any size, without isolating", () => {
  const a = new MathTex("a^2 + b^2 = c^2"), b = new MathTex("c^2 = a^2 + b^2", { fontSize: 1.4 });
  const anim: any = new TransformMatchingStrings(a, b);
  assert.deepEqual(anim.animations.map((x: any) => [x.constructor.name, x.mobject.submobjects.length]), [["Transform", 5], ["Transform", 2], ["Transform", 1]]);
  // An exponent becoming a base is the same symbol.
  const up: any = new TransformMatchingStrings(new MathTex("x^y"), new MathTex("y"));
  assert.deepEqual(up.animations.map((x: any) => x.constructor.name), ["Transform", "FadeOutToPoint"]);
  // keyMap names isolated parts.
  const c = new MathTex("a", "+", "b"), d = new MathTex("a", "+", "c");
  const mapped: any = new TransformMatchingStrings(c, d, { keyMap: { a: "c" } });
  assert.equal(mapped.animations[0].mobject.submobjects[0], c.parts[0].submobjects[0]);
  assert.equal(mapped.animations[0].target.submobjects[0], d.parts[2].submobjects[0]);
});

test("a text and a formula, or plain shapes, are matched by outline", () => {
  const shapes = (...m: any[]) => new VGroup(...m);
  const anim: any = new TransformMatchingStrings(shapes(new Square(), new Circle()), shapes(new Circle({ radius: 3 }), new Square()));
  assert.deepEqual(anim.animations.map((x: any) => x.constructor.name), ["Transform", "Transform"]);
});

test("unmatched symbols go to and come from the other side's centre", async () => {
  const a = text("a").moveTo([-2, 0, 0]), b = text("b").moveTo([2, 1, 0]);
  const anim: any = new TransformMatchingStrings(a, b, { rateFunc: linear });
  anim.begin();
  near(anim.animations[1].mobject.getCenter(), [-2, 0], 1e-3);
  anim.interpolate(0.999999);
  near(anim.animations[0].mobject.getCenter(), [2, 1], 1e-3);
});

test("rateFunc is applied once, and runTime and lagRatio are the group's", () => {
  const a = text("ab"), b = text("ab").shift([4, 0, 0]);
  const anim: any = new TransformMatchingStrings(a, b, { rateFunc: (t: number) => t * t, runTime: 3 });
  assert.equal(anim.runTime, 3);
  anim.begin();
  anim.interpolate(0.5);
  near(a.getCenter(), [1, 0], 1e-6);
  const lagged: any = new TransformMatchingStrings(text("ab"), text("ba"), { runTime: 2, lagRatio: 1 });
  assert.equal(lagged.runTime, 2);
  assert.deepEqual(lagged.timings.map((t: any) => t.start), [0, 2]);
});

test("afterwards the target is in the scene and nothing else, also inside a group", async () => {
  for (const wrap of [(x: any) => x, (x: any) => new AnimationGroup([x])]) {
    const s = new Scene({ fps: 10 });
    const a = text("abc"), b = text("bcd"), before = JSON.stringify(b.getFamily().map((m: any) => [m.points, m.fillOpacity]));
    s.add(a);
    await s.play(wrap(new TransformMatchingStrings(a, b, { runTime: 0.3 })));
    assert.deepEqual(s.mobjects, [b]);
    assert.equal(JSON.stringify(b.getFamily().map((m: any) => [m.points, m.fillOpacity])), before);
    await s.play(new TransformMatchingStrings(b, new Circle(), { runTime: 0.2 }));
    assert.equal(s.mobjects.length, 1);
    assert.ok(s.mobjects[0] instanceof Circle);
  }
});

test("empty texts, and long ones in reasonable time", async () => {
  const s = new Scene({ fps: 10 });
  const a = text(""), b = text("x");
  s.add(a);
  await s.play(new TransformMatchingStrings(a, b, { runTime: 0.2 }));
  assert.deepEqual(s.mobjects, [b]);
  const words = "the quick brown fox jumps over the lazy dog ".repeat(20);
  const [long, other] = [text(words), text([...words].reverse().join(""))];
  const from = performance.now();
  new TransformMatchingStrings(long, other);
  assert.ok(performance.now() - from < 20_000, String(performance.now() - from));
});

test("the cache key knows the target and the pairing", async () => {
  const key = async (to: string, config = {}, color = RED) => {
    const s = new Scene({ fps: 10 });
    const a = text("ab ab");
    s.add(a);
    await s.play(new TransformMatchingStrings(a, new Text(to, { color }), { runTime: 0.1, ...config }));
    return s.playRecords[0].hash;
  };
  const keys = [await key("ab cd"), await key("ab cd", { keyMap: { ab: "cd" } }), await key("cd ab"), await key("ab cd", {}, BLUE)];
  assert.equal(new Set(keys).size, 4);
  assert.equal(await key("ab cd"), keys[0]);
});

// --- TransformAnimations --------------------------------------------------------------

/** Moves a mobject by `by`, evenly over time. */
const move = (m: any, by: number[], runTime = 1) => new Transform(m, m.copy().shift(by), { rateFunc: linear, runTime });

test("TransformAnimations: the first animation's picture turns into the second's", () => {
  const a = new Square({ color: RED }).moveTo([-2, 0, 0]), b = new Circle({ color: BLUE }).moveTo([2, 0, 0]);
  const before = JSON.stringify(b.points);
  const anim = new TransformAnimations(move(a, [0, 2, 0], 3), move(b, [0, -2, 0]), { rateFunc: linear });
  assert.equal(anim.runTime, 3, "the longer one");
  anim.begin();
  for (const t of [0, 0.25, 0.5, 0.75]) {
    anim.interpolate(t);
    // (1 - t) of the first at height 2t, t of the second at height -2t
    near(a.getCenter(), [4 * t - 2, (1 - t) * 2 * t - t * 2 * t], 1e-3);
  }
  anim.finish();
  near(a.getCenter(), [2, -2]);
  assert.ok(a.points.every((p) => Math.abs(Math.hypot(p[0] - 2, p[1] + 2) - 1) < 0.2), "a circle by now");
  assert.equal(a.strokeColor.toHex(), new Circle({ color: BLUE }).strokeColor.toHex());
  assert.equal(JSON.stringify(b.points), before, "the second mobject is not touched");
});

test("TransformAnimations: by default the change is in the middle fifth", () => {
  const a = new Square(), b = new Square().moveTo([4, 0, 0]);
  const anim = new TransformAnimations(new Rotate(a, Math.PI), new Rotate(b, -Math.PI));
  anim.begin();
  const x = (t: number) => { anim.interpolate(t); return a.getCenter()[0]; };
  assert.ok(Math.abs(x(0.39)) < 1e-6 && Math.abs(x(0.61) - 4) < 1e-6);
  assert.ok(Math.abs(x(0.5) - 2) < 1e-6);
});

test("TransformAnimations in a scene: .animate, Create, groups and what stays", async () => {
  const s = new Scene({ fps: 10 });
  const a = new VGroup(new Square(), new Square().shift([3, 0, 0])), b = new VGroup(new Circle(), new Circle().shift([3, 0, 0]));
  s.add(a);
  await s.play(new TransformAnimations(a.animate.shift([0, 1, 0]), b.animate.scale(2), { runTime: 0.4 }));
  assert.deepEqual(s.mobjects, [a]);
  const end = b.copy().scale(2);
  a.submobjects.forEach((m, i) => near(m.getCenter(), end.submobjects[i].getCenter(), 1e-3));
  const c = new Circle();
  const anim = new TransformAnimations(new Create(c, { rateFunc: linear }), new Create(new Square(), { rateFunc: linear }), { rateFunc: linear, runTime: 0.4 });
  anim.begin();
  anim.interpolate(0.5);
  assert.ok(Math.abs(c.strokeEnd - 0.5) < 1e-6);
  await s.play(new TransformAnimations(new Create(c), new Create(new Square()), { runTime: 0.4 }));
  assert.deepEqual(s.mobjects, [a, c], "Create adds its mobject");
  assert.equal(c.strokeEnd, 1);
  await s.play(new TransformAnimations(move(c, [1, 0, 0]), new FadeOut(new Square()), { runTime: 0.2 }));
  assert.deepEqual(s.mobjects, [a], "a second animation that removes, removes");
});

test("TransformAnimations refuses groups; its cache key knows both animations", async () => {
  assert.throws(() => new TransformAnimations(new AnimationGroup([new FadeIn(new Circle())]), new FadeIn(new Circle())), /one mobject each/);
  assert.throws(() => new TransformAnimations(new Circle() as any, new FadeIn(new Circle())), TypeError);
  const key = async (by: number[]) => {
    const s = new Scene({ fps: 10 });
    const a = new Square();
    s.add(a);
    await s.play(new TransformAnimations(new Rotate(a, 1), move(new Circle(), by), { runTime: 0.2 }));
    return s.playRecords[0].hash;
  };
  const k = await key([1, 0, 0]);
  assert.equal(await key([1, 0, 0]), k);
  assert.notEqual(await key([2, 0, 0]), k);
});
