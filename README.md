<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ecmanim-logo-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/ecmanim-logo-light.png">
  <img alt="ecmanim" src="docs/assets/ecmanim-logo-light.png" width="450">
</picture>

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Fecmanim.svg)](https://www.npmjs.com/package/@johnhenry/ecmanim)
[![CI](https://github.com/johnhenry/ecmanim/actions/workflows/ci.yml/badge.svg)](https://github.com/johnhenry/ecmanim/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Fecmanim.svg)](LICENSE)

Full documentation: [opensource.johnhenry.me/ecmanim](https://opensource.johnhenry.me/ecmanim/)

A **TypeScript** port of [manim](https://github.com/ManimCommunity/manim) — the
Mathematical Animation Engine popularized by 3Blue1Brown — that renders the same
`Scene` code in **Node** (MP4/WebM/GIF/MOV/PNG via ffmpeg) and in the **browser**
(live Canvas-2D playback + WebM, plus an optional WebGL/Three.js backend).

```js
import { render, Scene, Circle, Square, Transform, Create, BLUE, GREEN } from "@johnhenry/ecmanim/node";

class Demo extends Scene {
  async construct() {
    const c = new Circle({ radius: 1.5, color: BLUE, fillColor: BLUE, fillOpacity: 0.5 });
    await this.play(new Create(c));
    await this.play(new Transform(c, new Square({ sideLength: 3, color: GREEN })));
    await this.play(c.animate.shift([3, 0, 0]).rotate(Math.PI / 4));
  }
}

await render(Demo, { output: "demo.mp4", quality: "high" });
```

## Contents

- [What makes it different](#what-makes-it-different)
- [Install](#install)
- [Quickstart](#quickstart)
- [Measure, inspect and place](#measure-inspect-and-place)
- [Backends](#backends)
- [CLI](#cli)
- [Claude Code skills](#claude-code-skills)
- [MCP server](#mcp-server)
- [Plugins](#plugins)
- [Examples](#examples)
- [Parity campaigns](#parity-campaigns)
- [Architecture](#architecture)
- [API parity with manim](#api-parity-with-manim)
- [Testing](#testing)
- [Building](#building)
- [License](#license)

## What makes it different

- **TypeScript, build-free in dev.** Node 26 or newer (the version CI runs) runs the `.ts` sources directly via
  type-stripping — no compile step to iterate. `tsc` emits `dist/` + `.d.ts` for
  publishing and browser bundlers. See `npm run build` / `type-check` / `test`.
- **Three render targets, one Scene.** The *exact same* mobject/animation/scene
  code drives (1) headless Node video, (2) a live browser `<canvas>` with WebM
  export, and (3) an optional GPU **WebGL/Three.js** backend. 3D uses a CPU
  projection camera with a per-pixel software z-buffer and Gouraud shading, so it
  renders headlessly with no GPU.
- **Plugins, three ways.** A native `use(plugin)` registry (register mobjects,
  animations, rate functions, colors, scenes), a portable **JSON manifest** that
  loads into *both* ecmanim and Python manim, and a shared **Rust→WASM math
  core** callable from JS and Python (verified byte-identical). See
  [docs/plugins.md](docs/plugins.md).
- **Near-complete manim parity.** 900+ exports on the main entry, ~120 registered mobjects, ~67
  animations, all 45 registered rate functions (51 exported), and the full
  ~2200-color palette. See the [parity table](#api-parity-with-manim).

## Install

```bash
npm install @johnhenry/ecmanim   # @napi-rs/canvas, three, harfbuzzjs and yoga-layout come as optional deps
npm pkg set type=module          # scene files use `import`
# ffmpeg (and ffprobe) must be on PATH for Node video output
```

> Also published as unscoped **`ecmanim`**, with identical contents and the
> same version from 0.12.0 on. Use either name, but not both in one app. The
> scoped package restarted its version line at 0.0.0, and versions 0.3–0.11
> were skipped so the two names line up. See the era table at the top of
> [CHANGELOG.md](CHANGELOG.md).

**Install with a prompt.** To have a coding agent set it up, paste:

```text
Install @johnhenry/ecmanim in this project, read node_modules/@johnhenry/ecmanim/llms.txt, then write and render a short animation that explains <your topic>.
```

[`llms.txt`](llms.txt) is a short primer for agents (install, a first scene,
placement, animation, graphs, checking a frame before a full render) with links
to the guides as Markdown. It ships in the npm package, and the test suite
type-checks and runs every program in it.

`@napi-rs/canvas` ships prebuilt binaries — **no system Cairo required**, so it
works on NixOS out of the box. Run `npx -p @johnhenry/ecmanim ecmanim checkhealth` to verify node,
ffmpeg, ffprobe, canvas, and fonts — plus the optional tools (system TTS, TeX,
headless Chrome). ecmanim shells out to a few system programs rather than
bundling them; see [docs/external-tools.md](docs/external-tools.md) for the
full list and what degrades when each is missing.

## Quickstart

### Node (render to a file)

```js
import { render, Scene, Circle, Text, Create, YELLOW, BLUE } from "@johnhenry/ecmanim/node";

class Intro extends Scene {
  async construct() {
    const t = new Text("Hello, ecmanim", { fontSize: 0.8, color: YELLOW, point: [0, 3, 0] });
    await this.play(new Create(t));
    await this.play(new Create(new Circle({ radius: 1.5, color: BLUE })));
    await this.wait(0.5);
  }
}

await render(Intro, { output: "intro.mp4", quality: "medium" });   // low | medium | high | fourk | production
```

Or from the CLI (see [docs/cli.md](docs/cli.md)):

```bash
npx -p @johnhenry/ecmanim ecmanim render intro.ts Intro -q high -o intro.mp4
```

### Browser (live playback + WebM)

```html
<canvas id="stage" width="1280" height="720"></canvas>
<script type="module">
  import { play, record, Scene, Circle, Create } from "@johnhenry/ecmanim/browser";

  class Demo extends Scene {
    async construct() { await this.play(new Create(new Circle({ radius: 2 }))); }
  }

  const canvas = document.getElementById("stage");
  await play(Demo, { canvas, quality: "medium" });      // real-time playback
  // To stop playback early (needed with `loop: true`), pass an AbortSignal:
  // play(Demo, { canvas, loop: true, signal }) rejects with signal.reason on abort.
  const blob = await record(Demo, { quality: "high" }); // -> WebM Blob for download
</script>
```

See `examples/browser/index.html` for a full page and
`examples/browser-three/index.html` for the WebGL backend.

## Measure, inspect and place

`@johnhenry/ecmanim/measure` answers "where is this, how big is it, and does it
collide?" without drawing a frame, and can fix collisions before you render. It is
read-only until you ask it to place something: measure text and bounds, convert
between scene, camera and pixel space, resolve safe areas, inspect a frame for cut
or overlapping content, plan and apply label placement through any solver, fit text
to a budget, and check motion between keyframes. The same checks run from the
command line as `ecmanim inspect scene.ts`.

<!-- readme-example: measure -->
```ts
import { Scene, Text } from "@johnhenry/ecmanim/node";
import { measureText, inspectScene } from "@johnhenry/ecmanim";
import { planPlacement, applyPlacement, stackingSolver } from "@johnhenry/ecmanim/measure";

const scene = new Scene();
const labels = [
  new Text("Alpha", { fontSize: 0.5 }),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
];
scene.add(...labels);

console.log(measureText(labels[0]).lines.length);        // 1: size and baselines of real text
console.log(inspectScene(scene).problems.length > 0);    // true: the labels overlap
const plan = planPlacement(labels, { solver: stackingSolver({ gap: 0.2 }) });
console.log(applyPlacement(plan).ok);                    // true: moved both or none
console.log(inspectScene(scene).problems.length);        // 0: clean
```

Placement takes any solver function over plain rectangles; the shared geometry and
failure rules are on the
[shared contract page](https://github.com/johnhenry/constrain/blob/main/docs/shared-contract.md).
ecmanim works with two sibling libraries and depends on neither:
[Constrain](https://github.com/johnhenry/constrain) (a constraint layout solver you can
plug in as the placement solver) and
[Window Algebra](https://github.com/johnhenry/window-algebra) (window layouts that
share the same geometry contract).

Where to go next: [measurement](docs/measurement.md) (text metrics, bounds, spaces,
safe areas, inspection, helper reference), [placement, reflow and motion
checks](docs/placement.md), [recorded native versus constrained
comparisons](docs/measurement-comparison.md), the [`inspect` command](docs/cli.md#inspect)
and the [Studio guide](docs/authoring-studio.md) for corrections in the overlay.
Runnable examples: [`examples/measure-labels.ts`](examples/measure-labels.ts),
[`examples/measure-placement.ts`](examples/measure-placement.ts).

## Backends

| Entry point | Target | Output | Notes |
|-------------|--------|--------|-------|
| `ecmanim` | isomorphic core | — | all mobjects/animations/scenes/colors + the plugin API; no renderer glue |
| `ecmanim/node` | Node.js | mp4, webm, gif, mov, png-sequence, png, **svg** | `@napi-rs/canvas` → PNG frames piped to `ffmpeg`; partial-movie caching + sections |
| `ecmanim/browser` | browser (Canvas-2D) | live `<canvas>` + WebM | `play()` for real-time, `record()` → WebM `Blob` via `MediaRecorder` |
| `ecmanim/browser-three` | browser (WebGL) | live `<canvas>` + WebM | Three.js: hardware depth buffer, MSAA, OrbitControls; same `play`/`record` API |
| `ecmanim/service` | Node | render service | coordinator (HTTP job queue), pull-model workers, signed webhooks, artifact storage |
| `ecmanim/encoders` | Node + browser | APNG, frame ZIP, GIF bytes | raw isomorphic encoders: RGBA in, `Uint8Array` out |
| `ecmanim/measure` | Node + browser | measurements, reports, placements | text metrics, bounds, spaces, safe areas, frame inspection, placement, reflow and motion checks ([docs/measurement.md](docs/measurement.md)) |
| `ecmanim/physics/rapier2d`, `ecmanim/physics/rapier3d` | optional dependency | rigid-body physics | real collision engines over optional Rapier WASM ([docs/physics.md](docs/physics.md)) |
| `ecmanim/authoring` | Node | plan IR / formats | plan-IR dry-run, quality gates, pluggable Format lifecycle + llm/tts/render providers ([docs/authoring-studio.md](docs/authoring-studio.md)) |
| `ecmanim/skeletal` | Node + browser | skeletal animation | `Skeleton`, FK, `Pose` tweening, `PoseLibrary` ([docs/skeletal.md](docs/skeletal.md)) |
| `ecmanim/earth` | Node + browser | globe mobject | `VectorizedEarth`, with 12 KB of public-domain coastlines kept out of the core ([docs/icons.md](docs/icons.md#vectorizedearth)) |
| `ecmanim/mcp` | Node | MCP server library (optional peers `@modelcontextprotocol/server`, `zod`) | `createEcmanimMcpServer`, `serveEcmanimMcpStdio`, `loadSkillCatalog` ([docs/mcp.md](docs/mcp.md)) |
| `ecmanim/studio` | Node + browser | live-preview dev server | hot-reloading `<manim-player>` preview + schema→props controls ([docs/authoring-studio.md](docs/authoring-studio.md)) |

The Canvas-2D CPU backend is the default and the only one needed for headless
Node video. The Three.js backend is a browser-only GPU accelerator that swaps
only the draw step (fills → vertex-colored meshes, strokes → line segments, text
→ billboards). Architecture details: [docs/architecture.md](docs/architecture.md).

Two **alternate render targets** share the same scene graph — see
[docs/renderers.md](docs/renderers.md):

- **SVG / vector output** (`format: "svg"`, or the isomorphic `SVGRenderer` /
  `mobjectsToSVG`): resolution-independent, tiny, editable frames. Deterministic,
  no GPU, no browser. `render(Scene, { format: "svg" })` writes a single `.svg`
  (with `saveLastFrame`) or a numbered `.svg` sequence.
- **Opt-in headless GPU** (`renderGL`, Node): renders the Three.js/WebGL backend
  inside a CDP-accessible Chrome (real per-pixel lighting, MSAA, GPU strokes),
  headless with no physical GPU (Mesa llvmpipe). Non-deterministic vs. the CPU
  path, so it stays out of the content-hash cache.

## CLI

```bash
npx -p @johnhenry/ecmanim ecmanim render scene.ts MyScene -q high -o out.mp4
npx -p @johnhenry/ecmanim ecmanim render scene.ts --scene IntroScene --format webm
npx -p @johnhenry/ecmanim ecmanim render scene.ts -s            # just the final frame as PNG
npx -p @johnhenry/ecmanim ecmanim render scene.ts -n 2,5        # only play() indices 2..5
npx -p @johnhenry/ecmanim ecmanim cfg --write                   # write manim.config.json
npx -p @johnhenry/ecmanim ecmanim init scene.ts                 # scaffold a starter scene
npx -p @johnhenry/ecmanim ecmanim inspect scene.ts                 # check layout (cut, overlap, crossing, covered) without rendering
npx -p @johnhenry/ecmanim ecmanim plugins                       # list registered mobjects/animations/…
npx -p @johnhenry/ecmanim ecmanim checkhealth                   # node / ffmpeg / canvas / fonts
npx -p @johnhenry/ecmanim py2ts scene.py -o scene.ts            # convert a Python manim scene (see docs/cli.md)
```

Full flag and subcommand reference, config-file format, caching, and sections:
[docs/cli.md](docs/cli.md).

## Claude Code skills

[`skills/`](skills/) is a portable skill package for authoring ecmanim scenes
with Claude Code — a router skill ([`skills/ecmanim/`](skills/ecmanim/)) plus
domain skills for timeline/sequencing, captions and audio, voiceover,
presentation and diagrams, interchange, physics, the prompt-to-video authoring
pipeline, Studio live-preview, CLI and render mechanics, practical authoring,
data visualization, subtitles and the MCP server (the full list is in
[`skills/README.md`](skills/README.md)). Not auto-loaded — copy or symlink `skills/` into
`~/.claude/skills/` or a target project's `.claude/skills/` to use it. It
teaches the Plan → Code → Render → Verify → Iterate authoring loop; it doesn't
cover the parity-campaign galleries below, which are recreations of other
tools' example suites rather than authoring guidance.

## MCP server

`ecmanim mcp --project <dir>` serves ecmanim to any [MCP](https://modelcontextprotocol.io) client over stdio: read-only tools
to list scenes, validate timelines and read the bundled skills, tools to list render jobs on a coordinator, and
`ecmanim_inspect_scene` and `ecmanim_render_scene`, which run scene code and are **refused unless you pass
`--allow-render`** (or set `ECMANIM_MCP_ALLOW_RENDER=1`). Everything is confined to the one `--project` directory,
renders are capped and written only to `ecmanim-mcp-out/`, and the skills are also served through the MCP Skills
extension. `@modelcontextprotocol/server` and `zod` are optional peers, installed only if you use this:

```bash
npm install @johnhenry/ecmanim @modelcontextprotocol/server zod
npx -p @johnhenry/ecmanim ecmanim mcp --project .
```

Scene code is not sandboxed, so enabling renders means trusting the scene files in that directory. Details:
[docs/mcp.md](docs/mcp.md).

## Plugins

Extend the engine three ways — see [docs/plugins.md](docs/plugins.md):

```js
import { use, loadManifest, loadWasm } from "@johnhenry/ecmanim";
import heartPlugin from "./examples/plugins/heart-plugin.ts";
import cyberpunk from "./examples/plugins/cyberpunk.manifest.json" with { type: "json" };

use(heartPlugin);        // native: register a Heart mobject, Heartbeat animation, color, rate func
loadManifest(cyberpunk); // portable JSON manifest: colors/rateFunctions/surfaces/shapes (also loads in Python manim)
await loadWasm();         // shared Rust→WASM math core (also callable from Python via wasmtime)
```

## Examples

Render any of these with `node examples/<name>.ts` (writes to `examples/out/`):

| File | Shows |
|------|-------|
| `examples/basic.ts` | shapes, Create, Transform, FadeOut, Text |
| `examples/graph.ts` | Axes, `plot()`, ValueTracker, alwaysRedraw, LaggedStart, Indicate |
| `examples/hello-scene.ts` | minimal Scene + `nextSection()` (used by the CLI docs) |
| `examples/morph.ts` | VText — glyph outlines traced by Write, morphed by Transform |
| `examples/mathtex.ts` | MathTex — LaTeX (Euler's identity, sums, integrals) as Béziers |
| `examples/threed.ts` | ThreeDScene — projection camera orbiting a 3D scene |
| `examples/surfaces.ts` | Sphere, Torus, Cube, parametric saddle — shaded, depth-sorted |
| `examples/interpenetrate.ts` | z-buffer vs painter sorting on a sphere through a plane |
| `examples/smooth.ts` | smooth (Gouraud) vs flat shading on spheres + a torus |
| `examples/media.ts` | ImageMobject + SVGMobject + sound (MP4 with an audio track) |
| `examples/video.ts` | VideoMobject — ingest an external clip (frames + audio), play it in-scene ([docs/video.md](docs/video.md)) |
| `examples/svg-output.ts` | vector output — a single `.svg` + a numbered `.svg` sequence (`format: "svg"`) |
| `examples/render-gl.ts` | opt-in headless GPU render via `renderGL` (needs a CDP Chrome; see docs/renderers.md) |
| `examples/metadata.ts` | schema.org `VideoObject` + IIIF manifest export — chapters from `nextSection()` ([docs/metadata.md](docs/metadata.md)) |
| `examples/primitives.ts` | Timeline + `wiggle` driver + `VectorDecimalNumber` + style preset + `renderStill` ([docs/primitives.md](docs/primitives.md)) |
| `examples/audio-reactive.ts` | FFT spectrum bars + `CaptionTrack` + muxed audio ([docs/captions-audio.md](docs/captions-audio.md)) |
| `examples/voiceover.ts` | TTS-synced narration with `<bookmark>` cues ([docs/voiceover.md](docs/voiceover.md)) |
| `examples/diagram.ts` | diagram-as-code + animated board transition via auto-matching ([docs/animation-presentation.md](docs/animation-presentation.md)) |
| `examples/interchange.ts` | watermarked render + `.otio` + Lottie export ([docs/interchange.md](docs/interchange.md)) |
| [`examples/ass-parity/`](examples/ass-parity/) | real ASS/SSA subtitle import (`loadASS`) + karaoke/shape `.ass` export ([docs/subtitles.md](docs/subtitles.md)) |
| `examples/physics.ts` | analytic E-field + pendulum + bouncing rigid bodies ([docs/physics.md](docs/physics.md)) |
| `examples/authoring.ts` | Format lifecycle → real render + plan-IR dry-run ([docs/authoring-studio.md](docs/authoring-studio.md)) |
| `examples/browser/index.html` | browser Canvas-2D backend (live + WebM export) |
| `examples/browser-three/index.html` | browser WebGL/Three.js backend (+ "Explore" orbit mode) |
| `examples/plugins/heart-plugin.ts` | native `use()` plugin |
| `examples/plugins/cyberpunk.manifest.json` | portable cross-language manifest |

## Parity campaigns

Beyond the feature demos above, ecmanim ships **169 individually-runnable
recreations** of other tools' own example galleries — the receipts for
specific parity claims, one campaign per target ecosystem. Each lives in its
own `examples/<target>-parity/` directory with a scorecard README, a raw
reference corpus (`ref/`, with license/provenance), and an `npm run
demos:<target>` script that renders every demo in the suite fresh.

| # | Target | Version | Demos | Directory |
|---|--------|---------|-------|-----------|
| — | [Remotion.dev showcase](examples/showcase-parity/) | v0.1.0 | 18/18 | `showcase-parity` |
| — | [Manim gallery](examples/manim-parity/) | v0.2.0 | 27/27 | `manim-parity` |
| 1 | [Motion Canvas](examples/motion-canvas-parity/) | v0.3.0 | 25/25 | `motion-canvas-parity` |
| 2 | [D3.js top 25](examples/d3-parity/) | v0.4.0 | 25/25 | `d3-parity` |
| 3 | [3Blue1Brown canon](examples/threeb1b-parity/) | v0.5.0 | 10/10 | `threeb1b-parity` |
| 4 | [Mermaid diagrams](examples/mermaid-parity/) | v0.6.0 | 13/13 | `mermaid-parity` |
| 5 | [Lottie](examples/lottie-parity/) | v0.7.0 | 5/5 | `lottie-parity` |
| 6 | [ECharts gallery](examples/echarts-parity/) | v0.8.0 | 15/15 | `echarts-parity` |
| 7 | [GSAP patterns](examples/gsap-parity/) | v0.9.0 | 13/13 (10 video + 3 live-browser) | `gsap-parity` |
| 8 | [p5.js generative](examples/p5-parity/) | v0.10.0 | 12/12 | `p5-parity` |
| 9 | [Reveal.js / Slidev](examples/reveal-slidev-parity/) | v0.11.0 | 6/6 | `reveal-slidev-parity` |

The two unnumbered rows are the foundation-era programs that predate the
formal "campaign" playbook (see `CHANGELOG.md` for their own scoring
narrative); campaigns 1–9 follow a uniform scorecard format. Each campaign's
README states its honest divergences from the original — what's a faithful
recreation vs. an approximation, and why.

```bash
npm run demos:d3        # renders all 25 D3 demos -> examples/d3-parity/out/*.mp4
npm run demos:echarts   # renders all 15 ECharts demos -> examples/echarts-parity/out/*.mp4
# ...and so on; see package.json's demos:* scripts for the full list.
```

**Browse all 196 demos** (top-level + every campaign) as a static site with
inline thumbnails/video, generated from these same READMEs — see
[`examples/gallery/`](examples/gallery/):

```bash
npm run gallery:render-missing   # fresh clone? nothing's rendered yet -- this renders what's missing
npx serve .                       # from the repo root, then open /examples/gallery/index.html
```

## Architecture

```
src/
  core/
    math/vector.ts     [x,y,z] point/vector math + direction constants (UP, RIGHT, …)
    math/bezier.ts     cubic bezier eval, arc approximation, partial-curve splitting
    math/paths.ts      path functions (straight/arc/counterclockwise) for MoveAlongPath etc.
    color.ts           Color class + color utilities
    colors_data.ts     the full ~2200-color palette (core + X11/XKCD/SVG/BS381/AS2700/DVIPS)
    constants.ts       buffers, screen edges, enums (RendererType, LineJointType, CapStyleType)
    types.ts           shared types (RateFunc, …)
  mobject/
    Mobject.ts         base: submobject tree, transforms, bounds, .animate, updaters
    VMobject.ts        bezier shapes, fill/stroke, subpaths, point-count alignment
    geometry.ts        Arc Circle Dot Ellipse Annulus Line Arrow DashedLine Polygon Rectangle Square …
    tips.ts arcs.ts    arrow tips; ArcBetweenPoints, CurvedArrow, Sector, Angle, AnnularSector
    polygram.ts        Polygram, RegularPolygram, Star, RoundedRectangle
    boolean_ops.ts     Union/Difference/Intersection/Exclusion (polygon-clipping)
    matrix.ts table.ts Matrix, IntegerMatrix, DecimalMatrix; Table, MathTable, MobjectTable
    brace.ts           Brace, BraceLabel, BraceBetweenPoints, BraceText, ArcBrace, LineBrace
    graph.ts           Graph, DiGraph (network graphs + layouts)
    vectors.ts         Vector, Arrow-based vector helpers
    labeled.ts         LabeledLine, LabeledArrow, Label, LabeledPolygram
    dashed.ts          DashedVMobject, CurvesAsSubmobjects
    shape_matchers.ts  SurroundingRectangle, BackgroundRectangle, Cross, Underline
    icons.ts           Checkmark, Exmark, SpeechBubble, ThoughtBubble
    icons_composite.ts Clock, Speedometer, DieFace, Lightbulb, VideoIcon, Laptop, Dartboard, Piano
    coordinate_systems.ts NumberLine, Axes, NumberPlane, PolarPlane, ComplexPlane, UnitInterval
    functions.ts       ParametricFunction, FunctionGraph, ImplicitFunction
    graphing_scale.ts  LogBase and axis scaling helpers
    probability.ts     BarChart, SampleSpace
    vector_field.ts    VectorField, ArrowVectorField, StreamLines
    solids.ts          SurfaceMesh, Disk3D, Square3D, VGroup3D, VCube, VPrism, Prismify
    surface.ts         Surface/ParametricSurface, Sphere, Torus, Cylinder, Cone, Box, Cube,
                       Prism, Dot3D, Line3D, Arrow3D, ThreeDVMobject (+ caps)
    polyhedra.ts       Polyhedron, Tetrahedron, Octahedron, Icosahedron, Dodecahedron, ConvexHull3D
    value_tracker.ts   ValueTracker, DecimalNumber, Integer, alwaysRedraw
    complex_value_tracker.ts  ComplexValueTracker
    text/Text.ts       Text/MarkupText (Canvas glyphs, .chars, t2c) + RasterText
    text/paragraph.ts  Paragraph
    text/code.ts       Code (syntax-highlighted listings)
    text/variable.ts   Variable (label = tracked DecimalNumber)
    text/tex_extras.ts Tex text-mode helpers (BulletedList, Title)
    text/text_list.ts  TextList — bulleted/numbered lists w/ nesting, plain-Text counterpart to BulletedList
    vectorized_text.ts VText — real glyph outlines as Béziers (opentype.js)
    mathtex.ts         MathTex / Tex / SingleStringMathTex — LaTeX via MathJax → Bézier glyphs (token/part model)
    svg_path.ts        SVG path `d` → cubic-Bézier subpaths (powers MathTex/VText)
    svg_mobject.ts     SVGMobject — load an .svg → animatable VMobjects
    image_mobject.ts   ImageMobject — a raster bitmap in the scene
  scene/
    Scene.ts           play()/wait(), fixed-fps frame emission, sections (nextSection)
    three_d.ts         ThreeDScene, ThreeDCamera (projection), ThreeDAxes
    moving_camera_scene.ts  MovingCameraScene, ScreenRectangle, FullScreenRectangle
    zoomed_scene.ts    ZoomedScene
    vector_space_scene.ts   VectorScene, LinearTransformationScene
  camera/
    multi_camera.ts    MultiCamera
    mapping_camera.ts  MappingCamera
  animation/
    Animation.ts       Animation base, Transform, Create, Write, Fade*, ApplyMethod, MoveTo, …
    composition.ts     AnimationGroup, LaggedStart, LaggedStartMap, Succession, the .animate builder
    extra.ts           GrowFrom*, SpinInFromNothing, Indicate, Flash, Wiggle, Circumscribe, FocusOn, …
    creation_extra.ts  DrawBorderThenFill, Unwrite, TypeWithCursor, SpiralIn, letter/word reveals
    transform_extra.ts TransformFromCopy, MoveToTarget, Restore, ApplyMatrix, ApplyComplexFunction, …
    transform_matching.ts  TransformMatchingShapes, TransformMatchingTex, TransformMatchingStrings
    movement.ts        Homotopy, SmoothedVectorizedHomotopy, ComplexHomotopy, PhaseFlow
    indication_extra.ts ShowPassingFlash, ApplyWave, Blink
    changing.ts        AnimatedBoundary, TracedPath
    numbers.ts         ChangingDecimal, ChangeDecimalToValue
    specialized.ts     Broadcast, ChangeSpeed
    rate_functions.ts  all 58 rate curves (45 registered by name)
  renderer/
    CanvasRenderer.ts  isomorphic: draws mobjects to any 2D context (+ 3D z-buffer path)
    zbuffer.ts         software rasterizer w/ per-pixel depth buffer (3D)
    geometry_util.ts   mobject tree → GPU-ready vertex buffers (shared by ThreeRenderer)
    ThreeRenderer.ts   WebGL renderer (Three.js) — GPU depth buffer, MSAA
    fonts-node.ts      auto-registers system fonts (@napi-rs/canvas + opentype)
  plugins/
    registry.ts        the shared Registry + use()
    builtins.ts        registers all built-in mobjects/animations/rate-funcs/colors/scenes
    manifest.ts        loadManifest() — portable JSON manifest → registry
    expr.ts            safe recursive-descent expression evaluator (no eval)
  wasm.ts              loader for the shared Rust→WASM math core
  node.ts              Node backend: @napi-rs/canvas → ffmpeg (+ caching, sections)
  browser.ts           Browser backend (Canvas-2D): live play() + record() → WebM
  browser-three.ts     Browser backend (WebGL/Three.js): GPU play() + record()
  index.ts             isomorphic entry point (registers built-ins on import)

packages/
  plugin-spec/         portable manifest JSON Schema + expression grammar (the shared spec)
  manim-portable-plugins/  Python adapter: load the same manifest into Python manim
  manim-wasm/          Rust source (lib.rs) + compiled manim_core.wasm + Python (wasmtime) loader
```

Deeper module map, rendering pipeline, and registry mechanics:
[docs/architecture.md](docs/architecture.md).

## API parity with manim

| Area | manim | ecmanim | Notes |
|------|-------|----------|-------|
| Scene | `class S(Scene): def construct` | `class S extends Scene { async construct() }` | `await this.play(...)`, `await this.wait(t)` |
| Play | `self.play(a, b, run_time=2, rate_func=linear, lag_ratio=0.2)` | `await this.play(a, b, { runTime: 2, rateFunc: linear, lagRatio: 0.2 })` | parallel by default; the options are set on every animation given, in place of its own, and a group gets them as a whole, as in CE (its timing keeps its own `lagRatio`). `lagRatio` staggers the submobjects of one animation, each eased by itself, as in CE: for `.animate`, `Transform`, `Create`, `Write`, the fades, `Rotate`, `Indicate`, `Homotopy`, `ShowPassingFlash` and others; `play()` warns where it has no effect (`Rotating`, `Wiggle`, `SpiralIn`, `FadeTransform`). CE's other keywords are not taken |
| `.animate` | `mob.animate.shift(RIGHT)`, `mob.animate(run_time=2).shift(RIGHT)` | `mob.animate.shift([1,0,0])`, `mob.animate({ runTime: 2 }).shift([1,0,0])` | chainable proxy; options go first and only once (else it throws, as in CE); also `mob.animate(m => m.scale(2))` (0.14.0, #116) |
| Geometry | Circle, Square, Line, Polygon, … | ✅ same | Arc Circle Dot Ellipse Annulus Line Arrow DashedLine Polygon RegularPolygon Triangle Rectangle Square; `Line` takes `buff`/`pathArc`; tips on any line or arc with `addTip`; `DashedLine` counts its dashes from `dashLength` (0.05); arrow tips default to CE's 0.35 (clamped to 0.25 × shaft length) |
| Tips / arcs | ArrowTip, ArcBetweenPoints, CurvedArrow, Sector, Angle | ✅ same | tips.ts, arcs.ts — Sector/AnnularSector/Angle/RightAngle |
| Polygrams | Polygram, RegularPolygram, Star, RoundedRectangle | ✅ same | polygram.ts |
| Boolean ops | Union, Difference, Intersection, Exclusion | ✅ same | via `polygon-clipping`; smooth outlines; `{ curves: false }` for polygons |
| Layout / style | `arrange`, `next_to(aligned_edge=…)`, `set_fill(family=True)` | ✅ same (0.14.0) | `arrange` recenters; `nextTo` takes `alignedEdge`/`coorMask`; style setters recurse into the family; `add(self)` throws (#115); `setFill(c)`/`setStroke(c)` keep the current opacity, so `new Circle().setFill(RED)` stays unfilled — pass `setFill(RED, 1)` (#123) |
| Matrix | Matrix, IntegerMatrix, DecimalMatrix | ✅ same | brackets, entries, `get_rows/get_columns` |
| Table | Table, MathTable, MobjectTable | ✅ same | row/col labels, lines, highlights |
| Brace | Brace, BraceLabel, BraceBetweenPoints, BraceText, ArcBrace | ✅ same, + LineBrace | CE's filled glyph; `glyph: "stroke"` for a plain curly line |
| Graphs | Graph, DiGraph | ✅ same | vertices/edges + layouts |
| Text (raster) | Text | ✅ `Text` / `RasterText` | fast Canvas text, typewriter reveal for Write/Create, `.chars`, `t2c` |
| Text (vector) | Text (Pango glyph paths) | ✅ `VText` | **real glyph outlines as Béziers** (opentype.js) — Write traces, Transform morphs |
| Markup | MarkupText | ✅ `MarkupText` | inline color/style spans |
| LaTeX | `MathTex`, `Tex` (shells out to LaTeX) | ✅ `MathTex`, `Tex`, `SingleStringMathTex` | **MathJax → SVG → Béziers, no LaTeX binary**; token/part model, text-mode `Tex` |
| Code / prose | Code, Paragraph, Title, Variable | ✅ same | syntax-highlighted `Code`, `Paragraph`, `Title`, tracked `Variable` (a string label is TeX, as in CE: `"\\text{two words}"` for words; a `Text` works too) |
| Lists | `BulletedList` (Tex only) | ✅ `BulletedList` + `TextList` | `TextList` is the plain-`Text` counterpart, with nested sub-lists and depth-aware markers |
| Coordinates | Axes, NumberPlane, NumberLine, `plot` | ✅ same | `axes.c2p(x,y)`, `axes.plot(fn)`; CE defaults (Axes 12 x 6 over +-7 / +-4 with tips, NumberPlane +-frame radius), `addCoordinates(xLabels, yLabels)` incl. `{value: label}` |
| Axes helpers | area, Riemann rects, secant/tangent, labels | ✅ same | `get_area`, Riemann rectangles, secant/tangent lines, axis labels |
| Planes | PolarPlane, ComplexPlane, LogBase | ✅ same | polar/complex planes, log-scaled axes |
| Function plots | ParametricFunction, FunctionGraph, ImplicitFunction | ✅ same | functions.ts |
| Charts | BarChart, SampleSpace | ✅ same | probability.ts |
| Vector fields | VectorField, ArrowVectorField, StreamLines | ✅ same | vector_field.ts; `StreamLines.create()` / `startAnimation()` / `endAnimation()` (seeded, seek-safe) |
| 3D | ThreeDScene, ThreeDAxes, move_camera | ✅ same | projection camera (φ/θ + perspective), `moveCamera`, ambient rotation, gamma/light, fixed-in-frame |
| 3D solids | Sphere, Torus, Cylinder, Cone, Cube, Box, Prism | ✅ same | + caps, Dot3D, Line3D, Arrow3D, ThreeDVMobject, SurfaceMesh, Disk3D, Square3D, VGroup3D, VCube, VPrism, Prismify |
| Polyhedra | Tetrahedron, Octahedron, Icosahedron, Dodecahedron | ✅ same | + Polyhedron, ConvexHull3D |
| Surfaces | Surface, checkerboard, shading | ✅ `Surface`/`ParametricSurface` | quad-mesh faces, **smooth (Gouraud) or flat shading**, checkerboard/`colorFunc`, **per-pixel z-buffer** |
| Creation | Create, Write, Uncreate, DrawBorderThenFill | ✅ same | CE defaults: `Create` `lagRatio 1`; `Write` length-based `runTime`/`lagRatio`, border-then-fill look, `reverse`. + Unwrite, SpiralIn, letter/word/typewriter reveals |
| Transform | Transform, ReplacementTransform | ✅ same | automatic Bézier point-count alignment |
| Transform (matching) | TransformMatchingShapes, TransformMatchingTex | ✅ same | transform_matching.ts |
| Transform (extra) | MoveToTarget, Restore, ApplyMatrix, ApplyComplexFunction, … | ✅ same | transform_extra.ts |
| Fading | FadeIn, FadeOut (+shift/scale), FadeTransform | ✅ same | |
| Growth | GrowFromCenter/Point/Edge, SpinInFromNothing, ShrinkToCenter | ✅ same | |
| Motion | MoveAlongPath, Rotate, Rotating, ApplyMethod, Homotopy, PhaseFlow | ✅ same | movement.ts |
| Emphasis | Indicate, Flash, Wiggle, Circumscribe, FocusOn, ApplyWave, Blink | ✅ same | |
| Groups | AnimationGroup, LaggedStart, LaggedStartMap, Succession | ✅ same | `lagRatio` timing matches manim |
| Changing | AnimatedBoundary, TracedPath | ✅ same | |
| Trackers | ValueTracker, DecimalNumber, Integer, ComplexValueTracker, always_redraw | ✅ same | `alwaysRedraw`; numbers are glyph outlines; `RasterDecimalNumber` / `RasterInteger` are canvas text (see below) |
| Updaters | `mob.add_updater(fn)` | `mob.addUpdater((mob, dt) => …)` | run each frame during play/wait |
| Rate funcs | smooth, rush_into, there_and_back, … (58) | ✅ camelCase (58 exported, 45 registered) | `smooth`, `rushInto`, `thereAndBack`, …; `thereAndBackWithPause` and `runningStart` use CE's formulas |
| Colors | WHITE, BLUE, RED, … | ✅ same names + ~2200 palette | X11/XKCD/SVG/BS381/AS2700/DVIPS namespaces + `Color.lerp`, hex parsing |
| Images | `ImageMobject` | ✅ `ImageMobject` | positioned, scaled, faded |
| SVG files | `SVGMobject` | ✅ `SVGMobject` | parses paths/shapes/groups/transforms → animatable VMobjects |
| Sound | `self.add_sound(file, time)` | ✅ `scene.addSound(file, {timeOffset, gain})` | Node muxes via ffmpeg; browser plays live |
| Cameras | MovingCamera, MultiCamera, MappingCamera | ✅ MovingCameraScene, ZoomedScene, MultiCamera, MappingCamera | |
| Vector scenes | VectorScene, LinearTransformationScene | ✅ same | vector_space_scene.ts |
| Sections | `self.next_section(...)` | ✅ `scene.nextSection(...)` | `--save_sections` writes per-section videos + JSON index |
| Config / caching | `manim.cfg`, partial-movie cache | ✅ `manim.config.{js,json}`, partial-movie cache | layered config, content-hash partials, `--disable_caching`/`--flush_cache` |
| Render targets | `-ql/-qm/-qh`, mp4/gif/png | ✅ quality presets, mp4/webm/gif/mov/png | **+ browser (Canvas live + WebM), + WebGL (Three.js) GPU backend** |
| Renderers | Cairo (2D) / OpenGL (GL) | ✅ Canvas-2D (CPU, Node+browser, z-buffer for 3D) + Three.js (WebGL, browser) | same Scene/mobjects drive both |
| Seek / timeline | — (renders front to back only) | ✅ `createFrameSeeker`, `renderFrameAt`, `play(…, { at: "beat:4" })`, `render({ timeline: true })`, `MediaLayer` | ecmanim-only: any frame without playing the scene, marker-anchored play(), validated timeline JSON (schema in `packages/timeline-schema`), generated clips as timed layers; see [docs/timeline.md](docs/timeline.md) |
| Plugins | `manim.plugins` entry points | ✅ `use()` + portable JSON manifest + WASM core | manifest loads in ecmanim *and* Python manim; WASM callable from both |

### Honest divergences

- **Measurement (epic #200) is not complete.** `measureText` covers `Text` / `MarkupText` / `RasterText`,
  `Paragraph`, `Code` and `MathTex` (outline ink only), is compared against browser-painted pixels for text only (not MathTex or 3D cameras), and raster
  fallback text reports estimates as provisional. `inspectFrame` implements `cut`, `off-screen`,
  `text-overlap`, `small-text`, `crossing` and `covered`. See
  [docs/measurement.md](docs/measurement.md).
- **`Write` is `Create`-based, not `DrawBorderThenFill`-based.** It reproduces CE's border-then-fill
  look and length-based defaults, but `Write` still extends `Create` (so `instanceof Create` holds),
  and raster `Text` reveals as a typewriter rather than tracing glyph outlines.
- **`play()` adds what it animates, in a `Succession` at its turn.** A mobject that is not in the scene
  comes in when `play()` begins, as in CE. In a `Succession` it comes in when its own animation begins,
  as with separate `play()` calls; CE adds all of them at the start.
- **`scene.remove()` also takes out the members of a group, and a part out of its group.** The rest of the
  group stays in its place, as in CE, also after a `FadeOut` of a part. Three things differ from CE:
  a shape with an outline of its own stays when something that was added to it is removed (CE takes the shape
  out too), and the part is back in it when it is added again; a group that is added again is whole and in
  its old place; and `scene.remove(new VGroup(a, b))` takes out `a` and `b` when they are in the scene on
  their own, where CE leaves them.
- **Arrow tips are flat in the XY plane.** `Arrow` and `DoubleArrow` match CE's `buff`, tip sizes and
  shafts that stop at the tip's base, but an `Arrow` that leaves the XY plane keeps its shaft running to
  the tip's point (use `Arrow3D` there). `CurvedArrow` shafts also still run to the point.
- **`StreamLines` is not a line-for-line port.** The `create` / `startAnimation` / `endAnimation`
  animations follow CE, but random choices (shuffle order, flow start offsets) use a seeded
  generator so renders are repeatable, `endAnimation` is closed-form in its progress instead of
  accumulating a fixed `1 / frame_rate`, and by default the lines themselves are integrated with
  RK4 over `xRange`/`yRange` rather than CE's Euler steps over the frame. `integrator: "euler"`
  builds the lines CE's way (same start points and anchors); the lines are still coloured by the
  average field strength along each line, not by CE's background image.
- **3D surfaces have fewer faces by default.** `Sphere` is 36 x 18 (CE: 24 x 12 with Cairo, 101 x 51
  with OpenGL) and `Cylinder` 8 x 36 (CE: 24 x 24). u and v mean the same as in CE; pass `resolution`
  for CE's faces.
- **Graph layouts `"planar"` and `"shell"` are aliases.** `"planar"` is the spring layout (no
  planar embedding is computed, so edges can cross) and `"shell"` without
  `layout_config.nlist` is the circular layout. `"shell"` with `nlist` is the real multi-ring
  layout. See [docs/manim-helpers.md](docs/manim-helpers.md#graph-layouts).
- **`ShaderMobject` is not drawn yet.** It holds the shader source, uniforms and rectangle, but
  no renderer draws it: Canvas and SVG never will (it needs a GPU) and the Three.js quad is not
  built. Each renderer warns once. See [docs/renderers.md](docs/renderers.md#shadermobject).
- **`DotCloud` is not drawn by the Three.js renderer yet** (it warns once), and in a 3D scene the
  Canvas renderer draws it over surfaces rather than depth-testing it. See
  [docs/manim-helpers.md](docs/manim-helpers.md#dotcloud).
- **`TexTemplate` reaches MathJax as macro definitions only.** Packages, fonts and the document
  class in it have no effect on `MathTex`. See [docs/manim-helpers.md](docs/manim-helpers.md#textemplate).
- **`copy()` drops updaters** (CE copies them). `copy({ keepUpdaters: true })` keeps them; the
  updater functions are shared with the original, not cloned.
- **`DecimalNumber.setValue()` drops `scale()` and `rotate()`.** CE and ManimGL keep them; here the
  number is laid out at `fontSize` again. Assign `fontSize` to resize it. Its digits are glyph
  outlines from the default or a registered font: `weight`, `slant` and system font names only work
  on `RasterDecimalNumber`.
- **`MathTex` / `VText` in the browser need a font/bundler.** They expect MathJax
  and an opentype font to be available (via a bundler, import-map, or
  `setDefaultFont`). The Node path auto-initializes both.
- **No true LaTeX binary.** `MathTex`/`Tex` render via **MathJax → SVG → Béziers**,
  not a real LaTeX/dvipng toolchain, so exotic LaTeX packages are out of scope.
- **Unicode super/subscripts are converted to TeX.** MathJax has no glyphs for `a²`/`x₁`,
  so `MathTex`/`Tex` rewrite them to `^{…}`/`_{…}` (runs merged) before rendering; in `Tex`
  text mode a run like `m²` becomes a real math script. Plain TeX input is untouched.
- **3D is CPU-projection, not GPU-lit.** The default renderer is a software
  projection camera with a per-pixel z-buffer and Gouraud/flat shading — there is
  no per-pixel Phong lighting model. The optional Three.js backend adds GPU depth
  and MSAA but the same shading approximation.
- **`ImageMobject` in 3D** is drawn at its projected bounding box in the CPU
  renderer (not perspective-warped); the WebGL backend places it as a true 3D quad.
- **Seeking still runs `construct()` once.** `createFrameSeeker()` / `renderFrameAt()` record
  the scene without rasterizing and then draw the requested frame (byte-identical to a full
  render), but they can't start imperative scene code mid-way, the seeker keeps a copy of
  each kept frame's mobjects in memory, and a seeked frame only matches when `construct()`
  draws the same thing on every run: seeded generators and `loadMermaid()` repeat, but
  `Math.random()` / `Date.now()` in scene code can't be replayed.
- **The timeline JSON is fitted from drawn frames and is opt-in.** `render({ timeline: true })`
  records transforms, colour, opacity, stroke reveal and media source time per top-level
  mobject; shape morphs and 3D camera motion aren't tracks yet. With `-n` it covers only
  the rendered range; with `--workers` it costs one extra drawing-free run. See
  [docs/timeline.md](docs/timeline.md).
- **Python side of manifest/WASM needs its own runtimes.** Loading a manifest into
  Python manim requires `manim` installed (`manim-portable-plugins[manim]`), and
  calling the WASM core from Python requires `wasmtime`.

## Testing

```bash
npm test    # node --test — math, mobjects, animations, 3D/z-buffer, plugins, manifest,
            # CLI/config, Studio/Player, measurement, integration + headless renders
```

Two tiers of visual-regression ("golden-frame") tests guard against "it still
runs but looks wrong" regressions, which `npm test`'s functional coverage
can't catch on its own:

```bash
npm test                       # includes test/golden/ -- 6 synthetic vector-only scenes, tight tolerance
npm run test:golden-parity     # test/golden/parity/ -- 36 real campaign demos, looser (font-aware) tolerance
```

See [test/golden/parity/README.md](test/golden/parity/README.md) for what's
covered and how to regenerate goldens after an intentional visual change.

Property tests (`test/property-*.test.ts`, run by `npm test`) use
[fast-check](https://fast-check.dev) with the shared generators in
`test/_strategies.ts`. The seed is fixed, so a run is the same everywhere; a
failure prints the seed and a shrunk counterexample. `FC_SEED=123 npm test` tries
other inputs and `FC_NUM_RUNS=5000` runs more of them.

```bash
npm run test:coverage          # the same suite with Node's built-in coverage table (printed, not published)
```

### What the tests need

`npm install` does not provide any of these. CI (`.github/workflows/ci.yml`)
runs on `ubuntu-latest` with Node 26 and installs `ffmpeg` before `npm ci`.

| Need | Required? | Used by | When missing |
|------|-----------|---------|--------------|
| Node 26 or newer, and npm | required | everything (`engines.node`); the `.ts` sources run directly | — |
| `ffmpeg` and `ffprobe` on `PATH` | required for `npm test` | every render-to-file test | some files skip (`video-node.test.ts`, `ffmpeg-single-stream-crash.test.ts`), but `raw-rgba.test.ts`, `hold-render.test.ts`, `media.test.ts` and `render-config-cache.test.ts` call them directly and fail with `spawnSync ffmpeg ENOENT` |
| `git`, `ps`, `mkfifo` | required for `npm test` | `docs.test.ts` and `measure-compare-fixtures.test.ts` (`git`), `raw-rgba.test.ts` and `ffmpeg-single-stream-crash.test.ts` (`ps`), `mcp/render-image.test.ts` (`mkfifo`) | the `ps` and `mkfifo` tests fail with `ENOENT`; the changelog-hash check skips in a shallow clone |
| A sans-serif `.ttf` or `.otf` font | optional | vector text (`Text`, `VText`, `MathTex`). Found with `fc-match` (fontconfig) when it is installed, otherwise by scanning the system font directories for DejaVu Sans, Liberation Sans, Noto Sans or Arial (`src/renderer/fonts-node.ts`) | `text-whitespace-box.test.ts` and `measure-text-metrics.test.ts` skip with "no vector font available" |
| `DejaVuSans.ttf` | optional | the recorded numbers in `measure-compare-fixtures.test.ts`. CI's demo and browser jobs install `fonts-dejavu-core` | those tests skip; point `ECMANIM_PINNED_FONT` at the file when it is installed where the scan does not look |
| Chromium | optional | `measure-browser.test.ts`, `measure-compare-browser.test.ts`, `player-canvas-size-browser.test.ts` and `studio-corrections-browser.test.ts`. Install with `npx playwright-core install chromium`, or set `ECMANIM_CHROME` to an existing binary | they skip with the reason printed; `ECMANIM_REQUIRE_BROWSER=1` (CI's `browser-measure` job) makes that a failure |

On NixOS the nixpkgs attributes are `ffmpeg git procps coreutils fontconfig dejavu_fonts chromium`.

The programs the library itself calls at run time (TTS, TeX, Chrome for
`renderGL`) are listed in [docs/external-tools.md](docs/external-tools.md).

## Building

```bash
npm run type-check   # tsc --noEmit (strict-ish; see tsconfig.json)
npm run build        # tsc → dist/ (JS + .d.ts + sourcemaps) for publish/bundlers
```

Node 26 or newer runs the `.ts` sources directly (type-stripping), so no build is needed
for local development, the CLI, or the examples — `dist/` exists for publishing
and browser bundlers via the package `exports` map, which has 14 entry points: `.`, `./node`,
`./service`, `./browser`, `./browser-three`, `./encoders`, `./measure`,
`./authoring`, `./studio`, `./skeletal`, `./earth`, `./physics/rapier2d`,
`./physics/rapier3d` and `./mcp` (see the [Backends and entry points](#backends) table).

## License

MIT
