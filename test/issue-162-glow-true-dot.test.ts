// #162: ManimGL's GlowDot, GlowDots, TrueDot, glow factor and make_3d.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { Camera, CanvasRenderer, DotCloud, GlowDot, GlowDots, SVGRenderer, TrueDot } from "../src/index.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ~ ${b}`);
const camera = () => new Camera({ pixelWidth: 160, pixelHeight: 90, fps: 5 });
/** Red, green, blue at a scene point near the middle; 1 unit is 11.25 pixels. */
const draw = (mob: any) => {
  const canvas = createCanvas(160, 90);
  new CanvasRenderer(canvas.getContext("2d") as any, camera()).renderScene([mob]);
  const { data } = canvas.getContext("2d").getImageData(0, 0, 160, 90);
  return (x: number, y: number): number[] => { const i = 4 * (Math.floor(45 - y * 11.25) * 160 + Math.floor(80 + x * 11.25)); return [...data.slice(i, i + 3)]; };
};

test("defaults follow ManimGL", () => {
  const g = new GlowDot([1, 2, 0]);
  assert.ok(g instanceof GlowDots && g instanceof DotCloud);
  assert.deepEqual(g.points, [[1, 2, 0]]);
  assert.deepEqual([g.getRadius(), g.getGlowFactor(), g.colorAt(0).toHex()], [0.2, 2, "#ffff00"]);
  const t = new TrueDot();
  assert.deepEqual([t.points.length, t.getRadius(), t.getGlowFactor(), t.shading], [1, 0.05, 0, null]);
  assert.equal(new GlowDots([[0, 0, 0], [1, 0, 0]], { radius: 1, glowFactor: 3 }).setGlowFactor(1).getGlowFactor(), 1);
});

test("a plain cloud has no gradient and the same SVG and fingerprint as before", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]], { color: "#ff0000" });
  assert.equal(cloud._dotGradient(cloud.colorAt(0), 1), null);
  assert.equal(cloud._fingerprintExtra(), "dots:500:#ff0000");
  const svg = new SVGRenderer(camera()).renderToString([cloud]);
  assert.ok(!svg.includes("Gradient"));
  assert.ok(svg.includes('<g fill="#ff0000"><circle '));
});

test("glow: opacity falls as (1 - r)^glowFactor", () => {
  const g = new GlowDot([0, 0, 0], { radius: 2 });
  const { at: center, radius, stops } = g._dotGradient(g.colorAt(0), 0.5)!;
  assert.deepEqual([center, radius], [[0, 0], 1]);
  for (const s of stops) near(s.alpha, 0.5 * (1 - s.offset) ** 2);
  const at = draw(g);
  near(at(0, 0)[0], 255, 25);
  near(at(1, 0)[0], 64, 25);
  near(at(1.9, 0)[0], 0, 8);
  assert.equal(at(1, 0)[2], 0);
});

test("make3d: light at the upper left, dark at the lower right", () => {
  const ball = new TrueDot([0, 0, 0], { radius: 3, color: "#0000ff" }).make3d();
  const at = draw(ball);
  const [light, middle, dark] = [at(-1.6, 1.6), at(0, 0), at(1.9, -1.9)];
  assert.ok(light[0] > middle[0] + 20 && middle[0] > dark[0] + 20, `${light} ${middle} ${dark}`);
  assert.ok(dark[2] < 250);
  assert.deepEqual(draw(new TrueDot([0, 0, 0], { radius: 3, color: "#0000ff" }))(0, 0), [0, 0, 255]);
});

test("make3d: bright up to the rim on the light's side, close to ManimGL's formula", () => {
  const at = draw(new TrueDot([0, 0, 0], { radius: 3, color: "#0000ff" }).make3d());
  // ManimGL's add_light() with reflectiveness 0.5, gloss 0.1, shadow 0.2; red of a blue ball.
  const red = (x: number, y: number) => {
    const z = Math.sqrt(1 - x * x - y * y), lit = (y - x + z) / Math.sqrt(3);
    const bright = Math.max(lit, 0) * 0.5 + 0.1 * Math.exp(-3 * (1 - (2 * lit * z - 1 / Math.sqrt(3))) ** 2);
    return 255 * bright * (lit < 0 ? 1 + lit * 0.2 : 1);
  };
  assert.ok(at(-2, 2)[0] > at(0, 0)[0], `${at(-2, 2)} ${at(0, 0)}`);
  let sum = 0, n = 0;
  for (let x = -0.95; x < 1; x += 0.1) for (let y = -0.95; y < 1; y += 0.1) if (Math.hypot(x, y) < 0.95) { sum += Math.abs(at(3 * x, 3 * y)[0] - red(x, y)); n++; }
  assert.ok(sum / n < 5, `mean error ${sum / n}`);
});

test("SVG: one radialGradient per color", () => {
  const cloud = new GlowDots([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  const one = new SVGRenderer(camera()).renderToString([cloud]);
  assert.equal(one.match(/<radialGradient /g)!.length, 1);
  assert.match(one, /<g fill="url\(#(\w+)\)">/);
  const two = new SVGRenderer(camera()).renderToString([cloud.setColors(["#ff0000", "#ff0000", "#00ff00"]), new TrueDot().make3d()]);
  assert.equal(two.match(/<radialGradient /g)!.length, 3);
  assert.equal(new Set(two.match(/id="\w+"/g)).size, 3);
  assert.match(two, / cx="0.21" cy="0.21" r="0.91"/);
});

test("copy, interpolate and fingerprint know the look", () => {
  const a = new GlowDot(), b = new TrueDot().make3d({ gloss: 0.4 });
  const c = b.copy();
  assert.deepEqual(c.shading, [0.5, 0.4, 0.2]);
  assert.notEqual(c.shading, b.shading);
  assert.equal(a.copy().glowFactor, 2);
  const m = a.copy().interpolate(a, b, 0.5);
  assert.equal(m.glowFactor, 1);
  assert.deepEqual(m.shading, [0.25, 0.2, 0.1]);
  assert.notEqual(a._fingerprintExtra(), a.copy().setGlowFactor(1)._fingerprintExtra());
  assert.notEqual(b._fingerprintExtra(), new TrueDot()._fingerprintExtra());
});
