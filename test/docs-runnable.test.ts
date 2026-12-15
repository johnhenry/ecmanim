// Every complete program in the measurement, placement, CLI and authoring/Studio guides is marked
// `<!-- runnable -->` and executed here. Fragments stay unmarked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runnableBlocks, runProgram } from "./_docs_runnable.ts";

const DOCS = ["docs/measurement.md", "docs/placement.md", "docs/cli.md", "docs/authoring-studio.md"];
const REQUIRED = new Set(["docs/measurement.md", "docs/placement.md", "docs/authoring-studio.md"]);

for (const doc of DOCS) {
  const blocks = runnableBlocks(doc);
  if (REQUIRED.has(doc)) test(`${doc} has runnable examples`, () => assert.ok(blocks.length > 0));
  blocks.forEach((code, i) => {
    test(`${doc} runnable block ${i + 1} runs`, () => {
      const r = runProgram(code);
      assert.equal(r.status, 0, `${r.stderr}\n--- program ---\n${code}`);
    });
  });
}
