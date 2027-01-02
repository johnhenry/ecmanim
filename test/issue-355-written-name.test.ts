// `ecmanim render -o` says when the file gets another name (#355).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("a note when the written name is not the one given with -o", { timeout: 200_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-355-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "s.ts"), `import { Scene, Square } from ${JSON.stringify(new URL("../src/node.ts", import.meta.url).href)};
export class A extends Scene { async construct() { this.add(new Square()); await this.wait(0.2); await this.wait(0.3); } }
`);
  const cases: Array<[string[], string, string]> = [
    [["-t", "-o", "A.webm"], "A.mov", "note: a transparent mp4 is written as A.mov, not A.webm; give --format webm for a webm\n"],
    [["-t", "-o", "A.webm", "--workers", "2"], "A.mov", "note: a transparent mp4 is written as A.mov, not A.webm; give --format webm for a webm\n"],
    [["-t", "-o", "B.mp4"], "B.mov", "note: a transparent mp4 is written as B.mov, not B.mp4\n"],
    [["-s", "-o", "C.mp4"], "C.png", "note: written to C.png, not C.mp4\n"],
    [["-t", "-o", "D.mov"], "D.mov", ""],
    [["-t", "-f", "webm", "-o", "E.webm"], "E.webm", ""],
    [["-o", "./F.mp4"], "F.mp4", ""],
    [["-t"], "media/A.mov", ""],
  ];
  for (const [flags, file, note] of cases) {
    await t.test(flags.join(" "), () => {
      const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", "s.ts", "A", "-r", "64x36", "--fps", "10", ...flags], { cwd: dir, encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      assert.ok(existsSync(join(dir, file)), file);
      const notes = res.stderr.split("\n").filter((l) => l.startsWith("note:")).map((l) => `${l.replaceAll(/[^ ]*[\\/]/g, "")}\n`).join("");
      assert.equal(notes, note);
    });
  }
});
