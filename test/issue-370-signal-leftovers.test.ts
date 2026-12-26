// A signal during `ecmanim render` leaves no unfinished files, and ends it at once (#370).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const until = async (done: () => boolean, what: () => string, seconds = 30) => {
  for (const end = Date.now() + seconds * 1000; !done(); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, what());
};

test("a signal during ecmanim render", { timeout: 400_000, skip: process.platform === "win32" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-370 it's "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Eight animations; after the fourth it says so and hangs.
  writeFileSync(join(dir, "s.ts"), `import { Scene, Square } from ${JSON.stringify(join(root, "src/node.ts"))};
import { writeSync } from "node:fs";
const scene = (hang: () => unknown) => class extends Scene {
  async construct() {
    const s = new Square(); this.add(s);
    for (let i = 0; i < 8; i++) {
      await this.play((s as any).animate.shift([0.1, 0, 0]), { runTime: 0.3 });
      // Not while renderParallel() counts the segments.
      if (i === 3 && (this as any).writingFrames) await hang();
    }
  }
};
export const Fine = scene(() => {});
export const Waits = scene(() => { writeSync(2, "HANG\\n"); return new Promise((r) => setTimeout(r, 60_000)); });
export const Loops = scene(() => { writeSync(2, "HANG\\n"); for (;;); });
`);
  let count = 0;
  const start = (scene: string, flags: string[]) => {
    const own = join(dir, `${++count}`), temp = join(own, "temp"), out = join(own, "out");
    mkdirSync(temp, { recursive: true });
    const child = spawn(process.execPath, [join(root, "bin/ecmanim.ts"), "render", join(dir, "s.ts"), scene, "-r", "64x36", "--fps", "10", "-o", join(out, "v.mp4"), ...flags], { env: { ...process.env, TMPDIR: temp }, stdio: ["ignore", "ignore", "pipe"] });
    let text = "";
    child.stderr.setEncoding("utf8").on("data", (s) => { text += s; });
    const ended = new Promise<[number | null, string | null]>((done) => child.once("exit", (code, signal) => done([code, signal])));
    const list = () => [...(existsSync(out) ? readdirSync(out, { recursive: true }) as string[] : []), ...readdirSync(temp, { recursive: true }) as string[]];
    const unfinished = () => list().filter((f) => /\.tmp-|ecmanim-partial-/.test(f));
    return { child, ended, unfinished, list, text: () => text };
  };

  for (const [scene, signal, flags] of [
    ["Waits", "SIGINT", []], ["Waits", "SIGTERM", ["--disable_caching"]], ["Waits", "SIGKILL", []],
    ["Loops", "SIGINT", ["--disable_caching"]],
    ["Waits", "SIGINT", ["--workers", "2"]], ["Waits", "SIGTERM", ["--workers", "2", "--disable_caching"]],
  ] as const) {
    await t.test(`${scene} ${signal} ${flags.join(" ")}`, async () => {
      const run = start(scene, [...flags]);
      try {
        await until(() => run.text().includes("HANG") && run.unfinished().length > 0, () => `${run.text()} ${run.list()}`);
        run.child.kill(signal);
        assert.deepEqual(await run.ended, [null, signal]);
        await until(() => run.unfinished().length === 0, () => `left: ${run.unfinished()}`, 10);
        // The finished segments stay in the cache.
        if (!flags.includes("--disable_caching" as never)) assert.ok(run.list().some((f) => /partial.*\.mp4$/.test(f)), `${run.list()}`);
      } finally { run.child.kill("SIGKILL"); }
    });
  }

  await t.test("a render that ends by itself leaves no process", async () => {
    const run = start("Fine", []);
    assert.deepEqual(await run.ended, [0, null], run.text());
    assert.ok(run.list().includes("v.mp4"));
    const helper = `ecmanim-leftovers ${run.child.pid}`;
    await until(() => !spawnSync("ps", ["-axo", "args"], { encoding: "utf8" }).stdout.split("\n").some((l) => l.endsWith(helper)), () => "the shell process is still there", 5);
  });
});
