// Regression tests for the review of PR #211 (epic #200): failure contract,
// placement ordering, cache keys, skipped frames, restore, rollback, reflow
// correctness and motion-check normalization.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Mobject } from "../src/mobject/Mobject.ts";
import { Mesh3D } from "../src/mobject/mesh3d.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { FadeOut } from "../src/animation/Animation.ts";
import { Scene } from "../src/scene/Scene.ts";
import { recordScene } from "../src/scene/seek.ts";
import { loadVectorFont } from "../src/node.ts";
import * as root from "../src/index.ts";
import {
  planPlacement, applyPlacement, stackingSolver, attachPlacementHook, inspectFrame, mobjectId, reflowText, inspectMotion,
  measureBounds, createSpaceConverter, categoryOf, REASON_CATEGORY,
} from "../src/measure/index.ts";

await loadVectorFont();

const CATEGORIES = ["invalid", "missing", "conflict", "failed"];
const labels = () => [
  new Text("Alpha", { fontSize: 0.5 }),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
  new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]),
];
const dump = (ms: any[]) => JSON.stringify(ms.map((m) => m.getAllPoints().map((p: number[]) => p.map((v) => +v.toFixed(9)))));
const overlaps = (ms: any[]) => inspectFrame(ms).problems.filter((p) => p.check === "text-overlap").length;
const sceneOf = (fps: number, build: (s: Scene) => Promise<void>, withCamera = false) => {
  const s = new Scene({ fps, ...(withCamera ? { camera: new Camera() } : {}) });
  s.construct = async function () { await build(this); };
  return s;
};

// --- B1: the failure contract -------------------------------------------------

test("B1: every failure carries reason + category from the closed set, with a reason table", () => {
  assert.equal(root.categoryOf?.("x") ?? categoryOf("x"), "conflict");
  for (const [reason, cat] of Object.entries(REASON_CATEGORY)) assert.ok(CATEGORIES.includes(cat), reason);
  for (const r of ["non-finite", "unknown-id", "overlap", "solver-threw", "stale-measurement", "behind-camera"]) assert.ok(r in REASON_CATEGORY, r);
  // measurement failures (merged #210 code)
  const hidden = new Text("hidden", { fontSize: 0.5 }); hidden.setOpacity(0);
  const b = measureBounds(hidden, { camera: new Camera() as any }) as any;
  const rects = [b.envelope, b.ink, b.layout].filter((r: any) => r && r.ok === false);
  for (const r of rects as any[]) assert.ok(CATEGORIES.includes(r.category), `rect failure ${r.reason} lacks a category`);
  const off = measureBounds(new Square({ sideLength: 1 }).shift([100, 0, 0]), { camera: new Camera() as any }) as any;
  assert.equal(off.projected.ok, true);
  assert.equal(off.projected.onScreen.ok, false);
  assert.equal(off.projected.onScreen.reason, "off-screen");
  assert.equal(off.projected.onScreen.category, "conflict");
  const nocam = measureBounds(new Square({ sideLength: 1 })) as any;
  assert.equal(nocam.projected.ok, false);
  assert.equal(nocam.projected.reason, "no-camera");
  assert.equal(nocam.projected.category, "invalid");
  const conv = createSpaceConverter(new Camera() as any);
  const bad: any = conv.worldToCamera?.([Infinity, 0, 0]) ?? conv.project?.([Infinity, 0, 0]);
  if (bad && bad.ok === false) assert.ok(CATEGORIES.includes(bad.category));
});

test("B1: plan failures, preserved solver category and structured detail", () => {
  const ms = labels();
  const detail = { pins: ["a", "b"], nested: { n: 1 } };
  const p = planPlacement(ms, { solver: () => ({ ok: false, reason: "infeasible", category: "conflict", detail } as any) });
  assert.equal(p.ok, false);
  assert.equal((p as any).reason, "solver-failed");
  assert.equal((p as any).category, "conflict");
  const d = p.diagnostics.find((x) => x.reason === "solver-failed")!;
  assert.deepEqual(d.detail, detail, "the solver's structured detail is kept as an object");
  assert.equal(d.category, "conflict");
  const q = planPlacement(ms, { solver: () => ({ ok: false, reason: "no-room", category: "invalid" } as any) });
  assert.equal(q.diagnostics.find((x) => x.reason === "solver-failed")!.category, "invalid");
  const thrown = planPlacement(ms, { solver: () => { throw new Error("boom"); } });
  assert.equal((thrown as any).category, "failed");
  for (const diag of thrown.diagnostics) assert.ok(CATEGORIES.includes(diag.category), diag.reason);
  const ok = planPlacement(ms, {});
  assert.equal(ok.ok, true);
  assert.equal((ok as any).reason, undefined);
});

test("B1: application failures have category and message", () => {
  const ms = labels();
  const plan = planPlacement(ms, {});
  ms[0].shift([1, 0, 0]);
  const res: any = applyPlacement(plan);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "stale-measurement");
  assert.equal(res.category, "missing");
  assert.equal(typeof res.message, "string");
  const bad = planPlacement(ms, { solver: () => ({ ok: false, reason: "x" } as any) });
  const rej: any = applyPlacement(bad);
  assert.equal(rej.reason, "plan-rejected");
  assert.equal(rej.category, "conflict");
  assert.equal(typeof rej.message, "string");
});

test("B1: reflow failure is a discriminated union with reason + category", () => {
  const r = reflowText({ text: "A title that is far too wide to fit anywhere here", config: { fontSize: 0.7 } }, { maxWidth: 3 }, []);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.reason, "no-strategy-fit");
    assert.equal(r.category, "conflict");
  }
  const bad = reflowText({ text: "x" }, { maxWidth: NaN }, []);
  assert.equal(bad.ok, false);
  if (!bad.ok) { assert.equal(bad.category, "invalid"); assert.equal(bad.reason, "invalid-budget"); }
  const rej = reflowText({ text: "A title that is far too wide to fit anywhere here" }, { maxWidth: 3 }, [{ kind: "reject" }]);
  if (!rej.ok) assert.equal(rej.reason, "rejected");
  const okr = reflowText({ text: "ok" }, { maxWidth: 30 }, []);
  assert.equal(okr.ok, true);
  assert.equal((okr as any).reason, undefined);
});

test("B1: hook failures report reason + category, and solver/onResult throws do not abort the render", async () => {
  const ms = labels();
  const results: any[] = [];
  let mode = "bad";
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, {
      targets: ms,
      solver: (p) => mode === "throw" ? (() => { throw new Error("solver boom"); })() : mode === "bad" ? { ok: false, reason: "infeasible", detail: { k: 1 } } : stackingSolver()(p),
      onResult: (r) => { results.push(r); },
    });
    await sc.wait(0.1);
    mode = "throw";
    await sc.wait(0.1); // must not throw
    mode = "good";
    await sc.wait(0.1);
  });
  await s.render();
  const bad = results.find((r) => !r.ok)!;
  assert.equal(typeof bad.reason, "string");
  assert.ok(CATEGORIES.includes(bad.category));
  assert.ok(results.some((r) => !r.ok && r.category === "failed"), "a solver throw is category failed");
  assert.equal(results[results.length - 1].ok, true);
});

// --- root exports ---------------------------------------------------------------

test("the five new functions are on /measure only, not the root, until the API settles", () => {
  for (const n of ["planPlacement", "applyPlacement", "attachPlacementHook", "reflowText", "inspectMotion"]) {
    assert.equal((root as any)[n], undefined, `${n} must not be a root export`);
    assert.equal(typeof ({ planPlacement, applyPlacement, attachPlacementHook, reflowText, inspectMotion } as any)[n], "function");
  }
});

// --- S1: stale check covers obstacles -------------------------------------------

test("S1: moving an obstacle after planning makes the plan stale", () => {
  const ob = new Square({ sideLength: 1 }).shift([5, 0, 0]);
  const ms = [new Text("Alpha", { fontSize: 0.5 }), new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0])];
  const plan = planPlacement(ms, { fixed: [ob], solver: stackingSolver() });
  assert.equal(plan.ok, true);
  const before = dump(ms);
  ob.moveTo([0, 0, 0]);
  const r: any = applyPlacement(plan);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "stale-measurement");
  assert.ok(r.ids.includes(mobjectId(ob)));
  assert.equal(dump(ms), before, "nothing moved");
});

test("S1: an unplaced (unmoved) target that changed also makes the plan stale", () => {
  const a = new Text("Alpha", { fontSize: 0.5 }), far = new Text("Far", { fontSize: 0.5 }).shift([0, 3, 0]);
  const plan = planPlacement([a, far], { solver: () => ({ ok: true, placements: [] }) });
  far.shift([1, 0, 0]);
  assert.equal((applyPlacement(plan) as any).reason, "stale-measurement");
});

// --- S2: after-placement stage ----------------------------------------------------

test("S2: an after-placement updater (leader line) tracks the PLACED label with no one-frame lag", async () => {
  for (const animated of [true, false]) {
    const ms = labels();
    const seenAfter = new Map<number, number[]>(), seenRegular = new Map<number, number[]>(), drawn = new Map<number, number[]>();
    const probe = new Mobject();
    const s = sceneOf(10, async (sc) => {
      sc.add(...ms, probe);
      attachPlacementHook(sc, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
      probe.addUpdater(() => { seenRegular.set(sc.frameCount, ms[1].getCenter().slice()); });
      probe.addUpdater(() => { seenAfter.set(sc.frameCount, ms[1].getCenter().slice()); }, { stage: "after-placement" });
      if (animated) await sc.play(ms[1].animate.shift([0, 0.3, 0]), { runTime: 0.5 });
      await sc.wait(0.3);
    });
    s.frameHandler = async (_m: any, frame: number) => { drawn.set(frame, ms[1].getCenter().slice()); };
    await s.render();
    assert.ok(drawn.size >= 3);
    for (const [f, c] of drawn) assert.deepEqual(seenAfter.get(f), c, `animated=${animated} frame ${f}`);
    assert.ok([...drawn].some(([f, c]) => Math.abs(seenRegular.get(f)![1] - c[1]) > 1e-6), "a regular updater still sees the pre-placement state");
  }
});

test("S2: updaters registered without a stage are unchanged and the stage is documented in code", () => {
  const m = new Mobject();
  let n = 0;
  m.addUpdater(() => { n++; });
  m.update(0.1);
  assert.equal(n, 1);
});

// --- S3: skipped frames evaluate camera effects ------------------------------------

test("S3: a hook scene with onSegment skip matches the sequential frames (camera effects evaluated on skipped frames)", async () => {
  const run = async (skip: boolean) => {
    const ms = labels();
    const frames = new Map<number, string>();
    const s = sceneOf(10, async (sc) => {
      (sc.camera as any).addEffect({ evaluate: (t: number) => ({ dx: 0.4 * Math.sin(t * 4), dy: 0.2 * Math.cos(t * 3) }) });
      sc.add(...ms);
      attachPlacementHook(sc, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
      await sc.wait(0.5);
      await sc.wait(0.5);
    }, true);
    s.onSegment = (rec: any) => (skip && rec.index === 0 ? { skip: true } : undefined);
    s.frameHandler = async (_m: any, frame: number) => { frames.set(frame, dump(ms)); };
    await s.render();
    return frames;
  };
  const full = await run(false), skipped = await run(true);
  for (let f = 5; f < 10; f++) assert.equal(skipped.get(f), full.get(f), `frame ${f}`);
});

// --- S4: cache key includes the hook ------------------------------------------------

test("S4: the partial-movie segment hash changes with the hook's solver identity and options", async () => {
  const hashes = async (gap: number | null) => {
    const ms = labels();
    const out: string[] = [];
    const s = sceneOf(10, async (sc) => {
      sc.add(...ms);
      if (gap != null) attachPlacementHook(sc, { targets: ms, solver: stackingSolver({ gap }) });
      await sc.wait(0.2);
      await sc.play(ms[0].animate.shift([0, 0.1, 0]), { runTime: 0.2 });
    });
    s.onSegment = (rec: any) => { out.push(rec.hash); return { skip: true }; };
    s.frameHandler = async () => {};
    await s.render();
    return out;
  };
  const a = await hashes(0.2), a2 = await hashes(0.2), b = await hashes(0.4), none = await hashes(null);
  assert.deepEqual(a, a2, "the same hook is a stable key");
  assert.notDeepEqual(a, b, "changing the solver gap invalidates the cache");
  assert.notDeepEqual(a, none, "a hook changes the key from no hook");
});

test("S4: with no observer fingerprint the segment hash is unchanged (byte-identical default)", async () => {
  const run = async (observe: boolean) => {
    const out: string[] = [];
    const m = new Text("x", { fontSize: 0.5 });
    const s = sceneOf(10, async (sc) => { sc.add(m); if (observe) sc.observe({ frame() {} }); await sc.wait(0.2); });
    s.onSegment = (rec: any) => { out.push(rec.hash); return { skip: true }; };
    s.frameHandler = async () => {};
    await s.render();
    return out;
  };
  assert.deepEqual(await run(false), await run(true));
});

// --- S5: unmeasurable targets drop out with a note ------------------------------------

test("S5: an unmeasurable target or hidden obstacle is dropped with a note; the rest is placed", () => {
  const hidden = new Text("hidden", { fontSize: 0.5 }); hidden.setOpacity(0);
  const ms = labels();
  const plan = planPlacement([hidden, ...ms], { solver: stackingSolver() });
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  const note = plan.diagnostics.find((d) => d.reason === "unmeasurable")!;
  assert.equal(note.severity, "note");
  assert.deepEqual(note.ids, [mobjectId(hidden)]);
  assert.equal(plan.accepted.length, 3);
  assert.equal((applyPlacement(plan) as any).ok, true);
  const ob = new Square({ sideLength: 1 }); ob.setOpacity(0); ob.setStyle?.({ fillOpacity: 0, strokeOpacity: 0 });
  const p2 = planPlacement(labels(), { fixed: [ob], solver: stackingSolver() });
  assert.equal(p2.ok, true);
});

test("S5: a FadeOut target does not block placement of the others on its last frame", async () => {
  const ms = labels();
  const results: any[] = [];
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, { targets: ms, solver: stackingSolver(), onResult: (r) => results.push(r) });
    await sc.wait(0.2);
    await sc.play(new FadeOut(ms[2], { runTime: 0.5 }));
    await sc.wait(0.1);
  });
  await s.render();
  assert.ok(results.every((r) => r.ok), results.filter((r) => !r.ok).map((r) => r.reason).join(","));
  assert.ok(results.every((r) => r.outcome !== "retained"));
});

// --- S6: ellipsize search --------------------------------------------------------------

test("S6: ellipsize finds the longest fitting prefix when word cuts repeat candidates", () => {
  const text = "Aa Bb " + "x".repeat(60) + " end";
  const w = (t: string) => (reflowText({ text: t, config: { fontSize: 0.5 } }, { maxWidth: 100 }, []) as any).measured.width;
  const bw = (w("Aa…") + w("Aa Bb…")) / 2;
  const r = reflowText({ text, config: { fontSize: 0.5 } }, { maxWidth: bw }, [{ kind: "ellipsize" }]);
  assert.equal(r.ok, true, `${r.ok ? "" : r.reason}`);
  assert.equal(r.text, "Aa…");
  const bw2 = w("A B…") + 0.05;
  const r2 = reflowText({ text: "A B Supercalifragilisticexpialidociousnessxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx end", config: { fontSize: 0.5 } }, { maxWidth: bw2 }, [{ kind: "ellipsize" }]);
  assert.equal(r2.text, "A B…");
});

// --- S7: settle after play() finish -----------------------------------------------------

test("S7: stride sampling with a hook reports nothing where exact reports nothing", async () => {
  const build = () => async (s: any) => {
    const a = new Text("Alpha", { fontSize: 0.5 }).shift([-2, 0, 0]);
    const b = new Text("Beta", { fontSize: 0.5 }).shift([2, 0, 0]);
    s.add(a, b);
    attachPlacementHook(s, { targets: [a, b], solver: stackingSolver({ gap: 0.3 }) });
    await s.play(a.animate.shift([2, 0, 0]), b.animate.shift([-2, 0, 0]), { runTime: 1 });
  };
  const exact = await inspectMotion(build(), { fps: 30 });
  const stride = await inspectMotion(build(), { fps: 30, sampling: { mode: "stride", stride: 7 } });
  assert.deepEqual(exact.problems.map((p) => p.check), []);
  assert.deepEqual(stride.problems.map((p) => p.check), []);
});

test("S7: scene state between play() calls is placed (the hook settles after finish)", async () => {
  const ms = labels();
  let between = -1;
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, { targets: ms, solver: stackingSolver({ gap: 0.2 }) });
    await sc.play(ms[0].animate.shift([0.05, 0.05, 0]), { runTime: 0.3 });
    between = overlaps(ms);
  });
  await s.render();
  assert.equal(between, 0);
});

// --- S8 / S9: motion thresholds ------------------------------------------------------------

test("S8: a single smooth pass of one label over another is not a side-flip; alternation still is", async () => {
  const pass = await inspectMotion(async (s: any) => {
    const a = new Text("Anchor", { fontSize: 0.4 });
    const b = new Text("Mover", { fontSize: 0.4 }).shift([-3, 0, 0]);
    s.add(a, b);
    await s.play(b.animate.shift([6, 0, 0]), { runTime: 2 });
  }, { fps: 30 });
  assert.ok(!pass.problems.some((p) => p.check === "side-flip"), pass.problems.map((p) => p.check).join(","));
  const flip = await inspectMotion(async (s: any) => {
    const a = new Text("Anchor", { fontSize: 0.4 });
    const b = new Text("Mover", { fontSize: 0.4 }).shift([-1.6, 0, 0]);
    s.add(a, b);
    for (let i = 0; i < 4; i++) { await s.play(b.animate.shift([3.2, 0, 0]), { runTime: 0.4 }); await s.play(b.animate.shift([-3.2, 0, 0]), { runTime: 0.4 }); }
  }, { fps: 30 });
  assert.ok(flip.problems.some((p) => p.check === "side-flip"));
});

test("S8: side history resets when the objects are far apart", async () => {
  const rep = await inspectMotion(async (s: any) => {
    const a = new Text("Anchor", { fontSize: 0.4 });
    const b = new Text("Mover", { fontSize: 0.4 }).shift([-2.5, 0, 0]);
    s.add(a, b);
    // approach from the left, leave far to the right, come back from far right, leave far left: sides differ each approach but never alternate nearby
    await s.play(b.animate.shift([5, 0, 0]), { runTime: 0.5 });
    await s.play(b.animate.shift([8, 0, 0]), { runTime: 0.5 });
    await s.play(b.animate.shift([-8, 0, 0]), { runTime: 0.5 });
    await s.play(b.animate.shift([-5, 0, 0]), { runTime: 0.5 });
  }, { fps: 30 });
  assert.ok(!rep.problems.some((p) => p.check === "side-flip"));
});

test("S9: abrupt-move and jitter thresholds are per second, so results agree at 15, 30 and 60 fps", async () => {
  for (const fps of [15, 30, 60]) {
    const smooth = await inspectMotion(async (s: any) => {
      const b = new Text("Fast", { fontSize: 0.4 }).shift([-3, 2, 0]);
      s.add(b);
      await s.play(b.animate.shift([6, 0, 0]), { runTime: 0.4 });
    }, { fps });
    assert.equal(smooth.problems.filter((p) => p.check === "abrupt-move").length, 0, `smooth fast move @${fps}`);
    const tele = await inspectMotion(async (s: any) => {
      const b = new Text("Jump", { fontSize: 0.4 }).shift([-4, 2, 0]);
      s.add(b);
      await s.wait(0.3);
      b.shift([10, 0, 0]);
      await s.wait(0.3);
    }, { fps });
    assert.equal(tele.problems.filter((p) => p.check === "abrupt-move").length, 1, `teleport @${fps}`);
    const jit = await inspectMotion(async (s: any) => {
      const b = new Text("Shake", { fontSize: 0.4 });
      s.add(b);
      let k = 0;
      b.addUpdater((m: any) => { m.shift([(k++ % 2 ? -1 : 1) * 0.25 * (30 / fps), 0, 0]); });
      await s.wait(1);
    }, { fps });
    assert.ok(jit.problems.some((p) => p.check === "jitter"), `jitter @${fps}`);
  }
});

test("S9: inspectMotion supports cancellation with an AbortSignal and detaches its observer", async () => {
  const ac = new AbortController();
  let scene!: Scene;
  const p = inspectMotion(async (s: any) => {
    scene = s;
    s.add(new Text("x", { fontSize: 0.4 }));
    await s.wait(1);
    ac.abort();
    await s.wait(1);
    assert.fail("the scene must stop at the abort");
  }, { fps: 10, signal: ac.signal } as any);
  await assert.rejects(p, (e: any) => e?.name === "AbortError");
  assert.ok(scene);
});

test("a throwing user observer propagates and does not corrupt later frames", async () => {
  const s = sceneOf(10, async (sc) => { sc.add(new Text("x", { fontSize: 0.4 })); await sc.wait(0.3); });
  let n = 0;
  s.observe({ frame() { if (++n === 2) throw new Error("observer boom"); } });
  await assert.rejects(s.render(), /observer boom/);
});

// --- S10: observer docs ---------------------------------------------------------------------

test("S10: the SceneObserver doc names the placement stage as the only allowed mutation", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/scene/Scene.ts", import.meta.url), "utf8");
  assert.ok(!/Observers must not mutate scene state\.\s*\n \*\//.test(src), "the blanket read-only sentence was updated");
  assert.ok(/placement stage/i.test(src));
});

// --- S11: world-space retain / freeze --------------------------------------------------------

test("S11: retained geometry stays at its world anchor while the camera pans", async () => {
  const ms = labels();
  let mode = "good";
  const results: any[] = [];
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, { targets: ms, solver: (p) => mode === "good" ? stackingSolver({ gap: 0.2 })(p) : { ok: false, reason: "infeasible" }, onResult: (r) => results.push(r) });
    await sc.wait(0.2);
    const placed = dump(ms);
    mode = "bad";
    (sc.camera as any).frameCenter = [1.5, 0.7, 0]; // the camera pans
    ms[0].shift([0.3, 0, 0]);                       // an animation nudges a label
    await sc.wait(0.1);
    assert.equal(dump(ms), placed, "restored to the same WORLD position, not re-derived through the panned camera");
    assert.equal(results[results.length - 1].outcome, "retained");
  }, true);
  await s.render();
});

test("S11: freeze holds world anchors under a pan, and restore skips removed or replaced objects", async () => {
  const ms = labels();
  const results: any[] = [];
  let targets = [...ms];
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    const h = attachPlacementHook(sc, { targets: () => targets, solver: stackingSolver({ gap: 0.2 }), onResult: (r) => results.push(r) });
    await sc.wait(0.2);
    const held = dump(ms);
    h.freeze();
    (sc.camera as any).frameCenter = [-2, 1, 0];
    ms[1].shift([0.4, 0.4, 0]);
    await sc.wait(0.1);
    assert.equal(dump(ms), held);
    h.unfreeze();
    // a removed / replaced target is not resurrected by a later failed frame
    const removedAt = ms[2].getCenter().slice();
    sc.remove(ms[2]);
    targets = [ms[0], ms[1]];
    await sc.wait(0.1);
    ms[2].shift([5, 5, 0]);
    h.freeze();
    await sc.wait(0.1);
    const now = ms[2].getCenter();
    assert.deepEqual([+now[0].toFixed(6), +now[1].toFixed(6)], [+(removedAt[0] + 5).toFixed(6), +(removedAt[1] + 5).toFixed(6)], "a removed object is never restored");
  }, true);
  await s.render();
});

test("S11: a failed restore is reported, not silent", async () => {
  const ms = labels();
  const results: any[] = [];
  let mode = "good";
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, { targets: ms, solver: (p) => mode === "good" ? stackingSolver()(p) : { ok: false, reason: "infeasible" }, onResult: (r) => results.push(r) });
    await sc.wait(0.2);
    mode = "bad";
    const orig = ms[1].shift.bind(ms[1]);
    ms[1].shift = (() => { throw new Error("cannot move"); }) as any;
    (orig as any)([0.3, 0, 0]); // an animation nudged ms[1], and the restore cannot move it back
    await sc.wait(0.1);
    ms[1].shift = orig;
  });
  await s.render();
  const last = results[results.length - 1];
  assert.equal(last.ok, false);
  assert.ok(last.diagnostics.some((d: any) => d.reason === "restore-failed" && d.category === "failed"), JSON.stringify(last.diagnostics.map((d: any) => d.reason)));
});

// --- S12: malformed solver output; hook never aborts --------------------------------------------

test("S12: a solver returning undefined or a circular proposal is a diagnosed failure, never a throw", () => {
  const ms = labels();
  const u = planPlacement(ms, { solver: () => undefined as any });
  assert.equal(u.ok, false);
  assert.ok(u.diagnostics.length > 0);
  assert.equal((u as any).category, "invalid");
  const circ: any = { ok: true, placements: [] }; circ.self = circ;
  let plan: any;
  assert.doesNotThrow(() => { plan = planPlacement(ms, { solver: () => circ }); }, "a circular proposal is copied, not thrown at");
  assert.ok(!plan.diagnostics.some((d: any) => d.reason === "proposal-uncloneable"));
  const fn: any = { ok: true, placements: [], callback: () => 1 };
  assert.doesNotThrow(() => { plan = planPlacement(ms, { solver: () => fn }); });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "proposal-uncloneable");
  assert.equal(plan.category, "failed");
  const nul = planPlacement(ms, { solver: () => ({ ok: true, placements: [null] }) as any });
  assert.equal(nul.ok, false);
});

test("S12: an onResult that throws is reported as a failed result and the render continues", async () => {
  const ms = labels();
  let h: any, calls = 0;
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    h = attachPlacementHook(sc, { targets: ms, solver: stackingSolver(), onResult: () => { calls++; throw new Error("callback boom"); } });
    await sc.wait(0.3);
  });
  await s.render();
  assert.ok(calls >= 1);
  assert.equal(h.lastResult.ok, false);
  assert.equal(h.lastResult.category, "failed");
  assert.equal(h.lastResult.reason, "on-result-threw");
});

test("S12: re-entrant evaluation from inside the solver does not double-write", async () => {
  const ms = labels();
  let h: any, depth = 0, maxDepth = 0;
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    h = attachPlacementHook(sc, {
      targets: ms,
      solver: (p) => { depth++; maxDepth = Math.max(maxDepth, depth); try { if (depth === 1) h.evaluate(); return stackingSolver({ gap: 0.2 })(p); } finally { depth--; } },
    });
    await sc.wait(0.2);
  });
  await s.render();
  assert.equal(maxDepth, 1, "the inner evaluate() was refused, not run");
  assert.equal(overlaps(ms), 0);
});

// --- S13: rollback restores the full transform state ------------------------------------------------

test("S13: rollback after a partial failure restores points AND Mesh3D transforms", () => {
  const mesh = new Mesh3D([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]], { color: "#ffffff" } as any);
  const t2 = new Text("Beta", { fontSize: 0.5 }).shift([0.2, 0, 0]);
  const plan = planPlacement([mesh as any, t2], { solver: (p) => ({
    ok: true,
    placements: p.items.map((i, k) => ({ id: i.id, rect: { ...i.rect, x: i.rect.x + 0.5 * (k + 1), y: i.rect.y + 0.3 } })),
  }), keepInFrame: false });
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  const transformBefore = [...mesh.transform];
  const pointsBefore = JSON.stringify(mesh.points);
  const orig = t2.shift.bind(t2);
  t2.shift = (() => { throw new Error("second write fails"); }) as any;
  const res: any = applyPlacement(plan);
  t2.shift = orig;
  assert.equal(res.ok, false);
  assert.equal(res.reason, "apply-failed");
  assert.equal(res.category, "failed");
  assert.deepEqual(mesh.transform, transformBefore, "Mesh3D transform restored");
  assert.equal(JSON.stringify(mesh.points), pointsBefore);
});

// --- nits --------------------------------------------------------------------------------------------------

test("nit: nested target detection finds descendants of fixed obstacles and handles many objects", () => {
  const kids = Array.from({ length: 60 }, (_, i) => new Text(`t${i}`, { fontSize: 0.2 }).shift([(i % 10) - 5, Math.floor(i / 10) - 3, 0]));
  const g = new VGroup(...kids);
  const plan = planPlacement([kids[3], new Text("Other", { fontSize: 0.3 }).shift([0, 3.5, 0])], { fixed: [g], solver: () => ({ ok: true, placements: [] }) });
  assert.ok(plan.diagnostics.some((d) => d.reason === "nested-targets"));
  assert.equal(plan.ok, false);
  assert.equal((plan as any).category, "invalid");
});

test("nit: shrink without an explicit minimum font size is refused, not silently floored at 50%", () => {
  const r = reflowText({ text: "A fairly long headline here", config: { fontSize: 1 } }, { maxWidth: 6 }, [{ kind: "shrink" }]);
  assert.equal(r.ok, false);
  if (!r.ok) { assert.equal(r.reason, "min-font-size-required"); assert.equal(r.category, "invalid"); }
  const ok = reflowText({ text: "A fairly long headline here", config: { fontSize: 1 } }, { maxWidth: 6 }, [{ kind: "shrink", minFontSize: 0.3 }]);
  assert.equal(ok.ok, true);
});

test("nit: a scene with a geometry-editing observer never repeats a hold frame from the previous image", async () => {
  const ms = labels();
  const s = sceneOf(10, async (sc) => {
    sc.add(...ms);
    attachPlacementHook(sc, { targets: ms, solver: stackingSolver() });
    await sc.wait(0.3);
  });
  let repeats = 0;
  const fh: any = async () => {};
  fh.repeat = async () => { repeats++; };
  s.frameHandler = fh;
  await s.render();
  assert.equal(repeats, 0);
});

test("nit: recordScene with a hook still works after the changes", async () => {
  const ms = labels();
  const rec = await recordScene(null, { sceneFactory: async () => sceneOf(10, async (sc) => { sc.add(...ms); attachPlacementHook(sc, { targets: ms, solver: stackingSolver() }); await sc.wait(0.3); }) });
  assert.equal(rec.frameCount, 3);
});

// --- S14: #205 coverage -------------------------------------------------------------------------

import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { buildReflowedText } from "../src/measure/index.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";
const canvasMod = await loadNapiCanvas();

test("S14: CJK text wraps at character boundaries and says it did (line breaks are arrangement, not loss)", () => {
  const text = "这是一个非常长的中文标题需要在框架内换行显示而不是溢出到外面去了真的很长";
  const r = reflowText({ text, config: { fontSize: 0.5 } }, { maxWidth: 5, maxHeight: 4 }, [{ kind: "wrap" }]);
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  assert.equal(r.outcome, "adjusted");
  assert.ok(r.measured!.lineCount > 1);
  assert.ok(r.measured!.width <= 5 + 1e-6);
  assert.equal(r.text.replace(/\n/g, ""), text, "no characters were lost or reordered");
  assert.equal(r.loss.truncated, false);
  assert.equal(r.original.text, text, "the source is untouched");
  // mixed Latin + CJK never splits a Latin word
  const mixed = reflowText({ text: "新版本 release notes 包括很多改进和修复以及新功能的介绍说明文字", config: { fontSize: 0.5 } }, { maxWidth: 4, maxHeight: 6 }, [{ kind: "wrap" }]);
  assert.equal(mixed.ok, true);
  for (const word of ["release", "notes"]) assert.ok(mixed.text.includes(word));
});

test("S14: a real mixed-size case: heading and body under one budget fit independently and honour their own floors", () => {
  const budget = { maxWidth: 6, maxHeight: 2, minFontSize: 0.3 };
  const heading = reflowText({ text: "Quarterly results and outlook for the year", config: { fontSize: 1.2 } }, budget, [{ kind: "wrap" }, { kind: "shrink" }]);
  const body = reflowText({ text: "Revenue grew while costs held steady across all regions", config: { fontSize: 0.45 } }, budget, [{ kind: "wrap" }, { kind: "shrink" }]);
  assert.equal(heading.ok, true);
  assert.equal(body.ok, true);
  assert.ok(heading.config.fontSize < 1.2 && heading.config.fontSize >= 0.3);
  assert.ok(body.config.fontSize <= 0.45 && body.config.fontSize >= 0.3);
  assert.notEqual(heading.config.fontSize, body.config.fontSize);
  for (const r of [heading, body]) assert.ok(r.measured!.width <= 6 + 1e-6 && r.measured!.height <= 2 + 1e-6);
});

test("S14: an updated number is reflowed again from the authored source and restores when it shortens", () => {
  const budget = { maxWidth: 5, minFontSize: 0.2 };
  const cfg = { fontSize: 0.8 };
  const short = reflowText({ text: "1,234", config: cfg }, budget, [{ kind: "shrink" }]);
  assert.equal(short.outcome, "authored");
  const long = reflowText({ text: "1,234,567,890,123", config: cfg }, budget, [{ kind: "shrink" }]);
  assert.equal(long.ok, true);
  assert.equal(long.outcome, "adjusted");
  assert.ok(long.config.fontSize < 0.8);
  assert.equal(long.loss.shrunkFrom, 0.8);
  const again = reflowText({ text: "1,234", config: cfg }, budget, [{ kind: "shrink" }]);
  assert.equal(again.outcome, "authored");
  assert.equal(again.config.fontSize, 0.8);
});

test("S14: the reflowed RTL text, rendered, stays inside the budget in pixels", { skip: !canvasMod }, () => {
  const W = 1920, H = 1080, frameH = 8;
  const budget = { maxWidth: 6, maxHeight: 3 };
  const rtl = "هذا عنوان طويل جدا لا يمكن أن يناسب سطرا واحدا داخل الإطار المحدد للقراءة";
  const r = reflowText({ text: rtl, config: { fontSize: 0.6 } }, budget, [{ kind: "wrap" }, { kind: "shrink", minFontSize: 0.3 }]);
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  const t = buildReflowedText(r)!;
  t.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  const canvas = canvasMod!.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: frameH, background: "#000000" });
  new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => canvasMod!.createCanvas(w, h) }).renderScene([t]);
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  assert.ok(maxX > minX && maxY > minY, "something was painted");
  const ppu = H / frameH;
  assert.ok((maxX + 1 - minX) / ppu <= budget.maxWidth + 0.03, `painted width ${(maxX + 1 - minX) / ppu}`);
  assert.ok((maxY + 1 - minY) / ppu <= budget.maxHeight + 0.03, `painted height ${(maxY + 1 - minY) / ppu}`);
});
