// #275: two scenes that draw different frames must not share a partial-movie
// key, or a cached segment of the first is replayed for the second.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as M from "../src/node.ts";
import { pathAlongArc } from "../src/core/math/paths.ts";
import { linear } from "../src/animation/rate_functions.ts";

const { Scene, Circle, Square, Line, VGroup, RasterText, ImageMobject, AnimationGroup, Succession, Create, FadeIn, FadeOut, Transform } = M as any;

const steps = (n: number) => (t: number) => Math.min(1, Math.floor(t * n) / n);
const power = (k: number) => (t: number) => t ** k;

/** The key of the last segment of a scene. */
async function run(build: (s: any) => Promise<any>): Promise<string> {
  const s = new Scene({ fps: 5 });
  s.frameHandler = async () => {};
  await build(s);
  return s.playRecords.at(-1).hash;
}

/** Every variant has a key of its own, and the same one when built again. */
async function allDiffer(variants: Record<string, (s: any) => Promise<any>>): Promise<void> {
  const seen = new Map<string, string>();
  for (const [name, build] of Object.entries(variants)) {
    const hash = await run(build);
    assert.equal(await run(build), hash, `${name} is stable`);
    assert.ok(!seen.has(hash), `"${seen.get(hash)}" and "${name}" share a key`);
    seen.set(hash, name);
  }
}

// --- what is on screen --------------------------------------------------------

const looks: Record<string, () => any> = {
  "circle": () => new Circle({ fillOpacity: 0.2 }),
  "fillOpacity 0.9": () => new Circle({ fillOpacity: 0.9 }),
  "fill alpha": () => new Circle({ fillOpacity: 0.2, fillColor: "#ffffff80" }),
  "radius 2": () => new Circle({ fillOpacity: 0.2, radius: 2 }),
  "nearer": () => new Circle({ fillOpacity: 0.2 }).shift([0, 0, 1]),
  "square": () => new Square({ fillOpacity: 0.2 }),
  "turned square": () => new Square({ fillOpacity: 0.2 }).rotate(0.4),
  "gradient": () => new Circle({ fillOpacity: 0.2 }).setColorByGradient("#ff0000", "#00ff00"),
  "other gradient": () => new Circle({ fillOpacity: 0.2 }).setColorByGradient("#ff0000", "#0000ff"),
  "sheen": () => new Circle({ fillOpacity: 0.2, sheenFactor: 0.5 }),
  "blur": () => new Circle({ fillOpacity: 0.2 }).blur(4),
  "more blur": () => new Circle({ fillOpacity: 0.2 }).blur(8),
  "fixed in frame": () => new Circle({ fillOpacity: 0.2 }).fixInFrame(),
  "blend mode": () => Object.assign(new Circle({ fillOpacity: 0.2 }), { compositeOperation: "screen" }),
  "zIndex": () => new VGroup(new Circle({ fillOpacity: 0.2, zIndex: 1 }), new Square()),
  "no zIndex": () => new VGroup(new Circle({ fillOpacity: 0.2 }), new Square()),
  "raster text": () => new RasterText("a"),
  "raster text, other letter": () => new RasterText("b"),
  "raster text, other size": () => new RasterText("a", { fontSize: 2 }),
  "raster text, other font": () => new RasterText("a", { font: "serif" }),
};

for (const [where, scene] of Object.entries({
  "wait()": (m: any) => async (s: any) => { s.add(m); await s.wait(1); },
  "FadeIn": (m: any) => (s: any) => s.play(new FadeIn(m)),
  "FadeOut": (m: any) => (s: any) => { s.add(m); return s.play(new FadeOut(m)); },
  "beside a play()": (m: any) => (s: any) => { s.add(m); return s.play(new Create(new Line())); },
  "FadeIn in a group": (m: any) => (s: any) => s.play(new AnimationGroup([new Create(new Line()), new FadeIn(m)])),
})) {
  test(`${where}: a mobject that looks different has another key`, () =>
    allDiffer(Object.fromEntries(Object.entries(looks).map(([name, make]) => [name, (s: any) => scene(make())(s)]))));
}

test("FadeIn: strokeOpacity is in the key although the fade starts at 0", () => allDiffer({
  "1": (s) => s.play(new FadeIn(new Circle())),
  "0.5": (s) => s.play(new FadeIn(new Circle({ strokeOpacity: 0.5 }))),
}));

test("a particle system is in the key by its options, bursts and clock", () => {
  const hold = (config: any, change = (_p: any) => {}) => async (s: any) => { const p = new (M as any).ParticleSystem(config); change(p); s.add(p); await s.wait(1); };
  return allDiffer({
    "plain": hold({}), "seed": hold({ seed: 5 }), "rate": hold({ rate: 5 }), "ramp": hold({ colorRamp: ["#ff0000"] }),
    "clock": hold({}, (p) => p.setTime(2)), "burst": hold({}, (p) => p.burst(0, 5)),
  });
});

test("a bitmap is in the key by its content", async () => {
  const pixels = (a: number) => async (s: any) => { s.add(new ImageMobject(await (M as any).imageFromArray([[a, 255], [255, 0]]))); await s.wait(1); };
  const { createCanvas } = await import("@napi-rs/canvas");
  const png = (color: string) => async (s: any) => {
    const c = createCanvas(4, 4);
    c.getContext("2d").fillStyle = color;
    c.getContext("2d").fillRect(0, 0, 4, 4);
    s.add(new ImageMobject(await (M as any).loadImage(c.toBuffer("image/png"))));
    await s.wait(1);
  };
  await allDiffer({ "array 0": pixels(0), "array 9": pixels(9), "red file": png("red"), "blue file": png("blue") });
});

// --- what an animation does -----------------------------------------------------

const onCircle = (anim: (c: any) => any) => (s: any) => { const c = new Circle(); s.add(c); return s.play(anim(c)); };
const R: any = M;
const animations: Record<string, Record<string, (c: any) => any>> = {
  ".animate": {
    "shift 1": (c) => c.animate.shift([1, 0, 0]), "shift 2": (c) => c.animate.shift([2, 0, 0]),
    "opacity": (c) => c.animate.setFill("#ffffff", 0.5), "scale": (c) => c.animate.scale(2),
  },
  Transform: {
    "square": (c) => new Transform(c, new Square()), "moved": (c) => new Transform(c, new Square().shift([1, 0, 0])),
    "pathArc 1": (c) => new Transform(c, new Square(), { pathArc: 1 }), "pathArc 2": (c) => new Transform(c, new Square(), { pathArc: 2 }),
    "pathFunc 1": (c) => new Transform(c, new Square(), { pathFunc: pathAlongArc(1) }),
    "pathFunc 2": (c) => new Transform(c, new Square(), { pathFunc: pathAlongArc(2) }),
  },
  rateFunc: {
    "default": (c) => new FadeOut(c), "linear": (c) => new FadeOut(c, { rateFunc: linear }),
    "t^2": (c) => new FadeOut(c, { rateFunc: power(2) }), "t^3": (c) => new FadeOut(c, { rateFunc: power(3) }),
    "32 steps": (c) => new FadeOut(c, { rateFunc: steps(32) }), "64 steps": (c) => new FadeOut(c, { rateFunc: steps(64) }),
    "of a group": (c) => new AnimationGroup([new FadeOut(c)], { rateFunc: power(2) }),
    "in a group": (c) => new AnimationGroup([new FadeOut(c, { rateFunc: power(2) })]),
  },
  FadeOut: {
    "plain": (c) => new FadeOut(c), "shift": (c) => new FadeOut(c, { shift: [1, 0, 0] }), "scale": (c) => new FadeOut(c, { scale: 2 }),
  },
  Rotate: {
    "1": (c) => new R.Rotate(c, 1), "2": (c) => new R.Rotate(c, 2), "axis": (c) => new R.Rotate(c, 1, { axis: [1, 0, 0] }),
    "aboutPoint": (c) => new R.Rotate(c, 1, { aboutPoint: [1, 0, 0] }),
  },
  Rotating: {
    "angle 1": (c) => new R.Rotating(c, { angle: 1 }), "angle 2": (c) => new R.Rotating(c, { angle: 2 }),
    "axis": (c) => new R.Rotating(c, { radians: 1, axis: [1, 0, 0] }), "aboutPoint": (c) => new R.Rotating(c, { radians: 1, aboutPoint: [1, 0, 0] }),
  },
  MoveAlongPath: {
    "line": (c) => new R.MoveAlongPath(c, new Line([0, 0, 0], [1, 0, 0])), "longer": (c) => new R.MoveAlongPath(c, new Line([0, 0, 0], [2, 0, 0])),
  },
  GrowFromPoint: { "0": (c) => new R.GrowFromPoint(c, [0, 0, 0]), "1": (c) => new R.GrowFromPoint(c, [1, 0, 0]) },
  lagRatio: {
    "0": (c) => new AnimationGroup([new Create(new Line()), new FadeOut(c)], { runTime: 1 }),
    "0.5": (c) => new AnimationGroup([new Create(new Line()), new FadeOut(c)], { runTime: 1, lagRatio: 0.5 }),
  },
  "child order": {
    "a": (c) => new Succession([new R.Rotate(c, 1), new FadeOut(c)]), "b": (c) => new Succession([new FadeOut(c), new R.Rotate(c, 1)]),
  },
};
for (const [name, variants] of Object.entries(animations)) {
  test(`play(): ${name} has a key per option`, () =>
    allDiffer(Object.fromEntries(Object.entries(variants).map(([k, make]) => [k, onCircle(make)]))));
}

test("an animation class of the user's own is keyed by its fields", async () => {
  class Slide extends (R.Animation as any) {
    dx: number;
    scene: any;
    constructor(m: any, dx: number, scene: any) { super(m); this.dx = dx; this.scene = scene; }
    interpolateMobject(a: number): void { (this as any).mobject.moveTo([this.dx * a, 0, 0]); }
  }
  // It holds the scene, which refers back to everything: not read, and no endless walk.
  const slide = (dx: number) => async (s: any) => { const c = new Circle(); s.add(c); await s.play(new Slide(c, dx, s)); };
  await allDiffer({ "1": slide(1), "2": slide(2) });
});

// --- the same in every process ----------------------------------------------------

test("another process, and mobjects made before, give the same keys (parallel renders find partials by key)", async () => {
  const code = `
    import * as M from ${JSON.stringify(new URL("../src/node.ts", import.meta.url).href)};
    for (let i = 0; i < Number(process.argv[1]); i++) new M.Circle();
    const s = new M.Scene({ fps: 5 });
    s.frameHandler = async () => {};
    const c = new M.Circle(), t = new M.Text("ab");
    s.add(c);
    await s.play(c.animate.shift([1, 0, 0]), new M.Write(t));
    await s.play(new M.LaggedStart([new M.Rotate(c, 1), new M.Transform(t, new M.Text("cd")), new M.Indicate(c)]));
    await s.wait(0.5);
    await s.play(M.tween(0.5, (v) => c.setX(v)), new M.FadeOut(t));
    console.log(JSON.stringify(s.playRecords.map((r) => r.hash)));`;
  const keys = (made: number) => execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", code, String(made)],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" }).trim();
  const first = keys(0);
  assert.equal(JSON.parse(first).length, 4);
  assert.equal(keys(25), first);
});
