// #517: the commands made a path of a file URL and a URL of that path again, which fails on
// Windows (two drive letters) and in a folder with a space (%2520).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("ecmanim and ecmanim-py2ts start from a folder with a space in its name", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm 517 ä-"));
  try {
    for (const part of ["bin", "src", "package.json"]) cpSync(join(root, part), join(dir, part), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    writeFileSync(join(dir, "scene.mjs"), "export default async (s) => { await s.wait(0.2); };");
    writeFileSync(join(dir, "scene.py"), "from manim import *\nclass A(Scene):\n    def construct(self):\n        self.wait(1)\n");
    const run = (...args: string[]) => {
      const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ...args], { cwd: dir, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    };
    run(join(dir, "bin/ecmanim.ts"), "render", "scene.mjs", "--dry_run", "-r", "64x36", "--fps", "5");
    run(join(dir, "bin/py2ts.ts"), "scene.py", "-o", "scene.ts");
    assert.match(readFileSync(join(dir, "scene.ts"), "utf8"), /class A extends Scene/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
