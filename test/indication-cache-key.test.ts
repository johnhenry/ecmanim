// The options of Flash, Wiggle, Circumscribe and ApplyWave are part of the
// partial-movie cache key: with a key blind to them, changing one replayed the
// segment cached for the old value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { Circle, Rectangle } from "../src/mobject/geometry.ts";
import { AnimationGroup } from "../src/animation/composition.ts";
import { Flash, Wiggle, Circumscribe } from "../src/animation/extra.ts";
import { ApplyWave } from "../src/animation/indication_extra.ts";
import { linear, smooth } from "../src/animation/rate_functions.ts";

const power = (k: number) => (t: number) => t ** k;
const camera = (phi: number) => new ThreeDCamera({ phi, theta: 0.3 });

/** The key play() uses, for the animation alone or inside a group. */
async function key(make: (target: any) => any, grouped: boolean): Promise<string> {
  const s = new Scene({ fps: 10 });
  const target = new Rectangle({ width: 2, height: 1 });
  s.add(target);
  const anim = make(target);
  await s.play(grouped ? new AnimationGroup([anim]) : anim);
  return s.playRecords[0].hash;
}

// Every entry of a class draws other frames than the rest of its list.
const cases: Record<string, { make: (target: any, config: any) => any; options: Array<() => any> }> = {
  Flash: {
    make: (_t, c) => new Flash([1, 0, 0], c),
    options: [
      () => ({}), () => ({ timeWidth: 0.3 }), () => ({ timeWidth: 0.6 }), () => ({ lineStrokeWidth: 9 }),
      () => ({ color: "#ff0000" }), () => ({ numLines: 5 }), () => ({ lineLength: 0.5 }), () => ({ flashRadius: 0.7 }),
      () => ({ fixedInFrame: true }), () => ({ fixedOrientation: true }), () => ({ rateFunc: linear }),
      () => ({ rateFunc: power(2) }), () => ({ rateFunc: power(3) }),
      () => ({ camera: camera(0.5) }), () => ({ camera: camera(1) }),
    ],
  },
  Wiggle: {
    make: (t, c) => new Wiggle(t, c),
    options: [
      () => ({}), () => ({ scaleAboutPoint: [1, 0, 0] }), () => ({ rotateAboutPoint: [1, 0, 0] }), () => ({ scaleValue: 1.5 }),
      () => ({ rotationAngle: 0.3 }), () => ({ nWiggles: 3 }), () => ({ axis: [1, 0, 0] }), () => ({ rateFunc: smooth }),
    ],
  },
  Circumscribe: {
    make: (t, c) => new Circumscribe(t, c),
    options: [
      () => ({}), () => ({ fadeIn: true }), () => ({ fadeIn: true, fadeOut: true }), () => ({ fadeOut: false }),
      () => ({ timeWidth: 0.3 }), () => ({ timeWidth: 0.6 }), () => ({ shape: Circle }), () => ({ strokeWidth: 9 }),
      () => ({ color: "#ff0000" }), () => ({ buff: 0.4 }), () => ({ fixedInFrame: true }), () => ({ fixedOrientation: true }),
      () => ({ rateFunc: linear }), () => ({ camera: camera(0.5) }), () => ({ camera: camera(1) }),
      () => ({ fadeIn: true, strokeWidth: 9 }), () => ({ fadeIn: true, color: "#ff0000" }),
    ],
  },
  ApplyWave: {
    make: (t, c) => new ApplyWave(t, c),
    options: [
      () => ({}), () => ({ ripples: 1 }), () => ({ ripples: 3 }), () => ({ waveFunc: linear }),
      () => ({ waveFunc: power(2) }), () => ({ waveFunc: power(3) }), () => ({ direction: [1, 0, 0] }),
      () => ({ amplitude: 0.5 }), () => ({ wavelength: 2 }), () => ({ timeWidth: 0.5 }), () => ({ rateFunc: linear }),
    ],
  },
};

for (const [name, { make, options }] of Object.entries(cases)) {
  for (const grouped of [false, true]) {
    test(`${name}${grouped ? " in a group" : ""}: other options, another cache key; the same options, the same key`, async () => {
      const seen = new Map<string, number>();
      for (const [i, option] of options.entries()) {
        const hash = await key((t) => make(t, option()), grouped);
        assert.equal(hash, await key((t) => make(t, option()), grouped), `option set ${i} is stable`);
        assert.ok(!seen.has(hash), `option sets ${seen.get(hash)} and ${i} share a key`);
        seen.set(hash, i);
      }
    });
  }
}
