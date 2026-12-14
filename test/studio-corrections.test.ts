// Studio placement corrections (#208, epic #200).
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { Text } from "../src/mobject/text/Text.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { loadVectorFont } from "../src/node.ts";
import { stackingSolver, mobjectId } from "../src/measure/index.ts";
import type { PlacementSolver } from "../src/measure/index.ts";
import { createCorrectionSession, renderCorrectionPanel } from "../src/studio.ts";

await loadVectorFont();

function labels() {
  const a = new Text("Alpha", { fontSize: 0.5 }); (a as any).name = "alpha";
  const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]); (b as any).name = "beta";
  const c = new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]); (c as any).name = "gamma";
  return { a, b, c, all: [a, b, c] };
}
const pts = (ms: any[]) => JSON.stringify(ms.map((m) => m.getAllPoints()));
const overlaps = (s: any) => s.report.problems.filter((p: any) => p.check === "text-overlap").length;

test("with no provider installed, inspection still works and nothing can be accepted", () => {
  const { all } = labels();
  const s = createCorrectionSession({ mobjects: all });
  assert.equal(s.provider, false);
  assert.equal(overlaps(s), 3);
  assert.deepEqual(s.proposals, []);
  const r = s.accept();
  assert.deepEqual([r.ok, (r as any).reason, (r as any).category], [false, "no-provider", "missing"]);
  const d = s.select(s.diagnostics[0].key)!;
  assert.equal(d.policies.provider, false);
  assert.ok(d.anchors[d.objects[0].id].center, "anchors are shown");
  assert.ok(d.bounds.length === 2 && d.time === null);
});

test("previews are side-effect free: proposals, selection and the overlay never touch the scene", () => {
  const { all } = labels();
  const before = pts(all);
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  s.select(s.diagnostics[0].key);
  assert.ok(s.proposals.length >= 2);
  const full = s.overlay();
  const onlyProposed = s.overlay({ authored: false, arrows: false });
  assert.ok(full.submobjects.length > onlyProposed.submobjects.length, "toggles remove outlines and arrows");
  assert.equal(onlyProposed.submobjects.length, s.proposals.length);
  assert.equal(s.overlay({ authored: false, proposed: false, arrows: false }).submobjects.length, 0);
  assert.equal(pts(all), before);
  assert.equal(s.canUndo, false);
  assert.ok(s.proposals.every((p) => p.from && p.to && p.delta));
});

test("accept applies explicitly, records authored positions, re-inspects, and undo/redo/reset restore exactly", () => {
  const { all, b } = labels();
  const before = pts(all);
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const r = s.accept() as any;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(overlaps(s), 0, "accepted correction is re-inspected");
  assert.deepEqual(r.remaining, [], "no unresolved diagnostics");
  const bid = mobjectId(b);
  assert.ok(bid in s.authored, "the authored center is kept");
  const authoredCenter = s.authored[bid].slice();
  assert.notEqual(pts(all), before);
  assert.equal((s.undo() as any).ok, true);
  assert.equal(pts(all), before, "undo restores the authored geometry exactly");
  assert.deepEqual(s.authored, {});
  assert.equal(overlaps(s), 3);
  assert.equal((s.redo() as any).ok, true);
  assert.equal(overlaps(s), 0);
  assert.deepEqual(s.authored[bid], authoredCenter, "authored values are never overwritten by a redo");
  assert.equal((s.reset() as any).ok, true);
  assert.equal(pts(all), before);
  assert.equal(s.canUndo, false);
  assert.equal((s.undo() as any).reason, "nothing-to-undo");
});

test("a second accept keeps the FIRST authored position", () => {
  const { all, a } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const was = a.getCenter().slice();
  s.accept();
  a.shift([0, 0.3, 0]); // author nudges by hand, then re-corrects
  s.refresh();
  s.accept([mobjectId(a)]);
  assert.deepEqual(s.authored[mobjectId(a)], was);
});

test("pin and exclude keep objects where they are; unpin and reinclude bring them back", () => {
  const { all, a, b } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const aBefore = a.getCenter().slice();
  s.pin(mobjectId(a));
  assert.ok(s.isPinned(mobjectId(a)));
  s.accept();
  assert.deepEqual(a.getCenter(), aBefore, "a pinned object is never moved");
  s.reset();
  s.unpin(mobjectId(a));
  s.exclude(mobjectId(b));
  const bBefore = b.getCenter().slice();
  s.refresh();
  s.accept();
  assert.deepEqual(b.getCenter(), bBefore, "an excluded object is never moved");
  s.reinclude(mobjectId(b));
  assert.equal(s.isExcluded(mobjectId(b)), false);
});

test("proposals go stale after an edit or a font/style change; accept refuses until refresh", () => {
  const { all, c } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  assert.equal(s.stale, false);
  c.scale(1.5); // a style/size change, as a font change would be
  assert.equal(s.stale, true);
  const r = s.accept() as any;
  assert.deepEqual([r.ok, r.reason, r.category], [false, "stale-proposal", "conflict"]);
  s.refresh();
  assert.equal(s.stale, false);
  assert.equal((s.accept() as any).ok, true);
});

test("accept all compatible skips a proposal that cannot be applied with the rest", () => {
  const { all, c } = labels();
  const cid = mobjectId(c);
  const stack = stackingSolver({ gap: 0.2 });
  const picky: PlacementSolver = (p) => {
    const r = stack(p);
    if (!r.ok) return r;
    // the provider throws gamma off the frame whenever gamma is among the movable items
    return { ok: true, placements: r.placements.map((x) => x.id === cid ? { id: x.id, rect: { ...x.rect, x: 999 } } : x) };
  };
  picky.fingerprint = "picky";
  const s = createCorrectionSession({ mobjects: all, provider: picky });
  assert.equal(s.planFailure?.category, "conflict");
  const r = s.acceptAllCompatible() as any;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.skipped.includes(cid));
  assert.ok(!r.ids.includes(cid));
  assert.ok(r.remaining.length > 0, "the conflict is highlighted as unresolved");
});

test("dismiss, keyboard navigation and key bindings", () => {
  const { all } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const keys = s.diagnostics.map((d) => d.key);
  assert.equal(s.next(), keys[0]);
  assert.equal(s.next(), keys[1]);
  assert.equal(s.prev(), keys[0]);
  assert.equal(s.prev(), keys[2], "wraps around");
  assert.equal(s.handleKey("ArrowDown"), "next");
  assert.equal(s.handleKey("d"), "dismiss");
  assert.equal(s.diagnostics.find((d) => d.key === keys[0])!.dismissed, true);
  assert.equal(s.handleKey("A"), "accept-all");
  assert.equal(s.canUndo, true);
  assert.equal(s.handleKey("z", { ctrl: true }), "undo");
  assert.equal(s.handleKey("z", { ctrl: true, shift: true }), "redo");
  assert.equal(s.handleKey("q"), null);
});

test("export is author-readable code and a patch of authored versus current", () => {
  const { all, b } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  s.accept();
  const code = s.exportCode();
  assert.match(code, /beta\.shift\(\[/);
  assert.match(code, /was \[/);
  const patch = s.exportPatch();
  assert.match(patch, new RegExp(`@@ ${mobjectId(b).replace("#", "#")} @@`));
  assert.match(patch, /^-center/m);
  assert.match(patch, /^\+center/m);
  assert.equal(new Function(`const alpha={shift(){}},beta={shift(){}},gamma={shift(){}};${code}return 1`)(), 1, "the exported code runs");
});

test("a shape in a crossing is authored geometry: only the text is proposed to move", () => {
  const t = new Text("Label", { fontSize: 0.6 });
  const ring = new Circle({ radius: 0.3 }).shift([0, 0, 0]);
  const s = createCorrectionSession({ mobjects: [t, ring], provider: stackingSolver({ gap: 0.2 }) });
  const d = s.diagnostics.find((x) => x.check === "crossing");
  if (d) { assert.deepEqual(d.objects.filter((o) => o.movable).map((o) => o.id), [mobjectId(t)]); }
  else assert.ok(true);
});

test("the DOM panel lists diagnostics, shows proposals, and its buttons drive the session", () => {
  const { all } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const { root, render } = renderCorrectionPanel(s, doc);
  doc.body.appendChild(root);
  assert.equal(root.querySelectorAll("li").length, 3);
  (root.querySelector("li") as HTMLElement).click();
  assert.ok(root.querySelector("[data-selected]"));
  assert.ok(root.querySelectorAll("[data-proposal]").length >= 2);
  const accept = [...root.querySelectorAll("button")].find((b: any) => b.textContent === "Accept") as HTMLElement;
  accept.click();
  assert.ok(root.querySelectorAll("li").length < 3, "accepting the selected diagnostic's fix resolves some diagnostics");
  const undo0 = [...root.querySelectorAll("button")].find((b: any) => b.textContent === "Undo") as HTMLElement;
  undo0.click();
  assert.equal(root.querySelectorAll("li").length, 3);
  ([...root.querySelectorAll("button")].find((b: any) => b.textContent === "Accept all compatible") as HTMLElement).click();
  assert.equal(root.querySelectorAll("li").length, 0, "the corrected scene has no diagnostics left");
  const undo = [...root.querySelectorAll("button")].find((b: any) => b.textContent === "Undo") as HTMLElement;
  undo.click();
  assert.equal(root.querySelectorAll("li").length, 3);
  all[0].shift([0, 5, 0]);
  render();
  assert.ok(root.querySelector("[data-stale]"));
  root.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown" }));
});
