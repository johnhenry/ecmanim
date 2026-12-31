// #313: a dashed SVG line has butt caps where the file sets none, as in SVG; ecmanim's round caps would fill the gaps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { SVGMobject } from "../src/mobject/svg_mobject.ts";
import type { VMobject } from "../src/mobject/VMobject.ts";
import { CanvasRenderer, Camera } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";

/** The shapes of a 100x100 file, 10 units high. */
const load = (body: string, config: Record<string, unknown> = {}) =>
  new SVGMobject(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="none"/>${body}</svg>`, { height: 10, ...config }).submobjects.slice(1) as VMobject[];
const caps = (body: string, config = {}) => load(body, config).map((m) => m.lineCap);
const at = 'd="M10 50H90" stroke="#fff"';
const dashed = `${at} stroke-dasharray="20 10"`;
// 100 px for 10 units, so 1 px is one unit of the file.
const camera = () => new Camera({ pixelWidth: 100, pixelHeight: 100, frameHeight: 10 } as any);
/** Where the line is painted along its middle, in units of the file. */
const painted = (m: VMobject): number[][] => {
  m.strokeWidth = 80; // 8 px
  const ctx = createCanvas(100, 100).getContext("2d");
  new CanvasRenderer(ctx as any, camera()).drawVMobject(m);
  const row = ctx.getImageData(0, 50, 100, 1).data, runs: number[][] = [];
  for (let x = 0; x < 100; x++) {
    if (row[4 * x + 3] <= 127) continue;
    const last = runs.at(-1);
    if (last?.[1] === x) last[1]++;
    else runs.push([x, x + 1]);
  }
  return runs;
};

test("dashes without stroke-linecap have butt caps, on Canvas and in SVG output", () => {
  const [m] = load(`<path ${dashed}/>`);
  assert.equal(m.lineCap, "butt");
  assert.deepEqual(painted(m), [[10, 30], [40, 60], [70, 90]]);
  assert.match(new SVGRenderer(camera()).drawVMobject(m)!, / stroke-linecap="butt"/);
});

test("the dashes may come from a parent, a style rule or a <use>, and be clipped", () => {
  assert.deepEqual(caps(`<g stroke-dasharray="5"><path ${at}/></g><style>.d{stroke-dasharray:5}</style><path class="d" ${at}/>
    <defs><path id="u" d="M10 50H90"/><clipPath id="c"><rect width="50" height="100"/></clipPath></defs><use href="#u" stroke="#fff" stroke-dasharray="5"/>
    <path d="M10 10H90V90H10Z" stroke="#fff" stroke-dasharray="5" clip-path="url(#c)"/>`), ["butt", "butt", "butt", "butt"]);
});

test("a stroke-linecap in the file wins: on the element, a parent, in a style", () => {
  assert.deepEqual(caps(`<path ${dashed} stroke-linecap="round"/><path ${dashed} style="stroke-linecap:square"/>
    <g stroke-linecap="round"><path ${dashed}/><path ${dashed} stroke-linecap="butt"/><path ${dashed} stroke-linecap="inherit"/></g>
    <style>.r{stroke-linecap:round}</style><path class="r" ${dashed}/><g class="r"><g><path ${dashed}/></g></g>`),
  ["round", "square", "round", "butt", "round", "round", "round"]);
});

test("dots, dashes of length 0, show with round and square caps only", () => {
  const dots = `${at} stroke-dasharray="0 18"`;
  assert.deepEqual(painted(load(`<path ${dots}/>`)[0]), []);
  const wide = [[6, 14], [24, 32], [42, 50], [60, 68], [78, 86]];
  for (const cap of ["round", "square"]) assert.deepEqual(painted(load(`<path ${dots} stroke-linecap="${cap}"/>`)[0]), wide, cap);
});

test("solid lines keep round caps", () => {
  const long = 'd="M0 50H100" stroke="#fff"';
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(caps(`<path ${at}/><path ${at} stroke-dasharray="none"/><path ${at} stroke-dasharray="0"/><path ${at} stroke-dasharray="5 -1"/>
      <path ${at} stroke-dasharray="5 0"/><path ${long} stroke-dasharray="0.001"/><g stroke-dasharray="5"><path ${at} stroke-dasharray="none"/></g>`), Array(7).fill("round"));
  } finally { console.warn = warn; }
  assert.deepEqual(caps(`<path ${at}/><path ${dashed}/>`, { fidelity: "svg" }), ["butt", "butt"]);
});
