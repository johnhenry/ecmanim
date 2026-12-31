// #147: the rest of Manim CE's ManimColor conversions as methods of Color.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Color, colorToIntRgb, colorToRgba } from "../src/index.ts";

test("toRgb, toRgba and their integer forms", () => {
  const c = Color.parse("#33669980");
  assert.deepEqual(c.toRgb(), [0.2, 0.4, 0.6]);
  assert.deepEqual(c.toRgba(), [0.2, 0.4, 0.6, 128 / 255]);
  assert.deepEqual(c.toIntRgb(), [51, 102, 153]);
  assert.deepEqual(c.toIntRgba(), [51, 102, 153, 128]);
  assert.deepEqual(c.toRgba(), colorToRgba(c), "the same as the free functions");
  assert.deepEqual(c.toIntRgb(), colorToIntRgb(c));
  c.toRgb()[0] = 1;
  assert.equal(c.r, 0.2, "a new array each time");
  assert.deepEqual(new Color(-1, 0.5, 2, 3).toIntRgba(), [0, 128, 255, 255], "clamped like toHex()");
});

test("toHex(true) has the alpha; toHex() is as before", () => {
  const c = Color.parse("#33669980");
  assert.equal(c.toHex(), "#336699");
  assert.equal(c.toHex(true), "#33669980");
  assert.equal(new Color(1, 0, 0).toHex(true), "#ff0000ff");
  for (const hex of ["#00000000", "#0102037f", "#fffefdfc"]) assert.equal(Color.fromHex(hex).toHex(true), hex);
  assert.deepEqual(["#ffffff80"].map((h) => Color.parse(h)).map((v) => v.toHex()), ["#ffffff"]);
});

test("fromRgb and fromRgba take 0..1, fromIntRgb and fromIntRgba 0..255", () => {
  assert.deepEqual(Color.fromRgb([0.2, 0.4, 0.6]), new Color(0.2, 0.4, 0.6, 1));
  assert.deepEqual(Color.fromRgb([0.2, 0.4, 0.6], 0.5), new Color(0.2, 0.4, 0.6, 0.5));
  assert.deepEqual(Color.fromRgba([0.2, 0.4, 0.6, 0.5]), new Color(0.2, 0.4, 0.6, 0.5));
  assert.equal(Color.fromIntRgb([51, 102, 153]).toHex(), "#336699");
  assert.equal(Color.fromIntRgb([51, 102, 153], 0.5).a, 0.5);
  assert.equal(Color.fromIntRgba([51, 102, 153, 128]).toHex(true), "#33669980");
  for (let i = 0; i < 256; i++) assert.deepEqual(Color.fromIntRgba([i, 255 - i, 0, i]).toIntRgba(), [i, 255 - i, 0, i]);
});
