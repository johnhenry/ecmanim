// A worker that ends before it has reported is an error, whatever its exit code (#337).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderParallel } from "../src/node-parallel.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const scenes = join(root, "test/fixtures/workers-exit-scene.ts");
const cli = (...args: string[]) => spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), ...args], { encoding: "utf8", timeout: 60_000 });

/** How many ffmpeg processes of this one are running. */
const encoders = () => spawnSync("ps", ["-A", "-o", "ppid=,stat=,args="], { encoding: "utf8" }).stdout.split("\n")
  .filter((line) => { const [ppid, stat, command] = line.trim().split(/\s+/); return Number(ppid) === process.pid && !stat.startsWith("Z") && /ffmpeg$/.test(command); }).length;

for (const name of ["Exits", "Waits"]) {
  test(`a worker that ends early with exit code 0 (${name})`, { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "ecm-337-"));
    try {
      for (const disableCaching of [false, true]) {
        await assert.rejects(
          renderParallel(scenes, name, { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false, workers: 2, disableCaching, outPath: join(dir, "v.mp4") }),
          /a worker ended before its segments were done \(exit code 0\)/,
        );
        // The encoder it had open is stopped, and only finished segments are left.
        const deadline = Date.now() + 10_000;
        while (encoders() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
        assert.equal(encoders(), 0);
        for (const f of readdirSync(join(dir, "partial"))) assert.doesNotMatch(f, /tmp/);
      }
      const res = cli("render", scenes, name, "-r", "160x90", "--fps", "10", "--workers", "2", "-o", join(dir, "v.mp4"));
      assert.equal(res.status, 1);
      assert.match(res.stderr, /a worker ended before its segments were done/);
      assert.ok(!existsSync(join(dir, "v.mp4")));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("ecmanim plan warns about a scene name the file does not have", () => {
  const plan = (...args: string[]) => {
    const res = cli("plan", scenes, ...args);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(JSON.parse(res.stdout)); // the warning is not in the JSON
    return res.stderr;
  };
  const warning = /warning: no scene named Fien in .*\(found: .*Exits.*\); planning the default export instead/;
  assert.match(plan("Fien"), warning);
  assert.match(plan("--scene", "Fien"), warning);
  for (const args of [[], ["Exits"], ["default"], ["Fine"]]) assert.doesNotMatch(plan(...args), /warning/);
});
