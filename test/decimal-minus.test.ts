// As in Manim CE, a negative number has a real minus sign, not a hyphen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { DecimalNumber, Integer } from "../src/mobject/value_tracker.ts";
import { VectorDecimalNumber } from "../src/mobject/vector_value_tracker.ts";
import { VText, getDefaultFont } from "../src/mobject/vectorized_text.ts";

loadVectorFont();

test("DecimalNumber, Integer and VectorDecimalNumber draw a real minus", () => {
  const sign = (text: string): number => new VText(text, { fontSize: 0.7 }).submobjects[0].getWidth();
  const text = sign("\u2212 1"), hyphen = sign("- 1");
  assert.ok(text > hyphen * 1.5);
  for (const n of [new DecimalNumber(-1.5), new Integer(-2), new VectorDecimalNumber(-1.5)] as any[]) {
    const minus = n instanceof DecimalNumber ? text / 1.4 : text; // its digits are smaller than those of Text
    assert.ok(Math.abs(n.submobjects[0].getWidth() - minus) < 1e-3, `${n.submobjects[0].getWidth()} instead of ${minus}`);
    assert.ok(n.getTex().startsWith("-"));
    n.setValue(3);
    n.setValue(-3);
    assert.ok(Math.abs(n.submobjects[0].getWidth() - minus) < 1e-3);
  }
});

test("a font without a minus sign keeps the hyphen, and a unit is left alone", () => {
  const real: any = getDefaultFont(), seen: string[] = [];
  const font = new Proxy(real, { get: (t, k) => (k === "charToGlyph" ? (ch: string) => { seen.push(ch); return ch === "\u2212" ? { index: 0 } : t.charToGlyph(ch); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  const n = new VectorDecimalNumber(-1, { font, numDecimalPlaces: 0 });
  assert.equal(n.submobjects.length, 2);
  assert.deepEqual(seen.filter((ch) => ch === "-"), ["-"]);
  const plus = new DecimalNumber(1, { numDecimalPlaces: 0, unit: "-" }) as any, one = new DecimalNumber(1, { numDecimalPlaces: 0 }) as any;
  assert.ok(plus.submobjects[1].getWidth() < plus.submobjects[0].getWidth() * 1.2 && plus.submobjects.length === one.submobjects.length + 1);
});
