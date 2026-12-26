---
title: "Loading images and SVG files"
description: "Load a bitmap or an SVG file into a scene in Node and in the browser: loadImage, imageMobject, imageFromArray and loadSVG, and what each backend accepts."
---

# Loading images and SVG files

`ImageMobject` takes a bitmap that is already decoded, and `SVGMobject` takes
SVG source text. Decoding a file and reading a file are different in Node and
in the browser, so the loaders live on the backend entry points, under the same
names on both:

| Loader | `@johnhenry/ecmanim/node` | `@johnhenry/ecmanim/browser` |
|---|---|---|
| `loadImage(src)` | yes | yes |
| `loadSVG(pathOrUrl, config?)` | yes (reads a file) | yes (fetches a URL) |
| `imageMobject(src, config?)` | yes | no |
| `imageFromArray(array)` | yes | no |

All of them are async. Load before you build the scene, or `await` inside
`construct()`.

## `loadImage(src)`

Decodes an image and resolves to a bitmap that `new ImageMobject(bitmap, config)`
accepts.

- **Node:** `src` is whatever `@napi-rs/canvas`'s own `loadImage` takes: a file
  path, a URL, or a `Buffer`. `@napi-rs/canvas` is an optional dependency, and
  the call rejects with an install hint when it is missing.
- **Browser:** `src` is a URL or a `Blob`. A `Blob` becomes an `ImageBitmap`. A
  URL is loaded through an `<img>` with `crossOrigin = "anonymous"`, so an
  image from another origin needs CORS headers, or drawing it will taint the
  canvas and recording will fail.

```js
import { ImageMobject } from "@johnhenry/ecmanim";
import { loadImage } from "@johnhenry/ecmanim/node";

const photo = new ImageMobject(await loadImage("assets/photo.png"), { height: 3 });
```

`ImageMobject` config: `height` or `width` in scene units (default `height: 2`;
the other side follows the bitmap's aspect ratio), `point` for the centre, and
`pixelated` (default true for a bitmap under 64 by 64 pixels, so pixel art
scales up as blocks).

## `imageMobject(src, config?)` (Node)

`loadImage` and `new ImageMobject` in one call:

```js
import { imageMobject } from "@johnhenry/ecmanim/node";

const photo = await imageMobject("assets/photo.png", { height: 3 });
```

## `imageFromArray(array)` (Node)

Builds a bitmap from raw pixel values, as manim's `ImageMobject(np.uint8([[...]]))`
does. `array` is a 2D array of numbers (greyscale, one number per pixel) or a 3D
array `[row][column][3 or 4]` (RGB or RGBA). Values are rounded and clamped to
0 to 255. It resolves to a canvas, which is used like a loaded image:

```js
import { ImageMobject } from "@johnhenry/ecmanim";
import { imageFromArray } from "@johnhenry/ecmanim/node";

const gradient = new ImageMobject(await imageFromArray([
  [0, 64, 128, 255],
  [255, 128, 64, 0],
]), { height: 2 });
```

In the browser, draw the pixels to a canvas yourself (`putImageData`) and pass
the canvas to `ImageMobject`.

## `loadSVG(pathOrUrl, config?)`

Reads SVG source and returns `new SVGMobject(source, config)`: a group of
vector mobjects that can be animated like any other.

- **Node:** reads the file at `path` (resolved against the working directory)
  as UTF-8.
- **Browser:** fetches `url` and uses the response text. A failed fetch that
  still returns a body (a 404 page) is parsed as if it were SVG, so check the
  URL when the result is empty.

```js
import { loadSVG } from "@johnhenry/ecmanim/node";

const logo = await loadSVG("assets/logo.svg", { height: 2 });
scene.add(logo);
```

`config` is `SVGMobject`'s: `height`, `width`, `point`, `fillColor`,
`strokeColor`, `color`, `fidelity`, `shouldCenter`, `strokeWidth` and `scaleStroke`. If you already have the SVG text, skip the loader
and call `new SVGMobject(text, config)`, which is exported from the root entry
and works on every backend.

- `shouldCenter: false` leaves the middle of the drawing where the file has it, instead of at
  the origin: a middle at `50, 20` in the file is at `[50, 20, 0]`, as in CE. The drawing is
  turned upright and scaled about that point.
- `strokeWidth` sets every line to that width. `scaleStroke: true` keeps the lines as wide in
  relation to the drawing as they are in the file. Without either, the numbers of the file are
  taken as ecmanim stroke widths. Under a `transform` that scales x and y differently a line
  has one, mean width.

### What is read from the file

Shapes, groups, `transform`, colours, opacity and stroke widths, linear
and radial gradients, and:

- Colours as hex, `rgb()`, `hsl()`, CSS names and `currentColor` (the inherited
  `color` property, black without one; a gradient stop sees only its own
  `color`). Anything else is black.
- `<use>`, of a shape, a group or a `<symbol>` in the same file. A symbol's
  `viewBox` is fitted to the `<use>`'s `width` and `height`; what falls outside
  it is not cut off. `svg.byId()` finds the result under the `<use>`'s id, not
  under the ids inside the original. The `<use>`s of one file copy at most
  100,000 elements and 2,000,000 points; past that a warning is logged and the
  rest is not drawn.
- `<rect>` corners (`rx`, `ry`).
- `<radialGradient>` with its center, radius, focus, units, `gradientTransform`,
  `stop-opacity` and `href`. `spreadMethod` and `fr` are not read: beyond the circle the last
  color goes on. Like every gradient fill it lies on the bounding box of the mobject, so it
  moves and stretches with it but does not turn when you rotate the mobject later. A `stroke`
  cannot be a gradient.
- `<style>` rules whose selector is made of a tag, an id and classes (`path`,
  `.a`, `#b`, `rect.a`), also inside others (`g .a`, `.a > .b`; 16 parts at most). Rules with
  other selectors (`.a + .b`, `[x]`, `:hover`) and
  anything inside `@media` are skipped. The properties used are the ones on this
  list.
- `fill-rule`, `stroke-linecap`, `stroke-linejoin` and `stroke-miterlimit`.
- `stroke-dasharray` and `stroke-dashoffset`, with `pathLength` and percentages.
  The dashes grow with the picture. Under a `transform` that stretches one axis
  they stay equally long, where a browser stretches them too. One line can
  have 10,000 dashes and one file 20,000; lines beyond that are drawn solid, with a
  warning.
- Dashes too fine to be seen (a dash and its gap under half a pixel on average, or under
  a hundredth of the stroke's width) are drawn as a solid line, as faint as the dashes are
  on average. So are the lines for which a frame has no time left: all dashes in the
  picture together, times their stroke width in pixels, can be about 500,000 in a
  1920x1080 frame. Lines are taken in drawing order. 500 lines of 70 thin dashes are
  far below that.

The 3D camera's depth buffer and the Three.js renderer do not use these stroke
and fill attributes.

Masks, patterns and text are not read.

### `fidelity: "svg"`

Where the file does not say, ecmanim's own look is used: round caps (butt caps on dashed
lines, as round ones fill the gaps) and joins, a
stroke width of 4, and the renderer's fill rule (Canvas `evenodd`, SVG output
`nonzero`). `height`, `width` and `point` size and place the drawn shapes.
With `fidelity: "svg"` the SVG defaults are used instead, and the size and place
are those of the file's `viewBox` (or its `width` and `height`), margins
included:

```js
const icon = await loadSVG("assets/icon.svg", { height: 2, fidelity: "svg" });
```

| Not stated in the file | default | `fidelity: "svg"` |
|---|---|---|
| `stroke-linecap` | round; butt on a line with dashes | butt |
| `stroke-linejoin` | round | miter |
| `stroke-miterlimit` | Canvas 10, SVG output 4 | 4 |
| `stroke-width` | 4 | 1 |
| `fill-rule` | the renderer's own | `nonzero` |
| `height` / `width` / `point` apply to | the drawn shapes | the `viewBox` |

Stroke widths stay in ecmanim's units; they are not scaled with the picture unless you ask
for it with `scaleStroke: true`.

### Radial gradients on any mobject

```js
circle.setFill(WHITE, 1).setRadialGradient([WHITE, "#0033ff"], { focus: [0.3, 0.7] });
```

The first color is innermost. `center`, `radius` and `focus` are parts of the bounding box,
with `[0, 0]` its lower left corner, and `offsets` places the colors between 0 and 1. Canvas
and SVG output draw it; the 3D camera's depth buffer and the Three.js renderer use the first
color only.

### One path

`new VMobjectFromSVGPath("M 0 0 L 2 0 L 1 2 Z", config)` makes a mobject from the `d` of a
`<path>`, in scene units and as it is written. SVG's y axis points down, so a path taken from
a file is upside down until `flip([1, 0, 0])`.

### Dashes on any mobject

`setDash()` gives every `VMobject` the same dashes, in scene units:

```js
circle.setDash([0.2, 0.1]);              // dash, gap
scene.play(circle.animate.setDash([0.2, 0.1], 0.3)); // offset: the dashes run
circle.setDash(null);                    // solid again
```

More than 10,000 dashes throw. `miterLimit` is a `VMobject` option next to
`lineJoin`, a number from 1 up. For dashes that are
mobjects of their own, use `DashedVMobject`.

## What is not here

- No loader caches: calling `loadImage` twice decodes twice. Keep the bitmap and
  build several `ImageMobject`s from it (copies of an `ImageMobject` share
  their bitmap).
- Video files go through `loadVideo` (see [VideoMobject](video.md)), and
  timeline media through `loadMedia` (see [Timeline](timeline.md)).
