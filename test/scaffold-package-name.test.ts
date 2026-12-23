// Code this package generates or ships for copying must import a name that the
// installed package actually answers to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildGLHarness } from "../src/node-gl.ts";

const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { name } = JSON.parse(readFileSync(at("package.json"), "utf8"));
const specifiers = (src: string) => [...src.matchAll(/^import [^;]*?from "([^"]+)"/gm)].map((m) => m[1]);

function inTempDir(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-scaffold-"));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("`ecmanim init` imports from the installed package name", () => inTempDir((dir) => {
  const file = join(dir, "scene.ts");
  execFileSync("node", [at("bin/ecmanim.ts"), "init", file]);
  assert.deepEqual(specifiers(readFileSync(file, "utf8")), [`${name}/node`]);
}));

test("`py2ts` imports from the installed package name unless --import-from is given", () => inTempDir((dir) => {
  const py = join(dir, "s.py");
  writeFileSync(py, "class A(Scene):\n    def construct(self):\n        self.add(Circle())\n");
  const run = (...args: string[]) => execFileSync("node", [at("bin/py2ts.ts"), py, ...args], { encoding: "utf8" });
  assert.deepEqual(specifiers(run()), [name]);
  assert.deepEqual(specifiers(run("--import-from", "other")), ["other"]);
}));

test("the authoring skill's layout.ts imports from the package name", () => {
  const src = readFileSync(at("skills/ecmanim-practical-authoring/assets/layout.ts"), "utf8");
  assert.deepEqual(specifiers(src), [`${name}/node`]);
});

test("the renderGL harness resolves browser-three under both published names", () => {
  const html = buildGLHarness({ sceneModuleUrl: "/s.js", sceneExport: "default", browserThreeUrl: "/dist/browser-three.js", recordOptions: {} });
  const { imports } = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)![1]);
  for (const spec of [name, "ecmanim"]) assert.equal(imports[`${spec}/browser-three`], "/dist/browser-three.js", spec);
});
