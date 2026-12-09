// Seeking runs construct() again in the same process. Two things used to make
// that second run draw something different from the first:
//   * a seeded generator created once at module level (`useRandom(7)`,
//     `mulberry32(7)`) and drawn inside construct() carried on where the
//     previous run stopped;
//   * a mermaid gitGraph commit without an id was labelled with Math.random hex.
// Both now repeat, so a seeked frame equals the played-through frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Scene } from "../src/scene/Scene.ts";
import { Dot, Square } from "../src/mobject/geometry.ts";
import { useRandom } from "../src/animation/tween_chain.ts";
import { mulberry32 } from "../src/core/noise.ts";
import { recordScene } from "../src/scene/seek.ts";
import { discoverSegments } from "../src/scene/render_frame.ts";
import { render, createFrameSeeker, renderFrameAt } from "../src/node.ts";

const FPS = 10;
const OPTS = { quality: "low" as const, fps: FPS, pixelWidth: 320, pixelHeight: 180, verbose: false };

// Module-level generators, shared by every run of the scenes below.
const sharedRandom = useRandom(7);
const sharedMulberry = mulberry32(11);

class SharedRandomScene extends Scene {
  async construct() {
    for (let i = 0; i < 4; i++) {
      const d = new Dot({ point: [sharedRandom.nextFloat(-5, 5), sharedRandom.nextFloat(-3, 3), 0], color: "#FC6255" });
      this.add(d);
      await this.play(d.animate.shift([sharedMulberry() - 0.5, sharedMulberry() - 0.5, 0]), { runTime: 0.3 });
    }
    await this.wait(0.2);
  }
}

async function renderedFrames(sceneClass: any): Promise<Buffer[]> {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-seek-rep-"));
  try {
    const res: any = await render(sceneClass, { ...OPTS, output: join(dir, "out.png"), format: "png-sequence" });
    const files = readdirSync(res.output).filter((f) => f.endsWith(".png")).sort();
    return files.map((f) => readFileSync(join(res.output, f)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("seek: a scene drawing from a module-level seeded generator seeks to the played frames", async () => {
  const played = await renderedFrames(SharedRandomScene);
  const seeker = await createFrameSeeker(SharedRandomScene, OPTS);
  assert.equal(seeker.frameCount, played.length);
  for (let i = played.length - 1; i >= 0; i--) {
    assert.ok((await seeker.renderFrame(i)).equals(played[i]), `frame ${i} differs`);
  }
  const mid = Math.floor(played.length / 2);
  const one = await renderFrameAt(SharedRandomScene, seeker.recording.frameTimes[mid], OPTS);
  assert.ok(one.buffer.equals(played[mid]));
  // And a render after the seeks still matches the first render.
  const again = await renderedFrames(SharedRandomScene);
  assert.deepEqual(again.map((b) => b.toString("base64")), played.map((b) => b.toString("base64")));
});

test("seed runs: the first run draws exactly the generator's usual sequence", async () => {
  // Byte-identical defaults: a generator's first run is untouched.
  const reference = mulberry32(99);
  const expected = Array.from({ length: 6 }, () => reference());
  const g = mulberry32(99);
  const drawn: number[] = [];
  await recordScene(async (s: Scene) => { for (let i = 0; i < 6; i++) drawn.push(g()); await s.wait(0.1); }, { fps: FPS });
  assert.deepEqual(drawn, expected);
  // Draws outside any run carry on as before.
  assert.equal(g(), reference());
  // A later run starts from where the first run started.
  const again: number[] = [];
  await recordScene(async (s: Scene) => { for (let i = 0; i < 6; i++) again.push(g()); await s.wait(0.1); }, { fps: FPS });
  assert.deepEqual(again, expected);
});

test("seed runs: a generator created inside a run and kept repeats from its start", async () => {
  let kept: (() => number) | null = null;
  const runOnce = async () => {
    const out: number[] = [];
    await recordScene(async (s: Scene) => {
      kept ??= mulberry32(5);
      for (let i = 0; i < 3; i++) out.push(kept());
      await s.wait(0.1);
    }, { fps: FPS });
    return out;
  };
  const first = await runOnce();
  assert.deepEqual(await runOnce(), first);
});

test("seed runs: overlapping runs each draw the generator's own sequence", async () => {
  // Two runs in flight at once (Promise.all over seeks) used to share one
  // stream, so each saw numbers that depended on how their draws interleaved.
  // Each run now keeps its own position: the first run that draws is the
  // generator's first run (its usual sequence), the other repeats it.
  const g = mulberry32(3);
  const reference = mulberry32(3);
  const seq = Array.from({ length: 4 }, () => reference());
  const a: number[] = [], b: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const runA = recordScene(async (s: Scene) => { a.push(g(), g()); await gate; a.push(g()); await s.wait(0.1); }, { fps: FPS });
  const runB = recordScene(async (s: Scene) => { b.push(g()); release(); b.push(g(), g()); await s.wait(0.1); }, { fps: FPS });
  await Promise.all([runA, runB]);
  assert.deepEqual(a, seq.slice(0, 3));
  assert.deepEqual(b, seq.slice(0, 3));
  // Draws outside any run carry on from where the first run left off.
  assert.equal(g(), seq[3]);
});

test("seek: concurrent renderFrameAt() calls on a seeded scene match the played frames", async () => {
  const played = await renderedFrames(SharedRandomScene);
  const seeker = await createFrameSeeker(SharedRandomScene, OPTS);
  const idx = [1, played.length - 1, Math.floor(played.length / 2), 3];
  const got = await Promise.all(idx.map((i) => renderFrameAt(SharedRandomScene, seeker.recording.frameTimes[i], OPTS)));
  got.forEach((r, k) => assert.ok(r.buffer.equals(played[idx[k]]), `frame ${idx[k]} differs`));
});

test("seed runs: construct() that throws still ends its run", async () => {
  const g = mulberry32(21);
  const first: number[] = [];
  await assert.rejects(recordScene(async () => { first.push(g()); throw new Error("boom"); }, { fps: FPS }), /boom/);
  const second: number[] = [];
  await recordScene(async (s: Scene) => { second.push(g()); await s.wait(0.1); }, { fps: FPS });
  assert.deepEqual(second, first);
});

test("seed runs: segment discovery (renderParallel's first pass) is a run too", async () => {
  // A parallel render's workers each start the generator fresh, so the main
  // thread's discovery pass must not leave it advanced for the runs after it.
  const g = mulberry32(42);
  const reference = mulberry32(42);
  const expected = Array.from({ length: 3 }, () => reference());
  let drawn: number[] = [];
  const construct = async (s: Scene) => { drawn = []; for (let i = 0; i < 3; i++) drawn.push(g()); await s.wait(0.1); };
  await discoverSegments(() => construct, undefined, { fps: FPS });
  assert.deepEqual(drawn, expected);
  await recordScene(construct, { fps: FPS });
  assert.deepEqual(drawn, expected);
});

// Mermaid (optional devDependencies): a gitGraph commit without an id used to
// get a Math.random label, different on every load.
let mermaidAvailable = true;
try {
  import.meta.resolve("mermaid");
  import.meta.resolve("jsdom");
} catch {
  mermaidAvailable = false;
}

test("mermaid: a gitGraph without commit ids loads identically every time", { skip: !mermaidAvailable && "mermaid/jsdom not installed" }, async () => {
  const { renderMermaidSvg } = await import("../src/loaders/mermaid_loader.ts");
  const source = "gitGraph\n  commit\n  commit\n  branch develop\n  checkout develop\n  commit\n  checkout main\n  merge develop\n";
  const before = Math.random;
  const a = await renderMermaidSvg(source);
  const b = await renderMermaidSvg(source);
  assert.equal(Math.random, before, "Math.random is restored after the render");
  // The ids differ by render counter only (mmd0 / mmd1); labels and geometry match.
  const norm = (svg: string) => svg.replace(/mmd\d+/g, "mmd");
  assert.equal(norm(a), norm(b));
  // Labels are still hex ids, not a constant.
  assert.match(a, />\d+-[0-9a-f]{7}</);
});

test("seek: a scene that is the same every run is unchanged (Square control)", async () => {
  class Plain extends Scene {
    async construct() { const s = new Square(); this.add(s); await this.play(s.animate.shift([1, 0, 0]), { runTime: 0.3 }); }
  }
  const played = await renderedFrames(Plain);
  const seeker = await createFrameSeeker(Plain, OPTS);
  for (let i = 0; i < played.length; i++) assert.ok((await seeker.renderFrame(i)).equals(played[i]));
});
