// The options of the indication animations, and stroke styles, are part of the
// partial-movie cache key: with a key blind to them, changing one replayed the
// segment cached for the old value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { Circle, Rectangle } from "../src/mobject/geometry.ts";
import { AnimationGroup } from "../src/animation/composition.ts";
import { Flash, Wiggle, Circumscribe, Indicate, FocusOn } from "../src/animation/extra.ts";
import {
  ApplyWave, Blink, FlashAround, ShowPassingFlash, ShowPassingFlashWithThinningStrokeWidth,
} from "../src/animation/indication_extra.ts";
import { Create } from "../src/animation/Animation.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Color } from "../src/core/color.ts";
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
  Indicate: {
    make: (t, c) => new Indicate(t, c),
    options: [
      () => ({}), () => ({ scaleFactor: 1.5 }), () => ({ color: "#ff0000" }), () => ({ rateFunc: smooth }),
      () => ({ rateFunc: power(2) }),
    ],
  },
  FocusOn: {
    make: (_t, c) => new FocusOn([1, 0, 0], c),
    options: [
      () => ({}), () => ({ startRadius: 3 }), () => ({ color: "#ff0000" }), () => ({ fillOpacity: 0.6 }), () => ({ strokeWidth: 3 }),
      () => ({ rateFunc: linear }), () => ({ fixedInFrame: true }), () => ({ fixedOrientation: true }),
      () => ({ camera: camera(0.5) }), () => ({ camera: camera(1) }),
    ],
  },
  Blink: {
    make: (t, c) => new Blink(t, { ...c, runTime: 1 }),
    options: [
      () => ({}), () => ({ timeOn: 0.2 }), () => ({ timeOff: 0.2 }), () => ({ blinks: 3 }), () => ({ hideAtEnd: true }),
      () => ({ rateFunc: smooth }),
    ],
  },
  ShowPassingFlash: {
    make: (t, c) => new ShowPassingFlash(t, c),
    options: [() => ({}), () => ({ timeWidth: 0.3 }), () => ({ timeWidth: 0.6 }), () => ({ rateFunc: linear })],
  },
  ShowPassingFlashWithThinningStrokeWidth: {
    make: (t, c) => new ShowPassingFlashWithThinningStrokeWidth(t, c),
    options: [() => ({}), () => ({ timeWidth: 0.3 }), () => ({ timeWidth: 0.6 })],
  },
  FlashAround: {
    make: (t, c) => new FlashAround(t, c),
    options: [() => ({}), () => ({ timeWidth: 0.3 }), () => ({ color: "#ff0000" }), () => ({ strokeWidth: 9 })],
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

// Each entry changes how an outline is drawn and nothing else.
const strokes: Record<string, (m: any) => void> = {
  plain: () => {},
  color: (m) => { m.strokeColor = Color.parse("#ff0000"); },
  "color alpha": (m) => { m.strokeColor = Color.parse("#ff000080"); },
  width: (m) => { m.strokeWidth = 9; },
  opacity: (m) => { m.strokeOpacity = 0.5; },
  start: (m) => { m.strokeStart = 0.5; },
  cap: (m) => { m.lineCap = "butt"; },
  join: (m) => { m.lineJoin = "miter"; },
  "background stroke": (m) => { m.setBackgroundStroke({ color: "#00ff00", width: 12 }); },
  "background stroke color": (m) => { m.setBackgroundStroke({ color: "#0000ff", width: 12 }); },
};

const strokeScenes: Record<string, (s: Scene, m: any) => Promise<any>> = {
  "wait()": (s, m) => { s.add(m); return s.wait(0.2); },
  "wait() on a group": (s, m) => { s.add(new VGroup(new Circle(), m)); return s.wait(0.2); },
  "play() beside it": (s, m) => { s.add(m); return s.play(new Create(new Circle())); },
  "play() on it": (s, m) => s.play(new Create(m)),
  "play() on its group": (s, m) => s.play(new Create(new VGroup(new Circle(), m, new Circle()))),
};

for (const [name, run] of Object.entries(strokeScenes)) {
  test(`${name}: another stroke style, another cache key`, async () => {
    const seen = new Map<string, string>();
    for (const [what, change] of Object.entries(strokes)) {
      const hash = async () => {
        const s = new Scene({ fps: 10 });
        const m = new Rectangle({ width: 2, height: 1 });
        change(m);
        await run(s, m);
        return s.playRecords[0].hash;
      };
      const h = await hash();
      assert.equal(h, await hash(), `${what} is stable`);
      assert.ok(!seen.has(h), `${seen.get(h)} and ${what} share a key`);
      seen.set(h, what);
    }
  });
}

test("where the outline of an animated mobject ends is in the key; plain and hidden ones add nothing", async () => {
  const hash = async (end: number | undefined, grouped: boolean) => {
    const s = new Scene({ fps: 10 });
    const m = new Rectangle({ width: 2, height: 1 });
    if (end !== undefined) m.strokeEnd = end;
    await s.play(new Indicate(grouped ? new VGroup(new Circle(), m) : m));
    return s.playRecords[0].hash;
  };
  for (const grouped of [false, true]) {
    const keys = await Promise.all([undefined, 0.3, 0.6].map((end) => hash(end, grouped)));
    assert.equal(new Set(keys).size, 3);
    assert.equal(await hash(1, grouped), keys[0]);
  }
});
