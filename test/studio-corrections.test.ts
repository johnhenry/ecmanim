// Studio placement corrections (#208, epic #200).
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { Text } from "../src/mobject/text/Text.ts";
import { Circle, Line, Rectangle } from "../src/mobject/geometry.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { loadVectorFont } from "../src/node.ts";
import { stackingSolver, mobjectId, categoryOf, measureBounds, motionOverlay } from "../src/measure/index.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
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
  assert.deepEqual([r.ok, (r as any).reason, (r as any).category], [false, "no-provider", "failed"]);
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
  assert.equal(s.canUndo, true, "reset is itself one undoable step");
  assert.equal((s.undo() as any).ok, true, "undo of the reset");
  assert.equal(overlaps(s), 0, "the accepted correction is back");
  assert.ok(bid in s.authored, "and its authored center with it");
  assert.equal((s.undo() as any).ok, true, "undo of the accept");
  assert.equal(pts(all), before);
  assert.equal((s.undo() as any).reason, "nothing-to-undo");
  assert.equal((s.undo() as any).category, "missing");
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
  assert.deepEqual([r.ok, r.reason, r.category], [false, "stale-proposal", "missing"]);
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
  const strike = new Line([-2, 0, 0], [2, 0, 0]);
  const s = createCorrectionSession({ mobjects: [t, strike], provider: stackingSolver({ gap: 0.2 }) });
  const d = s.diagnostics.find((x) => x.check === "crossing");
  assert.ok(d, "the line through the label is a crossing diagnostic");
  assert.deepEqual(d!.objects.filter((o) => o.movable).map((o) => o.id), [mobjectId(t)]);
  assert.equal(d!.objects.find((o) => o.id === mobjectId(strike))!.movable, false);
  const before = pts([strike]);
  s.select(d!.key);
  s.accept();
  assert.equal(pts([strike]), before, "the shape never moves");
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

// --- review fixes -------------------------------------------------------------------------------------------------

test("every failure's category is the shared table's, so categoryOf agrees", () => {
  const { all } = labels();
  const none = createCorrectionSession({ mobjects: all });
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const fails: any[] = [
    none.accept(), s.undo(), s.redo(), s.reset(), s.pin("Nope#999"), s.accept(["Nope#999"]),
  ];
  all[0].scale(2);
  fails.push(s.accept());
  for (const f of fails) { assert.equal(f.ok, false); assert.equal(f.category, categoryOf(f.reason), f.reason); }
  assert.deepEqual(fails.map((f) => [f.reason, f.category]), [
    ["no-provider", "failed"], ["nothing-to-undo", "missing"], ["nothing-to-redo", "missing"], ["nothing-to-reset", "missing"],
    ["unknown-target", "missing"], ["unknown-target", "missing"], ["stale-proposal", "missing"],
  ]);
});

test("staleness covers a shape's geometry and style, not just text and centres", () => {
  const { all } = labels();
  const ring = new Circle({ radius: 0.4 }).shift([3, 2, 0]);
  const s = createCorrectionSession({ mobjects: [...all, ring], provider: stackingSolver({ gap: 0.2 }) });
  assert.equal(s.stale, false);
  // reshape in place: the centre does not move
  const pts0 = (ring as any).points.map((p: number[]) => p.slice());
  (ring as any).points = pts0.map((p: number[]) => [p[0] * 1.5 - 3 * 0.5, p[1] * 1.5 - 2 * 0.5, p[2]]);
  assert.equal(s.stale, true, "a reshaped shape");
  s.refresh();
  assert.equal(s.stale, false);
  ring.setStyle?.({ fillOpacity: 0.3 });
  assert.equal(s.stale, true, "a restyled shape");
  s.refresh();
  ring.strokeWidth = 9;
  assert.equal(s.stale, true, "a stroke width change");
});

test("undo, redo and reset refuse when their targets were replaced or edited", () => {
  const { all, a } = labels();
  let scene: any[] = [...all];
  const s = createCorrectionSession({ mobjects: () => scene, provider: stackingSolver({ gap: 0.2 }) });
  s.accept();
  // the author replaces `a` with a fresh object (same name, new identity): the recorded one is gone
  scene = scene.filter((m) => m !== a).concat([new Text("Alpha", { fontSize: 0.5 })]);
  for (const act of ["undo", "reset"] as const) {
    const r = (s as any)[act]() as any;
    assert.deepEqual([r.ok, r.reason, r.category], [false, "stale-history", "missing"], act);
    assert.equal(r.detail.why, "detached");
  }
  scene = [...all]; // back again: undo works
  assert.equal((s.undo() as any).ok, true);
  scene = scene.filter((m) => m !== a);
  const rr = s.redo() as any;
  assert.deepEqual([rr.ok, rr.reason, rr.category], [false, "stale-history", "missing"]);
  // an edit since: undo would discard it
  scene = [...all];
  assert.equal((s.redo() as any).ok, true);
  a.shift([0, 0.4, 0]);
  const u = s.undo() as any;
  assert.deepEqual([u.ok, u.reason, u.detail.why], [false, "stale-history", "modified"]);
});

test("reset keeps hand edits made after an accept, and is undoable", () => {
  const { all, a, b } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const was = b.getCenter().slice();
  s.accept();
  const moved = b.getCenter().slice();
  assert.notDeepEqual(moved, was);
  b.shift([0, 0.5, 0]); // the author nudges
  assert.equal((s.reset() as any).ok, true);
  const c = b.getCenter();
  assert.ok(Math.abs(c[0] - was[0]) < 1e-9 && Math.abs(c[1] - (was[1] + 0.5)) < 1e-9, `authored position plus the nudge: ${c} vs ${was}`);
  assert.deepEqual(s.authored, {});
  assert.equal((s.undo() as any).ok, true, "the reset can be undone");
  assert.ok(Math.abs(b.getCenter()[1] - (moved[1] + 0.5)) < 1e-9);
  assert.ok(mobjectId(b) in s.authored);
  void a;
});

test("handleKey ignores browser chords but keeps undo and redo", () => {
  const { all } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  assert.equal(s.handleKey("A"), "accept-all");
  assert.equal(s.handleKey("r", { ctrl: true }), null, "Ctrl+R is the browser's");
  assert.equal(s.handleKey("a", { meta: true }), null, "Cmd+A is select-all");
  assert.equal(s.handleKey("r", { alt: true }), null);
  assert.equal(s.canUndo, true);
  assert.equal(s.handleKey("z", { meta: true }), "undo");
  assert.equal(s.handleKey("z", { meta: true, shift: true }), "redo");
  assert.equal(s.handleKey("r"), "reset");
  assert.equal(s.canUndo, true, "reset is one undoable step");
});

test("exportCode is valid code that cannot move the wrong thing: duplicate and missing names become comments", () => {
  const { all, a, b, c } = labels();
  (c as any).name = "alpha"; // duplicates a's name
  (b as any).name = "class"; // reserved word
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  s.accept();
  const code = s.exportCode();
  assert.ok(!/^alpha\.shift/m.test(code), "a shared name is never a statement");
  assert.ok(!/^class\.shift/m.test(code), "a reserved word is never a statement");
  assert.match(code, /shared with another object/);
  assert.match(code, /not a usable identifier/);
  new Function(code); // syntactically valid
  // a unique, valid name still becomes a statement
  const d = new Text("Delta", { fontSize: 0.5 }).shift([0.05, 0.05, 0]); (d as any).name = "delta";
  const s2 = createCorrectionSession({ mobjects: [new Text("Solo", { fontSize: 0.5 }), d], provider: stackingSolver({ gap: 0.2 }) });
  s2.accept();
  assert.match(s2.exportCode(), /^delta\.shift\(\[/m);
  void a;
});

test("previews consume no mobject IDs, and overlay objects cannot collide with scene objects", () => {
  const { all } = labels();
  const next = () => new Rectangle({ width: 1, height: 1 }).id;
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  s.select(s.diagnostics[0].key);
  const n0 = next();
  const g = s.overlay();
  s.overlay({ authored: false });
  s.refresh();
  assert.equal(next(), n0 + 1, "building overlays and refreshing used no IDs");
  assert.ok(g.getFamily().every((m: any) => m.id < 0), "overlay objects carry negative IDs");
  const ids = new Set(g.getFamily().map((m: any) => m.id));
  assert.equal(ids.size, g.getFamily().length, "and they are distinct");
});

/** Pixel bounds of a flat list of world points through a camera. */
function pxBounds(camera: Camera, points: number[][]) {
  const px = points.map((p) => camera.toPixel(p));
  return { minX: Math.min(...px.map((p) => p[0])), maxX: Math.max(...px.map((p) => p[0])), minY: Math.min(...px.map((p) => p[1])), maxY: Math.max(...px.map((p) => p[1])) };
}

test("the overlay lands on the right pixels under a panned and zoomed camera", () => {
  const { all, a } = labels();
  const camera = new Camera({ pixelWidth: 960, pixelHeight: 540, frameHeight: 8 });
  camera.frameCenter = [2, 1, 0];
  camera.zoom = 1.5;
  all.forEach((m) => m.shift([2, 1, 0])); // the labels sit where the camera looks
  const s = createCorrectionSession({ mobjects: all, camera, provider: stackingSolver({ gap: 0.2 }) });
  s.select(s.diagnostics[0].key);
  const props = s.proposals;
  assert.ok(props.length >= 2);
  const g = s.overlay();
  const polys = g.submobjects.filter((m: any) => m.vertices);
  const authoredPolys = polys.filter((_: any, i: number) => i % 2 === 0); // [authored, proposed] per proposal (arrows are not polygons)
  assert.equal(polys.length, props.length * 2);
  props.forEach((p, i) => {
    const target = all.find((m) => mobjectId(m) === p.id)!;
    const truth = (measureBounds(target, { camera }).projected as any).envelope;
    const got = pxBounds(camera, (authoredPolys[i] as any).vertices);
    // the grey outline is the text's own measured footprint: it must sit where the text is drawn, within a pixel
    assert.ok(Math.abs(got.minX - truth.x) < 1.5 && Math.abs(got.maxX - (truth.x + truth.width)) < 1.5, `x for ${p.id}: ${JSON.stringify(got)} vs ${JSON.stringify(truth)}`);
    assert.ok(Math.abs(got.minY - truth.y) < 1.5 && Math.abs(got.maxY - (truth.y + truth.height)) < 1.5, `y for ${p.id}`);
  });
  void a;
});

test("motionOverlay converts camera-space bounds through a camera too", () => {
  const camera = new Camera({ pixelWidth: 960, pixelHeight: 540, frameHeight: 8 });
  camera.frameCenter = [3, -1, 0];
  const rep: any = { problems: [{ worst: { bounds: [{ x: -1, y: -0.5, width: 2, height: 1 }] } }] };
  const unmoved = motionOverlay(rep).submobjects[0] as any;
  const panned = motionOverlay(rep, { camera }).submobjects[0] as any;
  assert.deepEqual(unmoved.vertices[0].slice(0, 2).map((v: number) => Math.round(v * 1e6) / 1e6), [-1, -0.5]);
  assert.deepEqual(panned.vertices[0].slice(0, 2).map((v: number) => Math.round(v * 1e6) / 1e6), [2, -1.5], "shifted by the camera centre");
  assert.ok(motionOverlay(rep, { camera }) instanceof VGroup);
});

test("panel: detail view, pin/exclude per object, overlay toggles and failures", () => {
  const { all, a } = labels();
  const s = createCorrectionSession({ mobjects: all, provider: stackingSolver({ gap: 0.2 }) });
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  let changes = 0;
  const panel = renderCorrectionPanel(s, doc, { onChange: () => changes++ });
  doc.body.appendChild(panel.root);
  const root = panel.root as HTMLElement;
  (root.querySelector("li") as HTMLElement).click();
  const detail = root.querySelector("[data-detail]")!;
  assert.ok(detail, "detail view");
  assert.ok(detail.querySelectorAll("[data-bounds]").length >= 1, "bounds");
  assert.ok(detail.querySelector("[data-anchor=center]"), "anchors");
  assert.ok(detail.querySelector("[data-policies]")!.textContent!.includes("provider installed"), "policies");
  const pin = root.querySelector(`[data-action=pin][data-id="${mobjectId(a)}"]`) as HTMLElement;
  assert.ok(pin, "a pin button for each movable object");
  pin.click();
  assert.equal(s.isPinned(mobjectId(a)), true);
  assert.equal((root.querySelector(`[data-action=pin][data-id="${mobjectId(a)}"]`) as HTMLElement).textContent, "Unpin");
  (root.querySelector(`[data-action=exclude][data-id="${mobjectId(a)}"]`) as HTMLElement).click();
  assert.equal(s.isExcluded(mobjectId(a)), true);
  assert.equal(s.isPinned(mobjectId(a)), false);
  (root.querySelector(`[data-action=exclude][data-id="${mobjectId(a)}"]`) as HTMLElement).click();
  assert.equal(s.isExcluded(mobjectId(a)), false);
  // overlay toggles
  const before = changes;
  const arrows = root.querySelector("[data-toggle=arrows]") as HTMLInputElement;
  arrows.checked = false;
  arrows.dispatchEvent(new dom.window.Event("change"));
  assert.equal(panel.overlayOptions.arrows, false);
  assert.ok(changes > before, "the host is told to redraw");
  // a failed action shows its reason and category
  (root.querySelector("[data-action=undo]") as HTMLElement).click();
  const err = root.querySelector("[data-error]")!;
  assert.equal(err.getAttribute("data-error"), "nothing-to-undo");
  assert.equal(err.getAttribute("data-category"), "missing");
});
