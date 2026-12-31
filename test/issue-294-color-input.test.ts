import { test } from "node:test";
import assert from "node:assert/strict";
import { Color, colorToIntRgb } from "../src/core/color.ts";

test("#rgba is short for #rrggbbaa", () => {
  assert.equal(Color.parse("#abcd").toHex(true), "#aabbccdd");
  assert.equal(Color.parse(" #F008 ").toHex(true), "#ff000088");
  assert.equal(Color.fromHex("abcd").toHex(true), "#aabbccdd");
  // The other lengths are as before.
  assert.deepEqual(["#abc", "#aabbcc", "#aabbccdd"].map((c) => Color.parse(c).toHex(true)), ["#aabbccff", "#aabbccff", "#aabbccdd"]);
  assert.equal(Color.parse("cyan").toHex(), "#00ffff", "a name of four letters");
});

test("a NaN channel is written as 0", () => {
  const c = Color.fromRgba([NaN, 1, 0.5, NaN]);
  assert.equal(c.toHex(true), "#00ff8000");
  assert.equal(c.toRGBAString(), "rgba(0, 255, 128, 0)");
  assert.deepEqual(c.toIntRgba(), [0, 255, 128, 0]);
  assert.deepEqual(colorToIntRgb(c), [0, 255, 128]);
  assert.equal(new Color(-1, 2, 0.5).toHex(), "#00ff80", "out of range is cut off as before");
});
