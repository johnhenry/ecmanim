// Markers, play() anchors, function tracks and the timeline recorder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";
import { FadeIn, Create } from "../src/animation/Animation.ts";
import { Rotate } from "../src/animation/extra.ts";
import { MarkerTable, markersFromSidecar, isMarkerId } from "../src/timeline/markers.ts";
import { recordTimeline, trackValueAt, bakeKeyframes } from "../src/timeline/recorder.ts";

const FPS = 30;

test("markers: sidecar expands to numbered, namespaced ids", () => {
  const ms = markersFromSidecar({
    beats: [1, 0.5], bars: [0.5], sections: [{ name: "chorus", t: 4 }],
    words: [{ t: 1.2, text: "hello" }], cues: [{ name: "door-slam", t: 3 }],
    markers: [{ id: "cue:flash", t: 5 }],
  });
  assert.deepEqual(ms.map((m) => m.id), ["beat:1", "beat:2", "bar:1", "section:chorus", "word:1", "cue:door-slam", "cue:flash"]);
  assert.equal(ms.find((m) => m.id === "beat:1")!.t, 0.5);
  assert.equal(ms.find((m) => m.id === "word:1")!.label, "hello");
  assert.ok(isMarkerId("section:chorus") && !isMarkerId("12") && !isMarkerId("Beat:1") && !isMarkerId("beat:"));
  assert.throws(() => markersFromSidecar([{ id: "frame 12", t: 1 }]), /namespace:name/);
  assert.throws(() => markersFromSidecar([{ id: "beat:1", t: -1 }]), /t >= 0/);
  const table = new MarkerTable(ms);
  assert.equal(table.resolve("cue:door-slam"), 3);
  assert.equal(table.resolve({ marker: "bar:1", offset: 0.25 }), 0.75);
  assert.equal(table.resolve(2), 2);
  assert.throws(() => table.resolve("beat:99"), /Unknown marker "beat:99".*beat:1/);
});

test("anchors: play({ at }) starts exactly on the marker, holding until then", async () => {
  const s = new Scene({ fps: FPS, markers: { beats: [0.5, 1.0, 1.5, 2.0] } });
  const c = new Circle();
  const starts: number[] = [];
  s.observe({ segmentStart: (i) => { if (i.kind === "play") starts.push(i.time); } });
  await s.play(new FadeIn(c), { at: "beat:2", runTime: 0.25 });
  assert.ok(Math.abs(starts[0] - 1.0) < 1e-9);
  assert.equal(s.playRecords.length, 2);           // the hold is a real wait segment
  assert.equal(s.playRecords[0].kind, "wait");
  await s.play(c.animate.shift([1, 0, 0]), { at: "beat:3", offset: 0.1, until: "beat:4" });
  assert.ok(Math.abs(starts[1] - 1.6) < 1e-9);
  assert.ok(Math.abs(s.time - 2.0) < 1e-9);       // `until` set the run time
  await s.waitUntilMarker("beat:4");               // already there: no-op
  assert.ok(Math.abs(s.time - 2.0) < 1e-9);
  await assert.rejects(s.play(c.animate.shift([1, 0, 0]), { at: "beat:1" }), /already at 2\.0000s/);
  await assert.rejects(s.play(c.animate.shift([1, 0, 0]), { at: 3, runTime: 1, until: 5 }), /runTime or until/);
  await assert.rejects(s.play(c.animate.shift([1, 0, 0]), { at: "beat:9" }), /Unknown marker/);
});

test("anchors: without at/offset/until play() is unchanged", async () => {
  const run = async (cfg: any) => {
    const s = new Scene({ fps: FPS });
    const times: number[] = [];
    s.frameHandler = async (_m, _f, t) => { times.push(t); };
    await s.play(new FadeIn(new Circle()), cfg);
    return { times, records: s.playRecords.map((r) => [r.kind, r.startFrame, r.endFrame]) };
  };
  assert.deepEqual(await run({ runTime: 0.4, _playConfig: true }), await run({ runTime: 0.4 }));
});

test("function tracks: applied from absolute time every frame", async () => {
  const s = new Scene({ fps: FPS });
  const d = new Dot();
  s.add(d);
  const remove = s.functionTrack(d, "y", (t) => Math.sin(t * Math.PI));
  const seen: number[] = [];
  s.frameHandler = async (_m, _f, t) => { seen.push(d.getCenter()[1] - Math.sin(t * Math.PI)); };
  await s.wait(1);
  assert.ok(seen.length === 30 && seen.every((e) => Math.abs(e) < 1e-9));
  remove();
  assert.equal(s.functionTracks.length, 0);
});

class Demo extends Scene {
  async construct() {
    this.addMarkers({ beats: [0.5, 1.5] });
    const sq = new Square({ sideLength: 2, color: "#58C4DD" });
    sq.name = "hero box";
    const dot = new Dot({ point: [-3, 0, 0] });
    let clock = 0;
    dot.addUpdater((m: any, dt: number) => { clock += dt; m.moveTo([-3 + clock, Math.sin(clock * 3), 0]); });
    this.add(dot);
    await this.play(new FadeIn(sq), { at: "beat:1", runTime: 0.5 });
    await this.play(sq.animate.shift([2, 0, 0]), { at: "beat:2", runTime: 1 });
    const c = new Circle({ color: "#FC6255" });
    this.functionTrack(c, "x", (t) => Math.cos(t), { ref: { module: "./motion.ts", export: "sway" } });
    this.add(c);
    await this.play(new Rotate(sq, Math.PI / 4), { runTime: 0.5 });
    await this.wait(0.5);
  }
}

async function recordDemo() {
  const scene = new Demo({ fps: FPS });
  const rec = recordTimeline(scene);
  const samples: Array<{ t: number; v: Map<any, any> }> = [];
  scene.frameHandler = async (mobjects, _f, t) => {
    samples.push({ t, v: new Map(mobjects.map((m: any) => [m, { c: m.getCenter(), op: m.fillOpacity, w: m.getWidth() }])) });
  };
  await scene.render();
  return { scene, doc: rec.build({ generator: { name: "test" } }), samples };
}

test("recorder: play() compiles to eased two-key tracks anchored on markers", async () => {
  const { doc } = await recordDemo();
  assert.equal(doc.schemaVersion, "0.1.0");
  assert.equal(doc.fps, FPS);
  assert.deepEqual(doc.markers.map((m) => m.id), ["beat:1", "beat:2"]);
  assert.ok(Math.abs(doc.firstFrameTime - 1 / FPS) < 1e-6);
  const hero = doc.layers.find((l) => l.id === "hero-box")!;
  assert.ok(hero, `layers: ${doc.layers.map((l) => l.id)}`);
  assert.equal(hero.name, "hero box");
  // FadeIn at beat:1 (0.5s): opacity 0 -> 1 over 0.5s with the animation's ease.
  const op = hero.tracks.opacity.keys;
  assert.deepEqual(op.map((k) => [k.t, k.v, k.ease]), [[0.5, 0, undefined], [1, 1, "smooth"]]);
  // shift at beat:2 (1.5s): position x 0 -> 2 over 1s, smooth.
  const pos = hero.tracks.position.keys;
  const shiftStart = pos.findIndex((k) => k.t === 1.5);
  assert.ok(shiftStart >= 0, JSON.stringify(pos));
  assert.deepEqual(pos[shiftStart + 1], { t: 2.5, v: [2, 0, 0], ease: "smooth" });
  // The anchors show up on the segments.
  assert.ok(doc.segments.some((sg) => sg.kind === "play" && sg.at === "beat:2" && sg.start === 1.5 && sg.end === 2.5));
  // Function track: recorded as code reference + per-frame samples.
  const circ = doc.layers.find((l) => l.id === "circle-1")!;
  assert.equal(circ.tracks.x.kind, "function");
  assert.deepEqual((circ.tracks.x as any).ref, { module: "./motion.ts", export: "sway" });
  // Updater motion is baked to keyframes (never more than one per frame plus the start).
  const dot = doc.layers.find((l) => l.id === "dot-1")!;
  assert.ok(dot.tracks.position.keys.length > 2 && dot.tracks.position.keys.length <= doc.frameCount + 1);
});

test("recorder: every track reproduces the sampled frames within tolerance", async () => {
  const { doc, samples, scene } = await recordDemo();
  const byLayer = new Map<string, any>();
  // Map layer ids to mobjects by first appearance order (same rule as the recorder).
  const firstSeen: any[] = [];
  for (const s of samples) for (const m of s.v.keys()) if (!firstSeen.includes(m)) firstSeen.push(m);
  doc.layers.forEach((l, i) => byLayer.set(l.id, firstSeen[i]));
  assert.equal(doc.frameCount, samples.length);
  for (const layer of doc.layers) {
    const m = byLayer.get(layer.id);
    for (const s of samples) {
      const st = s.v.get(m);
      if (!st) continue;
      const p = trackValueAt(layer.tracks.position, s.t) as number[];
      assert.ok(Math.hypot(p[0] - st.c[0], p[1] - st.c[1]) < 1e-3, `${layer.id} position at ${s.t}: ${p} vs ${st.c}`);
      const w = trackValueAt(layer.tracks.width, s.t) as number;
      assert.ok(Math.abs(w - st.w) < 1e-3, `${layer.id} width at ${s.t}`);
      const fo = layer.tracks.fillOpacity;
      if (fo) assert.ok(Math.abs((trackValueAt(fo, s.t) as number) - st.op) < 1e-3, `${layer.id} fillOpacity at ${s.t}`);
    }
  }
  assert.ok(scene.time > 3);
});

test("recorder: segments, layer ranges and the dot's baked track are deterministic", async () => {
  const a = (await recordDemo()).doc;
  const b = (await recordDemo()).doc;
  assert.deepEqual(a, b);
});

test("bakeKeyframes: simplifies a sampled function", () => {
  const keys = bakeKeyframes((t) => 2 * t, 0, 1, 30);
  assert.deepEqual(keys, [{ t: 0, v: 0 }, { t: 1, v: 2 }]);
  const wave = bakeKeyframes((t) => Math.sin(t * 6), 0, 2, 30, 1e-3);
  assert.ok(wave.length > 4 && wave.length < 61);
});

test("recorder: Create's stroke draw-on is recorded as strokeEnd", async () => {
  const s = new Scene({ fps: FPS });
  const rec = recordTimeline(s);
  await s.play(new Create(new Circle()), { runTime: 0.5 });
  const doc = rec.build();
  const keys = doc.layers[0].tracks.strokeEnd.keys;
  assert.equal(keys[0].v, 0);
  assert.equal(keys[keys.length - 1].v, 1);
});

// Regression: a channel that holds through one segment and then eases in the
// next must key the start of the eased segment, or the ease spreads back over
// the hold.
test("recorder: an eased move after a hold starts at its own segment", async () => {
  class HoldThenMove extends Scene {
    async construct() {
      const box = new Square();
      box.name = "box";
      await this.play(new FadeIn(box), { runTime: 0.5 });
      await this.play(box.animate.shift([1, 0, 0]), { runTime: 1 });
    }
  }
  const scene = new HoldThenMove({ fps: 10 });
  const truth: Array<[number, number]> = [];
  let box: any;
  scene.observe({ frame: (f) => { box ??= f.mobjects.find((m: any) => m.name === "box"); if (box) truth.push([f.time, box.getCenter()[0]]); } });
  const rec = recordTimeline(scene);
  scene.frameHandler = async () => {};
  await scene.construct();
  const pos = rec.build().layers.find((l) => l.id === "box")!.tracks.position;
  assert.ok(pos.keys.some((k) => Math.abs(k.t - 0.5) < 1e-9 && (k.v as number[])[0] === 0), JSON.stringify(pos.keys));
  for (const [t, x] of truth) {
    assert.ok(Math.abs((trackValueAt(pos, t) as number[])[0] - x) < 1e-3, `x at ${t}`);
  }
});

// Regression: an anchored play() must behave exactly like wait-then-play. The
// `.animate` builder used to be built (its target captured) BEFORE the anchor
// hold, so an updater moving the mobject during the hold was undone.
test("anchors: play(m.animate..., { at }) equals wait() then play()", async () => {
  const run = async (anchored: boolean) => {
    const s = new Scene({ fps: FPS, markers: { cues: [{ name: "go", t: 1 }] } });
    const d = new Dot();
    d.addUpdater((m: any, dt: number) => m.shift([dt, 0, 0]));
    s.add(d);
    const centers: number[][] = [];
    s.frameHandler = async () => { centers.push(d.getCenter().map((x: number) => Math.round(x * 1e6) / 1e6)); };
    if (anchored) await s.play(d.animate.shift([0, 1, 0]), { at: "cue:go", runTime: 0.5 });
    else { await s.wait(1); await s.play(d.animate.shift([0, 1, 0]), { runTime: 0.5 }); }
    return centers;
  };
  assert.deepEqual(await run(true), await run(false));
});
