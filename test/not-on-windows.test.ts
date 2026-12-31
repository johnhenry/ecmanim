// The list of the test files that the windows job leaves out (#177) may only get shorter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

test("not-on-windows.json has files that exist, each once, and no more than it had", () => {
  const { $comment: _, ...reasons } = JSON.parse(readFileSync(new URL("not-on-windows.json", import.meta.url), "utf8"));
  const files = Object.values(reasons).flat() as string[];
  assert.deepEqual(files.filter((f) => !existsSync(new URL(f, import.meta.url))), []);
  assert.equal(new Set(files).size, files.length);
  // Lower this number when files leave the list. Do not raise it.
  assert.equal(files.length, 26);
});
