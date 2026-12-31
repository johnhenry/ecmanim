// A scene that waits: the process lives on, and a long wait is said (#346).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const scenes = join(root, "test/fixtures/waiting-scene.ts");
const url = (path: string) => JSON.stringify(new URL(`../${path}`, import.meta.url).href);
const command = (name: string, out: string, flags: string[]) =>
  [join(root, "bin/ecmanim.ts"), "render", scenes, name, "-r", "64x36", "--fps", "10", "-o", out, ...flags];
const frames = (file: string) => spawnSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim();
const workers = ["--workers", "2"];
const NOTE = /no new frame for/;

test("waits that do not keep Node running", { timeout: 400_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-346-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let count = 0;
  for (const name of ["Timer", "Signal", "AtomicsWait"]) {
    for (const flags of [[], ["--disable_caching"], workers, [...workers, "--timeline"]]) {
      await t.test(`${name} ${flags.join(" ")}`, () => {
        const out = join(dir, `${++count}`, "v.mp4");
        const res = spawnSync(process.execPath, command(name, out, flags), { encoding: "utf8", timeout: 60_000 });
        assert.equal(res.status, 0, res.stderr);
        assert.equal(frames(out), "8", res.stderr);
        assert.doesNotMatch(res.stderr, NOTE);
        if (flags.includes("--timeline")) assert.ok(existsSync(out.replace(".mp4", ".timeline.json")));
      });
    }
  }
  for (const [flags, file] of [[["-s"], "v.png"], [["-f", "svg"], "v_svg/frame_000007.svg"], [["-f", "png"], "v_frames/frame_000007.png"], [["-f", "apng"], "v.apng"]] as const) {
    await t.test(`Timer ${flags.join(" ")}`, () => {
      const out = join(dir, `${++count}`, flags[1] === "apng" ? "v.apng" : "v.mp4");
      const res = spawnSync(process.execPath, command("Timer", out, [...flags]), { encoding: "utf8", timeout: 60_000 });
      assert.equal(res.status, 0, res.stderr);
      assert.ok(existsSync(join(out, "..", file)), res.stdout + res.stderr);
    });
  }

  // The limit is a second here instead of 30.
  for (const flags of [[], workers, ["-s"]]) {
    await t.test(`a wait longer than the limit ${flags.join(" ")}`, () => {
      const out = join(dir, `${++count}`, "v.mp4");
      const env = { ...process.env, ECMANIM_WAIT_NOTE_SECONDS: "1", TEST_WAIT_MS: "2500" };
      const res = spawnSync(process.execPath, command("Timer", out, flags), { encoding: "utf8", timeout: 100_000, env });
      assert.equal(res.status, 0, res.stderr);
      if (flags[0] === "-s") assert.ok(existsSync(out.replace(".mp4", ".png")), res.stderr);
      else assert.equal(frames(out), "8", res.stderr);
      // Once for each wait. The workers do not repeat what the main thread has said.
      const notes = res.stderr.split("\n").filter((line) => NOTE.test(line));
      assert.deepEqual(notes, [
        "[ecmanim] no new frame for 1 s: the scene is waiting for something before its first animation. The render goes on when it comes.",
        "[ecmanim] no new frame for 1 s: the scene is waiting for something after animation 1 (play() and wait() calls, counted from 0). The render goes on when it comes.",
      ]);
    });
  }

  // A program that gives up on a render ends, after the note.
  for (const [call, scene] of [
    ["render(scene, { ...o, output: dir + '/v.mp4' })", "NeverStarts"],
    ["render(scene, { ...o, output: dir + '/v.mp4', saveLastFrame: true })", "Never"],
    ["render(scene, { ...o, output: dir + '/v.mp4', format: 'svg' })", "Never"],
    ["renderStill(scene, { ...o, output: dir + '/s.png', frame: 6 })", "Never"],
    ["renderParallel(file, 'NeverStarts', { ...o, outPath: dir + '/v.mp4', workers: 2 })", "NeverStarts"],
  ]) {
    for (const wait of ["await Promise.race([started, new Promise((r) => setTimeout(r, 300))]);", ""]) {
      await t.test(`a program with ${call} ${wait ? "and a time limit" : "that does not await it"}`, () => {
        const code = `import { render, renderStill } from ${url("src/node.ts")};
import { renderParallel } from ${url("src/node-parallel.ts")};
import { ${scene} as scene } from ${url("test/fixtures/waiting-scene.ts")};
const file = ${JSON.stringify(scenes)}, dir = ${JSON.stringify(join(dir, `${++count}`))}, o = { pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false };
const started = ${call};
${wait}
console.log("given up");`;
        const env = { ...process.env, ECMANIM_WAIT_NOTE_SECONDS: "1" };
        const res = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 60_000, env });
        assert.equal(res.signal, null, res.stderr);
        assert.equal(res.status, 0, res.stderr);
        assert.match(res.stdout, /given up/);
        assert.match(res.stderr, NOTE);
      });
    }
  }

  for (const [name, where] of [["Never", /after animation 1 /], ["NeverStarts", /before its first animation/]] as const) {
    for (const flags of [[], workers]) {
      await t.test(`${name} ${flags.join(" ")}`, async () => {
        const out = join(dir, `${++count}`, "v.mp4");
        const child = spawn(process.execPath, command(name, out, flags), { env: { ...process.env, ECMANIM_WAIT_NOTE_SECONDS: "1" }, stdio: ["ignore", "ignore", "pipe"] });
        let text = "";
        const noted = new Promise<void>((done) => child.stderr.setEncoding("utf8").on("data", (s) => { text += s; if (NOTE.test(text)) done(); }));
        const ended = new Promise<string>((done) => child.once("exit", (code) => done(`ended with ${code}: ${text}`)));
        try {
          assert.equal(await Promise.race([noted, ended]), undefined);
          assert.match(text, where);
          // It goes on waiting, and says it once.
          await new Promise((r) => setTimeout(r, 2500));
          assert.equal(child.exitCode, null, text);
          assert.equal(text.match(/no new frame for/g)!.length, 1, text);
        } finally { child.kill(); await ended; }
        assert.equal(existsSync(out), false);
      });
    }
  }
});
