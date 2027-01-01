// Scaling a group scales the radii of the dot clouds in it, so setWidth() is exact (#484).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DotCloud, Group, GlowDot, Square, TrueDot, VGroup } from "../src/index.ts";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const pair = () => new Group(new TrueDot([-1, 0, 0], { radius: 0.4 }), new TrueDot([1, 0, 0], { radius: 0.4 }));

test("a group with dots gets the size that was asked for", () => {
  const g: any = pair().setWidth(1);
  close(g.getWidth(), 1);
  g.submobjects.forEach((d: any) => close(d.radii[0], 0.4 / 2.8));
  close(pair().scaleToFitHeight(2).getHeight(), 2);
  close(new Group(new Group(new GlowDot([3, 0, 0])), new Square()).setWidth(3).getWidth(), 3);
  close((new VGroup(new Square(), new DotCloud([[2, 0, 0]], { radius: 0.5 }) as any)).setHeight(4).getHeight(), 4);
});

test("scale() of a group: the radii with it, once each, or left as they are", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]], { radii: [0.1, 0.2] });
  new Group(cloud).scale(-3);
  cloud.radii.forEach((r, i) => close(r, [0.3, 0.6][i]));
  const g: any = pair().scale({ scaleFactor: 2, scaleRadii: false });
  assert.deepEqual(g.submobjects.map((d: any) => d.radii[0]), [0.4, 0.4]);
  close(g.getWidth(), 4.8);
  // One factor for each axis, and a stretch: the centres only, as for the cloud alone.
  assert.equal((pair().scale([2, 1, 1]) as any).submobjects[0].radii[0], 0.4);
  // The cloud by itself, as before.
  assert.equal(new TrueDot([0, 0, 0], { radius: 0.5 }).scale(2).radii[0], 1);
  assert.equal(new TrueDot([0, 0, 0], { radius: 0.5 }).scale(2, { scaleRadii: false }).radii[0], 0.5);
});
