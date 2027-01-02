// What docs/data-layouts.md, transitions-and-tweens.md, building-blocks.md and others say about results (#222).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as E from "../src/index.ts";

const iso = (d: Date): string => d.toISOString().slice(0, 10);

test("the version in the provenance is that of the package", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(E.MANIM_JS_VERSION, version, "change it in src/metadata.ts together with package.json");
  assert.deepEqual([E.toISODuration(90), E.metaDuration({ frames: 60, fps: 30 })], ["PT1M30S", 2]);
});

test("data-layouts: arrays, ticks, formats and dates", () => {
  assert.deepEqual(E.rangeOf(0, 1, 0.25), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(E.rangeOf(3), [0, 1, 2]);
  assert.deepEqual(E.niceExtent(0.3, 9.7, 5), [0, 10]);
  assert.equal(E.format(E.formatSpecifierAuto(0, 1, 5))(0.2), "0.2");
  assert.deepEqual([E.tickIncrement(0, 1, 10), E.tickStep(0, 1, 10)], [-10, 0.1]);
  assert.equal(iso(E.utcMonth.floor(new Date("2027-03-17T12:00Z"))), "2027-03-01");
  assert.equal(iso(E.utcMonday.ceil(new Date("2027-03-17T12:00Z"))), "2027-03-22");
  assert.equal(iso(E.utcMonth.offset(new Date("2027-01-01T00:00Z"), 2)), "2027-03-01");
  assert.equal(E.utcDay.count(new Date("2027-01-01"), new Date("2027-02-01")), 31);
  assert.equal(E.utcYear.range(new Date("2025-01-01"), new Date("2028-01-01")).length, 3);
});

test("data-layouts: hierarchies, links, flocks, maps", () => {
  const root = E.hierarchy({ children: [{ bytes: 3 }, { children: [{ bytes: 1 }, { bytes: 2 }] }] } as any).sum((d: any) => d.bytes ?? 0).sort((a, b) => b.value! - a.value!);
  E.treemap().size([10, 6]).tile(E.treemapBinary)(root);
  assert.ok(Math.abs(root.leaves().reduce((s, n) => s + (n.x1! - n.x0!) * (n.y1! - n.y0!), 0) - 60) < 1e-9);
  const dots = E.packSiblings([{ r: 1 }, { r: 1 }, { r: 0.5 }]) as any[];
  assert.ok(E.packEnclose(dots)!.r >= 2 - 1e-9);
  E.tree().size([2 * Math.PI, 3])(root);
  const [a, b] = root.leaves(), way = a.path(b).map((n) => E.radialPoint(n.x!, n.y!));
  assert.ok(E.bezierChainMobject(E.bundleBeziers(way), { strokeColor: E.BLUE }).points.length > 3);
  const [p0, p1, p2, p3] = E.linkHorizontalPoints([0, 0, 0], [2, 1, 0]);
  assert.deepEqual(new E.CubicBezier({ p0, p1, p2, p3 }).points, [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0]]);
  const flock = E.boidsSimulation({ count: 3, seed: 2 });
  flock.step(0.1);
  assert.deepEqual([flock.positions().length, flock.velocities().length, flock.headings().length], [3, 3, 3]);
  const map = E.loadGeoJSON({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "Box" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } }] }, { width: 12, projection: "equirectangular" });
  assert.ok(map.hasRegion("Box") && Math.abs(map.project([10, 5])[0] - 6) < 1e-9);
  assert.throws(() => map.byName("Ring"), /Box/);
});

test("transitions-and-tweens", async () => {
  const scene = new E.Scene({ fps: 10 }), dot = new E.Dot(), radius = E.createSignal(1);
  scene.add(dot);
  const chain = E.tweenTo(dot, { x: 3, fill: E.RED }, 1).to({ y: 2 }, 0.5).wait(0.5).back(1);
  assert.equal(chain.runTime, 3);
  await scene.play(chain);
  assert.ok(Math.hypot(...dot.getCenter()) < 1e-9);
  assert.throws(() => { const t = E.tweenTo(dot, { colour: 1 }, 1); t.begin(); }, /unsupported property "colour"/);
  await scene.play(E.tweenSignal(radius, 2, 1).to(1, 0.5));
  assert.equal(radius.peek(), 1);
  await scene.play(E.springTween(E.BounceSpring, -3, 3, (x) => dot.setX(x)));
  assert.ok(Math.abs(dot.getCenter()[0] - 3) < 0.05, `at rest at ${dot.getCenter()[0]}`);
  const tracker = E.signalTracker(radius);
  tracker.setValue(5);
  assert.equal(radius.peek(), 5);
  assert.equal(E.resolveTheme("3b1b-dark").margin, E.resolveTheme().margin);
  assert.ok(Math.abs(E.Easing.out(E.Easing.cubic)(0.5) - 0.875) < 1e-9);
  await E.slideTransition(scene, E.Direction.Right, [new E.Square()]);
  assert.ok(!scene.mobjects.includes(dot));
  await E.fadeTransition(scene, () => { scene.add(new E.Circle()); });
  await E.zoomInTransition(scene, { center: [3, 1, 0], width: 2, height: 1.2 }, new E.Square());
  const count = E.statCounter("Users", 1200, { from: 0 });
  await scene.play(count.animateIn());
  await scene.play(count.playThrough(1));
});

test("building-blocks and the pages that exist", async () => {
  assert.deepEqual(E.parseTexGroups("{{a}} + b"), { tex: "a + b", isolate: ["a"] });
  assert.ok(Math.abs(E.compileExpr("0.5 - 0.5*cos(2*pi*t)", ["t"])({ t: 0.25 }) - 0.5) < 1e-9);
  for (const text of ["constructor", "toString + 1", "constructor(2)", "__proto__"]) assert.throws(() => E.compileExpr(text), /unknown (name|function)/, text);
  assert.equal(E.isSceneLike(new E.Scene()), false);
  assert.equal(E.frameIndexAtTime([0, 0.1, 0.2], 0.15), 1);
  assert.equal(E.isSceneLike(E.Scene), true);
  const handle = E.delayRender("font");
  assert.equal(E.getPendingRenders().length, 1);
  setTimeout(() => E.continueRender(handle), 5);
  await E.waitForRender();
  assert.equal(E.parseAssTime("0:00:01.50"), 1500);
  assert.equal(E.parseAssColor("&H0000FF&").toHex().toLowerCase(), "#ff0000");
  assert.ok(E.isMarkerId("beat:12") && !E.isMarkerId("12"));
  assert.equal(E.SHAPE_ALIASES.diamond, "rhombus");
  const spec = { type: "right-triangle", a: 3, b: 4 } as any;
  assert.deepEqual([E.resolvePartName(spec, "CA"), E.resolvePartName({ type: "kite", a: 2, b: 3, diagonal: 3 } as any, "BA")], ["b", "AB"]);
  assert.deepEqual([E.shapeCategory("kite"), E.solidCounts({ type: "cube" } as any), E.planarLayout({ type: "cube" } as any)], ["quadrilateral", { v: 8, e: 12, f: 6 }, null]);
  assert.equal(new E.Untype(new E.Text("ab"), {}).constructor.name, "Untype");
  const tip = new E.StealthTip({ tipLength: 0.5 });
  assert.ok(tip.getTipPoint()[0] > tip.getBase()[0] && Math.abs(tip.length - 0.5) < 1e-9);
});
