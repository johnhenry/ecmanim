// The runnable example in README.md ("Measure, inspect and place") is executed here, with the
// published specifiers mapped to the sources, so the README cannot drift from the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

test("README measure example runs and prints what its comments say", () => {
  const readme = readFileSync(resolve(import.meta.dirname, "../README.md"), "utf8");
  const m = readme.match(/<!-- readme-example: measure -->\n```ts\n([\s\S]*?)```/);
  assert.ok(m, "marked example not found in README.md");
  const src = (rel: string) => pathToFileURL(resolve(import.meta.dirname, "..", rel)).href;
  const code = m![1]
    .replace('"@johnhenry/ecmanim/node"', JSON.stringify(src("src/node.ts")))
    .replace('"@johnhenry/ecmanim/measure"', JSON.stringify(src("src/measure/index.ts")))
    .replace('"@johnhenry/ecmanim"', JSON.stringify(src("src/index.ts")));
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-readme-"));
  try {
    const file = join(dir, "example.ts");
    writeFileSync(file, `import { loadVectorFont } from ${JSON.stringify(src("src/node.ts"))};\nawait loadVectorFont();\n${code}`);
    const r = spawnSync(process.execPath, [file], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["1", "true", "true", "0"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
