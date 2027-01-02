// #161: the data of a ShaderMobject, its uniforms and the messages of the compiler. The Canvas and SVG
// renderers draw nothing for it and warn once per mobject type; the WebGL one is in issue-161-shader-browser.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import * as root from "../src/index.ts";
import { ShaderMobject } from "../src/mobject/shader_mobject.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { ComplexValueTracker } from "../src/mobject/complex_value_tracker.ts";
import { shaderErrorText } from "../src/renderer/shader_quad.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { collectBuffers, layersInOrder } from "../src/renderer/geometry_util.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Group } from "../src/mobject/Mobject.ts";

const FRAG = "uniform float uTime; void main() { gl_FragColor = vec4(uTime, 0.0, 0.0, 1.0); }";
const W = 160, H = 90;

/** Run `fn` and return what it sent to console.warn. */
function warnings(fn: () => void): string[] {
  const seen: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { seen.push(args.join(" ")); };
  try { fn(); } finally { console.warn = original; }
  return seen;
}

const pixels = (mobjects: any[], camera: any = new Camera({ pixelWidth: W, pixelHeight: H })): { data: Buffer; warned: string[] } => {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const renderer = new CanvasRenderer(ctx as any, camera);
  const warned = warnings(() => { renderer.renderScene(mobjects); });
  return { data: Buffer.from(ctx.getImageData(0, 0, W, H).data), warned };
};

test("ShaderMobject is exported and holds its source, uniforms and a rectangle", () => {
  assert.equal((root as any).ShaderMobject, ShaderMobject);
  const s = new ShaderMobject({ fragmentShader: FRAG, uniforms: { uTime: 0, uScale: [1, 2] }, width: 6, height: 2 });
  assert.equal(s._isShader, true);
  assert.equal(s.fragmentShader, FRAG);
  assert.equal(s.vertexShader, null);
  assert.deepEqual(s.points, [[-3, 1, 0], [3, 1, 0], [3, -1, 0], [-3, -1, 0]]);
  assert.equal(s.getWidth(), 6);
  assert.equal(s.getHeight(), 2);
  assert.deepEqual(s.getCenter(), [0, 0, 0]);
  const d = new ShaderMobject({ fragmentShader: FRAG, vertexShader: "void main() {}" });
  assert.equal(d.vertexShader, "void main() {}");
  assert.equal(d.getWidth(), 4);
  assert.equal(d.getHeight(), 4);
  assert.deepEqual(d.uniforms, {});
});

test("it moves and scales like any mobject", () => {
  const s = new ShaderMobject({ fragmentShader: FRAG, width: 2, height: 2 });
  s.shift([1, 2, 0]).scale(2);
  assert.deepEqual(s.getCenter(), [1, 2, 0]);
  assert.equal(s.getWidth(), 4);
  s.nextTo(new Square(), [1, 0, 0]);
  assert.ok(s.getCenter()[0] > 1);
});

test("setUniform / setUniforms / getUniform validate and copy values", () => {
  const scale = [1, 2];
  const s = new ShaderMobject({ fragmentShader: FRAG, uniforms: { uScale: scale } });
  scale[0] = 99;
  assert.deepEqual(s.getUniform("uScale"), [1, 2], "the constructor copies arrays");
  assert.equal(s.setUniform("uTime", 1.5), s, "chainable");
  assert.equal(s.getUniform("uTime"), 1.5);
  s.setUniforms({ uOn: true, uColor: [1, 0, 0, 1] });
  assert.equal(s.getUniform("uOn"), true);
  const color = s.getUniform("uColor") as number[];
  color[0] = 0;
  assert.deepEqual(s.getUniform("uColor"), [1, 0, 0, 1], "getUniform returns a copy");
  assert.equal(s.getUniform("missing"), undefined);
  assert.throws(() => s.setUniform("uTime", NaN), /must be finite/);
  assert.throws(() => s.setUniform("uTime", "1" as any), /finite number, a boolean, a non-empty array/);
  assert.throws(() => s.setUniform("uV", [] as any), /non-empty array/);
  assert.throws(() => s.setUniform("uV", [1, "2"] as any), /non-empty array/);
  assert.throws(() => s.setUniform("", 1), /non-empty string/);
  assert.equal(s.getUniform("uTime"), 1.5, "a rejected value changes nothing");
});

test("the constructor rejects a missing shader and a bad size", () => {
  assert.throws(() => new ShaderMobject({} as any), /`fragmentShader` \(GLSL source\) is required/);
  assert.throws(() => new ShaderMobject({ fragmentShader: "  " }), /is required/);
  assert.throws(() => new ShaderMobject({ fragmentShader: FRAG, vertexShader: 3 as any }), /`vertexShader` must be a string/);
  assert.throws(() => new ShaderMobject({ fragmentShader: FRAG, width: 0 }), RangeError);
  assert.throws(() => new ShaderMobject({ fragmentShader: FRAG, height: -1 }), RangeError);
  assert.throws(() => new ShaderMobject({ fragmentShader: FRAG, uniforms: { u: NaN } }), /must be finite/);
});

test("copy() gives the copy its own uniforms", () => {
  const s = new ShaderMobject({ fragmentShader: FRAG, uniforms: { uTime: 1, uScale: [1, 2] } });
  const c = s.copy();
  assert.ok(c instanceof ShaderMobject);
  c.setUniform("uTime", 2);
  (c.uniforms.uScale as number[])[0] = 7;
  assert.equal(s.getUniform("uTime"), 1);
  assert.deepEqual(s.getUniform("uScale"), [1, 2]);
  assert.equal(c.fragmentShader, FRAG);
});

test("CanvasRenderer draws nothing for it and warns once per mobject type", () => {
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const renderer = new CanvasRenderer(ctx as any, camera);
  const a = new ShaderMobject({ fragmentShader: FRAG });
  const b = new ShaderMobject({ fragmentShader: FRAG }).shift([1, 0, 0]);
  const warned = warnings(() => {
    renderer.renderScene([a, new Group(b)]);
    renderer.renderScene([a, new Group(b)]);
  });
  assert.equal(warned.length, 1, warned.join("\n"));
  assert.match(warned[0], /CanvasRenderer: ShaderMobject is not supported and will not render/);
  assert.match(warned[0], /docs\/renderers\.md/);

  // Same pixels as the scene without it.
  const square = () => new Square({ fillColor: "#e62918", fillOpacity: 1 }).shift([-2, 0, 0]);
  const withShader = pixels([square(), new ShaderMobject({ fragmentShader: FRAG }), new VGroup(square().shift([3, 0, 0]))]);
  const without = pixels([square(), new VGroup(square().shift([3, 0, 0]))]);
  assert.ok(withShader.data.equals(without.data), "identical pixels");
  assert.equal(withShader.warned.length, 1);
  assert.equal(without.warned.length, 0, "no warning without a ShaderMobject");
  assert.ok(without.data.some((v, i) => i % 4 === 0 && v > 200), "the squares were drawn");
});

test("a subclass gets its own warning (once per type)", () => {
  class Mandelbrot extends ShaderMobject {}
  const canvas = createCanvas(W, H);
  const renderer = new CanvasRenderer(canvas.getContext("2d") as any, new Camera({ pixelWidth: W, pixelHeight: H }));
  const warned = warnings(() => {
    renderer.renderScene([new ShaderMobject({ fragmentShader: FRAG }), new Mandelbrot({ fragmentShader: FRAG }), new Mandelbrot({ fragmentShader: FRAG })]);
  });
  assert.equal(warned.length, 2);
  assert.match(warned[1], /Mandelbrot is not supported/);
});

test("the Canvas 3D (z-buffer) path skips it and warns as well", () => {
  const camera = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1, theta: -1 });
  const withShader = pixels([new Square({ fillColor: "#3080ff", fillOpacity: 1 }), new ShaderMobject({ fragmentShader: FRAG })], camera);
  const without = pixels([new Square({ fillColor: "#3080ff", fillOpacity: 1 })], new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1, theta: -1 }));
  assert.ok(withShader.data.equals(without.data));
  assert.equal(withShader.warned.length, 1);
  assert.match(withShader.warned[0], /ShaderMobject is not supported/);
});

test("SVGRenderer writes nothing for it and warns once per mobject type", () => {
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const renderer = new SVGRenderer(camera as any);
  const square = () => new Square({ fillColor: "#e62918", fillOpacity: 1 });
  let withShader = "", without = "";
  const warned = warnings(() => {
    withShader = renderer.renderToString([square(), new ShaderMobject({ fragmentShader: FRAG }), new Group(new ShaderMobject({ fragmentShader: FRAG }))]);
    renderer.renderToString([new ShaderMobject({ fragmentShader: FRAG })]);
  });
  assert.equal(warned.length, 1, warned.join("\n"));
  assert.match(warned[0], /SVGRenderer: ShaderMobject is not supported and will not render/);
  const quiet = warnings(() => { without = new SVGRenderer(camera as any).renderToString([square()]); });
  assert.equal(quiet.length, 0);
  assert.equal(withShader, without, "identical SVG");
});

test("the Three backend collects it, and in 2D each one is a layer between what is before and after it", () => {
  const a = new ShaderMobject({ fragmentShader: FRAG }), b = a.copy(), c = a.copy(), square = new Square({ fillOpacity: 1 });
  assert.deepEqual(collectBuffers([a, b, square, c]).shaders, [a, b, c]);
  const what = (mobs: any[]): string => layersInOrder(mobs).map((l) => l.shaders.length ? "shader" : l.opaque.positions.length ? "square" : "nothing").join(" ");
  assert.equal(what([a, b, square, c]), "shader shader square shader");
  assert.equal(what([a, b.setZIndex(2), square, c]), "shader square shader shader");
});

test("uniforms from a tracker and from the time, and between two states", () => {
  const t = new ValueTracker(2), z = new ComplexValueTracker({ re: 1, im: -1 });
  const s = new ShaderMobject({ fragmentShader: FRAG, uniforms: { a: t, b: (time) => time * 2, c: z, d: [1, 2], e: true } });
  assert.deepEqual(s.uniformValues(3), { a: 2, b: 6, c: [1, -1], d: [1, 2], e: true });
  t.setValue(5);
  assert.equal(s.uniformValues().a, 5);
  assert.equal(s.copy().getUniform("a"), t);
  s.setUniform("b", () => NaN);
  assert.throws(() => s.uniformValues(), /"b" must be finite/);
  const from = new ShaderMobject({ fragmentShader: FRAG, uniforms: { x: 0, y: [0, 10], on: false } }), to = from.copy().setUniforms({ x: 4, y: [2, 20], on: true }), m = from.copy();
  m.interpolate(from, to, 0.5);
  assert.deepEqual(m.uniforms, { x: 2, y: [1, 15], on: false });
  m.interpolate(from, to, 1);
  assert.deepEqual(m.uniforms, to.uniforms);
});

test("an error of the GLSL compiler is given with the line of the user's source", () => {
  const log = "ERROR: 0:13: 'oops' : undeclared identifier\nERROR: 0:12: 'x' : ecmMain is odd\n\0";
  const source = [...Array(9).fill("// three's"), "// ecmanim: source of Mandelbrot.fragmentShader", "one", "two", "  three;"].join("\n");
  assert.equal(shaderErrorText(source, log), "Mandelbrot.fragmentShader does not compile:\nline 3: 'oops' : undeclared identifier\n    three;\nline 2: 'x' : main is odd\n    two");
  assert.equal(shaderErrorText("void main() {}", log), null);
});
