// A browser that cannot parse a regular expression does not load the whole file it
// is in. Safari reads lookbehind, `(?<=` and `(?<!`, from 16.4 on only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

test("src has no regular expression with a lookbehind", () => {
  const src = join(import.meta.dirname, "..", "src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length > 200);
  assert.deepEqual(files.filter((f) => /\(\?<[=!]/.test(readFileSync(join(src, f), "utf8"))), []);
});
