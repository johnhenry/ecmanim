// Timeline JSON with an animation range (-n) and with a parallel render
// (--workers). Both used to be refused; now the timeline describes exactly the
// frames the video holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, renderTimeline } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Create, ThreeDScene } from "../src/index.ts";
import { TimelineRecorder } from "../src/timeline/recorder.ts";
import { validateTimeline } from "../src/timeline/validate.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { timelineWorkersScene } from "./fixtures/timeline-workers-scene.ts";

const OPTS = { pixelWidth: 96, pixelHeight: 64, fps: 8, verbose: false };
const scenePath = fileURLToPath(new URL("./fixtures/timeline-workers-scene.ts", import.meta.url));
const frameCount = (p: string) => Number(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0",
  "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", p]).toString().trim());
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const withDir = async (fn: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-tl-rw-"));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test("render({ timeline }) with an animation range describes only the frames in the video", { timeout: 60_000 }, async () => {
  await withDir(async (dir) => {
    const full = await render(timelineWorkersScene, { ...OPTS, output: join(dir, "full.mp4"), timeline: true, disableCaching: true });
    const fullDoc = readJson(full.timeline);
    const ranged = await render(timelineWorkersScene, {
      ...OPTS, output: join(dir, "range", "out.png"), format: "png-sequence",
      timeline: join(dir, "range.timeline.json"), fromAnimationNumber: 2, uptoAnimationNumber: 4,
    });
    const doc = readJson(ranged.timeline);
    assert.equal(validateTimeline(doc).valid, true, JSON.stringify(validateTimeline(doc).errors));
    const pngs = readdirSync(ranged.output).filter((f) => f.endsWith(".png"));
    assert.equal(doc.frameCount, pngs.length, "one timeline frame per video frame");
    assert.deepEqual(doc.segments.map((s: any) => s.index), [2, 3, 4]);
    // Times stay on the scene clock: the range's segments are where they are
    // in the full render, and frame i shows firstFrameTime + i / fps.
    for (const seg of doc.segments) {
      const same = fullDoc.segments.find((s: any) => s.index === seg.index);
      assert.deepEqual(seg, same);
    }
    const startFrame = Math.round(fullDoc.segments.find((s: any) => s.index === 2).start * OPTS.fps);
    assert.equal(doc.firstFrameTime, Math.round((startFrame + 1) / OPTS.fps * 1e6) / 1e6);
    assert.equal(doc.duration, fullDoc.segments.find((s: any) => s.index === 4).end);
    assert.equal(Math.round((doc.duration - doc.firstFrameTime) * OPTS.fps) + 1, doc.frameCount);
    // Layers start no earlier than the first frame in the video.
    for (const layer of doc.layers) assert.ok(layer.timeRange[0] >= doc.firstFrameTime - 1e-9, layer.id);
  });
});

test("an animation range: a moveCamera() goes with the play() before it", { timeout: 60_000 }, async () => {
  class Turns extends ThreeDScene {
    async construct(): Promise<void> {
      await this.moveCamera({ phi: 0.5 }, { runTime: 0.5 });
      for (const phi of [0.6, 0.7, 0.8]) {
        await this.play(new Create(new Circle()), { runTime: 0.25 });
        await this.moveCamera({ phi }, { runTime: 0.5 });
      }
    }
  }
  await withDir(async (dir) => {
    for (const [from, upto, frames] of [[0, 0, 10], [1, 1, 6], [1, null, 12], [2, 2, 6]] as const) {
      const { output, timeline } = await render(Turns, { ...OPTS, output: join(dir, `${from}-${upto}`, "out.png"), format: "png-sequence", timeline: true, fromAnimationNumber: from, uptoAnimationNumber: upto });
      const got = readdirSync(output).filter((f) => f.endsWith(".png")).length;
      assert.deepEqual([got, readJson(timeline).frameCount], [frames, frames], `${from} to ${upto}`);
    }
  });
});

test("timeline: the default recorder still records skipped frames (a cached segment is in the video)", async () => {
  const scene = new Scene({ fps: 8 });
  scene.frameHandler = async () => {};
  scene.onSegment = (rec) => (rec.index === 0 ? { skip: true } : undefined);
  const rec = new TimelineRecorder(scene);
  scene.add(new Circle());
  await scene.wait(0.5);
  await scene.wait(0.5);
  rec.detach();
  const doc = rec.build();
  assert.equal(doc.frameCount, 8);
  assert.equal(doc.segments.length, 2);
  assert.equal(doc.firstFrameTime, 0.125);
});

test("renderTimeline writes the same document render({ timeline }) writes, and no video", async () => {
  await withDir(async (dir) => {
    const rendered = await render(timelineWorkersScene, { ...OPTS, output: join(dir, "a.mp4"), timeline: true, disableCaching: true });
    const only = await renderTimeline(timelineWorkersScene, { ...OPTS, output: join(dir, "b.mp4") });
    assert.equal(only.timeline, join(dir, "b.timeline.json"));
    assert.deepEqual(readJson(only.timeline), readJson(rendered.timeline));
    assert.deepEqual(readdirSync(dir).sort(), ["a.mp4", "a.timeline.json", "b.timeline.json"]);
  });
});

test("renderParallel({ timeline }) writes the sequential render's timeline next to the video", { timeout: 60_000 }, async () => {
  await withDir(async (dir) => {
    const seq = await render(timelineWorkersScene, { ...OPTS, output: join(dir, "seq", "out.mp4"), timeline: true });
    const par = await renderParallel(scenePath, "timelineWorkersScene", { ...OPTS, output: join(dir, "par", "out.mp4"), workers: 2, timeline: true });
    assert.equal(par.workers, 2, "the parallel path ran, not the sequential fallback");
    assert.equal(par.timeline, join(dir, "par", "out.timeline.json"));
    const doc = readJson(par.timeline!);
    assert.deepEqual(doc, readJson(seq.timeline));
    assert.equal(doc.frameCount, frameCount(par.outPath));
    // The sequential fallback (one worker) writes it too.
    const one = await renderParallel(scenePath, "timelineWorkersScene", { ...OPTS, output: join(dir, "one", "out.mp4"), workers: 1, timeline: true });
    assert.deepEqual(readJson(one.timeline!), readJson(seq.timeline));
    // Without `timeline`, nothing extra is written.
    const plain = await renderParallel(scenePath, "timelineWorkersScene", { ...OPTS, output: join(dir, "plain", "out.mp4"), workers: 2 });
    assert.equal(plain.timeline, undefined);
    assert.equal(readdirSync(join(dir, "plain")).includes("out.timeline.json"), false);
  });
});

test("CLI: --timeline works with --workers and with -n", { timeout: 120_000 }, async () => {
  await withDir(async (dir) => {
    const cli = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
    const run = (...a: string[]) =>
      spawnSync(process.execPath, [cli, "render", scenePath, "timelineWorkersScene", "-r", "96x64", "--fps", "8", "--timeline", ...a], { cwd: dir, encoding: "utf8" });
    let r = run("--workers", "2", "-o", join(dir, "w.mp4"));
    assert.equal(r.status, 0, r.stderr);
    const workersDoc = readJson(join(dir, "w.timeline.json"));
    assert.equal(workersDoc.frameCount, frameCount(join(dir, "w.mp4")));
    r = run("-n", "1,3", "-o", join(dir, "n.mp4"));
    assert.equal(r.status, 0, r.stderr);
    const rangeDoc = readJson(join(dir, "n.timeline.json"));
    assert.deepEqual(rangeDoc.segments.map((s: any) => s.index), [1, 2, 3]);
    assert.equal(rangeDoc.frameCount, frameCount(join(dir, "n.mp4")));
    // -n with --workers: the range is honoured (the parallel path used to
    // drop it and render the whole scene), and the timeline matches.
    r = run("-n", "1,3", "--workers", "2", "-o", join(dir, "nw.mp4"));
    assert.equal(r.status, 0, r.stderr);
    const nwDoc = readJson(join(dir, "nw.timeline.json"));
    assert.equal(frameCount(join(dir, "nw.mp4")), frameCount(join(dir, "n.mp4")));
    assert.deepEqual(nwDoc, rangeDoc);
  });
});
