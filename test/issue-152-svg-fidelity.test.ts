// #152: SVGMobject reads what the file states (<use>/<symbol>, rounded rects,
// <style> rules, fill-rule, line caps and joins). What the file leaves unset
// keeps ecmanim's look unless `fidelity: "svg"` is given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SVGMobject } from "../src/mobject/svg_mobject.ts";
import { VMobject, VGroup } from "../src/mobject/VMobject.ts";
import { Scene } from "../src/scene/Scene.ts";
import { FadeOut } from "../src/animation/Animation.ts";
import { CanvasRenderer, Camera } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";

const svg = (body: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
// `frame` fixes the scale: a 100x100 box 10 units high, so 1 world unit = 10 SVG units.
const FRAME = '<rect width="100" height="100" fill="none"/>';
const load = (body: string, config: Record<string, unknown> = {}, attrs = "") =>
  new SVGMobject(svg(FRAME + body, attrs), { height: 10, ...config });
/** A mobject's bounds back in SVG units: [x, y, width, height]. */
const box = (m: any) => {
  const { min, max } = m.getBoundingBox();
  return [min[0] * 10 + 50, 50 - max[1] * 10, (max[0] - min[0]) * 10, (max[1] - min[1]) * 10].map((v) => Math.round(v * 1e6) / 1e6 + 0);
};
const shapes = (m: SVGMobject) => m.submobjects.slice(1) as VMobject[];
const fill = (m: any) => m.fillColor.toHex().toLowerCase();

// --- unset attributes ---------------------------------------------------------

test("a file that states none of these is imported as before", () => {
  const m = new SVGMobject(svg('<rect x="1" y="2" width="4" height="2" stroke="#ff0000"/><path d="M0 0H9V9H0ZM3 3H6V6H3Z"/>', 'viewBox="0 0 100 100"'));
  for (const s of m.submobjects as VMobject[]) {
    assert.equal(s.lineCap, "round");
    assert.equal(s.lineJoin, "round");
    assert.equal(s.fillRule, undefined);
    assert.ok(!Object.hasOwn(s, "fillRule"), "no new field on the mobject");
  }
  assert.equal((m.submobjects[0] as VMobject).strokeWidth, 4);
  assert.equal(m.submobjects[0].points.length, 13, "a sharp rect is four straight segments");
  assert.ok(Math.abs(m.getHeight() - 2) < 1e-9, "sized by the shapes, not the viewBox");
});

// --- <use> / <symbol> -----------------------------------------------------------

test("<use> draws its target with x, y, transform and inherited style", () => {
  const [a, b, own] = shapes(load(`
    <defs><rect id="r" width="10" height="20"/><rect id="blue" width="5" height="5" fill="#0000ff"/></defs>
    <use href="#r" x="30" y="40" fill="#ff0000"/>
    <g fill="#00ff00"><use xlink:href="#r" transform="translate(10 0) scale(2)" x="1"/></g>
    <use href="#blue" fill="#ff0000"/>`));
  assert.deepEqual(box(a), [30, 40, 10, 20]);
  assert.equal(fill(a), "#ff0000");
  assert.deepEqual(box(b), [12, 0, 20, 40]);
  assert.equal(fill(b), "#00ff00");
  assert.equal(fill(own), "#0000ff", "the target's own fill wins");
});

test("<use> of a group, of another <use>, and of an element drawn in place", () => {
  const m = load(`
    <g id="pair"><rect width="1" height="1"/><rect x="5" width="1" height="1"/></g>
    <defs><use id="again" href="#pair" y="10"/></defs>
    <use href="#again" x="20"/>`);
  assert.deepEqual(shapes(m).map(box), [[0, 0, 1, 1], [5, 0, 1, 1], [20, 10, 1, 1], [25, 10, 1, 1]]);
});

test("<symbol>: the viewBox is fitted to the <use>'s size and centred", () => {
  const symbol = (more = "") => `<symbol id="s" viewBox="0 0 10 10" ${more}><rect width="10" height="10"/></symbol>`;
  const one = (use: string, more?: string, attrs?: string) => box(shapes(load(symbol(more) + use, {}, attrs))[0]);
  assert.deepEqual(one('<use href="#s" x="10" y="10" width="20" height="20"/>'), [10, 10, 20, 20]);
  assert.deepEqual(one('<use href="#s" width="40" height="20"/>'), [10, 0, 20, 20], "letterboxed");
  assert.deepEqual(one('<use href="#s" width="40" height="20"/>', 'preserveAspectRatio="xMinYMin slice"'), [0, 0, 40, 40]);
  assert.deepEqual(one('<use href="#s" width="40" height="20"/>', 'preserveAspectRatio="none"'), [0, 0, 40, 20]);
  assert.deepEqual(one('<use href="#s"/>', "", 'viewBox="0 0 100 100"'), [0, 0, 100, 100], "without a size, all of the viewport");
  assert.deepEqual(one('<use href="#s"/>'), [0, 0, 10, 10], "no viewport either: as drawn");
  assert.equal(shapes(load(symbol())).length, 0, "a symbol alone draws nothing");
});

test("ids: what a <use> draws is listed under the <use>", () => {
  const m = load('<defs><rect id="r" width="1" height="1"/></defs><rect id="v" width="1" height="1"/><use id="u" href="#r"/><use id="w" href="#v"/>');
  assert.deepEqual([...m.ids.keys()], ["v", "u", "w"]);
  assert.equal(m.byId("v").submobjects.length, 1, "only the original");
});

test("references that loop, are missing or are external draw nothing and do not hang", () => {
  assert.equal(shapes(load('<use id="a" href="#a"/><use href="#nope"/><use href="other.svg#x"/><use/>')).length, 0);
  assert.equal(shapes(load('<g id="g"><rect width="1" height="1"/><use href="#g"/></g>')).length, 1, "inside its own target");
  assert.equal(shapes(load('<defs><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/><rect width="1" height="1"/></g></defs><use href="#a"/>')).length, 1);
});

test("nested <use>s cannot multiply without bound", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const levels = (leaf: string, n: number) => {
    let defs = `<g id="l0">${leaf}</g>`;
    for (let i = 1; i <= n; i++) defs += `<g id="l${i}">${`<use href="#l${i - 1}"/>`.repeat(10)}</g>`;
    return `<defs>${defs}</defs><use href="#l${n}"/><rect id="last" width="1" height="1"/>`;
  };
  const warned = () => { const n = warn.mock.callCount(); warn.mock.resetCalls(); return n; };
  // 13 paths 10,000 times over: few enough <use>s, too many shapes.
  const m = load(levels('<path d="M0 0H1V1Z"/>'.repeat(13), 4));
  assert.match(String(warn.mock.calls[0].arguments[0]), /<use>/);
  assert.equal(warned(), 1);
  assert.ok(m.submobjects.length > 50_000 && m.submobjects.length <= 100_002, String(m.submobjects.length));
  assert.equal(m.byId("last").submobjects.length, 1, "what the file draws in place is still drawn");
  assert.equal(new VGroup(m).getFamily().length, m.submobjects.length + 2, "usable inside another group");
  // Twelve levels, of a shape and of nothing at all.
  assert.ok(load(levels('<path d="M0 0H1V1Z"/>', 12)).submobjects.length <= 100_002);
  assert.equal(warned(), 1);
  assert.equal(shapes(load(levels("", 12))).length, 1);
  assert.equal(warned(), 1);
  // Few shapes with many points each.
  const points = load(levels(`<path d="M0 0${"h1v1".repeat(2000)}"/>`, 3)).submobjects.reduce((n, s) => n + s.points.length, 0);
  assert.ok(points > 1_000_000 && points < 2_000_100, String(points));
  assert.equal(warned(), 1);
  // Below the limits nothing is left out.
  assert.equal(shapes(load(levels('<path d="M0 0H1V1Z"/>'.repeat(3), 3))).length, 3001);
  assert.equal(warned(), 0);
});

test("a file may have more shapes than a call takes arguments", () => {
  const m = load(`<g id="all">${'<path d="M0 0H1"/>'.repeat(130_000)}</g>`);
  assert.equal(m.submobjects.length, 130_001);
  assert.equal(m.byId("all").submobjects.length, 130_000);
  assert.equal(new VGroup(m).getFamily().length, 130_003, "also as part of a group");
});

test("glyphs the way dvisvgm --no-fonts writes them", () => {
  const m = new SVGMobject(`<?xml version='1.0'?><svg version='1.1' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' viewBox='0 0 20 10'>
    <defs><path id='g0-1' d='M0 0L4 0L4 -5L0 -5Z'/></defs>
    <g id='page1'><use x='0' y='8' xlink:href='#g0-1'/><use x='6' y='8' xlink:href='#g0-1'/></g></svg>`);
  assert.equal(m.submobjects.length, 2);
  assert.equal(m.byId("page1").submobjects.length, 2);
});

test("a <clipPath> may hold a <use>", () => {
  const [clipped] = shapes(load(`<defs><rect id="r" x="10" y="10" width="20" height="30"/><clipPath id="c"><use href="#r"/></clipPath></defs>
    <rect width="100" height="100" clip-path="url(#c)"/>`));
  assert.deepEqual(box(clipped), [10, 10, 20, 30]);
});

// --- <rect rx ry> -----------------------------------------------------------------

test("<rect rx ry> has rounded corners", () => {
  const rect = (attrs: string) => shapes(load(`<rect x="10" y="20" width="40" height="20" ${attrs}/>`))[0];
  /** Radii read back from the outline: where it leaves the top and left edges. */
  const radii = (m: any) => {
    const pts = m.points.map((p: number[]) => [p[0] * 10 + 50, 50 - p[1] * 10]);
    const top = pts.filter((_: number[], i: number) => i % 3 === 0).filter((p: number[]) => Math.abs(p[1] - 20) < 1e-6).map((p: number[]) => p[0]);
    const left = pts.filter((_: number[], i: number) => i % 3 === 0).filter((p: number[]) => Math.abs(p[0] - 10) < 1e-6).map((p: number[]) => p[1]);
    return [Math.min(...top) - 10, Math.min(...left) - 20].map((v) => Math.round(v * 1e6) / 1e6);
  };
  assert.deepEqual(radii(rect('rx="4" ry="6"')), [4, 6]);
  assert.deepEqual(radii(rect('rx="4"')), [4, 4], "ry follows rx");
  assert.deepEqual(radii(rect('ry="3"')), [3, 3], "rx follows ry");
  assert.deepEqual(radii(rect('rx="999"')), [20, 10], "at most half the side");
  const m = rect('rx="4" ry="6"');
  assert.deepEqual(box(m), [10, 20, 40, 20], "the same box");
  assert.deepEqual(m.points[0], m.points[m.points.length - 1], "closed");
  assert.equal((m.points.length - 1) % 3, 0);
  const sharp = rect("").points;
  for (const attrs of ['rx="0"', 'rx="0" ry="5"', 'rx="-1"', 'rx="auto"']) assert.deepEqual(rect(attrs).points, sharp, attrs);
});

// --- <style> ----------------------------------------------------------------------

test("<style> rules by class, id and tag, in cascade order", () => {
  const m = load(`
    <style>/* x > y */ @import url("a.css"); @media print { .a { fill: #999999 } }
      #i { fill: #000001 } .a, .none { fill: #0000ff; stroke: #00ff00; stroke-width: 7 }
      path { fill: #ff0000 } path.b { fill: #aaaaaa } .c { fill: #111111 !important }
      g .d { fill: #123456 } .e:hover { fill: #123456 }</style>
    <path d="M0 0H1V1Z"/>
    <path d="M0 0H1V1Z" class="a" fill="#777777"/>
    <path d="M0 0H1V1Z" class="a b"/>
    <path d="M0 0H1V1Z" class="a" id="i"/>
    <path d="M0 0H1V1Z" class="a" style="fill:#222222"/>
    <path d="M0 0H1V1Z" class="c" style="fill:#222222"/>
    <g><path d="M0 0H1V1Z" class="d"/></g>
    <circle r="1" class="e"/>`);
  assert.deepEqual(shapes(m).map(fill), [
    "#ff0000", // tag
    "#0000ff", // class over tag and over the attribute
    "#aaaaaa", // tag and class over class
    "#000001", // id over class
    "#222222", // inline style over rules
    "#111111", // !important over inline style
    "#ff0000", // a selector with a combinator is not used
    "#000000", // nor one with a pseudo-class
  ]);
  assert.equal(shapes(m)[1].strokeWidth, 7);
});

test("<style>: CDATA, inheritance from a group, inherit, and gradient stops", () => {
  const m = load(`<style type="text/css"><![CDATA[ .st0{fill:#00ff00;} .p{fill:inherit} .s{stop-color:#ff0000} .f{fill:url(#g)} ]]></style>
    <linearGradient id="g"><stop class="s"/><stop offset="1" stop-color="#0000ff"/></linearGradient>
    <g class="st0"><rect width="1" height="1"/><rect class="p" fill="#ffffff" width="1" height="1"/></g>
    <rect class="f" width="1" height="1"/>`);
  const [a, b, g] = shapes(m);
  assert.equal(fill(a), "#00ff00");
  assert.equal(fill(b), "#00ff00");
  assert.deepEqual(g.gradientColors!.map((c) => c.toHex().toLowerCase()), ["#ff0000", "#0000ff"]);
});

test("<style>: !important however it is spaced, and unclosed comments", () => {
  const one = (css: string) => fill(shapes(load(`<style>${css}</style><rect width="1" height="1" class="a" style="fill:#222222"/>`))[0]);
  for (const flag of ["!important", " !important", "\n ! IMPORTANT ", "  !\timportant"]) assert.equal(one(`.a{fill:#ff0000${flag}}`), "#ff0000", JSON.stringify(flag));
  for (const not of ["important", "! importants", "!important x"]) assert.equal(one(`.a{fill:#ff0000 ${not}}`), "#222222", not);
  assert.equal(one(".a{fill:#ff0000 !important} /* .a{fill:#00ff00 !important}"), "#ff0000", "an unclosed comment runs to the end");
  assert.equal(one("/* a */.a{/**/fill:/* b */#ff0000/* c */!important}"), "#ff0000");
});

test("<style> is read in linear time", () => {
  const ms = (css: string) => {
    const from = performance.now();
    load(`<style>${css}</style><rect width="1" height="1"/>`);
    return performance.now() - from;
  };
  // Each took seconds to minutes when quadratic.
  assert.ok(ms(`.a{fill:x${" ".repeat(200_000)}x}`) < 1000, "spaces before a missing !important");
  assert.ok(ms(`.a{fill:x!${" ".repeat(200_000)}x}`) < 1000, "spaces after the !");
  assert.ok(ms("/*".repeat(200_000)) < 1000, "unclosed comments");
});

test("config colours still win over <style>", () => {
  const [m] = shapes(load('<style>.a{fill:#00ff00}</style><rect class="a" width="1" height="1"/>', { fillColor: "#ff00ff" }));
  assert.equal(fill(m), "#ff00ff");
});

// --- fill-rule, caps, joins ---------------------------------------------------------

test("explicit fill-rule, stroke-linecap and stroke-linejoin are read, from any place a style can be", () => {
  const [a, b, c, d] = shapes(load(`<style>.k{stroke-linecap:square}</style>
    <path d="M0 0H1V1Z" fill-rule="nonzero" stroke-linecap="butt" stroke-linejoin="miter"/>
    <g style="fill-rule: evenodd; stroke-linejoin: bevel"><path d="M0 0H1V1Z" class="k"/></g>
    <path d="M0 0H1V1Z" fill-rule="wrong" stroke-linecap="wrong" stroke-linejoin="arcs"/>
    <rect width="9" height="9" clip-path="url(#c)" stroke-linecap="butt" stroke-linejoin="bevel"/>
    <clipPath id="c"><rect width="5" height="5"/></clipPath>`));
  assert.deepEqual([a.fillRule, a.lineCap, a.lineJoin], ["nonzero", "butt", "miter"]);
  assert.deepEqual([b.fillRule, b.lineCap, b.lineJoin], ["evenodd", "square", "bevel"]);
  assert.deepEqual([c.fillRule, c.lineCap, c.lineJoin], [undefined, "round", "round"], "unknown values are ignored");
  assert.deepEqual([d.lineCap, d.lineJoin], ["butt", "bevel"], "kept through a clip");
});

/** Two nested squares wound the same way: a hole under evenodd, solid under nonzero. */
const nested = (fillRule?: CanvasFillRule) => {
  const m = new VMobject({ fillOpacity: 1, strokeWidth: 0, fillRule });
  for (const r of [2, 1]) {
    m.startNewPath([-r, -r, 0]);
    for (const p of [[r, -r, 0], [r, r, 0], [-r, r, 0], [-r, -r, 0]]) m.addLineTo(p);
  }
  return m;
};

test("both renderers read fillRule, and keep their own rule when it is unset", () => {
  const camera = new Camera({ pixelWidth: 64, pixelHeight: 36 });
  const canvasRule = (m: VMobject) => {
    const used: string[] = [];
    const ctx: any = new Proxy({ fill: (rule: string) => used.push(rule) }, {
      get: (t: any, k) => (k in t ? t[k] : () => {}), set: () => true,
    });
    new CanvasRenderer(ctx, camera).drawVMobject(m);
    return used;
  };
  const svgRule = (m: VMobject) => /fill-rule="(\w+)"/.exec(new SVGRenderer(camera).drawVMobject(m)!)![1];
  assert.deepEqual([canvasRule(nested()), svgRule(nested())], [["evenodd"], "nonzero"]);
  for (const rule of ["evenodd", "nonzero"] as const) {
    assert.deepEqual([canvasRule(nested(rule)), svgRule(nested(rule))], [[rule], rule]);
    assert.equal(nested(rule).copy().fillRule, rule, "copied");
  }
  const outlined = nested("evenodd");
  outlined.strokeWidth = 2;
  assert.equal(svgRule(outlined), "evenodd", "with a stroke");
});

test("an explicit fillRule is part of the cache key, of a wait() and of a play()", async () => {
  const hashes = async (fillRule?: CanvasFillRule) => {
    const s = new Scene({ fps: 30 });
    const m = nested(fillRule);
    s.add(new VGroup(new VMobject(), m));
    await s.wait(0.1);
    await s.play(new FadeOut(s.mobjects[0], { runTime: 0.1 }));
    return s.playRecords.map((r) => r.hash);
  };
  const [unset, even, non] = [await hashes(), await hashes("evenodd"), await hashes("nonzero")];
  for (const i of [0, 1]) assert.equal(new Set([unset[i], even[i], non[i]]).size, 3, ["wait", "play"][i]);
  assert.deepEqual(await hashes("evenodd"), even);
  // Recorded without fillRule; again for #268, which put the stroke (here: none) in the key.
  assert.deepEqual(unset, ["7d81c4e2", "a8cf6103"], "fillRule is only in the keys that have one");
});

// --- fidelity: "svg" -------------------------------------------------------------------

test('fidelity: "svg" uses the SVG defaults, and what the file states still wins', () => {
  const [a, b] = new SVGMobject(svg(`<path d="M0 0H9V9Z" stroke="#ff0000"/>
    <path d="M0 0H9V9Z" stroke="#ff0000" stroke-width="3" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="bevel"/>`), { fidelity: "svg" }).submobjects as VMobject[];
  assert.deepEqual([a.fillRule, a.lineCap, a.lineJoin, a.strokeWidth], ["nonzero", "butt", "miter", 1]);
  assert.deepEqual([b.fillRule, b.lineCap, b.lineJoin, b.strokeWidth], ["evenodd", "round", "bevel", 3]);
});

test('fidelity: "svg" sizes and places the document box', () => {
  const at = (attrs: string, config: Record<string, unknown>) => {
    const { min, max } = new SVGMobject(svg('<rect x="10" y="10" width="20" height="20"/>', attrs), { fidelity: "svg", ...config }).getBoundingBox();
    return [min[0], min[1], max[0], max[1]].map((v) => Math.round(v * 1e6) / 1e6 + 0);
  };
  assert.deepEqual(at('viewBox="0 0 100 50"', { height: 5 }), [-4, -0.5, -2, 1.5], "the margins stay");
  assert.deepEqual(at('viewBox="0 0 100 50"', { width: 5, point: [1, 1, 0] }), [-1, 0.75, 0, 1.75]);
  assert.deepEqual(at('viewBox="10 10 20 20"', {}), [-1, -1, 1, 1], "default height 2, viewBox origin");
  assert.deepEqual(at('width="100" height="50"', { height: 5 }), [-4, -0.5, -2, 1.5], "width and height without a viewBox");
  assert.deepEqual(at('viewBox="10 10 20 20" width="200" height="100"', { height: 5 }), [-2.5, -2.5, 2.5, 2.5], "letterboxed in a wider document");
  assert.deepEqual(at('width="100%" height="100%"', { height: 5 }), [-2.5, -2.5, 2.5, 2.5], "no box declared: by the shapes");
});
