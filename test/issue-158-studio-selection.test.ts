// #158 first slice: a headless selection model on pickAt, highlight boxes, and copy-as-code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSelection, screenRectOf, renderSelectionOverlay, pickAt } from "../src/studio.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";

// 800x450 over a 16x9 frame: 50 px per unit, origin at (400, 225), y up.
const camera = () => new Camera({ pixelWidth: 800, pixelHeight: 450, frameWidth: 16, frameHeight: 9 });
const px = (x: number, y: number): [number, number] => [400 + 50 * x, 225 - 50 * y];

function scene() {
  const left = new Square({ sideLength: 2 }).moveTo([-4, 0, 0]);
  const mid = new Circle({ radius: 1, name: "sun" });
  const right = new Square({ sideLength: 2, name: "box" }).moveTo([4, 0, 0]);
  return { left, mid, right, mobjects: [left, mid, right] };
}

test("screenRectOf is the box pickAt tests", () => {
  const { mid } = scene();
  const r = screenRectOf(mid, camera())!;
  assert.deepEqual([r.x, r.y, r.width, r.height].map((v) => Math.round(v)), [350, 175, 100, 100]);
  assert.equal(screenRectOf({}, camera()), null);
  assert.ok(pickAt(r.x + 1, r.y + 1, [mid], camera()));
  assert.equal(pickAt(r.x - 1, r.y + 1, [mid], camera()), null);
});

test("click selects the topmost mobject, empty space clears, shift-click toggles", () => {
  const { left, mid, right, mobjects } = scene();
  const changes: number[] = [];
  const sel = createSelection({ mobjects, camera: camera(), onChange: (s) => changes.push(s.length) });
  assert.deepEqual(sel.selected, []);

  assert.equal(sel.clickAt(...px(0, 0))!.mobject, mid);
  assert.deepEqual(sel.selected, [mid]);
  assert.equal(sel.isSelected(mid), true);

  sel.clickAt(...px(4, 0));
  assert.deepEqual(sel.selected, [right], "a plain click replaces the selection");

  sel.clickAt(...px(-4, 0), { toggle: true });
  assert.deepEqual(sel.selected, [right, left], "a shift-click adds");
  sel.clickAt(...px(4, 0), { toggle: true });
  assert.deepEqual(sel.selected, [left], "and removes what is selected");
  assert.equal(sel.clickAt(...px(0, 3), { toggle: true }), null);
  assert.deepEqual(sel.selected, [left], "a shift-click on empty space changes nothing");

  assert.equal(sel.clickAt(...px(0, 3)), null);
  assert.deepEqual(sel.selected, []);
  assert.deepEqual(changes, [1, 1, 2, 1, 0]);

  // Overlapping mobjects: the one drawn last wins, as in pickAt.
  const over = new Dot({ point: [0, 0, 0] });
  const s2 = createSelection({ mobjects: [mid, over], camera: camera() });
  assert.equal(s2.clickAt(...px(0, 0))!.mobject, over);
});

test("select / add / remove / toggle / clear / selectAll, without duplicates or needless change events", () => {
  const { left, mid, right, mobjects } = scene();
  let changes = 0;
  const sel = createSelection({ mobjects: () => mobjects, camera: camera(), onChange: () => changes++ });
  sel.select(mid);
  sel.select(mid);
  assert.equal(changes, 1);
  sel.add(mid, left, left);
  assert.deepEqual(sel.selected, [mid, left]);
  sel.toggle(right);
  sel.toggle(mid);
  assert.deepEqual(sel.selected, [left, right]);
  sel.remove(left, right);
  assert.deepEqual(sel.selected, []);
  sel.selectAll();
  assert.deepEqual(sel.selected, mobjects);
  sel.select([right, left]);
  assert.deepEqual(sel.selected, [right, left]);
  sel.select(null);
  sel.clear();
  assert.deepEqual(sel.selected, []);
  // The candidate list is read on every use.
  const late = new Dot({ point: [0, 3, 0] });
  mobjects.push(late);
  assert.equal(sel.clickAt(...px(0, 3))!.mobject, late);
});

test("a selection rectangle selects what it touches, or only what it contains", () => {
  const { left, mid, right, mobjects } = scene();
  const sel = createSelection({ mobjects, camera: camera() });
  // From x=-3.5 to x=0.5: cuts through the left square, crosses half of the circle.
  const [x0, y0] = px(-3.5, 2), [x1, y1] = px(0.5, -2);
  assert.deepEqual(sel.selectInRect(x0, y0, x1, y1), [left, mid]);
  assert.deepEqual(sel.selected, [left, mid]);
  // The corners may come in any order.
  assert.deepEqual(sel.selectInRect(x1, y1, x0, y0), [left, mid]);
  assert.deepEqual(sel.selectInRect(x0, y0, x1, y1, { mode: "contain" }), []);
  assert.deepEqual(sel.selected, []);
  const [a0, b0] = px(-1.5, 1.5), [a1, b1] = px(5.5, -1.5);
  assert.deepEqual(sel.selectInRect(a0, b0, a1, b1, { mode: "contain" }), [mid, right]);
  // add: joins the selection instead of replacing it.
  sel.select(left);
  sel.selectInRect(a0, b0, a1, b1, { add: true, mode: "contain" });
  assert.deepEqual(sel.selected, [left, mid, right]);
  // An empty rectangle over empty space selects nothing.
  assert.deepEqual(sel.selectInRect(...px(0, 4), ...px(1, 3.5)), []);
});

test("highlights and bounds follow the mobjects and the camera", () => {
  const { left, mid, mobjects } = scene();
  const cam = camera();
  const sel = createSelection({ mobjects, camera: cam });
  assert.deepEqual(sel.highlights(), []);
  assert.equal(sel.bounds(), null);
  sel.select([mid, left]);
  const hs = sel.highlights();
  assert.deepEqual(hs.map((h) => h.index), [1, 0]);
  assert.deepEqual(hs.map((h) => Math.round(h.rect.x)), [350, 150]);
  const b = sel.bounds()!;
  assert.deepEqual([b.x, b.y, b.width, b.height].map(Math.round), [150, 175, 300, 100]);
  mid.shift([1, 0, 0]);
  assert.equal(Math.round(sel.highlights()[0].rect.x), 400);
  cam.zoom = 2;
  assert.equal(Math.round(sel.highlights()[0].rect.width), 50, "camera.zoom = 2 shows twice as much of the scene");
  // A selected mobject that left the candidate list keeps its box and reports index -1.
  mobjects.splice(1, 1);
  assert.equal(sel.highlights()[0].index, -1);
});

test("renderSelectionOverlay strokes one padded box per selected mobject", () => {
  const { left, mid, mobjects } = scene();
  const sel = createSelection({ mobjects, camera: camera() });
  const calls: any[] = [];
  const ctx: any = {
    save() { calls.push(["save"]); }, restore() { calls.push(["restore"]); },
    setLineDash(d: number[]) { calls.push(["dash", d]); },
    strokeRect(x: number, y: number, w: number, h: number) { calls.push(["rect", Math.round(x), Math.round(y), Math.round(w), Math.round(h), ctx.strokeStyle, ctx.lineWidth]); },
  };
  assert.deepEqual(renderSelectionOverlay(ctx, sel), []);
  assert.deepEqual(calls, [], "nothing is drawn for an empty selection");
  sel.select([mid, left]);
  renderSelectionOverlay(ctx, sel);
  assert.deepEqual(calls, [["save"], ["dash", []], ["rect", 346, 171, 108, 108, "#58C4DD", 2], ["rect", 146, 171, 108, 108, "#58C4DD", 2], ["restore"]]);
  calls.length = 0;
  renderSelectionOverlay(ctx, sel, { color: "#f00", lineWidth: 1, padding: 0, dash: [4, 2] });
  assert.deepEqual(calls[1], ["dash", [4, 2]]);
  assert.deepEqual(calls[2], ["rect", 350, 175, 100, 100, "#f00", 1]);
});

test("copyAsCode: a named mobject by its name, an unnamed one as a placeholder with class and index", () => {
  const { left, mid, right, mobjects } = scene();
  const sel = createSelection({ mobjects, camera: camera() });
  sel.select([mid, left, right]);
  assert.equal(sel.copyAsCode(), "", "nothing has moved");
  assert.deepEqual(sel.originOf(mid), [0, 0, 0]);
  assert.equal(sel.originOf(new Dot()), null);

  mid.shift([1.5, -0.25, 0]);
  left.moveTo([-3, 2, 0]);
  assert.equal(sel.copyAsCode(),
    "sun.moveTo([1.5, -0.25, 0]);\n" +
    "mob.moveTo([-3, 2, 0]); // Square, mobjects[0]\n");
  assert.equal(sel.copyAsCode({ form: "shift" }),
    "sun.shift([1.5, -0.25, 0]);\n" +
    "mob.shift([1, 2, 0]); // Square, mobjects[0]\n");
  assert.equal(sel.copyAsCode({ includeUnmoved: true }).split("\n")[2], "box.moveTo([4, 0, 0]);");
  // Copying changes nothing.
  assert.deepEqual(mid.getCenter().map((v: number) => Math.round(v * 1e6) / 1e6), [1.5, -0.25, 0]);
  assert.deepEqual(sel.selected, [mid, left, right]);

  // The origin is where the mobject was when it was selected: deselecting and selecting again starts over.
  sel.remove(mid);
  sel.add(mid);
  assert.deepEqual(sel.originOf(mid), [1.5, -0.25, 0]);
  assert.equal(sel.copyAsCode({ form: "shift" }), "mob.shift([1, 2, 0]); // Square, mobjects[0]\n");
});

test("copyAsCode never addresses a mobject by a name that is shared, not an identifier, or just its class name", () => {
  const a = new Dot({ name: "p" }), b = new Dot({ name: "p" }), c = new Dot({ name: "my dot" }), d = new Dot({ name: "class" }), e = new Dot({ name: "Dot" });
  const mobjects = [a, b, c, d, e];
  const sel = createSelection({ mobjects, camera: camera() });
  sel.select(mobjects);
  for (const m of mobjects) m.shift([1, 0, 0]);
  const out = sel.copyAsCode({ form: "shift" }).trimEnd().split("\n");
  assert.deepEqual(out, [
    'mob.shift([1, 0, 0]); // Dot, mobjects[0], name "p" is shared',
    'mob.shift([1, 0, 0]); // Dot, mobjects[1], name "p" is shared',
    'mob.shift([1, 0, 0]); // Dot, mobjects[2], name "my dot" is not an identifier',
    'mob.shift([1, 0, 0]); // Dot, mobjects[3], name "class" is not an identifier',
    "mob.shift([1, 0, 0]); // Dot, mobjects[4]",
  ]);
});
