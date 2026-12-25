// #275: a render from the partial-movie cache shows the same frames as one
// without it, also where the frames depend on code the cache key cannot read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as M from "../src/node.ts";
import * as skeletal from "../src/skeletal.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { scenes } from "./fixtures/cached-scenes.ts";

const W = 160, H = 90;
const options = { pixelWidth: W, pixelHeight: H, fps: 10, verbose: false };

const frames = (file: string): Buffer[] => {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28 });
  return Array.from({ length: raw.length / (W * H) }, (_, i) => raw.subarray(i * W * H, (i + 1) * W * H));
};

/** The same pictures, apart from the noise of compressing each segment on its own. */
function assertSameFrames(got: string, want: string, what: string): void {
  const a = frames(got), b = frames(want);
  assert.equal(a.length, b.length, `${what}: number of frames`);
  a.forEach((frame, i) => {
    let off = 0;
    for (let p = 0; p < frame.length; p++) if (Math.abs(frame[p] - b[i][p]) > 24) off++;
    assert.ok(off < 40, `${what}: frame ${i} differs in ${off} of ${W * H} pixels`);
  });
}

async function inDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "ecm-cached-"));
  try { await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const [name, Scene] of Object.entries(scenes)) {
  test(`cached and uncached renders agree: ${name}`, () => inDir(async (dir) => {
    const cached = join(dir, "a", "a.mp4"), plain = join(dir, "b", "b.mp4");
    await M.render(Scene as any, { ...options, output: plain, disableCaching: true });
    const runs: any[] = [];
    const Watched = class extends (Scene as any) { constructor(...args: any[]) { super(...args); runs.push(this); } };
    await M.render(Watched as any, { ...options, output: cached });
    assertSameFrames(cached, plain, "first render");
    await M.render(Watched as any, { ...options, output: cached });
    assertSameFrames(cached, plain, "second render");
    // Drawn the first time, partly skipped the second: the workers of a parallel render need the same keys.
    assert.deepEqual(runs[1].playRecords, runs[0].playRecords);
  }));
}

for (const name of ["Camera3D", "Loose", "Updaters", "DepthSorting"]) {
  test(`parallel renders agree: ${name}`, () => inDir(async (dir) => {
    const fixture = await import("./fixtures/cached-scenes.ts") as any;
    await M.render(fixture[name], { ...options, output: join(dir, "b", "b.mp4"), disableCaching: true });
    // One worker is enough to go through the workers' files; two need four segments.
    const out = join(dir, "a", "a.mp4");
    for (const run of ["first", "second"]) {
      await renderParallel(fileURLToPath(new URL("./fixtures/cached-scenes.ts", import.meta.url)), name, { ...options, outPath: out, workers: 2 });
      assertSameFrames(out, join(dir, "b", "b.mp4"), `${run} parallel render`);
    }
  }));
}

const segments = async (build: (s: any) => Promise<any>) => {
  const s = new M.Scene({ fps: 5 }) as any;
  s.frameHandler = async () => {};
  await build(s);
  return s.playRecords as Array<{ hash: string; uncached?: boolean }>;
};

test("ordinary segments and described updaters are cached, the others say why not", async () => {
  const reasons: string[] = [];
  const records = await segments(async (s) => {
    s.onLog = (level: string, msg: string) => { if (level === "cache") reasons.push(msg); };
    const m = new M.Square();
    await s.play(new M.FadeIn(m), M.always(new M.Dot(), "nextTo", m).animate.shift([1, 0, 0]));
    await s.wait(1);
    M.alwaysRotate(m, 1);
    await s.wait(1);
    const mine = () => {};
    m.addUpdater(mine);
    await s.wait(1);
    await s.wait({ duration: 1, frozenFrame: true });
    m.removeUpdater(mine);
    m.addUpdater(mine, { hashExtra: () => "still" });
    await s.wait(1);
  });
  assert.deepEqual(records.map((r) => !!r.uncached), [false, false, false, true, false, false]);
  assert.deepEqual(reasons, ["segment 3 is not cached: an updater of Square without hashExtra"]);
});

test("a rate function that does not repeat itself is not cached", async () => {
  let calls = 0;
  const [r] = await segments((s) => s.play(new M.Rotate(new M.Square(), 1, { rateFunc: () => (++calls % 7) / 7 })));
  assert.equal(r.uncached, true);
});

test("a second render takes the segments that have a key from the cache", () => inDir(async (dir) => {
  class S extends M.Scene {
    async construct() {
      const m = new M.Square();
      await this.play(new M.Create(m, { runTime: 0.3 }));
      m.addUpdater((x: any, dt: number) => x.rotate(dt));
      await this.wait(0.3);
      m.clearUpdaters();
      await this.play(new M.FadeOut(m, { runTime: 0.3 }));
    }
  }
  const output = join(dir, "a.mp4");
  assert.equal((await M.render(S, { ...options, output }) as any).reusedPartials, 0);
  assert.equal((await M.render(S, { ...options, output }) as any).reusedPartials, 2);
}));

test("fields that only look like points are read as what they are", async () => {
  class Holder extends M.Animation {
    held: any;
    constructor(m: any, held: any) { super(m); this.held = held; }
    _hashExtra() { return ""; }
  }
  const key = async (held: any) => (await segments((s) => s.play(new Holder(new M.Square(), held))))[0].hash;
  const all = [[[0, 0, 0], null], [[0, 0, 0], undefined], [[0, 0, 0], [1, 1, 1]], [[0, "red", 1]], [[0, "blue", 1]], [[1, 1, 1, 1]], [[1, 1, 1, 2]], [[1, 1, 1]], [[0, 0, 0], [1, 1, 1, 5]]];
  assert.equal(new Set(await Promise.all(all.map(key))).size, all.length);
});

test("every animation class of the library is known, or says itself what it does", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const missing: string[] = [];
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(join(src, file), "utf8");
    for (const m of text.matchAll(/^( *)(?:export )?class (\w+)[^{]*? extends (Animation|\w+Animation|Transform)\b/gm)) {
      const body = text.slice(m.index, text.indexOf(`\n${m[1]}}`, m.index));
      if (!(m[2] in M) && !(m[2] in skeletal) && !body.includes("_hashExtra(")) missing.push(`${m[2]} in ${file}`);
    }
  }
  assert.deepEqual(missing, []);
});
