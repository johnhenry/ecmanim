// #257: CSS colour names and currentColor in SVG files, which came out black.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SVGMobject } from "../src/mobject/svg_mobject.ts";
import type { VMobject } from "../src/mobject/VMobject.ts";

const RECT = 'width="1" height="1"';
const shapes = (body: string, config = {}) => new SVGMobject(`<svg>${body}</svg>`, config).submobjects as VMobject[];
const fill = (body: string) => shapes(body)[0].fillColor.toHex();

test("a CSS name is that colour, wherever the file gives it", () => {
  assert.equal(fill(`<rect ${RECT} fill="red"/>`), "#ff0000");
  assert.equal(fill(`<rect ${RECT} fill=" SteelBlue "/>`), "#4682b4");
  assert.equal(fill(`<rect ${RECT} style="fill:steelblue"/>`), "#4682b4");
  assert.equal(fill(`<style>.a{fill:tomato}</style><rect ${RECT} class="a"/>`), "#ff6347");
  assert.equal(fill(`<g fill="rebeccapurple"><rect ${RECT}/></g>`), "#663399");
  const [m] = shapes(`<rect ${RECT} fill="none" stroke="teal"/>`);
  assert.deepEqual([m.fillOpacity, m.strokeColor.toHex(), m.strokeOpacity], [0, "#008080", 1]);
  const [g] = shapes(`<defs><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="navy"/></linearGradient></defs><rect ${RECT} fill="url(#g)"/>`);
  assert.deepEqual(g.gradientColors!.map((c) => c.toHex()), ["#ff0000", "#000080"]);
});

test("currentColor is the color property, inherited, and black without one", () => {
  assert.equal(fill(`<rect ${RECT} fill="currentColor"/>`), "#000000");
  assert.equal(fill(`<rect ${RECT} fill="currentColor" color="red"/>`), "#ff0000");
  assert.equal(fill(`<g color="red"><rect ${RECT} fill="currentColor"/></g>`), "#ff0000");
  assert.equal(fill(`<g fill="currentColor" color="red"><rect ${RECT} style="color:#0000ff"/></g>`), "#0000ff");
  assert.equal(fill(`<g color="red"><rect ${RECT} color="currentColor" fill="currentColor"/></g>`), "#ff0000");
  assert.equal(shapes(`<g color="teal"><rect ${RECT} stroke="currentColor"/></g>`)[0].strokeColor.toHex(), "#008080");
  assert.equal(fill(`<rect ${RECT} color="red"/>`), "#000000", "color alone paints nothing");
});

test("inherit is the parent's value", () => {
  assert.equal(fill(`<g fill="red"><rect ${RECT} fill="inherit"/></g>`), "#ff0000");
  assert.equal(fill(`<g fill="red"><rect ${RECT} fill="blue" style="fill:inherit"/></g>`), "#ff0000");
  assert.equal(fill(`<style>.a{fill:inherit} #b{fill:lime}</style><g fill="red"><rect ${RECT} id="b" class="a"/></g>`), "#00ff00");
});

test("the notations that worked still do, and an unknown name is still black", () => {
  for (const [value, hex] of [
    ["#ff0000", "#ff0000"], ["#f00", "#ff0000"], ["ff0000", "#ff0000"], ["f00", "#ff0000"],
    ["rgb(255,0,0)", "#ff0000"], ["hsl(120,100%,50%)", "#00ff00"], ["notacolour", "#000000"],
  ]) assert.equal(fill(`<rect ${RECT} fill="${value}"/>`), hex, value);
  assert.equal(shapes(`<rect ${RECT} fill="transparent"/>`)[0].fillOpacity, 0);
  assert.equal(shapes(`<rect ${RECT} fill="red"/>`, { fillColor: "#123456" })[0].fillColor.toHex(), "#123456", "the option wins");
});

test("!important in a style attribute is read, and wins over a rule's", () => {
  assert.equal(fill(`<rect ${RECT} style="fill:red !important"/>`), "#ff0000");
  assert.equal(fill(`<rect ${RECT} style="fill:#f9f!important;stroke:#333"/>`), "#ff99ff");
  assert.equal(fill(`<style>.a{fill:blue !important}</style><rect ${RECT} class="a" style="fill:red !important"/>`), "#ff0000");
  assert.equal(fill(`<style>.a{fill:blue !important}</style><rect ${RECT} class="a" style="fill:red"/>`), "#0000ff");
});

test("a word that is a property of every object is an unknown name, not an error", () => {
  for (const word of ["constructor", "__proto__"]) assert.equal(fill(`<rect ${RECT} fill="${word}"/>`).length, 7, word);
});
