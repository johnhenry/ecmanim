// #421: a Transform takes over the gradient of its target, or the lack of one.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const RED = "#ff0000", BLUE = "#0000ff", GREEN = "#00ff00";
const flat = (color = RED): any => new E.Square({ color, fillOpacity: 1 } as any);
const linear = (colors: string[], direction = [1, 0, 0]): any => { const m = flat(); m.setColorByGradient(...colors); m.sheenDirection = direction; return m; };
const radial = (colors: string[], options: any = {}): any => flat().setRadialGradient(colors, options);
const colors = (m: any) => m.gradientColors?.map((c: any) => c.toHex().toLowerCase());
function at(from: any, to: any, alpha: number): any {
  const anim = new E.Transform(from, to, { rateFunc: (t: number) => t });
  anim.begin();
  anim.interpolate(alpha);
  return from;
}

test("the end has the gradient of the target", () => {
  for (const [from, to] of [[flat(), linear([RED, BLUE])], [linear([RED, BLUE]), flat(GREEN)], [flat(), radial([RED, BLUE])], [radial([RED, BLUE]), linear([GREEN, BLUE, RED], [0, 1, 0])], [linear([RED, BLUE]), radial([RED, GREEN])]]) {
    const m = at(from, to, 1);
    assert.deepEqual(colors(m), colors(to));
    assert.deepEqual(m.gradientShape, to.gradientShape);
    if (to.gradientColors) assert.deepEqual(m.sheenDirection, to.sheenDirection);
    assert.equal(m.fillColor.toHex(), to.fillColor.toHex());
  }
});

test("the start is as it was, also after a there-and-back", () => {
  const m = linear([RED, BLUE]), anim = new E.Transform(m, flat(GREEN), { rateFunc: E.rate_functions.thereAndBack });
  anim.begin(); anim.interpolate(0.5);
  assert.equal(m.gradientColors, undefined);
  anim.interpolate(1);
  assert.deepEqual(colors(m), [RED, BLUE]);
});

test("in between the colors blend", () => {
  assert.deepEqual(colors(at(flat(RED), linear([RED, BLUE]), 0.5)), [RED, "#800080"]);
  assert.deepEqual(colors(at(linear([RED, BLUE]), flat(GREEN), 0.5)), ["#808000", "#008080"]);
  assert.deepEqual(at(linear([RED, BLUE], [1, 0, 0]), linear([RED, BLUE], [0, 1, 0]), 0.5).sheenDirection, [0.5, 0.5, 0]);
  assert.deepEqual(at(linear([RED, BLUE], [1, 0, 0]), linear([RED, BLUE], [-1, 0, 0]), 0.5).sheenDirection, [1, 0, 0], "no gradient without a direction");
  const m = at(radial([RED, BLUE], { radius: 0.2 }), radial([BLUE, RED], { radius: 0.6 }), 0.5);
  assert.deepEqual(colors(m), ["#800080", "#800080"]);
  assert.ok(Math.abs(m.gradientShape.matrix[0] - 0.4) < 1e-12);
});

test("another number of colors, or another kind, goes through one color", () => {
  for (const to of [linear([BLUE, BLUE, BLUE]), radial([BLUE, BLUE])]) {
    assert.deepEqual(colors(at(linear([RED, RED]), to, 0.25)), ["#bf0040", "#bf0040"]);
    assert.equal(new Set(colors(at(linear([RED, RED]), to, 0.5))).size, 1);
    assert.equal(colors(at(linear([RED, RED]), to, 0.75)).length, to.gradientColors.length);
  }
});

test(".animate, the parts of a group, and Restore", async () => {
  const s: any = new E.Scene({ fps: 5 }), a = flat(), group: any = new E.VGroup(flat(), flat());
  s.frameHandler = async () => {};
  a.saveState();
  s.add(a, group);
  await s.play(a.animate.setColorByGradient(RED, BLUE), new E.Transform(group, new E.VGroup(linear([RED, GREEN]), flat())));
  assert.deepEqual(colors(a), [RED, BLUE]);
  assert.deepEqual(group.submobjects.map(colors), [[RED, GREEN], undefined]);
  await s.play(new E.Restore(a));
  assert.equal(a.gradientColors, undefined);
});

test("without a gradient nothing is touched", () => {
  const m = at(flat(), flat(BLUE), 0.5);
  assert.equal(m.gradientColors, undefined);
  assert.ok(!Object.hasOwn(m, "gradientShape"));
});
