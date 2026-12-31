// Files with data that is not valid: read up to there, and in time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as E from "../src/node.ts";
import { polystarPath } from "../src/loaders/lottie_loader.ts";

const ends = (d: string) => E.parsePathToSubpaths(d).map((sp) => [sp.length, ...sp.at(-1)!.slice(0, 2)]);

/** Runs `code` in another process with a time limit, which a loop in this one would not see. */
function inTime(file: string, code: string): string {
  const url = new URL(`../src/${file}`, import.meta.url).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(${code}))`], { timeout: 30_000, encoding: "utf8" });
  assert.equal(run.error, undefined, `${code}: no result in time`);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

test("a path that goes on with numbers after Z is read up to there", () => {
  assert.equal(inTime("mobject/svg_path.ts", 'm.parsePathToSubpaths("M0 0H5Z 5 5L9 9").map((sp) => sp.length)'), "[7]");
});

test("path data is read up to where it is not valid", () => {
  assert.deepEqual(ends("M1 2L3 4L5"), [[4, 3, 4]], "a number is missing at the end");
  assert.deepEqual(ends("M1 2L3 4C5 6 L7 8"), [[4, 3, 4]], "and before a command");
  assert.deepEqual(ends("M1 2L3 4M5"), [[4, 3, 4]]);
  for (const d of ["", "M", "M1", "L1 2", "H5", "C1 2 3 4 5 6", "A1 1 0 0 1 2 2", "Z", "5 5"]) assert.deepEqual(ends(d), [], d);
  const svg = new E.SVGMobject('<svg viewBox="0 0 9 9"><path d="L1 2"/><path d="M1 1H5V5L2"/><rect width="9" height="9"/></svg>');
  assert.equal(svg.submobjects.length, 2);
});

test("the flags of an arc need no space after them", () => {
  const long = E.parsePathToSubpaths("M1 2A3 3 0 0 1 4 5A3 3 0 1 0 -.5 6L7 8");
  assert.deepEqual(E.parsePathToSubpaths("M1 2A3 3 0 014 5A3 3 0 10-.5 6L7 8"), long);
  assert.deepEqual(E.parsePathToSubpaths("M1 2A3 3 0 014 5 3 3 0 1 0-.5 6L7 8"), long);
  assert.deepEqual(E.parsePathToSubpaths("M1 2A3 3 0 01.5.5 3 3 0 1010 11"), E.parsePathToSubpaths("M1 2A3 3 0 0 1 .5 .5A3 3 0 1 0 10 11"));
  assert.deepEqual(E.parsePathToSubpaths("M1 2A10 11 10 0 1 10 11"), E.parsePathToSubpaths("M1 2A10,11,10,0,1,10,11"));
});

test("a radial gradient is found by its id, with quotes and spaces", () => {
  for (const url of ["url(#a b)", "url(\"#a b\")", "url( '#a b' )", 'url(#a b  )']) {
    const q = url.includes('"') ? "'" : '"';
    const svg: any = new E.SVGMobject(`<svg viewBox="0 0 9 9"><radialGradient id="a b"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient><rect width="9" height="9" fill=${q}${url}${q}/></svg>`);
    assert.equal(svg.submobjects[0].gradientColors?.length, 2, url);
  }
});

test("a url() without its end is read in time", () => {
  assert.equal(inTime("mobject/svg_mobject.ts", 'new m.SVGMobject(`<svg><radialGradient id="a"><stop/></radialGradient><rect width="9" height="9" stroke="red" fill="url(#a${" ".repeat(200_000)}b"/><rect width="9" height="9"/></svg>`).submobjects.length'), "2");
});

test("colors and transforms: as before", () => {
  const same = (a: string, b: string) => assert.deepEqual(E.Color.parse(a), E.Color.parse(b), a);
  same("rgb( 255 , 0, 0 )", "#ff0000");
  same("rgba(255 0 0 / 50%)", "rgba(255,0,0,0.5)");
  same("hsl( 120deg 100% 50% )", "#00ff00");
  assert.deepEqual(E.parseTransform("translate( 1 , 2 ) scale(3)"), [3, 0, 0, 3, 1, 2]);
  assert.deepEqual(E.parseTransform("translate(translate(1 2)"), [1, 0, 0, 1, 1, 2]);
});

test("a clip-path is left out where a transform has no usable numbers", () => {
  const svg = new E.SVGMobject('<svg viewBox="0 0 9 9"><clipPath id="c"><rect width="5" height="5"/></clipPath><rect width="9" height="9" transform="translate(x)scale(-)" clip-path="url(#c)"/></svg>');
  assert.equal(svg.submobjects.length, 1);
});

const lottie = (layers: any[], assets: any[] = []) => ({ v: "5", fr: 30, ip: 0, op: 30, w: 100, h: 100, assets, layers });
const shapes = (...items: any[]) => ({ ty: 4, ip: 0, op: 30, ks: {}, shapes: items });
const count = (m: any): number => m.getFamily().filter((x: any) => x.points.length > 0).length;
const el = { ty: "el", p: { k: [0, 0] }, s: { k: [9, 9] } }, fl = { ty: "fl", c: { k: [1, 0, 0, 1] } };

test("Lottie: repeaters, stars and precomps have limits, and say so", () => {
  const three = E.loadLottie(lottie([shapes(el, fl, { ty: "rp", c: { k: 3 }, tr: {} })]));
  assert.equal(count(three), 3);
  assert.deepEqual(three.warnings, []);
  const many = E.loadLottie(lottie([shapes(el, fl, { ty: "rp", c: { k: 30_000 }, tr: {} })]));
  assert.equal(count(many), 20_000);
  assert.match(many.warnings.join(), /repeater/);
  const comp = { ty: 0, refId: "p", ip: 0, op: 30, ks: {} };
  const nested = E.loadLottie(lottie([comp], [{ id: "p", layers: [comp, comp, comp] }]));
  assert.match(nested.warnings.join(), /more than 10000 layers/);
  const star = (points: number) => E.loadLottie(lottie([shapes({ ty: "sr", sy: 2, pt: { k: points }, p: { k: [0, 0] }, or: { k: 9 } }, fl)])).warnings;
  assert.deepEqual(star(10_000), []);
  assert.match(star(1e15).join(), /more than 10000 points/);
  // The limits are an option, and the warning says which one.
  const poly = { ty: "sr", sy: 2, pt: { k: 50 }, p: { k: [0, 0] }, or: { k: 9 } };
  let m = E.loadLottie(lottie([shapes(poly, fl)]), { limits: { starPoints: 20 } });
  assert.match(m.warnings.join(), /more than 20 points/);
  m = E.loadLottie(lottie([shapes(poly, poly, poly, fl)]), { limits: { points: 100 } });
  assert.match(m.warnings.join(), /more than 100 points in a frame/);
  assert.equal(count(m), 1);
  assert.match(E.loadLottie(lottie([shapes(...Array(100).fill({ ...poly, pt: { k: 10_000 } }), fl)])).warnings.join(), /more than 2000000 points in a frame/);
  assert.ok(m.getFamily().filter((x: any) => x.points?.length).every((x: any) => x.fillOpacity === 1), "what is drawn has its fill");
  const rp = { ty: "rp", c: { k: 3 }, tr: { p: { k: [5, 0] } } };
  assert.equal(count(E.loadLottie(lottie([shapes(poly, fl, rp)]))), 3);
  m = E.loadLottie(lottie([shapes(poly, fl, rp), shapes(poly, fl, rp)]), { limits: { repeatedShapes: 3 } });
  assert.match(m.warnings.join(), /repeater/);
  assert.equal(count(m), 4, "what a repeater over the limit repeats is still there");
  let group: any = { ty: "gr", it: [poly, fl] };
  for (let i = 0; i < 400; i++) group = { ty: "gr", it: [group] };
  assert.equal(count(E.loadLottie(lottie([shapes(group)]))), 1);
  for (let i = 0; i < 3000; i++) group = { ty: "gr", it: [group] };
  assert.match(E.loadLottie(lottie([shapes(group)])).warnings.join(), /nested deeper/);
  m = E.loadLottie(lottie([null, shapes(poly, fl)]));
  assert.equal(count(m), 1);
  assert.match(m.warnings.join(), /layer without data/);
  // These count as well.
  const drawnOften = (layer: any): any => E.loadLottie(lottie(Array(49).fill({ ty: 0, refId: "p" }), [{ id: "p", layers: Array(100).fill(layer) }]));
  const n = 3000, corners = Array.from({ length: n }, (_, i) => [i % 9, i % 7]), none = corners.map(() => [0, 0]);
  const mask = { mode: "a", pt: { k: { v: corners, i: none, o: none, c: true } } };
  const dot = { ty: "sh", ks: { k: { v: [[0, 0]], i: [[0, 0]], o: [[0, 0]] } } };
  const gradient = { ty: "gf", t: 1, s: { k: [0, 0] }, e: { k: [9, 0] }, g: { p: n, k: { k: Array(4 * n).fill(1) } } };
  for (const layer of [
    { ty: 3, masksProperties: [mask] }, { ty: 3, masksProperties: Array(n).fill({ ...mask, mode: "s" }) }, shapes(poly, gradient), shapes(...Array(n).fill(dot)),
    shapes(...Array.from({ length: n }, (_, i) => ({ ty: `x${i}` }))), { ty: 5, t: { d: { k: [{ s: { t: "a".repeat(n), s: 9 } }] } } },
  ]) assert.match(drawnOften(layer).warnings.join(), /more than|unsupported shape/);
  // Many parents, and many mattes in a row.
  assert.deepEqual(E.loadLottie(lottie(Array.from({ length: 8000 }, (_, i) => ({ ty: 3, ind: i, parent: i + 1 })))).warnings, []);
  assert.match(E.loadLottie(lottie(Array(3000).fill({ ...shapes(poly, fl), tt: 1 }))).warnings.join(), /track mattes/);
  // Whole numbers; what is not a number of 1 or more counts as not given.
  assert.match(E.loadLottie(lottie([shapes(poly, fl)]), { limits: { starPoints: 20.9 } }).warnings.join(), /more than 20 points/);
  for (const bad of [NaN, -1, 0, 0.9, "x", null]) {
    const m = E.loadLottie(lottie([shapes(poly, fl, rp)]), { limits: { layers: bad, starPoints: bad, points: bad, repeatedShapes: bad, repeatedPoints: bad } } as any);
    assert.deepEqual([count(m), m.warnings], [3, []]);
  }
  assert.equal(count(E.loadLottie(lottie([shapes(poly, fl, { ...rp, c: { k: 150_000 } })]), { limits: { starPoints: 1, repeatedShapes: 200_000 } })), 150_000);
  // Over the limit the transforms of the groups still apply.
  let moved: any = { ty: "gr", it: [{ ...poly, pt: { k: 10_000 } }, { ...poly, pt: { k: 10_000 } }, fl] };
  for (let i = 0; i < 100; i++) moved = { ty: "gr", it: [moved, { ty: "tr", p: { k: [1, 0] } }] };
  const at = (x: number) => shapes({ ...poly, p: { k: [x, 0] } }, fl);
  const layers = E.loadLottie(lottie([at(0), at(200), shapes(moved)])).submobjects[0].submobjects.map((l: any) => l.getCenter()[0]).sort((a: number, b: number) => a - b);
  assert.ok(Math.abs((layers[1] - layers[0]) / (layers[2] - layers[0]) - 0.5) < 1e-3, layers.join());
  assert.equal(polystarPath({ type: 2, points: 5, position: [0, 0], outerRadius: 1 }).v.length, 5);
  assert.equal(polystarPath({ type: 2, points: Infinity, position: [0, 0], outerRadius: 1 }).v.length, 10_000);
});

test("Lottie: keyframes and points that are missing", () => {
  const path = { v: [[0, 0], null, [9, 9]], i: [null, [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true };
  assert.equal(count(E.loadLottie(lottie([shapes({ ty: "sh", ks: { k: path } }, fl)]))), 1);
  assert.equal(count(E.loadLottie(lottie([shapes({ ...el, p: { a: 1, k: [{ t: -1 }] } }, fl)]))), 1);
});
