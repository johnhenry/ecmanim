// #152: dashed strokes and miter limits, on any VMobject and from SVG files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { SVGMobject } from "../src/mobject/svg_mobject.ts";
import { VMobject, VGroup } from "../src/mobject/VMobject.ts";
import { Circle, Line, Square } from "../src/mobject/geometry.ts";
import { alwaysRedraw } from "../src/mobject/value_tracker.ts";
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

test("numbers too large for the canvas do not stop the render", () => {
  const px = (attrs: string) => {
    const [m] = load(`<path d="M0 50H100" stroke="#fff" stroke-linecap="butt" ${attrs}/>`);
    m.strokeWidth = 80;
    const runs = painted(m);
    assert.doesNotMatch(new SVGRenderer(camera()).drawVMobject(m)!, /NaN|Infinity/);
    return runs;
  };
  const solid = [[-50, 50]];
  assert.deepEqual(px('stroke-dasharray="1e39 1e39"'), solid);
  assert.deepEqual(px('stroke-dasharray="1e39%"'), solid);
  assert.deepEqual(px('stroke-dasharray="1e308 1e308"'), solid);
  assert.deepEqual(px('stroke-dasharray="5" pathLength="1e-40"'), solid);
  assert.deepEqual(px('stroke-dasharray="30 1e39"'), [[-50, -20]], "one dash, then the gap");
  assert.deepEqual(px('stroke-dasharray="1e12 30 10 20" stroke-dashoffset="1e12"'), [[-20, -10], [10, 50]], "starts at the end of the long dash");
  assert.deepEqual(px('stroke-dasharray="1e12 30" stroke-dashoffset="-20"'), [[-30, 50]]);
  for (const offset of ["1e39", "-1e39", "1e300"]) assert.ok(px(`stroke-dasharray="20" stroke-dashoffset="${offset}"`).length > 1, offset);
  assert.deepEqual(px('stroke-dasharray="20" stroke-dashoffset="4e7"'), px('stroke-dasharray="20"'));
  assert.doesNotThrow(() => px('stroke-miterlimit="1e39" stroke-dasharray="20"'));
});

test("an offset beyond a long pattern shows the same as within it", () => {
  // Every start in a pattern longer than the line, against the plain sum of lengths.
  const pattern = [3, 12, 14, 2], period = 31;
  for (let offset = -40; offset < 70; offset += 1) {
    const expected: number[][] = [];
    for (let x = 0; x < 10; x++) {
      let at = (((x + offset) % period) + period) % period, i = 0;
      while (at >= pattern[i]) at -= pattern[i++];
      if (i % 2) continue;
      const last = expected[expected.length - 1];
      if (last && last[1] === 10 * x - 50) last[1] += 10;
      else expected.push([10 * x - 50, 10 * x - 40]);
    }
    assert.deepEqual(painted(line().setDash(pattern, offset)), expected, `offset ${offset}`);
  }
});

test("dashes too fine to be seen are a line as faint as they are on average", () => {
  const dashes = (m: VMobject) => [attr(m, "stroke-dasharray") !== undefined, Number(attr(m, "stroke-opacity"))];
  const thin = (lengths: number[], config = {}) => line({ strokeWidth: 4, ...config }).setDash(lengths);
  assert.deepEqual(dashes(thin([0.03])), [true, 1], "0.6 px for a dash and its gap");
  assert.deepEqual(dashes(thin([0.02])), [false, 0.5], "0.4 px");
  assert.deepEqual(dashes(thin([0.004, 0.036])), [false, 0.1]);
  assert.deepEqual(dashes(thin([0.004, 0.036], { strokeOpacity: 0.5, opacity: 0.5 })), [false, 0.025]);
  // Caps make the dashes longer, here by the 0.37 px of the stroke's width.
  assert.deepEqual(dashes(thin([0.004, 0.036], { lineCap: "square" })), [false, 1]);
  assert.deepEqual(dashes(thin([0.004, 0.036], { lineCap: "round" })), [false, 0.827]);
  assert.ok(Math.abs(Number(dashes(thin([0.004, 0.036], { lineCap: "square", strokeWidth: 1 }))[1]) - (0.04 + 100 / 1080) / 0.4) < 0.01);
  const wide = line({ strokeWidth: 4000 });
  assert.equal(attr(wide, "stroke-width"), "370.37", "px");
  assert.ok(attr(wide.setDash(0.3), "stroke-dasharray"));
  assert.equal(attr(wide.setDash(0.18), "stroke-dasharray"), undefined);
  // The picture on both sides of the limit is about as bright.
  const brightness = (d: number) => {
    const canvas = createCanvas(200, 100), ctx = canvas.getContext("2d");
    new CanvasRenderer(ctx as any, camera()).drawVMobject(line().setDash([d, 9 * d]));
    const row = ctx.getImageData(60, 50, 80, 1).data;
    return row.reduce((sum, v, i) => sum + (i % 4 === 3 ? v : 0), 0) / 80 / 255;
  };
  assert.ok(Math.abs(brightness(0.0049) - 0.1) < 0.01, String(brightness(0.0049)));
  assert.ok(Math.abs(brightness(0.0052) - 0.1) < 0.06, String(brightness(0.0052)));
});

/** How many of `mobs` a frame of 1920x1080 draws dashed. */
const dashedInFrame = (mobs: VMobject[], frames = 1, options = {}) => {
  const canvas = createCanvas(1920, 1080), ctx = canvas.getContext("2d");
  const set = ctx.setLineDash.bind(ctx), counts: number[] = [];
  let count = 0;
  ctx.setLineDash = (d: number[]) => { if (d.length) count++; set(d); };
  const renderer = new CanvasRenderer(ctx as any, new Camera({ pixelWidth: 1920, pixelHeight: 1080, ...options } as any));
  for (let f = 0; f < frames; f++) { count = 0; renderer.renderScene(mobs); counts.push(count); }
  return counts;
};

test("a frame has a limit for dashes times stroke width", () => {
  let d = "M50 50", seed = 1;
  const next = () => ((seed = (seed * 16807) % 2147483647) % 1000) / 10;
  for (let i = 0; i < 300; i++) d += `L${next()} ${next()}`;
  const from = performance.now();
  for (const width of [90, 300, 1200]) {
    const two = new SVGMobject(svg(`<path d="${d}" fill="none" stroke="red" stroke-width="${width}" pathLength="9990" stroke-dasharray=".5"/>`.repeat(2), 'viewBox="0 0 100 100"'), { height: 8 });
    assert.deepEqual([two.submobjects.length, ...dashedInFrame([two])], [2, 0]);
  }
  assert.ok(performance.now() - from < 10_000, "took 33 s");
  // Each within the limit, together not: the first ones are dashed, the same in every frame.
  const lines = () => Array.from({ length: 40 }, (_, i) => new Line([-5, i / 10 - 2, 0], [5, i / 10 - 2, 0], { strokeWidth: 30, lineCap: "butt" }).setDash(0.01));
  const [first, ...others] = dashedInFrame(lines(), 3);
  assert.ok(first > 5 && first < 40, String(first));
  assert.deepEqual(others, [first, first]);
  assert.deepEqual(dashedInFrame(lines().map((m) => new VGroup(m)) as any, 1), [first]);
  // Ordinary dashes are far from it, also many of them.
  const plain = Array.from({ length: 500 }, (_, i) => new Line([-7, i / 70 - 3.5, 0], [7, i / 70 - 3.5, 0], { strokeWidth: 2 }).setDash(0.1));
  assert.deepEqual(dashedInFrame(plain), [500]);
});

test("dashes outside the picture count little: zooming in keeps them", () => {
  const long = new Line([-2000, 0, 0], [2000, 0, 0], { strokeWidth: 400, lineCap: "butt" }).setDash(0.5);
  assert.deepEqual(dashedInFrame([long]), [1]);
});

test("a shape that takes over another's style takes over that it is solid", async () => {
  const plain = () => new Square(), set = (m: VMobject) => { m.setDash(0.2); m.miterLimit = 2; m.fillRule = "nonzero"; return m; };
  const check = (m: any, how: string) => assert.deepEqual([m.strokeDash, m.miterLimit, m.fillRule], [undefined, undefined, undefined], how);
  check(set(plain()).become(plain()), "become");
  const saved = plain();
  saved.saveState();
  check(set(saved).restore(), "restore");
  const scene = new Scene(), inScene = plain();
  scene.add(inScene);
  const state = scene.saveState();
  set(inScene);
  scene.restoreState(state);
  check(inScene, "restoreState");
  let dashed = true;
  const redrawn = alwaysRedraw(() => (dashed ? set(plain()) : plain()));
  dashed = false;
  redrawn.update(0.1);
  check(redrawn, "alwaysRedraw");
  const other = plain().become(set(plain())) as VMobject;
  assert.ok(other.strokeDash && other.miterLimit === 2 && other.fillRule === "nonzero", "and what it has");
});

test("miterLimit is a finite number from 1 up", () => {
  for (const bad of [-1, 0, 0.5, NaN, Infinity]) assert.throws(() => new Square({ miterLimit: bad }), RangeError, String(bad));
  assert.equal(new Square({ miterLimit: undefined }).miterLimit, undefined);
  const m = line();
  m.miterLimit = -1; // assigned later: not drawn
  assert.equal(attr(m, "stroke-miterlimit"), undefined);
});

test("a hostile file cannot ask for dashes without end", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const tiny = load('<path id="p" d="M0 0H90" stroke-dasharray="1e-9"/><path d="M0 0H90" pathLength="1e300" stroke-dasharray="1"/><path d="M0 0H90" stroke-dasharray="1"/>');
  assert.deepEqual(tiny.map((m) => !!m.strokeDash), [false, false, true], "the normal line keeps its dashes");
  assert.equal(warn.mock.callCount(), 1);
  // Few per shape, but many shapes.
  const many = load('<path d="M0 0H90" stroke-dasharray="0.01"/>'.repeat(40)).filter((m) => m.strokeDash).length;
  assert.equal(many, 4, "4500 each, 20,000 in all");
  // Long lists that hardly dash at all.
  const lists = load(`<g stroke-dasharray="${"9999 ".repeat(999)}">${'<path d="M0 0H90"/>'.repeat(1000)}</g>`).filter((m) => m.strokeDash).length;
  assert.equal(lists, 250, "1998 numbers each, 500,000 in all");
  const from = performance.now();
  assert.equal(load(`<g stroke-dasharray="${"1 ".repeat(200_000)}">${'<path d="M0 0H90"/>'.repeat(5000)}</g>`).some((m) => m.strokeDash), false, "a list of 200,000");
  assert.ok(performance.now() - from < 5000);
  const huge = load('<path d="M0 0H1e-300" stroke-dasharray="1e300"/>');
  assert.ok(huge.every((m) => !m.strokeDash || m.strokeDash.pattern.every(Number.isFinite)));
});
