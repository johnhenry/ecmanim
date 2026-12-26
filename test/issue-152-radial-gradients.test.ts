// #152: <radialGradient>, setRadialGradient(), nested <style> selectors,
// shouldCenter / strokeWidth / scaleStroke, and VMobjectFromSVGPath.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { Camera, CanvasRenderer, Circle, Rectangle, Square, SVGMobject, SVGRenderer, Scene, VGroup, VMobjectFromSVGPath, alwaysRedraw } from "../src/index.ts";
import { Fingerprinter } from "../src/scene/fingerprint.ts";

const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${a} vs ${b}`)); };
const camera = () => new Camera({ pixelWidth: 320, pixelHeight: 180, fps: 5 });
/** RGB at a scene point; a unit is 22.5 pixels. */
const draw = (mob: any) => {
  const canvas = createCanvas(320, 180), ctx = canvas.getContext("2d");
  new CanvasRenderer(ctx as any, camera()).renderScene([mob]);
  const { data } = ctx.getImageData(0, 0, 320, 180);
  return (x: number, y: number): number[] => { const i = 4 * (Math.floor(90 - y * 22.5) * 320 + Math.floor(160 + x * 22.5)); return [...data.slice(i, i + 3)]; };
};
const svg = (body: string, attrs = 'viewBox="0 0 100 100"') => new SVGMobject(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`, { height: 4 });
const only = (m: SVGMobject): any => { assert.equal(m.submobjects.length, 1); return m.submobjects[0]; };
const fills = (m: SVGMobject) => m.submobjects.map((s: any) => s.fillColor.toHex());
const stops = '<stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/>';

test("setRadialGradient: from the middle outwards, an ellipse in a wide box", () => {
  const r = new Rectangle({ width: 8, height: 4, strokeWidth: 0, fillOpacity: 1 }).setRadialGradient(["#ff0000", "#0000ff"]);
  const at = draw(r);
  near(at(0, 0), [255, 0, 0], 12);
  near(at(2, 0), [128, 0, 128], 12);
  near(at(0, 1), [128, 0, 128], 12);
  near(at(3.9, 1.9), [0, 0, 255], 2);
});

test("setRadialGradient: offsets, focus, alpha, and what it refuses", () => {
  const s = new Square({ sideLength: 4, strokeWidth: 0, fillOpacity: 1 });
  near(draw(s.setRadialGradient(["#ff0000", "#0000ff"], { offsets: [0.5, 0.5], radius: 0.5 }))(0.9, 0), [255, 0, 0], 2);
  near(draw(s)(1.1, 0), [0, 0, 255], 2);
  s.setRadialGradient(["#ffffff", "#ffffff00"], { focus: [0.25, 0.75] });
  near(s.gradientShape!.focus, [-0.5, 0.5]);
  const at = draw(s);
  assert.ok(at(-1, 1)[0] > 240 && at(1.5, -1.5)[0] < 5);
  near([Math.hypot(...s.setRadialGradient(["#fff"], { focus: [3, 0.5] }).gradientShape!.focus)], [0.99]);
  assert.throws(() => s.setRadialGradient([]), RangeError);
  assert.throws(() => s.setRadialGradient(["#fff"], { radius: 0 }), RangeError);
  assert.throws(() => s.setRadialGradient(["#fff", "#000"], { offsets: [0] }), RangeError);
});

test("the shape goes with copies and styles, and away with another paint", () => {
  const a = new Circle({ fillOpacity: 1 }).setRadialGradient(["#ff0000", "#0000ff"]);
  assert.deepEqual(a.copy().gradientShape, a.gradientShape);
  const b = new Circle().matchStyle(a);
  assert.deepEqual(b.gradientShape, a.gradientShape);
  assert.equal(b.matchStyle(new Circle()).gradientShape, undefined);
  assert.equal(a.copy().setColorByGradient("#fff", "#000").gradientShape, undefined);
  assert.equal(a.copy().setSheen(0.5).gradientShape, undefined);
  assert.ok(!("gradientShape" in new Circle().setColorByGradient("#fff", "#000")), "no new key where it was never used");
  const print = (m: any) => new Fingerprinter().mobject(m);
  assert.notEqual(print(a), print(a.copy().setRadialGradient(["#ff0000", "#0000ff"], { radius: 0.4 })));
  assert.notEqual(print(a), print(a.copy().setRadialGradient(["#ff0000", "#0000ff80"])));
});

test("a linear gradient is written as before", () => {
  const c = new Circle({ fillOpacity: 1 }).setColorByGradient("#fff", "#000");
  const out = new SVGRenderer(camera()).renderToString([c]);
  assert.match(out, /<linearGradient id="grad0" /);
  assert.ok(!out.includes("radialGradient"));
});

test("SVG output: a radialGradient with its own matrix", () => {
  const r = new Rectangle({ width: 4, height: 2, fillOpacity: 1 }).setRadialGradient(["#ff0000", "#0000ff80"], { focus: [0.5, 0.75] });
  const out = new SVGRenderer(camera()).renderToString([r]);
  assert.match(out, /<radialGradient id="grad0" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" fx="0" fy="0.5" gradientTransform="matrix\(45 0 0 -22.5 160 90\)">/);
  assert.match(out, /stop-opacity="0.50\d+"/);
  assert.match(out, /fill="url\(#grad0\)"/);
});

test("<radialGradient>: box units, y down, focus", () => {
  const m = only(svg(`<defs><radialGradient id="g" cx="25%" cy="0.25" r="0.5" fx="0.25" fy="0">${stops}</radialGradient></defs><rect x="10" y="10" width="80" height="40" fill="url(#g)"/>`));
  near(m.gradientShape.matrix, [0.5, 0, 0, -0.5, 0.25, 0.75]);
  near(m.gradientShape.focus, [0, -0.5]);
  assert.deepEqual(m.gradientColors.map((c: any) => c.toHex()), ["#ff0000", "#0000ff"]);
});

test("<radialGradient>: user space, gradientTransform, a transform on the shape, href, stop-opacity", () => {
  const m = only(svg(
    `<linearGradient id="s"><stop offset="20%" stop-color="#ff0000"/><stop offset="10%" style="stop-color:#00ff00;stop-opacity:.25"/></linearGradient>
     <radialGradient id="g" href="#s" gradientUnits="userSpaceOnUse" cx="50" cy="50%" r="10" gradientTransform="translate(-50 -50) scale(2)"/>
     <rect x="0" y="0" width="100" height="100" fill="url(#g)" transform="translate(7 7) scale(3)"/>`));
  near(m.gradientShape.matrix, [0.2, 0, 0, -0.2, 0.5, 0.5]);
  assert.deepEqual(m.gradientShape.offsets, [0.2, 0.2]);
  assert.equal(m.gradientColors[1].a, 0.25);
});

test("<radialGradient>: a rotated shape turns its rings; clipping keeps their place", () => {
  const turned = only(svg(`<radialGradient id="g" cx="0" cy="0.5" r="0.5">${stops}</radialGradient><rect x="-20" y="-10" width="40" height="20" fill="url(#g)" transform="rotate(90)"/>`));
  // The left edge of the rectangle is now its top.
  near(turned.gradientShape.matrix.slice(4), [0.5, 1]);
  const clipped = only(svg(
    `<clipPath id="k"><rect x="0" y="0" width="50" height="100"/></clipPath>
     <radialGradient id="g">${stops}</radialGradient><rect x="0" y="0" width="100" height="100" fill="url(#g)" clip-path="url(#k)"/>`));
  near(clipped.gradientShape.matrix, [1, 0, 0, -0.5, 1, 0.5], 1e-3);
});

test("<radialGradient>: circular href, no stops and no size end well; fillColor wins", () => {
  const loop = '<radialGradient id="a" href="#b"/><radialGradient id="b" href="#a"/><rect width="9" height="9" fill="url(#a)"/>';
  assert.equal(only(svg(loop)).gradientShape, undefined);
  assert.equal(only(svg(`<radialGradient id="a">${stops}</radialGradient><line x1="0" y1="0" x2="9" y2="0" stroke="red" fill="url(#a)"/>`)).gradientShape, undefined);
  const own = new SVGMobject(`<svg><radialGradient id="a">${stops}</radialGradient><rect width="9" height="9" fill="url(#a)"/></svg>`, { fillColor: "#00ff00" }).submobjects[0] as any;
  assert.deepEqual([own.fillColor.toHex(), own.gradientColors, own.gradientShape], ["#00ff00", undefined, undefined]);
});

test("<style>: descendants and children", () => {
  const body = `<g class="a"><rect width="1" height="1"/><g class="b"><rect class="c" width="1" height="1"/><g><rect id="d" width="1" height="1"/></g></g></g><rect width="1" height="1"/>`;
  const styled = (css: string) => fills(svg(`<style>${css}</style>${body}`));
  const [R, K] = ["#ff0000", "#000000"];
  assert.deepEqual(styled(".a rect{fill:red}"), [R, R, R, K]);
  assert.deepEqual(styled(".a > rect{fill:red}"), [R, K, K, K]);
  assert.deepEqual(styled(".a>.b>rect{fill:red}"), [K, R, K, K]);
  assert.deepEqual(styled(".a > g rect{fill:red}"), [K, R, R, K]);
  assert.deepEqual(styled("svg > rect, .b g > #d{fill:red}"), [K, K, R, R]);
  assert.deepEqual(styled(".b .a rect{fill:red}"), [K, K, K, K]);
  assert.deepEqual(styled(".a g > g > rect{fill:red}"), [K, K, R, K], "goes on looking further up");
  // Specificity adds up over the parts.
  assert.deepEqual(styled(".a .c{fill:red} .c{fill:blue} g rect{fill:lime}"), ["#00ff00", R, "#00ff00", K]);
  // Not read: siblings, attributes, unfinished ones.
  assert.deepEqual(styled(".a + rect{fill:red} .a ~ rect{fill:red} > rect{fill:red} .a >{fill:red} .a > > rect{fill:red} [x] rect{fill:red}"), [K, K, K, K]);
});

test("<style>: many nested rules on a deep file stop at a limit", () => {
  const depth = 300, rules = Array.from({ length: 400 }, (_, i) => `g.x${i} g g g rect{fill:red}`).join("");
  const body = "<g>".repeat(depth) + '<rect width="1" height="1"/>'.repeat(400) + "</g>".repeat(depth);
  const warn = console.warn;
  const said: string[] = [];
  console.warn = (m: string) => said.push(m);
  try { svg(`<style>${rules}</style>${body}`); } finally { console.warn = warn; }
  assert.equal(said.filter((m) => /nested selectors/.test(m)).length, 1);
});

test("<style>: classes are split once per node", () => {
  const names = Array.from({ length: 20 }, (_, i) => `c${i}`).join(" ");
  const rules = Array.from({ length: 30 }, (_, i) => `.c${i % 20} .none${i} rect{fill:red} .c1{fill:blue}`).join("");
  const split = String.prototype.split;
  let count = 0;
  String.prototype.split = function (this: string, ...args: any[]) { if (String(this) === names) count++; return (split as any).apply(this, args); } as any;
  try { svg(`<style>${rules}</style>${`<g class="${names}">`.repeat(10)}${'<rect width="1" height="1"/>'.repeat(10)}${"</g>".repeat(10)}`); } finally { String.prototype.split = split; }
  assert.ok(count > 0 && count <= 10, `${count} times for 10 nodes`);
});

test("shouldCenter, strokeWidth, scaleStroke", () => {
  const src = '<svg><rect x="30" y="10" width="20" height="20" fill="none" stroke="red" stroke-width="2"/><g transform="scale(2)"><rect x="25" y="5" width="10" height="10" fill="none" stroke="red" stroke-width="2"/></g></svg>';
  const load = (config: any): any => new SVGMobject(src, { height: 2, ...config });
  const widths = (m: any) => m.submobjects.map((s: any) => s.strokeWidth);
  near(load({}).getCenter(), [0, 0, 0]);
  near(load({ shouldCenter: true }).getCenter(), [0, 0, 0]);
  near(load({ shouldCenter: false }).getCenter(), [50, 20, 0]);
  const upright = load({ shouldCenter: false }), [first, second] = upright.submobjects;
  assert.ok(Math.abs(first.getCenter()[1] - second.getCenter()[1]) < 1e-6 && first.getCenter()[0] < second.getCenter()[0]);
  near(load({ shouldCenter: false, point: [1, 1, 0] }).getCenter(), [1, 1, 0]);
  near(widths(load({})), [2, 2]);
  near(widths(load({ strokeWidth: 7, scaleStroke: true })), [7, 7]);
  // 20 file units are 2 scene units of 135 pixels: a line of 2 is 27 wide, and twice that inside scale(2).
  near(widths(load({ scaleStroke: true })), [27, 54]);
  const boxed = new SVGMobject('<svg viewBox="0 0 40 40"><rect width="9" height="9" stroke="red" stroke-width="2"/></svg>', { height: 4, fidelity: "svg", scaleStroke: true });
  near(widths(boxed), [27]);
});

test("VMobjectFromSVGPath: the numbers as they are", () => {
  const m = new VMobjectFromSVGPath("M 0 0 L 2 0 L 1 2 Z M 5 5 h 1", { color: "#ff0000", fillOpacity: 0.5 });
  const { min, max } = m.getBoundingBox();
  near([...min, ...max], [0, 0, 0, 6, 5, 0]);
  assert.equal(m.getSubpaths().length, 2);
  assert.deepEqual([m.strokeColor.toHex(), m.fillOpacity, m.pathData], ["#ff0000", 0.5, "M 0 0 L 2 0 L 1 2 Z M 5 5 h 1"]);
  assert.equal(new VMobjectFromSVGPath("").points.length, 0);
  assert.ok(new VGroup(m.copy()).submobjects[0] instanceof VMobjectFromSVGPath);
});

test("a radial gradient goes away with what replaces the style", () => {
  const flat = () => new Circle({ color: "#00ff00", fillOpacity: 1 }).setColorByGradient("#ff0000", "#0000ff");
  const a = flat().saveState();
  a.setRadialGradient(["#ffffff", "#000000"]);
  a.restore();
  assert.equal(a.gradientShape, undefined);
  assert.equal(a.gradientColors!.length, 2);
  assert.equal(flat().setRadialGradient(["#ffffff"]).become(flat()).gradientShape, undefined);
  const s = new Scene({ fps: 10 }), b = flat();
  s.add(b);
  s.saveState();
  b.setRadialGradient(["#ffffff", "#000000"]);
  s.restoreState();
  assert.equal(b.gradientShape, undefined);
  let radial = true;
  const c = alwaysRedraw(() => (radial ? flat().setRadialGradient(["#ffffff", "#000000"]) : flat())) as any;
  assert.ok(c.gradientShape);
  radial = false;
  c.update(0.1);
  assert.equal(c.gradientShape, undefined);
});

test("radius 0, no stops, stop-opacity in percent", () => {
  const one = (gradient: string): any => svg(`${gradient}<rect width="2" height="2" fill="url(#g)"/>`).submobjects[0];
  const stops = '<stop stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff" stop-opacity="50%"/>';
  const zero = one(`<radialGradient id="g" r="0">${stops}</radialGradient>`);
  assert.equal(zero.fillColor.toHex().toLowerCase(), "#0000ff");
  assert.equal(zero.fillOpacity, 0.5);
  assert.equal(zero.gradientColors, undefined);
  assert.equal(one('<radialGradient id="g"/>').fillOpacity, 0);
  assert.deepEqual(one(`<radialGradient id="g">${stops}</radialGradient>`).gradientColors.map((k: any) => k.a), [1, 0.5]);
});

test("setRadialGradient refuses numbers and points that are none", () => {
  const c = new Circle({ fillOpacity: 1 });
  for (const bad of [{ center: [NaN, 0] }, { center: null }, { center: [1] }, { focus: [0, Infinity] }, { focus: null }, { radius: NaN }, { offsets: [0, NaN] }]) {
    assert.throws(() => c.setRadialGradient(["#ffffff", "#000000"], bad as any), RangeError, JSON.stringify(bad));
  }
  assert.equal(c.gradientShape, undefined);
});
