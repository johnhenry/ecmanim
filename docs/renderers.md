---
title: "Renderers"
description: "The render targets sharing one scene graph: CPU Canvas-2D (the deterministic default), SVG/vector output, browser WebGL via Three.js, and opt-in headless GPU rendering through a CDP Chrome."
---

# Renderers

ecmanim's scene graph is backend-agnostic: every renderer consumes the same
`mobjects[]` tree that `Scene` produces. The default is a CPU Canvas-2D
rasterizer, and two alternate targets share the same scenes.

| Renderer | Where | Output | Deterministic | Needs |
|----------|-------|--------|:-------------:|-------|
| **Canvas-2D** (default) | Node + browser | raster (mp4/webm/gif/mov/png) | ✅ | `@napi-rs/canvas`, `ffmpeg` (Node) |
| **SVG / vector** | Node + browser | `.svg` frame(s) | ✅ | nothing |
| **Three.js / WebGL** | browser | live `<canvas>` + WebM | ❌ (GPU) | a WebGL2 context |
| **Headless GPU** (`renderGL`) | Node | mp4/webm/mov | ❌ (GPU) | a CDP-accessible Chrome |

The CPU Canvas-2D backend stays the default because its determinism is what
makes the content-hash partial-movie cache and reproducible CI snapshots sound.
The two alternate renderers below are opt-in.

## The `SceneRenderer` interface

Each backend class also exposes an additive `renderFrame(mobjects)` method
satisfying one shared shape (`{ renderFrame(mobjects): void | string }`),
purely delegating to that class's existing named method
(`CanvasRenderer.renderScene`/`ThreeRenderer.render`/
`SVGRenderer.renderToString`, all unchanged and still the primary API):

```js
import { CanvasRenderer, SVGRenderer } from "@johnhenry/ecmanim";

function drawWith(renderer, mobjects) {
  renderer.renderFrame(mobjects); // works the same across all three backends
}
```

## Node video frame transport

The Canvas-2D Node renderer sends raw, straight-alpha RGBA frames to ffmpeg
(`rawvideo`, `rgba`, explicit dimensions and frame rate), avoiding a PNG
compression/decompression round trip for every video frame. This applies to
`render()` and `renderParallel()`, including partial-movie cache misses.
Readback uses `getImageData()` because native canvas storage is premultiplied;
passing that storage directly would darken translucent colors.
Before readback, the zero-copy `canvas.data()` call flushes the native canvas's
deferred recordings so old composite-layer snapshots do not accumulate.
`getImageData()` alone does not perform that consolidation in
[`@napi-rs/canvas` 0.1.100](https://github.com/Brooooooklyn/canvas/blob/v0.1.100/src/ctx.rs#L131).

Each renderer/worker streams one active segment with backpressure, rather than
retaining raw frames for the whole scene. A frame takes `width × height × 4`
bytes before encoding. Temporary partials become visible in the cache only
after ffmpeg succeeds; failures terminate the encoder and remove its temporary
file. Existing PNG-fed partial movies are still reusable. Codec/quality
defaults, PNG stills/sequences, and the browser export paths are unchanged.
This does not deduplicate still frames (#168) or add encoder presets (#169).

The design follows ManimGX's direct pixel-to-video pipeline and bounded encoder
queue: [`film.py`, `_send`](https://github.com/academa-labs/manimgx/blob/1eb91c0000f45916cff6563c22a4ebc3b32773ba/src/manimgx/rendering/film.py#L486)
and [`encode.rs`, `Worker`](https://github.com/academa-labs/manimgx/blob/1eb91c0000f45916cff6563c22a4ebc3b32773ba/rust/engine/src/encode.rs#L39)
(MIT, source pinned by #167). ManimGX sends NV12 macroblocks directly to x264;
ecmanim independently implements RGBA transport through its existing ffmpeg
process. No ManimGX implementation code is copied.

Run `node test/raw-rgba.bench.ts [output-dir]` on the old and new revisions to
compare median render times for the same 180-frame, 1280×720, 30 fps scene.
The script warms the backend first, runs three trials for both single-stream
and cold-cache rendering, and reports elapsed time and process peak RSS. Use a
fresh output directory on each run so cached partials cannot skew the result.

## Static-subtree render caching (Canvas-2D)

`mobject.cacheStatic()` opts a mobject into `CanvasRenderer`'s per-mobject
render cache: on an unchanged frame (a content-based fingerprint of its
geometry/style, *and* the camera state), the renderer blits a small cached
offscreen bitmap instead of re-walking the bezier path.

```js
const grid = buildBackgroundGrid(); // many unchanging line segments
grid.cacheStatic();
scene.add(grid);
```

Screen-space, MVP-scoped: invalidated on *any* camera-state change
(`frameCenter`/`frameWidth`/`frameHeight`/`zoom`), so it mainly helps
static-camera scenes with many unchanging elements (dense axis labels,
background grids) — not scenes with continuous camera motion, where it
invalidates every cached mobject each frame anyway. Requires a synchronous
offscreen-canvas backend (`OffscreenCanvas`, or a detached `<canvas>` in a
DOM environment); gracefully no-ops under headless Node (where only an async
`@napi-rs/canvas` import is available) — calling `cacheStatic()` there is
harmless, it just draws directly every frame like normal.

## WebGL raster-text batching (Three.js)

`ThreeRenderer` automatically batches every raster `Text` mobject present in
a frame into ONE shared texture atlas + ONE merged quad mesh (via
`src/renderer/text_atlas.ts`'s `buildTextAtlas()`), instead of one
`THREE.Sprite` (own `CanvasTexture`) per mobject — converting N draw calls
into 1 for scenes with many small text labels. This needs no opt-in and no
API change; it's automatic whenever the camera is 2D-orthographic (where a
flat quad looks identical to a billboarded sprite). A genuine 3D/perspective
camera keeps the original per-mobject sprite path, since real billboarding
needs each label to actually face the viewer.

---

## SVG / vector output

A second render backend that walks the same tree the CanvasRenderer walks and
emits an SVG document per frame instead of drawing to a canvas. VMobjects become
`<path>` elements (cubic Béziers, `M`/`C`), styled with the mobject's
fill/stroke; raster `Text` becomes `<text>`; `ImageMobject` becomes `<image>`.
Projection goes through the exact same `camera.toPixel`, so the geometry matches
the canvas output pixel-for-pixel — just resolution-independent, tiny, and
editable.

### Node (`format: "svg"`)

```js
import { render } from "@johnhenry/ecmanim/node";

// A single final frame -> one .svg
await render(MyScene, { output: "out.svg", format: "svg", saveLastFrame: true });

// The whole animation -> a numbered sequence: out_svg/frame_000000.svg, ...
await render(MyScene, { output: "out.svg", format: "svg" });
```

### Isomorphic (`SVGRenderer` / `mobjectsToSVG`)

Available from the core entry (works in Node and the browser):

```js
import { Camera, SVGRenderer, mobjectsToSVG } from "@johnhenry/ecmanim";

const camera = new Camera({ pixelWidth: 1920, pixelHeight: 1080 });
const svg = new SVGRenderer(camera, { precision: 2, background: "#0d1117" });
const doc = svg.renderToString(scene.mobjects); // a full <svg>…</svg> string

// or, one-shot with an implicit camera:
const doc2 = mobjectsToSVG(scene.mobjects, { pixelWidth: 800, pixelHeight: 450 });
```

Options: `precision` (coordinate decimal places, default 2) and `background`
(`null` = transparent, default).

### Limitations

- **3D is a vector approximation.** Points are still projected via
  `camera.toPixel` and drawn in painter's order, but there is no per-pixel
  z-buffer in vector mode (unlike the raster 3D path). Interpenetrating surfaces
  won't resolve correctly. It never throws on a 3D scene.
- **Raster assets stay raster.** `ImageMobject` is embedded as an `<image>` data
  URL when one is obtainable, otherwise a placeholder rect.
- To turn a `.svg` sequence into a video, rasterize it (e.g. `resvg`/`sharp`)
  and feed the PNGs to ffmpeg, or just use the default raster renderer.

---

## Parallel rendering from code (Node)

`renderParallel(sceneModulePath, sceneExportName, options)` in
`@johnhenry/ecmanim/node` is what the CLI's `--workers` runs: it finds the
scene's `play()` / `wait()` segments, shares them out between worker threads,
renders each worker's share to partial movie files and joins them. It takes the
scene as a module path plus an export name, not a class, because each worker
imports the module itself. It resolves to
`{ outPath, segments, workers, reused, sounds }`.

It takes the options of `render()`, and the video is the same: sounds and
voiceover, `saveSections`, `transparent`, `watermark`, `style` and
`aspectRatio` included. Sounds, sections and the watermark are added once, after
the segments are joined. What cannot be shared out is rendered without workers,
and `workers` in the result is then 1: `saveLastFrame`, `stillFrame` /
`stillTime`, `fromAnimationNumber` / `uptoAnimationNumber`, the formats `png`,
`svg`, `apng`, `zip` and `encoder: "js"`, a `camera` that is a `Camera` instance
rather than options, and a scene with fewer than two segments per worker.
A `gif` has no sound: a scene with sound gives a note.

Each worker runs the scene's module, not your script. Register plugins, custom
voices and the like in that module.

The three steps are exported too, for a scheduler of your own (other machines, a
job queue):

| Export | Signature | What it does |
|---|---|---|
| `discoverSegments` | `(sceneFactory, sceneInput, { fps, camera?, params? }) => Promise<SegmentRecord[]>` | Runs `construct()` without drawing anything and returns one record per segment: `{ index, kind, hash, startFrame, endFrame }`. `sceneFactory` is a function that returns a `Scene` subclass, a `Scene` instance or a construct function. Frame numbers are absolute, and `hash` is the segment's content hash (the partial-file cache key) |
| `partitionSegments` | `(records, workers) => number[][]` | Shares segment indices between `workers` buckets, balanced by frame count: longest segment first, each to the least loaded bucket. Every index appears once; the result is the same for the same input |
| `renderSegmentRange` | `(sceneModulePath, sceneExportName, assignedIndices, options) => Promise<{ encoded, reused }>` | Renders only the listed segments to their partial files, with the options `renderParallel` takes. A segment whose partial file is already in the cache is counted in `reused` and not rendered again |

```js
import { discoverSegments, partitionSegments, renderSegmentRange } from "@johnhenry/ecmanim/node";
import { MyScene } from "./scenes/my-scene.ts";

const records = await discoverSegments(() => MyScene, undefined, { fps: 30 });
const [mine] = partitionSegments(records, 4);                 // this machine's share
await renderSegmentRange("scenes/my-scene.ts", "MyScene", mine, { fps: 30, quality: "medium" });
```

`renderSegmentRange` writes partial files only. Joining them into the final
video is the part of `renderParallel` that is not exported.

---

## Headless GPU (`renderGL`, Node)

The GPU-quality alternative to the CPU renderer: it runs the existing
Three.js/WebGL backend (`ecmanim/browser-three`) inside a headless Chrome that
exposes WebGL2, then captures the video back to disk in Node. You get real
per-pixel lighting, MSAA, and GPU strokes — headless, with **no physical GPU**
(Chrome's ANGLE + Mesa llvmpipe is a software rasterizer).

This is *not* the Remotion "screenshot the DOM" model: ecmanim renders its own
mobjects via `ThreeRenderer` onto a canvas and reads that canvas back. The
browser is used only as a WebGL host.

### Usage

```js
import { renderGL } from "@johnhenry/ecmanim/node";

const res = await renderGL({
  sceneModule: "scenes/my-gl-scene.ts", // browser-importable ES module (runs in the page)
  sceneExport: "default",               // the Scene class export (default "default")
  root: process.cwd(),                  // dir served over http; must contain dist/browser-three.js
  cdpUrl: "http://localhost:9222",      // or env MANIM_CDP_URL
  output: "out.mp4",
  format: "mp4",                        // "webm" (native) | "mp4" | "mov" (transcoded via ffmpeg)
  quality: "medium",
  fps: 30,
  // capture: "webcodecs",              // frame-exact capture; see below
});
// -> { output, format, bytes, renderer: "gl" }
```

Because the scene executes in the browser page, it must be its own
**browser-importable module** that imports from
`"@johnhenry/ecmanim/browser-three"` or `"ecmanim/browser-three"` (the `renderGL`
harness maps both specifiers to the built `dist/browser-three.js`).
This mirrors how `renderParallel` takes a scene by module path rather than an
in-process class. Run `npm run build` first so `dist/browser-three.js` exists.

### Providing a CDP Chrome

`renderGL` connects to an existing Chrome over the DevTools Protocol (zero
dependencies — it uses Node's global `fetch`/`WebSocket`). Point it at any
`--remote-debugging-port` Chrome:

```bash
google-chrome --headless=new --remote-debugging-port=9222 \
  --use-gl=angle --use-angle=swiftshader-webgl --disable-gpu-sandbox
```

If no CDP endpoint is reachable, `renderGL` throws with an actionable message
(and the default CPU `render(...)` needs none). `probeCDP(cdpUrl)` is exported
from `ecmanim/node` for a graceful check.

`connectCDP(cdpUrl)`, also from `@johnhenry/ecmanim/node`, is the connection
`renderGL` itself uses, for driving that Chrome yourself. It opens a new
`about:blank` page and resolves to a session for it. It throws if the endpoint
is unreachable, so call `probeCDP` first when Chrome is optional.

```js
import { probeCDP, connectCDP } from "@johnhenry/ecmanim/node";

if (await probeCDP("http://localhost:9222")) {
  const page = await connectCDP("http://localhost:9222");
  await page.navigate("http://localhost:8080/harness.html");
  await page.waitForLoad();                                   // rejects after 30 s
  const r = await page.evaluate("document.title", { returnByValue: true });
  await page.send("Page.bringToFront");                       // any DevTools Protocol method
  await page.close();                                         // closes the page and the socket
}
```

### Transparent background

A `background` with an alpha below 1 (`"transparent"`, `"rgba(0, 0, 0, 0)"`,
`"#00000000"`) makes the canvas transparent in `play()`, `record()` and
`ThreeRenderer`. The webm of `record()` and the webm and mov of `renderGL()` keep
the alpha. `recordMp4()`, `renderGL()` to mp4 and `capture: "webcodecs"` have no
alpha channel to write and draw the colour of the background without it; `alpha: false`
does the same anywhere else.

The canvas holds premultiplied colours, and so does the texture that a `custom`
post-processing pass reads: hand its alpha on in `gl_FragColor.a`. The LUT and
output passes get the colours without the alpha multiplied in. The glitch pass
together with the output pass gives a picture that differs strongly from the one
on an opaque background.

### Determinism

GPU output varies by driver/rasterizer, so `renderGL` output is **not** fed into
the content-hash partial-movie cache. Use it for final high-fidelity renders;
keep the CPU renderer for cache-friendly, reproducible builds.

### Capture is real-time (wall-clock), not frame-clock

`record()` (in `ecmanim/browser-three`, and the CPU `ecmanim/browser` backend)
captures frames through `canvas.captureStream()` + `MediaRecorder`. That API
stamps every captured frame with the *real* wall-clock time it was pushed —
there is no way to hand it a synthetic per-frame duration. To get a WebM whose
embedded timestamps actually match the scene's intended `fps`, each frame is
throttled to its real target time (`start + frame * 1000 / fps`) before the
next one is captured, exactly like the live `play()` path.

The practical consequence: **`renderGL()` (and browser `record()`) take at
least as long in wall-clock time as the scene's total `runTime`.** A 1.4s
scene takes at least 1.4 real seconds to capture, no matter how fast the
GPU/rasterizer can draw each frame — the bottleneck is intentionally the
frame-pacing loop, not the renderer. If a *previous* build produced an output
video with an implausibly short duration and a nonsensical `avg_frame_rate`
(e.g. ffprobe reporting ~100+ fps instead of the requested `fps`), that was a
pacing bug (frames were pushed on every `requestAnimationFrame` tick with no
throttling, and rAF can fire far faster than the target fps under a
headless/software backend) — not an inherent limitation of live capture, and
not an ffmpeg/transcode issue. It has since been fixed; if you see it again,
check that `record()`'s frame handler still throttles to `fps` before
capturing the next frame.

A captured frame is read back and encoded in the background, so the recorder is
stopped only once every frame has been written. If some never come (the page was
not drawn), it stops a second after the last one.

A browser that cannot encode as fast as the page draws leaves frames out, for
example at 3840x2160 and 60 fps without a hardware encoder. The file keeps its
length; the picture stands still for the missing ones. Use a smaller size or
`fps`, or `recordMp4()`, which waits for the encoder.

### Frame-exact capture with WebCodecs (`capture: "webcodecs"`)

`renderGL({ ..., capture: "webcodecs" })` encodes each frame in the page with a
WebCodecs `VideoEncoder` instead of recording the canvas with `MediaRecorder`.
Every frame gets its own timestamp, `frame / fps`:

- the file has exactly one frame per scene frame, at exactly `fps`, however long
  a frame took to draw (a slow software-GL frame cannot be dropped or repeated);
- the capture is not paced to real time, so it takes as long as drawing and
  encoding take, which can be shorter or longer than the scene;
- for `format: "mp4"`, when the browser encodes H.264 the file it produced is
  written as it is, with no ffmpeg step.

```js
const res = await renderGL({
  sceneModule: "scenes/my-gl-scene.js", root: process.cwd(),
  output: "out.mp4", fps: 30, capture: "webcodecs",
});
// -> { output, format: "mp4", bytes, renderer: "gl", capture: "webcodecs", codec: "avc1.640028", transcoded: false }
```

| Requested `format` | Browser encoded H.264 | Browser encoded VP9 |
|---|---|---|
| `mp4` | written as is | re-encoded to H.264 by ffmpeg |
| `mov` | re-encoded to ProRes 4444 | re-encoded to ProRes 4444 |
| `webm` | re-encoded to VP9 | stream copied into WebM, no re-encode |

A re-encode keeps every frame and its timestamp. Which codec the browser
encodes depends on the build: Google Chrome has an H.264 encoder, while some
Chromium builds do not and fall back to VP9; `codec` and `transcoded` in the
result say what happened.

What it needs, and what it does not do:

- `root` must contain `node_modules/mp4-muxer` as well as `three` (the page
  imports it); `renderGL` says so before starting if it is missing.
- The video still travels from the page to Node as one base64 string, as on the
  default path, so a long 4K render holds the whole file in memory twice.
- No audio, as on the default path.
- The default stays `capture: "mediarecorder"`; nothing changes unless you pass
  the option.

The same encoder is available in a page as `recordMp4(Scene, options)` from
`@johnhenry/ecmanim/browser-three`. It returns a `Blob` whose type names the
codec, for example `video/mp4; codecs="avc1.640028"`.

## Fixed-in-frame and fixed-orientation mobjects

`ThreeDScene.addFixedInFrameMobjects()` / `mob.fixInFrame()` (a HUD or title that
ignores the 3D camera) and `addFixedOrientationMobjects()` / `mob.fixOrientation()`
(a label that follows a 3D point but always faces the screen) work under a 3D camera on both
renderers:

| | CanvasRenderer 3D (z-buffer) | ThreeRenderer |
|---|---|---|
| Fixed-in-frame | drawn last, flat, at its frame coordinates | the same |
| Fixed-orientation | drawn last, flat, around the point its centre projects to; a group as one, by its own centre | the same |
| Drawn on top of the scene | yes | yes (no depth test) |
| Text | canvas text | a sprite, in the browser only; no text without a `document` |
| `Mesh3D` | not drawn by this renderer | the flags are ignored; drawn as scene geometry |

Before this was added to `ThreeRenderer`, it drew such mobjects as ordinary
scene geometry, so a title orbited with the camera under `renderGL` and the
browser Three backend. With a 2D camera the flags do nothing on either renderer.

## Light, clip planes and the depth test

These methods act on a mobject and everything in it, and can be animated with `.animate`. The names are
ManimGL's, except `setMaterial()`.

```js
ball.setShading(0.3, 0.6, 0.4);          // reflectiveness, gloss, shadow
ball.setClipPlane([0, 0, 1], 0);         // keep what is above z = 0
graph.clipToBox(panel);                  // keep what is inside the edges of `panel`, also in 2D
axis.deactivateDepthTest();              // visible through what is in front of it
ball.setMaterial({ roughness: 0.2, metalness: 0.5 }); // with `lit: true` only
```

| | CanvasRenderer | ThreeRenderer | SVGRenderer |
|---|---|---|---|
| `setShading()`, 3D camera | fills, one color for each corner | the same colors, and `Mesh3D`. With `lit: true` the lights shade instead, and only `gloss` counts: it makes the surface less rough | not used |
| `setMaterial()` | not used | fills and `Mesh3D` with `lit: true`; otherwise a warning | not used |
| Clip planes, 2D camera | everything | everything | everything |
| Clip planes, 3D camera | fills and lines are cut. A dot of a `DotCloud` is kept or left out by its center, and text, images and particles as a whole | fills, lines, images, dots and `Mesh3D` are cut. Text is kept or left out as a whole | each shape and each dot is kept or left out as a whole, by its center |
| `deactivateDepthTest()`, 3D camera | drawn after everything with a depth | the same | not used |

- A surface without `setShading()` keeps the light of its own options (`lightDirection`, `shade`), as before.
- Shading is worked out at the corners of the faces. For a small bright spot, give the surface a higher `resolution`.
- Nothing has a closed end where it is cut: a cut ball is an open bowl.
- A plane belongs to the scene. It stays where it is when the mobject moves.

## Visual effects support matrix

Per-mobject effects (`mob.blur(4)`, `.glow()`, `.dropShadow()`,
`.colorAdjust()`, `.noise()` — see `src/core/effects.ts`) and camera-level
frame grading (`new Camera({ frameEffects: [...] })`, adding `vignette`)
render differently per backend:

| Effect | CanvasRenderer 2D | CanvasRenderer 3D | SVGRenderer | ThreeRenderer |
|---|---|---|---|---|
| blur (per-mobject) | ✅ offscreen + `ctx.filter` | overlay text/images and fixed-in-frame only¹ | ✅ `feGaussianBlur` | ❌² |
| glow | ✅ chained `drop-shadow()` filters³ | overlay/fixed only¹ | ✅ chained `feDropShadow` | ❌² (use bloom) |
| shadow | ✅ `drop-shadow()` filter³ | overlay/fixed only¹ | ✅ `feDropShadow` | ❌² |
| colorAdjust | ✅ `ctx.filter` | overlay/fixed only¹ | ✅ `feColorMatrix`/`feComponentTransfer` | ❌² (use LUT) |
| noise (per-mobject) | ✅ seeded tile, alpha-clipped | overlay/fixed only¹ | best-effort `feTurbulence`⁴ | ❌² (use film pass) |
| frameEffects grading | ✅ full-frame offscreen composite | ✅ post-blit composite | ✅ body-level `<g filter>` | ❌² (use post-processing) |
| vignette (frame) | ✅ radial gradient | ✅ | ✅ radial-gradient rect | ❌² |
| grain (frame noise) | ✅ tiled overlay | ✅ | best-effort⁴ | ❌² (use film pass) |

1. In a 3D scene, z-buffered solid geometry writes raw RGBA with no
   per-mobject compositing surface — effects on those mobjects are silently
   skipped (same convention as the Mesh3D skip). Frame-level grading covers
   the whole 3D frame instead.
2. ThreeRenderer ignores per-mobject effects entirely — its equivalents are
   the GPU post-processing pipeline (bloom / LUT color grading / film grain /
   custom shader passes; see the post-processing section). It DOES warn
   (once per mobject, via `console.warn`) when it encounters one of these
   effects or a `ParticleSystem`, so a WebGL export at least surfaces a
   signal instead of silently dropping the content — see `ThreeRenderer.
   _warnUnsupported()`.
3. Glow and drop shadow deliberately ride CSS `filter: drop-shadow(...)`
   rather than the `shadowBlur`/`shadowColor` context properties:
   `@napi-rs/canvas` (Skia) ignores the shadow properties on `drawImage`
   entirely, while filter `drop-shadow()` behaves identically in Skia and
   browsers.
4. SVG noise uses `feTurbulence`, whose fractal character differs from the
   canvas path's uniform seeded tile — visually similar, not byte-comparable.

Determinism: seeded noise (and every other effect) is a pure function of its
parameters, so the content-hash partial-movie render cache stays sound.
Prefer `frameEffects` for scene-wide looks — per-mobject effects cost one
offscreen composite per affected leaf per frame.

### ParticleSystem

`ParticleSystem` (`src/mobject/particles.ts`) is Canvas-2D-tier: the
CanvasRenderer rasterizes each live particle directly (`drawParticles`), in
2D scenes and as a 3D overlay. Every particle is a closed-form function of
(seed, index, time) — scrubbing, backward seeks, and the render cache all
work unmodified, and per-mobject effects compose with it (the offscreen
effects path draws particles too). SVGRenderer and ThreeRenderer skip
particle systems (same silent-skip convention as Mesh3D on the CPU tier), but
both now **warn once** (`console.warn`) per particle mobject -- once per
preset for `Aura`/`Explosion`/`Smoke`/`Beam`, not once per child layer -- so
an SVG or WebGL export never drops particles with no signal. See
[particles.md](particles.md) for presets, `turbulence`, `blendMode`,
`material` and the full renderer matrix.

### ShaderMobject

`ShaderMobject` is a rectangle that your own fragment shader fills. It needs a GPU, so only the
WebGL renderer draws it: `play()`, `record()` and `recordMp4()` of `browser-three`, and `renderGL()`.

```js
import { play, Scene, ShaderMobject, ValueTracker } from "@johnhenry/ecmanim/browser-three";

await play(async (scene) => {
  const zoom = new ValueTracker(1);
  scene.add(new ShaderMobject({
    width: 14.2, height: 8,
    uniforms: { zoom, center: [-0.745, 0.113] },
    fragmentShader: `
      uniform float zoom; uniform vec2 center;
      varying vec3 vPoint;
      void main() {
        vec2 c = center + vPoint.xy / (3.0 * zoom), z = vec2(0.0);
        float n = 0.0;
        for (int i = 0; i < 300; i++) {
          z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
          if (dot(z, z) > 16.0) break;
          n += 1.0;
        }
        gl_FragColor = vec4(n == 300.0 ? vec3(0.0) : 0.5 + 0.5 * cos(0.1 * n + vec3(3.0, 3.6, 4.2)), 1.0);
      }`,
  }));
  await scene.play(zoom.animate.setValue(200), { runTime: 5 });
}, { canvas });
```

The source can declare and use these, which are filled in:

| | |
|---|---|
| `uniform float uTime` | the time of the scene in seconds |
| `uniform vec2 uResolution` | the size of the picture in pixels |
| `varying vec2 vUv` | the place in the rectangle, 0 to 1 from the lower left |
| `varying vec3 vPoint` | the point of the scene |
| `uniform float uOpacity` | the opacity of the mobject. Without it, the opacity acts on `gl_FragColor` by itself, so `FadeIn` works. |

- A uniform is a number, a boolean, a flat array of numbers (2 to 4 for a vector, 9 or 16 for a
  matrix), a `ValueTracker`, or a function of the time. `quad.animate.setUniform("zoom", 5)` moves
  from number to number.
- With a `vertexShader` of your own, `vUv` and `vPoint` are yours to set.
- In a 2D scene a shader is over what came before it and under what comes after it, and `zIndex`
  counts. In a 3D scene the depth decides.
- Clip planes and `deactivateDepthTest()` work on it too. A `vertexShader` of your own gets the
  rectangle as it is after the cut.
- A mistake in the GLSL stops the scene with an error that names the line of your source.

| Renderer | What happens |
|---|---|
| ThreeRenderer | draws it |
| CanvasRenderer (2D and 3D) | draws nothing, warns once per mobject type |
| SVGRenderer | writes nothing, warns once per mobject type |

### Light mobjects

`AmbientLight`, `SunLight`, `PointLight`, `SpotLight` and `EnvironmentLight`
(`src/mobject/lights.ts`) light a scene on the Three.js backend when it is
created with `lit: true` (an option of `browser-three`'s `play()` / `record()`,
of `renderGL()` and of `ThreeRenderer`):

```js
import { play, Scene, Sphere, SunLight, AmbientLight } from "@johnhenry/ecmanim/browser-three";

const sun = new SunLight({ direction: [-1, 0, -1], color: "#ffe0b0", intensity: 2 });
await play(async (scene) => {
  scene.add(new AmbientLight({ intensity: 0.2 }), sun, new Sphere({ radius: 1 }));
  await scene.play(sun.animate.setIntensity(0.5));
}, { canvas, lit: true });
```

- When the scene holds at least one light, the lights **replace** the default
  pair (a directional light of intensity 1 and an ambient one of 0.35). With no
  light mobject the default pair is used, as before. `lit` itself is off by
  default: fills are unlit.
- A light is a mobject with no geometry (all extend `LightMobject`). `position` (and `lookAt` for
  `SunLight` and `SpotLight`) place it; `shift`, `moveTo`, `rotate`, `.animate`
  and updaters move it. Its `opacity` scales its intensity, so `FadeIn` and
  `FadeOut` work.
- Transform the light itself. Moving a `Group` moves its members' points, and a
  light has none, so a light inside a moved group stays where it is.
- `PointLight` and `SpotLight` take `distance` and `decay`; `SpotLight` also
  takes `angle` (the half-angle, radians) and `penumbra`. The values are passed
  to the Three.js light of the same kind.

#### Shadows

```js
const sun = new SunLight({ direction: [1, 0.5, -2], intensity: 3, castShadow: true });
```

- `castShadow: true` on a `SunLight`, `PointLight` or `SpotLight`: every filled shape and `Mesh3D` throws a
  shadow in this light and gets those of others. It is off by default.
- `shadowStrength`, 0 to 1, is how dark a shadow is; the default 1 keeps all of this light away. It can be
  animated. An `AmbientLight` beside it lights the shadows up.
- A shape that is half transparent throws half a shadow, so `FadeIn` works.
- `shadowMapSize` (2048) is the number of pixels the shadows of a light are made from. They are spread over
  the whole scene, so a very large floor makes the edges coarse. A `PointLight` draws the scene six more
  times for each frame, the others once.
- Lines, text, images and `ShaderMobject` throw no shadow, and nothing that is fixed in the frame does.

#### EnvironmentLight

A picture of everything around the scene. Metal and glossy surfaces mirror it, others get its light.

```js
import { EnvironmentLight, Sphere } from "@johnhenry/ecmanim/browser-three";

const image = await createImageBitmap(await (await fetch("room.jpg")).blob());
scene.add(new EnvironmentLight({ image, intensity: 1 }));
scene.add(new Sphere({ radius: 1, resolution: [48, 48] }).setMaterial({ metalness: 1, roughness: 0.1 }));
```

- The picture is twice as wide as high (equirectangular). `image` takes a loaded image, a canvas, an
  `ImageBitmap`, or a texture of Three.js. For an `.hdr` file, load it with the `HDRLoader` of Three.js
  and give its texture. No picture comes with ecmanim.
- The middle of the picture is where +x points, and its top is up. `rotation` (radians) turns it about the
  vertical axis. `rotation`, `intensity` and the opacity can be animated.
- It counts as a light: the default pair is not used beside it. The picture itself is not drawn, and it
  throws no shadows. A scene has one at a time.
- A surface mirrors by the directions of its faces. A flat face of a coarse ball mirrors one spot, so
  take a high `resolution`.

| Renderer | What a light does |
|---|---|
| ThreeRenderer, `lit: true` | lights the scene |
| ThreeRenderer, `lit` off | nothing, warns once per light |
| CanvasRenderer (2D and 3D) | nothing, warns once per light; 3D shading follows the camera's `lightSource` |
| SVGRenderer | nothing, no warning |

Without light mobjects a surface that faces the default light has its own colour, and one
that faces away about a quarter of it. The intensity of a light mobject is that of three: a
`SunLight` needs about 3 (π) for the full colour.

`lit` shades on top of the colours the geometry already has, and surfaces bake
their CPU shading into those colours, so a lit surface is darker on its far side
than its material alone would make it. Shadows, HDR environments, SSAO and AgX
tone mapping are tracked in
[#180](https://github.com/johnhenry/ecmanim/issues/180); per-mobject metallic and
roughness values in [#160](https://github.com/johnhenry/ecmanim/issues/160).

## GPU post-processing (ThreeRenderer)

The WebGL backend supports EffectComposer-based post-processing via
`src/renderer/three_post.ts`, configured with a `postProcessing` option on
`browser-three`'s `play()`/`record()` and Node's `renderGL()`:

```ts
postProcessing: {
  bloom:  { strength: 1.2, radius: 0.5, threshold: 0.3 },  // UnrealBloomPass
  film:   { intensity: 0.25, grayscale: false },            // animated grain
  glitch: { goWild: false },
  lut:    { url: "/luts/teal-orange.cube", intensity: 1 },  // color grading
  smaa:   true,
  output: false,   // OutputPass (sRGB + tone mapping) -- OPT-IN, see below
  custom: [{ fragmentShader: MY_GLSL }],                    // user shader passes
}
```

**User shader contract**: each `custom` entry is a fullscreen pass. Sample
`tDiffuse` (the composed frame so far, a `sampler2D` + `varying vec2 vUv`);
`uTime` (seconds) and `uResolution` (vec2, pixels) are auto-provided when the
GLSL source references them. Extra uniforms use three's `{ value }`
convention. See `examples/post-processing.ts` for a working scanline pass.

**Color-space note**: ecmanim disables `THREE.ColorManagement` and draws to the
canvas without a conversion to sRGB, so a color looks the same as in the CPU
renderer, with post-processing and without. (Up to 0.28 it was lighter without:
`#58C4DD` came out as `#9FE3EF`. For that picture set
`threeRenderer.renderer.outputColorSpace = THREE.SRGBColorSpace`, or pass
`postProcessing: { output: true }`.) three's `OutputPass` applies sRGB conversion + tone
mapping, which would break that parity -- it is therefore opt-in
(`output: true`) rather than appended automatically. Bloom's `threshold`
consequently applies to the raw 0..1 channel values you set on mobjects.

**Via `renderGL`**: the config is JSON-serialized into the headless-Chrome
harness, so it must stay serializable -- use `lut.url` (not `lut.texture`)
and plain-value custom uniforms on that path.

**Async contract**: composer passes are dynamic `three/addons/...` imports;
`ThreeRenderer.enablePostProcessing(config)` must be awaited before the
render loop (the play/record/renderGL entrypoints do this automatically when
the option is set).
