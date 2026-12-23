// #136 (first slice): the TexText alias and RegExp / array selectors in the
// `...ByTex` part API. A plain string selector behaves exactly as before.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as root from "../src/index.ts";
import { MathTex, Tex, initMathTex } from "../src/mobject/mathtex.ts";
import { Color } from "../src/core/color.ts";

before(async () => {
  await initMathTex();
});

const hex = (part: any): string => Color.parse(part.submobjects[0].fillColor).toHex().toUpperCase();

test("TexText is the text-mode Tex class (ManimGL name)", () => {
  assert.equal((root as any).TexText, Tex);
  const t = new (root as any).TexText("hello");
  assert.ok(t instanceof Tex);
});

test("getPartsByTex accepts a RegExp tested against each part's TeX source", () => {
  const m = new MathTex("x^2", "+", "y^2", "=", "z^2") as any;
  const squares = m.getPartsByTex(/\^2$/);
  assert.deepEqual(squares, [m.parts[0], m.parts[2], m.parts[4]]);
  // A global regex keeps no state between parts.
  assert.equal(m.getPartsByTex(/\^2/g).length, 3);
  assert.equal(m.getPartByTex(/^[yz]/), m.parts[2], "getPartByTex returns the first match");
  assert.equal(m.getPartByTex(/nothing/), null);
});

test("getPartsByTex accepts an array of selectors (any of them)", () => {
  const m = new MathTex("x^2", "+", "y^2", "=", "z^2") as any;
  assert.deepEqual(m.getPartsByTex(["+", /^z/]), [m.parts[1], m.parts[4]]);
  assert.deepEqual(m.getPartsByTex([]), []);
});

test("setColorByTex / setOpacityByTex take the same selectors", () => {
  const m = new MathTex("x^2", "+", "y^2") as any;
  const plusBefore = hex(m.parts[1]);
  m.setColorByTex(/\^2/, "#FF0000");
  assert.equal(hex(m.parts[0]), "#FF0000");
  assert.equal(hex(m.parts[2]), "#FF0000");
  assert.equal(hex(m.parts[1]), plusBefore, "the non-matching part keeps its colour");
  m.setOpacityByTex(["+"], 0.25);
  assert.equal(m.parts[1].submobjects[0].fillOpacity, 0.25);
});

test("string selectors are unchanged: substring match, in part order", () => {
  const m = new MathTex("x^2", "+", "y^2") as any;
  assert.deepEqual(m.getPartsByTex("^2"), [m.parts[0], m.parts[2]]);
  assert.equal(m.getPartByTex("+"), m.parts[1]);
  assert.equal(m.getPartByTex("\\notThere"), null);
  assert.equal(m.getPartByTex("ignored", { substringToIsolate: "y" }), m.parts[2]);
});
