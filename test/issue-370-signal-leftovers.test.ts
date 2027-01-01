// A signal during `ecmanim render` leaves no unfinished files, and ends it at once (#370).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const until = async (done: () => boolean, what: () => string, seconds = 30) => {
  for (const end = Date.now() + seconds * 1000; !done(); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, what());
};

test("a signal during ecmanim render", { timeout: 400_000, skip: process.platform === "win32" && "Windows has no such signals: kill() ends a process at once" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-370 it's "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Eight animations; after the fourth it says so and hangs.
  writeFileSync(join(dir, "s.ts"), `import { Scene, Square } from ${JSON.stringify(join(root, "src/node.ts"))};
import { writeSync } from "node:fs";
const sound = ${JSON.stringify(join(dir, "s.wav"))};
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
export class Sound extends Fine { async construct() { this.addSound(sound); await super.construct(); } }
export const Loops = scene(() => { writeSync(2, "HANG\\n"); for (;;); });
`);
  const wav = Buffer.alloc(44 + 1600);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 1600, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(1600, 40);
  writeFileSync(join(dir, "s.wav"), wav);
  // An ffmpeg that hangs in the step that $TEST_SLOW names, with its output file made.
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/ffmpeg"), `#!/bin/sh
case "$*" in *"$TEST_SLOW"*) for last; do :; done; : > "$last"; exec sleep 10 ;; esac
exec "${real}" "$@"
`);
  chmodSync(join(dir, "bin/ffmpeg"), 0o755);

  let count = 0;
  const start = (scene: string, flags: string[], file = "v.mp4", slow?: string) => {
    const own = join(dir, `${++count}`), temp = join(own, "temp"), out = join(own, "out");
    mkdirSync(temp, { recursive: true });
    const child = spawn(process.execPath, [join(root, "bin/ecmanim.ts"), "render", join(dir, "s.ts"), scene, "-r", "64x36", "--fps", "10", "-o", join(out, file), ...flags], { env: { ...process.env, TMPDIR: temp, ...(slow ? { TEST_SLOW: slow, PATH: `${join(dir, "bin")}:${process.env.PATH}` } : {}) }, stdio: ["ignore", "ignore", "pipe"] });
    let text = "";
    child.stderr.setEncoding("utf8").on("data", (s) => { text += s; });
    const ended = new Promise<[number | null, string | null]>((done) => child.once("exit", (code, signal) => done([code, signal])));
    const list = (): string[] => {
      try { return [...(existsSync(out) ? readdirSync(out, { recursive: true }) as string[] : []), ...readdirSync(temp, { recursive: true }) as string[]]; } catch (e: any) {
        if (e.code === "ENOENT") return list(); // a folder in it was deleted while it was read: look again
        throw e;
      }
    };
    const unfinished = () => list().filter((f) => /\.tmp-|ecmanim-partial-|\.concat\.txt|\.withaudio/.test(f) && !/other/.test(f));
    return { child, out, ended, unfinished, list, text: () => text };
  };

  for (const [scene, signal, flags, file] of [
    ["Waits", "SIGINT", []], ["Waits", "SIGTERM", ["--disable_caching"]], ["Waits", "SIGKILL", []],
    ["Loops", "SIGINT", ["--disable_caching"]], ["Waits", "SIGINT", ["--disable_caching"], ".v.mp4"],
    ["Waits", "SIGINT", ["--workers", "2"]], ["Waits", "SIGTERM", ["--workers", "2", "--disable_caching"]],
  ] as Array<[string, NodeJS.Signals, string[], string?]>) {
    await t.test(`${scene} ${signal} ${flags.join(" ")} ${file ?? ""}`, async () => {
      const run = start(scene, flags, file);
      try {
        await until(() => run.text().includes("HANG") && run.unfinished().length > 0, () => `${run.text()} ${run.list()}`);
        // Of another container, where the process number is the same.
        const other = `other.tmp-pid${run.child.pid}-00000000-t0-0.mp4`;
        writeFileSync(join(run.out, other), "");
        run.child.kill(signal);
        assert.deepEqual(await run.ended, [null, signal]);
        await until(() => run.unfinished().length === 0, () => `left: ${run.unfinished()}`, 10);
        await new Promise((r) => setTimeout(r, 1500)); // it looks twice
        assert.ok(run.list().includes(other));
        // The finished segments stay in the cache.
        if (!flags.includes("--disable_caching")) assert.ok(run.list().some((f) => /partial.*\.mp4$/.test(f)), `${run.list()}`);
      } finally { run.child.kill("SIGKILL"); }
    });
  }

  for (const [slow, scene] of [["concat.txt", "Fine"], ["withaudio", "Sound"]]) {
    await t.test(`while ffmpeg works with .${slow}`, async () => {
      const run = start(scene, [], undefined, slow);
      try {
        await until(() => run.unfinished().some((f) => f.includes(slow)), () => `${run.text()} ${run.list()}`);
        run.child.kill("SIGINT");
        assert.deepEqual(await run.ended, [null, "SIGINT"]);
        await until(() => run.unfinished().length === 0, () => `left: ${run.unfinished()}`, 10);
      } finally { run.child.kill("SIGKILL"); }
    });
  }

  await t.test("a render that ends by itself leaves no process", async () => {
    const run = start("Fine", []);
    assert.deepEqual(await run.ended, [0, null], run.text());
    assert.ok(run.list().includes("v.mp4"));
    // It is gone before the render is: a container may have nobody to collect it.
    assert.ok(!spawnSync("ps", ["-axo", "args"], { encoding: "utf8" }).stdout.includes(`ecmanim-leftovers pid${run.child.pid}-`));
  });
});
