// #152: dashed strokes and miter limits, on any VMobject and from SVG files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { SVGMobject } from "../src/mobject/svg_mobject.ts";
import { VMobject, VGroup } from "../src/mobject/VMobject.ts";
import { Circle, Line, Square } from "../src/mobject/geometry.ts";
import { Scene } from "../src/scene/Scene.ts";
import { CanvasRenderer, Camera } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";

const svg = (body: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
/** The shapes of a 100x100 file drawn 10 units high: 1 world unit = 10 SVG units. */
const load = (body: string, config: Record<string, unknown> = {}, attrs = "") =>
  new SVGMobject(svg('<rect width="100" height="100" fill="none"/>' + body, attrs), { height: 10, ...config }).submobjects.slice(1) as VMobject[];
const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
/** [lengths, offset] of a shape's dashes in SVG units, or null. */
const dashOf = (m: VMobject) => {
  if (!m.strokeDash) return null;
  const total = m.getArcLength(200) * 10;
  return [m.strokeDash.pattern.map((v) => round(v * total)), round(m.strokeDash.offset * total)];
};
// 100 px high for a frame 10 units high: 1 world unit = 10 px.
const camera = () => new Camera({ pixelWidth: 200, pixelHeight: 100, frameHeight: 10 } as any);
/** Where a horizontal stroke through the centre of the picture is painted, in px from the centre. */
const painted = (m: any, y = 50) => {
  const canvas = createCanvas(200, 100), ctx = canvas.getContext("2d");
  new CanvasRenderer(ctx as any, camera()).drawVMobject(m);
  const row = ctx.getImageData(0, y, 200, 1).data, runs: number[][] = [];
  for (let x = 0; x < 200; x++) {
    if (row[4 * x + 3] <= 127) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] === x - 100) last[1]++;
    else runs.push([x - 100, x - 99]);
  }
  return runs;
};
const attr = (m: any, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(new SVGRenderer(camera()).drawVMobject(m)!)?.[1];
const line = (config = {}) => new Line([-5, 0, 0], [5, 0, 0], { strokeWidth: 80, lineCap: "butt", ...config } as any);

// --- VMobject.setDash ------------------------------------------------------------

test("setDash: drawn by Canvas and written by the SVG renderer, in scene units", () => {
  assert.deepEqual(painted(line().setDash([2, 1])), [[-50, -30], [-20, 0], [10, 30], [40, 50]]);
  assert.deepEqual(painted(line().setDash([2, 1], 1)), [[-50, -40], [-30, -10], [0, 20], [30, 50]]);
  assert.deepEqual(painted(line().setDash(2.5)), [[-50, -25], [0, 25]], "one number for dash and gap");
  assert.deepEqual(painted(line().setDash([4, 1, 2])), [[-50, -10], [0, 20]], "an odd list twice over");
  const m = line().setDash([2, 1], 1);
  assert.equal(attr(m, "stroke-dasharray"), "20 10");
  assert.equal(attr(m, "stroke-dashoffset"), "10");
  assert.equal(attr(line().setDash([2, 1]), "stroke-dashoffset"), undefined);
});

test("setDash: null, zeros and an empty list are a solid line; wrong values throw", () => {
  for (const none of [null, [], [0, 0], 0] as const) {
    const m = line().setDash([2, 1]).setDash(none as any);
    assert.deepEqual(painted(m), [[-50, 50]]);
    assert.equal(attr(m, "stroke-dasharray"), undefined);
  }
  for (const bad of [[-1, 2], [NaN], [Infinity, 1]]) assert.throws(() => line().setDash(bad), RangeError);
  assert.throws(() => line().setDash([1], NaN), RangeError);
  assert.throws(() => line().setDash(1e-7), /dashes/);
  assert.equal(new VMobject().setDash([1]).strokeDash, undefined, "no outline yet");
});

test("the dashes grow with the mobject, and reach its family", () => {
  assert.deepEqual(painted(line().setDash([2, 1]).scale(0.5)), [[-25, -15], [-10, 0], [5, 15], [20, 25]]);
  const group = new VGroup(line(), new Square()).setDash([1]);
  assert.ok((group.submobjects as VMobject[]).every((m) => m.strokeDash));
  const own = new VGroup(line());
  own.setDash([1], 0, false);
  assert.equal((own.submobjects[0] as VMobject).strokeDash, undefined);
});

test("dashes start again on every outline of a shape", () => {
  const m = new VMobject({ strokeWidth: 80, lineCap: "butt" });
  for (const y of [0, 2]) { m.startNewPath([-5, y, 0]); m.addLineTo([5, y, 0]); }
  m.setDash([3, 2]);
  assert.deepEqual(painted(m, 50), [[-50, -20], [0, 30]]);
  assert.deepEqual(painted(m, 30), [[-50, -20], [0, 30]]);
});

test("strokeStart and strokeEnd leave the dashes where they are", () => {
  const m = line().setDash([2, 1]);
  m.strokeStart = 0.25;
  m.strokeEnd = 0.75;
  assert.deepEqual(painted(m), [[-20, 0], [10, 25]]);
  assert.equal(attr(m, "stroke-dashoffset"), "25");
});

test("copy and interpolate carry the dashes; a copy's are its own", () => {
  const a = line().setDash([2, 1]), b = line().setDash([4, 1], 1);
  const copy = a.copy();
  a.setDash([1]);
  assert.deepEqual(copy.strokeDash, line().setDash([2, 1]).strokeDash);
  const half = line().interpolate(copy, b, 0.5);
  assert.deepEqual([half.strokeDash!.pattern, half.strokeDash!.offset].flat().map(round), [0.3, 0.1, 0.05]);
  assert.equal(line().interpolate(line(), b, 0.5).strokeDash, undefined, "solid to dashed: at the end");
  assert.deepEqual(line().interpolate(line(), b, 1).strokeDash, b.strokeDash);
});

test("the canvas is left as it was, and not touched for a plain stroke", () => {
  const set: string[] = [];
  const ctx: any = new Proxy({ setLineDash: (d: number[]) => set.push(`dash ${d.length}`) }, {
    get: (t: any, k) => (k in t ? t[k] : () => {}),
    set: (_t, k, v) => { if (k === "miterLimit" || k === "lineDashOffset") set.push(`${String(k)} ${v}`); return true; },
  });
  const renderer = new CanvasRenderer(ctx, camera());
  renderer.drawVMobject(line());
  assert.deepEqual(set, []);
  renderer.drawVMobject(line({ miterLimit: 3 }).setDash([2, 1], 1));
  assert.deepEqual(set, ["dash 2", "lineDashOffset 10", "miterLimit 3", "miterLimit 10", "dash 0", "lineDashOffset 0"]);
});

test("miterLimit cuts off a sharp corner", () => {
  const corner = (miterLimit?: number) => {
    const m = new VMobject({ strokeWidth: 200, lineJoin: "miter", lineCap: "butt", miterLimit });
    m.startNewPath([-1, -4, 0]);
    m.addLineTo([0, 0, 0]);
    m.addLineTo([1, -4, 0]);
    return m;
  };
  const tip = (m: VMobject) => painted(m, 45).length > 0; // above the corner
  assert.equal(tip(corner()), true);
  assert.equal(tip(corner(2)), false);
  assert.equal(attr(corner(2), "stroke-miterlimit"), "2");
  assert.equal(attr(corner(), "stroke-miterlimit"), undefined);
});

test("dashes and miter limits are in the cache keys of the mobjects that have them", async () => {
  const hash = async (m: VMobject) => {
    const s = new Scene({ fps: 30 });
    s.add(m);
    await s.wait(0.1);
    return s.playRecords[0].hash;
  };
  const keys = [await hash(line()), await hash(line().setDash([2, 1])), await hash(line().setDash([2, 1], 1)), await hash(line().setDash([2, 2])), await hash(line({ miterLimit: 3 }))];
  assert.equal(new Set(keys).size, 5);
  assert.equal(await hash(line().setDash([1]).setDash(null)), keys[0]);
});

// --- SVG files -------------------------------------------------------------------

test("stroke-dasharray and stroke-dashoffset, from an attribute, a style, a rule or a group", () => {
  const found = load(`<style>.d{stroke-dasharray:6,3}</style>
    <path d="M0 0H90" stroke-dasharray="4 2" stroke-dashoffset="1"/>
    <path d="M0 0H90" class="d"/>
    <g stroke-dasharray="5"><path d="M0 0H90"/><path d="M0 0H90" stroke-dasharray="none"/></g>
    <path d="M0 0H90" style="stroke-dasharray: 9px 2px 1px"/>
    <path d="M0 0H90"/>`).map(dashOf);
  assert.deepEqual(found, [[[4, 2], 1], [[6, 3], 0], [[5, 5], 0], null, [[9, 2, 1, 9, 2, 1], 0], null]);
});

test("dashes are measured in the shape's own coordinates, pathLength and percentages", () => {
  const [scaled, stated, percent] = load(`
    <path d="M0 0H20" transform="scale(3)" stroke-dasharray="4 2"/>
    <path d="M0 0H90" pathLength="9" stroke-dasharray="1 2" stroke-dashoffset="1"/>
    <path d="M0 0H90" stroke-dasharray="10%"/>`, {}, 'viewBox="0 0 100 100"').map(dashOf);
  assert.deepEqual(scaled, [[12, 6], 0]);
  assert.deepEqual(stated, [[10, 20], 10]);
  assert.deepEqual(percent, [[10, 10], 0]);
  assert.equal(dashOf(load('<path d="M0 0H90" stroke-dasharray="10%"/>')[0]), null, "a percentage of no viewport");
});

test("a dashed circle and a clipped line", () => {
  const [lengths] = dashOf(load('<circle cx="50" cy="50" r="10" stroke-dasharray="4 2"/>')[0]) as [number[], number];
  assert.deepEqual(lengths.map((v) => +v.toFixed(2)), [4, 2]);
  const [clipped] = load('<clipPath id="c"><rect width="50" height="50"/></clipPath><rect width="100" height="50" clip-path="url(#c)" stroke-dasharray="8 4"/>');
  assert.deepEqual(dashOf(clipped), [[8, 4], 0]);
});

test("stroke-miterlimit is read; fidelity: \"svg\" uses 4 without one", () => {
  const body = ["", 'stroke-miterlimit="2"', 'stroke-miterlimit="0.5"', 'stroke-miterlimit="x"'].map((a) => `<path d="M0 0L9 9L9 0" ${a}/>`).join("");
  assert.deepEqual(load(body).map((m) => m.miterLimit), [undefined, 2, undefined, undefined]);
  assert.deepEqual(load(body, { fidelity: "svg" }, 'viewBox="0 0 100 100"').map((m) => m.miterLimit), [4, 2, 4, 4]);
});

test("a file without these is imported as before", () => {
  for (const m of load('<path d="M0 0H90"/><path d="M0 0H90" stroke-dasharray="none"/>')) {
    assert.ok(!Object.hasOwn(m, "strokeDash") && !Object.hasOwn(m, "miterLimit"));
  }
});

test("lists that are not valid leave the line solid", () => {
  for (const bad of ["-1 2", "0", "0 0", "x", "1 x", "NaN", "", ",", "1e999", "inherit"]) {
    assert.equal(load(`<path d="M0 0H90" stroke-dasharray="${bad}"/>`)[0].strokeDash, undefined, bad);
  }
  assert.equal(load('<path d="M5 5" stroke-dasharray="1"/><path d="M5 5H5" stroke-dasharray="1"/>').some((m) => m.strokeDash), false, "no length");
  assert.equal(load('<path d="M0 0H90" stroke-dasharray="1" stroke-dashoffset="x"/>')[0].strokeDash!.offset, 0);
});

test("a hostile file cannot ask for dashes without end", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const tiny = load('<path id="p" d="M0 0H90" stroke-dasharray="1e-9"/><path d="M0 0H90" pathLength="1e300" stroke-dasharray="1"/><path d="M0 0H90" stroke-dasharray="1"/>');
  assert.deepEqual(tiny.map((m) => !!m.strokeDash), [false, false, false]);
  assert.equal(warn.mock.callCount(), 1);
  // Few per shape, but many shapes.
  const many = load('<path d="M0 0H90" stroke-dasharray="0.01"/>'.repeat(40)).filter((m) => m.strokeDash).length;
  assert.equal(many, 22, "4500 each, 100,000 in all");
  const from = performance.now();
  assert.equal(load(`<g stroke-dasharray="${"1 ".repeat(200_000)}">${'<path d="M0 0H90"/>'.repeat(5000)}</g>`).some((m) => m.strokeDash), false, "a list of 200,000");
  assert.ok(performance.now() - from < 5000);
  const huge = load('<path d="M0 0H1e-300" stroke-dasharray="1e300"/>');
  assert.ok(huge.every((m) => !m.strokeDash || m.strokeDash.pattern.every(Number.isFinite)));
});
