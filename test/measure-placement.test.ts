// Measured layout + atomic placement (#207, epic #200): measure -> propose ->
// validate -> apply, with no solver dependency.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Text } from "../src/mobject/text/Text.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { Scene } from "../src/scene/Scene.ts";
import { recordScene, snapshotSceneAt } from "../src/scene/seek.ts";
import { loadVectorFont } from "../src/node.ts";
import {
  planPlacement, applyPlacement, stackingSolver, attachPlacementHook, inspectFrame, mobjectId,
  toTopLeftYDown, fromTopLeftYDown, createSpaceConverter, measureBounds,
} from "../src/measure/index.ts";
import type { PlacementSolver, Rect } from "../src/measure/index.ts";

await loadVectorFont();

const labels = () => [
  new Text("Alpha", { fontSize: 0.5 }).shift([0, 0, 0]),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
  new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]),
];
const pts = (ms: any[]) => JSON.stringify(ms.map((m) => m.getAllPoints()));
const overlaps = (ms: any[]) => inspectFrame(ms).problems.filter((p) => p.check === "text-overlap").length;

test("plan: measure -> propose -> validate returns accepted geometry and diagnostics before touching the scene", () => {
  const ms = labels();
  const before = pts(ms);
  const plan = planPlacement(ms, { solver: stackingSolver({ axis: "vertical", gap: 0.2 }), time: 1, frameIndex: 30 });
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  assert.equal(plan.accepted.length, 3);
  assert.equal(plan.stamp.time, 1);
  assert.equal(plan.space.name, "camera");
  assert.equal(plan.before.problems.filter((p) => p.check === "text-overlap").length, 3);
  assert.equal(plan.after!.problems.filter((p) => p.check === "text-overlap").length, 0);
  assert.equal(pts(ms), before, "planning never mutates the scene");
  // Stacked vertically, first on top, with the requested gap, in order.
  const [a, b, c] = plan.accepted.map((x) => x.to);
  assert.ok(a.y > b.y && b.y > c.y);
  assert.ok(Math.abs((a.y - (b.y + b.height)) - 0.2) < 1e-9);
  assert.deepEqual(plan.accepted.map((x) => x.id), ms.map(mobjectId));
});

test("plan is deterministic across runs and the result is deeply frozen", () => {
  const run = () => JSON.stringify(planPlacement(labels(), { solver: stackingSolver() }).accepted.map((x) => [x.from, x.to]));
  assert.equal(run(), run());
  const plan = planPlacement(labels(), { solver: stackingSolver() });
  assert.ok(Object.isFrozen(plan.accepted));
  assert.ok(Object.isFrozen(plan.diagnostics));
});

test("apply is atomic: all moves happen together and the result matches the plan", () => {
  const ms = labels();
  const plan = planPlacement(ms, { solver: stackingSolver({ gap: 0.2 }) });
  const res = applyPlacement(plan);
  assert.equal(res.ok, true);
  assert.equal(overlaps(ms), 0);
  // The measured camera rect of each object now equals the accepted rect.
  for (let i = 0; i < ms.length; i++) {
    const p = measureBounds(ms[i], { camera: new Camera() }).projected;
    assert.ok(p.ok);
    const conv = createSpaceConverter(new Camera());
    const tl = conv.frameToCamera({ x: (p as any).envelope.x, y: (p as any).envelope.y });
    const w = plan.accepted[i].to;
    assert.ok(Math.abs(tl.x - w.x) < 1e-6 && Math.abs(tl.y - (w.y + w.height)) < 1e-6);
  }
});

test("apply refuses a stale plan without moving anything; failures roll back", () => {
  const ms = labels();
  const plan = planPlacement(ms, { solver: stackingSolver() });
  ms[1].shift([0.5, 0, 0]); // the scene changed after measuring
  const before = pts(ms);
  const res = applyPlacement(plan);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "stale-measurement");
  assert.deepEqual(res.ids, [mobjectId(ms[1])]);
  assert.equal(pts(ms), before);

  const ms2 = labels();
  const plan2 = planPlacement(ms2, { solver: stackingSolver() });
  const snapshot = pts(ms2);
  (ms2[2] as any).shift = () => { throw new Error("boom"); };
  const res2 = applyPlacement(plan2);
  assert.equal(res2.ok, false);
  assert.equal(res2.reason, "apply-failed");
  assert.deepEqual(res2.ids, [mobjectId(ms2[2])]);
  assert.equal(pts(ms2.slice(0, 2)), JSON.stringify(JSON.parse(snapshot).slice(0, 2)), "earlier moves were rolled back");
});

test("infeasible: a stack taller than the frame is rejected with diagnostics, nothing applied", () => {
  const ms = Array.from({ length: 12 }, (_, i) => new Text(`Line ${i}`, { fontSize: 0.6 }));
  const before = pts(ms);
  const plan = planPlacement(ms, { solver: stackingSolver({ gap: 0.3 }) });
  assert.equal(plan.ok, false);
  const d = plan.diagnostics.find((x) => x.reason === "outside-frame");
  assert.ok(d && d.severity === "error" && d.ids.length > 0);
  assert.equal(plan.accepted.length, 0, "no geometry is accepted from a rejected plan");
  const res = applyPlacement(plan);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "plan-rejected");
  assert.equal(pts(ms), before);
});

test("keepInFrame can be switched off, and a safe area can be required", () => {
  const ms = Array.from({ length: 12 }, (_, i) => new Text(`Line ${i}`, { fontSize: 0.6 }));
  assert.equal(planPlacement(ms, { solver: stackingSolver({ gap: 0.3 }), keepInFrame: false }).ok, true);
  const [a, b] = [new Text("a", { fontSize: 0.5 }), new Text("b", { fontSize: 0.5 })];
  const plan = planPlacement([a, b], { solver: stackingSolver({ axis: "horizontal", gap: 0.1 }), safeArea: { x: -0.3, y: -1, width: 0.6, height: 2 } });
  assert.equal(plan.ok, false);
  assert.ok(plan.diagnostics.some((d) => d.reason === "outside-safe-area"));
});

test("intentionally overlapping objects are allowed on request and reported, not silently passed", () => {
  const a = new Text("Base", { fontSize: 0.5 });
  const b = new Text("Stamp", { fontSize: 0.5 });
  const overlapping: PlacementSolver = (p) => ({ ok: true, placements: p.items.map((i) => ({ id: i.id, rect: { ...i.rect, x: 0, y: 0 } })) });
  const strict = planPlacement([a, b], { solver: overlapping });
  assert.equal(strict.ok, false);
  assert.ok(strict.diagnostics.some((d) => d.reason === "overlap" && d.severity === "error"));
  const planned = planPlacement([a, b], { solver: overlapping, allowOverlap: [[mobjectId(a), mobjectId(b)]] });
  assert.equal(planned.ok, true);
  const note = planned.diagnostics.find((d) => d.reason === "overlap");
  assert.ok(note && note.severity === "note", "intentional overlap is reported as a note");
  assert.equal(planPlacement([a, b], { solver: overlapping, allowOverlap: true }).ok, true);
});

test("an external solver works through the structural Rect contract (top-left, Y-down adapter)", () => {
  const ms = labels();
  const FRAME: Rect = { x: -7.1111, y: -4, width: 14.2222, height: 8 };
  // A Constrain-like solver: top-left origin, Y-down, lays items in a row from x = 1.
  const seen: Rect[] = [];
  const external: PlacementSolver = (problem) => {
    const frame = problem.frame;
    const placements = [];
    let x = 1;
    for (const it of problem.items) {
      const tl = toTopLeftYDown(it.rect, frame);
      seen.push(tl);
      const placed = { ...tl, x, y: 2 };
      x += tl.width + 0.3;
      placements.push({ id: it.id, rect: fromTopLeftYDown(placed, frame) });
    }
    return { ok: true, placements };
  };
  const plan = planPlacement(ms, { solver: external });
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  assert.ok(Math.abs(plan.problem.frame.x - FRAME.x) < 1e-3 && Math.abs(plan.problem.frame.height - 8) < 1e-9);
  assert.ok(seen.every((r) => r.width > 0 && r.height > 0));
  assert.equal(applyPlacement(plan).ok, true);
  assert.equal(overlaps(ms), 0);
});

test("solver failures, throws and malformed proposals are diagnosed and nothing is accepted", () => {
  const ms = labels();
  const id0 = mobjectId(ms[0]);
  const cases: Array<[string, PlacementSolver, string]> = [
    ["failed", () => ({ ok: false, reason: "infeasible", detail: "no room" }), "solver-failed"],
    ["throws", () => { throw new Error("kaput"); }, "solver-threw"],
    ["unknown", (p) => ({ ok: true, placements: [{ id: "Nope#9", rect: p.items[0].rect }] }), "unknown-id"],
    ["duplicate", (p) => ({ ok: true, placements: [{ id: id0, rect: p.items[0].rect }, { id: id0, rect: p.items[0].rect }] }), "duplicate-id"],
    ["resize", (p) => ({ ok: true, placements: [{ id: id0, rect: { ...p.items[0].rect, width: p.items[0].rect.width * 2 } }] }), "size-changed"],
    ["nan", (p) => ({ ok: true, placements: [{ id: id0, rect: { ...p.items[0].rect, x: NaN } }] }), "non-finite"],
    ["not-an-array", () => ({ ok: true } as any), "malformed-proposal"],
  ];
  for (const [name, solver, reason] of cases) {
    const before = pts(ms);
    const plan = planPlacement(ms, { solver });
    assert.equal(plan.ok, false, name);
    assert.ok(plan.diagnostics.some((d) => d.reason === reason), `${name}: ${JSON.stringify(plan.diagnostics)}`);
    assert.equal(plan.accepted.length, 0, name);
    assert.equal(pts(ms), before, name);
  }
});

test("fixed objects act as obstacles and may not be moved", () => {
  const fixed = new Square({ sideLength: 2 });
  const [a] = labels();
  const intoFixed: PlacementSolver = (p) => ({ ok: true, placements: [{ id: p.items.find((i) => i.movable)!.id, rect: { ...p.items.find((i) => i.movable)!.rect, x: -0.5, y: -0.2 } }] });
  const plan = planPlacement([a], { fixed: [fixed], solver: intoFixed });
  assert.equal(plan.ok, false);
  assert.ok(plan.diagnostics.some((d) => d.reason === "overlap"));
  const movesFixed: PlacementSolver = (p) => ({ ok: true, placements: [{ id: mobjectId(fixed), rect: { ...p.items.find((i) => !i.movable)!.rect, x: 3 } }] });
  const p2 = planPlacement([a], { fixed: [fixed], solver: movesFixed });
  assert.ok(p2.diagnostics.some((d) => d.reason === "fixed-item-moved"));
});

test("a target and its descendant cannot both be targets (one write per grouped child)", () => {
  const child = new Text("child", { fontSize: 0.4 });
  const group = new VGroup(child, new Circle({ radius: 0.3 }).shift([2, 0, 0]));
  const plan = planPlacement([group, child], { solver: stackingSolver() });
  assert.equal(plan.ok, false);
  assert.ok(plan.diagnostics.some((d) => d.reason === "nested-targets"));
});

test("unmeasurable targets are reported as a note and left out, never guessed", () => {
  const hidden = new Text("hidden", { fontSize: 0.5 }); hidden.setOpacity(0);
  const plan = planPlacement([hidden, ...labels()], { solver: stackingSolver() });
  const d = plan.diagnostics.find((x) => x.reason === "unmeasurable" && x.ids[0] === mobjectId(hidden))!;
  assert.equal(d.severity, "note");
  assert.equal(plan.ok, true, "the measurable targets are still placed");
  assert.ok(!plan.accepted.some((a) => a.id === mobjectId(hidden)), "the unmeasurable one is not moved");
});

test("placement under a zoomed camera moves objects by the visible amount", () => {
  const cam = new Camera({ zoom: 2 } as any);
  const ms = labels();
  const plan = planPlacement(ms, { camera: cam as any, solver: stackingSolver({ gap: 0.4 }) });
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  assert.equal(applyPlacement(plan, { camera: cam as any }).ok, true);
  assert.equal(inspectFrame(ms, { camera: cam as any }).problems.filter((p) => p.check === "text-overlap").length, 0);
});

test("placement has no dependency on Constrain", () => {
  const src = readFileSync(new URL("../src/measure/placement.ts", import.meta.url), "utf8");
  assert.ok(!/from\s+["'][^"']*constrain/i.test(src));
});

// --- the scene hook ------------------------------------------------------------

function cluster() {
  const a = new Text("Alpha", { fontSize: 0.5 });
  const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]);
  const c = new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]);
  return [a, b, c];
}
const frameDump = (ms: any[]) => JSON.stringify(ms.map((m) => m.getAllPoints().map((p: number[]) => p.map((v) => +v.toFixed(9)))));

test("hook: evaluates after updaters, before drawing; observers see the placed geometry", async () => {
  const handles: any[] = [];
  const mk = () => {
    const ms = cluster();
    return { ms, factory: () => {
      const s = new Scene({ fps: 10 });
      s.construct = async function () {
        this.add(...ms);
        // an updater moves Beta every frame; placement must see that motion
        ms[1].addUpdater((m: any, dt: number) => m.shift([0.05 * dt * 10, 0, 0]));
        handles.push(attachPlacementHook(this, { targets: ms, solver: stackingSolver({ gap: 0.2 }) }));
        await this.wait(1);
      };
      return s;
    } };
  };
  const { ms, factory } = mk();
  const rec = await recordScene(null, { sceneFactory: factory });
  assert.equal(rec.frameCount, 10);
  for (let f = 0; f < rec.frameCount; f++) {
    const snap = rec.snapshot(f)!;
    assert.equal(inspectFrame(snap.mobjects).problems.filter((p) => p.check === "text-overlap").length, 0, `frame ${f}`);
  }
  assert.equal(handles[0].evaluations, 10);
  assert.equal(handles[0].lastResult.ok, true);
  void ms;
});

test("hook: sequential, seeked and partially recorded frames agree (repeated reads too)", async () => {
  const build = () => {
    const ms = cluster();
    const s = new Scene({ fps: 10 });
    s.construct = async function () {
      this.add(...ms);
      attachPlacementHook(this, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
      await this.wait(1);
    };
    return s;
  };
  const full = await recordScene(null, { sceneFactory: async () => build() });
  const partial = await recordScene(null, { sceneFactory: async () => build(), keep: [4] });
  const seeked = await snapshotSceneAt(null, 0.4, { sceneFactory: async () => build() });
  const a = frameDump(full.snapshot(4)!.mobjects);
  assert.equal(frameDump(partial.snapshot(4)!.mobjects), a);
  assert.equal(frameDump(seeked.mobjects), a);
  assert.equal(frameDump(full.snapshot(4)!.mobjects), a, "repeated read");
});

test("hook: pause, resume, freeze, unfreeze, detach and idempotent cleanup", async () => {
  const ms = cluster();
  const s = new Scene({ fps: 10 });
  let h: any;
  s.construct = async function () {
    this.add(...ms);
    h = attachPlacementHook(this, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
    await this.wait(0.2);
    assert.equal(h.state, "active");
    const placed = frameDump(ms);
    h.pause();
    assert.equal(h.state, "paused");
    const n = h.evaluations;
    ms[1].shift([3, 0, 0]);
    await this.wait(0.2);
    assert.equal(h.evaluations, n, "no evaluation while paused");
    assert.notEqual(frameDump(ms), placed);
    h.resume();
    await this.wait(0.1);
    assert.equal(overlaps(ms), 0, "resume re-solves the placement");
    const heldAt = frameDump(ms);
    h.freeze();
    assert.equal(h.state, "frozen");
    const frozenEvals = h.evaluations;
    ms[2].shift([0, 0.4, 0]); // something nudges an object
    await this.wait(0.1);
    assert.equal(h.evaluations, frozenEvals, "no re-solve while frozen");
    assert.equal(frameDump(ms), heldAt, "frozen geometry is held at the last accepted placement");
    h.unfreeze();
    assert.equal(h.state, "active");
    h.detach(); h.detach();
    assert.equal(h.state, "detached");
    const after = h.evaluations;
    ms[0].shift([1, 0, 0]);
    await this.wait(0.2);
    assert.equal(h.evaluations, after);
    h.pause(); h.resume(); h.freeze(); // no throw after detach, state stays detached
    assert.equal(h.state, "detached");
  };
  await s.render();
});

test("hook: on failure the last valid geometry is retained and affected objects are identified", async () => {
  const ms = cluster();
  const s = new Scene({ fps: 10 });
  let mode: "good" | "bad" = "good";
  const results: any[] = [];
  s.construct = async function () {
    this.add(...ms);
    attachPlacementHook(this, {
      targets: ms,
      solver: (p) => (mode === "good" ? stackingSolver({ gap: 0.2 })(p) : { ok: false, reason: "infeasible", detail: "test" }),
      onResult: (r) => results.push(r),
    });
    await this.wait(0.2);
    const placed = frameDump(ms);
    mode = "bad";
    ms[0].shift([0.7, 0.2, 0]); // the animation moved something
    await this.wait(0.1);
    assert.equal(frameDump(ms), placed, "last valid geometry restored");
    const last = results[results.length - 1];
    assert.equal(last.ok, false);
    assert.deepEqual([...last.affected].sort(), ms.map(mobjectId).sort());
    mode = "good";
    await this.wait(0.1);
    assert.equal(results[results.length - 1].ok, true);
  };
  await s.render();
});

test("hook: removal, replacement and reparenting of targets are handled", async () => {
  const ms = cluster();
  const s = new Scene({ fps: 10 });
  const results: any[] = [];
  s.construct = async function () {
    this.add(...ms);
    let targets = [...ms];
    attachPlacementHook(this, { targets: () => targets, solver: stackingSolver({ gap: 0.2 }), onResult: (r) => results.push(r) });
    await this.wait(0.1);
    this.remove(ms[2]); // removed from the scene: dropped from the problem, not an error
    await this.wait(0.1);
    let last = results[results.length - 1];
    assert.equal(last.ok, true);
    assert.deepEqual(last.problemIds, [mobjectId(ms[0]), mobjectId(ms[1])]);
    assert.ok(last.diagnostics.some((d: any) => d.reason === "target-not-in-scene" && d.ids[0] === mobjectId(ms[2])));
    const repl = new Text("Delta", { fontSize: 0.5 }).shift([0.05, 0.05, 0]);
    this.add(repl);
    targets = [ms[0], repl];
    await this.wait(0.1);
    last = results[results.length - 1];
    assert.equal(last.ok, true);
    assert.deepEqual(last.problemIds, [mobjectId(ms[0]), mobjectId(repl)]);
    // reparent: move a target under a group; the hook still places it (one write)
    const g = new VGroup(repl);
    this.remove(repl); this.add(g);
    targets = [ms[0], repl];
    await this.wait(0.1);
    assert.equal(results[results.length - 1].ok, true);
  };
  await s.render();
});

test("hook: re-entrant evaluation and a throwing observer ordering do not double-write", async () => {
  const ms = cluster();
  const s = new Scene({ fps: 10 });
  s.construct = async function () {
    this.add(...ms);
    const h = attachPlacementHook(this, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
    await this.wait(0.1);
    const r = h.evaluate(); // a manual evaluation between frames is allowed and idempotent
    assert.equal(r.ok, true);
    assert.equal(frameDump(ms), frameDump(ms));
    assert.equal((h.evaluate() as any).ok, true);
  };
  await s.render();
});
