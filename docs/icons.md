---
title: "Explainer icons: Checkmark, Exmark, SpeechBubble, ThoughtBubble"
description: "The built-in explainer icons: a tick, a cross, and speech and thought bubbles that fit their content and point at a speaker. Vector paths, no asset or font needed."
---

# Explainer icons

Small drawings that explainer videos use all the time. Each one is a plain
vector path built in code, so it needs no SVG file, font or TeX, and renders the
same in Node and the browser. The names follow ManimGL's `svg/drawings.py`.

```ts
import { Checkmark, Exmark, SpeechBubble, ThoughtBubble, Text, RIGHT } from "@johnhenry/ecmanim";
```

## `Checkmark` and `Exmark`

A filled green tick and a filled red cross, 0.5 units high at the origin.

```ts
const yes = new Checkmark();
const no = new Exmark({ height: 1, point: [2, 0, 0] });
```

| option | default | meaning |
|---|---|---|
| `height` | `0.5` | height in scene units |
| `point` | origin | where the center goes |
| `color`, `fillOpacity`, ... | green / red, filled, no stroke | any `VMobject` style option |

Both are `Polygon`s, so `Create`, `FadeIn`, `Transform` and the rest work as on
any shape. `Exmark` is a mark of its own; to cross out another mobject, use
`Cross`, which sizes itself to its target.

## `SpeechBubble` and `ThoughtBubble`

A rounded box with a pointed tail, and a cloud with a trail of three small
bubbles. The end of the tail is the **tip**: the point that goes next to whoever
is speaking or thinking.

```ts
const bubble = new SpeechBubble({ content: new Text("Hello there", { fontSize: 0.5 }) });
bubble.pinTo(character);          // tip on the character's upper corner
this.add(character, bubble);      // the text is a submobject: it moves and fades with the bubble
```

| option | default | meaning |
|---|---|---|
| `content` | none | a mobject to center in the body and add as a submobject |
| `buff` | `0.3` | space between the content and the body's edge |
| `width`, `height` | fitted to `content`, else 3 by 2 | size of the body, without the tail |
| `direction` | `LEFT` | the side the tail leaves on: `LEFT` or `RIGHT` |
| `point` | origin | where the body's center goes |
| `tailHeight` | `0.6` (speech), `0.9` (thought) | how far the tail reaches below the body |
| `cornerRadius` | `0.3` | `SpeechBubble` only |
| `bumps` | `9` | `ThoughtBubble` only: bumps around the cloud |

The default style is a white outline, 3 wide, over a black fill at 0.8 opacity;
pass any `VMobject` style option to change it.

Methods, shared through the `Bubble` base class:

| method | does |
|---|---|
| `getTip()` | the end of the tail |
| `getBodyCenter()` | the center of the body, where content goes |
| `moveTipTo(point)` | moves the bubble so the tip is at `point` |
| `pinTo(mobjectOrPoint)` | tip on a point, or on a mobject's upper corner on the side away from the tail, so a bubble with a left-hand tail sits up and to the right of the speaker |
| `addContent(mobject)` | centers `mobject` in the body and adds it, replacing earlier content |
| `positionMobjectInside(mobject)` | centers `mobject` in the body without adding it |

`getTip()` and `getBodyCenter()` follow the bubble through `shift`, `scale`,
`rotate` and `copy`.

## What is not here yet

* The body is sized when the bubble is built. Content added later with
  `addContent()` is centered but the body does not resize; build a new bubble
  for content of a different size.
* `pinTo()` does not flip the bubble when the speaker is on the other half of
  the frame, as ManimGL's `pin_to` does. Pass `direction` yourself.
* A `ThoughtBubble` is one path with four subpaths, so the cloud and its trail
  share one style.
* The other ManimGL drawings are not built: `Lightbulb`, `Speedometer`,
  `Laptop`, `VideoIcon`, `Clock` (and `ClockPassesTime`), `VectorizedEarth`,
  `Piano`, `DieFace`, `Dartboard`. They are tracked in
  [#165](https://github.com/johnhenry/ecmanim/issues/165).
