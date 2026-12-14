// Crossing and occlusion over time (#206 on top of #172's crossing/covered checks).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { Line, Rectangle } from "../src/mobject/geometry.ts";
import { Scene } from "../src/scene/Scene.ts";
import { snapshotSceneAt } from "../src/scene/seek.ts";
import { loadVectorFont } from "../src/node.ts";
import { inspectMotion, inspectFrame, motionOverlay, mobjectId } from "../src/measure/index.ts";

await loadVectorFont();

/**
 * A text sits at (0, 1). A vertical rule sweeps left to right THROUGH it, and
 * a filled panel slides over it later: both endpoints of each transition are clean.
 */
function fixture(fps: number) {
  const label = new Text("Quarterly", { fontSize: 0.6 }).shift([0, 1, 0]);
  const rule = new Line([-5, 0.2, 0], [-5, 1.8, 0], { color: "#ff3b30" });
  const panel = new Rectangle({ width: 4, height: 2, fillColor: "#0a84ff", fillOpacity: 1, strokeWidth: 0 }).shift([-9, 1, 0]);
  const factory = () => {
    const s = new Scene({ fps });
    s.construct = async function () {
      label.moveTo([0, 1, 0]);
      rule.become(new Line([-5, 0.2, 0], [-5, 1.8, 0]));
      panel.moveTo([-9, 1, 0]);
      this.add(label, rule, panel);
      await this.wait(0.2);
      await this.play(rule.animate.shift([10, 0, 0]), { runTime: 2 });
      await this.wait(0.2);
      await this.play(panel.animate.shift([9, 0, 0]), { runTime: 1.5 });
      await this.play(panel.animate.shift([9, 0, 0]), { runTime: 1.5 });
      await this.wait(0.2);
    };
    return s;
  };
  return { label, rule, panel, factory };
}
const by = (r: any, check: string) => r.problems.filter((p: any) => p.check === check);

test("a line sweeping through text is a transient crossing: clean endpoints, first/last/worst recorded", async () => {
  const { label, rule, factory } = fixture(30);
  const r = await inspectMotion(null, { sceneFactory: factory });
  const [p] = by(r, "crossing");
  assert.ok(p, JSON.stringify(r.problems.map((x) => x.check)));
  assert.deepEqual(p.objects.map((o: any) => o.id).sort(), [mobjectId(label), mobjectId(rule)].sort());
  assert.equal(p.transient, true);
  assert.ok(p.first.time > 0.2 && p.last.time < 2.2);
  assert.ok(p.first.frame < p.worst.frame || p.first.frame === p.worst.frame);
  assert.ok(p.samples > 3);
  // endpoint-only inspection sees no crossing: this is what #206 exists to catch
  const ends = await inspectMotion(null, { sceneFactory: factory, sampling: { mode: "times", times: [0, 0.1], end: true } });
  assert.equal(by(ends, "crossing").length, 0);
  assert.equal(ends.proof.everyFrame, false);
});

test("a panel sliding over text is transient occlusion (covered), reported with the panel's ID", async () => {
  const { label, panel, factory } = fixture(30);
  const r = await inspectMotion(null, { sceneFactory: factory });
  const [p] = by(r, "covered");
  assert.ok(p);
  assert.equal(p.objects[0].id, mobjectId(label));
  assert.ok(p.objects.some((o: any) => o.id === mobjectId(panel)));
  assert.ok(p.worst.magnitude > 0.9, "at its worst the text is nearly fully hidden");
});

test("crossing and covered agree across 15, 30 and 60 fps", async () => {
  const seen: number[][] = [];
  for (const fps of [15, 30, 60]) {
    const r = await inspectMotion(null, { sceneFactory: fixture(fps).factory });
    const c = by(r, "crossing")[0], v = by(r, "covered")[0];
    assert.ok(c && v, `fps ${fps}`);
    seen.push([c.first.time, c.last.time, v.first.time, v.last.time]);
  }
  for (const s of seen) for (let i = 0; i < 4; i++) assert.ok(Math.abs(s[i] - seen[2][i]) < 0.1, JSON.stringify(seen));
});

test("seeked and segment-skipping runs see the same crossing", async () => {
  const seq = await inspectMotion(null, { sceneFactory: fixture(30).factory });
  const c = by(seq, "crossing")[0];
  const snap = await snapshotSceneAt(null, c.worst.time, { sceneFactory: async () => fixture(30).factory() });
  const one = inspectFrame(snap.mobjects, { camera: snap.camera, time: snap.time, frameIndex: snap.frame });
  assert.equal(by(one, "crossing").length, 1);
  const seg = await inspectMotion(null, { sceneFactory: () => { const s = fixture(30).factory(); s.onSegment = () => ({ skip: true }); return s; } });
  const key = (r: any) => by(r, "crossing").concat(by(r, "covered")).map((x: any) => [x.check, x.first.frame, x.last.frame, x.worst.frame]);
  assert.deepEqual(key(seg), key(seq));
});

test("segment-end sampling sees settled states only, and says it cannot prove clearance", async () => {
  const r = await inspectMotion(null, { sceneFactory: fixture(30).factory, sampling: { mode: "segments" } });
  assert.equal(r.sampling.mode, "segments");
  assert.ok(r.samples.length >= 4);
  assert.equal(by(r, "crossing").length, 0, "the rule is past the text at the end of its play");
  assert.equal(r.proof.clearanceProven, false);
  assert.match(r.proof.note, /cannot prove/i);
  // after the second panel play the panel rests over the right half of the frame, off the text
  assert.ok(r.segments && r.segments.length >= 4);
});

test("inspection state does not leak into rendering: frames are identical with and without it", async () => {
  const run = async (inspect: boolean) => {
    const out: string[] = [];
    const wrapped = () => {
      const s = fixture(30).factory();
      s.observe({ priority: 2000, frame: (info) => { const walk = (m: any): any => ({ p: m.getAllPoints?.() ?? m.points, o: m.opacity, f: m.fillOpacity, s: m.strokeOpacity, w: m.strokeWidth, c: m.color, fc: m.fillColor, sc: m.strokeColor, z: m.zIndex, t: m.text, k: (m.submobjects ?? []).map(walk) });
        out.push(`${info.frame}:${JSON.stringify(info.mobjects.map(walk))}`); } });
      return s;
    };
    if (inspect) await inspectMotion(null, { sceneFactory: wrapped });
    else await wrapped().render();
    return out;
  };
  const plain = await run(false);
  assert.ok(plain.length > 100);
  assert.deepEqual(await run(true), plain);
});

test("overlay outlines the first, last and worst occurrence as separate mobjects", async () => {
  const r = await inspectMotion(null, { sceneFactory: fixture(30).factory });
  for (const at of ["first", "last", "worst"] as const) assert.ok(motionOverlay(r, { at }).submobjects.length >= 2);
});

test("a scoped exemption turns an intentional pass-through into a suppressed record, not a clean pass", async () => {
  const { label, rule, factory } = fixture(30);
  const r = await inspectMotion(null, {
    sceneFactory: factory,
    exempt: [{ checks: ["crossing"], ids: [mobjectId(rule), mobjectId(label)], from: 0.2, to: 2.4, reason: "scanning rule" }],
  });
  assert.equal(by(r, "crossing").length, 0);
  assert.ok(r.suppressed.some((s: any) => s.check === "crossing" && s.reason === "scanning rule" && s.samples > 3));
});
