// #144: Scene z-order helpers and mobject accessors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Square, Dot } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";

const setup = () => {
  const scene = new Scene();
  const a = new Circle(), b = new Square(), c = new Dot(), d = new Circle();
  scene.add(a, b, c, d);
  return { scene, a, b, c, d };
};

test("bringToFront with one mobject is unchanged: it moves to the end", () => {
  const { scene, a, b, c, d } = setup();
  assert.equal(scene.bringToFront(a), scene);
  assert.deepEqual(scene.mobjects, [b, c, d, a]);
  const outsider = new Dot();
  scene.bringToFront(outsider);
  assert.equal(scene.mobjects.at(-1), outsider, "a mobject not yet in the scene is added, as before");
});

test("bringToFront takes several mobjects, kept in the order given", () => {
  const { scene, a, b, c, d } = setup();
  scene.bringToFront(b, a);
  assert.deepEqual(scene.mobjects, [c, d, b, a]);
  scene.bringToFront([c, d]);
  assert.deepEqual(scene.mobjects, [b, a, c, d]);
  scene.bringToFront(a, a);
  assert.deepEqual(scene.mobjects, [b, c, d, a], "a repeated mobject appears once");
});

test("bringToBack moves mobjects to the start, in the order given", () => {
  const { scene, a, b, c, d } = setup();
  assert.equal(scene.bringToBack(d), scene);
  assert.deepEqual(scene.mobjects, [d, a, b, c]);
  scene.bringToBack(c, b);
  assert.deepEqual(scene.mobjects, [c, b, d, a]);
  const outsider = new Dot();
  scene.bringToBack(outsider, outsider);
  assert.deepEqual(scene.mobjects, [outsider, c, b, d, a]);
});

test("removeAllExcept keeps only the given mobjects", () => {
  const { scene, a, c } = setup();
  assert.equal(scene.removeAllExcept(c, a), scene);
  assert.deepEqual(scene.mobjects, [c, a]);
  scene.removeAllExcept();
  assert.deepEqual(scene.mobjects, []);
});

test("replace swaps in place, at the top level or inside a group", () => {
  const { scene, a, b, c, d } = setup();
  const n = new Square();
  assert.equal(scene.replace(b, n), scene);
  assert.deepEqual(scene.mobjects, [a, n, c, d]);
  const inner = new Dot(), other = new Dot(), group = new VGroup(inner, other);
  scene.add(group);
  const swapped = new Circle();
  scene.replace(inner, swapped);
  assert.deepEqual(group.submobjects, [swapped, other]);
  assert.throws(() => scene.replace(new Dot(), new Dot()), /not in the scene/);
});

test("replace keeps a foreground mobject's replacement in the foreground", () => {
  const scene = new Scene();
  const fg = new Dot(), next = new Dot(), later = new Circle();
  scene.addForegroundMobject(fg);
  scene.replace(fg, next);
  scene.add(later);
  assert.deepEqual(scene.mobjects, [later, next]);
});

test("getTopLevelMobjects leaves out mobjects nested in another scene mobject", () => {
  const scene = new Scene();
  const x = new Dot(), y = new Dot(), z = new Circle();
  const group = new VGroup(x, y);
  scene.mobjects = [group, x, z]; // not with add(), which takes `x` out of the group (#540)
  assert.deepEqual(scene.getTopLevelMobjects(), [group, z]);
});

test("getMobjectFamilyMembers flattens families once each, in draw order", () => {
  const scene = new Scene();
  const x = new Dot(), y = new Dot(), z = new Circle();
  const group = new VGroup(x, y);
  scene.mobjects = [group, x, z]; // not with add(), which takes `x` out of the group (#540)
  const fam = scene.getMobjectFamilyMembers();
  for (const m of [group, x, y, z]) assert.equal(fam.filter((f) => f === m).length, 1);
  assert.equal(fam[0], group);
  assert.ok(fam.indexOf(x) < fam.indexOf(z));
  assert.equal(fam.length, new Set([...group.getFamily(), ...z.getFamily()]).size);
});
