// Regression tests for bugs found reviewing the seek / marker / timeline /
// media-layer work (PR 195). Each test failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { Create } from "../src/animation/Animation.ts";
import { MediaLayer } from "../src/mobject/media_layer.ts";
import { mobjectsToSVG } from "../src/renderer/SVGRenderer.ts";
import { recordTimeline, trackValueAt } from "../src/timeline/recorder.ts";
import { validateTimeline } from "../src/timeline/validate.ts";
import { render } from "../src/node.ts";
import * as pkg from "../packages/timeline-schema/index.mjs";

const provider = (duration = 10) => ({
  width: 4, height: 4, duration,
  frameAt: (t: number) => ({ width: 4, height: 4, tag: t, toDataURL: () => "data:image/png;base64,AAAA" }),
});

// Collect the segment hashes a backend would key its partial-movie cache on.
async function hashes(build: (s: Scene) => Promise<void>): Promise<string[]> {
  const s = new Scene({ fps: 10 });
  const out: string[] = [];
  s.onSegment = (rec: any) => { out.push(rec.hash); return undefined; };
  s.frameHandler = async () => {};
  await build(s);
  return out;
}

test("segment hash: holds over a playing media layer differ, and follow its start time", async () => {
  const at0 = await hashes(async (s) => { s.add(new MediaLayer(provider(), { at: 0 })); await s.wait(0.3); await s.wait(0.3); });
  assert.notEqual(at0[0], at0[1], "two equal holds over different parts of the clip");
  const at5 = await hashes(async (s) => { s.add(new MediaLayer(provider(), { at: 0.5 })); await s.wait(0.3); await s.wait(0.3); });
  assert.notEqual(at0[0], at5[0], "moving the clip's start changes the hash");
  const played = await hashes(async (s) => { const c = new Circle(); s.add(c, new MediaLayer(provider(), { at: 0 })); await s.play(c.animate.shift([1, 0, 0]), { runTime: 0.3 }); });
  const played2 = await hashes(async (s) => { const c = new Circle(); s.add(c, new MediaLayer(provider(), { at: 1 })); await s.play(c.animate.shift([1, 0, 0]), { runTime: 0.3 }); });
  assert.notEqual(played[0], played2[0]);
});

test("segment hash: a function track's motion is part of the hash", async () => {
  const run = (k: number) => hashes(async (s) => { const c = new Circle(); s.add(c); s.functionTrack(c, "x", (t) => k * t); await s.wait(0.5); });
  assert.notEqual((await run(1))[0], (await run(2))[0]);
});

test("segment hash: unchanged for scenes without media layers or function tracks", async () => {
  // Values computed on main before the change.
  const h = await hashes(async (s) => {
    const c = new Circle(); const q = new Square();
    s.add(c, q);
    await s.wait(0.5);
    await s.play(c.animate.shift([1, 0, 0]), { runTime: 0.5 });
    await s.play(new Create(new Square().shift([0, 1, 0])), { runTime: 0.3 });
  });
  assert.deepEqual(h, EXPECTED_PLAIN_HASHES);
});
const EXPECTED_PLAIN_HASHES = ["8642bfc5", "8a200210", "da830410"];

// Every recorded frame's value must be what the track reads at that frame's time.
async function assertTracksMatchFrames(build: (s: Scene) => Promise<void>) {
  const s = new Scene({ fps: 10 });
  const rec: any = recordTimeline(s);
  s.frameHandler = async () => {};
  await build(s);
  const doc = rec.build();
  assert.equal(validateTimeline(doc).valid, true);
  const layers = [...rec._layers.values()].sort((a: any, b: any) => a.zIndex - b.zIndex || a.order - b.order);
  layers.forEach((r: any, li: number) => {
    r.frames.forEach((f: number, i: number) => {
      const t = rec._frameTimes[f];
      for (const [ch, v] of Object.entries(r.samples[i]) as Array<[string, any]>) {
        if (typeof v !== "number" && !Array.isArray(v)) continue;
        let got: any = trackValueAt(doc.layers[li].tracks[ch], t);
        if (typeof got === "string") got = [1, 3, 5].map((k) => parseInt(got.slice(k, k + 2), 16));
        const d = typeof v === "number" ? Math.abs(got - v) : Math.max(...v.map((x: number, j: number) => Math.abs(got[j] - x)));
        assert.ok(d < (/color/i.test(ch) ? 1.5 : 1e-3), `${doc.layers[li].id}.${ch} at t=${t}: track ${JSON.stringify(got)}, frame ${JSON.stringify(v)}`);
      }
    });
  });
  return doc;
}

test("recorder: a change between two holds is a jump, not a ramp across the first hold", async () => {
  const doc = await assertTracksMatchFrames(async (s) => { const c = new Circle(); s.add(c); await s.wait(1); c.moveTo([3, 0, 0]); await s.wait(1); });
  assert.equal((trackValueAt(doc.layers[0].tracks.position, 0.5) as number[])[0], 0);
});

test("recorder: Create on a mobject already on screen keys the reset, not a fade across the hold", async () => {
  await assertTracksMatchFrames(async (s) => { const c = new Circle(); s.add(c); await s.wait(1); await s.play(new Create(c), { runTime: 1 }); });
});

test("anchors: output frames stay on the clock's frame grid over many beats", async () => {
  const fps = 30, period = 60 / 116, N = 60;
  const s = new Scene({ fps });
  s.frameHandler = async () => {};
  s.addMarkers({ beats: Array.from({ length: N }, (_, i) => 0.5 + i * period) });
  const c = new Circle(); s.add(c);
  for (let k = 1; k <= N; k++) {
    await s.play(c.animate.shift([0.01, 0, 0]), { at: `beat:${k}`, runTime: 0.2 });
    const beatT = 0.5 + (k - 1) * period;
    assert.equal(s.playRecords.at(-1)!.startFrame, Math.round(beatT * fps), `beat ${k}`);
  }
  // `until` ends on the grid too, and waitUntilMarker holds to it.
  await s.play(c.animate.shift([0.01, 0, 0]), { at: "beat:60", offset: 0.25, until: { marker: "beat:60", offset: 0.4 } } as any);
  assert.equal(s.frameCount, Math.round((0.5 + 59 * period + 0.4) * fps));
  s.addMarkers({ cues: [{ name: "end", t: 40.013 }] });
  await s.waitUntilMarker("cue:end");
  assert.equal(s.frameCount, Math.round(40.013 * fps));
  assert.ok(Math.abs(s.time - 40.013) < 1e-9);
});

test("recorder: layer ids from unusual class names are valid", async () => {
  const s = new Scene({ fps: 10 }); const rec = recordTimeline(s); s.frameHandler = async () => {};
  class _Ring extends Circle {}
  s.add(new (class extends Circle {})(), new _Ring());
  await s.wait(0.2);
  const doc = rec.build();
  assert.deepEqual(validateTimeline(doc).errors, []);
  assert.deepEqual(doc.layers.map((l: any) => l.id), ["layer-1", "ring-1"]);
});

test("MediaLayer and functionTrack reject settings timeline.json can't hold", () => {
  assert.throws(() => new MediaLayer(provider(), { rate: 0 }), /rate/);
  assert.throws(() => new MediaLayer(provider(), { rate: -1 }), /rate/);
  assert.throws(() => new MediaLayer(provider(), { in: 1.5, out: 0.5 }), /before in/);
  assert.throws(() => new MediaLayer(provider(), { at: 0.1, offset: -0.2 }), /before the start/);
  assert.throws(() => new MediaLayer(provider(), { source: { provenance: { seed: 1.5 } } } as any), /seed/);
  const s = new Scene({ fps: 10 });
  assert.throws(() => s.functionTrack(new Circle(), "my value", (t) => t), /channel/);
  s.addMarkers({ beats: [0.2] });
  const early = new MediaLayer(provider(), { at: "beat:1", offset: -1 });
  assert.throws(() => early.startTime(s), /before the start/);
});

test("validators: Object.prototype names are not schema properties", async () => {
  const s = new Scene({ fps: 10 }); const rec = recordTimeline(s); s.frameHandler = async () => {};
  s.add(new Circle()); await s.wait(0.2);
  const doc = rec.build();
  assert.equal(validateTimeline(doc).valid, true);
  assert.equal(pkg.validate(doc).valid, true);
  for (const extra of [{ constructor: 1 }, { toString: "x" }, { valueOf: 2 }]) {
    const bad = { ...doc, ...extra };
    assert.equal(validateTimeline(bad).valid, false, JSON.stringify(extra));
    assert.equal(pkg.validate(bad).valid, false, JSON.stringify(extra));
  }
});

test("render({ timeline }) with an animation range is refused before anything is written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-tl-range-"));
  try {
    const out = join(dir, "x.mp4");
    await assert.rejects(
      render(async (s: Scene) => { s.add(new Circle()); await s.wait(0.2); await s.wait(0.2); },
        { output: out, timeline: true, fromAnimationNumber: 1, quality: "low", verbose: false } as any),
      /fromAnimationNumber/,
    );
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SVG: a media layer outside its time range draws nothing", () => {
  const clip = new MediaLayer(provider(2), { at: 5, height: 2 });
  clip.setSceneTime(1);
  const svg = mobjectsToSVG([clip], { pixelWidth: 160, pixelHeight: 90 } as any);
  assert.doesNotMatch(svg, /<rect[^>]*stroke="#888888"/);
});
