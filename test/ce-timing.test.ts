// The timing of Manim CE 0.22.1 for animations that go over the members of a
// group (#320, #144) and for text letter by letter (#324). CE's side is worked
// out from its source: Animation.get_sub_alpha and ShowIncreasingSubsets.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";
import { doubleSmooth, linear, smooth, thereAndBack } from "../src/animation/rate_functions.ts";

before(async () => { await E.loadVectorFont(); });

const row = (n = 3) => new E.VGroup(...Array.from({ length: n }, (_, i) => new E.Square({ fillOpacity: 1 }).shift([3 * i, 0, 0])));
const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** CE's get_sub_alpha. */
const ce = (f: (t: number) => number, t: number, i: number, n: number, lag: number, back = false) => {
  const own = clamp(t * ((n - 1) * lag + 1) - i * lag);
  return back ? f(1 - own) : f(own);
};
const near = (got: number[], want: number[], what: string) => {
  assert.equal(got.length, want.length, what);
  got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-9, `${what}: ${got} instead of ${want}`));
};
const TIMES = [0, 0.1, 0.25, 0.5, 0.8, 1], square = (t: number) => t * t;
/** `read` of each member at each of TIMES. */
function check(what: string, make: (g: any) => any, read: (m: any, i: number) => number, want: (t: number, i: number) => number, members = (g: any) => g.submobjects) {
  const g = row(), anim = make(g);
  anim.begin();
  for (const t of TIMES) {
    anim.interpolate(t);
    near(members(anim.mobject).map(read), [0, 1, 2].map((i) => want(t, i)), `${what} at ${t}`);
  }
}

test("Create eases each member by itself (#320)", () => {
  const g = row(), anim = new E.Create(g);
  anim.begin();
  anim.interpolate(0.25);
  near(g.submobjects.map((m: any) => m.strokeEnd), [smooth(0.75), 0, 0], "the example of the issue");
  for (const f of [linear, smooth, square]) for (const lagRatio of [0.2, 1]) {
    check(`Create ${lagRatio}`, (m) => new E.Create(m, { rateFunc: f, lagRatio }), (m) => m.strokeEnd, (t, i) => ce(f, t, i, 3, lagRatio));
  }
});

test("Uncreate starts with the first member (#320), Unwrite with the last unless reverse is false", () => {
  const g = row(), anim = new E.Uncreate(g, { rateFunc: linear });
  anim.begin();
  anim.interpolate(0.25);
  near(g.submobjects.map((m: any) => m.strokeEnd), [0.25, 1, 1], "the example of the issue");
  for (const f of [linear, smooth, square]) {
    check("Uncreate", (m) => new E.Uncreate(m, { rateFunc: f }), (m) => m.strokeEnd, (t, i) => ce(f, t, i, 3, 1, true));
    check("Unwrite", (m) => new E.Unwrite(m, { rateFunc: f, lagRatio: 0.5 }), (m) => m.strokeEnd, (t, i) => ce(f, t, 2 - i, 3, 0.5, true));
    check("Unwrite, first to last", (m) => new E.Unwrite(m, { rateFunc: f, lagRatio: 0.5, reverse: false }), (m) => m.strokeEnd, (t, i) => ce(f, t, i, 3, 0.5, true));
  }
});

test("a lagRatio staggers Transform and what is like it (#144)", () => {
  const lagRatio = 0.5, up = [0, 4, 0], height = (m: any) => m.getCenter()[1];
  const moves: Record<string, (g: any, o: any) => any> = {
    Transform: (g, o) => new E.Transform(g, g.copy().shift(up), o),
    ReplacementTransform: (g, o) => new E.ReplacementTransform(g, g.copy().shift(up), o),
    "Transform with matchStarts": (g, o) => new E.Transform(g, g.copy().shift(up), { ...o, matchStarts: true }),
    ".animate": (g, o) => g.animate(o).shift(up).build(),
    ApplyMethod: (g, o) => Object.assign(new E.ApplyMethod(g, "shift", up), o),
    "FadeOut with a shift": (g, o) => new E.FadeOut(g, { ...o, shift: up }),
    Homotopy: (g, o) => new E.Homotopy((x: number, y: number, z: number, t: number) => [x, y + 4 * t, z], g, o),
  };
  for (const [name, make] of Object.entries(moves)) {
    for (const f of [linear, smooth, thereAndBack]) check(name, (g) => make(g, { rateFunc: f, lagRatio }), height, (t, i) => 4 * ce(f, t, i, 3, lagRatio));
    // Without a lagRatio all go together, as before.
    check(name, (g) => make(g, { rateFunc: smooth }), height, (t) => 4 * smooth(t));
  }
  const o = { rateFunc: smooth, lagRatio }, a = (t: number, i: number) => ce(smooth, t, i, 3, lagRatio);
  check("FadeOut", (g) => new E.FadeOut(g, o), (m) => m.fillOpacity, (t, i) => 1 - a(t, i));
  check("FadeToColor", (g) => new E.FadeToColor(g, "#000000", o), (m) => m.fillColor.r / new E.Square({ fillOpacity: 1 }).fillColor.r, (t, i) => 1 - a(t, i));
  check("GrowFromPoint", (g) => new E.GrowFromPoint(g, [0, 0, 0], o), (m) => m.getWidth(), (t, i) => 2 * a(t, i));
  check("ShrinkToCenter", (g) => new E.ShrinkToCenter(g, o), (m) => m.getWidth(), (t, i) => 2 * (1 - a(t, i)));
  check("Indicate", (g) => new E.Indicate(g, { ...o, scaleFactor: 2 }), (m) => m.getWidth(), (t, i) => 2 * (1 + a(t, i)));
  check("Rotate", (g) => new E.Rotate(g, Math.PI / 2, { ...o, aboutPoint: [0, 0, 0] }), (m) => m.getCenter()[1], (t, i) => 3 * i * Math.sin(Math.PI / 2 * a(t, i)));
  check("SpinInFromNothing", (g) => new E.SpinInFromNothing(g, { ...o, angle: Math.PI }), (m) => Math.hypot(m.points[0][0] - 3, m.points[0][1]), (t, i) => Math.hypot(3 * i - 3 + new E.Square().points[0][0], 1) * a(t, i));
  check("ShowPassingFlash", (g) => new E.ShowPassingFlash(g, { ...o, timeWidth: 0.5 }), (m) => m.strokeEnd, (t, i) => clamp(1.5 * a(t, i)));
  check("ShowPassingFlash, its tail", (g) => new E.ShowPassingFlash(g, { ...o, timeWidth: 0.5 }), (m) => m.strokeStart, (t, i) => clamp(1.5 * a(t, i) - 0.5));
  check("DrawBorderThenFill", (g) => new E.DrawBorderThenFill(g, { lagRatio }), (m) => m.fillOpacity, (t, i) => clamp(2 * ce(doubleSmooth, t, i, 3, lagRatio) - 1));
});

test("a curved path, a number and groups inside the group stagger too", () => {
  const arc = { pathArc: Math.PI, rateFunc: linear, lagRatio: 1 };
  // Half a turn from y = 0 to y = 4: at half of its own time a member is 2 to the side.
  const g = row(2), anim = new E.Transform(g, g.copy().shift([0, 4, 0]), arc);
  anim.begin();
  anim.interpolate(0.25);
  near(g.submobjects.map((m: any) => Math.abs(m.getCenter()[0])), [2, 3], "sideways");
  near(g.submobjects.map((m: any) => m.getCenter()[1]), [2, 0], "up");

  const parts = row(), nested = new E.VGroup(new E.VGroup(parts.submobjects[0]), new E.VGroup(parts.submobjects[1], parts.submobjects[2]));
  const inside = new E.Transform(nested, nested.copy().shift([0, 4, 0]), { rateFunc: linear, lagRatio: 1 });
  inside.begin();
  inside.interpolate(0.5);
  near(parts.submobjects.map((m: any) => m.getCenter()[1]), [4, 2, 0], "nested");

  const number: any = new E.VectorDecimalNumber(1), both = new E.VGroup(new E.Square(), number), to = both.copy() as any;
  to.submobjects[1].setValue(5);
  const count = new E.Transform(both, to, { rateFunc: linear, lagRatio: 0.5 });
  count.begin();
  count.interpolate(1);
  count.finish();
  assert.equal(number.value, 5);

  // Fewer and more members than the target.
  for (const [from, into] of [[row(2), row(4)], [row(4), row(2)]]) {
    const t = new E.Transform(from, into, { lagRatio: 0.5 });
    t.begin();
    t.interpolate(0.4);
    t.finish();
    const at = (m: any) => m.getFamily().filter((x: any) => x.points.length).map((x: any) => x.getCenter()[0]);
    assert.deepEqual([...new Set(at(from))].sort(), [...new Set(at(into))].sort());
  }
});

test("a cross-fade and a matching transform keep their timing", () => {
  const state = (make: (o: object) => any, o: object) => {
    const anim = make(o);
    anim.begin();
    anim.interpolate(0.4);
    return anim.getMobjectsToIntroduce().concat(anim.getMobjectsToRemove()).flatMap((m: any) => m.getFamily()).map((m: any) => [m.points, m.fillOpacity, m.strokeOpacity]);
  };
  const fade = (o: object) => new E.FadeTransform(row(), row(2), o);
  assert.deepEqual(state(fade, { lagRatio: 0.5 }), state(fade, {}));
});

test("text letter by letter counts as Manim CE does (#324)", async () => {
  const shown = async (Class: any, config: object) => {
    const text: any = new E.Text("abcdefgh"), seen: number[] = [], scene: any = new E.Scene({ fps: 4 });
    scene.frameHandler = Object.assign(async () => { seen.push(text.submobjects.filter((g: any) => g.opacity * g.fillOpacity > 0).length); }, {});
    await scene.play(new Class(text, ...(Class.name.endsWith("Cursor") ? [undefined] : []), { runTime: 1, ...config }));
    return seen;
  };
  const f = [0.25, 0.5, 0.75, 1];
  for (const [Add, Remove] of [[E.AddTextLetterByLetter, E.RemoveTextLetterByLetter], [E.TypeWithCursor, E.UntypeWithCursor]] as any[]) {
    assert.deepEqual(await shown(Remove, { rateFunc: square }), [8, 6, 4, 0], "the example of the issue");
    assert.deepEqual(await shown(Remove, {}), [6, 4, 2, 0], "linear by default");
    assert.deepEqual(await shown(Add, {}), [2, 4, 6, 8]);
    assert.deepEqual(await shown(Add, { rateFunc: square }), f.map((t) => Math.ceil(t * t * 8)));
    assert.deepEqual(await shown(Add, { rateFunc: square, intFunc: Math.floor }), f.map((t) => Math.floor(t * t * 8)));
  }
  // Rounding: 0.7 of ten letters are seven, although 0.7 * 10 can come out a little above.
  const ten: any = new E.Text("abcdefghij"), anim = new E.AddTextLetterByLetter(ten);
  anim.begin();
  for (let k = 0; k <= 10; k++) {
    anim.interpolate(k / 10);
    assert.equal(ten.submobjects.filter((g: any) => g.opacity * g.fillOpacity > 0).length, k);
  }
});

test("setRateFunc() and getRateFunc() still go with a count that runs backwards", () => {
  const anim = new E.RemoveTextLetterByLetter(new E.Text("ab"), { rateFunc: square });
  assert.equal(anim.getRateFunc(), square);
  assert.equal(anim.rateFunc(0.5), 0.75);
  assert.equal(anim.setRateFunc(linear).rateFunc(0.25), 0.75);
  assert.equal(new E.Uncreate(new E.Square(), { rateFunc: square }).rateFunc(0.5), 0.25);
});
