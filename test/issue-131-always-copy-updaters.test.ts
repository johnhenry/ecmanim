// #131 (slices 2-4): always / fAlways, matchUpdaters / getFamilyUpdaters /
// hasTimeBasedUpdater, and the copy({ keepUpdaters }) opt-in.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as root from "../src/index.ts";
import { always, fAlways } from "../src/mobject/updater_utils.ts";
import { Square, Dot, Circle } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Mobject } from "../src/mobject/Mobject.ts";
import { ValueTracker } from "../src/mobject/value_tracker.ts";
import { Aura } from "../src/mobject/particle_presets.ts";
import { Clip } from "../src/mobject/clip.ts";
import { UP, RIGHT } from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < eps);

test("always and fAlways are exported from the root", () => {
  assert.equal((root as any).always, always);
  assert.equal((root as any).fAlways, fAlways);
});

test("always(mob, name, ...args) calls the method with the same arguments on every update", () => {
  const dot = new Dot();
  const label = new Square({ sideLength: 0.5 });
  const before = label.getCenter();
  assert.equal(always(label, "nextTo", dot, UP), label, "returns the mobject");
  assert.equal(label.updaters.length, 1, "one ordinary updater");
  assert.ok(near(label.getCenter(), before), "as in CE, not called at once");

  const expected = new Square({ sideLength: 0.5 }).nextTo(dot, UP).getCenter();
  label.update(1 / 30);
  assert.ok(near(label.getCenter(), expected), `centre ${label.getCenter()}`);

  dot.shift([3, -1, 0]);
  label.update(1 / 30);
  assert.ok(near(label.getCenter(), new Square({ sideLength: 0.5 }).nextTo(dot, UP).getCenter()), "follows the other mobject");
});

test("always passes an options object through as the method's last argument", () => {
  const dot = new Dot();
  const label = always(new Square({ sideLength: 0.5 }), "nextTo", dot, RIGHT, { buff: 1 });
  label.update(0);
  assert.ok(near(label.getCenter(), new Square({ sideLength: 0.5 }).nextTo(dot, RIGHT, { buff: 1 }).getCenter()));
});

test("fAlways evaluates one generator per argument on every update", () => {
  const tracker = new ValueTracker(1);
  const dot = new Dot();
  let calls = 0;
  assert.equal(fAlways(dot, "moveTo", () => { calls++; return [tracker.getValue(), 2, 0]; }), dot);
  assert.equal(calls, 0, "not evaluated until the first update");
  dot.update(0);
  assert.ok(near(dot.getCenter(), [1, 2, 0]));
  tracker.setValue(-4);
  dot.update(0);
  assert.ok(near(dot.getCenter(), [-4, 2, 0]), "the argument is re-evaluated");
  assert.equal(calls, 2);
});

test("always and fAlways reject a name that is not a method, and fAlways rejects a plain value", () => {
  const sq = new Square();
  assert.throws(() => (always as any)(sq, "noSuchMethod"), /Square has no method "noSuchMethod"/);
  assert.throws(() => (always as any)(sq, "points"), /has no method "points"/);
  assert.throws(() => (fAlways as any)(sq, "noSuchMethod"), /fAlways: Square has no method/);
  assert.throws(() => (fAlways as any)(sq, "setOpacity", 0.5), /argument 1 for "setOpacity" must be a function/);
  assert.equal(sq.updaters.length, 0, "nothing was added");
});

test("always can be removed like any updater", () => {
  const sq = always(new Square(), "setOpacity", 0.25);
  sq.clearUpdaters();
  sq.update(0);
  assert.equal(sq.opacity, 1);
});

test("matchUpdaters replaces this mobject's updaters with the other's, in order", () => {
  const order: string[] = [];
  const a = new Square();
  const child = new Dot();
  a.add(child);
  a.addUpdater(() => { order.push("old"); });
  child.addUpdater(() => { order.push("old-child"); });
  const b = new Circle();
  const u1 = (m: Mobject) => { order.push(`one:${m === a}`); };
  const u2 = (m: Mobject) => { order.push(`two:${m === a}`); };
  b.addUpdater(u1).addUpdater(u2);

  assert.equal(a.matchUpdaters(b), a);
  assert.deepEqual(a.getUpdaters(), [u1, u2]);
  assert.notEqual(a.getUpdaters(), b.getUpdaters(), "its own list");
  assert.equal(child.updaters.length, 0, "cleared family-deep, as CE clear_updaters");
  a.update(0);
  assert.deepEqual(order, ["one:true", "two:true"], "the shared functions run for this mobject");
  assert.deepEqual(b.getUpdaters(), [u1, u2], "the other mobject is untouched");

  // Matching itself keeps its updaters.
  a.matchUpdaters(a);
  assert.deepEqual(a.getUpdaters(), [u1, u2]);
});

test("getFamilyUpdaters lists the updaters of the whole family in family order", () => {
  const f1 = () => {}, f2 = () => {}, f3 = () => {};
  const inner = new Dot().addUpdater(f3);
  const mid = new VGroup(inner).addUpdater(f2);
  const top = new VGroup(mid, new Square()).addUpdater(f1);
  assert.deepEqual(top.getFamilyUpdaters(), [f1, f2, f3]);
  assert.deepEqual(new Square().getFamilyUpdaters(), []);
  assert.deepEqual(top.getUpdaters(), [f1], "getUpdaters stays own-only");
});

test("hasTimeBasedUpdater is true when an own updater declares dt (Function.length >= 2)", () => {
  const sq = new Square();
  assert.equal(sq.hasTimeBasedUpdater(), false);
  sq.addUpdater((m) => { void m; });
  assert.equal(sq.hasTimeBasedUpdater(), false);
  sq.addUpdater((m, dt) => { void m; void dt; });
  assert.equal(sq.hasTimeBasedUpdater(), true);
  // Own updaters only, as CE.
  const group = new VGroup(sq);
  assert.equal(group.hasTimeBasedUpdater(), false);
  // The documented limits of Function.length.
  const withDefault = new Square().addUpdater(((m: Mobject, dt = 0) => { void m; void dt; }) as any);
  assert.equal(withDefault.hasTimeBasedUpdater(), false, "a default value hides dt from Function.length");
});

test("copy() still drops updaters by default, on the whole family", () => {
  const child = new Dot().addUpdater(() => {});
  const group = new VGroup(child).addUpdater(() => {});
  for (const c of [group.copy(), group.copy({}), group.copy({ keepUpdaters: false })]) {
    assert.deepEqual(c.updaters, []);
    assert.deepEqual(c.submobjects[0].updaters, []);
  }
  assert.equal(group.updaters.length, 1, "the original keeps its own");
});

test("copy({ keepUpdaters: true }) keeps the updaters of the whole family, sharing the functions", () => {
  const seen: Mobject[] = [];
  const u = (m: Mobject, dt: number) => { seen.push(m); m.shift([dt, 0, 0]); };
  const childU = (m: Mobject) => { seen.push(m); };
  const child = new Dot().addUpdater(childU);
  const group = new VGroup(child, new Square()).addUpdater(u);

  const c = group.copy({ keepUpdaters: true });
  assert.deepEqual(c.updaters, [u]);
  assert.notEqual(c.updaters, group.updaters, "its own list");
  assert.deepEqual(c.submobjects[0].updaters, [childU]);
  assert.deepEqual(c.submobjects[1].updaters, []);

  const before = group.getCenter();
  c.update(1);
  assert.deepEqual(seen, [c, c.submobjects[0]], "the updaters run for the copy");
  assert.ok(near(group.getCenter(), before), "the original did not move");
  assert.ok(near(c.getCenter(), [before[0] + 1, before[1], before[2]]));

  // Removing one from the copy leaves the original's list alone.
  c.removeUpdater(u);
  assert.deepEqual(group.updaters, [u]);

  // The option does not leak into later copies.
  assert.deepEqual(group.copy().updaters, []);
  assert.deepEqual(c.submobjects[0].copy().updaters, []);
});

test("copy({ keepUpdaters: true }) keeps an always() updater working on the copy", () => {
  const dot = new Dot({ point: [2, 0, 0] });
  const label = always(new Square({ sideLength: 0.5 }), "nextTo", dot, UP);
  const c = label.copy({ keepUpdaters: true }).shift([5, 5, 0]);
  c.update(0);
  assert.ok(near(c.getCenter(), new Square({ sideLength: 0.5 }).nextTo(dot, UP).getCenter()), "the copy moved itself");
  assert.ok(near(label.getCenter(), [0, 0, 0]), "the original was not touched");
});

test("saveState() and generateTarget() copies stay updater-free", () => {
  const sq = new Square().addUpdater(() => {});
  sq.saveState();
  assert.deepEqual(sq.savedState!.updaters, []);
  sq.generateTarget();
  assert.deepEqual(sq.target!.updaters, []);
});

test("a particle preset copied with keepUpdaters has exactly one clock, and it drives the copy", () => {
  const aura = new Aura();
  const user = () => {};
  aura.addUpdater(user);
  assert.equal(aura.updaters.length, 2);
  const plain = aura.copy();
  assert.equal(plain.updaters.length, 1, "default: only the re-armed clock");
  const kept = aura.copy({ keepUpdaters: true });
  assert.equal(kept.updaters.length, 2, "the caller's updater plus one clock");
  assert.ok(kept.updaters.includes(user));
  kept.update(0.5);
  assert.equal((kept as any).time, 0.5);
  assert.equal((aura as any).time, 0, "the original's clock did not run");
});

test("a Clip copied with keepUpdaters has exactly one driver, and keeps the caller's updater", () => {
  const clip = new Clip(new Square(), { duration: 2 });
  const user = () => {};
  clip.addUpdater(user);
  const plain = clip.copy();
  assert.equal(plain.updaters.length, 1, "default: only its own driver");
  const kept = clip.copy({ keepUpdaters: true });
  assert.equal(kept.updaters.length, 2);
  assert.ok(kept.updaters.includes(user));
  kept.update(0.25);
  assert.equal(kept.clock, 0.25);
  assert.equal(clip.clock, 0, "the original's driver did not run");
});
