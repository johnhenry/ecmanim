// #473: the box of a group with a DotCloud in it went only up to the centres of the dots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DotCloud, GlowDot } from "../src/mobject/dot_cloud.ts";
import { Group } from "../src/mobject/Mobject.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Square } from "../src/mobject/geometry.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { pickAt } from "../src/studio/interactive.ts";

const cloud = () => new DotCloud([[-1, 0, 0], [2, 1, 0]], { radii: [0.5, 0.25] });

test("a group around a cloud has the box of the cloud, however deep the cloud is", () => {
  const box = cloud().getBoundingBox();
  assert.deepEqual(box, { min: [-1.5, -0.5, -0.5], max: [2.25, 1.25, 0.5] });
  assert.deepEqual(new Group(cloud()).getBoundingBox(), box);
  assert.deepEqual(new VGroup(new Group(cloud()) as any).getBoundingBox(), box);
  assert.equal(new Group(cloud(), new Square({ sideLength: 8 })).getWidth(), 8);
});

test("arrange() and nextTo() keep the dots of a grouped cloud apart from the next mobject", () => {
  const dot = () => new GlowDot([0, 0, 0], { radius: 0.5 });
  const [a, b] = [new Group(dot()), new Group(dot())];
  new Group(a, b).arrange([1, 0, 0], 0.1);
  const gap = b.getBoundingBox().min[0] - a.getBoundingBox().max[0];
  assert.ok(Math.abs(gap - 0.1) < 1e-9, `${gap}`);
  assert.ok(Math.abs((b.submobjects[0].getCenter()[0] - a.submobjects[0].getCenter()[0]) - 1.1) < 1e-9);
});

test("pickAt() finds the group at the rim of a dot", () => {
  const camera = new Camera(), group = new Group(new GlowDot([3, 0, 0], { radius: 0.5 }));
  const at = (x: number) => { const [px, py] = camera.toPixel([x, 0, 0]); return pickAt(px, py, [group], camera)?.mobject; };
  assert.equal(at(3.45), group);
  assert.equal(at(3.55), undefined);
});

test("a group without a cloud keeps its box", () => {
  assert.deepEqual(new VGroup(new Square({ sideLength: 2 })).getBoundingBox(), { min: [-1, -1, 0], max: [1, 1, 0] });
  assert.deepEqual(new Group().getBoundingBox(), { min: [0, 0, 0], max: [0, 0, 0] });
});
