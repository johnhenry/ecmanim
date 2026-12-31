// Motion checks between keyframes (#206, epic #200).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { Scene } from "../src/scene/Scene.ts";
import { snapshotSceneAt } from "../src/scene/seek.ts";
import { loadVectorFont } from "../src/node.ts";
import { inspectMotion, motionOverlay, inspectFrame, mobjectId } from "../src/measure/index.ts";

await loadVectorFont();

/** Clean endpoints, obstructed midpoint: Mover sweeps through Static. */
function sweep(fps: number, extra?: (s: Scene, a: Text, b: Text) => Promise<void> | void) {
  const a = new Text("Static", { fontSize: 0.6 }).shift([0, 1, 0]);
  const b = new Text("Mover", { fontSize: 0.6 }).shift([-5, 1, 0]);
  const factory = () => {
    const s = new Scene({ fps });
    s.construct = async function () {
      a.moveTo([0, 1, 0]); b.moveTo([-5, 1, 0]); // the factory may be run more than once
      this.add(a, b);
      await this.wait(0.2);
      await this.play(b.animate.shift([10, 0, 0]), { runTime: 2 });
      await this.wait(0.2);
      if (extra) await extra(this, a, b);
    };
    return s;
  };
  return { a, b, factory };
}
const overlaps = (r: any) => r.problems.filter((p: any) => p.check === "text-overlap");

test("exact per-frame inspection finds an overlap that begins and ends mid-transition", async () => {
  const { a, b, factory } = sweep(30);
  const r = await inspectMotion(null, { sceneFactory: factory });
  const [p] = overlaps(r);
  assert.ok(p, JSON.stringify(r.problems.map((x) => x.check)));
  assert.deepEqual(p.objects.map((o: any) => o.id).sort(), [mobjectId(a), mobjectId(b)].sort());
  assert.equal(p.transient, true, "the endpoints are clean");
  assert.ok(p.first.time > 0.2 && p.last.time < 2.2 && p.first.time < p.worst.time + 1e-9 && p.worst.time < p.last.time + 1e-9);
  assert.ok(p.first.frame < p.worst.frame && p.worst.frame < p.last.frame);
  assert.ok(p.samples > 5);
  assert.equal(r.ok, false);
  assert.equal(r.sampling.mode, "exact");
  assert.equal(r.proof.everyFrame, true);
  // Endpoint-only inspection (the old behaviour) sees nothing.
  const ends = await inspectMotion(null, { sceneFactory: factory, sampling: { mode: "times", times: [0, 2.4] } });
  assert.equal(overlaps(ends).length, 0);
  assert.equal(ends.proof.everyFrame, false);
  assert.match(ends.proof.note, /cannot prove/i);
});

test("time ranges, strides and intervals; sampling states when it cannot prove clearance", async () => {
  const { factory } = sweep(30);
  const range = await inspectMotion(null, { sceneFactory: factory, range: { from: 1.0, to: 1.4 } });
  assert.ok(range.samples.every((s) => s.time >= 1.0 - 1e-9 && s.time <= 1.4 + 1e-9));
  assert.ok(range.samples.length >= 11 && range.samples.length <= 14);
  assert.equal(overlaps(range).length, 1);
  const stride = await inspectMotion(null, { sceneFactory: factory, sampling: { mode: "stride", stride: 5 } });
  assert.equal(stride.sampling.mode, "stride");
  assert.equal(stride.proof.everyFrame, false);
  assert.equal(stride.proof.clearanceProven, false);
  const sparse = await inspectMotion(null, { sceneFactory: factory, sampling: { mode: "interval", seconds: 0.5 } });
  assert.ok(sparse.samples.length < range.samples.length + 10);
  const exact = await inspectMotion(null, { sceneFactory: factory });
  assert.equal(exact.proof.everyFrame, true);
  assert.match(exact.proof.note, /between frames/i);
  // A clean scene over every frame still only proves the rendered frames.
  const clean = await inspectMotion(null, { sceneFactory: () => { const s = new Scene({ fps: 10 }); s.construct = async function () { this.add(new Text("Solo", { fontSize: 0.5 })); await this.wait(0.5); }; return s; } });
  assert.equal(clean.ok, true);
  assert.equal(clean.proof.clearanceProven, true);
});

test("results agree across frame rates, and the sampled times are the real frame times", async () => {
  const found: Array<[number, number, number]> = [];
  for (const fps of [15, 30, 60]) {
    const r = await inspectMotion(null, { sceneFactory: sweep(fps).factory });
    const [p] = overlaps(r);
    assert.ok(p, `fps ${fps}`);
    assert.equal(p.transient, true);
    found.push([p.first.time, p.last.time, p.worst.time]);
    assert.ok(Math.abs(r.samples[1].time - r.samples[0].time - 1 / fps) < 1e-6);
  }
  for (const f of found) {
    assert.ok(Math.abs(f[0] - found[2][0]) < 0.1 && Math.abs(f[1] - found[2][1]) < 0.1, JSON.stringify(found));
  }
});

test("sequential, seeked and segmented runs report the same frames", async () => {
  const fx = sweep(30);
  const seq = await inspectMotion(null, { sceneFactory: fx.factory });
  const [p] = overlaps(seq);
  const worst = p.worst;
  // Seeked: re-run only up to the worst frame and inspect that single frame.
  const snap = await snapshotSceneAt(null, worst.time, { sceneFactory: async () => sweep(30).factory() });
  const one = inspectFrame(snap.mobjects, { camera: snap.camera, time: snap.time, frameIndex: snap.frame });
  assert.equal(overlaps(one).length, 1);
  assert.deepEqual(overlaps(one)[0].bounds.map((r: any) => r.x.toFixed(6)), worst.bounds.map((r: any) => r.x.toFixed(6)));
  // Segmented: a backend that skips every segment (counts frames, draws none) sees the same problems.
  const seg = await inspectMotion(null, { sceneFactory: () => { const s = sweep(30).factory(); s.onSegment = () => ({ skip: true }); return s; } });
  assert.deepEqual(overlaps(seg).map((x: any) => [x.check, x.first.frame, x.last.frame, x.worst.frame]), overlaps(seq).map((x: any) => [x.check, x.first.frame, x.last.frame, x.worst.frame]));
  // Repeated runs are identical. Each has its own texts: moving the same ones back leaves a rounding
  // remainder. So their ids differ, and the reports are compared with names in their place.
  const report = (r: any, { a, b }: { a: Text; b: Text }) => JSON.stringify(r).replaceAll(mobjectId(a), "Static").replaceAll(mobjectId(b), "Mover");
  const second = sweep(30);
  assert.equal(report(await inspectMotion(null, { sceneFactory: second.factory }), second), report(seq, fx));
});

test("scoped exemptions separate intentional overlaps from passes", async () => {
  const { a, b, factory } = sweep(30);
  const id = [mobjectId(a), mobjectId(b)];
  const plain = await inspectMotion(null, { sceneFactory: factory });
  const timed = await inspectMotion(null, { sceneFactory: factory, exempt: [{ checks: ["text-overlap"], ids: id, from: 0.8, to: 1.6, reason: "pass-through is the effect" }] });
  const pt = overlaps(timed)[0];
  assert.ok(!pt || pt.first.time < 0.8 || pt.last.time > 1.6, "samples outside the window are still reported");
  assert.ok(timed.suppressed.some((s) => s.check === "text-overlap" && s.reason === "pass-through is the effect" && s.samples > 0));
  const all = await inspectMotion(null, { sceneFactory: factory, exempt: [{ checks: ["text-overlap"], ids: id, reason: "authored" }] });
  assert.equal(overlaps(all).length, 0);
  assert.equal(all.ok, true);
  assert.ok(all.suppressed.length === 1 && all.suppressed[0].samples === overlaps(plain)[0].samples, "suppressed, not passed");
  const wrongIds = await inspectMotion(null, { sceneFactory: factory, exempt: [{ checks: ["text-overlap"], ids: ["Nope#1"], reason: "x" }] });
  assert.equal(overlaps(wrongIds).length, 1);
});

test("transient clipping: a label that leaves the frame mid-animation and comes back", async () => {
  const lbl = new Text("Visiting", { fontSize: 0.6 }).shift([-3, 0, 0]);
  const factory = () => {
    const s = new Scene({ fps: 20 });
    s.construct = async function () {
      this.add(lbl);
      await this.play(lbl.animate.shift([10.5, 0, 0]), { runTime: 1 });
      await this.play(lbl.animate.shift([-10.5, 0, 0]), { runTime: 1 });
    };
    return s;
  };
  const r = await inspectMotion(null, { sceneFactory: factory });
  const cut = r.problems.find((p) => p.check === "cut");
  assert.ok(cut && cut.transient);
  assert.ok(cut.first.time > 0 && cut.last.time < 2);
  assert.equal(cut.severity, "error");
});

test("jitter, abrupt jumps and alternating sides are detected from per-frame positions", async () => {
  const j = new Text("Jittery", { fontSize: 0.5 }).shift([0, 2, 0]);
  const t = new Text("Teleport", { fontSize: 0.5 }).shift([-4, -2, 0]);
  const anchor = new Text("Anchor", { fontSize: 0.5 }).shift([0, -0.5, 0]);
  const flip = new Text("Flipper", { fontSize: 0.5 }).shift([-1.8, -0.5, 0]);
  const factory = () => {
    const s = new Scene({ fps: 30 });
    s.construct = async function () {
      this.add(j, t, anchor, flip);
      let n = 0;
      j.addUpdater((m: any) => { n++; m.shift([n % 2 ? 0.06 : -0.06, 0, 0]); });
      let k = 0;
      flip.addUpdater((m: any) => { k++; if (k % 6 === 0) m.shift([(Math.floor(k / 6) % 2) ? 3.6 : -3.6, 0, 0]); });
      await this.wait(0.5);
      t.shift([8, 0, 0]);
      await this.wait(0.5);
    };
    return s;
  };
  const r = await inspectMotion(null, { sceneFactory: factory, exempt: [{ checks: ["text-overlap", "cut", "small-text", "off-screen"], reason: "not under test" }] });
  const checks = r.problems.map((p) => p.check);
  assert.ok(checks.includes("jitter"), checks.join());
  assert.ok(checks.includes("abrupt-move"), checks.join());
  assert.ok(checks.includes("side-flip"), checks.join());
  const abrupt = r.problems.find((p) => p.check === "abrupt-move")!;
  assert.deepEqual(abrupt.objects.map((o) => o.id), [mobjectId(t)]);
  assert.ok(Math.abs(abrupt.first.time - 0.5) < 0.1);
  // A planned entrance is exempt, and strided sampling declines to judge jumps instead of guessing.
  const planned = await inspectMotion(null, { sceneFactory: factory, exempt: [{ checks: ["abrupt-move"], ids: [mobjectId(t)], from: 0.4, to: 0.6, reason: "cut" }, { checks: ["text-overlap", "cut", "small-text", "off-screen"], reason: "x" }] });
  assert.ok(!planned.problems.some((p) => p.check === "abrupt-move"));
  const strided = await inspectMotion(null, { sceneFactory: factory, sampling: { mode: "stride", stride: 4 } });
  assert.ok(strided.notes.some((n) => /abrupt|jitter/i.test(n)));
  assert.ok(!strided.problems.some((p) => p.check === "jitter" || p.check === "abrupt-move"));
});

test("smooth motion and a planned entrance report nothing temporal", async () => {
  const s0 = sweep(30, async () => {}).factory;
  const fade = new Text("Entering", { fontSize: 0.5 }).shift([0, -2, 0]);
  const factory = () => { const s = s0(); const old = s.construct.bind(s); s.construct = async function () { this.add(fade); fade.setOpacity(0); await old(); fade.setOpacity(1); await this.wait(0.2); }; return s; };
  const r = await inspectMotion(null, { sceneFactory: factory });
  assert.ok(!r.problems.some((p) => p.check === "jitter" || p.check === "abrupt-move" || p.check === "side-flip"), JSON.stringify(r.problems.map((p) => p.check)));
  assert.ok(r.skippedItems.some((i) => i.name && i.check === "all"), "fully transparent frames are listed as skipped, not as clean");
});

test("overlays are separate mobjects; inspecting leaves the scene and its frames untouched", async () => {
  const run = async (inspect: boolean) => {
    const { factory } = sweep(30);
    const out: string[] = [];
    const wrapped = () => {
      const s = factory();
      // Runs after the inspection observer (priority 1000) and records what would be drawn.
      s.observe({ priority: 2000, frame: (info) => { out.push(`${info.frame}:${JSON.stringify(info.mobjects.map((m: any) => m.getAllPoints()))}:${info.mobjects.length}`); } });
      return s;
    };
    let report: any = null;
    if (inspect) report = await inspectMotion(null, { sceneFactory: wrapped });
    else await wrapped().render();
    return { out, report };
  };
  const plain = await run(false);
  const inspected = await run(true);
  assert.ok(plain.out.length > 50);
  assert.deepEqual(inspected.out, plain.out, "frames are identical with and without inspection");
  const report = inspected.report;
  const overlay = motionOverlay(report, { at: "worst" });
  assert.ok(overlay.submobjects.length >= 2);
  const none = motionOverlay({ ...report, problems: [] }, { at: "worst" });
  assert.equal(none.submobjects.length, 0);
  assert.ok(Object.isFrozen(report));
});
