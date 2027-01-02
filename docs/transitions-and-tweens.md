---
title: "Templates, transitions and tweens"
description: "Ready-made title cards and lower thirds, moving from one picture to the next, chained property tweens, springs and easing."
---

# Templates, transitions and tweens

## Templates

Each function builds a small piece with a `group`, `animateIn()` and `animateOut()`.

```ts
const title = titleCard("Fourier series", { subtitle: "Part one" });
await this.play(title.animateIn());
await this.wait(2);
await this.play(title.animateOut());
```

| Function | |
|---|---|
| `titleCard(title, { subtitle, point })` | A title in the middle, with a line in the accent colour |
| `lowerThird(name, { role })` | A name at the bottom left. `frameWidth` and `frameHeight` say into which frame |
| `statCounter(label, to, { from, decimals, unit, point })` | A large number with a label. `playThrough(runTime)` is the animation that counts up to it |
| `socialShort({ header, content, caption })` | The three places of an upright video. What you pass is moved there, and made smaller if it is too wide. The frame is 4.5 x 8 unless you say otherwise |
| `chartReveal(chart, { lagRatio })` | The bars of a `BarChart`, the slices of a `PieChart` or the members of a group, one after the other |
| `outroCard(title, { handle, url })` | The last card, in a frame |

All of them take a `theme`: the name of a [style preset](primitives.md#style--aspect-ratio-presets), or
`{ preset, accent, fontScale, margin, foreground }`. `resolveTheme(theme)` returns it with every
value filled in, for pieces of your own. The default preset is `"3b1b-dark"`.

## From one picture to the next

These move out what the scene shows now, and bring in what comes next. Place the new mobjects where
they belong in the end.

```ts
await slideTransition(this, Direction.Right, [nextTitle, nextChart]);
await fadeTransition(this, () => { this.add(summary); });
await zoomInTransition(this, { center: [3, 1, 0], width: 2, height: 1.2 }, detail);
```

- `slideTransition(scene, direction, incoming, config)`: the new picture comes in from that side, and
  pushes the old one out. `Direction` has `Left`, `Right`, `Top` and `Bottom`.
- `fadeTransition(scene, incoming, config)`: one fades into the other.
- `zoomInTransition(scene, area, incoming, config)`: the new picture grows out of an area.
- `finishScene()` does nothing. Scenes from Motion Canvas call it, and can keep the line.

`config` has `runTime`, `rateFunc` and `overlap`. With `overlap: 1`, the default, the old picture goes while the new one
comes; with `0`, one goes in the first half of the time and the other comes in the second. To change two mobjects inside one `play()`, there are
the classes `new Slide(a, b, config)` and `new Wipe(a, b, config)`, the same as the functions `slide()`
and `wipe()`.

## Chained tweens

`tweenTo(mobject, properties, seconds, ease?)` is an animation that changes named properties, and that
can go on with more steps:

```ts
await this.play(tweenTo(circle, { x: 3, fill: RED }, 1).to({ y: 2 }, 0.5).wait(0.5).back(1));
```

- `.to(properties, seconds, ease?)` is the next step, `.wait(seconds)` a pause, and `.back(seconds, ease?)`
  goes to where the chain began. The run time is the sum. The class is `TweenChain`.
- The properties are `x`, `y`, `position`, `width`, `height`, `rotation`, `scale`, `opacity`, `fill`,
  `stroke`, `fillOpacity`, `strokeWidth`, `start` and `end` (how much of the stroke is drawn, 0 to 1). Another
  name is an error.
- `rotation` is in radians. It and `scale` are absolute: `{ scale: 1 }` after `{ scale: 2 }` is the first size again. They
  count only what tweens did.

`tweenSignal(signal, value, seconds, ease?)` does the same with a [signal](#signals):
`tweenSignal(radius, 2, 1).to(1, 0.5)`.

`springTween(spring, from, to, (value) => ...)` calls a function with a value that moves like a spring, and
runs until it is at rest. Springs to start from: `PlopSpring`, `SmoothSpring`, `BounceSpring`, `SwingSpring`,
`JumpSpring` and `StrikeSpring`. Each is `{ mass, stiffness, damping }`.

```ts
await this.play(springTween(BounceSpring, -3, 3, (x) => dot.setX(x)));
```

`springRate(config, fps = 60, durationInFrames?)` makes a rate function of a spring, for any animation:
`new FadeIn(box, { rateFunc: springRate({ damping: 8 }) })`.

## Easing

`Easing` builds rate functions in the manner of React Native and Remotion: `Easing.in(f)`, `Easing.out(f)` and
`Easing.inOut(f)`, around `linear`, `quad`, `cubic`, `poly(n)`, `sin`, `circle` and `exp`; and `Easing.bezier(x1, y1, x2, y2)`, as in
CSS.

```ts
new Create(line, { rateFunc: Easing.out(Easing.cubic) });
```

## A window in a longer animation

`Sequence(animation, { from, durationInFrames, fps })` holds an animation still, plays it from frame `from` on, and
holds its end. The class is `SequenceAnimation`. `fps` is 30 unless you pass that of the scene.

## Signals

A signal is a value that tells what depends on it when it changes.

```ts
const radius = createSignal(1);
radius();                // read
radius(2);               // write; also radius.set(2) and radius.set((r) => r + 1)
radius.peek();           // read, without becoming dependent on it
untrack(() => radius()); // the same for everything that a function reads
```

`signalTracker(signal)` is a `ValueTracker` with the value of the signal, in both directions. Use it where an
animation or an updater expects a tracker.
