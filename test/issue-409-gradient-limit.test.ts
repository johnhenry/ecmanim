// #409: the gradient stops of one SVG file have a limit, and shapes share the colors of a gradient.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SVGMobject } from "../src/node.ts";

const stops = (n: number) => Array.from({ length: n }, (_, i) => `<stop offset="${i / Math.max(1, n - 1)}" stop-color="${i % 2 ? "#0000ff" : "#ff0000"}"/>`).join("");
const file = (defs: string, body: string) => `<svg viewBox="0 0 100 100"><defs>${defs}</defs>${body}</svg>`;
const rect = (id: string) => `<rect x="0" y="0" width="10" height="20" fill="url(#${id})"/>`;
function load(text: string, config: any = {}): { shapes: any[]; warnings: string[] } {
  const warnings: string[] = [], warn = console.warn;
  console.warn = (...a: any[]) => { warnings.push(a.join(" ")); };
  try { return { shapes: (new SVGMobject(text, config) as any).submobjects, warnings }; } finally { console.warn = warn; }
}

test("one limit for linear and radial gradients together, one warning, and a flat color after it", () => {
  const defs = `<linearGradient id="a">${stops(1000)}</linearGradient><radialGradient id="b">${stops(1000)}</radialGradient>`;
  const text = file(defs, (rect("a") + rect("b")).repeat(102));
  const { shapes, warnings } = load(text);
  assert.equal(shapes.length, 204);
  assert.equal(shapes.reduce((sum, m) => sum + (m.gradientColors?.length ?? 0), 0), 200_000);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /200000 gradient stops/);
  for (const m of shapes.slice(200)) {
    assert.equal(m.gradientColors, undefined);
    assert.equal(m.gradientShape, undefined);
    assert.equal(m.fillColor.toHex().toLowerCase(), "#ff0000");
    assert.equal(m.fillOpacity, 1);
  }
  assert.equal(load(text, { fillColor: "#00ff00" }).warnings.length, 0, "with a color of its own no gradient is used");
});

test("a gradient over the limit does not cost the others theirs", () => {
  const { shapes, warnings } = load(file(`<linearGradient id="big">${stops(200_001)}</linearGradient><linearGradient id="a">${stops(2)}</linearGradient>`, rect("big") + rect("a")));
  assert.deepEqual(shapes.map((m) => m.gradientColors?.length), [undefined, 2]);
  assert.equal(warnings.length, 1);
});

test("shapes with one gradient share its colors, and a copy or a new gradient does not change the others", () => {
  const defs = `<linearGradient id="a">${stops(3)}</linearGradient><radialGradient id="b">${stops(3)}</radialGradient><radialGradient id="c" href="#b" cx="0.2"/>`;
  const [a1, a2, b1, b2, c] = load(file(defs, rect("a") + rect("a") + rect("b") + rect("b") + rect("c"))).shapes;
  assert.equal(a1.gradientColors, a2.gradientColors);
  assert.equal(b1.gradientColors, b2.gradientColors);
  assert.equal(b1.gradientShape.offsets, b2.gradientShape.offsets);
  assert.deepEqual(b1.gradientShape.offsets, [0, 0.5, 1]);
  assert.notDeepEqual(c.gradientShape.matrix, b1.gradientShape.matrix, "its own circle");
  assert.equal(c.gradientColors.length, 3);
  assert.equal(c.gradientColors, b1.gradientColors, "the stops of a gradient that another refers to");
  assert.equal(c.gradientShape.offsets, b1.gradientShape.offsets);
  const copy = a1.copy();
  assert.notEqual(copy.gradientColors, a1.gradientColors);
  a1.setColorByGradient("#00ff00", "#ffffff");
  assert.equal(a2.gradientColors.length, 3);
});
