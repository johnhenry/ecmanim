// #144: wait({ stopCondition, frozenFrame }) and waitUntil(fn, maxTime). A hold with a stop condition is not cached.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { Create } from "../src/index.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { discoverSegments } from "../src/scene/render_frame.ts";
import { waitUntilScene } from "./fixtures/wait-until-scene.ts";

function freshScene(fps = 30) {
  const s = new Scene({ fps });
  let frames = 0;
  s.frameHandler = async () => { frames++; };
  return { s, frames: () => frames };
}

test("a plain wait() keeps the segments and cache keys it had", async () => {
  // Recorded on main at 9d0aa0d with this same sequence of calls; the hashes again for #275.
  const { s } = freshScene();
  s.add(new Circle());
  await s.wait(0.5);
  await s.play(new Create(new Square()));
  await s.wait();
  await s.wait(0.25);
  await s.waitUntil("intro", 0.4);
  assert.deepEqual(s.playRecords, [
    { index: 0, kind: "wait", hash: "4ab14b2d", startFrame: 0, endFrame: 15 },
    { index: 1, kind: "play", hash: "4d36b8ea", startFrame: 15, endFrame: 45 },
    { index: 2, kind: "wait", hash: "72ba61c9", startFrame: 45, endFrame: 75 },
    { index: 3, kind: "wait", hash: "61521569", startFrame: 75, endFrame: 83 },
    { index: 4, kind: "wait", hash: "94b9699e", startFrame: 83, endFrame: 95 },
  ]);
});

test("wait(duration, {}) and wait({ duration }) are the plain wait", async () => {
  const run = async (call: (s: Scene) => Promise<any>) => {
    const { s, frames } = freshScene();
    s.add(new Circle());
    const seen: any[] = [];
    s.onSegment = (rec) => { seen.push({ ...rec }); return undefined; };
    await call(s);
    return { records: s.playRecords, seen, frames: frames(), time: s.time };
  };
  const plain = await run((s) => s.wait(0.5));
  assert.deepEqual(await run((s) => s.wait(0.5, {})), plain);
  assert.deepEqual(await run((s) => s.wait({ duration: 0.5 })), plain);
  assert.deepEqual(await run((s) => s.wait(0.5, { frozenFrame: false })), plain);
  assert.equal("uncached" in plain.seen[0], false);
  assert.equal("uncached" in plain.records[0], false);
  const dflt = await run((s) => s.wait());
  assert.deepEqual(await run((s) => s.wait({})), dflt);
});

test("wait(duration, { stopCondition }) ends on the frame the condition turns true", async () => {
  const { s, frames } = freshScene();
  const tracker = new ValueTracker(0);
  tracker.addUpdater((m: any, dt: number) => m.setValue(m.getValue() + dt));
  s.add(tracker);
  let calls = 0;
  const out = await s.wait(5, { stopCondition: () => { calls++; return tracker.getValue() >= 0.5 - 1e-9; } });
  assert.equal(out, s);
  assert.equal(frames(), 15);
  assert.equal(calls, 15, "checked once after each frame");
  assert.ok(Math.abs(s.time - 0.5) < 1e-9);
  assert.equal(s.frameCount, 15);
  assert.deepEqual({ ...s.playRecords[0], hash: "" }, { index: 0, kind: "wait", hash: "", startFrame: 0, endFrame: 15, uncached: true });
});

test("a stop condition that is true at once still holds one frame; one that never is holds the whole duration", async () => {
  const a = freshScene();
  await a.s.wait(2, { stopCondition: () => true });
  assert.equal(a.frames(), 1);
  const b = freshScene();
  await b.s.wait({ duration: 0.5, stopCondition: () => false });
  assert.equal(b.frames(), 15);
  assert.ok(Math.abs(b.s.time - 0.5) < 1e-9);
});

test("waitUntil(fn, maxTime) is wait with a stop condition; waitUntil(name) is the named event as before", async () => {
  const { s, frames } = freshScene();
  let n = 0;
  await s.waitUntil(() => ++n >= 6);
  assert.equal(frames(), 6);
  assert.equal(s.timeEventRecords.length, 0);
  await s.waitUntil(() => false, 0.2);
  assert.equal(frames(), 12, "maxTime caps the hold");
  assert.equal(s.playRecords[1].uncached, true);
  await s.waitUntil("intro", 0.1);
  assert.deepEqual(s.timeEventRecords.map((r: any) => [r.name, r.duration]), [["intro", 0.1]]);
  assert.equal(frames(), 15);
  assert.equal(s.playRecords[2].uncached, undefined);
  // The default limit is 60 seconds.
  const long = freshScene(2);
  await long.s.waitUntil(() => false);
  assert.equal(long.frames(), 120);
});

test("onSegment is told the hold is uncached, and a skipped pass runs it for the same number of frames", async () => {
  const make = () => {
    const { s, frames } = freshScene();
    const tracker = new ValueTracker(0);
    tracker.addUpdater((m: any, dt: number) => m.setValue(m.getValue() + dt), { hashExtra: () => "clock" });
    s.add(tracker);
    return { s, frames, stop: () => tracker.getValue() >= 0.3 - 1e-9 };
  };
  const live = make();
  const seen: any[] = [];
  live.s.onSegment = (rec) => { seen.push({ ...rec }); return undefined; };
  await live.s.wait(5, { stopCondition: live.stop });
  await live.s.wait(0.1);
  assert.equal(seen[0].uncached, true);
  assert.equal(seen[1].uncached, undefined);

  const skipped = make();
  skipped.s.onSegment = () => ({ skip: true });
  await skipped.s.wait(5, { stopCondition: skipped.stop });
  await skipped.s.wait(0.1);
  assert.equal(skipped.frames(), 0);
  assert.deepEqual(skipped.s.playRecords, live.s.playRecords);
  assert.equal(skipped.s.frameCount, live.s.frameCount);
  assert.ok(Math.abs(skipped.s.time - live.s.time) < 1e-12);
});

test("two stop-condition holds over the same picture get different keys; a plain hold over it keeps its own", async () => {
  const { s } = freshScene();
  s.add(new Circle());
  await s.wait(1, { stopCondition: () => true });
  await s.wait(1, { stopCondition: () => false });
  await s.wait(1);
  const plain = freshScene();
  plain.s.add(new Circle());
  await plain.s.wait(1);
  const [a, b, c] = s.playRecords.map((r) => r.hash);
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.notEqual(b, c);
  // Its key does not depend on what came before, so it is the key of the same hold in another scene.
  assert.equal(c, plain.s.playRecords[0].hash);
});

test("wait(duration, { frozenFrame: true }) holds without running updaters or tasks, and has its own key", async () => {
  const run = async (options?: any) => {
    const { s, frames } = freshScene();
    const c = new Circle();
    let ticks = 0;
    c.addUpdater(() => { ticks++; });
    s.add(c);
    let taskSteps = 0;
    s.spawn(function* () { while (true) { taskSteps++; yield 1 / 30; } });
    await s.wait(0.5, options);
    return { ticks, taskSteps, frames: frames(), time: s.time, hash: s.playRecords[0].hash, record: s.playRecords[0] };
  };
  const live = await run();
  const frozen = await run({ frozenFrame: true });
  assert.equal(live.ticks, 15);
  assert.equal(frozen.ticks, 0);
  assert.ok(live.taskSteps > 1);
  assert.ok(frozen.taskSteps <= 1, "a task does not advance during a frozen hold");
  assert.equal(frozen.frames, 15);
  assert.ok(Math.abs(frozen.time - 0.5) < 1e-9);
  assert.notEqual(frozen.hash, live.hash);
  assert.equal(frozen.record.uncached, undefined, "a frozen hold is cached like any other");
  // With a stop condition, frozenFrame is ignored (as in Manim): updaters run.
  const both = await run({ frozenFrame: true, stopCondition: () => false });
  assert.equal(both.ticks, 15);
});

test("discoverSegments reports the resolved length of a stop-condition hold", async () => {
  const segs = await discoverSegments(() => waitUntilScene, waitUntilScene, { fps: 8 });
  assert.deepEqual(segs.map((r) => [r.kind, r.startFrame, r.endFrame]), [["wait", 0, 4], ["wait", 4, 8]]);
});

function haveFfmpeg() {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; }
}
const frameCount = (file: string) => Number(execFileSync("ffprobe", [
  "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file,
], { encoding: "utf8" }).trim());

test("render(): a stop-condition hold is rendered every time; the plain hold beside it is reused", { skip: !haveFfmpeg(), timeout: 120_000 }, async () => {
  const { render } = await import("../src/node.ts");
  const { renderParallel } = await import("../src/node-parallel.ts");
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-waituntil-"));
  const options = { pixelWidth: 96, pixelHeight: 64, fps: 8, verbose: false };
  try {
    const out = join(dir, "cached", "out.mp4");
    const cold = await render(waitUntilScene, { ...options, output: out });
    assert.equal(cold.frames, 8);
    assert.equal(frameCount(out), 8);
    const partialDir = join(dir, "cached", "partial");
    const partials = readdirSync(partialDir);
    assert.equal(partials.length, 2);

    // Corrupt every partial: a reused one stays corrupt, a re-rendered one is replaced.
    for (const name of partials) writeFileSync(join(partialDir, name), "stale");
    const warm = await render(waitUntilScene, { ...options, output: out }).catch((e: any) => e);
    const sizes = partials.map((name) => statSync(join(partialDir, name)).size).sort((a, b) => a - b);
    assert.equal(sizes[0], 5, "the plain hold's partial was reused as it was");
    assert.ok(sizes[1] > 5, "the stop-condition hold's partial was rendered again");
    void warm;

    // A clean second render: 4 frames rendered again (the stop-condition hold), 1 partial reused.
    rmSync(join(dir, "cached"), { recursive: true, force: true });
    await render(waitUntilScene, { ...options, output: out });
    const again = await render(waitUntilScene, { ...options, output: out });
    assert.equal(again.frames, 4);
    assert.equal(again.reusedPartials, 1);
    assert.equal(frameCount(out), 8);

    // Uncached single stream and parallel workers agree on the length.
    const single = join(dir, "single.mp4");
    await render(waitUntilScene, { ...options, output: single, disableCaching: true });
    assert.equal(frameCount(single), 8);
    const parallel = join(dir, "parallel", "out.mp4");
    const scenePath = fileURLToPath(new URL("./fixtures/wait-until-scene.ts", import.meta.url));
    const res = await renderParallel(scenePath, "waitUntilScene", { ...options, output: parallel, workers: 2 });
    assert.equal(res.segments, 2);
    assert.equal(frameCount(parallel), 8);
    const decode = (p: string) => execFileSync("ffmpeg", ["-v", "error", "-i", p, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 8 * 1024 * 1024 });
    assert.deepEqual(decode(parallel), decode(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
