---
title: "Interchange & fidelity (OTIO · Lottie · watermark · real-TeX)"
description: "Exchanging work with other tools: frame-exact OpenTimelineIO export, static-geometry Lottie import/export, render watermarking, and the real-TeX (dvisvgm) math backend."
---

# Interchange & fidelity (OTIO · Lottie · watermark · real-TeX)

Phase-5 adoption additions.

## OpenTimelineIO (.otio)

Export a scene's timeline (one clip per `play()`/`wait()` segment, frame-exact)
to OTIO JSON — round-trips to DaVinci Resolve / Premiere / FCPXML / EDL / AAF via
OTIO's adapters.

```js
import { sceneToOtioString, sceneToOtio, toOtioJSON, fromOtioJSON } from "@johnhenry/ecmanim";
writeFileSync("out.otio", sceneToOtioString(scene, { name: "demo", mediaUrl: "out.mp4" }));
```

`RationalTime {value, rate}` keeps everything frame-exact (no float drift). The
JS/WASM OTIO bindings are immature, so the schema is reimplemented in TS.

**Limitations:** the export is a single video track of clips — no audio tracks,
no transition/effect metadata, and every clip references the same flat render
(`mediaUrl`) by frame range. It is a timeline skeleton for conforming in an NLE,
not a full project interchange.

## Lottie import/export

```js
import { vmobjectToLottieJSON, loadLottie } from "@johnhenry/ecmanim";
const doc = vmobjectToLottieJSON(shape, { width: 512, height: 512 });  // -> a .json Lottie
const mob = loadLottie(existingLottieJson);                            // -> a VMobject
```

Maps VMobject cubic-Bézier subpaths to Lottie's shape model (`v` vertices with
relative `i`/`o` tangents + closed flag `c`). Lottie is y-down, manim y-up, so y
is negated on export/import.

**Limitations (read before relying on this):**
- **Static geometry only — no keyframes.** Export captures the mobject's
  *current* shape; nothing you animate with `play()` appears in the Lottie.
  Exporting an animated scene gives you a frozen frame, not the animation.
- No fills, strokes, gradients, trim paths, mattes, or text on either
  direction — geometry only. For high-fidelity *import* of rich Lottie files,
  use ThorVG-WASM and rasterize.
- Round-tripping is supported for what's in scope: `loadLottie(vmobjectToLottieJSON(m))`
  reproduces the geometry.

An animated Lottie file is drawn up to a limit of layers, points and repeated
shapes, so that a file that asks for too much does not stop the program. What
is over a limit is left out, with a note in `warnings`. The limits are an option:

```js
const anim = loadLottie(json, { limits: { layers: 20_000, repeatedShapes: 50_000 } });
```

| `limits` | default | |
| --- | --- | --- |
| `layers` | 10,000 | layers, those of a precomp counted wherever it is used |
| `starPoints` | 10,000 | points of a star or polygon |
| `points` | 2,000,000 | points of the shapes of one frame, before the repeaters; small shapes, masks, gradient stops, text, trims and group transforms count too |
| `repeatedShapes` | 20,000 | shapes that the repeaters make in one frame |
| `repeatedPoints` | 2,000,000 | points in these shapes |

## Watermark

```js
import { render } from "@johnhenry/ecmanim/node";
await render(MyScene, { watermark: { text: "@channel", position: "bottom-right", opacity: 0.7 } });
// or an image logo: { image: "logo.png", position: "top-left", opacity: 0.9 }
// or standalone: import { applyWatermark } from "@johnhenry/ecmanim/node"; await applyWatermark("v.mp4", {...});
```

`render()` keeps the alpha of a video with a transparent background. For a `.mov`
or `.webm` of your own, pass it: `applyWatermark("v.mov", {...}, { transparent: true })`.

The text is drawn as it is written, except for `%{pts}` (the time in seconds), `%{n}`, `%{localtime}`, `%{gmtime}`
and `%{pict_type}` of ffmpeg's [text expansion](https://ffmpeg.org/ffmpeg-filters.html#Text-expansion).
`opacity`, `fontSize` and `margin` must be numbers.

Positions: `top-left`, `top-right`, `bottom-left`, `bottom-right`, `center`.

## Real-TeX (dvisvgm) backend

For publication-grade LaTeX (full package/`align` support), the Node backend can
shell out to a real TeX toolchain — `latex → dvi → dvisvgm → SVG → Béziers` — with
an on-disk cache, detecting the toolchain and falling back to MathJax when TeX
isn't installed. See `texToSVGViaDvisvgm` / `mathTexDvisvgmOrFallback`
(`ecmanim/node`). MathJax remains the zero-dependency default.
