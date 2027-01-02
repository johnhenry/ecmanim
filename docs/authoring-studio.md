---
title: Authoring layer and Studio
description: The ecmanim/authoring pipeline (plan IR, quality gates, formats and providers) and the ecmanim/studio live-preview, controls and placement corrections.
---

# Authoring layer & Studio

Phase-7 adoption. Two opt-in subpath entries (`ecmanim/authoring`,
`ecmanim/studio`) keep the core `ecmanim` entry lean.

## `ecmanim/authoring`

### Plan IR + dry-run

<!-- runnable -->
```ts
import { Scene, Text } from "@johnhenry/ecmanim/node";
import { toPlanIR } from "@johnhenry/ecmanim/authoring";

class MyScene extends Scene {
  async construct() {
    this.add(new Text("Hello"));
    await this.wait(1);
  }
}
const plan = await toPlanIR(MyScene, { fps: 30, width: 1920, height: 1080, promise: "motion-led" });
console.log(plan.estimatedFrames > 0);
// { version, scene, config, segments[], chapters[], estimatedFrames, durationSeconds, quality }
```
Harvests structure **without rendering** (dry-runs `construct()`). CLI:
`ecmanim plan scene.ts [Scene] [--fps 30] [--promise motion-led] [--output plan.json]`.

### Quality gates

```js
import { runQualityGates, slideshowRisk } from "@johnhenry/ecmanim/authoring";
const report = runQualityGates(ctx);           // { ok, slideshowRisk, results[] }
```
`slideshowRisk` scores how static the output is; `checkDeliveryPromise` asserts the
output matches a declared intent (e.g. promising `"motion-led"` but delivering
mostly stills fails). `toPlanIR` runs these automatically.

### Formats + providers (prompt→video)

A `Format` runs `plan → generateAssets → compose` (with an optional `revise`
feedback step) against swappable `llm`/`tts`/`render` providers. The `render`
provider is backed by ecmanim, so ecmanim can be the renderer for
external prompt-to-video pipelines. Register your own with `registerFormat`
/ `registerProvider`.

Four formats ship built in. All of them run with **zero network access** — an
LLM provider only ever *enhances* the plan (e.g. expanding a topic into
sections); every format has a deterministic fallback.

| format | params | output |
|--------|--------|--------|
| `explainer` | `title`, `subtitle?`, `sections: [{heading, bullets?, diagram?, narration?, holdSeconds?}]`, `outro?`, `tts?`, `style?` | multi-section explainer: title card → per-section heading + bullets (+ inline diagram DSL) with optional TTS narration → outro. Emits real scene `sections`. |
| `chart-reveal` | `title?`, `data: [{label, value}]`, `unit?`, `color?`, `holdSeconds?` | animated bar chart — bars `GrowFromEdge` the baseline, staggered, with value labels scaled to the max. Validates data. |
| `quote-card` | `quote`, `attribution?`, `aspectRatio?` (`16:9`/`1:1`/`9:16`), `holdSeconds?` | social-format quote clip using the aspect-ratio presets. |
| `title-card` | `title?`, `bullets?` | the original minimal example. |

```js
import { runFormat, manimRenderProvider } from "@johnhenry/ecmanim/authoring";

const res = await runFormat("explainer", {
  params: {
    title: "How caching works",
    sections: [
      { heading: "The problem", bullets: ["recomputing is slow"], narration: "Recomputing every frame is slow." },
      { heading: "The idea", diagram: "A[Input] --> B[Hash]\nB --> C[Store]" },
    ],
    outro: "Cache it.",
    tts: "system",                                  // or "silent" | "openai" | "elevenlabs"
    renderOptions: { output: "out.mp4", quality: "high" },
  },
  providers: { render: manimRenderProvider },
});
```

### `character-explainer` — a stick-figure presenter synced to narration

An animated presenter (built-in `Skeleton` rig, IK pointing, named poses) narrates a
topic while visuals appear on the right. Gestures, pointing, camera beats and
particle effects are scheduled on **voiceover bookmarks**. The plan is *choices
from fixed vocabularies, never code*, so an LLM can write it safely.

```ts
import { runFormat, manimRenderProvider, ollamaLLMProvider } from "@johnhenry/ecmanim/authoring";

await runFormat("character-explainer", {
  params: {
    title: "The Pythagorean Theorem",
    tts: "system",                                   // silent | system | openai | elevenlabs
    visuals: [
      { id: "formula", kind: "math", content: "a^2 + b^2 = c^2" },
      { id: "squares", kind: "chart", content: [{ label: "a squared", value: 9 }, { label: "b squared", value: 16 }] },
    ],
    beats: [
      { narration: "It says <bookmark mark=\"f\"/> a squared plus b squared equals c squared.",
        show: ["formula"],
        cues: [{ at: "start", do: "pose", pose: "wave" }, { at: "f", do: "point", target: "formula" }] },
      { narration: "Nine plus sixteen <bookmark mark=\"s\"/> is twenty five!",
        show: ["squares"],
        cues: [{ at: "s", do: "point", target: "squares" }, { at: "s", do: "camera", camera: "impact" },
               { at: "end", do: "pose", pose: "celebrate" }, { at: "end", do: "fx", fx: "explosion", target: "squares" }] },
    ],
    renderOptions: { output: "out.mp4", quality: "medium" },
  },
  providers: { render: manimRenderProvider },
});
```

**Plan schema** (`CharacterExplainerPlan`):

| field | meaning |
|---|---|
| `title` | shown small at the top |
| `visuals[]` | `{ id, kind, content, at? }`. `text`/`math`/`diagram`: a string (math = LaTeX; diagram = the inline diagram DSL used by `explainer`). `chart`: `[{label, value>=0}]` (or `{data: [...]}`), drawn as a small bar chart. `shape`: a [GeometryFigure](geometry-figures.md) spec such as `{ "type": "rhombus" }` or `{ "type": "right-triangle", "a": 3, "b": 4, "squares": true }` (textbook marks are automatic). Kinds `triangle`, `geometry`, `polygon`, `quadrilateral`, `solid` or a type name (`rhombus`) are normalized to `shape`. `at`: `"right"` (default) / `"top"` / `"bottom"`. |
| `beats[]` | `{ narration, show?, cues? }`. `narration` may hold `<bookmark mark="x"/>` tags. `show` = visual ids revealed in this beat. |
| `cues[]` | `{ at, do, target?, pose?, camera?, fx? }`. `at` = a bookmark name from *this* beat's narration, `"start"`, or `"end"` (fires `END_LEAD` = 0.5 s before the line ends so the gesture lands on it). |
| `tts` | voiceover provider name (`silent` is the default). |

**Vocabularies:** `do`: `point` (needs `target`), `show` (needs `target`: reveals that visual at the cue time, in addition to the beat-level `show` list; `reveal`/`display` are accepted as aliases), `pose`, `camera`, `fx` (optional `target`). `pose`: `neutral wave point think excited shrug celebrate`. `camera`: `impact pulse shake` (`CameraImpact` / `ZoomPulse` / `CameraShake`). `fx`: `aura explosion smoke beam` (particle presets, at the target visual, or at the presenter when there is none). Visual `kind`: `text math diagram chart shape`. `highlight` (needs `target`) flashes the target or a part of it. **Targets** are `visualId` or, for shapes, `visualId.part`: sides `a b c` (triangles) or `AB`, vertices `A`, `angleA`, `diagonalAC`, marks `ticks arrows arcs right`, `squareA/B/C`, `height`, solids `face0 edge0 vertex0`; unknown parts fall back to the whole visual with a warning, and the pointing hand aims at the named part (e.g. the midpoint of side `tri.a`).

**How a cue plays.** Each beat runs under `voiceover()`. `scheduleCues(beat, bookmarkTimes, duration)` (pure, exported) turns cues into time-ordered events: exact when the TTS provider returns word boundaries, proportional to character position otherwise (the `silent` and `system` providers are proportional, so expect a few hundred ms of drift). `point` blends an `IKChain` on the right arm toward the nearest edge point of the target visual (the figure steps and leans toward far targets, and the arm stays straight and aims when the target is out of reach), holds ~2.4 s, then eases back. `pose` is a `PoseTween` to a named pose of `createPresenterPoseLibrary()`. The presenter never freezes: breathing, sway and head drift are layered on top of whatever pose is active.

**Validation and repair.** `validateCharacterPlan(raw)` never throws: unknown poses / cameras / fx / `do`, cues whose `at` is not a bookmark in the narration, `point` targets that are not visuals, unknown `show` ids and malformed visuals are **dropped**, and each repair is recorded in `plan.warnings`. A visual that is pointed at before being shown is auto-added to that beat's `show`. A visual no beat reveals is attached to the first beat whose narration mentions it (its id, or a word from its content/labels), else the next beat without a reveal. A beat left without a gesture cue (`point` or `pose`) gets a default one appended (point at what it reveals, else a `think`/`excited` pose, alternating). Each of these repairs adds a warning; narration-only formulas are never turned into visuals. If nothing usable survives, the format falls back to `buildFallbackPlan(topic)`, a deterministic 3-beat plan built from the topic alone. With no `llm` provider and no `params.beats`, that fallback is the plan (zero network).

**Quality gates.** `compose` returns the render result plus `quality`: the default gates and `characterExplainerGates(plan)` — `targets_exist` (error: every cue target / `show` id is a visual) and `beat_has_cue` (warn) — with `promise: "motion-led"`.

**Offline LLM planning with Ollama.**

```ts
const llm = ollamaLLMProvider({ model: "qwen2.5:3b", baseUrl: "http://localhost:11434", timeoutMs: 300_000 });
await runFormat("character-explainer", {
  topic: "Why the sky is blue",
  params: { tts: "system", renderOptions: { output: "sky.mp4" } },
  providers: { render: manimRenderProvider, llm },
});
```

`ollamaLLMProvider({ model, baseUrl, timeoutMs, keepAlive, options })` is a `kind: "llm"` provider: `available()` pings `/api/tags`; `invoke({ prompt, system?, json? })` POSTs `/api/generate` (`stream: false`, `format: "json"` when `json`) and returns parsed JSON or text. It uses the global `fetch` (pass `{ fetch }` to inject one), streams the response (Node's fetch gives up on a request whose headers take over 300 s, which `stream: false` hits on slow CPUs), aborts after `timeoutMs` (default 15 minutes), sends `keep_alive: "15m"` so the model stays loaded, and passes `options` through to Ollama (default `{ num_predict: 1024 }`; add `num_ctx`, `temperature`, ...), and throws on HTTP errors or non-JSON output in JSON mode; the format catches that and falls back. The prompt (`buildPlanPrompt(topic)`) contains the schema, the allowed values and one short example.

**CPU latency.** On a CPU-only host a 3B model generates roughly 1-2 tokens/s (about 1 tok/s on a loaded 4-core box), and prompt evaluation alone can take a minute or more, so planning can take several minutes. The example's `--llm` prints a progress line and accepts `--model <name>` and `--timeout <sec>`. Planning can never block output: if the call times out, fails, or returns unusable JSON, the format falls back to `buildFallbackPlan` and still renders (the reason is in `plan.warnings`). Repair also fixes common model mistakes instead of dropping them: Unicode superscripts in math become `^{..}`, `$..$` delimiters are stripped, text over 140 characters is truncated, invalid diagram DSL becomes a text visual, and near-miss cue shapes (e.g. `{do:"camera", impact:true}`, `{do:"celebrate"}`, `{do:"zoom"}`) instead of dropping them, noting each in `plan.warnings`.

Runnable examples in `examples/character-explainer/`: `pythagoras.ts` (3-4-5 triangle with squares, pointing at each side), `quadrilaterals.ts` (the quadrilateral family with its marks; `--llm` plans it with Ollama) and `platonic-solids.ts` (five spinning solids). For example `node examples/character-explainer/pythagoras.ts` (about 40 s, espeak-ng narration; add `--llm` to plan from just the topic with Ollama; `QUALITY=low` for a fast draft).

**Honest limitations.**
- Small local models (3B) often produce plans that need repair; expect dropped cues and some fallback. The result is valid but can be generic.
- The presenter is one fixed rig and one look; there is no lip-sync, facial expression or walking. Pointing aims at the *edge of a whole visual*, not at a part of it (you cannot point at just the `b^2` term).
- At most two visuals per region are shown at once; older ones fade out when a third arrives. There is no per-beat layout control beyond `at`.
- With `silent` / `system` TTS, bookmark times are proportional estimates, not word-aligned. A cue plays after the previous gesture finishes (gestures are sequential), so dense cues can run late.
- Camera effects and particle presets need the Canvas-2D renderer (SVG/WebGL warn or ignore them).
- The `motion-led` gate counts the idle sway as motion (`motionFraction` is a heuristic from the share of `play` frames, not a measured frame diff), so it is a weak slideshow check.

## `ecmanim/studio`

### Live-preview dev server

```js
import { startStudio } from "@johnhenry/ecmanim/studio";
const studio = await startStudio({ sceneModule: "scenes/demo.js", root: process.cwd() });
console.log(studio.url); // open it; edit the scene file → the browser hot-reloads
// studio.close() when done
```
Serves your Scene in a `<manim-player>` and re-imports + re-renders on every save
(file-watch + Server-Sent Events, dependency-free).

**Bind address**: defaults to `host: "127.0.0.1"` (loopback-only — this dev
server has no auth). If you're viewing from a different device (another
machine on the LAN, or a remote/SSH-tunneled session where "127.0.0.1" only
means the *server's own* loopback), pass `host: "0.0.0.0"` and read
`studio.urls` for every address it's actually reachable at:

```js
const studio = await startStudio({ sceneModule: "scenes/demo.js", host: "0.0.0.0" });
console.log(studio.urls); // e.g. ["http://127.0.0.1:PORT/", "http://192.168.1.42:PORT/"]
```

**What Studio is today, honestly:** the hot-reload dev server, the strip of
steps, the interactive
camera controller, `<manim-chart>`, a rendered props panel (`{ props: true }`,
wired to parameter-only re-render — see below), and a waveform strip
(`{ waveform: true }`), and a line to type code into.

### Steps: draw only what changed

Below the player is one button for each `play()`, `wait()` and `moveCamera()` of the scene, such as
`Write "Hello"  1 s`. After a save, Studio draws from the first step that is different,
goes there and plays; the steps before it keep their pictures.

- Click a step, or use the left and right arrow keys, to go to its start.
- "stop after this step" leaves out what comes after the step that is shown, while you work on it. It is
  drawn when you take the tick away. A click on a step that was left out draws up to that one.
- `scene.checkpoint("the graph is ready")` puts that name on the next step.
- When the code fails, the message is shown, with the line in the scene file if the error has one, and the
  pictures of the last good version stay. When that was still being drawn, it is drawn to its end first. A syntax
  error has no line here; the console of the browser shows it. A mistake that shows only when the pictures are
  drawn leaves those before it.

Each save runs the code of the whole scene twice: once without drawing, to see what is different, and then to
draw that. It is found as in the cache of `render()`, so a step with an updater that Studio cannot read is drawn
again each time, and so is one with an animation or mobject class of your own that changes what is drawn. Random numbers from `Math.random()` make a step different each time; with a seed for the scene,
ecmanim's own random functions do not. `startStudio({ steps: false })` draws everything after each save.

In your own page, `player.reuse = true` does the same for `<manim-player>`. Call
`ecmanim.registerLibrary(ecmanim)` before, with `import * as ecmanim from "@johnhenry/ecmanim/browser"`: it tells
which classes are not yours, and without it every step is drawn each time. `player.stepList()` gives the steps, and `mountSteps({ player, container })` from `@johnhenry/ecmanim/studio` shows the strip.

### Try a line of code

Type a line below the steps, such as `await this.play(new Indicate(circle))`, and press Enter. It runs after the
step that you clicked, or at the end, and sees all variables of the scene there. It is a step in the strip, marked
"not in the file", and only what comes after it is drawn again.

- A line without a `play()` or `wait()` is shown for half a second. That wait is not a part of your line.
- The line goes after the whole statement of the step. In a loop with `{ }` it runs each time.
- "×" takes a line back. All typed lines are gone when you close or reload the page.
- "Copy" copies it. "Add to file…" shows the row where it goes, and "Write to scene.js" writes it there. When the
  file has changed in the meantime, nothing is written. "Undo" takes the last one out again, as long as nobody
  else has changed the file.
- A line that never ends, such as `while (true);`, stops the page. Close the tab and open Studio again: the line
  is not there any more.

The code is typed on your computer and runs in your page only. Studio's server takes it only from this computer and
from a page that it has sent itself, and no address or link can hold code. The page needs a tab of its own, not a frame,
and a scene file that is read-only is not written. With `host: "0.0.0.0"` the line is not
there. `startStudio({ code: false })` leaves it out. (`mountCodeField()` is the part of the page that shows it. It
needs Studio's server.)

### Props panel + parameter-only re-render

```js
import { startStudio } from "@johnhenry/ecmanim/studio";
await startStudio({ sceneModule: "scenes/demo.js", props: true });
```
When the scene exports a `static schema` (via `defineSchema`), the harness
renders one control per field (via `schemaToControls`), pre-filled from the
schema's own defaults. Editing a control (debounced 80ms) calls
`schema.safeParse()` and, on success, `<manim-player>.rerender(props)` —
which threads `props` into `Player.record(scene, { props })` again, re-running
`construct()` with the new values WITHOUT re-`import()`ing the module. A
real file save still does a full `load()` + panel reset (the schema itself
may have changed shape); the two triggers are kept structurally separate.

### Property-keyframe tracks + a draggable timeline editor

```js
// In a Scene's construct():
const radiusTrack = this.track([
  { t: 0, value: 1 },
  { t: 2, value: 3, ease: "easeInOutSine" },
]);
bindTrack(circle, "radius", radiusTrack); // rides on Mobject.update(dt) -- no Scene changes needed
```
`scene.track(keyframes)` (mirroring `addSound()`'s ergonomic) creates a
`PlayableKeyframeTrack` — Cluster 2's `KeyframeTrack` plus absolute-time
`tick(dt)`/`seek(t)`, kept in exact agreement so authoring playback and a
Studio scrub can never drift apart. `bindTrack(mobject, prop, track)` writes
`track.tick(dt)` into `mobject[prop]` every frame via the ordinary updater
mechanism.

For a draggable editor UI:
```js
import { attachKeyframeTimelineEditor, renderKeyframeTimeline } from "@johnhenry/ecmanim/studio";

const axis = { duration: player.duration, pixelWidth: canvas.width };
function redraw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  renderKeyframeTimeline(ctx, scene.keyframeTracks, axis);
}
redraw();
attachKeyframeTimelineEditor(canvas, scene.keyframeTracks, {
  ...axis,
  onChange: redraw,                    // cheap visual update on every drag-move
  onCommit: () => player.rerender(),   // rebake frames once, debounced, on release
});
```
**Critical wiring detail**: `Player.frames[]` are frozen bitmaps — dragging a
keyframe has no visible effect on already-recorded frames until a re-record
happens. `onCommit` is exactly item 7's parameter-only re-render primitive
(`player.rerender(...)`), debounced (default 150ms) so a drag gesture
triggers one re-record on release, not one per pointer-move tick.

### Interactive camera (pan/zoom/orbit/pick)

```js
import { attachInteractiveCamera } from "@johnhenry/ecmanim/studio";

const handle = attachInteractiveCamera(canvas, camera, {
  render: () => renderer.renderScene(mobjects), // called after every camera mutation
  mobjects,                                       // enables click/hover picking
  onClick: (hit) => console.log(hit?.mobject),
  onHover: (hit) => console.log(hit?.mobject),
});
// handle.detach() removes all listeners
```
Attaches pointer/wheel handlers to any `<canvas>` and mutates a `Camera` in
place: drag pans `frameCenter` (2D) or orbits `phi`/`theta` (3D, detected via
`camera.projectionDepth`), wheel adjusts the new `camera.zoom` field (shared
by `CanvasRenderer` 2D, `ThreeRenderer` 2D-ortho, and `ThreeRenderer` 3D).
Picking (`onClick`/`onHover`) is screen-space bounding-box hit-testing —
each candidate mobject's world AABB is forward-projected through the
camera's own `toPixel()`; there is no GPU/triangle-precise picking. The
module never calls `renderer.renderScene()` itself — you supply `render()`,
which keeps it usable by any renderer/mobject-store combination, including
`<manim-player>`'s live preview (pass `interactive: true` to `startStudio`) and
`<manim-chart>` below.

### `<manim-chart>` — interactive graphs

```html
<script type="module">
  import { defineManimChart } from "@johnhenry/ecmanim/studio";
  defineManimChart(); // registers <manim-chart>
</script>
<manim-chart width="800" height="450"></manim-chart>
<script type="module">
  import { Axes } from "@johnhenry/ecmanim";
  const chart = document.querySelector("manim-chart");
  chart.graph = () => {
    const axes = new Axes({ xRange: [-3, 3], yRange: [-2, 2] });
    const curve = axes.plot((x) => Math.sin(x));
    return [axes, curve];
  };
</script>
```
A static (non-timed) custom element: your `graph` builder runs once through
`CanvasRenderer.renderScene()` — no `Player`/frame-recording involved — then
pointer pan/zoom/click/hover is layered on via `attachInteractiveCamera()`.
Call `chart.refresh()` after mutating data the builder closes over to
re-render. Listens for clicks/hovers and dispatches `manim-chart-pick` /
`manim-chart-hover` `CustomEvent`s with `{ hit: { mobject, index } | null }`
in `detail`. `disconnectedCallback` detaches the camera listeners.

### Schema → props controls

```js
import { schemaToControls } from "@johnhenry/ecmanim/studio";
const controls = schemaToControls(MyScene.schema); // [{ name, control, min, max, options, ... }]
```
Turns a `defineSchema` spec into control descriptors for a props panel. This is
data only — you render the controls with your own UI; Studio's harness page does
not (yet) draw them.

### Named camera stops + sections

`MovingCameraScene.defineCameraStop()`/`goToCameraStop()` are sugar over the
frame's own `animate.moveTo()/setWidth()/setHeight()` chain, meant to be
paired with `nextSection()` so a presenter can jump straight to a named
viewpoint at each section boundary:

```js
class MyScene extends MovingCameraScene {
  async construct() {
    this.defineCameraStop("wide", { center: [0, 0, 0], width: 14 });
    this.defineCameraStop("closeup", { center: [3, 1, 0], zoom: 2 });

    this.nextSection("overview");
    await this.goToCameraStop("wide");
    await this.play(/* ... */);

    this.nextSection("detail");
    await this.goToCameraStop("closeup", { runTime: 1.5 });
    await this.play(/* ... */);
  }
}
```
`zoom` scales the frame's own width/height (`frame.animate.scale(1/zoom)`) —
a different concept from the interactive camera's `camera.zoom` multiplier
(`attachInteractiveCamera` above), which instead scales the projection at
render time without touching the frame mobject. Don't conflate the two.

## Placement corrections (`createCorrectionSession`, #208)

`@johnhenry/ecmanim/studio` gets a headless session that turns an inspection
report into reversible fixes without losing authored geometry. A DOM panel
(`renderCorrectionPanel(session, document)`), the key map and
`mountCorrectionPanel` (Studio) are thin layers on it. The inspection report it starts from is described in [measurement.md](measurement.md#inspection), and the solvers it can use in [placement.md](placement.md#placement-and-the-scene-hook).

<!-- runnable -->
```ts
import { Scene, Text } from "@johnhenry/ecmanim/node";
import { createCorrectionSession } from "@johnhenry/ecmanim/studio";
import { stackingSolver } from "@johnhenry/ecmanim/measure";

const scene = new Scene();
const alpha = new Text("Alpha", { fontSize: 0.5 }); alpha.name = "alpha";
const beta = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]); beta.name = "beta";
scene.add(alpha, beta);

// Pass `camera` and `safeArea` too when the scene has them.
const s = createCorrectionSession({ mobjects: scene.mobjects, provider: stackingSolver({ gap: 0.2 }) });
s.select(s.diagnostics[0].key);   // bounds, anchors, source, time, policies, the proposal for it
s.overlay();                      // authored (grey) versus proposed (green) outlines and arrows, a VGroup you add yourself
s.accept();                       // explicit; records the authored position; re-inspects
s.undo(); s.redo();              // reset() drops every accepted correction
console.log(s.exportCode());      // the accepted shifts, as code, e.g. beta.shift([0, 0.5, 0]);
```

* **In the Studio dev server.** `startStudio({ ..., corrections: true,
  correctionProvider: "lib/solver.js#solver" })` mounts the panel under the player:
  the diagnostic list, a detail view (bounds, anchors, source, time, thresholds,
  safe area, suppressions, whether a provider is installed), the proposed positions,
  pin / exclude buttons for each movable object, overlay checkboxes (authored,
  proposed, arrows), and Accept, Accept all compatible, Dismiss, Undo, Redo, Reset
  and Refresh. A failed action shows its `reason` and `category`. The overlay is drawn
  on the frame itself (`player.rerenderCurrentFrame([overlay])`) through the player's
  camera. `correctionProvider` is a module (relative to `root`) exporting a
  `PlacementSolver`, as `module.js#exportName` (default export without `#`); leave it
  out and the panel only inspects. The panel works on the live frame the player is
  showing (the end of the scene); it does not rewrite the recorded frames, so carry an
  accepted move back to the scene with `exportCode()`. It is remounted on every
  `ready` event (a file save), so pins and exclusions do not survive a reload.
  `mountCorrectionPanel({ player, container, provider })` is the same thing for your
  own page. Tested in real Chromium (`test/studio-corrections-browser.test.ts`).
* **Previews are side-effect free.** Proposals come from `planPlacement`;
  selecting, previewing and `overlay()` never write the scene and consume no mobject
  IDs (the overlay's objects carry negative IDs of their own).
* **The overlay is in the right space.** Measurements are in camera space; the
  outlines are converted to world space through the session's `camera`, so they land
  on the right pixels under a panned, zoomed or rolled camera. `motionOverlay(report,
  { camera })` does the same for motion reports.
* **Authored geometry is kept.** The first time an object is accepted its
  authored centre is recorded and never overwritten; `undo` and `redo` restore exact
  point snapshots (not "move back"), so authored values return bit for bit. Nothing is
  written except by `accept`, `acceptAllCompatible`, `undo`, `redo` and `reset`.
  `reset` returns accepted objects to their authored positions, KEEPS any hand edit
  made since (the object ends at its authored position plus the nudge), and is one
  undoable step.
* **Actions.** `pin` / `unpin` (a pinned object is an obstacle, never moved),
  `exclude` / `reinclude` (all four return `unknown-target`, category `missing`, for an
  ID that is not in the scene), `accept(ids?)` (re-plans for just those objects, so a
  subset is validated), `acceptAllCompatible()`, `dismiss`, `reset`, `undo`/`redo`. In
  a `crossing` or `covered` diagnostic only the text is movable; the shape is authored
  geometry.
* **`acceptAllCompatible` is greedy, not a maximum.** If every proposal together is
  rejected, objects are tried in report order and each is kept when the set so far
  plus it still yields a valid plan; the rest are `skipped`. A different order could
  keep a different, even larger, set.
* **Stale proposals.** A fingerprint of every object's identity, position, geometry
  (a hash of its points), style and every text's measurement key (content, font,
  size) is taken at each `refresh()`. After an edit, a font change or a reshaped or
  restyled shape `stale` is true and `accept` fails with `stale-proposal` until
  `refresh()`. `undo`, `redo` and `reset` fail with `stale-history` (category
  `missing`) when the objects they would restore were replaced or removed from the
  scene, and `undo`/`redo` also when an object was edited since (undoing would discard
  the edit; `reset` keeps it).
* **Failure categories** come from the shared table (`REASON_CATEGORY`), so
  `categoryOf(reason)` always agrees: `no-provider` is `failed`; `stale-proposal`,
  `stale-history`, `unknown-target` and `nothing-to-*` are `missing`;
  `no-compatible-proposal` is `conflict`. A provider's own `category` is kept.
* **Provider is optional.** Without one the session inspects, selects, navigates
  and dismisses; `accept` returns `no-provider`. Any `PlacementSolver` works,
  including an `adaptTopLeftSolver` one.
* **After accepting**, the report is re-run; diagnostics that were open and still
  are come back as `unresolved` (the panel marks them), and `unresolvedAfter`
  shows what a plan would leave.
* **Export.** `exportCode()` writes `name.shift([...])` only for an object with a
  unique, valid-identifier `name` (the authored position is in a comment); an object
  with no name, a name shared with another object, or a name that is not an
  identifier becomes a comment carrying its ID and the shift, never a statement that
  could move the wrong thing. `exportPatch()` is authored versus current centres.
* **Keys** (`handleKey`): `ArrowDown`/`j`, `ArrowUp`/`k` navigate (wrapping), `a`
  accept, `A` accept all compatible, `d` dismiss, `p` pin/unpin, `e`
  exclude/reinclude, `z`/Ctrl+Z (or Cmd+Z) undo, `Z`/`y`/Ctrl+Shift+Z redo, `r`
  reset. Other chords with Ctrl, Meta or Alt (Ctrl+R, Cmd+A, ...) are ignored, so the
  browser keeps them.
* **Not built:** the #173 contact-sheet pairing (before/after sheets).


## Selection and copy-as-code (`createSelection`)

A headless selection model for building an editor on the Studio canvas (the first slice of
ManimGL's `InteractiveScene`, #158). It holds which mobjects are selected, changes that from
canvas pixel positions, and says where to draw the highlights. It attaches no listeners and
draws nothing by itself.

```js
import { createSelection, renderSelectionOverlay } from "@johnhenry/ecmanim/studio";

const selection = createSelection({ mobjects: () => player.liveMobjects, camera, onChange: redraw });

canvas.addEventListener("click", (e) => selection.clickAt(e.offsetX, e.offsetY, { toggle: e.shiftKey }));
// a rubber band from (x0, y0) to (x1, y1):
selection.selectInRect(x0, y0, x1, y1, { add: e.shiftKey });

renderSelectionOverlay(overlayCtx, selection);        // one box per selected mobject
navigator.clipboard.writeText(selection.copyAsCode()); // "sun.moveTo([1.5, -0.25, 0]);\n..."
```

| Member | What it does |
|---|---|
| `selected`, `isSelected(m)` | The selected mobjects, in the order they were selected |
| `select(m \| m[] \| null)`, `add(...m)`, `remove(...m)`, `toggle(m)`, `clear()`, `selectAll()` | Change the selection directly |
| `clickAt(px, py, { toggle? })` | A click: select the topmost mobject at that pixel (the `pickAt` test) or clear on empty space. With `toggle` (shift-click): add it, or remove it if selected; empty space changes nothing. Returns the hit |
| `selectInRect(x0, y0, x1, y1, { add?, mode? })` | A rectangle between two pixels: the mobjects whose screen box touches it (`mode: "touch"`, the default, as ManimGL) or lies inside it (`"contain"`) |
| `highlights()`, `bounds()` | `{ mobject, index, rect }` per selected mobject, and the rectangle around all of them, in canvas pixels. Recomputed on every call, so they follow the mobjects and the camera |
| `originOf(m)` | The world-space centre the mobject had when it was selected |
| `copyAsCode({ form?, includeUnmoved? })` | One statement per selected mobject that has moved since it was selected: `name.moveTo([x, y, z]);`, or with `form: "shift"`, `name.shift([dx, dy, dz]);` |

`copyAsCode()` addresses a mobject by its `name` when the scene set one (`name` defaults to
the class name, which does not count), the name is a usable identifier, and no other
candidate shares it. Any other mobject gets the placeholder `mob` with its class and its
index in the candidate list in a comment, for you to replace:

```
sun.moveTo([1.5, -0.25, 0]);
mob.moveTo([-3, 2, 0]); // Square, mobjects[0]
```

`screenRectOf(mobject, camera)` is the screen-space box both this and `pickAt` test.
`renderSelectionOverlay(ctx, selection, { color?, lineWidth?, padding?, dash? })` strokes
the boxes on a 2D context in canvas pixels.

## Editing a picture with the pointer (`mountEditor`)

Studio has an **Edit** button below the player (`startStudio({ edit: false })` leaves it out). While it is on,
you change the picture itself, and Studio shows the code that does the same, for you to paste into
`construct()`. Your file is never changed.

To edit the picture after an earlier `play()`, go to that step first: the scene then stops there, and the code
belongs after that `play()`.

| | |
|---|---|
| Click, Shift+click | select, add to the selection or take out of it |
| Drag from an empty place | select what the rectangle touches |
| Drag something selected | move it. Hold `h` to keep it level, `v` to keep it upright |
| Drag a yellow corner | resize; the opposite corner stays. Hold `t` and drag anywhere: the center stays |
| Arrow keys | move by 0.05, with Shift by 0.5 |
| Ctrl+Z, Ctrl+Shift+Z | undo, redo; also for what the correction panel did |
| Ctrl+C, Ctrl+V | copy, paste |
| Ctrl+G, Ctrl+Shift+G | group, ungroup |
| Delete, Escape | delete, give up a drag or the selection |
| Ctrl+A | select everything |

On a Mac, Cmd works like Ctrl. **Copy view** gives the code for the place of the camera, which is useful with
`interactive: true`.

```js
// mob0: Square, mobjects[0]
sun.shift([1.5, -0.25, 0]);
mob0.scale(1.5, { aboutPoint: [-5, -1, 0] });
```

A mobject is called by the `name` that the scene gave it, as in [copy-as-code](#selection-and-copy-as-code-createselection).
One without a name is called `mob0`, `mob1` and so on, and a comment says which one it is. After a save, or when
the scene is drawn again for another reason, the editor starts anew: copy the code first.

To build a page of your own, `createEditor({ mobjects, camera, history?, onChange? })` does all of this without
a page: `moveBy`, `nudge`, `scaleBy`, `setColor`, `remove`, `copy`, `paste`, `group`, `ungroup`, `grab` / `dragTo` / `drop`,
`undo`, `redo` and `code()`. `createEditHistory()` makes a list of steps that several parts can share, and
`cameraAsCode(camera)` is the text of "Copy view".

## Studio helper reference

Pure layout and picking helpers exported from `@johnhenry/ecmanim/studio` that the
panels above are built from. They take plain numbers and arrays, so they work in Node
and under test without a DOM.

| Helper | What it does |
|---|---|
| `timeToPixel(t, { duration, pixelWidth })`, `pixelToTime(px, opts)` | Map a time in seconds to an x position on a timeline of `pixelWidth` pixels, and back (0 when the duration is not positive) |
| `frameToPixel(frame, { totalFrames, pixelWidth })`, `pixelToFrame(px, opts)` | The same mapping in frames |
| `computeSectionThumbnails(...)` | Layout of one thumbnail per section, sized by the section's share of the timeline and clamped to a minimum width; an open section extends to the last frame |
| `computeStepMarkers(steps, opts)` | One tick mark per recorded `play()` step, at its start frame |
| `computeWaveformBars(...)`, `renderWaveform(ctx, ...)` | Bar layout for a downsampled waveform (peak amplitudes in [-1, 1], for example from `getWaveformPortion()`), and drawing those bars onto a 2D context |
| `computeKeyframeMarkers(...)` | One marker per keyframe across all property tracks, positioned by time |
| `pickAt(px, py, mobjects, camera)` | The topmost mobject whose screen-space box contains the pixel, or `null` (what `attachInteractiveCamera` uses for hover and click) |
| `ikHandles(chains)`, `pickIKHandle(px, py, chains, camera, radiusPx?)` | The draggable handles of named IK chains with their world positions, and the nearest one within `radiusPx` pixels (default 14) of a pixel, or `null` |
| `ManimChartElement` | The class behind `<manim-chart>`; a placeholder function in Node so importing never throws. Register the tag with `defineManimChart()` |

## Authoring reference: formats and the character-explainer vocabulary

Values exported from `@johnhenry/ecmanim/authoring` that the sections above use without
listing. Signatures are as in `src/authoring/formats.ts` and
`src/authoring/character_explainer.ts`.

**Format registry**

| Export | What it does |
|---|---|
| `getFormat(name)` | The registered `Format` called `name`, or `undefined` |
| `listFormats()` | Every registered `Format`, in registration order. Importing the package registers `title-card`, `character-explainer`, `explainer`, `chart-reveal` and `quote-card`; add yours with `registerFormat` |
| `characterExplainerFormat` | The `Format` object registered as `character-explainer` (requires a `render` provider; the plan is repaired and falls back as described above) |

**Vocabularies.** Constant tuples (`as const`), each with a matching string-union type. A plan may only use these values; anything else is dropped by `validateCharacterPlan` with a warning.

| Export | Values | Used by |
|---|---|---|
| `POSE_NAMES` | `neutral`, `wave`, `point`, `think`, `excited`, `shrug`, `celebrate` | a cue's `pose` |
| `CUE_DOS` | `point`, `pose`, `camera`, `fx`, `show`, `highlight` | a cue's `do` |
| `CAMERA_KINDS` | `impact`, `pulse`, `shake` | a cue's `camera` |
| `FX_KINDS` | `aura`, `explosion`, `smoke`, `beam` | a cue's `fx` |
| `VISUAL_KINDS` | `text`, `math`, `diagram`, `chart`, `shape` | a visual's `kind` |
| `VISUAL_REGIONS` | `right`, `top`, `bottom` | a visual's `at` |

**Presenter rig and stage**

| Export | What it does |
|---|---|
| `PRESENTER_BONES` | The presenter's `BoneSpec[]` (Y-up, angles relative to the parent, radians): `spine`, `neck`, `head`, `eyeA`, `eyeB`, `shoulderL`, `shoulderR`, `armL`, `foreL`, `handL`, `armR`, `foreR`, `handR`, `hipL`, `hipR`, `legUL`, `legLL`, `footL`, `legUR`, `legLR`, `footR` |
| `PRESENTER_POSES` | `Record<PoseName, PartialPose>`: the named poses as partial poses over `PRESENTER_BONES` (`createPresenterPoseLibrary()` wraps them in a `PoseLibrary`) |
| `STAGE` | The region visuals are laid out in, in world units: `{ left: -1.0, right: 6.6, top: 2.7, bottom: -3.55 }` (the frame is 14.22 x 8; the presenter stands to the left of it) |
| `layoutVisuals(items, stage = STAGE)` | `items` are `{ id, at?, weight? }`. Returns `Record<id, { cx, cy, maxW, maxH }>`, the centre and maximum size of each visual's box. `top` and `bottom` visuals share a 1.05-high strip side by side; the rest stack top to bottom in order, with heights proportional to `weight` (default 1) and 0.3 gaps. Pass a smaller `stage` to leave room, for example below a two-line title |

**Parsing model output**

| Export | What it does |
|---|---|
| `parseModelJSON(raw)` | Pulls a JSON value out of model output without throwing: objects pass through; a string may be wrapped in a code fence or surrounded by chatter (the first balanced `{...}` or `[...]` is used). Returns `undefined` when nothing parses |
