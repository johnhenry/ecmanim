// Native versus constrained comparison fixtures (#209, epic #200).
import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptTopLeftSolver, toTopLeftYDown, planPlacement } from "../src/measure/index.ts";
import type { TopLeftProblem, TopLeftSolver } from "../src/measure/index.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/node.ts";
import { loadFixture, runChartComparison, runPinScenario, runTitleScenario, fontIsPinned } from "../examples/measure-compare/run.ts";
import { solve as fake } from "../examples/measure-compare/fake-constrain-solver.ts";

await loadVectorFont();
const fx = loadFixture();
const pinned = fontIsPinned();

test("adaptTopLeftSolver hands the solver top-left Y-down rects and converts its answer back", () => {
  const a = new Text("Alpha", { fontSize: 0.5 }).shift([2, 1, 0]);
  const seen: TopLeftProblem[] = [];
  const solver = adaptTopLeftSolver((p) => {
    seen.push(p);
    return { ok: true, placements: p.items.map((i) => ({ id: i.id, rect: { ...i.rect, y: i.rect.y + 1 } })) }; // one unit DOWN in its space
  }, { rules: { gap: 0.25 } });
  const plan = planPlacement([a], { solver });
  assert.ok(plan.ok);
  const f = plan.problem.frame;
  assert.deepEqual(seen[0].container, { width: f.width, height: f.height });
  assert.deepEqual(seen[0].items[0].rect, toTopLeftYDown(plan.problem.items[0].rect, f), "the solver sees the converted rect");
  assert.equal(seen[0].rules.gap, 0.25);
  // down by one in a Y-down space is down by one on screen: the camera-space y decreases by one
  assert.ok(Math.abs(plan.accepted[0].delta.dy + 1) < 1e-9 && Math.abs(plan.accepted[0].delta.dx) < 1e-9);
});

test("adapter converts pins and anchors, and passes a solver failure through with its own reason", () => {
  const a = new Text("Alpha", { fontSize: 0.5 });
  let seen: TopLeftProblem | null = null;
  const solver = adaptTopLeftSolver((p) => { seen = p; return { ok: false, reason: "infeasible", category: "conflict", detail: { why: "test" } }; },
    { rules: (p) => ({ pins: { [p.items[0].id]: { x: 1, y: 2 } }, anchors: { [p.items[0].id]: { x: 0, y: 0 } } }) });
  const plan = planPlacement([a], { solver });
  assert.equal(plan.ok, false);
  assert.equal((plan as any).category, "conflict");
  const id = plan.problem.items[0].id, h = plan.problem.items[0].rect.height, f = plan.problem.frame;
  // a pin is a min corner in camera space; its top-left is the corner h higher
  assert.deepEqual(seen!.rules.pins[id], { x: 1 - f.x, y: f.y + f.height - (2 + h) });
  assert.deepEqual(seen!.rules.anchors[id], { x: -f.x, y: f.y + f.height });
});

test("the comparison: native overlaps, stacking and the injected solver separate the labels", async () => {
  const r = await runChartComparison(fx);
  assert.equal(r.native.overlapPairs, 3);
  for (const k of ["stacking", "constrained", "manual"] as const) {
    assert.equal(r[k].overlapPairs, 0, k);
    assert.ok(r[k].minGap >= fx.rules.gap - 1e-9 || k === "manual", `${k} keeps the gap`);
    assert.equal(r[k].insideSafe, true);
    assert.equal(r[k].leaderCrossings, 0);
  }
  assert.equal(r.native.totalAbsDisplacement, 0);
  assert.ok(r.constrained.totalAbsDisplacement < r.stacking.totalAbsDisplacement, "minimum displacement moves the labels less than stacking");
  assert.ok(r.constrained.meanAnchorOffset <= r.stacking.meanAnchorOffset + 1e-9, "and keeps them at least as close to their anchors");
});

test("recorded numbers reproduce (illustrative; pinned DejaVu Sans only)", { skip: pinned ? false : "needs DejaVuSans.ttf as the resolved font; the recorded numbers depend on it" }, async () => {
  assert.equal(fx.status, "illustrative");
  const rec = fx.recorded;
  const r = await runChartComparison(fx);
  for (const k of ["native", "stacking", "constrained", "manual"] as const) {
    assert.equal(r[k].overlapPairs, rec.chart[k].overlapPairs, `${k} overlaps`);
    assert.ok(Math.abs(r[k].totalAbsDisplacement - rec.chart[k].totalAbsDisplacement) < 1e-3, `${k} displacement ${r[k].totalAbsDisplacement}`);
    assert.ok(Math.abs(r[k].meanAnchorOffset - rec.chart[k].meanAnchorOffset) < 1e-3, `${k} anchor offset`);
    assert.ok(Math.abs(r[k].minGap - rec.chart[k].minGap) < 1e-3, `${k} gap`);
  }
  assert.equal(rec.chart.overlapPairsBefore, 3);
});

test("the injected solver is pluggable: a different one changes the result", async () => {
  const lazy: TopLeftSolver = (p) => ({ ok: true, placements: p.items.map((i) => ({ id: i.id, rect: i.rect })) }); // changes nothing
  const r = await runChartComparison(fx, lazy);
  assert.equal(r.constrained.overlapPairs, 3, "an identity solver leaves the overlaps");
  assert.equal(r.stacking.overlapPairs, 0);
});

test("leader lines follow placed labels (after-placement updaters)", async () => {
  const r = await runChartComparison(fx);
  for (const k of ["native", "stacking", "constrained", "manual"] as const) {
    assert.ok(r[k].leaderMisalignment < 0.5 * fx.dataset.labelFontSize + 1e-6 || k === "native", k);
    assert.ok(r[k].leaderMisalignment < 1e-6, `${k}: every leader ends at its label's vertical centre, so it was updated AFTER the label moved`);
  }
});

test("pin one label, then a contradictory pin: rejected, previous valid placement kept; removing it recovers", async () => {
  const r = await runPinScenario(fx);
  assert.equal(r.pinned.ok, true);
  assert.equal(r.conflict.ok, false);
  assert.equal(r.conflict.outcome, "retained");
  assert.equal(r.conflict.category, "conflict");
  assert.ok(r.conflict.affected.length > 0);
  assert.deepEqual(r.rects.conflict, r.rects.pinned, "every label stays exactly where the last valid placement put it");
  assert.equal(r.recovered.ok, true);
  assert.equal(r.recovered.outcome, "applied");
  for (const id of Object.keys(r.rects.pinned)) for (const k of ["x", "y"] as const) assert.ok(Math.abs(r.rects.recovered[id][k] - r.rects.pinned[id][k]) < 1e-9);
});

test("an overwide title cannot be fixed by translation: explicit wrap, remeasure, verified in painted pixels", async () => {
  const r = await runTitleScenario(fx);
  assert.equal(r.translationOnly.ok, false);
  assert.equal(r.translationOnly.category, "conflict");
  assert.equal(r.reflow.outcome, "adjusted");
  assert.equal(r.reflow.strategy, "wrap");
  assert.ok(r.reflow.lines >= 2);
  assert.equal(r.reflow.lostChars, 0);
  assert.equal(r.placed.ok, true);
  assert.equal(r.placed.withinSafe, true);
  assert.ok(r.painted, "painted output exists");
  const safe = fx.rules.safe, W = 960, H = 540, fw = 8 * W / H;
  const px = { minX: (safe.x / fw + 0.5) * W, maxX: ((safe.x + safe.width) / fw + 0.5) * W, minY: (0.5 - (safe.y + safe.height) / 8) * H, maxY: (0.5 - safe.y / 8) * H };
  assert.ok(r.painted!.minX >= px.minX - 2 && r.painted!.maxX <= px.maxX + 2 && r.painted!.minY >= px.minY - 2 && r.painted!.maxY <= px.maxY + 2, "the painted title lies inside the safe area");
  // other aspect ratios reflow too
  for (const k of ["landscape", "square", "portrait"]) assert.equal(r.aspects[k].outcome, "adjusted", k);
  assert.ok(r.aspects.portrait.lines > r.aspects.landscape.lines);
});

test("the fake solver reports conflicts instead of guessing", () => {
  const base: TopLeftProblem = {
    version: 1, container: { width: 14, height: 8 }, safe: { x: 0, y: 0, width: 14, height: 8 },
    items: [{ id: "a", name: "a", rect: { x: 1, y: 1, width: 3, height: 1 }, movable: true }, { id: "b", name: "b", rect: { x: 1, y: 1.5, width: 3, height: 1 }, movable: true }],
    rules: { gap: 0.1, pins: {}, anchors: {} },
  };
  const wide = fake({ ...base, items: [{ ...base.items[0], rect: { ...base.items[0].rect, width: 20 } }] });
  assert.deepEqual([wide.ok, (wide as any).reason, (wide as any).category], [false, "too-wide", "conflict"]);
  const out = fake({ ...base, rules: { ...base.rules, pins: { a: { x: 20, y: 1 } } } });
  assert.equal((out as any).reason, "pin-outside-region");
  const both = fake({ ...base, rules: { ...base.rules, pins: { a: { x: 1, y: 1 }, b: { x: 1, y: 1.2 } } } });
  assert.equal((both as any).reason, "contradictory-pins");
  const tight = fake({ ...base, safe: { x: 0, y: 0, width: 14, height: 2 } });
  assert.equal((tight as any).reason, "no-room");
  const ok = fake(base) as any;
  assert.equal(ok.ok, true);
  const [pa, pb] = ok.placements;
  assert.ok(pb.rect.y - (pa.rect.y + pa.rect.height) >= 0.1 - 1e-9 || pa.rect.y - (pb.rect.y + pb.rect.height) >= 0.1 - 1e-9);
});
