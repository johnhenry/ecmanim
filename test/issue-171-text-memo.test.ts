// A Text with a line that was laid out before takes the outlines from a memo (#171). Nobody can see that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Text, VText, MarkupText, Paragraph, loadVectorFont } from "../src/node.ts";
import { clearTextMemo, textMemoSize } from "../src/mobject/text_shaping.ts";

await loadVectorFont();

const look = (m: any): unknown => [m.constructor.name, m.points, m.subpathStarts, String(m.fillColor), m.fillOpacity, m._layoutRecord, m.submobjects.map(look)];
const kinds: Array<[string, () => any]> = [
  ["Text", () => new Text("To AVoid e\u0301 \u{1F600} fi")],
  ["two lines, kerning and colors", () => new Text("AV one\nAV two", { t2c: { one: "#ff0000" }, weight: "BOLD" })],
  ["another size", () => new Text("AV one", { fontSize: 1.3 })],
  ["spaces only", () => new Text("   ")],
  ["VText", () => new VText("AV one")],
  ["MarkupText", () => new MarkupText("AV <b>one</b>")],
  ["Paragraph", () => new Paragraph("AV one", "AV two")],
];

for (const [name, make] of kinds) test(`the same from the memo as without it: ${name}`, () => {
  clearTextMemo();
  const first = look(make());
  assert.deepEqual(look(make()), first, "the second");
  clearTextMemo();
  for (const [, other] of kinds) other();
  assert.deepEqual(look(make()), first, "after all the others");
});

test("each text has points of its own", () => {
  clearTextMemo();
  const a: any = new Text("own"), before = look(new Text("own"));
  a.shift([5, 0, 0]);
  for (const glyph of a.submobjects) { glyph.points[0][0] = 99; glyph.points.length = 4; glyph.subpathStarts.push(7); }
  const b: any = new Text("own");
  assert.deepEqual(look(b), before);
  b.submobjects[0].points[0][0] = -99;
  assert.deepEqual(look(new Text("own")), before);
});

test("the memo stays small", () => {
  clearTextMemo();
  let most = 0;
  for (let i = 0; i < 1500; i++) { new Text(`n${i}`); most = Math.max(most, textMemoSize().lines); }
  assert.equal(most, 512);
  for (let i = 0; i < 60; i++) { new Text(`${i} ${"large @ text & more ".repeat(12)}`); assert.ok(textMemoSize().points <= 200_000); }
});

test("an empty text with something that is no font is an empty text", () => {
  for (const font of [5, true] as any[]) assert.equal(new Text("", { font }).chars.submobjects.length, 0);
});
