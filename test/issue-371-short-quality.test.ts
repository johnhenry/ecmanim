// Manim's -ql, and other values directly after a short flag (#371).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("a value directly after a short flag", { timeout: 300_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-371-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "s.ts"), `import { Scene, Square } from ${JSON.stringify(new URL("../src/node.ts", import.meta.url).href)};
class Two extends Scene { async construct() { this.add(new Square()); await this.wait(0.2); } }
export class A extends Two {}
export class B extends Two {}
`);
  // All with -s: the picture has the size of the quality.
  const cases: Array<[string, string, string?]> = [
    ["-ql -s s.ts B", "854x480"], ["-pql -s s.ts B", "854x480"], ["-s s.ts -ql B", "854x480"], ["-s s.ts B -ql", "854x480"],
    ["-s s.ts B -qm", "1280x720"], ["-s s.ts B -qh", "1920x1080"], ["-s s.ts B -qp", "2560x1440"], ["-s s.ts B -qk", "3840x2160"],
    ["-s s.ts B -ql -o x.png", "854x480", "x.png"], ["-s s.ts B -ql -ox.png", "854x480", "x.png"],
    ["-s s.ts B -q l", "854x480"], ["-s s.ts B --quality l", "854x480"], ["-s s.ts B -qlow", "854x480"], ["-s s.ts B -r64x36", "64x36"],
    ["-s s.ts B -qL", "854x480"], ["-s s.ts B -q L", "854x480"], ["-s s.ts B -r 64,36", "64x36"],
    // As before.
    ["-s s.ts B -q low", "854x480"], ["s.ts B -sq low", "854x480"], ["s.ts B -qs low", "854x480"], ["s.ts B -st --quality low", "854x480"], ["-s s.ts B", "1280x720"],
  ];
  for (const [line, size, file = "media/B.png"] of cases) {
    await t.test(line, () => {
      for (const old of ["media", "x.png"]) rmSync(join(dir, old), { recursive: true, force: true });
      const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", ...line.split(" ")], { cwd: dir, encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      assert.doesNotMatch(res.stderr, /quality|not used/);
      const png = readFileSync(join(dir, file));
      assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, size, readdirSync(dir).join(" "));
    });
  }
  await t.test("an argument that is not used gives a warning", () => {
    for (const [line, unused, file, size] of [["-s s.ts B -qp low", "low", "media/B.png", "2560x1440"], ["-s s.ts B -r64x36 -op x.png", "x.png", "p.png", "64x36"]]) {
      const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", ...line.split(" ")], { cwd: dir, encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      assert.ok(res.stderr.includes(`warning: not used: ${unused}\n`), res.stderr);
      const png = readFileSync(join(dir, file));
      assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, size, line);
    }
    // -r takes what follows at once, and "q" is no size (#546).
    const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", ..."-s s.ts B -rq 64x36 low".split(" ")], { cwd: dir, encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /--resolution needs a size in pixels, such as 1920x1080, got "q"/);
  });
  await t.test("-h is still the help", () => {
    const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", "-h"], { encoding: "utf8" });
    assert.match(res.stdout, /Usage:/);
  });
});
