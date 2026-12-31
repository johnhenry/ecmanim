// #406: CJK text is broken by the width of its characters. The widths are given here, so no font matters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reflowText } from "../src/measure/index.ts";
import { breakLines } from "../src/measure/break_lines.ts";

const CJK = /[\u2E80-\u9FFF]/u;
/** A CJK character is `cjk` wide, any other one half a unit. */
const widths = (cjk: number) => (piece: string) => Array.from(piece).reduce((sum, c) => sum + (CJK.test(c) ? cjk : 0.5), 0);
const TEXT = "新版本 release notes 包括很多改进和修复以及新功能的介绍说明文字";

test("lines are as full as the widths allow, and words stay whole", () => {
  assert.equal(breakLines(TEXT, 8, 8, widths(1)), "新版本 release\nnotes 包括很多改\n进和修复以及新功\n能的介绍说明文字");
  assert.equal(breakLines(TEXT, 4, 4, widths(1)), "新版本\nrelease\nnotes 包\n括很多改\n进和修复\n以及新功\n能的介绍\n说明文字");
  for (const cjk of [0.5, 0.7, 1, 1.4]) {
    for (let room = 3.5; room <= 20; room += 0.5) {
      const lines = breakLines(TEXT, room, room, widths(cjk)).split("\n");
      assert.equal(lines.join("").replace(/\s/g, ""), TEXT.replace(/\s/g, ""));
      for (const line of lines) {
        assert.ok(widths(cjk)(line) <= room, `${line} in ${room}`);
        assert.equal(line, line.trim());
      }
      for (const word of ["release", "notes"]) assert.ok(lines.some((l) => l.includes(word)), `${word} in ${room}`);
    }
  }
});

test("less room than the line has: a word that fits the whole line stays whole", () => {
  assert.equal(breakLines("新release版", 3, 3.5, widths(1)), "新\nrelease\n版");
  assert.equal(breakLines("新releasenotes版", 3, 3, widths(1)), "新rele\nasenot\nes版", "wider than a line: broken");
});

test("paragraphs, indents and short text stay", () => {
  assert.equal(breakLines("  新版\n\n本", 10, 10, widths(1)), "  新版\n\n本");
  assert.equal(breakLines("", 10, 10, widths(1)), "");
});

test("reflowText needs few tries and fills its lines", () => {
  const r = reflowText({ text: TEXT, config: { fontSize: 0.5 } }, { maxWidth: 4, maxHeight: 6 }, [{ kind: "wrap" }]);
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  assert.ok(r.iterations <= 5, String(r.iterations));
  const lines = r.text.split("\n");
  assert.ok(lines.every((l) => Array.from(l).length > 1), r.text);
  assert.ok(r.text.includes("release") && r.text.includes("notes"));
});
