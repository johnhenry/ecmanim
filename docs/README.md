---
title: ecmanim documentation
description: Guide to the ecmanim docs: where to start, task-oriented guides, entry-point references and architecture.
---

# ecmanim documentation

ecmanim is a TypeScript port of manim: the same scene code renders to video in Node and
live in the browser. Install it with `npm install @johnhenry/ecmanim`. These pages are
the guides and references; the
[README](../README.md) has the install steps, a quickstart and the table of package entry
points. Pages link to each other with relative links, so they read the same on GitHub and
on the documentation site.

## Start here

| If you want to... | Read |
|---|---|
| Install, render a first scene, pick a backend | [README](../README.md) |
| Understand how the pieces fit | [Architecture](architecture.md) |
| Render from the command line, cache, split into sections | [CLI reference](cli.md) |
| Run the render service from your own program, verify its webhooks | [Render service API](service.md) |
| Know what an optional capability needs (ffmpeg, TeX, Chrome, ...) | [External tools](external-tools.md) |
| Choose where a scene renders | [Renderers](renderers.md) |

## Check and fix a scene before rendering

Measurement, inspection and placement (`@johnhenry/ecmanim/measure`, `ecmanim inspect`).
Start with the first page; the task table at its top points to the rest.

1. [Measurement, bounds, spaces, safe areas and frame inspection](measurement.md): measure text and objects, convert coordinates, resolve safe areas, find cut-off, overlapping, crossing and covered content, helper reference.
2. [Placement, text reflow and motion checks](placement.md): stop labels overlapping with a solver, fit text to a budget, find problems that only happen mid-animation.
3. [Native versus constrained placement](measurement-comparison.md): recorded comparisons of placement strategies and how to reproduce them.

The shared geometry and failure contract is on the
[shared contract page](https://github.com/johnhenry/constrain/blob/main/docs/shared-contract.md)
of the sibling library [Constrain](https://github.com/johnhenry/constrain), which also
works with [Window Algebra](https://github.com/johnhenry/window-algebra).

## Building scenes

| Page | Covers |
|---|---|
| [Primitives](primitives.md) | Expression drivers, a GSAP-style Timeline, keyframe tracks, timing presets, vector numbers, style presets, stills |
| [Manim helper methods](manim-helpers.md) | Getters, updater helpers, `GrowArrow`, path functions, matrix, table, Tex, number line, axes and bar chart helpers ported from manim; colour conversions, scene z-order and accessors, 3D camera accessors, `fixInFrame`, `withConfig`, `Code` line-number offsets, `odeSolutionPoints` |
| [Colours and constants](colors-and-constants.md) | Every named colour with its value, D3 colour scales, colour conversions, directions, spacing and default constants, `QUALITIES` |
| [Layouts and shapes for data](data-layouts.md) | Treemap, pack, tree, links, chords, contours, maps from GeoJSON, flocks, noise, ticks, UTC dates |
| [Templates, transitions and tweens](transitions-and-tweens.md) | Title cards, lower thirds, moving to the next picture, chained tweens, springs, easing, signals |
| [Building blocks for tools](building-blocks.md) | The parsers, loaders, text and scene functions under the mobjects |
| [Timeline](timeline.md) | Seek to any time, markers, keyframe tracks, JSON timeline readback, media layers |
| [Animation presentation](animation-presentation.md) | Automatic shared-element matching, presenter mode, diagram-as-code |
| [Camera motion](camera-motion.md) | Shake, handheld, impact, zoom pulse, follow |
| [Geometry figures](geometry-figures.md) | Textbook geometry from a declarative spec |
| [Explainer icons](icons.md) | Marks, speech and thought bubbles, `Lightbulb`, `VideoIcon`, `DieFace`, `Clock` with `ClockPassesTime`, `Speedometer`, `Laptop`, `Dartboard`, `Piano`, and the globe `VectorizedEarth` |
| [Loading images and SVG files](images-and-svg.md) | `loadImage`, `imageMobject`, `imageFromArray`, `loadSVG`, in Node and in the browser |
| [Particles](particles.md) | `ParticleSystem` and its presets |
| [Physics](physics.md) | Analytic fields, waves, rigid bodies |
| [Skeletal animation](skeletal.md) | Rigs, poses, pose tweens |
| [FlexGroup](flex-group.md) | Flexbox layout for mobjects |
| [VideoMobject](video.md) | Playing an external clip inside a scene |

## Audio, captions and text

[Captions and audio-reactive](captions-audio.md), [Voiceover](voiceover.md) and [ASS/SSA subtitles](subtitles.md).

## Agents

[MCP server](mcp.md): `ecmanim mcp` gives an MCP client read-only project tools, an opt-in inspect and render, and the bundled skills, confined to one project directory.

## Authoring and Studio

- [Authoring layer and Studio](authoring-studio.md): plan IR, quality gates, formats and providers, the character explainer, the Studio preview, placement corrections, helper and vocabulary reference.
- [Studio overlays](studio-overlays.md): onion skin and motion paths.

## Output, formats and interchange

[Encoders](encoders.md), [Interchange](interchange.md) (OTIO, Lottie, watermark, real TeX), [Video metadata](metadata.md) (schema.org, IIIF, provenance) and [Plugins](plugins.md).
