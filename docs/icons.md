---
title: "Explainer icons: marks, bubbles, clock, speedometer, laptop, globe and more"
description: "The built-in explainer icons: tick, cross, speech and thought bubbles, light bulb, video, die, clock, speedometer, laptop, dartboard, piano and a globe. Vector shapes built in code."
---

# Explainer icons

Small drawings that explainer videos use all the time. Each one is built in code
from vector paths, so it needs no SVG file or TeX and renders the same in Node
and the browser. Only `Speedometer` uses a font, for its numbers. The names
follow ManimGL's `svg/drawings.py`; the outlines are ecmanim's own.

```ts
import { Checkmark, Exmark, SpeechBubble, ThoughtBubble, Text, RIGHT } from "@johnhenry/ecmanim";
import { Clock, ClockPassesTime, DieFace, Speedometer, Lightbulb, VideoIcon, Laptop, Dartboard, Piano } from "@johnhenry/ecmanim";
import { VectorizedEarth } from "@johnhenry/ecmanim/earth"; // its own entry point, because of its map data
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
| `pinTo(mobjectOrPoint, { autoFlip })` | tip on a point, or on a mobject's upper corner on the side away from the tail, so a bubble with a left-hand tail sits up and to the right of the speaker. With `autoFlip: true` the outline is first mirrored when needed, so a speaker in the right half of the scene (x greater than 0) gets a tail on the right and one in the left half a tail on the left |
| `addContent(mobject, { resize })` | centers `mobject` in the body and adds it, replacing earlier content. The body keeps its size unless `resize: true` |
| `resizeToContent(buff?)` | redraws the outline to fit the content as it is now, larger or smaller. The tip stays where it is |
| `positionMobjectInside(mobject)` | centers `mobject` in the body without adding it |

`getTip()` and `getBodyCenter()` follow the bubble through `shift`, `scale`,
`rotate` and `copy`.

`resizeToContent()` draws a new upright outline: a rotation or scale given to the
bubble earlier is not kept in it. ManimGL's `pin_to` flips by default; here
`autoFlip` is off unless asked for.

## `DieFace`, `VideoIcon`, `Lightbulb`

```ts
const roll = new DieFace(5);
const clip = new VideoIcon({ width: 2 });
const idea = new Lightbulb({ height: 1.5 });
```

| icon | size | options, besides `point` | parts |
|---|---|---|---|
| `DieFace(value)`, 1 to 6 | `sideLength` 1 | `cornerRadius` 0.15, `strokeColor`, `strokeWidth` 2, `fillColor`, `dotRadius` 0.08, `dotColor`, `dotCoalesceFactor` 0.5 (how far out the pips are) | `value`, `face`, `dots` |
| `VideoIcon` | `width` 1.2 | any `VMobject` style | one path; the play triangle is a hole |
| `Lightbulb` | `height` 1 | any `VMobject` style | one path, in outline |

## `Clock` and `ClockPassesTime`

A face of radius 1 with twelve ticks and both hands at 12. `ClockPassesTime`
turns the hands: the hour hand a twelfth of a turn for each hour, the minute hand
a whole turn.

```ts
const clock = new Clock();
this.add(clock);
await this.play(new ClockPassesTime(clock, { hoursPassed: 3, runTime: 2 }));
```

`Clock` options: `strokeColor`, `strokeWidth` (3), `hourHandHeight` (0.3),
`minuteHandHeight` (0.6), `tickLength` (0.1), `point`. Parts: `face`, `hourHand`,
`minuteHand`, `ticks`. `ClockPassesTime` takes `hoursPassed` (12; negative turns
back), `runTime` (5) and the usual animation options; the speed is constant
unless you pass a `rateFunc`.

## `Speedometer`

A dial of radius 1 with ticks labelled 0, 10, 20 and so on, and a needle that
starts at 0.

```ts
const meter = new Speedometer();
this.add(meter);
await this.play(meter.animate.moveNeedleToVelocity(45));
```

| method | does |
|---|---|
| `moveNeedleToVelocity(v)` | points the needle at `v` on the dial's numbers |
| `rotateNeedle(angle)` | turns it by an angle in radians, counter-clockwise |
| `getNeedleAngle()`, `getNeedleTip()` | where it points |
| `getDialCenter()` | the point it turns about, which is not `getCenter()`: the dial is open at the bottom |

Options: `arcAngle` (240 degrees), `numTicks` (8), `tickLength` (0.2),
`needleWidth` (0.1), `needleHeight` (0.8), `needleColor`, `color`, `strokeWidth`
(4), `point`. Parts: `arc`, `ticks`, `labels`, `needle`.

`.animate` moves the needle's points in straight lines, so for a large change
turn the needle itself:
`new Rotate(meter.needle, angle, { aboutPoint: meter.getDialCenter() })`.

## `Laptop`

An open laptop, 3 wide by default. Size what should be on its display to
`laptop.screen`:

```ts
const laptop = new Laptop({ width: 5 });
const chart = new Checkmark().setHeight(laptop.screen.getHeight() * 0.6).moveTo(laptop.screen);
```

Options: `width`, `bodyColor`, `shadedBodyColor`, `keyColor`, `screenColor`,
`point`. Parts: `body` (with `deck` and `keyboard`), `screenPlate`, `screen`,
`axis`. It is a flat drawing; ManimGL's is made of 3D boxes, so turning this one
in a 3D scene shows a flat sheet.

## `Dartboard` and `Piano`

`Dartboard` has `radius` (3), `nSectors` (20, an even number) and `point`. Its
`segments` are three rings of sectors (the board, the triple ring, the double
ring), and `outerBullseye` and `bullseye` are circles.

`Piano` is a keyboard, 88 keys and 13 units wide by default. Its submobjects are
the keys from left to right, so `piano.submobjects[39]` is middle C; `whiteKeys`
and `blackKeys` list them by colour.

```ts
const octave = new Piano({ nWhiteKeys: 7, blackPattern: [0, 1, 3, 4, 5], totalWidth: 4 }); // C to B
octave.whiteKeys[0].setFill("#58C4DD", 1);
```

Options: `nWhiteKeys` (52), `blackPattern` (`[0, 2, 3, 5, 6]`, a keyboard that
starts at A), `whiteKeysPerOctave` (7), `whiteKeyDims`, `blackKeyDims`, `keyBuff`,
`whiteKeyColor`, `blackKeyColor`, `totalWidth` (13), `point`.

## `VectorizedEarth`

A globe with real coastlines: a disc for the ocean and, on it, the land of the
half of the Earth that faces the viewer.

```ts
import { VectorizedEarth } from "@johnhenry/ecmanim/earth";

const earth = new VectorizedEarth({ height: 4, view: [139.7, 35.7] }); // Tokyo in the middle
```

| option | default | meaning |
|---|---|---|
| `height` | `2` | diameter |
| `point` | origin | where the center goes |
| `view` | `[-40, 25]` | `[longitude, latitude]` in degrees of the place in the middle, east and north positive |
| `landColor`, `oceanColor` | green, blue | fill colours |
| `land`, `ocean` | none | any `VMobject` style options for the two parts |

Parts: `ocean`, `land` (one mobject) and `view`. It is seen from far away (an
orthographic projection), north up. It is a drawing of one view: to spin the
globe, build one for each `view`, for example in an `alwaysRedraw`.

It has its own entry point because it brings about 12 KB of outline data, which
`@johnhenry/ecmanim` itself does not load. The data is
[Natural Earth](https://www.naturalearthdata.com/)'s 1:110m land, version
5.2.0-pre, rounded to 0.1 degree. Natural Earth is in the public domain, so
there is nothing to credit. At that scale small islands are missing, there are no
lakes except the Caspian Sea, and no borders.
[`packages/natural-earth`](../packages/natural-earth/README.md) has the script
that makes the file.

## Good to know

* `Clock` and `Speedometer` have a fixed radius of 1 and no size option, as in
  ManimGL. Use `scale()` or `setHeight()`; line widths do not scale with them.
* A `ThoughtBubble` is one path with four subpaths, so the cloud and its trail
  share one style.
