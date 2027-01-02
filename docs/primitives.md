---
title: "Primitives (expressions · timeline · vector numbers · presets · stills)"
description: "Isomorphic building blocks: expression drivers like wiggle, a GSAP-style Timeline, KeyframeTrack, timing presets, VectorDecimalNumber, style and aspect-ratio presets, and renderStill."
---

# Primitives (expressions · timeline · vector numbers · presets · stills)

Phase-1 adoption additions. All isomorphic and dependency-free; exported from
`ecmanim`.

See also: [docs/flex-group.md](flex-group.md) for `FlexGroup`, an opt-in
Yoga-backed Flexbox layout primitive (an `optionalDependency`, async `layout()`).

## Expression drivers

Pure, deterministic (order-independent) functions of time — drive any property
from an updater. `wiggle` is value-noise, safe under scrubbing.

```js
import { wiggle, remap, ramp, compose } from "@johnhenry/ecmanim";
const bob = wiggle(0.3, 2.5, /*seed*/ 7);      // ±0.3, ~2.5 Hz
mob.addUpdater(() => mob.moveTo([0, bob(scene.time), 0]));
const toScale = remap(0, 100, 0.5, 1.5);        // map a value range → scale
```

## Timeline (GSAP-style position grammar)

Place animations with a compact grammar, then `build()` one animation for
`scene.play()` — no manual `t` bookkeeping.

```js
import { Timeline } from "@johnhenry/ecmanim";
const tl = new Timeline({ defaults: { runTime: 0.6 } });
tl.add(new Create(circle));
tl.add(new Create(square), "<");      // start together with the previous
tl.add(new FadeIn(label), "+=0.2");    // 0.2s gap after the timeline end
tl.addLabel("beat", ">");              // label the current end
tl.add(new Indicate(circle), "beat");  // place at a label
await scene.play(tl.build(), { _playConfig: true, runTime: tl.duration });
```

Positions: a number (absolute seconds), `"+=n"`/`"-=n"` (relative to the timeline
end), `"<"`/`"<n"`/`"<-n"` (previous start ± offset), `">"`/`">n"`/`">-n"`
(previous end ± offset), or a label name. Omitted = sequential append.

## Repeat + stagger helpers

`Repeat` wraps any leaf `Animation`, `AnimationGroup`, or built `Timeline` with
`count`/`yoyo`/`repeatDelay`, using only the public `Animation` contract (no
reaching into internals):

```js
import { Repeat } from "@johnhenry/ecmanim";
await scene.play(new Repeat(new Indicate(circle), { count: 3, yoyo: true, repeatDelay: 0.2 }));
```

`yoyo` mirrors odd-indexed cycles (bounces back instead of resetting);
`repeatDelay` holds the previous cycle's end value between cycles. Infinite
repeat is out of scope (there's no infinite-time concept in this render
model) — `count: Infinity` throws.

A `rateFunc` in these options is not used: each cycle runs with the wrapped
animation's own. One given to `scene.play(repeat, { rateFunc })`, to a
`Timeline`'s `defaults` or to `setRateFunc()` eases all cycles as a whole. `Sequence`
does the same with its time before, during and after the window.

`cycle()`/`staggerRange()` (`ecmanim`) are composable value-transform helpers
for `LaggedStartMap`'s `(mobject, index, total)` factory signature:

```js
import { cycle, staggerRange, LaggedStartMap } from "@johnhenry/ecmanim";
const colorOf = cycle(["#E8833A", "#58C4DD", "#83C167"]);
const delayOf = staggerRange(0, 1);
scene.play(new LaggedStartMap(
  (m, i, total) => new Indicate(m, { color: colorOf(m, i, total) }),
  dots,
  { lagRatio: 0.05 },
));
```

## Timing presets (`linearTiming` / `springTiming`)

`crossFade`/`slide`/`wipe` (mobject-level transitions) and `PlayKeyframeTrack`
(below) accept a `timing` preset supplying the shared `rateFunc` and,
optionally, a suggested `runTime` — an explicit `config.runTime` always wins:

```js
import { crossFade, springTiming, linearTiming } from "@johnhenry/ecmanim";
await scene.play(crossFade(a, b, { timing: springTiming(), fps: scene.fps }));
await scene.play(crossFade(a, b, { timing: linearTiming(smooth) })); // == today's default
```

`springTiming(config?, durationInFrames?)` measures its own natural settle
time via `measureSpring()` unless `durationInFrames` is given explicitly.

## KeyframeTrack — a structured, editable timeline

Unlike every other easing tool here (which compiles to an opaque function),
`KeyframeTrack` keeps its keyframe list mutable — a Studio scrub UI can splice
keyframes directly and `valueAt(t)` reflects it immediately.

```js
import { KeyframeTrack, PlayKeyframeTrack, animateSignal } from "@johnhenry/ecmanim";

const track = new KeyframeTrack([
  { t: 0, value: 1 },
  { t: 2, value: 3, ease: "easeInOutSine" }, // per-keyframe ease, string or RateFunc
]);
await scene.play(new PlayKeyframeTrack(circle, track, (m, v) => m.scale(v)));

// Or drive a signal directly, with no mobject at all:
await scene.play(animateSignal(mySignal, track));
```

### Per-keyframe outgoing easing

By default a keyframe's `ease` shapes the segment *arriving* at it. Set
`easeOut` on a keyframe to shape the segment *leaving* it (k0 -> k1); it takes
precedence over `k1.ease`. `new KeyframeTrack(kfs, { easeMode: "outgoing" })`
makes plain `ease` mean "leaving" for the whole track (default `"incoming"`).

| `easeOut` | Behaviour |
|---|---|
| `"auto"` | Monotone cubic (Fritsch-Carlson, duration-weighted harmonic tangents) across consecutive auto keys: continuous velocity at interior keys, zero tangent at flat spans, reversals and the ends of an auto run; never overshoots a segment's endpoints. Two isolated auto keys = smoothstep. |
| `"hold"` | Step: k0's value until k1's exact time. |
| `"linear"`, `"easeIn"`, `"easeOut"` | Uniform speed, cubic ease-in, cubic ease-out. |
| any rate function / name / `"bezier:x1,y1,x2,y2"` | Resolved exactly like `ease`. |

```js
const track = new KeyframeTrack([
  { t: 0, value: 0, easeOut: "auto" },
  { t: 1, value: 5, easeOut: "auto" },
  { t: 2, value: 5, easeOut: "hold" },
  { t: 3, value: 0 },
]);
```

Honest divergences: `"auto"` is solved per component for `number`/`number[]`
tracks only; a track with a custom `interpolate` (e.g. `Color.lerp`) falls back
to smoothstep alpha per segment, with no cross-key tangent continuity. A
non-auto neighbouring segment ends the auto run (that edge eases from/to rest).
Tangents are computed at sample time from the live `keyframes` array, so edits
are reflected immediately. Renderer-independent (pure value sampling); the
renderer-support matrix is therefore identical for Canvas, SVG and WebGL.

Default interpolation handles `number`/`number[]` via `V.lerp`;
`options.interpolate` is the escape hatch for other types (e.g. `Color.lerp`
for a color-typed track). See
[docs/authoring-studio.md](authoring-studio.md#property-keyframe-tracks--a-draggable-timeline-editor)
for the Studio-facing `scene.track()`/`bindTrack()`/draggable-timeline-editor
layer built on top of this.

## Coordinate-system reprojection

`reprojectCurve(domainSamples | curve, targetSystem, options?)` rebuilds a
curve — sampled in domain (coordinate) space — against a *different*
coordinate system, reusing the exact construction `Axes.plot()` uses so
fidelity matches a curve plotted directly against the target:

```js
import { Axes, PolarPlane, Transform, reprojectCurve } from "@johnhenry/ecmanim";
const curve = axes.plot((x) => x * x); // stamps a hidden _domainSamples tag
const onPolar = reprojectCurve(curve, polarPlane); // reads the tag automatically
await scene.play(new Transform(curve.copy(), onPolar));
```

`targetSystem` only needs `coordsToPoint(a, b)`, so `Axes`/`PolarPlane`/
`ComplexPlane` all work as either source or target with no special-casing.

## VectorDecimalNumber

A live number as crisp vector glyph outlines (SVG-friendly, digits individually
animatable), mirroring `DecimalNumber` formatting + edge-fix.

```js
import { VectorDecimalNumber } from "@johnhenry/ecmanim";
const n = new VectorDecimalNumber(0, { numDecimalPlaces: 0, fontSize: 0.8 });
counter.addUpdater(() => n.setValue(tracker.getValue())); // edge stays pinned
```

- `n.fontSize = 1.2` resizes it about the edge `setValue()` keeps in place
  (`edgeToFix`, default left). The value is the size last given; `scale()` does
  not change it. A negative or non-finite size throws a `RangeError`.
- `n.getTex()` returns the number as displayed (`"+1,234.50 kg"`), as in ManimGL. A negative
  number is drawn with a real minus sign (U+2212), where the font has one; the string has a "-".
  `DecimalNumber` and `Integer` have it too.
- `play(n.animate.setValue(100))` morphs the digits and ends on 100. Digits are
  paired from the left; where one number has more, the extra ones fade in or
  out. To count through the values in between, use `ChangeDecimalToValue`.
- What `setOpacity`, `setFill`, `setStroke` and `setStyle` set stays when the value changes. The
  stroke of the digits has opacity 0 until you set it: `n.setStroke(RED, 3)` shows nothing,
  `n.setStroke(RED, 3, 1)` does.
- Glyph outlines are cached per font, so a number that changes every frame does
  not read the font again.

### DecimalNumber and canvas text

`DecimalNumber` and `Integer` are built on it and are the ones to use first. They
are centred where they are created (`VectorDecimalNumber` starts at the origin),
take `at`, `opacity` and `zIndex`, and on `setValue()` keep each digit's colour
and opacity and the baseline. `setValue()` drops an earlier `scale()` or
`rotate()`: assign `fontSize` instead.

Two options as in Manim: `includeBackgroundRectangle: true` puts a rectangle behind the number that
stays as wide as it (one from `addBackgroundRectangle()` keeps its size), and `mobClass: MathTex` sets the characters as a formula does (`unit` is TeX
then). A complex value is `{ re, im }` or `[re, im]`: `new DecimalNumber({ re: 1, im: -2 })` shows
`1.00-2.00i`.

`RasterDecimalNumber` and `RasterInteger` draw canvas text: one mobject per
number, with no outline per digit. Use them

- in scenes with hundreds of numbers that change every frame, where they are
  several times cheaper;
- for `weight: "bold"`, `slant: "italic"` or the name of a system font, which
  outlines do not follow (register the font file with `registerFont` instead);
- to keep a scene as it looked when `DecimalNumber` was canvas text.

At the same `fontSize` both have digits of the same size. They are smaller than
those of `Text`, as in Manim CE: 5/7 of the height. For a number as large as the
`Text` beside it, multiply `fontSize` by 1.4, or use `VectorDecimalNumber`, which
has the size of `Text`. `getWidth()` and `getHeight()` of outlines measure the
digits, those of canvas text an estimated box, so `nextTo()` puts a neighbour a
little closer or further away.

## Style + aspect-ratio presets

```js
import { render } from "@johnhenry/ecmanim/node";
await render(MyScene, { style: "3b1b-dark", aspectRatio: "9:16", quality: "high" });
```

`STYLE_PRESETS` (named looks: `3b1b-dark`, `bold-neon`, `clean-corporate`,
`light`, `midnight`, `chalkboard`, `print`) set background + font. Aspect ratios
(`16:9`, `9:16`, `1:1`, `4:3`, `21:9`, or an arbitrary `"W:H"`) override
dimensions. Explicit `background`/`pixelWidth`/… still win. `resolveStyle` /
`resolveAspectRatio` are exported for programmatic use.

Register your own named preset the same way plugins register colors/rate-functions/mobjects:

```js
import { registerStylePreset } from "@johnhenry/ecmanim";
registerStylePreset("my-brand", {
  name: "my-brand",
  background: "#0d1117",
  palette: ["#E8833A", "#58C4DD", "#83C167"],
  font: "Inter",
});
await render(MyScene, { style: "my-brand" });
```
`resolveStyle()` checks registered presets alongside the built-in
`STYLE_PRESETS` map, so a plugin can also override a built-in name.

## Background tasks (`spawn`)

`scene.spawn()` runs a generator alongside the foreground `play()`/`wait()`
calls. Yield an animation to run it, or a number to idle that many seconds. A
task only advances while frames are being emitted.

```js
const spinner = this.spawn(function* () {
  try {
    while (true) yield new Rotate(dot, { angle: Math.PI, runTime: 1 });
  } finally {
    // runs once, however the task ends
  }
});
await this.wait(2);
spinner.cancel();
```

`cancel()` calls the generator's `return()`; `join()` waits for the task to
finish; `done` reports whether it has. Tasks outlive a single `play()`. Tasks
still running when the scene ends are cancelled by `scene.dispose()`, which the
render paths call for you. `scene.loopForever(factory)` is shorthand for a task
that plays `factory()` again and again.

## renderStill + composition registry

```js
import { renderStill } from "@johnhenry/ecmanim/node";
await renderStill(MyScene, { output: "poster.png", time: 1.5 }); // or { frame: 45 }
// time: seconds in the video at the frame rate a render has; past the end, the scene as construct() leaves it

import { registerComposition, compositionsToJSON } from "@johnhenry/ecmanim";
registerComposition("intro", IntroScene, { fps: 30, width: 1920, height: 1080 });
// compositionsToJSON() -> enumerable renderable scenes (with params schema)
```
