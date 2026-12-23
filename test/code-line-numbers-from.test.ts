// #154: Code `lineNumbersFrom` (manim's line_numbers_from).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Code } from "../src/mobject/text/code.ts";

const SRC = "const a = 1;\nconst b = 2;\nconst c = 3;";
const labels = (c: Code): string[] => c.lineNumbers.submobjects.map((m: any) => m.text);
const boxes = (c: Code) => c.getFamily().map((m) => m.points.map((p) => p.map((v) => Math.round(v * 1e6))));

test("line numbers start at 1 by default, and lineNumbersFrom: 1 builds the same mobject", () => {
  const plain = new Code(SRC, { language: "js" });
  assert.deepEqual(labels(plain), ["1", "2", "3"]);
  assert.deepEqual(boxes(new Code(SRC, { language: "js", lineNumbersFrom: 1 })), boxes(plain));
});

test("lineNumbersFrom sets the first line's number", () => {
  assert.deepEqual(labels(new Code(SRC, { language: "js", lineNumbersFrom: 41 })), ["41", "42", "43"]);
  assert.deepEqual(labels(new Code(SRC, { language: "js", lineNumbersFrom: 0 })), ["0", "1", "2"]);
});

test("lineNumbersFrom does not bring numbers back when lineNumbers is false", () => {
  const c = new Code(SRC, { language: "js", lineNumbers: false, lineNumbersFrom: 10 });
  assert.equal(c.lineNumbers.submobjects.length, 0);
});

test("setCode keeps the offset", () => {
  const c = new Code(SRC, { language: "js", lineNumbersFrom: 100 });
  c.setCode("x\ny");
  assert.deepEqual(labels(c), ["100", "101"]);
});
