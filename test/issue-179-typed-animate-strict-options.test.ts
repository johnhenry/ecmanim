// #179, additive pieces: animateOf() (the typed `.animate` accessor) and the closed option types.
// The type-level checks are in test/types/strict-options.test-d.ts; this file covers run time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Circle, Square, Scene, Transform, animateOf } from "../src/index.ts";
import { linear } from "../src/animation/rate_functions.ts";

test("animateOf(mob) is mob.animate: the same builder, building the same Transform", async () => {
  const run = async (make: (c: any) => any) => {
    const s = new Scene({ fps: 10 });
    const c = new Circle();
    const trace: number[][] = [];
    s.frameHandler = async () => { trace.push(c.getCenter().map((v: number) => +v.toFixed(9))); };
    s.add(c);
    await s.play(make(c));
    return { trace, records: s.playRecords, width: c.getWidth() };
  };
  const viaGetter = await run((c) => c.animate.shift([2, 0, 0]).scale(2));
  const viaHelper = await run((c) => animateOf(c).shift([2, 0, 0]).scale(2));
  assert.deepEqual(viaHelper, viaGetter);

  const withOptions = await run((c) => animateOf(c, { runTime: 0.5, rateFunc: linear }).shift([1, 0, 0]));
  assert.deepEqual(withOptions, await run((c) => c.animate({ runTime: 0.5, rateFunc: linear }).shift([1, 0, 0])));
  assert.equal(withOptions.trace.length, 5);

  const b = animateOf(new Square());
  assert.equal((b as any)._isAnimateBuilder, true);
  assert.ok(b.shift([1, 0, 0]).build() instanceof Transform);
  // Options can still only be passed once, before any method.
  assert.throws(() => (animateOf(new Square(), { runTime: 2 }) as any)({ runTime: 3 }), /can only be passed once/);
});

// The closed types list by hand what each constructor reads. If a constructor starts reading a new option,
// this fails until the option is added to the open interface (and so to the strict type).
const source = readFileSync(join(import.meta.dirname, "..", "src", "mobject", "coordinate_systems.ts"), "utf8");
function optionsRead(className: string, next: string, receiver = "config"): string[] {
  const start = source.indexOf(`export class ${className} `);
  const end = source.indexOf(`export class ${next} `);
  assert.ok(start >= 0 && end > start, `${className} .. ${next}`);
  const found = new Set<string>();
  for (const m of source.slice(start, end).matchAll(new RegExp(`\\b${receiver}\\.([A-Za-z_]+)`, "g"))) found.add(m[1]);
  return [...found].sort();
}
function declared(interfaceName: string): string[] {
  const start = source.indexOf(`export interface ${interfaceName} `);
  const body = source.slice(start, source.indexOf("\n}", start));
  return [...body.matchAll(/^ {2}([A-Za-z_]+)\??:/gm)].map((m) => m[1]).sort();
}

test("the strict option types cover every option NumberLine, Axes and NumberPlane read", () => {
  // NumberLine reads only options its interface declares; StrictNumberLineConfig is that interface without the index signature.
  assert.deepEqual(optionsRead("NumberLine", "Axes"), declared("NumberLineConfig"));
  // Axes also reads `tips`, which the open interface leaves to its index signature: StrictAxesConfig adds it.
  assert.deepEqual(optionsRead("Axes", "NumberPlane"), [...declared("AxesConfig"), "tips"].sort());
  assert.deepEqual(optionsRead("NumberPlane", "PolarPlane"), ["axisConfig", "backgroundLineStyle", "fadedLineRatio", "fadedLineStyle", "xLength", "xRange", "yAxisConfig", "yLength", "yRange"]);
  assert.deepEqual(optionsRead("NumberPlane", "PolarPlane", "bg"), ["color", "strokeColor", "strokeOpacity", "strokeWidth"]);
});
