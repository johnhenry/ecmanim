# Changelog

This project has shipped under three names. Version numbers **restart** between
eras, so the same number can appear more than once below. Check which era
section you're in:

| Era | npm package | Versions | Git tags |
|---|---|---|---|
| **`@johnhenry/ecmanim`** (primary) | [`@johnhenry/ecmanim`](https://www.npmjs.com/package/@johnhenry/ecmanim) | 0.0.0 → 0.2.0, then **0.12.0 →** | `@johnhenry/ecmanim@X.Y.Z` (0.0.0 is also tagged `v0.0.0`) |
| `ecmanim` (unscoped) | [`ecmanim`](https://www.npmjs.com/package/ecmanim) | 0.0.1 → 0.11.1 (its own line), then **0.12.0 →** as an identical copy | `vX.Y.Z` up to 0.11.1; from 0.12.0 shares the scoped tag |
| `manim-js` (original name) | never published | 1.0.0 → 2.0.0 | `v1.0.0`, `v1.1.0` only |

The scoped restart at 0.0.0 is a new address, not a maturity reset: it is the
same code as unscoped 0.11.1 plus the never-published 0.11.2 fix.

**From 0.12.0 on, both names publish in lockstep:** the same version, built
from the same commit with identical contents (only `name` differs). The scoped
line skipped 0.3.0–0.11.x so the numbers could line up, because those versions
already exist on the unscoped package with older code. Install either one, but
not both in the same app: they're separate copies, so `instanceof` checks
between them fail.

# `@johnhenry/ecmanim`

## Unreleased

Changelog convention: under each release use these `###` headings, in this
order, omitting empty ones -- **Added**, **Changed** (mark API-visible breaks
`Changed (breaking)`), **Deprecated**, **Removed**, **Fixed**. See the "API
compatibility rules" section of `AGENTS.md`.

## 0.32.0 — 2027-01-02

**This release fixes a security problem of the render service (`ecmanim serve`) and of Studio. Update if you use one of them.** Until then, give the service tokens (`ECMANIM_API_TOKEN` and `ECMANIM_WORKER_TOKEN`), and close Studio when you do not need it. Most scenes look the same. In short:

| | Before | Now | Way back |
|---|---|---|---|
| Requests to the render service without a token | from everywhere | not from pages of other sites, and bodies only as `application/json` | set the tokens |
| Studio on this computer, opened under another name than `localhost`, `127.0.0.1` or `[::1]` | open | refused | `host: "0.0.0.0"`, or the name as `host` |
| Files and folders that begin with a dot, in Studio and `renderGL()` | served | not served | none; give them another name |
| Vertices of `Graph` and `DiGraph` with text labels | a small dot | big enough for the label | `vertex_type: Dot` |
| A new vertex from `graph.addVertices()` or `addEdges()` | at [0, 0, 0] | in the middle of the graph, or in its place in the `layout` | `addVertices(4, { positions: { 4: [0, 0, 0] } })` |
| `ArrowTriangleTip`, `ArrowCircleTip` and `ArrowSquareTip` on an arrow | filled | outlines | `ArrowTriangleFilledTip` and the like |

### Added

- `deckFromMarkdown()`: the items of a list in a list are further in, and `parseDeckMarkdown()` gives their depth in `bulletLevels`. A list without one stays as it was.
- `say(scene, "[This side] is a, [this one] b.", [animation, animation])`: each animation plays while its part is spoken (#174). In `./node`, `./browser` and `./browser-three`.
- `voiceover()`: `subcaptions: true` puts the narration in the `.srt` file. The tracker has `text`, `timeOfCharRange()` and `captions()` (#174).
- Documentation for every exported name (#222). New pages: [Layouts and shapes for data](docs/data-layouts.md), [Templates, transitions and tweens](docs/transitions-and-tweens.md) and [Building blocks for tools](docs/building-blocks.md).
- `scene.addSubcaption()` and the options `subcaption`, `subcaptionDuration` and `subcaptionOffset` of `play()`: a render writes them beside the video as an `.srt` file, as in Manim (#144).
- `VectorField`, `ArrowVectorField` and `StreamLines`: `nudge()`, `nudgeSubmobjects()`, `getNudgeUpdater()`, `startSubmobjectMovement()` and `stopSubmobjectMovement()`, `fitToCoordinateSystem()`, `VectorField.shiftFunc()` and `scaleFunc()`, and the options `color` and, for arrows, `zRange`, as in Manim CE (#141).
- `graph.animate.addVertices()`, `addEdges()`, `removeVertices()` and `removeEdges()` draw what is new and take away what goes, as in Manim CE (#141). Before, the new parts were in the picture only during the animation.
- `graph.addVertices()` and `addEdges()` put a new vertex in the middle of the graph, as Manim CE does, or in its place in a `layout` with places (a vertex that was there before goes back to its own), and take `{ positions }` as the last argument. It went to [0, 0, 0], also in a graph that was moved.
- Studio has a line to type code into (#159). It runs after the selected step or at the end, with the variables of the scene, and is not in the file until "Add to file". It is only there on the computer that Studio runs on; `startStudio({ code: false })` leaves it out.
- `Player.sourceUrl`, and `site` in `stepList()`: where in its file the scene calls each `play()`, `wait()` and `moveCamera()` (#159).
- `Tex` takes LaTeX's text mode: lines (`\\`, `\par`, an empty line), `\textbf`, `\textit`, `\emph`, `\texttt`, `\textsf`, `\textsc`, sizes from `\tiny` to `\Huge`, `\centering` and `\raggedright`, `itemize`, `enumerate` and `description`, and LaTeX's signs such as `\%`, `--` and `\'e` (#153). Before, `\\` did nothing, a list was an error, and `--` was two hyphens.
- `TexTemplate.texCompiler` takes a list of compilers, which run one after the other (#153).
- `scene.addUpdater()`, `removeUpdater()`, `setBackgroundColor()`, `getMobjectCopies()`, and `skip(fn)`, which runs a part of a scene at once without drawing it (#144).
- Studio shows the steps of a scene below the player, draws only what changed after a save, and goes there. "stop after this step" leaves out the rest, and an error in the code is shown in the page (#159). `startStudio({ steps: false })` draws everything each time, as before.
- `Player`: `reuse`, `stopAfterStep`, `firstChange`, `resumed` and `stepList()`; `registerLibrary()` in `./browser`; `scene.checkpointSteps()` (#159).
- `PMobject`, `Mobject1D`, `Mobject2D`, `PGroup` and `PointCloudDot`, as in Manim CE (#162).
- The Three.js renderer draws `DotCloud`, with its glow and shading (#162). It left it out before, with a warning.

### Changed (breaking)

- `Graph` and `DiGraph`: a vertex whose label is a text, or its name with `labels: true`, is big enough to hold it, as in Manim. Before, the black text was on a small dot and could not be read on a dark background. Long words need more room: give a larger `layout_scale`. `vertex_type: Dot` gives the small dots back. A label that is a mobject stays on its dot as it was.

### Fixed

- Security: the render service without a token (`ecmanim serve`) took jobs from every page open in a browser on the same computer, so that a website could make the worker run a script of the project. It refuses requests with an `Origin` other than its own, and a body that is not `application/json`. Programs that send jobs without a token have to set that type. With a token nothing changes, and a token is still recommended: with `--host 0.0.0.0` and no token the service stays open to your network, and to websites that you visit.
- Security: the servers of Studio, `renderGL()` and the render service that listen on this computer answer only to `localhost`, `127.0.0.1`, `[::1]` and the name given as `host`. A page of another site could read the files of the served folder with a name of its own that points to 127.0.0.1. For another name, start Studio with `host: "0.0.0.0"`, or give the service a token.
- Studio and `renderGL()` do not serve files and folders whose name begins with a dot, such as `.env` and `.git`, except for those in the folder of the scene. `renderGL()` does not serve files of a folder beside the one it serves.
- Studio and the render service go on after an address that cannot be read, such as `/%` or `//`. It ended the process.
- `loadASS()`, karaoke: `\pos` and `\move` place the line, `\N` starts a new one, and the text before the first `\k` is there. A line stands where the same line without karaoke stands. Before, half of it was over the edge of the frame at a margin of 0.
- `loadASS()`: a turned or sheared line turns as one, about its anchor, and not each word on its own. A drawing also turns about its anchor. A line that starts to turn with `\t(\frz30)` does not jump any more.
- `loadASS()`: `\fscx` and `\fscy`, and `ScaleX` and `ScaleY` of a style, scale the text. They did nothing.
- `loadASS()`: the words of a line have the whole space of the font between them. It was too narrow, for example before an "l".
- `deckFromMarkdown()`: a slide that is too long or too wide is made smaller, so that it fits in the frame, down to half the size. One that is longer than that gives a warning, and its end is below the frame. Tall code does not cover what is above it.
- `voiceover()` with word timings: a bookmark after a word that the voice spells out, as in "3 <bookmark mark='e'/>euros", can no longer fire on the last letters of "three" (#174).
- A scene that brings its own camera, such as a `ThreeDScene`, is seen through it in a page and in Studio too: `Player`, `<manim-player>`, `play()` and the recorders drew it flat, as if seen from above. The same in WebGL with `mode: "2d"`. A camera object as the `camera` option is used as it is, as in Node.
- Studio: an edit of a mobject's own `update()` leads to the step where it is, not to the one after it.
- A render of some animations (`-n`) leaves out the `moveCamera()` of a `ThreeDScene` outside the range. It was in every excerpt, in full. A `moveCamera()` belongs to the `play()` or `wait()` before it.
- `zoomInTransition()` takes `overlap` and `timing`, like the other transitions. It left them out without a word.
- `ArrowTriangleTip`, `ArrowCircleTip` and `ArrowSquareTip` on an arrow or a line are outlines, as in Manim CE and as they are alone. They were drawn filled, like `ArrowTriangleFilledTip` and the others. A tip class of your own that extends `ArrowTip` needs `fillOpacity: 1` now to be filled: with `strokeWidth: 0` it can't be seen without it.
- `DoubleArrow` takes `tipShape`, as `Arrow` does. It was ignored.
- `play()` with `loop: true`: each round begins with the camera as it was at the start, also one that you gave. From the second round on it was where the round before had left it.
- WebGL says that it cannot draw a `ZoomedScene`, and what to use. The error was "mob.getSubpaths is not a function".
- `compileExpr()`: names such as `constructor` are unknown names. They gave something that is not a number.
- `MathTex` and `Tex`: `\color` and `\textcolor` color their part, with the names, mixes (`red!50!blue`) and models (`[HTML]{FF8800}`) of xcolor, and `\definecolor`, also inside a macro such as `\newcommand{\hl}[1]{\textcolor{red}{#1}}` and in the preamble of a `TexTemplate`. They did nothing (#153). A `\definecolor` counts for its own text. In a `Tex`, a macro of yours gets its argument as text, and only the argument: `a \hl{b} c`. For the same reason a command that MathJax does not know is red now.
- `MathTex` and `Tex`: TeX that MathJax cannot read gives a warning with its message. Before, a white bar was drawn without a word. `\grave` is as high as `\acute` (#153).
- `Tex`: `&`, `_`, `^`, `%` and `#` in a text are drawn as they are. They gave a white bar, or cut off the text (#153).
- `Tex`: letters with an accent, as in `café` or `caf\'e`, are drawn. They were missing. A sign that MathJax's font does not have is named in a warning (#153).
- `MathTex` and `Tex`: the middle of a stretched sign is in its place and has its length. The pieces of a tall bracket had gaps, and the line of `\underline` was longer than the text (#153).
- `MANIM_JS_VERSION`, and with it the provenance in `toVideoObject()` and `toIIIFManifest()`, named version 1.6.0. Now it is that of the package.
- A transition or another animation of everything in the scene after `tweenSignal()`, `tween()` or `springTween()` failed with "interpolate is not a function".
- `loadVideo()`: the last frame of a video without a length, in an element that was at its end already, was missing now and then on a busy computer.
- `graph.animate.changeLayout()`: arrows that got thinner in a small layout get their width back in a larger one.
- `DiGraph`: a new `edge.tipLength` is there after the next `updateEdges()`, not only when an end of the edge moves.
- `format: "svg"` with a `ThreeDScene`: it is drawn from where the camera of the scene is. Before it was drawn flat, as if seen from above. What is fixed in the frame or in its orientation is upright and on top, as in the other renderers (#144).
- `Transform` between `DotCloud`s with different numbers of dots ends with all the dots of the target (#162). Before, it kept the number of the first one.
- `Graph` and `DiGraph`: `vertex_type: LabeledDot` puts the label into the dot, as in Manim. It was an error.
- A render of some animations (`-n 3,5`, `fromAnimationNumber`, `uptoAnimationNumber`) has its sounds at the right pictures. They were as late as in the whole video, so most excerpts were silent or much too long. A sound that began earlier goes on in the middle, and the sound ends with the picture. With `saveSections`, each section has its own pictures, and sections outside the range are left out.

## 0.31.0 — 2027-01-02

**Some scenes look different, and some wrong options that were ignored are errors now.** Most scenes need no change. In short:

| | Before | Now | Way back |
|---|---|---|---|
| A part of a group that comes in again with `FadeIn(part)`, `scene.add(part)` and the like (#540) | drawn twice | drawn once | none; for a second one on top, add `part.copy()` |
| A plain group of which a part comes in with `scene.add(part)` or `FadeIn(a, b)` (#540) | stays one mobject of the scene | taken apart, and its own updaters stop | `scene.add(group)` afterwards, or put the updater on the members |
| Lines of `Graph`, `DiGraph` (#141) | above the vertices and labels | below them | `graph.getEdgeMobjects().forEach((edge) => edge.setZIndex(1))` |
| Arrows of `DiGraph` (#141) | end 0.25 from the middle of a vertex | end at its outline, or at that of a larger label | none; `edge_config: { buff: 0.1 }` leaves a gap |
| A `layout` of a graph that is not known (#141) | the spring layout | an error | `layout: "spring"` |
| Options of the commands that are not known, have no value, or have a number that cannot be used (#543, #546) | ignored | an error | correct or remove them; options for your scene go after `--` |

### Added

- `-p` and `--preview` are `--open`, as in Manim, so `-pql` opens the video when it is done (#543). The `p` did nothing before.
- `ECMANIM_WEBHOOK_SECRET` in the environment gives `submit --webhook` its secret (#543).
- `BarChart`: `barWidth`, `includeBarNames`, `labelConstructor`, `getBarValueLabels()` and `updateColors()`. `SampleSpace`: `completePList()` and the braces and labels of Manim (#141).
- `Graph` and `DiGraph`: the layouts `tree`, `partite`, `spiral`, `spectral` and `kamada_kawai`, a function as layout, `changeLayout()` and `Graph.from()` (#141).

### Changed (breaking)

- A part of a group that is in the scene and comes in again is drawn once (#540). Before, it was drawn twice, so that the edges of a text looked too heavy, and a part that faded in was seen from the first frame.
  - `FadeIn(part)`, `Create(part)` and the like leave it in its place in the group.
  - `scene.add(part)`, `bringToFront(part)` and several in one `FadeIn(a, b)` put it on top. This takes a plain group apart, as `scene.remove(part)` does: its members are in the scene on their own then, and **the group's own updaters do not run any more**. `scene.add(group)` brings the group in again.
  - `scene.replace()` and the transforms that put something in the place of something else take it away from where it was.
- `render`, `plan`, `submit` and `serve` end with an error when a number cannot be used, before the scene is loaded (#546). These were ignored before: `-r 1920` gave the default size, `-n a,b` rendered the whole scene, and `--workers` without a number rendered without workers. `render()` and the other functions throw a `RangeError` that names the option. `-n 2,-1` renders to the end.
- An option that a command does not have, or one without its value, is an error with exit code 1, or 2 for `inspect`, and the message names the closest option (#543). It was ignored before. An empty value is an error too, as in `--scene ""` from a shell variable that is not set. A scene that reads options of its own needs them after `--`: `ecmanim render scene.ts Intro -- --myopt`.
- The edges of `Graph` and `DiGraph` are drawn below the vertices and their labels, as in Manim, and come first in `graph.submobjects` (#141). To have them on top: `graph.getEdgeMobjects().forEach((edge) => edge.setZIndex(1))`.
- The arrows of a `DiGraph` go from the outline of one vertex to the outline of the other, on the line between their middles, also after `updateEdges()` and for large vertices (#141). Before, they ended 0.25 from the middle. A label that is larger than its vertex counts as part of it. For a gap: `edge_config: { buff: 0.1 }`.
- A `layout` name that `Graph` does not know is an error. Before, it gave the spring layout (#141).

### Changed

- A `Text` with the same words as one before is made about five times as fast, also in another color or size (#171).
- A `wait()` in which nothing moves looks for updaters once, not in every frame, when a video is rendered (#170).
- Taking many parts out of a shape is much faster (#540): for 4000 of them about 1 ms, before 140. Many `ReplacementTransform`s in one `play()` take longer to start and end than before: 375 ms for 2000 of them, before 160.

### Fixed

- `loadASS()`: the words of a line stand on one baseline, and karaoke keeps the spaces between its words. Each word was centered by its own box, and "one two three" came out as "onetwothree".
- `scene.replace(a, b)` with both in one group or shape leaves `b` there once. It was there twice, so it was drawn twice and moved twice as far.
- `deckFromMarkdown()`: a heading, text or bullet that wraps does not overlap what comes after it.
- Windows: a render does not fail when another program, such as a virus scanner, has the finished video open for a moment (#177).
- The examples in the skills run as they are written; two of them had examples that could not (#176).
- `submit --webhook-secret` is sent to the server (#543). Only `--webhook_secret` was. Without `--webhook` it is an error.
- The render service makes its queue database, which holds the webhook secrets, readable by its owner only, also one that is there already (#543). A data folder that it makes is for the owner only, too.

## 0.30.0 — 2027-01-01

### Changed (breaking)

- Needs Node 26 or newer.

## 0.29.1 — 2027-01-01

### Fixed

- A part that fades out because the target of its shape does not draw it, as after `Restore` of a state without it, is out of the shape then and can come in again with `FadeIn` or `add()` (#554). Before, it stayed in the shape and was transparent. After a plain `VGroup` has turned into a target with one member out, moving the group brings that member back with its full opacity, as after `FadeOut` of a member.
- A part that `become()` gave a shape does not fade out in the next `Transform` into a copy, and a part that is out of one shape and drawn in another stays when the other one moves (#553).
- A shape that lost a part and is used in one scene after another does not keep the other mobjects of those scenes in memory (#554).
- Windows: when a render ends early, no unfinished file comes after it. An `ffmpeg` that is only a launcher, as Chocolatey installs it, is ended together with the program it started (#549).
- MCP server: error messages leave out the folders before they are shortened, and say so when one very long line was left out. Cleaning up looks at the output folder before each file (#547).

## 0.29.0 — 2027-01-01

**This release takes over the defaults of Manim CE. Many scenes look different, and some take another time.** Each line of the tables says what
it was, what it is now, and how to get the old picture back.

### Changed (breaking)

**What moves things, or changes when they happen**

| | Before | Now | Way back |
|---|---|---|---|
| `Axes` (#138) | centered with labels, ticks and tips | the middle of the two ranges is at the center | `shift()`; what is placed with `c2p()` moves along |
| Numbers of a `NumberLine` and of axes (#138) | at a fixed place below; those of a y-axis on the axis | 0.25 from the line, those of a y-axis on its left, those of a `NumberPlane` 0.1 away, down to the right | `lineToNumberBuff` and `labelDirection`, on the line or in `yAxisConfig`; not exactly the old places |
| `NumberLine` without a range (#128) | -5 to 5 | -7 to 7 | `xRange: [-5, 5, 1]` |
| `PolarPlane` (#140) | radius of 3 on a width of 6; 20 lines for radians, 12 for degrees | radius of 4; 20 lines for radians, 36 for degrees | `{ size: 6, radiusMax: 3 }`, for degrees also `azimuthStep: 12` |
| `arrangeInGrid()` (#134) | equal cells; too few cells were ignored | each column and row has the size of its own members; too few cells are an error | `uniformCells: true` |
| `DecimalNumber`, `Integer` (#155) | canvas text | outlines of the same size, in the font of `Text`. Their boxes are those of the digits, so a neighbour moves a little, and a `DecimalMatrix` or `DecimalTable` is smaller | `RasterDecimalNumber`, `RasterInteger` |
| `DoubleArrow` (#127) | from end to end | a `buff` of 0.25 | `buff: 0` |
| `Brace` and the like (#151) | a stroked line, 0.32 deep | filled, 0.27 deep | `glyph: "stroke"`, on `BraceLabel` in `braceConfig` |
| `Create`, `Uncreate` of a group (#320) | the rate function goes over the whole time | each member has its share of the time and is eased by itself | none; start and end look as before |
| `Uncreate` of a group (#320) | the last member goes first | the first one | reverse the group |
| `lagRatio` on `.animate`, `Transform`, the fades, `Rotate`, `Indicate`, `Homotopy`, `ShowPassingFlash` (#144) | no effect | staggers the members | leave it out |
| `AddTextLetterByLetter`, `RemoveTextLetterByLetter` (#324) | eased; a letter shows at the end of its share | linear; at the start of its share | `rateFunc: smooth, intFunc: Math.floor` |
| `Broadcast` (#424) | eased as a whole; a mobject without a fill got one | rings eased one by one, without a fill | none |
| `Wiggle`, `ApplyWave`, `FocusOn` (#143) | 1 second; `ApplyWave` a sine | 2 seconds; one ripple | `runTime: 1`; `wavelength: 1` |
| `play()`, `wait()` (#183) | each rounds its own number of frames | they end on the frame grid of the scene clock, so sound and picture stay together | `frameRounding: "segment"` |
| `play()` of something that is not in the scene (#508) | not drawn | added, and it stays unless the animation removes it | none; do not animate it, or give it an opacity of 0 |
| `scene.remove()`, also at the end of a fade or a `ReplacementTransform` (#527) | took out only what was added by itself. Members of a group, and what a new group was put around, came back at full strength after a fade | takes out the members of a group too, and a part out of its group; the rest stays in its place. More below | none; remove or fade only what is to go |
| `scale()`, `setWidth()` and the like of a group with a `DotCloud` (#484) | only the centers moved | the radii are scaled too | `scale(factor, { scaleRadii: false })`; none for `setWidth()` |
| `Cone`, `Cylinder` of which only a part is built (#269) | caps at full height | caps at the ends of the part, which sits where it is on the whole | none |

**What looks different**

| | Before | Now | Way back |
|---|---|---|---|
| `NumberPlane` (#128) | grid lines 1 wide, ticks on the axes | 2 wide, no ticks | `backgroundLineStyle: { strokeWidth: 1 }, axisConfig: { includeTicks: true }` |
| `DashedLine` (#132) | 15 dashes | dashes of 0.05, so more on a longer line | `numDashes: 15` |
| `Arrow`, `DoubleArrow`, tips of axes (#127) | the shaft goes to the point of the tip | it stops at the base of the tip | none |
| `Arrow` with `pathArc` (#133) | straight with the default `buff` | curved, and the tips point along the curve, also those of `DoubleArrow` | leave `pathArc` out; none for the tips |
| `Line`, `Arrow` with `pathArc` after `putStartAndEndOn()` (#133) | straight | keeps its curve | `setPointsByEnds(start, end)` |
| `Star` without `innerRadius` (#267) | almost a polygon | as sharp as in CE | `innerRadius`: 0.8507 of the outer radius for 5 points, 0.8660 for 6, 0.924 for 7 |
| `Union`, `Intersection`, `Difference`, `Exclusion` (#150) | polygons | smooth curves | `{ curves: false }` |
| Rounded corners, boxes of diagrams too (#149) | a bevel | arcs | none |
| Negative numbers, on axes and of `DecimalNumber` (#138, #155) | a hyphen | a real minus, which is wider; on axes the digits are under the tick | `labelConstructor`; `RasterDecimalNumber` |
| `plot()` (#139) | straight pieces, or a curve made of them | a `ParametricFunction`, smooth through its samples; a corner or a jump swings past | `useSmoothing: false`, or `discontinuities: [x]` |
| `plot()`, `plotImplicitCurve()` (#139) | `strokeWidth`, `fillOpacity` and so on had no effect | they are used | leave them out |
| `getRiemannRectangles()` (#139) | one blue, `dx` of 1 | `dx: 0.1`, blue to green, black borders, areas below the axis in the inverted color | `{ dx: 1, color: "#58C4DD", blend: true, showSignedArea: false, widthScaleFactor: 1 }`; with an array of colors also `gradient: false`; for a graph on a part of the axis also `xRange` |
| `getSecantSlopeGroup()` (#139) | a fixed `dx` | a tenth of the axis, and the length, the colors and the size of the labels of CE | `dx`, the length and the colors; one alone does not do it |
| `Variable` with a string (#136) | label and "=" are plain text | TeX, as large as the digits. Several words lose their spaces, `_ % #` have their meaning in TeX | `new Variable(1, new Text("x"))` |
| `Flash` (#143) | white, further out | yellow, closer, thinner, a flash along each ray | `{ color: "#FFFFFF", flashRadius: 0.3, lineStrokeWidth: 4, timeWidth: null }` |
| `Circumscribe` (#143) | drawn, then faded | a flash runs around | `fadeOut: true` |
| `BackgroundRectangle` (#157) | black | the color of `config.background` | `color: BLACK` |
| `setColorByGradient()` of a group (#134) | drew nothing | the members in sequence | none needed |
| Colors of the WebGL renderer (#360) | lighter than those of the Canvas renderer | the same | `threeRenderer.renderer.outputColorSpace = THREE.SRGBColorSpace`; it does not restore the strength of the two default lights, which was 1.0 and 0.35 |
| WebGL scenes with light mobjects of their own (#360) | | darker | give the lights more intensity |

**What matters to some code**

- `Sphere` and `Cylinder` have the u and v of CE (#156). Swap `uRange` with `vRange` and the two numbers of `resolution`; on a sphere, an old polar range `[a, b]` becomes `vRange: [Math.PI - b, Math.PI - a]`. On a sphere with an even number of rows the two checkerboard colors change places. `Line3D` with a `[u, v]` resolution follows `Cylinder`.
- `DecimalNumber` and `Integer` are no `RasterText` any more. `weight`, `slant` and the names of system fonts have no effect; register the font file, or use the raster classes. They cost more per frame, which matters from some hundred changing numbers on. `indexLabels({ raster: true })` builds `RasterInteger`. Without a vector font they still are canvas text (#155).
- `Variable` with a string needs `await initMathTex()` first in the browser and in a script without a scene (#136).
- `plotImplicitCurve()` returns one path, not a group of lines; there is no way back (#139).
- The last of the `points` of an arrow is the base of its tip; `getStart()` and `getEnd()` give the ends with the tips (#127).
- `getSubAlpha()` takes the time before easing and returns the eased value. An animation class of your own that calls it must not ease the time itself (#144).
- When a part is taken out of a group, the other members take the place of the group in `scene.mobjects`. The group object keeps all its members, but its updaters do not run any more, and what you add to it is not drawn, until you add the group again (#527).
- Three things of `scene.remove()` are not as in CE (#527). A shape with an outline of its own stays when something that was added to it is removed; CE takes the shape out too. The part stays in its `submobjects`, moves with it, and is drawn again when it is added itself, or when the shape comes in again after it was gone. Moving, grouping or adding a shape that is there does not bring it back (#541). A shape that turns into another one turns into what that one draws (#548): a label that is out fades in when the target of `Transform`, `MoveToTarget` or `ReplacementTransform` has one there, and a label that is out of the target fades out. With `.animate.shift()`, `generateTarget()` or a copy of the shape made while it is out, it stays out. `restore()` and `Restore` go back to what the shape showed at `saveState()` (#552): a label that was there comes back, and one that was out then goes, also when it has come in since. `scene.replace(label, other)` is an error when the label was taken out of the scene, as for anything that is not there; 0.28.0 replaced it. A group that is added again is whole and in its old place. `scene.remove(new VGroup(a, b))` takes out `a` and `b` when they are in the scene on their own; CE leaves them.
- If you draw a scene yourself, give the renderer `scene.mobjects` itself, not a copy: the list knows which parts of a shape are out (#527).

### Added

- `Unwrite`: `reverse: false` lets the first glyph go first (#144).
- `addTip()`, `addBothTips()`, `hasTip()`, `getTip()`, `getTips()`, `popTips()` and `resetEndpointsBasedOnTip()` on every `Line` and `Arc`, through the class `TipableVMobject` (#133).
- `-c` takes a `manim.cfg` of Manim CE, and the config has `output_file` and `background_opacity` (#146).
- `ecmanim render` of a file with several scenes asks in a terminal which ones to render; elsewhere a note says which one it is (#146).
- A seed for the random numbers of a scene: `new Scene({ seed })`, `--seed`, the config key `seed`. `randomColor()`, `randomBrightColor()`, `shuffle()`, `RandomColorGenerator` and the new `random()` follow it, also with `--workers`. `Math.random()` does not (#146).
- `verbosity`, `progress_bar`, `log_to_file` and `log_dir` in the config and as options of `ecmanim render`: levels for the messages, a bar in the terminal, and a log file with one JSON object a line. The defaults print what was printed before (#146).

### Changed

- `--name=value` works for every flag of `ecmanim`. It was ignored, so a script with `--format=gif`, `--write_all=true` or `--fps=-5` now does something else: the first two are used, the last is an error (#146).
- `-t` and `transparent: true` give a fully clear background also when the config has a `background_opacity`, as in Manim CE (#146).
- `ecmanim render` says so when `-o` is not used because several scenes are rendered (#146).

### Fixed

- `ecmanim` and `ecmanim-py2ts` start on Windows, and from a folder with a space or another special character in its name; text as outlines finds a font on Windows (#517).
- A render whose cached segments are removed by another process while it runs ends with an error that names the missing segment. It used to give a shorter video without a word (#483).
- `loadVideo()` could leave out the last frame of a file that does not say how long it is (#521).
- After a yoyo `Repeat` over a `Succession` with a `ReplacementTransform`, the source is still there. It showed until the last frame of the way back and was gone then (#536).
- `ecmanim inspect --json`, `plan` and `cfg` give clean JSON when the scene prints something with `console.log()`; that goes to stderr now (#146).
- A video whose first `play()` or `wait()` has one or two frames says its right length. It was two frames too short, with a wrong frame rate; all frames were there (#500).
- Windows: a render that fails reports the error of the scene, not that its unfinished file is still locked (#528).
- MCP server: a run ends with everything it started on Windows too, at the time limit and when the client goes away. Links and junctions in place of the output file or folder are refused on every system, and messages do not show local paths in file URLs (#544).

## 0.28.0 — 2026-12-31

**Two things look different in existing scenes, see "Changed (breaking)":** `-t` really makes the background transparent now,
and the tags of `MarkupText` style their own text only. Each line there says how to get the old picture back.

**Pictures that change:**

- Everything rendered with `-t` or `transparent: true` and no background of its own: the background is clear. It was black (#350).
- `MarkupText` with tags: each tag styles only its own text, and the tags listed under "Added" were ignored before (#137).
- `ShowPassingFlashAround`, `ShowCreationThenDestructionAround` and `ShowCreationThenFadeAround` around a mobject that moves meanwhile: the rectangle moves with it. A mobject that was moved between making the animation and `play()` gets its rectangle at the new place too (#163).
- A `ReplacementTransform` or `Code.edit()` of a mobject that is part of a group: the source is not drawn beside the target any more, and the target moves with the group from then on (#369). A target that was on screen already is drawn once, not twice (#497).
- A mobject that moves with `pathArc` to a place at another height along the axis, which only a 3D scene shows: it gets there evenly, not with a jump at the end (#492).
- `Circumscribe`, `Flash` and other highlights about one glyph of a label with a fixed orientation (#496).

### Changed (breaking)

- `-t` and `transparent: true` make the background transparent, as in Manim CE, unless `--bg` or `background` is given (#350). For the old picture, give `--bg black`, or `background: "#000000"` in code. The `background` of a config file or a style becomes clear too. `-t --bg red -f svg` keeps the red background; it was left out.
- A tag in `MarkupText` styles only the text inside it, not every equal piece of text (#137). For the old picture, put the tag at each place, or colour every occurrence with the option `t2c`. `&lt;` is shown as `<`; for the old text write `&amp;lt;`. A tag that is not closed does nothing.

### Added

- `Text`: `t2f`, a font for each occurrence of a substring (#137).
- `MarkupText`: `<u>`, `<s>`, `<sub>`, `<sup>`, `<big>`, `<small>`, `<tt>`, `<color>`, `<gradient>`, font and size in `<span>`, nested tags, and `&lt;` and the like (#137).
- `Paragraph`: `setAllLinesAlignments()` and `setLineAlignment()` (#137).
- `ecmanim render --dry_run` (`dryRun`) draws every frame and writes nothing; `--zero_pad` (`zeroPad`) sets the digits in the names of a sequence; `--media_dir` says where the videos go; `--open` opens the result (#146).
- `ecmanim cfg show`, and `ecmanim cfg export [dir]`, which keeps a file that is there unless `--force` is given (#146).
- Long flags of two words can have a hyphen: `--save-last-frame` is `--save_last_frame`. Most of them were ignored with a hyphen (#146).

### Changed

- The rectangle of `ShowPassingFlashAround`, `ShowCreationThenDestructionAround` and `ShowCreationThenFadeAround` follows the mobject, as in ManimGL (#163). To keep it in its place, give `suspendMobjectUpdating: true`.
- `pathArc` and `pathAlongArc()` also move along the axis, evenly, when start and end are at different heights (#492). With the default axis nothing changes in a flat scene.
- `ecmanim cfg` with a word that it does not know is an error (#146).

### Fixed

- `--format gif --encoder js`, `GifEncoder` and `recordGif()` keep transparency: a pixel is clear below 50 % alpha and opaque from there up, as with ffmpeg. The background was black (#350, #498).
- The target of a `ReplacementTransform` takes the place of the source in its group (#369). It was added beside the group, and the source stayed. A target that was on screen already leaves its old place (#497).
- The target of a `ReplacementTransform` in a task of `scene.spawn()` comes into the scene (#369).
- `Circumscribe`, `Flash` and other highlights about one glyph of a label with a fixed orientation, or about a part of a group that is fixed in the frame, are drawn where the glyph is (#496).
- A sound with more than two channels, such as a 5.1 file, is delayed as a whole (#480). Only its first two channels were.

## 0.27.0 — 2026-12-30

Mostly fixes, but some of them change what existing scenes look like: read "Changed (breaking)" before you upgrade.
New are `fixOrientation()` on any mobject, a list of the registered fonts, and a command for the partial cache.

**Pictures that change:**

- Curves of `Axes.plot()`, `getGraph()`, `plotParametricCurve()` and `plotPolarGraph()` whose range is not a whole number of steps: they have a last piece, up to the end of the range. With the default range of the last two, a full turn, the curve now closes. What `bindGraphToFunc()` and `reprojectCurve()` make from such a curve of `plot()` has the last piece too (#402).
- What is placed with `polarToPoint()`, `pr2pt()`, `coordsToPoint()`, `c2p()`, `pointToPolar()`, `pt2pr()` or `reprojectCurve()` on a `PolarPlane` that was moved, scaled or turned before: it is on the plane now, not around the origin of the scene. A shift that the scene adds by hand comes on top of that (#413).
- Scenes that give options, such as `runTime` or `rateFunc`, to `FadeToColor`, `Shift`, `MoveTo` or `ScaleAnim`: the options count now, so such a scene can get longer or shorter (#420).
- `MoveTo` with options: the middle of the mobject goes to the point. It was the lower left corner (#420).
- `AnimatedBoundary` around a shape with a hole or with several contours, such as a ring or the letter B, and what is drawn with `getSubcurve()` or `pointwiseBecomePartial()` from such a shape: the lines from one contour to the next are gone (#443).
- A WebM file that does not say how long it is, shown with `loadVideo()` in the browser: it plays. It was one still picture (#462).
- Groups that have a `DotCloud`, `GlowDot` or `TrueDot` in them, placed with `arrange()`, `nextTo()`, `toEdge()` and the like: the dots no longer overlap what is next to them (#473). Sizes and turns too: `setWidth()` and the like count the radii, but scaling a group leaves them, so `setWidth(1)` on two dots of radius 0.4 gives 1.51 (their centres were exactly 1 apart; #484). With dots of different sizes the centre of the group is at another place, so `Rotate` turns it along another path.
- Formulas and groups given to `addFixedOrientationMobjects()`: they keep their shape. Each glyph was placed by itself, along a slanted line (#482).

### Added

- `Mobject.fixOrientation()`, `unfixOrientation()` and `isFixedOrientation()`: what `ThreeDScene.addFixedOrientationMobjects()` does, on the mobject itself (#160).
- `Text.fontList()`, the names given to `registerFont()`, and the option `warnMissingFont` of `Text`, which warns once when `font` is a name that is not registered (#137).
- `ecmanim cache list [dir]` and `ecmanim cache clear [dir]` show and empty the partial cache, and `--clear-cache` is another name for `--flush_cache` (#146).
- `ApplyMethod` takes `pathArc` and `pathFunc`, as `Transform` does, in options marked with `_animConfig: true` (#420).

### Changed (breaking)

- `Axes.plot()` and `plotParametricCurve()`, and `getGraph()`, `plotPolarGraph()`, `plotDerivativeGraph()` and `plotAntiderivativeGraph()`, which use them, draw to the end of the range, as in Manim CE and as `ThreeDAxes` does (#402). With `tRange: [0, 1, 0.3]` the curve ended at 0.9. When the range is a whole number of steps, and for `plot()` without a step of its own, nothing changes. The function is now also called at the end of the range: where it has a pole there, as `Math.tan` at `Math.PI / 2`, the last point is very far away. To keep the old curve, end the range at its last whole step: `[0, 0.9, 0.3]`; for the default full turn, `[0, 6.28, 0.02]`.
- The methods of `PolarPlane` follow a plane that was moved, scaled or turned, as in Manim CE and as `Axes` does (#413): `polarToPoint()` (also `pr2pt`, `coordsToPoint`, `c2p`) and `pointToPolar()` (also `pt2pr`) counted around the origin of the scene, at the first size of the plane. For a plane that was not moved nothing changes. Take away a shift, scale or turn that was added by hand to make up for it. To keep the old points, ask a plane that stays where it was built: `const still = plane.copy()` before the first move, then `still.polarToPoint(r, a)`.
- `FadeToColor`, `Shift`, `MoveTo` and `ScaleAnim` use their options: `runTime`, `rateFunc`, `remover`, `timeSpan`, `pathArc` and the rest (#420). They were given to the method that is animated, and did nothing; `MoveTo` took them for the edge to align. `lagRatio` is stored, but has no effect on the picture yet. Without options nothing changes. To keep the old picture, leave the options out, and for `MoveTo` play `mob.animate.moveTo(point, [-1, -1, -1])`. A number option that is not a number is a `TypeError`, as with the other animations.
- A range that runs backwards with a negative step, such as `xRange: [1, 0, -0.1]` for `plot()`, or with `NaN` as an end, is a `RangeError` (#472). It gave an empty curve. `plotDerivativeGraph()` refuses such ranges too. Give the smaller end first and a step above 0.

### Fixed

- A step of 0 or below, or an end at infinity, in the range of `plot()`, `plotParametricCurve()`, `plotPolarGraph()`, `getRiemannRectangles()`, `ArrowVectorField`, `StreamLines`, `LinearWave` or `StandingWave` is a `RangeError`. It ran until the memory was full (#472). `plot()` over a range from a number to itself, such as `[2, 2]`, gives one point, and a wave with `xRange: [a, b]`, without a step, takes the default step, 0.1.
- `pointwiseBecomePartial()` and `getSubcurve()` keep the contours of an outline apart, as in Manim CE (#443). They made one contour of all, with curves across the gaps. The part from 0 to 1 is a copy of the outline as it is. Shapes with one contour stay as they are.
- A video with sounds (`addSound()`, narration) keeps its whole sound track (#461). Now and then, on a busy machine, ffmpeg wrote only the last hundredth of a second of it, or let a single sound begin too early, and reported no error.
- `loadVideo(url, { mode: "precapture" })`, which `"auto"` also uses for WebM, gives every frame of a file that does not say how long it is, such as a WebM file from a live recording (#462). Chromium says `Infinity` for its length, and only the first frame was read. When the end does not come within 30 s, as with a stream that has none, there is an error that says so. A camera is still one picture.
- The bounding box of a group counts the size of the dots of a `DotCloud` in it, not only their centres (#473).
- `inspectFrame()`, `ecmanim inspect` and `measureBounds()` measure a `DotCloud`, radii included. They took it for something that is not painted (#162). A cloud that is cut by the edge of the frame is now reported.
- A formula or a group with a fixed orientation is placed as one, by its own centre, as in Manim CE (#482). `removeFixedOrientationMobjects(group)` clears the flag of the whole group.
- `--max_files_cached` and `prunePartialCache()` delete only files with the names that a render gives its partials, not another movie in a folder named `partial` (#146).

## 0.26.0 — 2026-12-27

Only fixes, but some of them change what existing scenes look like. **Ordinary H.264 files show other frames in the browser:**
`loadVideo()` showed most files with B-frames, which is what ffmpeg writes by default, two frames late and left out their last two.

**Pictures that change:**

- Which frame of an MP4 or MOV file `loadVideo()` shows in the browser at a time, when the file has B-frames, was cut without encoding it again, or its picture begins later than its sound (#437).
- Every frame but the first of a video that `loadVideo()` could not seek, as from a web server that does not answer range requests (#459).
- What is drawn with `getSubcurve(a, b)` when `a` is greater than `b` and the outline is closed (#443).
- The fraction bar of `mathTexDvisvgm()` with PDF output and a color, beside a `strokeWidth` or `fillOpacity` (#438).

### Fixed

- `getSubcurve(a, b)` with `a > b` goes through the start of a closed outline, as in Manim CE: from `a` to the end, and on to `b` (#443). It gave a point.
- `loadVideo()` with WebCodecs, the default for MP4 and MOV files, counts the times of a clip from where it begins, and stops where it ends, as the video element does (#437). It took the times in the file and ignored its edit list: frames were late, and what was cut away was there. The length of a file in fragments no longer depends on `fps`.
- `loadVideo(url)` gives every frame of a video whose web server does not answer range requests (#459). Chromium cannot seek such a video, and every frame was the first one. The file is read into memory for that; a video element that is passed in gives an error that says why.
- `loadVideo(element)` ends with an error when the video has no source, when none of its `<source>` elements can be loaded, or when its source is taken away before the metadata is there (#439). It never returned. Set the source before the call, or in the same turn; set later, it comes too late now.
- `mathTexDvisvgm(tex, { color, strokeWidth })` leaves a fraction bar from a PDF as thick as it is, as without a color (#438). `fillOpacity` goes for the bar too when there is a color.

## 0.25.0 — 2026-12-26

An option for the limits of a Lottie file, and `record()` in Firefox. Nothing breaks.

**Pictures that change:**

- An SVG file of more than 400,000 characters, much of it not shapes, in which a clip path is over the limit. A warning says so.

### Added

- `loadLottie(json, { limits })` sets how much of a Lottie file is drawn: `layers`, `starPoints`, `points`, `repeatedShapes` and `repeatedPoints`. The defaults are the limits of 0.24.1. They are whole numbers; a value that is not a number of 1 or more counts as not given.

### Fixed

- `record()` in Firefox writes each frame of the scene, and a file as long as the scene, with `ecmanim/browser` and `ecmanim/browser-three` (#444). It wrote one picture a second and up to 3 s too much. A page that draws more than Firefox can encode, such as 3840x2160 at 60 fps, still loses frames.
- `record()` begins the file at the first frame. When that took long to draw, as with WebGL, the frames after it were too fast and the file too short; in Firefox, time before the first frame, such as loading a font in `construct()`, was in the file as a still or empty picture.
- `record({ audio: true })` waits up to 5 s for the sound output to start, not 1 s: some start slowly.
- SVG: the limit for clip paths grows with the shapes and points of a file, not with its length, so a comment does not change what is drawn.

## 0.24.1 — 2026-12-26

Only fixes.

**Pictures that change:**

- The fading outline of `AnimatedBoundary`, which has all its sides now (#440).
- SVG and Lottie files that are over one of the limits below. A warning says so.

### Fixed

- `getSubcurve(a, 1)` and `pointwiseBecomePartial(mob, a, 1)` go to the end of the outline (#440). They left out its last curve, so `new Square().getSubcurve(0, 1)` had three sides. The fading outline of `AnimatedBoundary` now has all its sides, which changes its picture. The whole of an outline from a file, `getSubcurve(0, 1)`, is open or closed as that is.
- Large SVG files are read faster: rules of a `<style>` are found by id, class and element name, and what `<use>` copies, a clip path and inherited values are read once. Elements may be nested to any depth; very deep ones were an error. Clip paths and style rules have a limit for the whole file, for clip paths a higher one in a long file; what is over it is left out, with one warning. Values of more than 1,000 characters are cut, except paths, lists, transforms and names.
- Lottie: a frame has at most 2,000,000 points before the repeaters; small shapes, masks, gradient stops, text, trims and group transforms count too. Masks that subtract or intersect, and inverted ones, count as layers. Groups may be nested 500 deep, and 100 layers in a row may be track mattes of each other. What is over a limit is left out, with a note in `warnings`, also for a star. What a repeater repeats stays when no copies are left. An empty layer entry is skipped, and thousands of layers may be parents of each other; both were an error. Trims over several shapes with many points are faster. A setting for these limits follows in a later version.

## 0.24.0 — 2026-12-26

Only fixes, but some of them change what existing scenes look like.

**Pictures that change:**

- Every `Broadcast`, between its start and its end (#424).
- The first corner of a closed shape without round caps and joins, as in an SVG file with `fidelity: "svg"` (#425).
- A `Transform`, a `ReplacementTransform` or `.animate` with a gradient on one side (#421).
- Where `reflowText` breaks lines of Chinese, Japanese and Korean text (#406).
- Which frames `loadVideo()` shows in the browser (#435).
- SVG files whose shapes use more than 200,000 gradient stops together (#409).

### Fixed

- `ScaleInPlace`, `.animate` and the like inside a `ChangeSpeed` or `TransformAnimations` go on from where the mobject is after the wait of a `play()` with `at` or `offset` (#423).
- Each ring of a `Broadcast` is eased with `smooth`, as in Manim CE (#424). It changed at a constant speed. `{ rateFunc: linear }` gives the old picture.
- The corner where a closed shape begins is drawn like its other corners (#425), also when a path was closed with `Z`; a path that only ends where it began stays open. With `butt` caps, as in an SVG file with `fidelity: "svg"`, a notch was missing there, and with `lineJoin: "miter"` it was round. With round caps and joins, the default, nothing changes.
- `strokeWidth`, `strokeOpacity` and `fillOpacity` work with `mathTex(tex, { renderer: "latex" })` and `mathTexDvisvgm()` as they do with MathJax (#422). They were ignored.
- A `Transform`, a `ReplacementTransform` and `.animate` take over the gradient of the target, or its flat color when it has none (#421). The colors blend on the way. Before, the mobject kept what it had: a plain square became a square of one color, and a gradient never went away. **Scenes with such a `Transform` look different.**
- An SVG file can no longer use up the memory with gradients (#409). Its shapes may use 200,000 gradient stops together; the ones after that have the first color of their gradient, with one warning. The stops of a gradient are read once, also when others refer to it. Shapes with the same gradient now share one `gradientColors` list, so change it with `setColorByGradient()` and not in place.
- The `wrap` step of `reflowText` breaks Chinese, Japanese and Korean text by the width of its characters (#406). It counted characters, and broke lines again that were already broken, so a line could hold one character, and with Latin words in between there was sometimes no result. Lines can break at other places than before.
- `record(Scene, { audio: true })` with a scene of one frame gives a file that plays, in a fraction of a second (#411). At times it was empty, and the call took 10 seconds. Its picture is now seen about 0.1 s, as two frames.
- `loadVideo()` in the browser shows every frame of a clip at its time (#435). Some were there twice in place of the next one, at 30 frames a second every third one. On a busy machine others were too, and the first one could be empty. Reading a clip by seeking now takes about 17 ms for each frame: 30 s for a minute at 30 frames a second. That is `mode: "precapture"`, and in `auto` mode a `<video>` element, a clip that is not MP4 or MOV, or one that WebCodecs cannot decode (no WebCodecs in the browser, `mp4box` not installed, or an unsupported codec). When the browser reports an error while the clip is read, or its source is removed or replaced, `loadVideo()` stops with an error; it never returned.
- An SVG path that goes on after `Z` without a new `M`, as in `M10 10H22V22H10Z l5 5`, is read as SVG says: the next part begins where the closed one began. It was an error.
- A path that goes on with numbers after `Z` is read up to there, as SVG says. The same for a path in which a number is missing or that does not begin with `M`, which was an error for the whole file. Long color and `transform` values that are not valid are read faster, and a `clip-path` that cannot be computed is left out.
- A Lottie file with missing keyframe values or points is drawn; it was an error. Repeaters, stars and nested precomps have limits: 20,000 repeated shapes and 2,000,000 repeated points in a frame, 10,000 points in a star, 10,000 layers. What is over them is left out, for repeaters and layers with a note in `warnings`.
- The flags of an arc in an SVG path need no space after them, as in `a1 1 0 011 1`. Many icon files are written that way; they stopped with an error or were drawn incomplete.

## 0.23.0 — 2026-12-26

**Some existing scenes look different or stop with an error: read "Changed (breaking)" before you upgrade.**
Two changes reach the most scenes: the animations of a `Succession` run one after the other, as in Manim CE,
and a value that is not a number is a `TypeError`, where before the mobject was gone without a word.
New are above all more of the vector scenes, vector fields and `PolarPlane` of Manim CE and ManimGL, `undo()`
and named snapshots, and `mathTex()` with a real LaTeX.

### Added

- `TurnInsideOut` and `FlashyFadeIn` from ManimGL (#163).
- `reorient(theta, phi, gamma, center, height)` on `ThreeDScene` and `ThreeDCamera`, and `setEulerAngles()` on the camera, from ManimGL (#148). They take ManimGL's angles, in which `theta` is 0 in the front view.
- `SpecialThreeDScene` from Manim CE 0.19.0 (#148), with `getAxes()`, `getSphere()`, `getDefaultCameraPosition()` and `setCameraToDefaultPosition()`.
- `moveAlongVectorField`, `moveSubmobjectsAlongVectorField`, `movePointsAlongVectorField` and `AnimatedStreamLines` from ManimGL (#164).
- From Manim CE's vector scenes (#145): `getBasisVectors`, `addBasisVectors`, `getBasisVectorLabels`, `labelVector` and `getVectorLabel(vector, label)` on `VectorScene`; `getUnitSquare`, `addUnitSquare`, `addTitle`, `applyInverse`, `applyInverseTranspose`, `applyFunction` and `applyNonlinearTransformation` on `LinearTransformationScene`.
- `plot` and `plotParametricCurve` on `ThreeDAxes`, and `getVector(coords)` on `NumberPlane` and `PolarPlane` (#140).
- `Slider` from ManimGL (#164): a number line whose tip and number follow a `ValueTracker`.
- Also from CE's vector scenes (#145): `writeVectorCoordinates`, `coordsToVector`, `showGhostMovement`, `lockInFadedGrid`, `positionXCoordinate` and `positionYCoordinate` on `VectorScene`; `addBackgroundMobject`, `addMovingMobject`, `addTransformableLabel`, `getPieceMovement`, `getGhostVectors` and the option `leaveGhostVectors` on `LinearTransformationScene`.
- On `PolarPlane` (#140): the options `azimuthOffset`, `azimuthDirection`, `azimuthCompactFraction`, `azimuthLabelBuff` and `radiusConfig`, and `getCoordinateLabels`, `addCoordinates`, `getRadianLabel`, `plotPolarGraph`, `getArea` and `inputToGraphPoint`. Also the option `zNormal` and `inputToGraphPoint` on `ThreeDAxes`, and ManimGL's `getLinesParallelToAxis` on `NumberPlane`.
- Options from CE for `Axes.getRiemannRectangles` (`gradient`, `strokeColor`, `blend`, `boundedGraph`, `widthScaleFactor`) and `getSecantSlopeGroup` (`includeSecantLine`, `dyLineColor`, `dyLabel`), whose parts are now also properties of the group (#139).
- `GlowDot`, `GlowDots` and `TrueDot` from ManimGL, and `glowFactor`, `setGlowFactor`, `getGlowFactor` and `make3d` on every `DotCloud` (#162).
- `scene.undo()` and `scene.redo()` from ManimGL, off until `scene.undoDepth` is set, one step for each `play()`, `wait()` and `moveCamera()`, and named snapshots: `scene.checkpoint(name)` and `scene.restoreState(name)` (#159).
- `VMobject.setRadialGradient(colors, { center, radius, focus, offsets })` for Canvas and SVG output (#152).
- `SVGMobject` options `shouldCenter` (`false` keeps the middle where the file has it, as CE), `strokeWidth` and `scaleStroke`, and `VMobjectFromSVGPath` from CE (#152).
- `TexTemplateLibrary` and `TexFontTemplates` from Manim CE, `TexTemplate.fromFile()`, and a fixed `body` for a `TexTemplate` (#153). The fonts show only with a real LaTeX.
- `mathTex(tex, { renderer })` in `@johnhenry/ecmanim/node` (#153): MathJax, or with `"latex"` a real LaTeX, and an error when that is not installed.

### Changed

- `mathTexDvisvgmOrFallback()` warns when LaTeX is installed but failed, with the line of the error, before it takes MathJax (#153).

### Changed (breaking)

- A value that is not a number is a `TypeError` that names the argument (#387) in the methods and animations listed under Fixed below, in `stretch`, `nextTo` (`buff`), `arrange`, `play()` (`runTime`), `wait()`, and in the number options of the animations, such as `runTime`, `lagRatio`, `pathArc`, `scaleFactor` or `buff`, and the durations of a `tweenTo()` chain. The same for `NaN` and `Infinity`. The mobject was gone from there on, or the animation had no frames. **A scene in which such a value happened to do no harm stops now.** A string such as `"2"` still counts as a number. Points and directions are not checked. `wait(Infinity, { stopCondition })` and `waitUntil(fn, Infinity)` throw too: give a long finite time, such as `waitUntil(fn, 3600)`.
- Each animation of a `Succession` begins when the one before it is over, as in Manim CE, so it draws the same as separate `scene.play()` calls (#381). Before, all of them began together and the last one hid the others on the same mobject: of `new Succession([new Rotate(a, 1), new FadeOut(a)])` only the `FadeOut` was seen. With different mobjects it looks as before, except when an animation measures something that an earlier one moves, or when a mobject that comes in later is in the scene already: it is seen until its `FadeIn` or `Create` begins. `forwardPass()` of the neural network also looks different: the pulses that still wait for their turn no longer show. An `AnimationGroup` with `lagRatio: 1` still begins all of them together, as Manim CE does, though what it then draws is not always what CE draws. Use it for the old pictures. What Manim CE or ManimGL fixes when the animation is written stays fixed: `a.animate`, `MoveToTarget` and `Restore` go to the target that was made before, `GrowFromCenter`, `GrowFromEdge`, `GrowArrow` and `SpinInFromNothing` grow from the point that was, `Circumscribe`, `Flash`, `FlashAround`, `FlashUnder`, `CircleIndicate` and the flash of `FlashyFadeIn` are drawn where the mobject was, `Broadcast` repeats the mobject as it was, `MaintainPositionRelativeTo` keeps the distance that was, and `TransformMatchingShapes` and `TransformMatchingAuto` pair the parts by the shape they had.
- `scene.restoreState()` throws during a `play()`, `wait()` or `moveCamera()` that has not ended (#159), instead of mixing two states. The `stopCondition` of a `wait()` may still call it.
- `scene.restoreState()` also puts back whether an ambient camera rotation of a `ThreeDScene` was on (#159). A rotation begun after `saveState()` went on turning.
- `SVGMobject` of a file with a `<radialGradient>` or with `<style>` rules such as `.a .b` looks different (#152): the file's own colours come instead of black or the default. Mermaid diagrams can change a little: the message lines of a sequence diagram are 1.5 wide, not 2. `setColor()` and `setFill()` do not show on a part with a radial gradient, as on one with a linear gradient before: `svg.setSheen(0)` first takes the gradients away. See Fixed.
- `mathTexDvisvgm()` runs the `texCompiler` of the template with its `outputFormat` (#153). Both were recorded and not used, so a template that names another compiler than `latex` was set with latex. `{ texCompiler: "xelatex" }` alone is an error now, as in Manim CE: xelatex does not write the default `.dvi`, so add `outputFormat: ".xdv"`. Without a template, and with one that names no compiler, nothing changes.
- TeX runs without shell escape. A template that starts other programs, such as one with `minted`, does not work any more.
- After `a.diffTo(b)` the new tokens on the screen belong to `a`, and nothing done to `b` reaches them (#403). A scene that lets the tokens or lines of `b` glow, move or fade afterwards must use those of `a`. Scenes that remove, fade, move or color `a`, or play a second diff, look different: see Fixed.
- A `VectorDecimalNumber` whose opacity or stroke was set after it was built keeps it when its value changes (#414), so it looks different from then on. Before, the new digits had the style of the options. For the old picture give the style in the options, or call `setOpacity(1)` before the value changes.
- `showSignedArea: true` of `Axes.getRiemannRectangles` inverts the color of rectangles that go down (#139). It was accepted without effect. Leave it out, or give `false`, for the old colors.

### Fixed

- `Swap`, `CyclicReplace`, `FocusOn` and the animations of a rectangle around a mobject, such as `ShowCreationThenFadeAround`, look at their mobjects again after the wait of a `play()` with `at` or `offset`, as `ScaleInPlace` does (#381).
- `PolarPlane` refuses a `radiusMax` that is not finite and a `radiusStep` of 0 or less (#140). It never came to an end.
- `new Rotate(a, { angle: PI })` rotates (#387), as `Rotate(a, angle=PI)` in Manim CE. It gave NaN points, so the mobject was gone and the video black, without an error. The other options can stand in the same object, and without an angle it is `PI`. Also by name now, which is what `py2ts` writes for a Python keyword: `ScaleInPlace(a, { scaleFactor })`, `ChangeDecimalToValue(d, { targetNumber })`, `CountInFrom(d, { sourceNumber })`, `rotate({ angle, axis, aboutPoint })`, `rotateAboutOrigin({ angle })`, `scale({ scaleFactor })`, `setX({ x })`, `setWidth({ width })`, `scaleToFitWidth({ width })` and the same for the other axes, `spaceOutSubmobjects({ factor })`, `roundCorners({ radius })`, `toEdge(UP, { buff })`, `toCorner`, `alignOnBorder`, `setAngle({ angle })` and `setLength({ length })` of a line, and `rate` of `alwaysShift` and `alwaysRotate`.
- In a file from `record({ audio: true })` a sound starts with its picture, however slow the page is (#380). A sound added ahead of time (`addSound(file, { timeOffset })`) came too early on a page that could not draw every frame in time, by seconds in a long scene. A new sound that comes while another is playing is no longer cut at its start there.
- `SVGMobject` draws `<radialGradient>` fills, which came out black, and applies `<style>` rules for elements inside others (`.a .b`, `.a > .b`), which were skipped (#152). Pictures of files that have these change.
- After `a.diffTo(b)`, `a` is the code of `b` (#403): it has the new tokens, as copies, and the new lines and source. So removing, fading out, moving or coloring `a` reaches all of it, and the next `a.diffTo(c)` starts from there. The new tokens stayed on the screen until the end of the video, and a second diff started from the first code.
- `TexTemplate` no longer warns that MathJax does not know `mathrsfs`, whose `\mathscr` it has, and no longer gives MathJax the names of text fonts such as `\rmdefault` (#153).
- `VectorDecimalNumber` keeps the opacity and the stroke that were set after it was built when its value changes (#414). The new digits were drawn at full opacity and without a stroke.

## 0.22.2 — 2026-12-26

### Changed

- In a watermark text, ffmpeg expands only `%{pts}`, `%{n}`, `%{localtime}`, `%{gmtime}` and `%{pict_type}`. Others, such as `%{eif:n:d}`, `%{e:...}`, `%{expr...}` and `%{metadata:...}`, were expanded before and are now drawn as they are written.
- The margin and the font size of a watermark must be numbers, as their types say. An ffmpeg expression such as `"w/10"` worked before and is an error now.

### Fixed

- `record({ audio: true })` keeps the end of the scene on a slow machine (#379). It stopped the recorder while frames were still being encoded, and those were lost: up to 3 of 4.8 s under heavy load.
- `record()` without sound writes the right duration into the file (#382). In Chromium it said 0.001 s, so a player could not seek. The same on `ecmanim/browser-three`.
- `record()` of the 2D renderer without sound records all frames when the page needs longer than a frame to draw one (#382). Only the first was in the file.
- A text watermark is drawn as it is written (#340). One with `'` and `:`, or with a `%`, stopped the render with an error from ffmpeg; from one with only a `'` or a `\` that character was missing. `%{pts}`, `%{n}`, `%{localtime}`, `%{gmtime}` and `%{pict_type}` are still expanded by ffmpeg; its other expansions are drawn as they are written.
- A job of the render service with `transparent: true` and no other format gives a `.mov` (#341), as `render()` does. It failed with "render produced no output file". `artifactExtension()` says `mov` for it, and a `.mov` is sent as `video/quicktime`, not `video/mp4`.
- The colour, opacity, font size and margin of a watermark, the gain and time of a sound in a Node render, and `fps` and `scale` of `loadVideo()` are passed to ffmpeg as values and cannot change its filter graph. A number written as a string still works; anything else is an error that names the option.
- `applyWatermark()` accepts a file name that starts with `-`, and a cached render into a folder whose name contains a line break fails with an error that says so.

## 0.22.1 — 2026-12-26

### Fixed

- `Rotate` and a `Transform` of the same mobject can run at the same time when the target has more points or parts (#375), such as a `Star`, a `Text` or a `VGroup`. It stopped with "Cannot read properties of undefined". The same for `Rotating`, `Indicate`, `Wiggle`, `ApplyWave`, `Homotopy`, `GrowFromPoint` and its kinds, `ShrinkToCenter`, `FadeIn`, `FadeOut`, `SpiralIn` and `Blink`. As with other pairs, the one given last sets the shape.
- Ctrl-C or another signal during `ecmanim render` leaves no unfinished files (#370). It left `.tmp-` files beside the output or in `partial/`, and with `--workers --disable_caching` the folder with the segments in the temporary folder. They are removed by a small `sh` process that waits for the end of the render, so the signal still ends it at once; about a second can pass before it is done. Not on Windows, and not for a program that calls `render()` itself.

## 0.22.0 — 2026-12-25

### Changed

- `ecmanim render` follows `transparent`, `format`, `save_last_frame`, `from_animation_number`, `upto_animation_number`, `output_dir` and `renderer` of the config file (#343). They did nothing. `render()` and `renderParallel()` follow the first five from `config` too. An option you give still wins. A value of the wrong type and an unknown `renderer` are an error that names the key; see "Config file format" in `docs/cli.md`.
- `ecmanim render` follows `quality`, `pixelWidth`, `pixelHeight` and `fps` of the config file (#351). They did nothing: without `-q` the video was 1280x720 at 30 fps. `-q`, `-r` and `--fps` still win, and without a config file nothing changes, also for a scene with a size of its own.

### Changed (breaking)

- `Repeat` and `Sequence` use a `rateFunc` from `scene.play()`, from the `defaults` of a `Timeline` or from `setRateFunc()` (#325). It was ignored without a warning, so **a scene that passes one looks different now**: it eases the whole, all cycles or the time before the start included, and the wrapped animation keeps its own inside it, as in an `AnimationGroup`. A `rateFunc` in the options of `new Repeat()` is still not used. To keep the old motion, leave the option out; under a `Timeline` with a default `rateFunc`, call `setRateFunc(linear)` on the `Repeat` or `Sequence` after adding it.
- `setPointsByEnds()` of `Line`, `Arrow` and `DashedLine` starts on the nearest part of a group (#321), such as two circles next to each other or the letters of a `Text` or a formula. Within 5 degrees of facing the group squarely it started in the gap between two parts, on neither, so **a line to a group can end elsewhere now**. When two parts are equally near it is still the middle between them, and a single shape, boxes that touch and a dashed outline are as before. The exception is a shape drawn as several outlines, such as the open side of a `Brace`, an `Arrow` or some SVG paths: a line to it starts on the nearer end. To get the old line to the middle of a side, give the point, for example `group.getTop()`.
- An animation ends where its rate function ends (#319), as in Manim CE. `Create`, `Write`, `FadeIn`, `GrowFromCenter`, `DrawBorderThenFill`, `SpiralIn`, `ShowIncreasingSubsets`, `AddTextLetterByLetter`, `Homotopy` and the others with an ending of their own jumped to the complete shape after the last frame. **A scene that gives one of them a rate function that does not end at 1, such as `thereAndBack`, or `reverseRateFunc: true`, looks different after that animation**: with `thereAndBack` the mobject is in the scene and nothing of it is drawn. It stays undrawn, so after `play(new Create(m), { rateFunc: thereAndBack })` a later `m.animate` or `FadeIn(m)` shows nothing; call `m.saveState()` before it and `m.restore()` after it to have the whole mobject again. Rate functions that end at 1 give the same result as before. To get the complete shape at the end again, use a rate function that ends at 1: `rateFunc: (t) => (t < 1 ? thereAndBack(t) : 1)`. For `reverseRateFunc: true`, leave that option out and use `rateFunc: (t) => (t < 1 ? smooth(1 - t) : 1)`, for `Write` with `linear` and for `DrawBorderThenFill` with `doubleSmooth` in the place of `smooth`; the functions are in `rate_functions`.

### Fixed

- `ecmanim render -ql`, `-qm`, `-qh`, `-qk` and `-qp` give the quality, as in Manim (#371), also as `-pql`. They did not, and took the next argument as the quality; `-qh` printed the help. A value can also follow other flags at once, as in `-n2,5`. `-q l` and `--quality l` work too. **A value directly after a flag now wins over the next argument**: `-qp low` was low and is production, and `-op x.png` was `-o x.png` and is `-o p`. An argument that is not used gives a warning. `-r 854,480` works like `-r 854x480`; it was ignored.
- `-s -t` writes `A.png` (#342), not `A.png.png`. The same for `renderStill()` and `saveLastFrame` with `transparent: true`.
- A transparent render to `A.webm` without a format writes `A.mov` (#355), as one to `A.mp4` does, not `A.webm.mov`. The same for `.gif`, `.apng`, `.m4v`, `.mkv` and `.avi`. The file is a ProRes `.mov` as before; for a transparent webm give `--format webm`. An `A.mov` that is there already is replaced, and an old `A.webm` stays. `ecmanim render` prints a note when the file has another name than the one given with `-o`.
- `docs/cli.md` and the `ecmanim-render-cli` skill said that `render` and `cfg` find `manim.config.{js,mjs,json}` by themselves (#351). They load only the file given with `-c`.
- More than 10 renders at once in one process no longer print a `MaxListenersExceededWarning` (#347).
- A render whose scene waits for something that does not keep Node running, such as a timer with `.unref()`, `AbortSignal.timeout()` or `Atomics.waitAsync()`, goes on when it comes (#346). With `--workers`, with `-s`, with other formats than a video and before the first animation the command ended without a video, without a message and with exit code 0.
- A scene that gives no new frame for 30 seconds because it waits prints a note with the number of the last animation (#346), and the render goes on waiting. It hung without a message. In a program that calls `render()`, `renderStill()` or another render function itself, a render that waits keeps the process running until this note; after it, the process can end if nothing else keeps it running. Before, it could end at once. `ecmanim render` waits on without a limit. A scene that waits forever in a worker only is an error, as before, now after 30 seconds.
- The WebGL renderer keeps a transparent `background` transparent (#348), on a page, in the webm of `record()` and in the webm and mov of `renderGL()`, with post-processing too. It drew the colour without the alpha, and white for `"#00000000"`. Files without an alpha channel (`recordMp4()`, `renderGL()` to mp4 or with `capture: "webcodecs"`) still get the colour, now black for `"#00000000"` as in `render()`. For the old picture give an opaque `background`, or `alpha: false`. A `custom` post-processing pass gets premultiplied colours and has to hand on the alpha. With `bloom`, opaque objects look as on an opaque background; half-transparent ones come out darker than with `bloom` on an opaque background.
- Animations that replace one mobject by another work in a group and after each other in one `Succession` (#318): `ReplacementTransform`, `Code.edit()`, `Code.diffTo()`, `diffDiagrams()` and `matchTex()`. **`new AnimationGroup([new ReplacementTransform(a, b)])` ended with an empty scene**, and so did a `Succession` of two of them; `a.diffTo(b)` followed by `b.diffTo(c)` stopped with "Cannot read properties of undefined". Now each one begins when the one before it is over and goes on with its target, and the last target is in the scene at the end. When the source is part of a group in the scene, the target takes its place there. After a matching transform, or one of these, an animation of the target, such as `Transform(b, c)`, begins in its turn too, and a mobject it takes out is gone from then on. The source of a swap is gone from then on too: a later `FadeIn(a)` in the same group does not bring it back and hides it from the start, so play it separately. A single `a.diffTo(b)`, also in a group, still leaves `a` in the scene. Groups without these animations draw the same frames and keep their cached segments.
- `matchTex()` of an expression that is part of a group in the scene draws the new expression once (#318). It was in the group and in the scene.

## 0.21.1 — 2026-12-25

### Fixed

- `--workers` and `renderParallel()` give the same video as a render without workers (#335, #338). These are the two "Known problems" of 0.21.0: the silent video of a scene with sound, and the flat 3D scene. Neither `--flush_cache` nor a render without workers is needed for them any more. Sounds and voiceover had been missing without a warning, `--save_sections` wrote nothing, and a `ThreeDScene` was drawn flat, without its camera. `transparent`, `watermark`, `style`, `aspectRatio` and the size and frame rate from `calculateMetadata` were ignored. `-s`, stills and an animation range with workers are rendered without them; the command line prints a note for `-s`. A `Camera` instance as `camera` stopped with an error and is now rendered without workers. The result of `renderParallel()` has `sounds`, the number of sounds. Without `--save_sections` on the command line, `save_sections` in a config file counts.
- `--disable_caching` and `disableCaching` work with `--workers` and `renderParallel()` (#329): every segment is drawn again, and the cache is neither read nor written. They were ignored there. `disable_caching: true` in a config file works on the command line too, with and without workers. `--format png` with workers renders the numbered files without them; it stopped with an ffmpeg error.
- A worker that ends early with exit code 0 makes the render fail with a message (#337). With `process.exit(0)` in a scene, or an `await` that never resolves in a worker, `--workers` ended without a video and with status 0, and `renderParallel()` never settled. The ffmpeg process of that worker is stopped, and its unfinished file removed. `ecmanim plan` warns when the file has no scene of the given name and another one is used.
- `--workers` and `renderParallel()` find a scene that is only the default export by its class name (#330): `ecmanim render scene.ts Demo --workers 2` with `export default class Demo` stopped with "Scene export "Demo" not found". The same goes for `ecmanim inspect`, the MCP server and the render service. `ecmanim render` prints a warning with the scenes it found when no scene has the name it was given and it renders another one.
- An `mp4` rendered after a `gif` of the same scene into the same folder is `yuv420p` again (#356). It took the cached segments of the gif and came out as `yuv444p`, which many players do not show; a gif after an mp4 took those of the mp4. The segments of a gif have names of their own now. There is nothing to do after the update; in 0.20.0 and 0.21.0, render the mp4 with `--flush_cache`.
- Transparent output keeps its alpha (#344) in 3D scenes, which were opaque, and in videos with a `watermark` and the files of `saveSections`, which lost the alpha channel when they were encoded again. `applyWatermark(file, config, { transparent: true })` does the same for a `.mov` or `.webm` of your own. A `gif` with a transparent background is transparent with the cache on too; its empty area was black, and bright green in a 3D scene. Its section files are `.gif` too, no longer `.mp4`. An `mp4` has no alpha, so its frames are blended over the background colour; half-transparent shapes were too bright. A gif whose background becomes transparent only inside `construct()` stays opaque, with a warning (#353). Renders with an opaque background do not change. The docs say that `-t` needs a transparent `--bg` as well.
- Moving objects no longer leave a trail in a video with a transparent background (#339): each frame starts empty. Opaque videos do not change.
- A scene with sound renders to `gif`, with a note that the sound is left out (#335). It stopped with an ffmpeg error.

## 0.21.0 — 2026-12-25

What breaks or looks different comes first, each entry with a way to keep the
old look where there is one.

**Known problems:** with `--workers` (`renderParallel()`), a scene with sound
gives a silent video (#335) and a 3D scene is drawn flat (#338), as in 0.20.0.
Render those scenes without `--workers`, and once with `--flush_cache` if you
used workers before.

### Changed (breaking)

- `Code` has colours of their own for `html` (`htm`; `<script>` as JavaScript, `<style>` as CSS), `xml` (`svg`) and `css` (#154). These names used to be coloured as JavaScript, so scenes that pass them change colours, and their tokens are split differently (this includes fenced code in Markdown decks). To keep the old colours, pass `language: "js"`.
- `Code` has keywords, comments, strings and numbers of their own for `json`, `bash` (`sh`, `shell`, `zsh`), `rust` (`rs`), `c` (`h`), `cpp` (`c++`, `cc`, `cxx`, `hpp`), `go` (`golang`), `java` and `sql` (#154). These names used to be coloured as JavaScript, so scenes that pass them change colours, and their tokens are split differently (this includes fenced code in Markdown decks). `js`, `ts`, `python` and every name not listed are unchanged. To keep the old colours, pass `language: "js"`.
- `SVGMobject` reads `stroke-dasharray`, `stroke-dashoffset` and `stroke-miterlimit` (#152), so files that state them look different: their dashed lines came out solid. To get the old picture, call `setDash(null)` on the `SVGMobject` and `setCapStyle("round")` on the lines that had dashes. With `fidelity: "svg"` the miter limit is SVG's 4 instead of the Canvas default 10.
- `SVGMobject` draws parts of a file it used to ignore or approximate (#152; the list is under Fixed), so files with `<use>`, `<symbol>`, `<style>` rules, rounded `<rect>`s, or an explicit `fill-rule`, `stroke-linecap` or `stroke-linejoin` look different, and may have more submobjects or points. Mermaid diagrams get their rounded boxes. To get the old picture, remove those elements or attributes from the SVG source; for one shape, set `lineCap`, `lineJoin` or `fillRule` on its mobject.
- `new FadeIn(a, b, c, config?)` and `new FadeOut(a, b, c, config?)` fade several mobjects as one group, as manim does (#142). (Listed under breaking only because the call replaces a thrown error.) Every other animation still throws a `TypeError` on a stray positional mobject.
- After `TransformMatchingTex`, `TransformMatchingShapes` and `TransformMatchingAuto` the target is in the scene and the source is not, and the source looks as it did before (#292), as in Manim CE. The source used to stay, in the shape of the target, so going back to it ended on a wrong picture. **Code that goes on with the source fails silently:** after `play(new TransformMatchingTex(a, b))`, `a.shift(...)`, `play(a.animate.shift(...))` and `play(new FadeOut(a))` change nothing on screen, and `b` stays. Use `b` instead. The workaround `scene.remove(a); scene.add(b)` still works. When the source is part of groups in the scene, the target takes its place in each; a field such as `group.title` still names the source. Several of them in one `Succession`, `AnimationGroup` or `LaggedStart` (`a` to `b` to `c`, or back to `a`) end with the last target.

**Motion**

- `scene.play(animation, { rateFunc })` uses the `rateFunc` (#315). It was ignored without a warning, so **a scene that passes one to `play()` moves differently now**. As in Manim CE it takes the place of the animations' own rate function; a group (`AnimationGroup`, `Succession`, `LaggedStart`, a matching transform) gets it as a whole, and its parts keep theirs. An animation that plays its rate function backwards (`Uncreate`, `Unwrite`, `reverseRateFunc: true`) does so with the new one, also after `setRateFunc()`. To keep the old motion, leave the option out.
- `scene.play(animation, { lagRatio })` uses the `lagRatio` (#144). It was ignored without a warning, so **a scene that passes one to `play()` can move differently now**: `Create`, `Uncreate`, `Write`, `Unwrite`, `FadeIn` and `FadeInFromPoint` spread over the submobjects with it, in place of their own. As in Manim CE it is set on every animation given, does not make them start one after the other, and leaves the timing of a group (`AnimationGroup`, `Succession`, `LaggedStart`) alone. `.animate`, `Transform`, `FadeOut` and the other animations do not stagger with a `lagRatio` from anywhere yet, where CE does; `play()` warns about it once per class. To keep the old motion, leave the option out.
- `FadeIn` and `FadeInFromPoint` with a `lagRatio` give a turn only to submobjects that have points, as in Manim CE and as `Create` does (#144). The group itself had one too, so the first submobject started late: **a scene that passes a `lagRatio` to one of them looks different now**. Without one nothing changes. There is no option for the old result.
- `new Timeline({ defaults: { rateFunc } })` keeps the direction of an animation that plays backwards (#315). An `Uncreate`, `Unwrite`, `RemoveTextLetterByLetter`, `UntypeWithCursor` or one with `reverseRateFunc: true` drew its mobject in and then dropped it, so **a timeline with a default `rateFunc` and one of these looks different now**; it takes the mobject away. The `rateFunc` of `centerOn()`, `rotateCamera()`, `resetCamera()`, `goToCameraStop()` and of the scene transitions can be a registered name too; a name threw there. There is no option for the old result.
- `TransformMatchingTex`, `TransformMatchingShapes` and `TransformMatchingAuto` apply a custom `rateFunc` once (#304), as Manim CE does. It was applied by the group and again by each part, so `t => t * t` moved as `t ** 4`. Without a `rateFunc` nothing changes. A `rateFunc` that was picked to look right with the old behaviour gives a softer motion now. The scene transition that matches the mobjects before and after (`TransformMatchingAuto`) passes its options on, so a `rateFunc` there changes in the same way. To keep the old motion, apply your function twice: `rateFunc: (t) => f(f(t))`.
- `Transform` between mobjects with different numbers of parts (#290), such as a square and a `Text`, a group, or two words of different length: every part of the target appears and nothing of the start is left, as in Manim CE. Parts without a partner used to vanish at the origin, stay behind or never show up. The mobject keeps the parts it gains, as in CE. Where parts are missing next to a big group, only as many are added as the other side has, not copies of the whole group as in CE. All parts end with the target's opacity, line cap and join, fill rule, background stroke and `zIndex`. `TransformAnimations` does the same. Every animation built on `Transform` is included; mobjects with the same parts are drawn as before. There is no option for the old result.
- `Transform` between shapes with several outlines, such as the glyphs `8` and `a`, `i` and `g`, or `%` and `B`, ends on the target (#305). The outlines of the two could be paired in different orders, which left stray wedges across the shape. Holes now turn into holes and outsides into outsides, so the frames in between no longer shrink to a hairline. There is no option for the old result.
- `BarChart.changeBarValues` reshapes the existing bars when the number of values is unchanged, instead of replacing the bar group, and `BarChart.copy()` gives the copy its own `bars`. `chart.animate.changeBarValues(values)` now interpolates the bar heights; it used to leave the old bars in place and add a second set. New option `updateColors` (default true, as in CE). Refs #141. To change the bars at once, call `chart.changeBarValues(values)` without `.animate`.

**Pictures and positions**

- `SVGMobject` reads CSS colour names (`fill="red"`, `style="fill:steelblue"`, gradient stops) and `currentColor`, which is the inherited `color` property, or black without one (#257). They came out black, so files that use them look different. `fill="inherit"` is the parent's fill. `!important` in a `style` attribute is understood; the colour before it was misread. To keep a shape black, write `black` in the file.
- `ArrowSquareTip` and `ArrowSquareFilledTip` sit centred on the end of the arrow whichever way it points (#258). Their `getTipPoint()` and `getBase()` were right only before the tip was turned or moved, so the square of an arrow that was not horizontal was up to half its width beside the end; it moves on those arrows. There is no option for the old result.
- A `Cylinder` built with `vRange` has its end caps, and a `Cone` its base, at the ends of that range instead of at full height (#269), and `getStart()` / `getEnd()` give those ends. A part of a turned one (`vRange` in the constructor, or `setVRange()`) sits where it is on the whole shape; without caps or a base, the constructor used to turn the part about its own middle, so `new Cone({ vRange: [0, 0.5] })` moves. With `point`, the middle of the part shown still goes there. There is no option for the old result.
- `new Cylinder({ point })` and `new Cone({ point, showBase: true })` move the ends or the base together with the side (#156). Only the side was moved to `point`, so the caps were left apart from it. Without `point`, or without caps, nothing changes. There is no option for the old result.
- `Arrow.putStartAndEndOn(start, end)` moves the tip with the shaft (#133), as Manim CE does: the arrow runs exactly from `start` to `end`, the tip keeps its size, and `buff` is not applied again. It used to leave the tip behind, also on `Vector`, `LabeledArrow` and `DoubleArrow` and in updaters. `Arrow.buildTip()` replaces the tip instead of adding a second one. There is no option for the old result.
- `ThreeDAxes.getAxisLabels("x", "y", "z")` returns visible `MathTex` labels at the axis ends (#140). It used to return 0.001 long marker lines that drew nothing. The `label` property is kept. As for 2D `Axes`, a string label needs MathJax: `render()` in Node loads it, but in the browser, and in Node code that calls `getAxisLabels()` outside `render()`, the call now throws unless `await initMathTex()` came first (passing mobjects or numbers does not need it). To keep the axes unlabelled, leave the labels out of the scene.
- `arrangeInGrid` / `getGrid` (#134): a `flowOrder` with `l` or `u` used to be laid out as `"rd"` or `"dr"`; it now runs left or up. To keep the old layout, pass `"rd"` (for `ld`, `ru` and `lu`) or `"dr"` (for `dl`, `ur` and `ul`).
- `LinearTransformationScene` honours `includeBackgroundPlane: false` and `includeForegroundPlane: false` (#145). Both planes were added whatever was passed. The default is still true for both, and `backgroundPlane` and `plane` are always built, so their coordinate methods work either way. To keep a plane, leave its option out.
- `become()`, `restore()`, `scene.restoreState()`, `alwaysRedraw()` and `reactive()` take over that the other mobject has no `fillRule` (#152). A `fillRule` set in between used to stay. To keep a `fillRule`, set it again after the call.
- `Color.parse("#rgba")` reads the short form with alpha, as CSS does (#294). It gave another color. Colors with a `NaN` channel are written with 0 there; `toHex()` gave `#NaN0000`. To keep the old color, write it out: `#f008` was read as `#00f008`.
- **The Three/WebGL renderer honours fixed-in-frame and fixed-orientation mobjects** (#160). `addFixedInFrameMobjects()` / `fixInFrame()` and `addFixedOrientationMobjects()` were read only by the Canvas renderer, so under `renderGL` and the browser Three backend a title or HUD orbited with the 3D camera. `ThreeRenderer` now draws them as the Canvas renderer does: flat, on top of the scene, a fixed-in-frame mobject at its frame coordinates and a fixed-orientation mobject around the point its centre projects to. Scenes without such mobjects, and 2D cameras, render as before. `collectBuffers(mobjects, skip?)` takes an optional set of mobjects to leave out. See "Fixed-in-frame and fixed-orientation mobjects" in `docs/renderers.md`. To let a mobject move with the camera, leave the call out.
- **A copy names its own children** (#237). `Mobject.copy()` copied a property that names a child (`axes.xAxis`, `numberLine.axisLine`, `arrow.tip`, `matrix.mob_matrix`, `table.elements`, `graph.vertices`, ...) by reference, so on the copy it still named the original's child. `axes.copy().shift(...)` then answered `coordsToPoint` from the original's position, and anything `.animate` or `generateTarget()` did through such a property edited the original. After copying, every such reference (also inside arrays, plain objects, Maps and Sets, and groups made only of family members such as `axes.coordinateLabels`) now points at the copy's own member. References to mobjects outside the family, and data with no mobject in it, are shared as before. To ask or change the original, use the original instead of its copy.
- **`DashedLine.getStart()` / `getEnd()` follow the line** (#238). They returned the endpoints given to the constructor, so after `shift`, `rotate`, `scale` or a `Transform` they were stale, and so were `getLength()`, `getAngle()` and `getUnitVector()`. `putStartAndEndOn()` on a `DashedLine` now keeps the dashes; it used to replace them with one solid segment. There is no option for the old result.
- `Table.getCell()`, `getHighlightedCell()` and `addHighlightedCell()` return a cell of the right size after `table.scale()` (#245): `scale()` now also scales the table's `h_buff` and `v_buff`, as Manim CE does, and animations such as `table.animate.scale(2)` carry them along. A cell taken from a scaled table is therefore larger or smaller than before; tables that are not scaled are unchanged. There is no option for the old result.
- `quality: "production"` is 2560x1440 at 60 fps in the browser functions, `renderGL()` and the `Player` too (#282). They had their own tables without it and used `medium`. `renderStill({ time })` counted `time` at 30 fps when the 60 came from `production`, from the config or from the `calculateMetadata` of the scene, and gave the picture of half the time. It uses the frame rate of the render now. A `time` or `frame` that is `NaN` throws; it gave the last picture. There is one table now: `QUALITIES` has `production`, and `QUALITY_PRESETS` is the same object. An unknown name gives a warning, once, and is ignored as before. To keep the old size in the browser, pass `quality: "medium"`; to keep an old still, halve its `time`.

**Videos rendered in segments**

- The partial-movie cache key holds what a segment draws, so a change re-renders it instead of replaying an old segment (#268, #275). Two different segments of one scene could share a key as well: `p5-parity/04-fractal-tree` played one of its morphs twice, and `manim-parity/20-MovingZoomedSceneAround` went back to the smaller zoomed display after enlarging it. New in the key:
  - mobjects: every point (so size, rotation and depth), fill, stroke and overall opacity, the stroke (colour, width, start, end, caps, joins, background stroke), gradients, sheen, `zIndex`, effects, blend mode, fixed-in-frame, the text and font of `RasterText`, the pixels or file of an image, and the options of a `ParticleSystem`;
  - animations: everything they hold in their own fields, such as the target of `Transform` and `.animate`, the angle, axis and pivot of `Rotate` / `Rotating`, the path of `MoveAlongPath`, `shift` and `scale` of a fade, `lagRatio`, the options of the indication animations, and the values of the rate function. That includes your own `Animation` classes.
  - the scene: the order in which moving and still mobjects are drawn, and the camera (its fields, a running ambient rotation, a followed track, the time its effects have reached).
  Every key changes once, so the first render after the upgrade draws every segment again.
- A segment that depends on code the cache key cannot read is drawn every time instead of being taken from the cache (#275): an updater without `hashExtra`, an animation that runs your function (`UpdateFromFunc`, `Homotopy`, `ChangingDecimal`, `tween()`, ...), an `Animation` class of your own without `_hashExtra()`, a running `spawn()` task. A single render with an empty cache went wrong before: in `add(m); wait(1); m.addUpdater(rotate); wait(1)` the second hold was frozen. Renders of such scenes take longer than before when repeated; `hashExtra` on the updater, the function or the class has them cached again, and `scene.onLog` reports the reason at level `"cache"`. See "Segments that are drawn every time" in `docs/cli.md`.
- A 3D camera that turned after a hold, by `setCameraOrientation()` or an ambient rotation, showed the old view, as did `camera.frame.scale()` in a `MovingCameraScene` (#275). Two `moveCamera()` calls in one scene gave 100 frames instead of 70: frames drawn outside `play()` and `wait()` were appended to the segment before. They now have their own files, which are never reused. There is no option for the old result.

**Voiceover**

- A voiceover bookmark after the last word fires when that word ends, not when it starts (#174). It applies when the provider returns word timings; without an end time for the word, the clip's end is used. To fire earlier, put the bookmark before the last word.
- **`voiceover()` bookmarks line up with the provider's word timings when the words are not split at the script's spaces** (#174). The bookmark's word was found by counting whitespace-separated tokens in the script, so a free-standing `,` or `-`, a number the provider reports as two words (`3.14` as `3` and `14`) and any text without spaces (Chinese, Japanese) put every later bookmark on the wrong word. The script and the provider's words are now matched by their letters and digits. Scripts whose words are separated by spaces get the same times as before. There is no option for the old result.
- **Changing a voiceover's `voice`, `model` or `speed` no longer replays the clip cached for the old setting** (#175). The clip cache was keyed on the provider and the text only, so the same sentence with another voice returned the first voice's file. Those settings are now part of the key. A call that sets none of them keeps its old file name, so existing caches still hit; the API key is not hashed. With one of them set, the clip is synthesized once more after the update.

**Code that has to change**

- `mob.always` and `mob.fAlways` are new on every mobject (#131). A mobject class of your own that sets `this.always` or `this.fAlways` keeps its value; in TypeScript, declaring a field of that name is now an error (TS2610), so rename it.
- `DashedLine` throws for more than 100,000 `numDashes` (#295); a very large number ran until memory was used up. `DashedVMobject` takes at most 10,000. To go on, ask for fewer dashes.

### Added

**Animations**

- `Transform` option `matchStarts` (#314), off by default: the closed outlines of the target start where they are nearest to the outlines they come from, so letters twist less and stay thicker on the way. A turn of a shape onto itself is lost with it. Also for `ReplacementTransform`, `TransformFromCopy`, the matching transforms and `.animate({ matchStarts: true })`. See "Letters that keep their shape in a Transform" in `docs/manim-helpers.md`.
- `TransformMatchingStrings` (#142, ManimGL): turns one `Text` or `MathTex` into another by moving the runs of symbols they share, with `keyMap`, `matchedKeys` and `matchedPairs`. Formula glyphs are matched by outline, so parts need no isolating. `TransformAnimations` (#142, Manim CE): plays two animations at once and turns the picture of the first into that of the second.
- `timeSpan: [start, end]` on every animation (#163, ManimGL's `time_span`); the run time is at least `end`, also under `play(..., { runTime })`. New `FlashAround`, `FlashUnder`, `ShowCreationThenFadeOut`, `ShowCreationThenDestruction`, `ShowPassingFlashAround`, `ShowCreationThenDestructionAround`, `ShowCreationThenFadeAround`, `CircleIndicate`, `WiggleOutThenIn` and `timeSpannedAlpha()`.
- CE options on indication animations (#143): `Flash` `lineStrokeWidth` and `timeWidth`; `Wiggle` `scaleAboutPoint` and `rotateAboutPoint`; `ApplyWave` `waveFunc` and `ripples`; `Circumscribe` `shape`, `strokeWidth`, `timeWidth` and `fadeIn`. Defaults are unchanged.
- Animation helpers (#142): every animation has `getRunTime`, `setRunTime`, `getRateFunc`, `setRateFunc`, `isRemover`, `isIntroducer`, `cleanUpFromScene(scene)` and a deep `copy()`. New animations `MaintainPositionRelativeTo`, `CountInFrom`, `Wait`, `Add`, `FadeInFromPoint`, `FadeOutToPoint`, `VFadeIn`, `VFadeOut` and `VFadeInThenOut`. `FadeIn` and `FadeOut` take `targetPosition` (a point or a mobject). Rate functions: ManimGL's `overshoot` (also by name), and `inflection` on `rushInto` / `rushFrom` (default 10, same values as before). The `AnimationConfig` and `FadeConfig` types are exported. See `docs/manim-helpers.md`.
- `straightPath`, `pathAlongArc`, `clockwisePath`, `counterclockwisePath`, `pathAlongCircles` and `spiralPath` (with the `PathFunc` type) are exported from the package root, for `Transform`'s `pathFunc` option. `GrowArrow(arrow)` grows an arrow, tip included, out of its start point. Refs #142.
- `turnAnimationIntoUpdater(animation, { cycle, delay })` and `cycleAnimation(animation)` (#131, Manim CE): an animation that runs by itself while the scene plays other things or waits. `mob.always.nextTo(...)` and `mob.fAlways.setX(...)`, ManimGL's form of `always` and `fAlways`.
- Updater helpers (#131): `always(mobject, "method", ...args)` and `fAlways(mobject, "method", ...argGenerators)` (CE's `always` / `f_always`, with the method given by name and type-checked), `Mobject.matchUpdaters(other)`, `getFamilyUpdaters()` and `hasTimeBasedUpdater()`, and `copy({ keepUpdaters: true })`. `copy()` without the option drops updaters as before. See `docs/manim-helpers.md`.
- `alwaysShift(mobject, direction, rate)` and `alwaysRotate(mobject, rate, opts)`; `addUpdater` takes `index` (insert at a position) and `callUpdater` (run once now with `dt = 0`). Refs #131.

**Mobjects**

- More Manim CE and ManimGL mobjects (#132): `DashedVMobject` (any outline as equally long dashes, with `numDashes`, `dashedRatio`, `dashOffset`, `equalLengths`), `CurvesAsSubmobjects`, `Polyline`, `SmallDot`, `TangentialArc`, `ArcPolygon`, `ArcPolygonFromArcs`, `Label`, `LabeledPolygram`, and the function `polylabel(rings, precision)` that finds its label position. `ArcBetweenPoints` takes a negative `radius`, which used to throw. See `docs/manim-helpers.md`.
- `VDict` (#132): a `VMobject` whose children also have keys, with `get(key)`, `has(key)`, `set(key, mob)`, `addKeyValuePair(key, mob)` and `remove(key or mobject)`. `VectorizedPoint`: a point-like `VMobject` that draws nothing, with `getLocation` / `setLocation`. See `docs/manim-helpers.md`.
- Braces (#151): `glyph: "filled"` on `Brace` draws Manim CE's filled outline, with `sharpness`; new `ArcBrace` (CE) and `LineBrace` (ManimGL), which use it by default; `BraceLabel` methods `shiftBrace`, `changeLabel`, `changeBraceLabel` and `creationAnim`, and its `braceConfig` option. A `Brace` without the option is unchanged. See `docs/manim-helpers.md`.
- `{ curves: true }` on `Union`, `Intersection`, `Difference` and `Exclusion` (#150): the outline is made of pieces of the inputs' own curves instead of a polygon with 6 sides per curve. The default result is unchanged. See `docs/manim-helpers.md`.
- 3D shapes (#156): `SurfaceMesh`, `Disk3D`, `Square3D`, `VGroup3D`, `VCube`, `VPrism` and `Prismify` (ManimGL); `surfacePieceConfig`, `setURange()` and `setVRange()` on every surface; `center` on `Sphere`. See `docs/manim-helpers.md`.
- `DotCloud` (#162, ManimGL): many dots as one mobject, with `setRadii`, `setColors` and `toGrid`. The radius is in scene units and shrinks with depth under a 3D camera. Drawn by the Canvas and SVG renderers; the Three.js renderer warns and skips it. See `docs/manim-helpers.md`.
- **Explainer icons `Checkmark`, `Exmark`, `SpeechBubble` and `ThoughtBubble`** (#165), with their shared `Bubble` base class. They are vector paths built in code, with no SVG asset, font or TeX. A bubble fits its body to `content`, takes the side its tail leaves on as `direction`, and has `getTip()`, `getBodyCenter()`, `moveTipTo()`, `pinTo()`, `addContent()` and `positionMobjectInside()`. See [docs/icons.md](docs/icons.md).
- The remaining ManimGL icons (#165): `Lightbulb`, `VideoIcon`, `DieFace`, `Clock` with the animation `ClockPassesTime`, `Speedometer`, `Laptop` (a flat drawing), `Dartboard` and `Piano`. `VectorizedEarth` is a globe with real coastlines, turned by `view: [longitude, latitude]`; it has its own entry point, `@johnhenry/ecmanim/earth`, so its 12 KB of outlines (Natural Earth 1:110m land, public domain) load only when used. Bubbles: `resizeToContent(buff?)`, `addContent(mobject, { resize: true })` and `pinTo(target, { autoFlip: true })`; the defaults are unchanged. See `docs/icons.md`.
- `VMobject.setDash(lengths, offset)` draws a stroke as dashes, in scene units, on the Canvas and SVG renderers (#152). The dashes scale with the mobject, animate through `.animate.setDash(...)`, and stay in place while `strokeStart` and `strokeEnd` move. Dashes too fine to be seen, and lines for which a frame has no time left (dashes times stroke width in pixels, about 500,000 in a 1920x1080 frame), are drawn as a solid line, as faint as the dashes are on average. `miterLimit` is a new `VMobject` option, from 1 up. Renders without them are unchanged.
- `VMobject.roundCorners(radius | radii)` with true arcs, and one radius per corner for `Polygram.roundCorners`, `RoundedRectangle` and `SurroundingRectangle` (#149). A single number still draws the bevel there.
- `SVGMobject` option `fidelity: "svg"` (#152), for what an SVG file leaves unset: butt caps, miter joins, stroke width 1 and `nonzero` fills instead of ecmanim's round, round, 4 and the renderer's rule, and `height` / `width` / `point` size and place the file's `viewBox` (or `width`/`height`) box instead of its shapes, so margins are kept. Without the option nothing changes for unset attributes. `VMobject` has an optional `fillRule` (`"evenodd"` or `"nonzero"`), read by the Canvas and SVG renderers; unset, Canvas still fills `evenodd` and SVG still writes `nonzero`. See `docs/images-and-svg.md`.
- `SurroundingRectangle` / `BackgroundRectangle` over an array of mobjects and `buff: [x, y]`; `Cross` `strokeColor`; `LabeledLine` / `LabeledArrow` mobject labels, `labelConfig`, `boxConfig` and `frameConfig` (#157).
- `Line`, `Arc` and `Circle` helpers (#133): `Line.getVector`, `getSlope`, `getProjection`, `setAngle`, `setLength` and `setPointsByEnds`; `Arc.getArcCenter`, `getRadius`, `getStartAngle`, `getStopAngle` and `moveArcCenterTo`; `Circle.pointAtAngle`, `Circle.fromThreePoints`, and a `Circle.surround` that goes around the mobject's corners.
- `Mobject` helpers (#130): `getStart`, `getEnd`, `getAllCorners`, `getBoundingBoxPoint`, `pfp`, a public `lengthOverDim`; `alignOnBorder`, `shiftOntoScreen`, `isOffScreen`, `spaceOutSubmobjects`, `stretchAboutPoint`, `stretchInPlace`, `applyToFamily`, `applyFunctionToPosition`, `applyFunctionToSubmobjectPositions`, `repeat`; `surround`, `addBackgroundRectangle`, `addBackgroundRectangleToSubmobjects`, `addBackgroundRectangleToFamilyMembersWithPoints`; `setDepth`, `setMaxWidth` / `Height` / `Depth`, `setMinWidth` / `Height` / `Depth`, `setShape`, `arrangeToFitDim` / `Width` / `Height` / `Depth`, `replicate` and `getGrid`. `VMobject`: `matchStyle`, `setCapStyle`, `getCapStyle`, `setBackstroke`.
- `putStartAndEndOn(start, end)` on every mobject with points of its own (#130), not only on lines.
- `Mobject`: `getCriticalPoint`, `getEdgeCenter`, `getZenith`, `getNadir`, `getNumPoints`, `hasPoints`, `hasNoPoints`, `familyMembersWithPoints`, `nonemptySubmobjects`. `VMobject`: `getFillColor`, `getFillOpacity`, `getStrokeColor`, `getStrokeWidth`, `getStrokeOpacity` (each stroke getter takes `background`) and `getStyle`. All read-only. Refs #130.
- `arrangeInGrid` / `getGrid` options `colAlignments`, `rowAlignments` and `cellAlignment`, and all eight `flowOrder` values (#134). New on every mobject: `setSubmobjectColorsByGradient`, `setColorsByRadialGradient`, `setSubmobjectColorsByRadialGradient`, `fadeTo` and `toOriginalColor`.
- More `Color` conversions, named after Manim CE's (#147): `toRgb()`, `toRgba()`, `toIntRgb()`, `toIntRgba()`, `Color.fromRgb()`, `Color.fromRgba()`, `Color.fromIntRgb()`, `Color.fromIntRgba()`, and `toHex(true)` for a hex string with the alpha. `toHex()` is unchanged.
- Colour helpers (#147): `Color.toHsl()`, `Color.fromHsl(h, s, l, a?)`, `Color.invert(withAlpha?)`, `Color.toInteger()`, `Color.contrasting(threshold?, light?, dark?)` and `interpolateColorByHsl(c1, c2, alpha)`. See `docs/manim-helpers.md`.
- Debug helpers (#147): `indexLabels(mob, options)` returns a `VGroup` of one number per submobject, centred on it, as vector `Text` with an outline behind the digits (`labelHeight`, `backgroundStrokeWidth`, `backgroundStrokeColor`; `raster: true` builds canvas-text `Integer` labels instead); `familyTree(mob)` returns the family as an indented outline and `printFamily(mob)` logs it. `RandomColorGenerator({ seed, sampleColors })` with `next()` picks colours from a list, repeatably when seeded. See `docs/manim-helpers.md`.

**Text, TeX, code and tables**

- `Code` options `theme` (15 named themes with Pygments' colours, listed in `Code.themes`), `backgroundConfig` and `paragraphConfig`, as in Manim CE (#154). `loadCode(path, config)` reads a source file in Node (a path, or a `file:` or `http(s):` URL), or fetches one in the browser, and takes the language from its extension (`codeLanguageOf(fileName)`). A `Code` without these options is unchanged.
- `TexTemplate` and the `texTemplate` option of `MathTex` / `Tex` (#153): macro definitions in the preamble are available to that mobject and to no other. `mathTexDvisvgm` uses the whole template document. Without the option nothing changes. See `docs/manim-helpers.md`.
- `Code` option `lineNumbersFrom` (#154): the number shown beside the first line. Default 1, which builds the same mobject as before.
- `registerFont(source, family)` and `registerFontSync` (#137): register a font under a family name so `new Text("hi", { font: family })` draws with its outlines (`Text`, `VText`, `VectorDecimalNumber`). The root export is vector-only and takes a URL, bytes or a parsed font; the `@johnhenry/ecmanim/node` export also takes a file path and registers the family with the canvas, so raster text (`RasterText`, `DecimalNumber`) uses the same font, including in `renderParallel` workers. Also `getRegisteredFont(family)` and `unregisterFont(family)`. A font name that is not registered renders as before. See `docs/manim-helpers.md`.
- `Text.fontSize` and `MathTex.fontSize` can be assigned, in scene units like the option (#136): the built mobject is scaled about its centre by `new / old`. Also `MathTex.getTex()` / `getTexString()`, `Text.getText()`, `Text.setColorByText()` and `setColorByTextToColorMap()`.
- `getPartsByTex`, `getPartByTex`, `setColorByTex` and `setOpacityByTex` also take a `RegExp` or an array of substrings and `RegExp`s (`TexSelector`); a string works as before. `TexText` is an alias of `Tex`, for ManimGL ports. Refs #136.
- `VectorDecimalNumber` (#155): `fontSize` can be assigned and rescales the number about its pinned edge; `getTex()` returns the displayed string (also on `DecimalNumber` and `Integer`); blending two numbers blends `value` and `fontSize` and fades surplus digits, so `play(num.animate.setValue(100))` ends on 100 where it used to keep the old digit count and value. Glyph outlines are cached per font. `RasterDecimalNumber` and `RasterInteger` name the canvas-text numbers, which `DecimalNumber` and `Integer` still are. See `docs/primitives.md`.
- `Table` and `Matrix` (#135): `Table.create(options)` (CE's build-up animation, returned as a `TableCreation`), `Table.getHighlightedCell`, `addBackgroundToEntries` on both, `Table.scale(factor, { scaleStroke: true })` scaling the grid lines' strokes, camelCase config keys (`vBuff`, `hBuff`, `rowLabels`, ...), `matrixToTexString`, the `TexMatrix` alias, and ManimGL's `Matrix.swapEntryForDots`, `swapEntriesForEllipses` and `getEllipses`.
- `Matrix.getRow`, `Matrix.getColumn`, `Matrix.setRowColors`; `Table.setRowColors`, `Table.setColumnColors`, `Table.getLabels`, `Table.getEntriesWithoutLabels`. Refs #135.

**Axes, graphs and fields**

- `NumberLine` (#138): `addLabels(dict, options)`, `addTicks()`, `direction` and `buff` options on `getNumberMobject`, and config keys `includeTicks`, `longerTickMultiple`, `unitSize`, `labelDirection` and `lineToNumberBuff`. With none of them set a line is built as before.
- `Axes` helpers (#139): `getLineFromAxisToPoint(index, point, options)`; `lineFunc` and `lineConfig` options on `getHorizontalLine`, `getVerticalLineToPoint` and `getLinesToPoint`; `edge`, `rotation` and `rotationAxis` on `getXAxisLabel` / `getYAxisLabel`; `dot` and `dotConfig` on `getGraphLabel`; `getScatterplot(xValues, yValues, dotConfig)`; `bindGraphToFunc(graph, func, { jagged })`, which redraws a graph from a function on every frame; and `ThreeDAxes.plotSurface(func, options)` with an optional `colorscale`. Calls without the new options build the same mobjects as before. The option types `AxisLineOptions` and `AxisLabelOptions` are exported.
- `NumberLine` config keys `rotation`, `labelConstructor` and `decimalNumberConfig` (#138, Manim CE). The last two also work on the axes of `Axes`, `ThreeDAxes`, `NumberPlane` and `ComplexPlane`. Without them every line and axis is built as before.
- `NumberLine`: `getTickMarks`, `getTick`, `getNumberMobject`, `getNumberMobjects`, `addNumbers`, `getUnitVector`, `rotateAboutNumber`, `rotateAboutZero`. Refs #138.
- `ThreeDAxes.getZAxisLabel(label)` and `ThreeDAxes.addAxisLabels(x, y, z)` (#140).
- `Axes`: `plotDerivativeGraph`, `plotAntiderivativeGraph`, `getTangentLine`. `plotDerivativeGraph` differentiates in data space (CE uses the on-screen tangent angle). Refs #139.
- `NumberPlane` options `fadedLineRatio` (default 1, no faded lines) and `fadedLineStyle` (#128).
- `ComplexPlane.getCoordinateLabels` and `getDefaultCoordinateValues`. Refs #140.
- `TimeVaryingVectorField(func(point, time), config)` (#164): an `ArrowVectorField` whose function also takes a time. By default it keeps its own `time` and advances it with a per-frame updater, as ManimGL does; with `time: ValueTracker | (() => number)` it is a pure function of that clock and seek-safe. `setTime(t)`, `incrementTime(dt)`, `updateVectors()`, `usesClock`. See `docs/manim-helpers.md`.
- `StreamLines` option `integrator: "euler"` (#129): builds the lines as Manim CE does (start points on the grid with CE's seeded noise, forward Euler steps of `dt`, stop on leaving the ranges grown by `padding`, every k-th point kept, smooth curve), with CE's defaults for the ranges, and the options `noiseFactor`, `padding`, `zRange` and `threeDimensions`. The default stays `"rk4"` and builds the same lines as before. See `docs/manim-helpers.md`.
- `odeSolutionPoints(func, state0, time, dt?)` (#164): samples the solution of `dstate/dt = func(state)` with fixed-step RK4 (ManimGL's `ode_solution_points`).
- Graph layout `"shell"` with `layout_config.nlist` (#141): the multi-ring layout of networkx's `shell_layout`, with an optional `rotate`. `"shell"` without `nlist` and `"planar"` build exactly what they did; that they are the circular and spring layouts is now documented.

**Scenes, cameras and lights**

- `scene.wait(duration, { stopCondition, frozenFrame })` and `waitUntil(fn, maxTime)` (#144). A hold with a stop condition is rendered every time, never taken from the partial-movie cache; `onSegment` gets `uncached: true` for it. Plain waits keep their cache keys.
- `Scene` z-order helpers and accessors (#144): `bringToFront()` takes several mobjects (one works as before), plus `bringToBack(...mobs)`, `removeAllExcept(...mobs)`, `replace(old, new)`, `getTopLevelMobjects()` and `getMobjectFamilyMembers()`.
- Scene input listeners (#166): `scene.on(type, handler)` (returns an unsubscribe function), `off`, `listenerCount` and `_emit`, with DOM-style event names (`pointerdown`, `pointermove`, `pointerup`, `wheel`, `keydown`, `keyup`, or your own). `scene.acceptsEvents` switches delivery off; the browser recorders set it to false unless called with the new option `liveInput: true`. `Camera.fromPixel(pixel)` is the inverse of `toPixel` for a 2D camera; `ThreeDCamera.rayFromPixel(pixel)` returns the line of points behind a pixel. Nothing emits these events yet (no browser, player or Studio wiring, no mobject listeners), and a Node render never does. The types `SceneEvent`, `SceneEventType` and `SceneEventHandler` are exported. See `docs/manim-helpers.md`.
- `scene.saveState()` and `scene.restoreState(state?)` (#159): a whole-scene checkpoint like ManimGL's `SceneState`. A state holds a copy of every mobject, the draw order, the camera and the scene clock; restoring writes the saved data back into the original mobjects (references and updaters survive, also for children of a group) and rewinds `time`, `frameCount` and `playCount`. It throws while a render is writing frames (`scene.writingFrames`). `SceneState` is exported. See `docs/manim-helpers.md`.
- `ThreeDCamera` field of view (#148): `getFovy()`, `setFovy(radians)` and a `fovy` constructor option, converted to and from `focalDistance` as ManimGL does (`frameHeight / (2 * tan(fovy / 2))`). The default focal distance stays 20.
- `Mobject.fixInFrame()`, `unfixFromFrame()` and `isFixedInFrame()` (#160): set, clear and read the flag `ThreeDScene.addFixedInFrameMobjects()` sets, on the mobject and its family. Read under a 3D camera, by the Canvas renderer's z-buffer path and the Three/WebGL renderer (see Fixed).
- `ThreeDCamera` accessors (#148): `getPhi`/`setPhi`, `getTheta`/`setTheta`, `getGamma`/`setGamma`, `getZoom`/`setZoom`, `getFocalDistance`/`setFocalDistance`, and `incrementTheta`/`incrementPhi`/`incrementGamma`. They read and write the existing fields.
- Light mobjects `AmbientLight`, `SunLight`, `PointLight` and `SpotLight` (#180), with their `LightMobject` base class, for the Three.js backend with `lit: true`. A scene that holds any uses them instead of the default directional and ambient pair; with none, the default pair is used as before. `lit` is now an option of `play()` / `record()` in `@johnhenry/ecmanim/browser-three` and of `renderGL()` (default off, as before); until now only `ThreeRenderer` itself took it. The Canvas renderer, and the Three.js one without `lit`, ignore lights and warn once per light. See `docs/renderers.md`.
- `frameRounding: "grid"` on `Scene`, or the config key `frame_rounding` (#183): every play() and wait() ends on the scene clock's frame grid, so the video stays within half a frame of `scene.time` and of the audio placed there. The default, `"segment"`, is unchanged. See `docs/timeline.md`.
- `ShaderMobject` (#161), data model only: fragment and vertex shader source, uniforms (`setUniform`, `setUniforms`, `getUniform`) and a rectangle. No renderer draws it yet; the Canvas, SVG and Three.js renderers each warn once per mobject type. See `docs/renderers.md`.
- `fixedStep` on `physics()`, `rapier2d()`, `rapier3d()` and `Pendulum` (#183): the simulation takes steps of a fixed length, so it moves alike at every frame rate. See `docs/physics.md`.

**Rendering, inspection and Studio**

- Encoder settings for faster preview renders (#169): `render()` and `renderParallel()` take `encoderPreset` (x264 `ultrafast` ... `veryslow`), `crf` (0 to 51), `threads` and `draft` (shortcut for `ultrafast` + CRF 28; an explicit `encoderPreset` or `crf` wins). CLI: `--draft`, `--encoder_preset`, `--crf`, `--threads`, also with `--workers`. Preset and CRF apply to `mp4` only; `threads` applies to every ffmpeg frame encode. With none set the ffmpeg command line is unchanged (`medium`, CRF 18). A non-default preset or CRF gets its own partial-movie cache files, so draft and full-quality segments are never mixed; default cache keys are unchanged. A bad value is refused before rendering starts. Not read from `manim.config`, and `renderGL` does not take them. See "Draft encodes" in `docs/cli.md`.
- `renderGL` option `capture: "webcodecs"` (#254, split from #181): frames are encoded in the page by a WebCodecs `VideoEncoder`, each with its own timestamp, so the output has exactly one frame per scene frame at exactly `fps` and the capture is not paced to real time. An mp4 the browser encoded as H.264 is written without an ffmpeg step; a VP9 capture is converted (the result's new `capture`, `codec` and `transcoded` fields say which). `recordMp4(Scene, options)` is exported from `@johnhenry/ecmanim/browser-three`. The default stays `capture: "mediarecorder"` and its harness page is unchanged. See "Frame-exact capture with WebCodecs" in `docs/renderers.md`.
- `max_files_cached` (#146): a config key (alias `maxFilesCached`), a `maxFilesCached` option on `render()` and `renderParallel()`, and a `--max_files_cached <n>` CLI flag that cap the files kept in `<output dir>/partial`. A render with a limit set deletes the least recently used partials after writing its output and never deletes its own segments. The default is no limit, as before (Manim CE defaults to 100). `prunePartialCache(cacheDir, maxFiles, keep?)` is exported from `@johnhenry/ecmanim/node`. See `docs/cli.md`.
- `withConfig(overrides, fn)` in `@johnhenry/ecmanim/node` (#146): runs `fn` with the overrides merged into `config` and restores `config` afterwards, also when `fn` throws or its promise rejects (manim's `tempconfig`).
- `play()` in the browser and browser-three backends accepts `signal` (`AbortSignal`). Aborting stops playback, including `loop: true`, and rejects `play()` with `signal.reason`; browser `play()` also pauses the sounds it started.
- **Inspection storyboards: `ecmanim inspect --storyboard <dir>`** (#173, first three steps). Writes contact sheets of the inspected frames, `storyboard-01.png` and so on: the frame at the end of every play() and wait() (or the `-t` times), six 960 by 540 tiles to a sheet, each captioned `#idx t=1.50 file:line`. A frame whose pixels equal the one before is left out unless the times were explicit. Without the flag nothing changes. From code: `renderStoryboard(scene, report, options?)`, `contactSheets(frames, options?)`, `contactSheetLayout(count, options?)` and `storyboardCaption(frame)` in `@johnhenry/ecmanim/node`, and `segmentEnds(segments, sceneDuration?)` and `storyboardFrames(report)` in `@johnhenry/ecmanim/measure`. Problems are not marked on the pictures yet. See [docs/measurement.md](docs/measurement.md#storyboards).
- Before/after storyboards (#173): `ecmanim inspect new.ts --storyboard <dir> --before old.ts` (or `--before-scene <name>`) writes `before-after-01.png` and so on, each moment before the change on the left and after it on the right, with one number for a problem on both sides, and lists which problems are resolved, unresolved, new or unknown. `--no-marks` draws a storyboard without boxes. The report and exit status do not change. From code: `renderStoryboardComparison` in `./node`; `compareProblems`, `comparedProblemsAtFrame` and `storyboardPairs` in `./measure`. See `docs/measurement.md`.
- `ecmanim inspect --storyboard` boxes each problem in red with its number in the report, and can be combined with `--from`/`--to` (#173). `renderStoryboard()` takes `window` and `marks`, `contactSheets()` frames take `boxes`, `inspectMotion()` takes `allOccurrences`, and `problemsAtFrame()` is new in `./measure`.
- Studio selection (#158): `createSelection()` (click, shift-click, rectangle, highlight boxes, `copyAsCode()`), `renderSelectionOverlay()` and `screenRectOf()` on `./studio`.
- `ServiceWorker` option `progressTimeoutMs` (default 30000).

**Voiceover**

- Recorded narration in the browser (#251). `openaiBlobProvider()` and `elevenLabsBlobProvider()` (`ecmanim/browser`, `ecmanim/browser-three`) synthesize a clip as a Blob URL, through a route of your own server (`baseUrl`) or with a key the visitor supplies. `record()` and `recordMp4()` take `audio: true` to put `scene.sounds` into the WebM or MP4; without it recordings are unchanged. `play()` of `ecmanim/browser-three` plays sounds with `audio: true`. See `docs/voiceover.md`, also for how to handle the API key.
- Voiceover clip cache (#175), all opt-in or inert until used; the default cache directory and clip names are unchanged:
  - `readableNames: true` names new clips `<slug>-<hash>.<ext>`; a clip cached under the plain hash name is still used.
  - Word timings beside the clip: when a provider returns `wordBoundaries`, `voiceover()` writes `<clip name>.json` in the cache directory and reads it back on a later cache hit. `readTimingSidecar`, `writeTimingSidecar` and `timingSidecarPath` are exported from `@johnhenry/ecmanim/node`.
  - `timestamps: true` on the `elevenlabs` provider calls `/with-timestamps` and returns `wordBoundaries`; `wordsFromCharacterTimings(alignment)` is exported.
  - Recording override: a file in the cache directory with the clip's name and another audio extension is used instead of synthesis (`recorded: true`), with its length from ffprobe and proportional bookmark timing unless a timing JSON is present.
  See `docs/voiceover.md`, which also has the recipe for committing clips to a project (`cacheDir: "voice"`).
- Voiceover in the browser (#56): `voiceover()` and the live `"web-speech"` provider (Web Speech API) on `./browser` and `./browser-three`, with bookmarks timed by word count, or by the measured words when the same text is spoken again. The speech plays through the device and is **not** part of `record()` or any other export. See `docs/voiceover.md`.

**Rigs and types**

- `rigToJSON(skeleton, { functions? })` and `rigFromJSON(json)` in `@johnhenry/ecmanim/skeletal` (#94): save a `Skeleton` (bones with limits, placement, drawing options, constraints and the constraint set's options) as versioned JSON (`RIG_JSON_VERSION` 1) and build it back with the same joint positions and constraint fingerprint. A function-valued field (a connector's `slide` callback) is refused by default with an error naming the constraint; `{ functions: "snapshot" }` saves its current value. The current pose and IK chains are not saved. See `docs/skeletal.md`.
- Types (#179): `animateOf(mob)` with `Animate<M>`, and the closed option types `StrictNumberLineConfig`, `StrictAxesConfig`, `StrictNumberPlaneConfig` and `ClosedOptions<T>`. `mob.animate` and the open option types are unchanged.

**Documentation and development**

- `docs/colors-and-constants.md` (#222): every named colour with its value, the colour palettes and data scales, the colour conversion functions, and the direction, spacing and default constants. 136 exports that no page named are documented.
- `llms.txt` at the repository root and in the npm package (#176): a numbered primer for coding agents (install, a first scene, placement, `.animate`, graphs and `ValueTracker`, checking a frame before rendering) and links to the guides as Markdown. `test/llms.test.ts` type-checks and runs every program in it, checks every export it names against the API-surface snapshot, and checks its links. The README has an "install with a prompt" line.
- **Docs: the exports only `./node`, `./browser`, `./skeletal`, `./measure` and the two Rapier entry points have** (#222, steps 1 and 2): a new [Loading images and SVG files](docs/images-and-svg.md) page (`loadImage`, `imageMobject`, `imageFromArray`, `loadSVG`), and sections for parallel rendering from code (`discoverSegments`, `partitionSegments`, `renderSegmentRange`), `connectCDP`, `QUALITY_PRESETS`, `resolveConfig`, `flushCache`, `loadPlugins`, the four TTS provider objects, `parseBookmarks`, `hashFile`, `resolveFontPath`, the browser video providers, `webCodecsAvailable`, `recordMp4` and the `download*` helpers, `ManimPlayerElement`, `SpaceConverter`, `Rapier2DEngine` / `Rapier3DEngine`, `ROOT_JOINT`, `wrapAngle` and `MAX_WEIGHTED_ANCHORS`. Those entry points are now out of the docs coverage baseline, apart from the names they re-export from the root.
- **Docs: [Render service API](docs/service.md)**, a page for the 18 exports of `@johnhenry/ecmanim/service` (start a coordinator and a worker from code, validate a job, verify a webhook signature, swap the job store or the artifact storage), and the four helper exports of `./encoders` (`createFrameEncoder`, `encodePng`, `msToDelay`, `crc32Update`) in [docs/encoders.md](docs/encoders.md) (#222). Both entry points are now out of the docs coverage baseline.
- `docs/manim-helpers.md` documents the helpers above.
- Development only: `fast-check` as a devDependency with property tests for the rate functions and the Bezier helpers, shared generators in `test/_strategies.ts`, and an `npm run test:coverage` script (#177). A `mobjectsVisited` work counter and growth-law tests for the cost laws (#170). Nothing in the published package changes.
- Development only: records beside the parity goldens (`case.json`, `review.json`) with a staleness test, and `npm run corpus -- status | record | diff | render | review` (#178). See `test/golden/parity/README.md`.

### Changed

- `loadMermaid` warns once when mermaid 13 is installed, whose output it does not read yet, and its install hint names `mermaid@11` (#194).
- `MathTex` / `Tex` reuse the MathJax output of a string that was typeset before (#171), so repeated constructions are faster. The mobjects built are the same. The memo is bounded, and strings with definitions, labels or equation numbers bypass it.

### Fixed

- Security: the built-in voiceover providers no longer build shell commands. The `"system"` provider passed the `voice` name to a shell without escaping it, so a crafted name could run commands; cache paths had the same problem in the `"system"` and `"silent"` providers and in `audioDurationSeconds()`. `say`, `espeak-ng`, `ffmpeg` and `ffprobe` now get their arguments directly, without a shell. Narration that starts with `-` is spoken instead of being read as an option.
- A render after an edit no longer shows cached frames from before it in these cases (#303): another image in the same file (the key has the pixels, not the path), another font file under a registered name or in the `fonts` option, an edited method of an animation class with `_hashExtra()`, an animation that does not extend `Animation`, and a class of your own, or a patch of a library class, that replaces a method such as `getSubpaths()` or `strokeScale()`. The version of ecmanim is part of the names of the partial files, so a new release never reuses those of an older one. A script made by a bundler cannot read the version, so there a new release can reuse old segments: call `flushCache()` after an update.
- `--workers` and `renderParallel()` render a scene that uses `MathTex` or `VText` without loading MathJax or a font itself, as a render without workers does (#327). They stopped with "MathTex requires MathJax" or "VText needs a font".
- `inspect --storyboard` works for a scene that has no `play()` or `wait()` (#173): it stopped with `Storyboard failed: [object Object]`. `recordScene()` and `createFrameSeeker()` with `keep: [0]` failed on such a scene for the same reason.
- `record()` in `./browser` and `./browser-three`, and with it `renderGL`'s default capture, no longer loses the last frames on a busy machine, or all of them, which left a 110-byte file (#263). The recorder was stopped while frames were still being read back and encoded; now it stops when all are written, or when none has come for a second.
- `ArcBetweenPoints` without a `radius` reported a wrong `radius` and `getArcCenter()` (#133): 2.105 instead of 2.828 for a quarter circle between two points 4 apart. What it draws was right and does not change.
- `Code` colors HTML attribute values on the line after their `=`, and long lines of CSS no longer take time that grows with the square of their length (#300).
- `setPointsByEnds()` of `Line`, `Arrow` and `DashedLine` starts on the outline of a round mobject (#309). It used the bounding box, so a line between two circles that were not exactly level or upright began at the corner of the box, off the circle. A straight side that faces the other end squarely gives its middle as before, and the corner from 5 degrees on, with a smooth change between them. The end of the line no longer jumps when two boxes slide past each other. A triangle or another shape whose corner points at the other end gives that corner.
- `new VectorDecimalNumber(1, { font: "Some Family" })` with a family that is not registered uses the default font, as `Text` does (#155). It threw a `TypeError`.
- `SVGMobject` reads what a file states (#152): `<use>` (of shapes, groups and `<symbol>`s with their `viewBox`, also inside `<clipPath>`), `<rect rx ry>` corners, `<style>` rules with class, id and tag selectors, and explicit `fill-rule`, `stroke-linecap` and `stroke-linejoin`. Shapes behind `<use>` were missing, which includes the glyphs `dvisvgm --no-fonts` writes, and class-styled shapes were black. The `<use>`s of one file copy at most 100,000 elements and 2,000,000 points; past that a warning is logged and the rest is not drawn. A file with more shapes than fit in one function call no longer throws `Maximum call stack size exceeded`.
- `SVGMobject` draws the dashes and miter limits a file states (#152), with `pathLength` and percentages. A line can have at most 10,000 dashes and a file 20,000; lines beyond that stay solid and a warning is logged.
- Dashed lines of an `SVGMobject` have butt caps when the file sets no `stroke-linecap` (#313), as in SVG. ecmanim's round caps filled the gaps between short dashes. A dot (a dash of length 0) needs a round or square `stroke-linecap` in the file to show, as in a browser. Lines without dashes keep round caps.
- The timeline JSON names the easing of an animation that has a `lagRatio` it does not use (#144), such as an `.animate`, and of a group whose parts start together.
- The options of `Flash`, `Wiggle`, `Circumscribe` and `ApplyWave` are part of the partial-movie cache key (#143), the older ones too (`nWiggles`, `fadeOut`, `amplitude`, `rateFunc`, ...). Changing only such an option used to give the same key, so a stale cached segment could be reused. Segments with these animations are rendered once more after the update.
- An explicit `fillRule` is part of the partial-movie cache key (#152), so changing only a `fill-rule` renders again instead of reusing the old segment. Keys of scenes without one are unchanged.
- **Two segments with one picture and length but different frame counts share no cached partial** (#183). An anchored play() or wait() (`at`, `until`, `waitUntilMarker`) can have a frame more or less than the same segment elsewhere; it then reused the other's partial movie, and the cached video was that frame off. Such segments get their own cache key; all other keys are unchanged.
- `voiceover()` in a page works with a provider of your own that returns an audio URL (#251): it failed on loading `node:child_process` unless the provider returned word timings. The browser's `play()` no longer hurries the picture ahead of the clip after waiting for a slow provider.
- The ElevenLabs provider sends `voice` as one path segment and refuses `.`, `..` and an empty one. The OpenAI and ElevenLabs providers no longer pass on errors that can quote the API key: a key with a line break in it, or a response that is not JSON (#251).
- `ecmanim init` and the `py2ts` command import from the package name they were installed under, so their output resolves with `@johnhenry/ecmanim`. The `py2ts()` function's default is unchanged.
- `renderGL` scene modules may import `@johnhenry/ecmanim/browser-three`.
- The render-service worker no longer waits forever on a progress report that never settles (#190).
- The `ecmanim-practical-authoring` skill's `layout.ts` imports `@johnhenry/ecmanim/node`.
- The ASS golden-frame tests (`test/ass-mobject.test.ts`) load the font their goldens were drawn with, DejaVu Sans 2.37, by name (or `ECMANIM_PINNED_FONT=<path>`) instead of the machine's default sans. On a machine whose default sans is another font (Noto Sans on NixOS, Helvetica on macOS) 20 of them failed with 1-3% pixel differences. Without that font they skip with the reason printed; in CI, or with `ECMANIM_REQUIRE_PINNED_FONT=1`, a missing font is a failure, and CI installs `fonts-dejavu-core` for the main test job. Test-only; no golden changed.

## 0.20.0 — 2026-12-19

### Added

- `Scene.dispose()` and `runAndDispose(scene, fn)` (exported from `scene/Scene.ts`): cancel every still-live `spawn()` task the way `cancel()` does (the generator's `return()` runs once, so `finally` blocks run). Idempotent; an error from a `finally` surfaces after every task has been cancelled. Run automatically when the scene ends (see Fixed).

### Fixed

- `Scene.spawn()`: a task that throws is now finished. The error surfaces once from the frame loop (as before), the task is `done`, its `join()` resolves and other tasks keep running; it used to rethrow on every later frame. If the generator's `next()` threw, `return()` is not called (the generator is finished); if an animation step (`begin`/`interpolate`/`finish`) threw, `return()` is called once, as `cancel()` does, so its `finally` blocks run.
- `Scene.spawn()`: tasks still running when the scene ends are now cancelled like `cancel()`. This covers `Scene.render()`, `runConstruct()` (Node, browser, player, seek, parallel and plan render paths), including when construct throws or `sampleSceneAt` stops early. A task is never cancelled at the end of a `play()`/`wait()`. Refs #230.

## 0.19.0 — 2026-12-19

### Added

- `ecmanim mcp --project <dir> [--allow-render]`: an MCP server over stdio (docs in `docs/mcp.md`). Read-only tools list scene and timeline files, validate a timeline, describe the bundled skills and list render jobs on a coordinator. `ecmanim_inspect_scene` and `ecmanim_render_scene` run scene code, so they are refused unless the person starts the server with `--allow-render` or `ECMANIM_MCP_ALLOW_RENDER=1`. Every path is confined to `--project` (no absolute paths, `..` or symlink escapes), renders are capped (1280x720, 30 fps, low or medium quality, 300 s, 64 MiB), run in a child process with a scrubbed environment, and write only to `ecmanim-mcp-out/`. A coordinator URL and token come from the server's environment only.
- `@johnhenry/ecmanim/mcp`: `createEcmanimMcpServer`, `serveEcmanimMcpStdio`, `loadSkillCatalog`, `skillsDir`, `LIMITS` and `OUTPUT_DIR` for embedding the server. `@modelcontextprotocol/server` and `zod` are optional peer dependencies, loaded only by the `mcp` subcommand and this entry (the command prints the install command when they are missing); no other entry point imports them.
- `ecmanim_render_scene` also returns a PNG still as MCP image content (base64, `image/png`) when the file is at most 1 MiB (`LIMITS.maxInlineImageBytes`), so an agent without a shell can see the render. Larger PNGs return the path plus a note; GIF, MP4 and WebM are never inlined. The text block and `structuredContent` are unchanged. `createEcmanimMcpServer` accepts `maxInlineImageBytes` to lower the cap.
- The `skills/` folder is served over MCP through the Skills extension, and a new `ecmanim-mcp` skill covers the tools, the render opt-in and error recovery.

### Changed

- `ecmanim_inspect_scene` and `ecmanim_render_scene` are now annotated `openWorldHint: true` (scene code is unsandboxed and can reach the network); they stay destructive, not read-only and not idempotent.

### Fixed

- `Scene.spawn(...).cancel()` now calls the spawned generator's `return()` once, so a coroutine's `finally` block runs on cancel (#230). Cancelling a task from inside its own step defers the `return()` until that step comes back. Cancelling a finished or already-cancelled task is still a no-op.
- The README no longer states a number of domain skills that had drifted; it links to the list in `skills/README.md`.

## 0.18.0 — 2026-12-15

### Added

- Documentation: a "Measure, inspect and place" README section, `docs/measurement.md` split into measurement, placement and comparison pages, a `docs/README.md` index and page titles for every docs page, the render-service CLI commands (`serve`, `worker`, `submit`, `jobs`) and the `./authoring` vocabulary in the reference, and runnable documentation examples that the test suite executes.
- `docs/shared-contract.json`, a vendored copy of the contract fixture shared with Constrain and Window Algebra, and a test that checks ecmanim's reason table against it.
- `limit-exceeded` is in the reason table (`conflict`).

### Changed (breaking)

- Failure `category` values follow the shared contract, one category per reason name across the libraries: `duplicate-id` is now `conflict` (was `invalid`), and a reason that is not in `REASON_CATEGORY` is now `conflict` (was `failed`), in `categoryOf` and in every failure built from it, including reflow rejections. Code that branches on `category === "invalid"` for a repeated id, or on `failed` for a custom solver reason without its own category, needs updating; `reason` is unchanged.

## 0.17.1 — 2026-12-14

### Fixed

- Documentation and shipped skills no longer contain notes about the maintainer's own machines or other private projects. The authoring module that defines `titleCardFormat` and `manimRenderProvider` is now `src/authoring/title-card.ts`; the public exports from `@johnhenry/ecmanim/authoring` are unchanged. The README now lists the `crossing` and `covered` inspection checks as implemented.

## 0.17.0 — 2026-12-14

### Added

- Measurement and inspection primitives for placing text and graphics without
  collisions (epic #200; guide in `docs/measurement.md`). All are read-only,
  need no layout solver, and add no dependency. Results are frozen snapshots
  carrying stable IDs and a stamp of space, units, origin, axis direction,
  anchor and time.
  - Geometry contract shared with Constrain and Window Algebra: structural
    `Point`, `Size`, `Rect` (min-coordinate corner), `Insets`,
    `CoordinateSpace` and `{ ok, rect } | { ok: false, reason, category, detail? }`
    results, where `category` is the closed set `invalid | missing | conflict | failed`
    (`REASON_CATEGORY`, `categoryOf`, table in `docs/measurement.md`); render pixels are the `frame` space; camera space is the current
    visible frame; `SPACES`, `toTopLeftYDown`, `fromTopLeftYDown`, rectangle
    helpers. Everything except `measureText`, `measureBounds` and
    `inspectScene` is on the new `@johnhenry/ecmanim/measure` subpath.
  - `measureText(text)`: line count, per-line baselines, ascent, descent, cap
    and x height, layout versus ink rectangles, font and shaping readiness, and
    an explicit `provisional` flag with reasons and per-metric quality.
    `textMeasurementKey` / `isTextMeasurementStale` detect when a held
    measurement no longer matches the text. Also measures `Paragraph`, `Code`
    and `MathTex` (outline ink only). (#201, partial: no browser comparison)
  - `measureBounds(mobject, { camera, clearance, clip })`: geometry, ink,
    stroke, effect, collision and projected (output pixel) footprints with
    listed approximations and visibility reasons, plus `measureAnchors` for
    center, edges, corners, start/end, centroid and sampled path points.
    `getBoundingBox()` is unchanged. (#202)
  - `createSpaceConverter(camera)`: forward and inverse conversion of points,
    directions and rectangles between local, world, camera and output space,
    including rolled, zoomed, mapping and 3D cameras, fixed-in-frame overlays,
    rays when no unique inverse exists, and behind-camera / near-plane reports.
    (#203)
  - `resolveSafeAreas`, `checkPlacement`, `SAFE_AREA_PRESETS`: named frame,
    title, action and caption regions with asymmetric insets and explicit
    units, static, time-scoped and moving exclusion zones, intentional-overlap
    exceptions and diagnostics. (#204)
  - `inspectFrame`, `inspectScene`, `snapshotFrame`, `runChecks`, `reinspect`: a
    versioned JSON report for cut, off-screen, text-overlap and small-text
    checks with suppression records and skipped-check reasons, and
    reinspection of a frame after a proposed correction; unmeasurable objects
    are listed under `skippedItems`. (#172, partial)
  - Measurement syncs the camera like the renderer (`syncCamera`, a detached
    copy), mirrors the renderer's fixed-in-frame rule, and `frameSpecOf` reads
    safe-area frame sizes from the camera.
- Measured placement, text reflow and motion checks (epic #200; see
  `docs/measurement.md`, example `examples/measure-placement.ts`). All are
  solver-free: nothing imports Constrain. They are on
  `@johnhenry/ecmanim/measure` only, not the root export, until the API
  settles. Every failure is `{ ok: false, reason, category, detail?, message? }`:
  plans, applications, hook results and reflow results (a discriminated union).
  - `planPlacement` / `applyPlacement` / `stackingSolver` /
    `attachPlacementHook`: measure, propose, validate (diagnostics before any
    mutation), then apply all-or-nothing. The solver is a plain function over
    the structural `Rect` contract; a built-in ordered-stacking solver is the
    default. The hook runs after updaters, camera effects and function tracks
    and before recorders and drawing, with pause/resume, freeze/unfreeze,
    detach, last-valid retention on failure, and targets that may be added,
    removed, replaced or reparented. The frame order is interpolate, updaters,
    camera effects, tracks, hook, `after-placement` updaters, recorders; the hook
    settles again after each `play()` finishes. A solver's own `category` and
    structured `detail` are kept; unmeasurable targets and obstacles drop out with
    a note; `applyPlacement` also rejects a plan whose obstacles moved; retention
    is in world space; a throwing solver, `targets()` or `onResult` is reported
    as a `failed` result and never aborts the render. (#207)
  - `reflowText` / `buildReflowedText`: author-ordered wrap, line spacing,
    grow, shrink within a minimum size, ellipsize, hide and reject, with
    remeasurement, bounded iterations, cycle and no-progress detection, the
    selected fallback and the information lost. `shrink` needs an explicit
    minimum size, CJK text wraps between characters, and the ellipsize search
    remembers its measurements. (#205)
  - `inspectMotion` / `analyzeMotion` / `motionOverlay`: per-frame (or strided,
    interval, timed) inspection of a scene's motion that reports transient
    overlaps and clipping with first, last and worst times and IDs, plus
    `jitter`, `abrupt-move` and `side-flip`, scoped exemptions and an explicit
    statement of what sampling cannot prove. Temporal thresholds are per second,
    so 15, 30 and 60 fps agree; a smooth pass is not a `side-flip`; an
    `AbortSignal` cancels a run. (#206)
  - `SceneObserver.priority` (optional, default 0) orders observers; with none
    set the order is unchanged. New optional `SceneObserver` fields:
    `editsGeometry`, `fingerprint()` (salts the partial-movie segment hash) and
    `settled()`. `addUpdater(fn, { stage: "after-placement" })` runs an updater
    after placement. Camera effects are now evaluated on skipped frames when an
    observer is attached, so a placement hook measures through the same camera
    as a sequential render.
- Inspection, completed (epic #200): `crossing` (a stroked path through a text's
  ink box) and `covered` (a later opaque fill over more than 30% of a text's 7x7
  sample points) join the layout checks, with grid-line and hidden-under-backdrop
  rules, suppression, `reinspect` and motion support; `ecmanim inspect` (JSON or
  human output, exit status 0/1/2, `-t 1.5,8,end`, `--every-frame`); `file:line`
  capture of the authoring play()/wait() (`captureSources`, `callerLocation`,
  `describeAnimation`), `inspectMotion({ sources })` and
  `toPlanIR(..., { sources: true })` (segments gain `source` and `animations`;
  off by default, so plans are unchanged); `MotionSampling` modes `segments` and
  `times` with `end`; crossing and occlusion over time. (#172, #206)
- A real-browser painted-pixel comparison of measured text ink
  (`test/measure-browser.test.ts`, `playwright-core` devDependency, CI job
  `browser-measure`), including text under tilted, rotated and zoomed 3D cameras
  and the browser font-load failure cases (no font, a failed load, a later good
  load). (#201)
- Native versus constrained placement fixtures (`examples/measure-compare/`,
  `test/measure-compare.test.ts`; epic #200, #209 partial): three clustered chart
  labels measured with a resolved font and placed natively, by ordered stacking,
  by an injected constrain-shaped solver and by hand, with leader lines, pin /
  contradictory pin / recovery, an overwide title that needs an explicit wrap,
  and recorded (illustrative) numbers. New `adaptTopLeftSolver`, `TopLeftSolver`,
  `TopLeftProblem`, `TopLeftItem`, `ConstrainedRules`, `TopLeftRules` on
  `@johnhenry/ecmanim/measure`; the real Constrain adapter is not required and
  not included.
- Comparison scenarios and published results for epic #200 (#209; guide in
  `docs/measurement.md`, "Scenario comparisons"). Six isomorphic scenarios
  (`examples/measure-compare/scenarios.ts`: moving math annotations, changing
  dashboard numbers, multilingual titles, an animated network, a captioned
  explainer, a deliberately impossible layout), each run under native,
  stacking, constrained (the real `@johnhenry/constrain/ecmanim` solver or the
  fake one, through the `constrained` slot or `ECMANIM_CONSTRAIN_SOLVER`) and
  manual placement, plus `reflow` for text that translation cannot fix.
  Recorded per scenario: overlap, clipping, legibility, displacement, leader
  crossings, jitter, solve and render time, memory and package overhead, for
  steady motion and for scene edits separately, in
  `docs/fixtures/measure-compare/` with published stills, short motion
  comparisons and `case.json` / `review.json` beside them in the shape #178
  proposes. Timings and memory are labelled machine-specific and never
  asserted. Run in Node and in Chromium (`browser-measure` CI job); constrain is
  loaded from an env-provided path and is never a dependency of the package.
  The same scenarios are also recorded in portrait and square frames, every
  published case carries a perceptual hash of each motion frame, a failed solve
  records the solver's own reason and detail, displacement is reported both as a
  total and per label, and an opt-in workflow (`constrain-real.yml`: manual,
  nightly or the `real-constrain` label) runs the fixtures against constrain at the
  recorded commit.
- Studio placement corrections (`createCorrectionSession`,
  `renderCorrectionPanel` on `@johnhenry/ecmanim/studio`; #208): diagnostic
  detail, proposed-versus-authored overlay with toggles, accept / accept all
  compatible / dismiss / pin / exclude / reset / undo / redo that never overwrite
  authored geometry, stale-proposal invalidation, optional provider, reinspection
  after accept, code and patch export, key bindings and a DOM panel. The panel is
  mounted by `startStudio({ corrections: true, correctionProvider })` (and
  `mountCorrectionPanel` on `@johnhenry/ecmanim/studio`) with pin / exclude, overlay
  toggles and a detail view; the overlay is drawn on the frame through the player's
  camera (`Player.liveMobjects`, `rerenderCurrentFrame(extra)`), so it is right under
  a panned or zoomed camera, as is `motionOverlay(report, { camera })`.
  `reset` keeps later hand edits and is undoable; `undo`/`redo`/`reset` refuse
  (`stale-history`) when their objects were replaced or edited. New failure reasons
  `no-provider` (failed), `stale-proposal`, `stale-history`, `unknown-target`,
  `nothing-to-accept|reset|undo|redo` (missing) and `no-compatible-proposal`
  (conflict). (#208)
- `Text` now keeps its font and construction layout (`_font`, `_wrapWidth`,
  `_layoutRecord`) so measurements can read them later.

### Fixed

- `Player` (and so `<manim-player>`, and Studio's previews) sized its display
  canvas from the canvas element's own width, which a fresh `<canvas>` reports
  as 300x150, so `quality="low"` rendered at 300x150 (#215). The quality preset
  now sets the resolution unless the host sets an explicit size: an explicit
  `pixelWidth`/`pixelHeight`, a `width`/`height` attribute, or a canvas-like
  object that cannot tell (unchanged). A second `Player` on a canvas an earlier
  one sized now takes its own preset: the size a `Player` writes is marked with a
  `data-ecmanim-player-size` attribute, and only a size the host sets afterwards
  counts as explicit.
- Text glyphs with non-finite outline points (#214): opentype.js `toPathData`
  rounds through `"e+3"` string arithmetic, which is NaN for a coordinate within
  float noise of an integer, as pen-x accumulation produces with Noto Sans digits
  ("QNaN-6.400"). The glyph and the rest of the line were then dropped from paint
  while `measureText` still covered all of it. Glyph path data now falls back to
  a serialisation of the path commands when the library's own output has a
  non-finite token (unchanged otherwise), and `measureText` reports
  `non-finite-geometry` as a provisional reason if any glyph still holds one.
- `adaptTopLeftSolver`'s cache fingerprint includes the wrapped solver and the
  rules function (and its default id now matches the documentation); a pin or
  anchor for an unknown object fails with `unknown-target`.
- `setDefaultFont()` failed in a browser that resolves `opentype.js` to its ESM
  build ("Cannot read properties of undefined (reading 'parse')"): that build has
  no default export. It now accepts either shape.
- `ecmanim inspect` and `inspectMotion` always measure the state after the last
  statement of the scene, so a scene with only `add()` or an `add()` after the
  final `play()` is inspected (the report's `samples` mark it `final`). A `-t`
  beyond the scene's duration (`unreached` in the report), an empty `--from/--to`
  range or a range outside the scene exits 2 instead of passing; an unknown scene
  name, `--fps 0` and `-t` with `--every-frame` also exit 2. (#172)
- Inspection draw order follows the renderer (`zIndex`, then depth under a 3D
  camera, then pre-order); grid paths are recognised by class (`NumberPlane` and
  `PolarPlane` subclasses) or a `_isGrid` marker rather than the constructor
  name; `BackgroundRectangle` (or `_isBackdrop`) hides lines under it whatever
  its fill opacity; the grid note counts distinct paths. (#172)
- Source locations still match ecmanim's own frames when the checkout path has
  spaces or other percent-encoded characters. (#172)

## 0.16.1 — 2026-12-09

### Fixed

- Loading a video clip (`loadVideo()`, `loadMedia()`, `extractFrames()`)
  failed on ffmpeg 9 with "Unrecognized option 'vsync'", because frame
  extraction passed `-vsync 0`, which ffmpeg 9.0 removed. ecmanim now reads
  `ffmpeg -version` once per process and passes `-fps_mode passthrough` on
  ffmpeg 5.1 and later (and on git snapshot builds with no release number),
  and `-vsync 0` only on older releases. The extracted frames are the same.
  Tested on ffmpeg 4.4, 5.0, 6.1, 7.1, 8.1 and 9.1.

## 0.16.0 — 2026-12-08

### Added

- `renderTimeline(scene, options)` (Node) writes a scene's timeline JSON
  without rendering any frames: one run of construct() with drawing off, the
  same document `render({ timeline: true })` writes.
- `TimelineRecorder` / `recordTimeline()` take an optional
  `{ omitSkippedFrames }`, which leaves out segments and frames a backend
  skipped. Default off (unchanged).
- `renderParallel()` takes `timeline` (as `render()` does) and returns its path.

### Changed

- `loadMermaid()` / `renderMermaidSvg()`: gitGraph commits without an id get
  the same id on every load of the same source (they were random per load).
  Ids still look like `0-1a2b3c4`; give commits an `id:` to pin the label.

### Fixed

- Seeking a scene that draws from a seeded generator created once at module
  level (`useRandom(7)`, `mulberry32(7)`) gave different frames from
  `render()`, because the second run of construct() carried on the
  generator's sequence. Each run of construct() (render, seek, a parallel
  render's segment discovery and workers) now replays a seeded generator from
  where the first run used it; the first run draws exactly the numbers it did
  before. This also makes `renderParallel()`'s sequential fallback match a
  plain render for a plain construct function, whose discovery pass used to
  advance the generator. Runs that overlap in time (`Promise.all` over
  several `renderFrameAt()` calls) each keep their own place in a shared
  generator under Node, Deno and Bun; in a browser, overlapping runs share
  it. `Math.random()` / `Date.now()` in scene code still can't be replayed.
- Seeking a scene with a Mermaid gitGraph gave different commit labels from
  `render()` (see Changed).
- An anchored play() (`at` / `offset` / `until`) now works out again, after the
  hold, the target of animations built before the call: `.animate` builders
  inside `AnimationGroup` / `LaggedStart` / `Succession` / `Repeat` or built
  with `.build()`, `ApplyFunction`, `ApplyPointwiseFunction`,
  `ApplyPointwiseFunctionToCenter`, `ApplyMatrix`, `ApplyComplexFunction`,
  `ScaleInPlace`, `TransformFromCopy`, and the grow/shrink point of
  `GrowFromCenter`, `GrowFromEdge`, `SpinInFromNothing` and `ShrinkToCenter`.
  They used to keep the target they
  had when built, undoing what updaters did during the hold. Plays without an
  anchor, and anchored plays with no hold, are unchanged.
- `render({ timeline })` with an animation range (`fromAnimationNumber` /
  `uptoAnimationNumber`, CLI `-n`) and CLI `--timeline` with `--workers` were
  refused; both now write a timeline that matches the video.
- CLI `-n` with `--workers` rendered the whole scene (the parallel render has
  no animation range and the range was dropped). `-n` now renders
  sequentially, with a note that `--workers` is ignored.

## 0.15.0 — 2026-12-08

### Added

- Seek to any time: `createFrameSeeker()` and `renderFrameAt()` (Node) return
  any frame without rendering the frames before it, byte-identical to the same
  frame of `render()`; `recordScene()` / `snapshotSceneAt()` are the isomorphic
  core. `Scene.observe()` reports segment and frame events.
- Timing markers (`beat:N`, `bar:N`, `section:name`, `word:N`, `cue:name`) via
  `new Scene({ markers })` or `scene.addMarkers()`, and `play()` anchors
  `at` / `offset` / `until` that start or end a play() on a marker.
  `waitUntilMarker()`. Anchored holds end on the frame grid
  (`round(t * fps)`), so output frames don't drift from the music. A play()
  without anchors is unchanged.
- `scene.functionTrack(target, channel, fn)`: a channel driven by a function of
  scene time each frame; `bakeKeyframes()` turns a sampled function into keys.
- Timeline recording: `render(..., { timeline: true | path })` and
  `ecmanim render --timeline` write `<output>.timeline.json` (markers,
  segments, layers with eased keyframe and function tracks), validated before
  writing. `recordTimeline()`, `TimelineRecorder`, `trackValueAt()`. Not
  combinable with `--workers` or an animation range (refused up front).
- Timeline JSON Schema 0.1.0 in a separate package,
  `packages/timeline-schema` (`@johnhenry/ecmanim-timeline-schema`, not yet
  published), with a zero-dependency validator and `timeline-validate` CLI.
  ecmanim bundles the same schema (`TIMELINE_JSON_SCHEMA`,
  `validateTimeline()`) and adds `ecmanim validate-timeline`.
- `MediaLayer` and `loadMedia()` (Node): a generated image or video clip as a
  timed layer whose frame is a function of scene time (seek-safe), started on a
  marker, with sha256 hash and provenance (prompt, seed, model, licence)
  recorded as a `media` layer in the timeline.

## 0.14.2 — 2026-10-29

### Added

- Static `Scene.wait()` holds reuse one rasterized RGBA frame in Node ffmpeg
  exports, including cached and parallel rendering (#168). Dynamic update hooks
  and camera effects retain per-frame rendering; frame timing and cache output
  are preserved. Custom backends may opt in with `FrameHandler.repeat`.

### Fixed

- Render-service workers drain in-flight progress reports before sending final
  statistics, preventing delayed reports or heartbeats from losing cache-reuse
  counts on completed jobs (#186).
- Homepage demo playback, replay, and WebM download failures now log the
  original error with an operation label instead of an unhandled rejection (#42).

## 0.14.1 — 2026-10-25

### Changed

- Node video rendering streams straight-alpha RGBA frames to ffmpeg, avoiding
  per-frame PNG compression in sequential and parallel renders (#167).
  Partial-movie cache misses encode as frames arrive with bounded buffering;
  existing cache files remain reusable. PNG stills and sequences retain their
  encoding, and video codec/quality defaults are unchanged.

## 0.14.0 — 2026-10-24

**Breaking: behaviour now matches Manim CE** (epic #114, Wave A). A source audit
against Manim CE and ManimGL found core behaviours that silently differed from CE,
so scenes ported from manim rendered differently. This release fixes them to match CE
outright. Existing ecmanim scenes may look different: groups now draw in sequence
with `Create`, `Write` timing follows the content's size, `VGroup.arrange` recenters,
group styling reaches children, `Axes()` defaults to CE's size with arrow tips, and
arrow tips are larger. Each entry below says how to get the old behaviour back.
The public API is additive: nothing was removed or renamed. ManimGX, which avoids
copying CE's bugs, also matches CE on every one of these.

### Changed (breaking)

Wave A of the manim-parity v2 epic (#114): behaviour and defaults now match Manim CE (#115, #116, #117, #118, #119, #123).

- `Create` (and `Uncreate`) default to `lagRatio: 1`, as in CE `creation.py`. A multi-part
  mobject now draws its children one after another instead of all at once; pass
  `{ lagRatio: 0 }` for the old simultaneous draw. Only family members that have
  points take a slot in the sequence (empty `VGroup` shells no longer do).
- `Write` takes its defaults from the mobject, as CE does: `runTime` is 1 below 15 drawing
  members and 2 from 15 up (was always 1.5), and `lagRatio` is `min(4 / max(1, n), 0.2)`
  (was always 0.1). The rate function stays `linear`. Existing `Write`s therefore run
  for a different time, and long texts stagger tighter. Explicit `runTime`/`lagRatio` are
  unchanged.
- `Write` now looks like CE's `DrawBorderThenFill`: each member's outline is traced first
  (width 2, in its stroke colour, or its fill colour when it has no stroke) with no fill,
  then the fill fades in. It used to fade the fill in while the stroke was still drawing.
  Raster `Text` still reveals as a typewriter.
- `UpdateFromFunc` and `UpdateFromAlphaFunc` default to `suspendMobjectUpdating: false`
  (was `true`). The target's own updaters now keep running during the animation; pass
  `{ suspendMobjectUpdating: true }` for the old behaviour.
- `thereAndBackWithPause(t, pauseRatio)` uses `a = 2 / (1 - pauseRatio)` (was
  `1 / pauseRatio`). The curve is unchanged at the default `pauseRatio = 1/3` and differs
  for any other value.
- `runningStart(t, pullFactor)` evaluates CE's 7-point Bezier `[0, 0, p, p, 1, 1, 1]`
  (was a 5-point `[0, 0, p, p, 1]`), so the dip and the approach to 1 are shaped differently.
- `new Axes()` defaults match CE (#118): `xRange` `[-7, 7, 1]`, `yRange` `[-4, 4, 1]` (was
  `[-5, 5, 1]` for both) and, whatever the ranges, `xLength` 12 and `yLength` 6 (was the range
  span, i.e. 1 data unit = 1 world unit). Scenes that relied on the span default (for example
  `Axes({ xRange: [0, 5], yRange: [0, 6] })`, now 12 x 6 world units) look rescaled; pass
  `xLength`/`yLength` to keep the old size. Two-term ranges get step 1.
- `Axes` draw arrow tips by default (CE `tips=True`; was off). Pass `tips: false` or
  `axisConfig: { includeTip: false }` for the old look. `BarChart` and `Candlestick` keep
  tip-less axes (CE `BarChart` passes `tips=False`). A tipped axis now spans its full length
  with the tip ending at the range end (the arrow used to be shortened by a 0.25 buff at both ends).
- Axes drop the origin tick and never label 0 (CE `exclude_origin_tick`, `numbers_to_exclude=[0]`;
  both are now `NumberLine` options, `excludeOriginTick` and `numbersToExclude`). With a tip the
  last tick at the range end is dropped too, as in CE.
- `NumberLine.getTickRange()` is anchored at 0 like CE (`[-1.5, 1.5, 1]` ticks at -1, 0, 1, not at
  -1.5, -0.5, ...), which is what keeps `NumberPlane`'s grid on integer lines.
- `new NumberPlane()` defaults to CE's `xRange` +-7.11 (the frame half-width), `yRange` `[-4, 4]`
  (was +-5), one data unit per world unit, and no axis tips. Its grid lines are anchored at 0.
- `Axes.addCoordinates(...)` honours its arguments (it ignored them before): one argument per
  axis, an array labels exactly those values, `null` keeps that axis's defaults, and
  `{ value: label }` places custom labels. Calling it again replaces the previous labels.
  `ComplexPlane.addCoordinates(...numbers)` takes real numbers and complex values (`{re, im}`
  or `[re, im]`) the same way.
- `StreamLines.create()`, `startAnimation()` and `endAnimation()` are implemented (they were
  no-op stubs returning `this`): `create()` returns an `AnimationGroup` of `Create`, one per line,
  in a seeded shuffled order; `startAnimation({ warmUp, flowSpeed, timeWidth, rateFunc,
  lineAnimationClass })` installs a deterministic flow updater; `endAnimation()` returns the
  animation that settles the lines to fully drawn (and throws if no flow is running).
  `create()` now returns an `AnimationGroup` rather than `this`.

- `setFill(color)` without an opacity now keeps the current fill opacity (CE
  `set_fill(color=None, opacity=None)`, `vectorized_mobject.py`: `update_rgbas_array` only
  writes the alpha channel "if opacity was passed in"). It used to force opacity `1`, so
  `new Circle().setFill(RED)` was solid; in CE (and now here) it stays unfilled because
  `Circle` has `fillOpacity: 0`. Scenes that relied on the old behaviour must pass an
  opacity: `setFill(RED, 1)`. `setStroke(color)` likewise keeps the current stroke opacity
  (and width, as before) instead of resetting the opacity to `1` (CE `set_stroke`).
  Internal and example callers that needed visible fill now pass the opacity explicitly.
- `mob.animate` is now also callable with animation options before the first method, as in
  CE `_AnimationBuilder.__call__` (`mobject.py`): `mob.animate({ runTime: 2, rateFunc: linear,
  lagRatio, pathArc }).shift(UP)`. This was a `TypeError` before; every existing
  `.animate.x()` chain is unchanged. Like CE, passing options after a method, or twice,
  throws. Additive extra: `mob.animate((m) => m.scale(2))` applies a function to the
  animated copy. (Listed under breaking only because the option call replaces a thrown error.)

- `setFill` / `setStroke` / `setStyle` / `setSheen` / `setSheenDirection` /
  `setBackgroundStroke` now recurse into the whole family by default (CE
  `family=True`, `vectorized_mobject.py`). Before, `new VGroup(a, b).setFill(RED, 0.5)`
  changed only the (invisible) group, so children kept their own fill and stroke.
  Scenes that styled a group and relied on children being left alone must pass
  `family: false` (positional, or in the options object).
- `VGroup.arrange(...)` now recenters the group at the origin (CE
  `arrange(center=True)`, `mobject.py`). The `VMobject`-level override that skipped
  centering is gone, so a `VGroup` row/column that used to start at its first
  child's position is now centered; pass `{ center: false }` for the old placement.
  `arrange` also forwards `alignedEdge`, `submobjectToAlign`,
  `indexOfSubmobjectToAlign`, `coorMask` to `nextTo`.
- `nextTo` now honours `alignedEdge` (CE `next_to`, `mobject.py`): the aligned edge
  of the mobject is flushed with the same edge of the target instead of always
  centering across the perpendicular axis. Also takes `submobjectToAlign`,
  `indexOfSubmobjectToAlign`, `coorMask`, and an options-object form
  (`nextTo(b, RIGHT, { buff, alignedEdge })`).
- `add()` throws when a mobject is added to itself (CE `ValueError`) or when the
  added mobject already contains the parent, instead of silently creating a cycle
  that made `getFamily()` recurse forever.
- `Arrow` / `Vector` / `LabeledArrow` / `DoubleArrow` default tip length is now
  **0.35** (Manim CE `DEFAULT_ARROW_TIP_LENGTH`, `constants.py`), up from 0.25, so
  existing arrows get visibly larger heads (`NumberLine`/`Axes` arrow tips, graph
  edges, vector fields and `LinearTransformationScene` basis vectors included).
  The drawn tip is clamped to `maxTipLengthToLengthRatio` (0.25) times the arrow's
  shaft length (CE `Arrow.get_default_tip_length`, `line.py`), measured on the
  buff-trimmed shaft as CE does (previously the untrimmed length), so short
  arrows get slightly smaller heads than before; `arrow.tipLength` now keeps the
  configured value instead of being overwritten by the clamp. `DoubleArrow` gains
  the same clamp (`maxTipLengthToLengthRatio`), so short double arrows shrink
  their tips. Pass `tipLength: 0.25` to keep the old size (#119).
- `Line` now honours `pathArc` (bends into an `ArcBetweenPoints`; previously
  silently ignored, so lines stayed straight) and `buff` (trims both ends, ignored
  when shorter than `2 * buff`), matching CE `Line(buff=0, path_arc=0)`. Default
  values are unchanged, so only scenes that passed these options change (#119).

### Added

- `Write` accepts `reverse: true` (CE `Write(reverse=True)`): members draw last-to-first, and
  the animation becomes a remover (not an introducer) unless `remover` is set explicitly.

### Fixed

- `MathTex`/`Tex` no longer render Unicode superscripts/subscripts (`a²`, `x₁`) as
  invisible glyphs that still take up space: they are rewritten to `^{…}`/`_{…}`
  (runs merged) before MathJax. In `Tex` text mode, script runs become real math
  scripts. Inputs without such characters are unchanged (#108).
- Inline diagram DSL (`diagram()` / `buildBoard()`): node boxes now grow to fit
  long labels (label width + padding) instead of letting text overflow, and
  layer/row/ring spacing widens to keep wider boxes apart (#109). Labels that
  already fit render byte-identically; the Mermaid loader is unchanged.

## 0.13.0 — 2026-10-23

Textbook geometry and an animated presenter. **`GeometryFigure`** draws
triangles, quadrilaterals and their subtypes, polygons and polyhedra with
standard textbook marks and addressable parts. The new **`character-explainer`**
authoring format turns a plan into a narrated video presented by a stick
figure, which points at and highlights parts of the visuals in time with its
speech. The plan can also be written by a local LLM via the new
`ollamaLLMProvider`. Additive only. Published as both `@johnhenry/ecmanim`
and `ecmanim`.

### Added

- **`GeometryFigure`** (root export): textbook geometry from a declarative spec: right/isosceles/equilateral/scalene/obtuse/acute triangles, square, rectangle, rhombus, parallelogram, kite, trapezoids, regular and general polygons, and polyhedra (Platonic solids, prism, pyramid, cuboid). Standard marks (equal-side ticks, equal-angle arcs, parallel chevrons, right angles), optional labels, diagonals, altitude, squares on triangle sides and circles; named parts (`fig.part("AB")`), `reveal()` / `highlight()` animations, and spinning solids with a seek-safe `setTime(t)`. See `docs/geometry-figures.md`.
- Authoring: **`character-explainer` format** (`ecmanim/authoring`): an animated stick-figure presenter narrates a topic with gestures, IK pointing at visuals, camera beats and particle effects synced to voiceover bookmarks. The plan is a JSON of choices from fixed vocabularies (`POSE_NAMES`, `CAMERA_KINDS`, `FX_KINDS`, ...). Includes pure helpers `validateCharacterPlan` (repair with `plan.warnings`, never throws), `buildFallbackPlan`, `buildPlanPrompt`, `parseModelJSON`, `scheduleCues`, `layoutVisuals`, `characterExplainerGates`, `PRESENTER_BONES` / `createPresenterPoseLibrary`, a `shape` visual kind (a `GeometryFigure`) with part targets (`visualId.part`), `show` and `highlight` cues, plan repair (math/text/diagram/shape normalisation, unshown visuals attached, default gesture cues), and three demos in `examples/character-explainer/` (Pythagoras, the quadrilateral family, the Platonic solids). See `docs/authoring-studio.md`.
- Authoring: **`ollamaLLMProvider({ model, baseUrl, timeoutMs })`**, an `llm` provider for a local Ollama server (global `fetch`, injectable for tests).

## 0.12.0 — 2026-10-22

**The first release published under both names in lockstep:**
`@johnhenry/ecmanim` and unscoped `ecmanim`, at the same version, with
identical contents from the same commit. The library code is the same as
0.2.0. The version jumps from 0.2.0 to 0.12.0 because unscoped `ecmanim`
already used 0.1.0–0.11.1, so 0.12.0 is the first number free on both names.
Every release from here on has the same version on both.

### Changed

- Every release is now also published as unscoped
  [`ecmanim`](https://www.npmjs.com/package/ecmanim), which had been frozen
  at 0.11.1. Use either name, but not both in one app: they're separate
  copies, so `instanceof` checks between them fail. (#104)
- Releases are now tagged `@johnhenry/ecmanim@X.Y.Z` automatically, instead of
  being skipped because the old unscoped package already owns the `vX.Y.Z`
  tags. (#102, #104)

## 0.2.0 — 2026-10-21

Epic #61: skeletal animation and motion tooling, built clean-room (from prose
docs, public algorithms and specs) with inspiration from StykAnimate. Adds the
`./skeletal` subpath (Skeleton, poses, IK with joint limits and pole targets,
pose operators, rig constraints, Clip, Stick Nodes `.nodes` import), camera
motion effects (shake, handheld, impact, zoom pulse, follow with bake),
per-keyframe outgoing easing, particle effect presets, isomorphic APNG/ZIP/GIF
encoders (the `./encoders` subpath, `encoder: "js"`, CLI `--encoder`), studio
onion-skin, motion-path and rig helpers, and API-compatibility guardrails. All
additive: no existing export changed.

### Added

- IK / rig follow-ups (`@johnhenry/ecmanim/skeletal` and `/studio`, #92, stacked on
  #91): per-bone joint limits (`BoneSpec.limits`, honoured by `solveTwoBone`,
  `solveFABRIK` and `IKChain`), `IKChain` `effectorAngle` / `effectorBone`
  (effector orientation lock) and `pole` (bend side for 2+ bone chains),
  stretch-constraint `multipliers` and `widthResponse` / `widthBones`
  (per-bone width scale applied by `Skeleton.refresh()`), opt-in constraint
  fixed point (`ConstraintSet` `iterations` / `tolerance`, `apply()` now returns
  `{ passes, residual }`), and studio helpers `rigToControls` /
  `applyRigControl` / `createIKDrag` / `attachIKDrag`. All options default to
  the previous behaviour.
- Skeleton rig constraints (`@johnhenry/ecmanim/skeletal`, epic #61 child #75):
  `Skeleton.addConstraint()` / `ConstraintSet` with connector (joint at slide%
  between two anchors), weighted joint (origin + sum of weighted offsets),
  angle lock (to parent or world, with multiplier/offset) and simplified
  stretch (descendant lengths scaled by the clamped driver ratio). Evaluated in
  topological order with cycle detection, after pose and IK on every
  `refresh()`; skeletons without constraints are unchanged.

- **Inverse kinematics for `Skeleton`** (epic #61, #66): pure `solveTwoBone`
  (analytic) and `solveFABRIK` solvers, `IKChain` (bone-id chain bound to a
  target, `bendSide: "left" | "right" | "auto"`, world-space `pin()`,
  `allowStretch`, `attach()` updater), and `ikTarget`/`ikTargetXY` target
  adapters, all from `@johnhenry/ecmanim/skeletal`. `PoseTween` accepts an
  optional `ik` config so IK stays live while `play()` suspends updaters, and
  now salts its cache key with its target pose. See `docs/skeletal.md`.

- **Skeletal animation** (epic #61, #64): new `@johnhenry/ecmanim/skeletal`
  subpath with `Skeleton` (a `VGroup` rebuilt from a pure `SkeletonModel`:
  bone hierarchy with stable ids, forward kinematics, joint world positions
  and per-bone world angles, bent/arc links, heads, joint dots, polygon
  fills), the `Pose`/`PartialPose` types, shortest-arc `lerpPose`,
  `PoseTween`, `PoseLibrary` and `poseTrack` (a `KeyframeTrack<Pose>`).
  `Skeleton` overrides `copy()` and `interpolate()` so `.animate.setPose()`,
  `saveState` and `Transform` work, and exposes `setTime(t)` for time-pure
  evaluation. See `docs/skeletal.md`. `Skeleton` and `PoseTween` register via
  `registerBuiltins()`.

- **API-compatibility guardrails** (epic #61, #63): `test/api-surface.test.ts`
  snapshots the runtime `name: typeof` export surface of every `package.json`
  `exports` subpath into `test/api-surface.snapshot.json` (removals and kind
  changes fail; additions fail until regenerated with `UPDATE_API=1`;
  subpaths whose optional dependency isn't installed are reported as
  skipped); `test/types/api.test-d.ts` (run by `npm run type-check`) pins the
  shapes of `RenderOptions`, `RecordVideoOptions`, `BrowserOptions`,
  `Keyframe`, `KeyframeTrackOptions`, `ParticleSystemConfig` and `Camera`;
  `test/exports-map.test.ts` checks every `exports` target exists in `dist/`
  and in the npm tarball after a build. New public export `deprecate(id,
  message)` (`src/core/deprecate.ts`): a warn-once-per-id helper for the
  deprecation convention documented in `AGENTS.md`.

- **Per-keyframe outgoing easing for `KeyframeTrack`** (epic #61, #65): optional
  `Keyframe.easeOut` (`"auto"` monotone cubic, `"hold"`, `"linear"`,
  `"easeIn"`, `"easeOut"`, any rate function / `"bezier:..."` string) governing
  the segment leaving a key and beating the next key's `ease`, plus optional
  `KeyframeTrackOptions.easeMode: "incoming" | "outgoing"` (default
  `"incoming"`). Tracks that set neither sample byte-identically to before.
  See `docs/primitives.md`.

- **Isomorphic APNG + frame-ZIP encoders, ffmpeg-free GIF in Node** (epic #61,
  #70): `src/encoders/` (`ApngEncoder`, `ZipSequenceEncoder`, `ZipWriter`,
  `GifEncoder`, `crc32`, `createFrameEncoder`), exposed as the new
  `@johnhenry/ecmanim/encoders` subpath. `RenderOptions.encoder?: "ffmpeg" |
  "js"` (default `"ffmpeg"`; `"js"` + mp4/webm/mov throws); new Node formats
  `"apng"` and `"zip"`; browser `recordApng` / `recordZip` / `downloadApng` /
  `downloadZip` and `RecordVideoOptions.format` widened to include
  `"apng" | "zip"`; render-service `format` accepts `apng` / `zip`. Format
  resolution is now one shared function (`core/render_format.ts`) instead of
  two copies in `node.ts` / `node-parallel.ts`. New runtime dependency:
  `fflate` (MIT) for deflate. See `docs/encoders.md`.

- **Particle presets + ParticleSystem options** (epic #61, #71): `Aura`,
  `Explosion`, `Smoke`, `Beam` (each a `Group` of `ParticleSystem` layers with
  named styles and a single deterministic clock, `setTime(t)`; base class
  `ParticlePreset`), and optional `ParticleSystemConfig` fields
  `turbulence` (closed-form simplex displacement of spawn position + age,
  seek-safe), `blendMode` (`"normal" | "add" | "screen"` -> existing
  `compositeOperation`) and `material` (`"circle" | "square" | "soft" |
  "star"`; `shape` stays as an alias). With none of the new options set,
  particle output is byte-identical to before (RNG draw order untouched,
  pinned by `test/particles-defaults.test.ts`). SVGRenderer now warns once per
  particle mobject instead of skipping silently; ThreeRenderer warns once per
  preset rather than per child. See `docs/particles.md`.

- **Camera motion** (epic #61, #69; `docs/camera-motion.md`):
  `camera.addEffect(fx, {start, duration, fadeIn, fadeOut})` / `removeEffect` /
  `clearEffects` with seeded closed-form presets `CameraShake`, `Handheld`,
  `CameraImpact`, `ZoomPulse`, evaluated from absolute scene time into the new
  optional `effectOffset` / `effectRoll` / `effectLogZoom` camera fields
  (consumed by `Camera.toPixel`, `ThreeDCamera` and `ThreeRenderer`; never
  written into `frameCenter`). `CameraFollow` (dead zone, hysteresis,
  look-ahead, critically damped smoothing, auto-zoom) is baked at a fixed dt
  by `bakeCameraMotion` into a `KeyframeTrack`. `MovingCameraScene` gains
  `shakeCamera()`, `followCamera()` and `stopFollowCamera()`. Effect state
  salts `computeRenderConfigHash`, `hashAnimations` and the canvas camera
  fingerprint. A camera with no effects is byte-identical to before.

- **Pose operators** (epic #61, #67): `breakdown`, `blendToNeighbor`, `relax`,
  `push`, `applyPoseOp`, `insertBreakdown` from `./skeletal`; pure shortest-arc
  in-between tools on `Pose` after Blender's In-Betweens manual.

- **`Clip`** (epic #61, #72; `@johnhenry/ecmanim/skeletal`): a `Group` that
  evaluates its content (children with `setTime(t)` -- `Skeleton`, particle
  presets, nested `Clip`s -- or builder functions) at a local clock with modes
  `loop | once-hold | once-hide | single-frame`, `speed`, `startOffset`,
  `duration`; pure `localTime(t)` / `seek(t)`, `copy()` with an independent
  clock, `hashExtra` cache salting, optional `isolate` layer. See
  `docs/skeletal.md`.

- **Stick Nodes import** (epic #61, #73): `loadStickNodes(bytes, config)` and
  the pure `parseStickNodes(bytes)` in `@johnhenry/ecmanim/skeletal` read
  `.nodes` figures (raw and zlib-wrapped, version-aware) into a `Skeleton`,
  a `PoseLibrary` (`pose` / `default`), a one-key pose track and metadata with
  an explicit `warnings` list for unsupported features. Layout follows
  MIT sticknodes-rs (attribution in `THIRD_PARTY_NOTICES.md`); includes a small
  dependency-free sync zlib inflate. Projects/movieclips are not supported.
  See `docs/skeletal.md`.

- **Studio onion-skin and motion-path overlays** (epic #61, #74): `./studio`
  gains `attachOnionSkin` (raster ghosts of the Player's recorded frames at
  +-k, or vector ghosts of a time-pure mobject via `setTime`),
  `attachMotionPath` (speed-coloured joint/mobject trail with `KeyframeTrack`
  markers) and the pure helpers `onionOffsets`, `onionFrames`, `onionTimes`,
  `sampleMotionPath`, `sampleKeyframeMarkers`, `speedColor`,
  `motionPathSegments`, `onionVectorGhosts`, `renderOnionRaster`,
  `renderMotionPath`. See `docs/studio-overlays.md`.

- **CLI `--format apng|zip` and `--encoder ffmpeg|js`** (epic #61, #83): `ecmanim render`
  can emit the JS-encoded formats and an ffmpeg-free GIF; `--encoder js` with
  mp4/webm/mov/png or an unknown encoder exits 1 with a message. No existing flag changed.

- **`ParticleSystemConfig.maxParticlesMode`** (#93): optional
  `"total" | "alive"`, default `"total"` (unchanged). `"alive"` allows
  unlimited births and caps only the number alive at once (most recent kept;
  closed-form, seek-safe). The presets' continuous layers now use `"alive"`
  so they run indefinitely. See `docs/particles.md`.

- **Stick Nodes import** (epic #61, #73): `loadStickNodes(bytes, config)` and
  the pure `parseStickNodes(bytes)` in `@johnhenry/ecmanim/skeletal` read
  `.nodes` figures (raw and zlib-wrapped, version-aware) into a `Skeleton`,
  a `PoseLibrary` (`pose` / `default`), a one-key pose track and metadata with
  an explicit `warnings` list for unsupported features. Layout follows
  MIT sticknodes-rs (attribution in `THIRD_PARTY_NOTICES.md`); compressed files
  are inflated with `fflate` under a 64 MiB output cap. Projects/movieclips are
  not supported.
  See `docs/skeletal.md`.

- **Stick Nodes import cross-validation** (#89): 14 `.nodes` figures written by
  sticknodes-rs (MIT) across versions/builds 250-423/72, read back by it, and
  asserted field-by-field against `parseStickNodes` (`test/fixtures/sticknodes/`,
  `test/sticknodes-crossval.test.ts`); no loader discrepancy found. The loader's
  own inflate (`src/loaders/inflate.ts`, internal) was replaced by `fflate`.

### Fixed

- **`ThreeRenderer` now honours `camera.preRender()`** (#62): the WebGL
  backend previously never synced the camera frame mobject, so
  `MovingCameraScene` frame motion (`frame.animate...`, `CameraFrameTween`,
  `centerOn`, `rotateCamera`) had no effect under `browser-three`. The
  orthographic camera now follows the frame's center/size (frustum) and
  roll; the perspective (`ThreeDCamera`) camera follows center, height (fov)
  and roll. Scenes without a camera frame produce identical three camera
  parameters to before.

- **ParticleSystem sampling cost** (#93): `sampleParticles` now
  visits only continuous-stream indices that can be alive at `t` (and skips
  bursts that are unborn or fully dead) instead of every index since time 0, so
  per-frame cost is O(alive) rather than O(total births). Output is
  byte-identical (pinned by `test/particles-live-window.test.ts`).

## 0.1.0 — 2026-09-28

First release since the `@johnhenry/ecmanim` scope restart at 0.0.0. Adds
`TextList` and completes the ASS/SSA subtitle import/export campaign below.

### Added

- **`TextList`** (`src/mobject/text/text_list.ts`): a bulleted/numbered list
  mobject for plain `Text`, with nested sub-lists and depth-aware markers as
  first-class concepts — the plain-`Text` counterpart to `BulletedList`
  (which is Tex/MathJax-only). Items are a plain nested array
  (`["Point A", ["sub 1", "sub 2"], "Point B"]`); `marker` accepts a string
  or an `(index, depth) => string` function (e.g. `(i) => \`${i + 1}.\`` for
  an ordered list), defaulting to a depth-cycled bullet (•, ◦, ▪).
  Every row is positioned via `nextTo`/`alignTo` with `align: 'left'` on
  each `Text`, not by estimating a string's rendered width — this matters
  even when no vector font is loaded, since `Text`'s raster fallback sizes
  its box from a rough per-character estimate rather than real glyph
  metrics: `align: 'left'` anchors the canvas render at the box's left edge
  (which `alignTo` sets as a rigid shift, independent of whether the box's
  width is accurate), rather than the box's center (where any width error
  feeds directly into where the render actually lands). Motivated by a
  downstream consumer (orrery's ecmanim demo) hand-rolling bullet-list
  positioning with raw `point` math and hitting exactly this center-anchor
  drift.

ASS/SSA subtitle campaign, complete: v1 + v1.5 + v2 import, and both export
directions (`wordCaptionTrackToAss`, `vmobjectToAssDrawing`). Mirrors the
Lottie campaign's shape: a pure-parsing loader (`src/loaders/ass_loader.ts`)
+ a pure-function-of-time mobject player (`src/mobject/ass_mobject.ts`),
"never throw, degrade + warn" contract. Remaining work is documentation/CI
integration only (skill doc, `docs/subtitles.md`, gallery + CI wiring).

### Documentation

- Added root `AGENTS.md` (with `CLAUDE.md` symlinked to it) — previously
  this repo had none, as part of the ecosystem-cohesion documentation
  retrofit. Badges, the `Full documentation:` line, `## Contents`, and the
  provenance note were already present and unchanged.

### Added
- **v1 core tags** (previously landed without a changelog entry — recorded
  here for the record): `[Script Info]`/`[V4+ Styles]` + legacy `[V4 Styles]`
  (SSA) alignment remap, `\pos`, `\move`, `\an`(+legacy `\a`)+margins, `\fad`,
  `\fade`, `\c`/`\1c`-`\4c`+`\alpha`/`\1a`-`\4a`, `\fscx`/`\fscy`/`\fs`/`\fn`
  (fallback+warn), `\b`/`\i`/`\u`/`\s`, `\frz`/`\fr` (bbox-center pivot),
  `\bord`/`\shad`, `\k` (instant karaoke), `\r`/`\r[Name]`, `\N`/`\n`+
  WrapStyle, greedy word-wrap. 14 synthetic fixtures + golden-frame tests,
  20 loader unit tests.
- **v1.5: time-varying composition.** `\t(t1,t2[,accel],tags)` transform
  composition (numeric/color fields; overlapping windows on the same
  property compose last-window-wins, a documented approximation of
  libass's additive blend); rectangular `\clip`/`\iclip(x1,y1,x2,y2)` via
  the same `CompositeGroup`+`destination-in`/`-out` mechanism
  `LottieMobject` uses for masks (vector-drawing-shape `\clip`/`\iclip`
  is recognized and warned about by name, not silently dropped — it needs
  v2's drawing parser); `\org(x,y)` explicit rotate/shear pivot (corrects
  v1's `\frz`-only bbox-center approximation); `\fax`/`\fay` shear;
  `\be`/`\blur`. **`\kf`/`\K`/`\ko` sweep karaoke**: `\K` is normalized to
  `\kf` (a documented libass/Aegisub alias for continuous sweep, *not* an
  instant-swap sibling of lowercase `\k`); the active syllable renders as a
  secondary-colored base plus a primary-colored overlay clipped to the
  sampled per-frame sweep fraction, reusing the `\clip` mask mechanism.
  `\ko` (outline-only sweep) is approximated as an instant color swap
  rather than a true stroke-only sweep — real-world `\ko` usage is rare
  enough that a second fill/stroke-split rendering pipeline wasn't worth
  building at this stage. 7 new synthetic fixtures (`\t`, rect `\clip`/
  `\iclip`, vector-clip-warns, `\kf`+`\K`-alias, `\ko`, `\org`+shear,
  `\blur`/`\shad`) + golden-frame tests, plus unit coverage for karaoke
  `kind` normalization, sweep-fraction math, and `evalClipRect`'s
  rectangular-vs-vector-form split.
- **v2: vector-drawing engine.** `parseDrawingCommands(raw, scaleExponent)`
  tokenizes ASS's `\p<n>` drawing mini-language (`m`/`l`/`b`/`s`/`p`/`c`,
  space-separated — NOT SVG syntax) into the same `number[][][]` subpath
  shape `svg_path.ts`'s `parsePathToSubpaths` emits, so `subpathsToVMobject`
  (same file) is reused **verbatim** for `\p` dialogue lines — zero changes
  to that file. `uniformBSplineToBezier` (the one genuinely new math
  primitive `\s`/`p` b-spline commands need) is derived from the canonical
  uniform-cubic-B-spline blending function — not a remembered libass
  detail — and locked down with a hand-computed collinear-control-points
  unit test *before* any golden-frame PNG was built on top of it, per the
  plan's explicit caution. `\p<n>` drawing-mode dialogue lines now render
  as a `VMobject` (fill from `\c`/PrimaryColour, stroke from `\3c`/
  `OutlineColour`+`\bord`, rotation/shear/blur reusing the same
  `_applyOrgTransform`/`Mobject.blur()` machinery text runs use); a
  drawing's own `(0,0)` origin maps directly to the line's `\pos`/alignment
  anchor point (a documented simplification of the real alignment-vs-bbox
  interaction libass uses — most real `\p` content pairs `\an7`+`\pos` for
  exactly this top-left-origin placement anyway). 2 new synthetic fixtures
  (a positioned/rotated drawing "sign"; a closed b-spline blob) + golden-
  frame tests, plus loader-level unit coverage for the tokenizer, the
  scale-exponent conversion, and `uniformBSplineToBezier`'s segment count/
  continuity/n=3-fallback/n<3-empty behavior.
- **Export: `wordCaptionTrackToAss(track, config?)`** (`src/interchange/ass.ts`)
  serializes a `WordCaptionTrack`'s word-timed pages to a karaoke `.ass`
  file — one `Dialogue:` line per page, one `\k<centiseconds>` syllable per
  token, using the track's own per-token `{fromMs, toMs, text}` timing
  directly (ms→centiseconds, hex color BGR-reorder — no new animation math).
  Scoped honestly as a caption/typography-layer interchange, not a general
  ecmanim-scene exporter (same disclaimer `interchange/lottie.ts`'s header
  already states for its own "static geometry" scope) — ASS's animation
  vocabulary has no equivalent for spring dynamics, custom rate functions,
  or point-correspondence morphing, so only caption timing/color/text round-
  trips. Produces a real soft-subtitle deliverable (plays over the raw,
  unburned mp4 in any libass-capable player) that ecmanim didn't have before
  (captions were burn-in only), and hands off cleanly to Aegisub for manual
  polish. Verified end-to-end, not just structurally: the exported string
  round-trips through this campaign's own `parseASS`/`loadASS` cleanly (no
  tag-parsing warnings) and a rendered still of the round-tripped file shows
  the correct instant-swap karaoke sweep matching the source timing.
- **Export: `vmobjectToAssDrawing(shape, config?)`** (same file) serializes
  a single static `VMobject` (a title card, an icon, a simple logo) to a
  standalone `\p1` drawing-mode `.ass` file. `VMobject.getSubpaths()`
  already returns the exact same flat cubic-point-list shape
  `parseDrawingCommands`/`parsePathToSubpaths` use, so this is directly the
  *inverse* serializer of v2's own parser (`m`/`b` commands only — no
  `\s` b-spline emission, since round-tripping an arbitrary cubic path
  through a lossy uniform-B-spline fit isn't attempted). Geometry is
  centered on the shape's own `getCenter()` before scaling (so `\pos`
  places the shape's visual center, the same convention most real `\p`
  content authors by hand) and Y-flipped (ecmanim world space is Y-up, ASS
  drawing space is Y-down). Fill/stroke/opacity come directly from the
  `VMobject`'s own `fillColor`/`strokeColor`/`strokeWidth`/`fillOpacity`.
  Explicitly scoped to a **single static shape** — ASS interpolates tag
  parameters (affine transforms of one fixed path), never vertex-by-vertex
  path morphing, so this is not an "export any ecmanim animation" tool
  (same `interchange/lottie.ts`-style disclaimer as `wordCaptionTrackToAss`
  above). Verified with hand-computed corner geometry (a rectangle's 4
  corners land at the exact expected scaled/flipped coordinates), a color/
  alpha round-trip through `parseASS`, and a rendered-still pixel sample
  confirming the exported drawing actually fills the expected color at the
  frame center — not just that the string looks plausible.

### Fixed
- **`\bord`/`\shad`/`\blur`/`\be` were scaled into the wrong unit space and
  rendered imperceptibly (or not at all) at any realistic tag value,
  including in the already-shipped v1 goldens.** `_buildRunText` converted
  these PlayRes-pixel tag values through `_k`, the PlayRes→**world-unit**
  scale used everywhere else on this class (font size, positions) — but
  `Mobject.strokeWidth`/`.blur()`/`.dropShadow()` and the renderer's
  `strokeScale()` (`src/renderer/CanvasRenderer.ts`) expect values in a
  **"roughly px at 1080p"** reference space instead (confirmed against
  `lottie_mobject.ts`'s `STROKE_PX_PER_WORLD_UNIT = 1080/8` precedent for
  the same conversion). Routing through `_k` produced world-unit-sized
  numbers (~0.01) that `strokeScale()` then shrank *again* to a fraction of
  a device pixel — every v1 fixture's default `Outline`/`Shadow` style
  columns (all non-zero) were silently rendering with no visible border or
  shadow at all, and `\blur60` in a smoke test showed zero softening. Found
  by explicitly rendering `\blur60`/`\shad60` stills and seeing literally no
  effect, then confirmed independently against a plain (non-ASS) `Text`/
  `Rectangle` with `.blur()` to rule out a renderer-wide regression before
  concluding it was this file's own unit-conversion bug. Fixed with a new
  `_refPx(playResPx)` helper (`playResPx * (1080 / resY)`) used for all
  three tags; regenerated all 26 affected v1 golden PNGs after visually
  confirming the corrected renders show a plausible, subtle outline/shadow
  halo rather than the previous flat, borderless text.
- **`parseDrawingCommands` crashed on a dangling odd coordinate** (e.g. a
  truncated `l 10` with no `y`) instead of tolerating it — found while
  writing the "never throw on malformed input" unit tests this file's other
  parsing functions already have. Fixed by having the point reader bail
  with `null` (discarding the dangling number) rather than reading past the
  token list.

## 0.0.0 — 2026-08-25

**Renamed: `ecmanim` → `@johnhenry/ecmanim`, restarting the version line at
0.0.0** (#43). Same library and API as unscoped 0.11.1, plus the 0.11.2 fix
below, which was never published under the unscoped name.

### Changed

- Package name `ecmanim` → `@johnhenry/ecmanim`. Two bins ship (`ecmanim`,
  `py2ts`), so bare `npx @johnhenry/ecmanim` can't pick one; use
  `npx -p @johnhenry/ecmanim ecmanim`.
- The Studio dev server's import map aliases both the old and new specifiers,
  so existing scene files keep working unmodified.
- The unscoped `ecmanim` npm package was frozen at 0.11.1. It resumed in
  0.12.0 as an identical copy of `@johnhenry/ecmanim`, published in lockstep.

# Unscoped `ecmanim`, 0.0.1–0.11.1 (before the scope restart)

Published to npm as `ecmanim`, 0.0.1 → 0.11.1, with tags `vX.Y.Z`. From 0.12.0
the unscoped package is published from the same commits as
`@johnhenry/ecmanim` (see the scoped sections above).

## 0.11.2 — 2026-07-11 (never published as `ecmanim`; shipped in `@johnhenry/ecmanim` 0.0.0)

### Fixed
- **`ThreeDAxes`'s y-axis and z-axis tick-number labels rendered rotated/edge-on relative to the camera, effectively illegible** (issue #38). Each axis's `NumberLine` builds its number `Text` labels *before* `ThreeDAxes`'s constructor rotates the y-axis and z-axis into place, so those labels — being submobjects of the line being rotated — rotated right along with it (the x-axis, never rotated, was never affected). Confirmed via a direct render: the z-axis's labels (rotated 90 degrees about Y) collapsed to near-zero world-space width; the y-axis's (rotated 90 degrees about Z) measured a visibly different aspect ratio than the x-axis's own upright labels. Fixed the same way the 2D `Axes` class's identical y-axis bug was fixed (see issue #31's changelog entry below): discard the mispositioned labels after rotation and rebuild them in world space via `coordsToPoint`, unrotated. Also added `xAxisConfig`/`yAxisConfig`/`zAxisConfig` per-axis overrides to `ThreeDAxesConfig` (previously only a single shared `axisConfig`), matching 2D `Axes`'s existing config API.

## 0.11.1 — 2026-07-11

A follow-up to the parity-campaigns roadmap: three partial-movie-cache
correctness fixes found and worked around (but not root-caused) during
Campaigns 6-9, root-caused and fixed here after a retrospective review.

### Fixed
- **`play()`'s content hash was blind to unanimated sibling mobjects.**
  Mutating a mobject NOT targeted by the current `play()`'s animation(s)
  (position/scale/color/...) had zero effect on that `play()`'s cache key —
  two scenes differing only in an untouched mobject's state produced
  byte-identical hashes, so the partial-movie cache could silently replay a
  stale segment with a visibly wrong rendered frame. Fixed by fingerprinting
  the top-level mobjects NOT touched by the current `play()` (cheap/no-op in
  the common case where a `play()` animates most of what's visible).
- **Partial-cache writes were not atomic.** `encodeFrames()` wrote a cache
  segment straight to its final path; a concurrent process (parallel
  `worker_threads` segments, or several demos rendering at once, both real
  usage patterns) could read that file mid-write — a truncated file, or,
  given a hash collision, footage spliced in from a completely unrelated
  render (confirmed reproducible during the Reveal.js/Slidev campaign's
  parallel port wave). Fixed with a temp-file-then-`renameSync()` write,
  atomic on the same filesystem.
- **Updater closures had no way to declare cache-relevant state.**
  `addUpdater(fn)` took a bare function with no way to say "this closure's
  captured state affects what a `wait()` renders" — tuning a fixed-step
  simulation's parameters (e.g. a boids flock's `perceptionRadius`, a
  spring's `damping`) mid-iteration could silently replay a stale cached
  segment. Added `addUpdater(fn, {hashExtra: () => string})`, mirroring
  `Animation`'s existing `_hashExtra()` convention — opt-in, folded into the
  same fingerprint the `play()` fix above already uses.


## 0.11.0 — 2026-07-11

The presentation finale, and the final campaign in the 9-campaign parity
roadmap (Motion Canvas → D3 → 3Blue1Brown → Mermaid → Lottie → ECharts →
GSAP → p5.js → Reveal.js/Slidev, v0.3.0 through this release).

### Added
- **Reveal.js/Slidev parity suite** (`examples/reveal-slidev-parity/`):
  6/6 rendered & frame-verified. One markdown source drives both a live
  presentation and a rendered, narrated video — most of the substrate
  (presenter-mode speaker notes, `playRecords`-derived fragment/step
  navigation, `Scene.autoAnimateToNextSection()`'s Auto-Animate transition,
  `Code.selection()`'s highlight steps, `voiceover()`'s `<bookmark>`-synced
  narration) already existed from earlier campaigns. One new addition:
  **`deckFromMarkdown()`** / **`parseDeckMarkdown()`** (`src/loaders/
  deck_markdown.ts`) — a loader for a generic presentation-markdown dialect
  (headings, `---` separators, incremental bullet fragments, fenced code
  with Slidev-style line-highlight-step annotations, `$$...$$` math,
  speaker notes in either framework's convention).

### Fixed
- `deckFromMarkdown()`: fading a slide's mobjects via a wrapper `VGroup`
  that was never itself a scene member left every "faded out" mobject
  snapping back to full opacity and stacking on the next slide (`FadeOut`'s
  `finish()` deliberately restores opacity, correct only when the removal
  actually took effect). Fixed by animating each mobject directly.
- `deckFromMarkdown()`: long bullets rendered with their start clipped off
  the left edge of frame (`Text.moveTo()` centers, doesn't left-anchor).
  Fixed with a word-wrap width.


## 0.10.0 — 2026-07-11

### Added
- **p5.js parity suite** (`examples/p5-parity/`): 12 generative-art gallery
  patterns (flocking, cellular automata, fractals, springs, noise fields)
  recreated as reproducible videos — every simulation is a pure function of
  a seed + fixed timestep, unlike the originals' live-mouse/`Math.random()`
  interactivity. New: `BoidsSimulation`/`BoidsFlock` (`src/layout/boids.ts`,
  `src/mobject/boids.ts` — Reynolds separation/alignment/cohesion),
  `CellularAutomaton` (`src/mobject/cellular_automaton.ts` — Conway's
  B3/S23 or a custom neighbor rule, raster-tier rendering via disjoint
  rectangle subpaths in one VMobject), `SoftBodySimulation`/`SoftBody`
  (`src/mobject/soft_body.ts` — Hooke's-law spring chase of a scripted
  target). Every gap-fill mobject's determinism is pinned by a dedicated
  test (same seed + input sequence → byte-identical output at every step).

### Fixed
- `CellularAutomaton`'s neighbor count was wrong for `rows:1` (its own
  documented "1D elementary CA via a custom rule" use case) — the toroidal
  wrap collapsed all three `dr` offsets onto the same row, triple-counting
  the left/right neighbors instead of the true `{left, right}` pair. Shipped
  unnoticed because Wolfram Rule 90 happens to be symmetric enough to still
  look right by coincidence.


## 0.9.0 — 2026-07-11

### Added
- **GSAP parity suite** (`examples/gsap-parity/`): a pattern canon (not a
  gallery port) recreating 13 illustrative GSAP docs patterns, proving both
  the rendered-video side (10 patterns) and the browser-player side (3
  scroll-driven patterns, rendered as live HTML pages since a video has no
  scroll input). New: `staggerGrid()` (grid-aware 2D stagger distributions —
  `from:"center"/"edges"/"random"`, deterministic seeded randomness),
  `MoveAlongPath.autoRotate` (orients along the path tangent),
  `Text.words()`/`.lines()` (group the existing per-glyph `chars` into
  word/line-level VGroups), a FLIP transition helper
  (`flipGetState()`/`flipFrom()`, `src/animation/flip.ts`), and `Player`
  scroll-binding (`bindScroll()`/`bindPlayerToScroll()`, a ScrollTrigger
  scrub/pin subset — `computeScrollProgress()` is the pure, testable math
  core).

### Fixed
- `Timeline`'s position-parameter resolver didn't handle GSAP's compound
  `"label+=n"`/`"label-=n"` form (`tl.to(x, {...}, "scene1+=3")` — literally
  GSAP's own docs example) — only bare `"+=n"` (relative to cursor) and bare
  label lookup worked.
- `examples/browser/index.html` called `Rotate(...)`/`Transform(...)` (real
  ES classes) without `new` — would throw at runtime if exercised.


## 0.8.0 — 2026-07-11

### Added
- **ECharts parity suite** (`examples/echarts-parity/`): a business-dashboard
  chart library, animated. 15/15 gallery examples frame-verified — 9 needed
  zero new library code (direct reuse of the D3-campaign scale/shape/layout/
  data-join layer: bar-race, line+area, stacked bars, force graph, sunburst,
  sankey, themeRiver, waterfall). New chart mobjects: `RadarChart`
  (independent-max polygon axes), `GaugeChart` (banded dial + needle),
  `FunnelChart` (value-tapered stages), `Candlestick` (OHLC + moving-average
  overlay), `Legend` + `ColorBar` (categorical swatches and a gradient-swatch
  visualMap legend). `PieChart` gained a `roseType: 'radius'|'area'` config
  (nightingale/rose pies). New core helpers: `scaleThreshold`,
  `visualMapContinuous` (bundles domain + size/color range + clamp +
  outOfRange), `movingAverage`; `Axes.plotLineGraph` gained a `smooth`
  option.

### Fixed (reaches every `Axes` consumer)
- **Y-axis label misplacement.** `yAxisConfig.includeNumbers: true`
  positioned tick labels *inside the plot area* instead of beside the axis —
  `NumberLine._addNumbers()` placed labels at a local offset assuming a
  horizontal line, but `Axes` rotates the y-axis 90° after construction.
  `addCoordinates()` already worked around this for its own call path; the
  constructor now applies the same fix uniformly, so any caller gets correct
  placement.
- `visualMapContinuous`'s `size()` was feeding a normalized `[0,1]` t into a
  scale still keyed to the raw domain.


## 0.7.0 — 2026-07-10

### Added
- **Lottie parity suite** (`examples/lottie-parity/`): "real Lottie files,
  deterministically played." `loadLottie(json, {width, loop, speed})` →
  `LottieMobject` — a scrub-safe keyframe engine (cubic-bezier easing +
  spatial tangents), the shape-item tree, layer parenting, precomps, and
  CompositeGroup-backed **masks and track mattes** — posed as a pure function
  of time (`setTime(t)` / `setFrame(f)`, any call order), so it renders
  headlessly, cache-safe and NaN-free, on the shared Canvas-2D path.
  `attachTo(scene)` clock updater; `layers()` / `layer(name)`; `warnings`.
  5 frame-verified demos (the lottie-web MIT corpus: bodymovin trim-paths,
  gatin shapes, happy2016 precomps, adrock masks, navidad track mattes) +
  10 authored feature fixtures (eased keyframes, spatial bezier, gradient,
  repeater, parenting, precomp, solid, text). 28 loader tests.
- The pre-existing static single-frame importer in `src/interchange/lottie.ts`
  was renamed `loadLottie → loadLottieShapes`; the animated player now owns
  the `loadLottie` name.

### Fixed (reaches every CompositeGroup consumer)
- **Bounded CompositeGroup render memory.** `drawCompositeGroup` allocated a
  fresh full-frame `@napi-rs/canvas` (Skia) offscreen for every composite
  group, every frame. That native memory is invisible to V8 (heap/external
  stay flat), so GC never fired and RSS grew unbounded — a matte/mask-heavy
  Lottie frame (~150 composite draws) climbed ~½ GB/frame and OOM-killed
  navidad after ~14 frames. The renderer now borrows full-frame offscreens
  from a pool bounded by composite NESTING depth and reuses them across
  frames (each reset to a pristine state on borrow). RSS on navidad is now
  flat. This reaches masks, mattes, per-mobject blend compositing and
  ZoomedScene alike.
- The Lottie demo harness renders through the non-accumulating single-stream
  encode path (`disableCaching`) rather than buffering every frame's PNG.


## 0.6.0 — 2026-07-10

### Added
- **Mermaid parity suite** (`examples/mermaid-parity/`): "your Mermaid
  diagrams, animated" — all 12 diagram types load HEADLESSLY (mermaid@11 +
  jsdom devDependencies; no browser, no GPU) via `loadMermaid(source)` →
  `DiagramMobject` with per-type friendly ids (`byId("A")`, `nodeIds()`,
  `edgeIds()`, `labels()`); `revealDiagram` staged reveals (topological
  nodes-before-edges, sequence actors→messages, gantt bars growing,
  mindmap radial); and the flagship `diffDiagrams(v1, v2, {keyMap})` —
  two Mermaid sources morph, kept nodes travel, labels glyph-morph
  through renames. 13 frame-verified demos + corpus with provenance.
- The jsdom DOM shim (in the loader, installed/torn down per render):
  geometry-aware recursive getBBox, text-metric heuristics, CSS cascade
  inlining, world-mapped text extraction, viewBox cropping, canvas
  wiring for mindmap's cytoscape.

### Fixed (reach every SVG consumer)
- SVG elliptical-arc (`A`) path commands are now real arcs (endpoint→
  center parameterization + arc-to-cubic) — they used to flatten to
  straight chords (pie charts rendered as triangles).
- `Color.parse` handles `rgb()/rgba()/hsl()/hsla()` — functional CSS
  colors used to silently parse to black.


## 0.5.0 — 2026-07-10

### Added
- **3Blue1Brown canon suite** (`examples/threeb1b-parity/`): ten iconic
  3b1b visuals recreated on the public API (recreations of the visuals,
  not code ports; sources cited per scene; no brand assets) — Fourier
  epicycles tracing π, the linear-transformation grid morph, eigenvector
  spans, the n² odd-sum proof, the prime spiral galaxy, Hilbert-curve
  refinement, pendulum phase space, Taylor series, the 4πr² sphere unwrap
  (CPU z-buffer 3D), and a neural-network forward pass. CANON.md spec +
  README scorecard.
- `FourierPath`/`dftOfPath`/`samplePath` (amplitude-sorted complex DFT +
  epicycle chain, scrub-safe `setTime`, TracedPath-composable tip);
  `NeuralNetworkMobject` (layered diagram, ellipsis abbreviation,
  weight-styled edges, deterministic `forwardPass` pulse waves,
  `highlightOutput`); `hilbertCurve` + generic `lsystem`; `sieve`/
  `primesUpTo`/`isPrime` + `eigen2x2`; `Surface.setFunc` in-place
  reparameterization (per-frame surface morphs).
- CI: per-suite smoke jobs consolidated into one 5-suite matrix
  (`demo-smoke`); `npm run demos:3b1b`.

### Fixed (found by the recreation wave)
- `Transform` now aligns FAMILY point counts — VGroup children with
  mismatched counts kept only the leading fraction of their target
  (curves dissolved into dashes).
- `render()` re-binds the renderer to `scene.camera` after construction —
  ThreeDScene's camera upgrade silently rendered with no 3D projection
  unless a camera was passed explicitly.
- `parseTexGroups` uses a balanced-brace scan — `{{\frac{x^3}{3!}}}`
  lost its closing brace to the old non-greedy regex and corrupted the
  tex.
- `NeuralNetworkMobject.forwardPass` pulses bright throwaway edge copies —
  flashing the live edges blanked the skeleton and removed scene-level
  edges at finish.


## 0.4.0 — 2026-07-10

### Added
- **D3-parity foundation (campaign 2, clusters D1-D6)** — the data-viz
  layer: `scaleLinear/Log/Pow/Sqrt/Radial/Utc/Band/Point/Ordinal/
  Sequential/Diverging/Quantize` with d3's exact 1-2-5 tick/nice
  algorithm; d3-array essentials (extent/group/rollup/groupSort/quantile/
  ticks); `format()` + `utcFormat()` subsets and UTC intervals
  (utcDay/Sunday/Monday/Month/Year); scheme data (Tableau10/Observable10/
  Category10/Blues) + piecewise ramp interpolators (Blues/BuPu/PiYG/BrBG/
  Spectral/Viridis/Turbo/Rainbow/Terrain), HSV-long and true-LCh
  `interpolateHcl`. Shape generators: `stack` (incl. streamgraph wiggle +
  insideOut), `lineGen`/`areaGen` with defined-gaps, `pieGen`/`arcShape`
  (d3 clockwise-from-12 convention, `radialPoint` bridges to world y-up),
  bump link curves, basis B-spline + `curveBundle` beta. Layout modules:
  full d3-hierarchy (`hierarchy`/`stratify`/`treemap` squarify verified
  against d3's own vectors/`partition`/`pack` bit-identical Welzl/`tree`
  Buchheim/`cluster`); BYTE-DETERMINISTIC `forceSimulation` (seeded
  phyllotaxis init, fixed 300 ticks, forceLink/ManyBody/Center/Collide/
  X/Y); `sankey` (full relaxation, 4 aligns) + `chord`/`ribbonPoints`;
  `contours` (multi-threshold filled isobands) + `hexbin` (d3-parity
  binning) + dependency-free TopoJSON `feature`/`mesh` with an identity
  projection for pre-projected atlases. Keyed `dataJoin` (enter/update/
  exit against DATA arrays — the bar-chart-race primitive) +
  `interpolateFrames`/`rankFrame`; `CameraFrameTween` gains the van
  Wijk/interpolateZoom `path: "zoom"` option. 123 new tests.

- **D3-parity suite** (`examples/d3-parity/`): 26 gallery refs ported into
  25 rendered, frame-verified videos — bar-chart-race on keyed dataJoin,
  streamgraph, sankey, chord, edge bundling, the full 3,142-county
  choropleth, volcano isobands, van Wijk circle-packing dive, live force
  settling, and more. README scorecard + PORTING.md conventions; d3-smoke
  CI job (treemap / force / race); `npm run demos:d3`.

### Fixed
- `Graph`'s random/spring layouts had `Math.random` determinism leaks
  (random initial positions + coincident-node jitter) — now seeded
  (cache-safe reproducible renders).
- GeoJSON polygon rings were pushed as raw bezier points, rendering
  polygons as rounded "petals" with gaps — now emitted as straight-edge
  cubic chains (found by the choropleth port).
- `format(".0s")` threw and SI output could emit exponent notation
  ("4e+2"); precision now clamps ≥ 1 and output stays plain.
- `scaleBand.padding()` (and friends) called as GETTERS corrupted the
  scale to NaN — d3's getter/setter overloads implemented.
- Partial-movie cache: `AnimationGroup` now recurses `_hashExtra` into its
  children, and geometry-less animations (`tween(cb)`, `tweenSignal`) fold
  the scene-content fingerprint into their segment hash — same-shaped
  groups and byte-identical closures in DIFFERENT scenes collided.
- `FadeOut` now restores the family's opacities after removal (manim
  parity) — a later `FadeIn` of the same mobject used to capture 0 as its
  target and animate to invisible.
- `CameraFrameTween` exported from the barrel.


## 0.3.0 — 2026-07-10

### Added
- **Motion-Canvas-style tween ergonomics (MC1)**: `tweenTo(mob, {x: 300},
  1).to({x: -300}, 1).wait(0.5).back(1)` chainable property tweens
  (position/rotation/scale/fill/opacity/size/strokeEnd...), tweenable
  signals (`tweenSignal(radius, 2, 1.5)` — computed dependents follow),
  imperative `tween(duration, cb)` + `map(from, to, t)`, spring PRESETS
  (PlopSpring/SmoothSpring/BounceSpring/SwingSpring/JumpSpring/
  StrikeSpring) with `springTween(preset, from, to, cb)`,
  `useRandom(seed)` (nextInt/nextFloat/intArray/floatArray/gauss over
  mulberry32), `Scene.nextFrame()` single-frame step, and
  `Scene.logger` (debug/info/warn/error → onLog).
- **Curve & layout nodes (MC6)**: `CubicBezier({p0..p3})` /
  `QuadBezier({p0..p2})` single-segment nodes, `Spline({points,
  smoothness, closed})` with Motion-Canvas-Knot-style per-point explicit
  handles (`{position, startHandle, endHandle}`, handles relative),
  `Path({data})` SVG d-string node, and `PolyLine({points, radius,
  closed})` — a multi-point line with quadratic-fillet rounded corners.
  Plus `VMobject.tangentAtProportion(alpha)` (exact bezier-derivative
  unit tangent), FlexGroup container `padding`, `VideoMobject.seek(t)`,
  `Mobject.findAll(predicate)`, and `matchTex(old, "{{a^2}} + {{b^2}} =
  c^2")` — MC's `Latex.tex()` in-place morphing where `{{...}}` groups
  become isolated substrings driving a TransformMatchingTex.
- **Camera roll + renderer compositing (MC5)**: `Camera.rotation`
  (radians, applied in toPixel about frameCenter) — rotate a
  MovingCameraScene's frame mobject and preRender() derives the roll and
  TRUE edge lengths from its corners (not the inflated AABB); scene sugar
  `centerOn(mobOrPoint)`, `rotateCamera(angle)`, `resetCamera()`.
  `strokeStart` now actually renders (start-side partial draw, exact
  partialBezier clipping, canvas + SVG — `strokeEnd`'s long-lost twin).
  Per-mobject `compositeOperation` (canvas blend mode for that draw) and
  `CompositeGroup` — children composite against SIBLINGS in a scoped
  offscreen layer (MC's mask/cutout look: a "destination-out" child cuts
  a hole in the group, not the scene). `colorAdjust` gains `grayscale`
  (canvas filter + SVG feColorMatrix), and blur/grayscale lerp through
  lerpEffects so `Transform`/`animate` tween them.
- **Flow & timing (MC2)**: `scene.waitUntil(name, fallback=1)` named time
  events with `SceneConfig.timeEvents` duration overrides (the editor-less
  equivalent of MC's draggable events — retime a scene without touching
  construct(); starts recorded in `scene.timeEventRecords`).
  `scene.spawn(generator)` BACKGROUND tasks: yield Animations (or numbers
  to idle) and they advance in lockstep with the foreground play()/wait()
  clock — fully deterministic; `TaskHandle.cancel()`/`.join()` (join emits
  frames until the task completes), `scene.loopForever(factory)` for MC's
  infinite loops (Repeat stays finite by design).
- **Code editing API (MC3)**: `code.edit(0.8)\`const x = ${edit("1",
  "2")};${insert(" // two")}\`` — MC's tagged-template code edits with
  `insert()`/`remove()`/`edit()` markers, returning a diffTo-based
  animation + the resulting Code (top-left anchored).
  `code.selection(lines(1, 3))` / `word(line, col, len)` /
  `code.findFirstRange(pattern)` highlight ranges by dimming everything
  else (pass `null` to clear; chained selections hand off smoothly).
  Instant mutators `code.setCode()`, `code.replace(range, text)` (still
  dispatches to manim's replace-onto-mobject for Mobject args),
  `code.prepend()`, `code.append()` — identity-preserving in-place
  rebuilds, top-left anchored.
- **Scene transitions (MC4)**: `slideTransition(scene, Direction.Left,
  incoming)`, `fadeTransition(scene, incoming)`, `zoomInTransition(scene,
  {center, width, height}, incoming)` — MC's scene-to-scene transitions in
  ecmanim's single-scene model: current content is the outgoing "scene",
  the mobjects you pass (or add in a callback) are the incoming one, and
  the outgoing mobjects leave the scene when the transition ends.
  `Direction` const (Left/Right/Top/Bottom = the edge incoming enters
  from) and a no-op `finishScene()` marker so MC ports read line-for-line.
- **Motion-Canvas parity suite** (`examples/motion-canvas-parity/`): all 40
  reference scenes from the MC docs + examples repo (committed in `ref/`)
  ported line-for-line into 25 rendered demos — including the animated MC
  LOGO (CompositeGroup mask stack) and the SIGNALS network showcase — with
  a PORTING.md convention map (px()/pxLen() coordinate bridge, JSX →
  constructors, generators → async construct).
- CSS named colors in `Color.parse` ("lightseagreen" used to silently
  parse as BLACK); checked after the plugin registry so registered palette
  names keep winning.

### Fixed (found by the MC port wave — demos-as-test-harness)
- **Partial-movie cache collisions within a single render**: play-segment
  hashes now fingerprint tween CONTENT (`TweenChain` props+targets,
  `tween(cb)` closure source, family paint) and wait-segment hashes are
  FAMILY-DEEP (per-leaf position/fill/opacity/strokeEnd) — containers used
  to hash as `Group:0`, so equal-length holds replayed each other's frames.
- `tweenSignal(sig, 1, 2).to(0, 2)` — raw (non-object) `.to()` values now
  tween the signal instead of silently holding.
- `fill`/`stroke` tweens walk the whole family (vector Text/Code glyphs
  live in submobjects; tweening only the container changed nothing).
- Tween `rotation`/`scale` tracking persists on the mobject across chains
  (loops re-creating chains used to accumulate drift).
- `rotateCamera`/`resetCamera` interpolate the frame PARAMETRICALLY
  (center/size/roll via `CameraFrameTween`) — the old point-lerp collapsed
  the viewport through its center on a 180° roll.
- `matchTex`/`code.edit` animations now fulfil their replace contract:
  after the morph the old mobject and loose FadeIn parts leave the scene
  and the real target is added (no more stale glyph pile-ups when
  chaining).
- FlexGroup disables Yoga's integer "pixel" rounding (pointScaleFactor 0):
  world-unit layouts (~0.1–10) used to quantize to a 0.5-unit grid.

### Known limitations (documented, not fixed)
- `ImageMobject` rotation: the canvas renderer draws images into the
  axis-aligned bounding box of their points, so a rotated image renders as
  a stretch, not a turn.

## 0.2.0 — 2026-07-10

### Added
- **Manim-gallery parity suite** (`examples/manim-parity/`): all 27 examples
  from docs.manim.community/en/stable/examples.html ported line-for-line,
  with the Python originals committed beside them (`ref/`) and a README
  scoring table + porting-convention map. `npm run demos:manim` renders all
  27; CI renders three end-to-end per push (manim-smoke). Along the way:
  **Brace rebuilt** (crisp cubic-arc curly geometry + manim's rotate-frame
  placement — a diagonal brace now hugs its line), **Axes self-centers**
  like manim (asymmetric ranges used to hang off-screen; axis labels now
  anchor to live axis geometry; graph golden updated earlier), and
  **ImageMobject upscales small bitmaps as crisp pixels** (`pixelated`,
  default for <64px sources).

- **ZoomedScene, for real**: the zoomed display now RENDERS the framed
  region (render-to-region compositing through a derived camera, using the
  effects pipeline's offscreen machinery) instead of being a placeholder
  rectangle. manim-shaped API: `zoomedCamera.frame` (live source region),
  `zoomedDisplay.displayFrame`, `zoomedCameraConfig.defaultFrameStroke*`,
  `getZoomInAnimation()`, `getZoomedDisplayPopOutAnimation()`,
  `activateZooming(animate)`. Plus `Scene.addForegroundMobject(s)` (kept
  drawn last), `UpdateFromFunc`/`UpdateFromAlphaFunc` animations, and
  `Mobject.replace(other, {stretch})`. Canvas backends only (SVG/GL draw
  the border and skip the blit — same convention as effects/particles).

- **Manim-gallery parity APIs (M1-M4)** — everything needed to port the 27
  examples on docs.manim.community 1:1: `NumberLine`
  `numbersToInclude`/`numbersWithElongatedTicks` (threaded through Axes
  x/yAxisConfig), Axes-level `tips`, dense default `plot()` sampling (the
  axis TICK step is no longer used as the sampling step — `plot(sin)` was a
  jagged 1-unit polyline; graph golden updated) with `tMin`/`tMax` recorded
  on graphs, `getVerticalLine(worldPoint)` manim overload + `lineFunc`,
  `getArea` gradient color tuples, `getGraphLabel` `xVal`,
  `VMobject.addPointsAsCorners`, `VMobject.prepareForNonlinearTransform`
  (subdivide so `applyFunction` BENDS paths — OpeningManim's warped grid),
  `Mobject.rotateAboutOrigin`, vector `scale([x, y, z])`,
  `ValueTracker.incrementValue`, `Line.getUnitVector`, `Rotating` `angle`
  alias, boolean ops accepting a trailing style config,
  NumberPlane `backgroundLineStyle.strokeColor`, `imageFromArray` (Node:
  pixel arrays → drawable canvas for ImageMobject), `fontSizePt` (manim
  points → world units), `ThreeDScene.lightSource.moveTo` proxy,
  `Surface.setStyle` + `setFillByCheckerboard`.

### Fixed
- **Tex crashed on control sequences in text mode** (`Tex("This is some
  \\LaTeX")`): MathJax's liteAdaptor throws on text nodes, and macros
  inside `\text{}` don't expand — the glyph walker is now text-node-safe
  and prose wrapping hoists control sequences out of `\text{}`.

## 0.1.0 — 2026-07-10

### Added
- **Showcase-parity demo suite** (`examples/showcase-parity/`): one
  self-contained demo per remotion.dev/showcase entry (18 total, plus a
  README scoring table and asset provenance). Highlights: param-fanned
  GitHub-Unwrapped renders THROUGH the render service, a two-stage
  screen-recording promo with camera-stop auto-zoom, an audio-reactive
  renderGL bloom scene with FFT envelopes baked from a synthesized beat,
  a painterly GeoJSON journey map, and an exactly-looping flow-field.
  `npm run demos:showcase` runs all 18; CI renders three of them
  end-to-end at low quality on every push (showcase-smoke job).

- **Render service** (`ecmanim/service` + CLI `serve`/`worker`/`submit`/
  `jobs`): a coordinator (node:http control plane over a SQLite job queue
  with atomic claims, lease-based liveness, attempt-capped retries, SSE
  events, artifact storage) and pull-model workers (long-poll claim →
  render → streamed upload → complete, heartbeats throughout). Jobs
  reference scene files inside the deployed `--project` directory ONLY
  (validated at submit and re-verified with realpath at both ends —
  a render service executes construct(), so code-over-HTTP is rejected by
  design); per-job variation goes through schema-validated `params`.
  Render options are an allowlist. Signed webhooks (Stripe-scheme
  `X-Ecmanim-Signature`, durable deliveries, 0s/10s/60s/5m/30m backoff);
  bearer-token auth; workers keep a stable per-scene cache so identical
  resubmits reuse content-addressed partials (`progress.reusedPartials`).
  Ships with a Dockerfile + docker-compose (coordinator + scalable
  workers), a ghcr publish workflow, optional S3 artifact storage
  (`createS3Storage`, lazy AWS SDK, presigned-GET redirects), and a
  full-stack E2E test (real render → ffprobe-verified mp4 → exactly-once
  verified webhook). `parallelism.mode: "segments"` (cross-machine
  single-job fan-out) is reserved in the protocol for v2. Guide:
  `website/src/content/docs/guides/render-service.md`.

- **Scene params reach construct()** (and a found cache bug fixed):
  `render()`'s schema-validated `params` now actually flow into the scene
  (`scene.params`, or the 2nd argument of a bare construct function) —
  previously they only influenced metadata. `renderParallel()` gains
  `params` too (it silently ignored them), and BOTH paths salt the
  partial-movie cache key with a stable params hash — two personalized
  renders sharing an output directory can no longer collide on cached
  partials. Both renderers also gain `onProgress` callbacks, and the CLI
  gains `render --workers N`.
- **SVGMobject id preservation**: elements keep their SVG `id` (children of a
  `<g id>` inherit it), addressable via `svg.byId("sun")` (returns a live
  `VGroup` of the rendered mobjects — style/transform mutations apply in
  place), `svg.hasId(id)`, and the `svg.ids` map. Ids inside
  `<defs>`/`<clipPath>`/gradients are consumed for `url(#id)` resolution and
  never appear. `byId` on an unknown id throws listing the available ids.

- **Seeded noise module** (`src/core/noise.ts`): `valueNoise1D(seed)`,
  `simplex2D(seed)` / `simplex3D(seed)` (per-seed shuffled permutation
  tables), and `fbm(noise)` / `fbm3(noise)` fractal sums with
  `octaves`/`lacunarity`/`gain`. All fields are pure functions of
  (seed, coordinates) — order-independent, scrub-safe, render-cache-safe.
  `mulberry32` now lives here (still re-exported from its old path);
  `wiggle()` output is bit-identical to before (pinned by regression
  vectors).

- **PieChart** (`src/mobject/charts.ts`): pie/donut charts with one
  addressable sector per value (`chart.slices`), clockwise layout from
  `startAngle`, `innerRadius` donut mode, `gapAngle` slice separation, and
  percent / custom / per-slice labels. `setValues()` rebuilds geometry in
  place — same-count updates keep each slice mobject's identity, so
  Transforms and updater references stay valid.

- **WordCaptionTrack** (`src/captions/caption_track.ts`): word-level karaoke
  captions — one text mobject per token from `createTikTokStyleCaptions`
  pages, so the active word can pop (`highlight.scale` over
  `highlight.popMs`) and recolor independently while future words dim
  (`futureOpacity`), TikTok/Submagic style. `maxWidth` wraps tokens into
  centered lines. Styling is a pure function of the caption clock: `seekMs`
  in either direction and updater-driven playback land on identical frames.

- **GeoJSON maps** (`src/loaders/geojson_loader.ts`): `loadGeoJSON(textOrObject,
  {projection, nameProperty, width/height/point, simplifyTolerance})` returns a
  `GeoMap` whose `regions` are addressable by feature name (`byName` for
  choropleths) and whose `project([lon, lat])` maps coordinates through the
  same fit transform — markers and arcs land exactly on their regions.
  Polygon/MultiPolygon (holes as opposite-winding subpaths, safe under both
  evenodd and nonzero fills), LineString/MultiLineString (stroke-only),
  Douglas-Peucker simplification, `mercator`/`equirectangular`/custom
  projections (`src/loaders/geo_projection.ts`). Synchronous (pure JSON+math).

- **ParticleSystem** (`src/mobject/particles.ts`): deterministic particles —
  every particle is a closed-form function of (seed, index, time), with
  analytic ballistics under gravity + linear drag, so scrubbing, backward
  seeks, `alwaysRedraw`, and the render cache work unmodified. Emitter
  point/disc/line, rate/lifetime/speed/spread ranges, size + opacity over
  life, `colorRamp`, `maxParticles` cap, circle/square shapes, `setTime()`
  explicit clock and deterministic `burst(atT, count)` cohorts. Rasterized
  directly by CanvasRenderer (2D and 3D-overlay; effects compose); SVG/WebGL
  backends skip (documented in `docs/renderers.md`).

- **Scene templates + themes** (`src/templates/`): pure factories returning
  `{ group, animateIn(), animateOut() }` — never auto-playing, so they
  compose with `Timeline`/transitions: `titleCard`, `lowerThird`,
  `statCounter` (ValueTracker-driven DecimalNumber with
  `playThrough(runTime)`), `socialShort` (9:16 header/content/caption
  scaffold with safe margins and auto-fit), `chartReveal` (staggers
  BarChart bars / PieChart slices), `outroCard`. Themed via `resolveTheme`
  (StylePreset-aware, including `registerStylePreset`'d plugin presets) with
  accent/fontScale/margin and a foreground color derived from the
  background's luminance.

- **Visual effects pipeline** (`src/core/effects.ts` + renderer support):
  per-mobject `blur` / `glow` / `dropShadow` / `colorAdjust`
  (brightness/contrast/saturate/hueRotate) / seeded `noise`, via a fluent
  Mobject API (`mob.blur(4).glow(8, "#58C4DD")`), plus camera-level
  full-frame grading (`new Camera({ frameEffects: [...] })`) adding
  `vignette` and grain. Support per backend (full matrix in
  `docs/renderers.md`):
  - **CanvasRenderer 2D**: offscreen composite with `ctx.filter` -- glow and
    drop shadow deliberately ride chained CSS `drop-shadow()` filter entries
    rather than the `shadowBlur`/`shadowColor` context properties, because
    `@napi-rs/canvas` (Skia) ignores the shadow properties on `drawImage`
    entirely (verified empirically) while filter `drop-shadow()` behaves
    identically in Skia and browsers. Noise is a deterministic seeded tile,
    alpha-clipped -- byte-identical across runs so the content-hash
    partial-movie cache stays sound.
  - **CanvasRenderer 3D**: frame grading composites post-blit (sidestepping
    `putImageData` ignoring `ctx.filter`); per-mobject effects apply to
    overlay text/images and fixed-in-frame draws (z-buffered solid geometry
    is documented as skipped).
  - **SVGRenderer**: native `<filter>` defs (`feGaussianBlur`,
    `feDropShadow`, `feColorMatrix`/`feComponentTransfer` from shared
    CSS-spec matrices, chained glow, best-effort `feTurbulence` noise),
    mirroring the existing gradient-defs pattern;
    `color-interpolation-filters="sRGB"` keeps results matching canvas.
  - Effects deep-copy through `copy()`, propagate from groups to leaves
    (like zIndex), interpolate through `Transform` for same-shape stacks,
    and animate live via updaters. Node renders get an injectable
    `createCanvas` factory (also making `cacheStatic()` work under Node,
    previously a silent no-op there).

- **GPU post-processing for the WebGL backend**
  (`src/renderer/three_post.ts`): bloom / film grain / glitch / LUT color
  grading / SMAA via three's own bundled EffectComposer passes, plus custom
  user fragment-shader passes (`tDiffuse` provided; `uTime`/`uResolution`
  auto-injected when referenced). Configured with a `postProcessing` option
  on `browser-three`'s `play()`/`record()` and Node's `renderGL()` (where it
  is JSON-serialized into the headless-Chrome harness -- `lut.url`, not
  `lut.texture`, on that path). `OutputPass` (sRGB + tone mapping) is
  deliberately opt-in to preserve the CPU-renderer color parity that
  `ColorManagement.enabled = false` exists for. New
  `examples/post-processing.ts` (bloom + grain + a scanline shader) and a
  docs section with the user-shader contract.

### Fixed
- **Rectangle/RoundedRectangle/Square ignored `point`**: Circle and Text
  honored the `point` config but the rectangle family silently dropped it,
  leaving shapes at the origin. All three now place their center at `point`.

- **CaptionTrack karaoke clipped captions away after the first cue**: the
  reveal rectangle was sized from the initial (usually empty) text's box and
  never rebuilt, so later cues rendered zero-width under `karaoke: true`.
  The box now rebuilds on every cue change (anchor preserved).

- **Vector-mode whitespace Text collapsed layouts**: a `Text(" ")` built with
  a vector font produced no glyph outlines, so its bounding box degenerated
  to a point at the origin — any `nextTo` chain through a space token
  silently stacked everything near the origin (Code's token rows rendered
  garbled). Whitespace-only Texts now carry an invisible box of their TRUE
  advance width (two single-point subpaths, so no animation can make it
  rasterize). Code token rows additionally snap to a shared BASELINE
  (`Text.baselineOffset`) instead of bounding-box centers, eliminating
  per-token vertical wobble between caps and descenders.

- **`record()` (browser-three) captured ZERO frames whenever a single
  render exceeded the frame budget** -- e.g. post-processing bloom under
  software GL, or any sufficiently heavy scene. The pacing loop
  (`while (now < target) await nextFrame()`) never awaited a single
  requestAnimationFrame when already behind schedule, so the page never
  yielded to the browser's rendering steps, the WebGL canvas never
  PRESENTED, and `captureStream().requestFrame()` had nothing to capture:
  the recording came out as a header-only ~110-byte WebM. Diagnosed by
  reading pixels directly off the canvas in the same task (bloom rendered
  perfectly -- 19,200/19,200 lit pixels -- proving capture, not rendering,
  was broken). Fixed with a do-while (always yield at least one rAF per
  frame). The e2e assertion that let this slip ("output size > 0", which a
  110-byte header passes) is now "> 1000 bytes".
- **`Circle`/`Arc` silently ignored a `point` config key** (issue #37) --
  only `Dot` respected it, while the correct key, `arcCenter`, wasn't
  discoverable, and `MobjectConfig`'s `[key: string]: any` index signature
  means TypeScript never flags the wrong key on any config object. `point`
  is now a real, documented alias for `arcCenter` on the whole `Arc`
  hierarchy (`arcCenter` wins when both are given); `Dot`'s own existing
  `point` handling is unaffected (its post-construction `moveTo` is
  absolute, so the value applying at the Arc level too is idempotent, not
  compounded). The issue's broader suggestion -- narrowing the index
  signature so wrong-key config bugs fail at compile time library-wide --
  is a separate, larger typing change deliberately not attempted here.
- **`ThreeDAxes`' x/y/z axis segments rendered disconnected whenever a
  range didn't include 0** (issue #31), e.g. a log-scale axis over values
  that never reach 0 (`log10(bits)` for a 16-2048 bit range). The
  constructor unconditionally shifted each axis so its data-value-0
  sits at the world origin, regardless of whether 0 actually falls inside
  that axis's own range — for an out-of-range axis, that anchor point
  sits off the visible segment, so the three axes never meet. Fixed by
  adding `_xRef()`/`_yRef()`/`_zRef()` (falling back to the axis's own
  minimum when 0 isn't in `[xMin, xMax]`) and using them — instead of a
  hardcoded `0` — in the constructor's shift and in `coordsToPoint`/
  `pointToCoords`, mirroring the 2D `Axes` class's existing pattern.
  Confirmed via direct repro: the reported case (`xRange: [1.1, 3.4]`,
  `yRange`/`zRange` straddling 0) now has all three axes meeting at one
  shared corner, with `c2p`/`p2c` round-tripping correctly across the
  full range; a normal 0-including range renders byte-identical to
  before.
- **The 2D `Axes` class has the identical bug**, found while fixing the
  above: `_xRef()`/`_yRef()` checked `Number.isFinite(functionOf(0))`,
  which only catches a *true* log-scale axis (`functionOf(0) = -Infinity`)
  — not the far more common case of a plain linear range that simply
  doesn't straddle 0. Confirmed via direct repro before this fix:
  `new Axes({ xRange: [1.1, 3.4, 0.5], ... })` rendered its x-axis
  spanning world x∈[4.07, 12.57], nowhere near the y-axis's crossing at
  world x=0 — the exact "disconnected axes" symptom issue #31 reports
  for the 3D case. Fixed by checking range membership
  (`xMin <= 0 && 0 <= xMax`) instead of function finiteness, same rule
  as the `ThreeDAxes` fix above.

### Added
- **`Circumscribe`/`Flash`/`FocusOn` now support camera-facing billboarding
  for a genuinely-3D (non-fixed) target** (issue #29 — the remaining half
  of issue #21 the 0.0.13 fix explicitly deferred). Pass a 3D camera via
  the new `camera` config option (e.g. `new Circumscribe(worldDot, {
  camera: this.camera })` inside a `ThreeDScene`) to build the highlight
  directly in the target's camera-tangent plane — the two world-space
  directions that project to flat screen X/Y under the current camera
  orientation — instead of a fixed world-XY plane. The ordinary 3D
  pipeline then projects it back out undistorted, still perspective-scaled
  and depth-tested against other 3D content, at any camera angle. The
  basis is recomputed every `interpolateMobject()` frame (not cached at
  construction), so an orbiting camera (`beginAmbientCameraRotation()`,
  `moveCamera()`) is tracked correctly throughout the highlight's runtime.
  Ignored (falls back to issue #21's existing flag-propagation path) when
  the target is already fixed-in-frame/fixed-orientation. Confirmed via
  direct rendered-frame inspection: a `Circumscribe`/`Flash` on a genuine
  3D point under a 65°/-70° camera now renders a proper undistorted square
  and symmetric burst (previously a skewed parallelogram and lopsided
  starburst), including across 4 sampled frames spanning a full ambient
  camera rotation.
- **`Camera`/`ThreeDCamera` gain an opt-in `superSample` option** (issue
  #26) fixing badly aliased 3D-scene rendering: `src/renderer/zbuffer.ts`'s
  `ZBuffer` (used for every non-fixed-in-frame mobject in a `ThreeDScene`)
  did hard, binary per-pixel edge tests with no anti-aliasing at all --
  any `Text` or `VMobject` stroke at real 3D depth rendered with badly
  staircased edges, most damaging on Text glyphs. `ZBuffer` now renders
  internally at `superSample`x linear resolution and box-filters down in
  `blitTo()`; every `triangle()`/`triangleGouraud()`/`line()` call site is
  unchanged (still logical pixel-space coordinates -- the scale-up/down is
  transparent). Default 1 (byte-identical to prior behavior, since this
  costs `O(superSample^2)` more pixel work on a CPU rasterizer); pass
  `new ThreeDCamera({ ..., superSample: 2 })` to opt in. Confirmed fixed
  via direct pixel inspection of a cropped, zoomed rendered frame:
  `superSample: 1` shows the exact staircase-stepped glyph edges reported;
  2x and 3x both show smooth, gray-blended anti-aliased edges.
- **3D mesh import** (`.obj`/`.stl`), two tiers:
  - **`loadMeshOBJ`/`loadMeshSTL`** (`src/loaders/mesh_obj.ts`, `mesh_stl.ts`):
    parse a mesh into a `Polyhedron` (`src/mobject/polyhedra.ts`) — arbitrary
    `(vertexCoords, facesList)` was already supported there, so rotate/scale/
    moveTo/copy all work for free via the same real per-point transform code
    every Mobject uses. Both loaders dedupe coincident vertices (raw parser
    output usually has zero vertex sharing, which would otherwise make every
    triangle a disconnected island) and share that dedup logic via a new
    `src/loaders/mesh_util.ts`. Uses `three`'s own bundled `OBJLoader`/
    `STLLoader` (already an `optionalDependency`) — no new dependency.
    `Polyhedron` gained `showVertices`/`showEdges` config (default `true`,
    unchanged for the existing Platonic solids) so an imported mesh doesn't
    show a vertex-dot/wireframe overlay by default.
  - **`loadMesh3D`/`Mesh3D`** (`src/loaders/mesh3d_loader.ts`,
    `src/mobject/mesh3d.ts`): a GPU-tier alternative for larger meshes.
    Benchmarked: the `Polyhedron` path's per-frame CPU cost degrades sharply
    with triangle count (~600ms just to construct a ~10k-triangle mesh,
    ~76ms/frame to render it — well past a 24fps budget); `Mesh3D` instead
    accumulates transforms into a single 4×4 matrix (applied as the built
    `THREE.Mesh`'s own matrix, cached and reused across frames) rather than
    touching a per-point array, dropping construction to ~2ms regardless of
    size. `ThreeRenderer` gained a `meshes` bucket in `collectBuffers()`
    (`src/renderer/geometry_util.ts`) for this; `CanvasRenderer` has no CPU
    path for it (explicitly skipped, not mis-rasterized as its lightweight
    bounding-box proxy).
  - **Compositor integration**: `examples/compositor/` gained an "Import 3D
    (.obj/.stl)" layer type, following the exact existing Image/Video
    upload/asset-cache pattern — uses the CPU `Polyhedron` tier specifically
    (not `Mesh3D`), since the compositor's live preview only ever renders
    through `CanvasRenderer`, which has no path for the GPU tier by design.
    Fixed along the way: `loadMeshOBJ`/`loadMeshSTL`'s dynamic
    `import("three/examples/jsm/...")` resolves fine under Node (bare
    specifiers resolve via `node_modules`) but not in a plain browser, whose
    native ES module loader can't resolve bare specifiers at all without an
    import map — switched to the `"three/addons/"` alias (three's own
    package.json exports both paths identically) and added the matching
    `<script type="importmap">` to the compositor's `index.html`, mirroring
    `examples/browser-three/index.html`'s existing convention.
  - GLTF import remains a tracked follow-up.

### Fixed
- **The render cache silently reused stale segments when only the
  renderer/camera config changed** (issue #27) -- confirmed via direct
  repro: re-rendering the exact same scene with only `background` changed
  (`#FF0000` to `#0000FF`) produced byte-identical (still-red) output,
  because `Scene.hashAnimations()`'s content hash has no knowledge of
  resolution/background/3D-camera settings, only animation/mobject
  content. Fixed via a new `Scene.computeRenderConfigHash(config)`,
  salted into every partial filename in both `node.ts` and
  `node-parallel.ts` (which share the same salt so their caches stay
  byte-compatible, per the existing documented convention). Covers
  resolution, background, fps, transparency, and (for a 3D camera)
  orientation/zoom/rasterizer settings (including the new `superSample`
  option above) at `render()` call time. Does not cover camera state that
  changes mid-scene (ambient rotation, `moveCamera()`) -- a separate,
  harder problem left alone here. Found while building a test harness to
  verify the `superSample` fix above -- the harness's own before/after
  comparison renders were silently hitting this exact bug.

## 0.0.13

### Added
- **`examples/e2e-feature-tour.ts`**: an end-to-end scene exercising the
  0.0.7-0.0.12 feature surface together through the real public
  `ecmanim`/`ecmanim/node` package — `FlexGroup` layout, HarfBuzz text
  shaping, `spring()`'s `velocity0`, `crossFade`/`springTiming`,
  `SVGMobject` gradient+clipPath, `Code.diffTo()`, and `Scene.track()`/
  `bindTrack()` — rendered to a real MP4 rather than exercised only through
  each feature's own isolated unit tests. Found 4 real issues in the
  process (see this section's other entries plus issues #23 and the
  `Code.diffTo()`/`FlexGroup` doc callouts below).
- `Code.diffTo()`'s doc comment now calls out that tokens present only in
  the target `Code` get added directly to the scene by `Scene.play()` (via
  the underlying `TransformMatchingAuto`'s per-token `FadeIn`s) even though
  the target itself was never explicitly added — so cleanup after a diff
  needs to fade out both the source and target `Code` instances, not just
  the source.
- **`sampleSceneAt(sceneOrConstruct, targetTime, config?)`** (`src/scene/orchestrate.ts`):
  replays a Scene's `construct()` from the start and stops as soon as the
  scene's own simulated clock reaches `targetTime`, returning the driven
  Scene so its mobjects reflect the interpolated state at that moment — the
  primitive that lets a Scene's animation be scrubbed or embedded elsewhere
  (e.g. a compositing tool) without a full render. `isSceneLike`/`makeScene`/
  `runConstruct` (the shared Scene-vs-bare-construct-function handling
  already used internally by every backend) are now exported alongside it.
- **`glyphsFromDomSvg(svgElement, config?)`** (`src/mobject/mathtex.ts`):
  builds MathTex glyph VMobjects directly from a real browser `<svg>`
  Element, via a small `domAdaptor` shim over mathjax-full's internal
  glyph-collection logic. Lets `MathTex` work with CDN-loaded MathJax's
  `tex2svg()` (real DOM output) in addition to the existing Node/lite-adaptor
  path, so vector MathTex now renders correctly in-browser.
- **ecmanim Compositor** (`examples/compositor/`): a browser-based visual
  scene-compositing/animation editor — layers/canvas/inspector/timeline
  editing, onion skinning, keyboard transport shortcuts, a Scene Settings
  panel (duration/fps/aspect/background), keyframe snapping to the frame
  grid, an independent play-range/loop marker, undo/redo, and an "export to
  ecmanim source" generator. Supports Circle/Square/Rectangle/Ellipse/Dot/
  Line/Arrow/Star/Polygon/Text/MathTex/Graph/Code/Scene/Sound layers, with
  universal animatable Rotation/Scale on every layer type. A Graph layer's
  expression can be driven by an animatable `k` variable and can cross-fade
  (tween) between two expressions' sampled curves. Serve via
  `node --experimental-strip-types examples/compositor/serve.ts`.
- **`examples/studio-demo/`**: a runnable Studio dev-server example
  (`FunctionExplorerScene`) demonstrating `defineSchema`/props, named camera
  stops, and a property-keyframe track driving a live marker pulse.

### Fixed
- **`FlexGroup`'s `flexGrow`/`flexShrink` now actually resize the child**
  (issue #23), matching real CSS Flexbox instead of only repositioning it
  within Yoga's computed box. `layout()` resizes a flex child on the MAIN
  axis only (width for `row`/`row-reverse`, height for `column`/
  `column-reverse`, via `setWidth`/`setHeight`'s axis-only `stretch: true`)
  when it has `flexGrow` or `flexShrink` configured; a child with neither
  keeps its own authored size exactly as before. Confirmed via direct
  repro: a `flexGrow: 1` child's `getWidth()` was previously unchanged
  (still its original size) after `layout()` despite being correctly
  repositioned as if it already filled the larger box Yoga computed for
  it — now it's actually resized to fill that box.
- **`Circumscribe`/`Flash`/`FocusOn` render skewed under a 3D camera, even
  targeting an already-fixed-in-frame mobject** (issue #21). Each builds a
  brand-new, flat highlight mobject (a `Rectangle`/ring of `Line`s/`Circle`)
  rather than reusing the target, so it never inherited the target's
  `_fixedInFrame`/`_fixedOrientation` flags (set by
  `addFixedInFrameMobjects()`/`addFixedOrientedMobjects()`) — even when the
  target itself was correctly flagged. Fixed by propagating both flags from
  the target: automatic for `Circumscribe` (always given a real target
  Mobject) and for `Flash`/`FocusOn` when called with a Mobject rather than
  a raw point (both now also accept a Mobject directly, extracting its
  center the same way `FocusOn` already did); a new `fixedInFrame`/
  `fixedOrientation` config option is the fallback for a raw point with
  nothing to inherit from. This fixes the "target already fixed-in-frame"
  case from the issue; the separate genuinely-3D-target skew (a receded
  world-space point under camera rotation) is unaffected — that needs
  camera-facing billboarding, a larger follow-up left for a future issue.
- **Every glyph shaped via the optional HarfBuzz text-shaping backend
  rendered upside down.** `shapeWithHarfBuzz()`
  (`src/mobject/text_shaping_hb.ts`) passed the same `flipY: true` to
  `subpathsToVMobject()` that the opentype.js-based path uses, but the two
  libraries emit glyph outlines in opposite Y conventions: confirmed
  directly for the same font/glyph ("H"), opentype.js's
  `glyph.getPath().toPathData()` emits Y-DOWN pixel-space coordinates (top
  of "H" at y=-71.6), while HarfBuzz's `glyphToPath()` emits Y-UP
  font-unit-space coordinates (top of "H" at y=+71.58) for the identical
  glyph. `flipY: true` correctly un-inverts the former into this codebase's
  Y-up world space; applied to the latter, it double-flips an already
  right-side-up path. Fixed by using `flipY: false` for the HarfBuzz path.
  Found by actually rendering a scene with `setTextShapingBackend("harfbuzz")`
  active and looking at the output — every existing HarfBuzz test asserts
  on glyph counts/widths, never orientation, so this was invisible to the
  test suite despite 6/6 of those tests passing throughout.
- **`SVGMobject`'s `<linearGradient>` fill was silently dropped whenever
  the same element also had a `clip-path`** — an untested combination
  (existing gradient and clip-path tests each cover their feature in
  isolation). `applyClipPath()` wraps a clipped shape in an `Intersection`
  (`src/mobject/boolean_ops.ts`), whose shared `copyStyle()` helper (also
  used by `Union`/`Difference`/`Exclusion`) only copied
  `fillColor`/`fillOpacity`/`strokeColor`/`strokeWidth`/`strokeOpacity` —
  never `gradientColors`/`sheenDirection` — so a gradient-filled, clipped
  shape silently fell back to a flat fill (the gradient's own first stop,
  already stashed in `fillColor` as a fallback) instead of rendering an
  actual gradient. `copyStyle()` now also copies `gradientColors` (when
  present) and `sheenDirection`, fixing every boolean op, not just SVG
  clipping. Found while rendering an SVG badge combining both features
  (added in the same 0.0.11 release) in one end-to-end scene.
- **`setTextShapingBackend()` and the rest of the optional HarfBuzz
  text-shaping API were never wired into the public `ecmanim`/`ecmanim/node`
  barrels** — `import { setTextShapingBackend } from "ecmanim"` threw "does
  not provide an export," making the entire 0.0.11 HarfBuzz feature
  unreachable outside a deep import of `src/mobject/text_shaping.ts`. The
  feature itself was correctly implemented and unit-tested against its own
  module the whole time; this is the same class of gap the 0.0.12 release
  notes describe catching for `linearTiming`/`springTiming`/
  `registerStylePreset`, just missed for this one. `setTextShapingBackend`,
  `getTextShapingBackend`, `isTextShapingBackendActive`, `buildGlyphRun`,
  and `measureGlyphRunWidth` (plus their types) are now exported from
  `src/index.ts`. Found while building an end-to-end scene that actually
  opts into HarfBuzz shaping via the public package rather than a source
  import.
- Three `test/text-shaping-harfbuzz.test.ts` ligature tests assumed
  DejaVu-Sans-specific coverage ("ffi"/"office" merging into a ligature
  glyph). On macOS, `resolveFontPath()` commonly resolves to the system
  Arial build, which has a `liga` GSUB feature but no "ffi"/"fi"/"fl"/"ff"
  substitutions in it — HarfBuzz shaping was genuinely active
  (`canShapeWithHarfBuzz: true`, backend reports `"harfbuzz"`), the font
  itself just doesn't define those ligatures. The tests now check whether
  the loaded font actually merges the glyphs before asserting, skipping
  gracefully (matching the file's existing "degrade don't fail" style)
  when it doesn't, instead of failing on environments with a different
  system font.
- **`attachKeyframeTimelineEditor`'s drag lost tracking when the pointer left
  the canvas mid-drag** (`src/studio/timeline.ts`) — rows are ~20px tall, so
  a horizontal drag very easily overshoots the canvas's vertical bounds.
  Now captures the pointer on drag start (`setPointerCapture`) so
  move/up keep targeting the canvas even outside its box, and no longer ends
  the drag on `pointerleave`.

## 0.0.12

### Fixed
- **`startStudio()` was hardcoded to bind only to `127.0.0.1`, with no way to
  configure it** — unreachable from any device other than the one running
  the dev server, which reads exactly like a firewall problem (connection
  refused, not filtered) if you're viewing from another machine on the LAN
  or over a remote/SSH-tunneled session. Added a `host` option (still
  defaults to `127.0.0.1` — this dev server has no auth); passing
  `host: "0.0.0.0"` binds wide-open. `StudioHandle` gained `urls: string[]`,
  every address the server is actually reachable at (loopback + every
  discovered LAN address when wildcard-bound), since a literal
  `http://0.0.0.0:PORT/` URL isn't reliably browsable as-is.

## 0.0.11

### Added
- **Page-transition playback resume** (`ecmanim/browser`):
  `enablePageTransitionResume(playerEl, opts?)` carries a `<manim-player>`'s
  playback position across a full page navigation — saves `{ time }` to
  `sessionStorage` on `pagehide`, restores it via `seekTime()` once the new
  page's player fires "ready". `savePlaybackPosition()`/
  `restorePlaybackPosition()` are the underlying pure functions if you want
  to wire your own lifecycle hooks. Opt-in `{ viewTransition: true }`
  additionally does a View Transitions snapshot handoff (canvases don't
  participate in the browser's DOM-snapshot mechanism directly, so this
  captures the outgoing frame into a plain `<img>` tagged with a shared
  `view-transition-name`, and tags the incoming canvas with the same name).
- **`FlexGroup`** (`src/mobject/flex_group.ts`): opt-in real Flexbox layout
  via [Yoga](https://www.yogalayout.dev/) (Meta/React's portable WASM
  Flexbox engine), a new `optionalDependency` (`yoga-layout`) mirroring
  `@napi-rs/canvas`/`three`/`harfbuzzjs`'s graceful-degrade pattern.
  `direction`/`justifyContent`/`alignItems`/`gap` at the container level;
  `flexGrow`/`flexShrink`/`flexBasis`/`margin` per child via
  `setChildFlex()`. `await group.layout()` builds a fresh Yoga node tree
  from the group's current children and repositions them — necessarily
  async (Yoga's WASM must load first), documented prominently as the one
  sharp edge in `docs/flex-group.md`. Fully additive: mobjects outside a
  `FlexGroup` are unaffected, and a child can still pin its own size.
- **WebGL raster-text batching** (`ThreeRenderer`): raster `Text`
  (`RasterText`) mobjects now render as ONE shared texture atlas + ONE
  merged quad mesh instead of one `THREE.Sprite` (own `CanvasTexture`) per
  mobject — converts N draw calls into 1. New `src/renderer/text_atlas.ts`'s
  `buildTextAtlas()` does simple shelf-packing (sort tallest-first, pack
  into rows). Scoped to a 2D-orthographic camera, where a flat quad is
  visually identical to a billboarded sprite (the camera always looks
  straight down -Z); a genuine 3D/perspective camera keeps the original
  per-sprite path so real per-mobject billboarding still works. Falls back
  to the per-sprite path gracefully wherever no synchronous canvas/document
  backend is available (e.g. headless Node), same as the pre-existing
  per-sprite code already did.
- **`Mobject.cacheStatic()`** + `CanvasRenderer` static-subtree render cache:
  an opt-in marker that, on an unchanged frame (content-based fingerprint
  of geometry/style AND camera state — NOT reference equality, since
  `interpolate()` mutates `points` element-by-element while keeping the
  same outer array reference), blits a small cached offscreen bitmap
  instead of re-walking the mobject's bezier path. Screen-space, MVP-scoped:
  invalidated on any camera-state change, so it mainly helps static-camera
  scenes with many unchanging elements (dense axis labels, background
  grids), not continuous camera motion. Requires a synchronous
  offscreen-canvas backend (`OffscreenCanvas` or a detached `<canvas>`
  element) — gracefully no-ops (draws directly, same as always) under
  Node/no-DOM, where only an async `@napi-rs/canvas` import is available.
- **Property-keyframe Studio timeline**: `Scene.track(keyframes)` (mirrors
  `addSound()`'s ergonomic) creates a `PlayableKeyframeTrack`
  (`src/reactive/keyframes.ts`) — Cluster 2's `KeyframeTrack` plus
  absolute-time `tick(dt)`/`seek(t)`, kept in exact agreement so authoring
  playback and a Studio scrub can never drift apart. `bindTrack(mobject,
  prop, track)` wires a track's value onto a mobject property via the
  ordinary updater mechanism — zero `Scene`/render changes needed for
  playback correctness. `scene.keyframeTracks` mirrors the existing
  `sections`/`sounds` array pattern. New `computeKeyframeMarkers()`/
  `renderKeyframeTimeline()`/`attachKeyframeTimelineEditor()`
  (`src/studio/timeline.ts`) draw a draggable per-track keyframe strip;
  dragging updates a keyframe's time (keeping keyframes sorted), and a
  debounced `onCommit` hook is meant to call item 7's parameter-only
  re-render primitive (`player.rerender()`) to rebake frames, since
  `Player.frames[]` are frozen bitmaps that a drag alone can't affect.
- **Rendered props panel** (`startStudio({ props: true })`): draws one
  control per `schemaToControls()` descriptor, pre-filled from the schema's
  own defaults. Edits are debounced (80ms) and re-render via
  `<manim-player>.rerender(props)` → `Player.record(scene, { props })`
  (parameter-only re-render, no re-`import()`), validated through
  `schema.safeParse()` first. A real file-save reload still does a full
  `load()` + panel reset; the two triggers are kept structurally separate
  (a rerender-triggered "ready" event carries the same schema object, so it
  doesn't reset the panel).
- **Waveform visualization** (`startStudio({ waveform: true })`): draws a
  bar-chart waveform strip below the live preview for each of the scene's
  `addSound()`-scheduled sounds, positioned on the shared timeline via
  `src/studio/timeline.ts`'s new `computeWaveformBars()`/`renderWaveform()`.
  Reuses the existing `getAudioData()`/`getWaveformPortion()` audio
  primitives (both Node ffmpeg and browser AudioContext backends) — no new
  audio decoding. Opt-in; off by default.
- **Parameter-only re-render primitive**: `runConstruct(sceneOrConstruct,
  scene, props?)` and `Player.record(sceneOrConstruct, { props? })` thread
  `props` through to a Scene subclass's own `config.props` or a bare
  construct function's 2nd argument — both additive/opt-in. This still
  re-runs `construct()` and re-records every frame; it doesn't itself avoid
  that cost.
- **`Player` step navigation**: `steps()`/`stepContaining()`/`seekToStep()`/
  `nextStep()`/`prevStep()`, mirroring the existing section-navigation
  methods but reading `scene.playRecords` (finer-grained, independent of
  section boundaries). `<manim-player>`'s presenter keydown handler now has
  two tiers: plain Right/Left step; Shift+Right/Left (or PageDown/PageUp)
  jump whole sections.
- **`Scene.nextSection()` gains an optional `notes` parameter** (and
  `SceneSection.notes`) for presenter-mode speaker notes.
- **`Player.drawFrameTo(ctx, frameIndex, opts?)`**: draws an arbitrary
  recorded frame to an arbitrary ctx/position/size — "nearly free" since
  frames are already rasterized bitmaps. `seek()` now uses this internally;
  it's also the primitive behind section-overview thumbnails.
- **`src/studio/timeline.ts`**: shared time/frame↔pixel mapping
  (`timeToPixel`/`pixelToTime`/`frameToPixel`/`pixelToFrame`) plus
  `computeSectionThumbnails()`/`renderSectionOverview()` (a jump-to-section
  overview strip) and `computeStepMarkers()`. Each render function has a
  DOM-free "compute layout" half, independently unit-testable.
- **`MovingCameraScene.defineCameraStop(name, stop)` /
  `goToCameraStop(name, config?)`**: named camera viewpoints
  (center/width/height/zoom), sugar over `camera.frame.animate.moveTo()/
  setWidth()/setHeight()`, applied as a single composed animation (not one
  per field, which would otherwise race to overwrite the frame mobject's
  points each tick). `zoom` scales the frame's own width/height — documented
  as a distinct concept from the interactive camera's `camera.zoom`
  multiplier.
- **`copyMemberwiseStyle(dest, src, extraExclude?)`** (`src/mobject/copy_style.ts`):
  a shared denylist-based memberwise style copy, extracted from
  `Mobject.become()`. Now also used by `alwaysRedraw()` and `reactive()`'s
  rebuild step, in place of their own independently-hardcoded allowlists —
  any current or future custom field on a `Mobject` subclass now redraws
  correctly through all three paths, not just the fields each one happened
  to enumerate.
- **`KeyframeTrack<T>` / `PlayKeyframeTrack` / `animateSignal()`**
  (`src/animation/keyframe_track.ts`): a unified keyframe-track primitive
  that, unlike every other easing tool here, keeps its structured, mutable
  keyframe list around for introspection/editing (a Studio scrub UI can
  splice keyframes directly; `valueAt(t)` reflects it immediately).
  Per-keyframe `ease` (a `RateFunc` or a string resolved via `running()`)
  eases the transition arriving at that keyframe. Default interpolation
  handles `number`/`number[]` via `V.lerp`; `options.interpolate` is the
  escape hatch for other types (e.g. `Color.lerp` for a color track).
  `PlayKeyframeTrack` is an `Animation` for `scene.play()`-driven use
  (explicit `config.runTime` wins over the track's own duration, same
  precedence as `transitions.ts`'s `springTiming()`); `.valueAt(t)` is also
  usable directly inside a plain `addUpdater`. `animateSignal(signal, track)`
  points a `PlayKeyframeTrack` at a signal's setter, giving "a signal driven
  by a keyframe timeline" with no separate mechanism.
- **`SceneRenderer` interface + `renderFrame()`** (`src/renderer/scene_renderer.ts`):
  `CanvasRenderer`, `ThreeRenderer`, and `SVGRenderer` each gain an additive
  `renderFrame(mobjects)` method that purely delegates to their existing,
  differently-named public method (`renderScene`/`render`/`renderToString`
  respectively). Those existing methods are unchanged and remain the
  primary API (used across 15+ call sites) — `renderFrame()` is a shared,
  uniform entry point for code that wants to treat any backend
  interchangeably, not a replacement or rename.
- **`reprojectCurve(domainSamples | curve, targetSystem, options?)`**
  (`src/mobject/coordinate_reprojection.ts`): rebuilds a curve sampled in
  domain (coordinate) space against a different coordinate system (e.g. an
  `Axes`-plotted curve reprojected onto a `PolarPlane`), reusing the same
  `setPointsAsCorners` construction `Axes.plot()` uses so fidelity matches a
  curve plotted directly against the target. `targetSystem` is typed
  structurally (`{ coordsToPoint(a, b) }`), so `Axes`/`PolarPlane`/
  `ComplexPlane` all work as either source or target. `Axes.plot()` now
  stamps a hidden `_domainSamples` tag on its result so
  `reprojectCurve(curve, targetSystem)` can read the samples back
  automatically instead of requiring the caller to re-supply them.
- **`SpringParams.velocity0`**: the analytic spring (`src/animation/spring.ts`)
  now accepts a nonzero initial velocity (default 0, byte-identical to the
  prior zero-initial-velocity formula in every damping regime). Enables
  "fling and decelerate" momentum — spring a value back toward *itself*
  (`from === to`) seeded with a release velocity, instead of the usual
  "seek a fixed target from rest".
- **Studio drag momentum** (`src/studio/interactive.ts`):
  `attachInteractiveCamera(..., { momentum: true })` continues panning (2D)
  or orbiting (3D) after a drag release, decelerating via a spring seeded
  with the release velocity (from a short ring buffer of recent pointer
  samples). Opt-in via `momentum`, tunable via `momentumConfig`; a fresh
  drag cancels any in-flight momentum. `now`/`scheduleFrame`/`cancelFrame`
  are injectable (default `Date.now`/`requestAnimationFrame`) for
  deterministic testing.
- **`Repeat`** (`src/animation/repeat.ts`): a standalone `Animation` wrapper
  adding `count`/`yoyo`/`repeatDelay` to any leaf `Animation`, `AnimationGroup`,
  or built `Timeline`, without reaching into their internals. `yoyo` mirrors
  odd-indexed cycles; `repeatDelay` holds the previous cycle's end value
  between cycles. Infinite repeat is out of scope (no infinite-time concept
  in this render model); `count: Infinity` throws.
- **Stagger value-transform helpers** (`src/animation/stagger.ts`):
  `cycle(values)` (index-safe modulo cycling) and `staggerRange(from, to)`
  (linear distribution by index), usable with `LaggedStartMap`'s widened
  `(mobject, index, total)` factory signature (previously `(mobject)` only —
  backward compatible, existing single-arg factories are unaffected).
- **`Scene.autoAnimateToNextSection(name, buildNext, config?)`**: an opt-in
  Reveal.js Auto-Animate-style section transition. Snapshots the scene, lets
  `buildNext()` mutate `this.mobjects` into the next section's state (moves,
  additions, removals), then plays a `TransformMatchingAuto` between the two
  states instead of a hard cut — landing on the true original mobjects
  afterward so identity is preserved for later code. Strictly opt-in; plain
  `nextSection()` is unaffected.
- **`VMobject.alignPointsWith()` now searches for the best cyclic subpath
  rotation** between the two shapes' subpath orders (by total centroid-to-
  centroid distance) before aligning, so a compound shape whose subpaths were
  authored/traversed in a different order (but represent the same elements)
  still matches subpath-for-subpath by position. Capped at 32 subpaths
  (falls back to identity order above that); zero-cost no-op for the
  dominant single-subpath case.
- **Parameterized back/elastic easings**: `easeInBackFactory`/`easeOutBackFactory`/
  `easeInOutBackFactory(overshoot?)` and `easeInElasticFactory`/`easeOutElasticFactory`/
  `easeInOutElasticFactory(amplitude?, period?)` (GSAP's `back.out(2)`/
  `elastic.out(1, 0.3)` ergonomic), byte-identical to the existing plain
  exports at default args. Registered as `"backIn"/"backOut"/"backInOut"` and
  `"elasticIn"/"elasticOut"/"elasticInOut"` rate-function factories, so
  `running("backOut:2")` / `running("elasticOut:1,0.3")` resolve them by name.
- **Unified rate-function registry**: `running()` now checks
  `registry.rateFunctions`/`registry.rateFunctionFactories` *before* the
  built-in `RATE_FUNCTIONS` map, so a plugin can override a built-in name by
  registering under the same key. Added colon-parameterized name parsing
  (`"name:arg1,arg2"`) dispatching to a registered factory. `"spring"`
  (an fps=60 convenience default; use `springRate(config, scene.fps)` directly
  for frame-accurate springs) and a `"bezier:x1,y1,x2,y2"` factory
  (wrapping `Easing.bezier`) are now registered built-ins.
- **`TransitionConfig.timing`**: a `TimingPreset` (`linearTiming(rateFunc?)` /
  `springTiming(config?, durationInFrames?)`) supplying `crossFade`/`slide`/
  `wipe`'s shared `rateFunc` and, optionally, a suggested `runTime` — explicit
  `config.runTime` always wins over a preset's computed duration.
  `springTiming()` measures its own natural settle time via `measureSpring()`
  unless `durationInFrames` is given explicitly.
- **Style-preset registration API**: `registry.stylePresets` +
  `registerStylePreset(name, preset)`, checked by `resolveStyle()` alongside
  the built-in `STYLE_PRESETS` map — the same plugin-registry pattern already
  used for colors/rate-functions/mobjects.
- **Word-wrap for `Text`**: a new `width` config option greedily wraps long
  lines to fit, using real glyph-advance measurement when a vector font is
  loaded or the `CHAR_ASPECT` estimate otherwise. `estimateTextSize()` gained
  a matching `opts.width` parameter.
- **Optional HarfBuzz text-shaping backend** (`setTextShapingBackend("harfbuzz")`,
  opt-in, default remains `"opentype"`): real GSUB/GPOS shaping via the
  `harfbuzzjs` WASM build — actual ligatures, combining-mark composition, and
  correct kerning/positioning — instead of the previous naive per-character
  `charToGlyph` loop. `disableLigatures` (previously a dead config field) now
  has real effect when this backend is active. Falls back to the `"opentype"`
  backend transparently if HarfBuzz can't load or a font has no raw bytes
  available to build an `hb.Font` from.
- **`Code.diffTo(other)`**: morphs one `Code` snapshot's tokens into another's
  via `TransformMatchingAuto` (the Reveal.js Auto-Animate / animated-code-diff
  idea), disambiguating repeated identical tokens on one line via a seeded
  `matchId`.
- **SVG `<linearGradient>` fill and rect/circle `<clipPath>` support** in
  `SVGMobject`, plus matching gradient-export support in the SVG renderer.

### Fixed
- **`linearTiming`/`springTiming`/`registerStylePreset` are now actually
  exported from the public `ecmanim` package** — implemented earlier in this
  release but never wired into `src/index.ts`'s barrel, so they were
  unreachable from `import { ... } from "ecmanim"` despite being documented
  as part of this release. Caught during a pre-release documentation audit
  (every code sample in the docs above was executed against the real
  package to confirm it, which is how these two were found).
- **`Scene.play(animation, config)` no longer requires an undocumented
  internal `_playConfig: true` marker on the config object** (GitHub issue
  #19). Previously, a bare trailing config object like `{ runTime: 0.5 }`
  — exactly the natural way to call `play()`, and how every one of this
  codebase's OWN call sites did it, just always remembering the marker —
  was silently treated as an animation instead of config if that marker
  was missing, crashing with `"a.begin is not a function"` (or, depending
  on what else was in the call, misbehaving in ways that looked like
  corrupted opacity/positioning on a large `VGroup`/vector-field `FadeIn`).
  `play()` now also recognizes config structurally: a trailing plain
  object with neither `.begin` (Animation-shaped) nor `_isAnimateBuilder`
  can only ever have been config, since anything else in that shape was
  already guaranteed to crash — so this is strictly safer and fully
  backward compatible with the existing marker.
- **`alwaysRedraw()` was missing `"radius"` from its own hardcoded 7-field
  allowlist** (`reactive()`'s separate 9-field allowlist had it) — a
  `ValueTracker`-driven `alwaysRedraw(() => new Circle({ radius: r() }))`
  could silently stop reflecting radius changes depending on which of the
  two rebuild paths built it. Both now use `copyMemberwiseStyle()`.
- **`Mobject.become()` no longer copies `updatingSuspended` from its
  source** — previously it could silently un-suspend a mid-animation
  mobject.
- **`SVGMobject` no longer renders `<defs>`/`<clipPath>`/`<linearGradient>`
  contents as visible shapes** — these definition-only containers were
  previously not excluded from the render walk.
- **Kerning**: `vectorized_text.ts`'s glyph-advance loop now calls
  opentype.js's `font.getKerningValue()`, previously available but unused.
- **Grapheme-cluster-aware glyph iteration**: combining-mark sequences (e.g.
  `"e" + U+0301`) and multi-codepoint emoji now build as a single glyph
  slot instead of silently dropping the combining mark's own outline.
- `Text.ts` and `vectorized_text.ts`'s previously-independent, near-identical
  glyph-building loops are now one shared implementation
  (`src/mobject/text_shaping.ts`).

## 0.0.10

### Fixed
- **Node: `Text`/`estimateTextSize()` now auto-load a system font lazily on
  first use, instead of silently falling back to the raster/`CHAR_ASPECT`
  estimate until an explicit `loadVectorFont()` call** (issue #16). Follow-up
  to 0.0.9's fix for #14: exporting `loadVectorFont()` gave callers a way to
  force real glyph metrics, but it was still opt-in, and the raster estimate
  treats every character as equal width — measured against real glyph
  metrics, the two paths could disagree by anywhere from 0.53x to 2.4x
  depending on the string's character composition (not the fixed ~10% a
  single test case had suggested). `getDefaultFont()` now resolves a system
  font via fontconfig the first time it's needed (memoized, at most once per
  process, via a Node-only registration seam so the shared
  `vectorized_text.ts` module stays browser-safe), so a fresh process
  measures text the same way `render()` does without requiring any explicit
  setup call. `loadVectorFont()`/`resolveFontPath()` remain available (now
  alongside a synchronous `loadVectorFontSync()`) for callers who want to
  choose a non-default font pattern or force the fc-match/parse cost eagerly.

## 0.0.9

### Fixed
- **`loadVectorFont`/`resolveFontPath` (Node) are now exported from
  `ecmanim`/`ecmanim/node`, not just the internal `renderer/fonts-node.ts`
  module** (issue #14). Without a public way to force the vector-glyph font
  path `render()` uses internally, `Text`/`estimateTextSize()` measured
  *before* the first `render()` call in a process silently used the
  raster/`CHAR_ASPECT` estimate instead, which could disagree with the real
  glyph metrics `render()` ends up using by ~10% — enough to turn a
  correctly-gated "measure before you render" layout check into clipped
  output. Callers doing their own layout/measurement ahead of `render()` can
  now call `await loadVectorFont()` first to get consistent measurements.

## 0.0.8

### Changed
- **`skills/ecmanim-practical-authoring`: removed the "Confirmed library
  gotchas" section documenting issues #3, #5, and #7** now that all three are
  fixed and published (0.0.7) — the section's write-ups and workarounds were
  stale as soon as they landed. Replaced with a short "Reporting a new bug"
  pointer to `assets/bug_report_template.md`.

## 0.0.7

### Fixed
- **`FadeIn` (and other single-mobject `Animation` subclasses) silently
  duck-typed an extra positional `Mobject` argument as `config`, corrupting
  the first mobject instead of raising an error.** `new FadeIn(a, b)` bound
  `b` (a live `Mobject`) to the `config` parameter; `config.shift` resolved
  to `Mobject.prototype.shift` (a function, so truthy), so `this.shiftVec`
  ended up holding a function instead of a 3-vector, NaN-poisoning `a`'s
  start geometry with no error of any kind. The `Animation` base constructor
  now throws a `TypeError` when its `config` argument is mobject-shaped
  (checked via `points`/`submobjects`/`opacity` own-fields, since most
  subclasses pass `config` through a `{ ...config }` spread before it
  reaches the base, which strips prototype methods but not these own
  fields). Multiple mobjects must be wrapped in a `Group`:
  `new FadeIn(new Group(a, b, c))`.
- **`Mobject.color` was a dead field for rendering purposes.** Raw assignment
  (`mob.color = "#E8833A"`) never synced `VMobject`'s `strokeColor`/
  `fillColor`, which the renderer actually reads, so it silently did nothing
  visible. `color` is now a getter/setter backed by `_color`; the setter
  forwards to `setColor()` so raw assignment and `setColor()` agree. Every
  `setColor()` override (`Mobject`, `VMobject`, `Text` x2) and internal
  copy/interpolate path (`become()`, `copy()`, `interpolate()`) writes to
  `_color` directly to avoid re-entering the setter and recoloring stale or
  shared submobjects.
- **CLI `render`/`plan` crashed with `TypeError: Class constructor ... cannot
  be invoked without 'new'` for scene files that imported `Scene` through a
  different specifier than the CLI itself** (e.g. `import { Scene } from
  "ecmanim/node"`, which resolves to `dist/`, while the CLI's own dev-mode
  `instanceof Scene` check imported `../src/node.ts` directly). Node loaded
  two referentially-distinct copies of `Scene`, so `instanceof` failed even
  for a legitimate subclass and the CLI misidentified it as a bare construct
  function. Replaced every `instanceof Scene` check (CLI scene discovery,
  `makeScene`/`runConstruct`) with a shared duck-typed `isSceneLike()` that
  checks for `construct`/`play`/`wait` on the prototype instead.
- **`Mobject` wasn't iterable.** `for (const m of group)` / `[...group]`
  threw "not iterable" for every `Mobject`/`VGroup`, even though Python
  manim's `VGroup.__iter__` (shallow, over direct submobjects) is a common
  idiom real scripts rely on. Added `[Symbol.iterator]()` delegating to
  `submobjects`.
- **`py2ts`: raw strings (`r"..."`) passed through with the invalid `r`
  prefix intact** (a syntax error) — very common for LaTeX in `MathTex`/`Tex`,
  which almost always use raw strings to avoid backslash-escaping. Now drops
  the prefix and escapes backslashes, preserving raw-string semantics.
- **`py2ts`: `enumerate()` wasn't converted** — `for i, x in enumerate(y):`
  produced a call to a nonexistent `enumerate` function (a `ReferenceError`
  at runtime). Now emits a small generator helper, the same way `range()`
  already does.
- **`py2ts`: top-level (non-method) `def`s were missing the `function`
  keyword** — valid only as class-method shorthand, a syntax error at module
  scope — and even when that's fixed, callers still need the definition's
  camelCased name to match: a bare call to a user-defined snake_case helper
  now gets camelCased at the call site too, consistently with the
  definition.
- `py2ts`'s header comment now names its two known-broken constructs (list/
  generator comprehensions and multi-line statements — both pass through as
  invalid TS silently, not caught by the "TODO marker" safety net the
  header otherwise promises) instead of just claiming a vague "~80% subset."

Found while building real execution-based tests for the four fixes above
(actually running converted output, not just pattern-matching the generated
text — which is exactly what caught these):
- **`py2ts` never `export`ed the converted top-level class.** The CLI
  (`ecmanim render`/`plan`) discovers scenes by inspecting the imported
  module's own exports; an unexported class is invisible to it, so
  `ecmanim render <converted-file>` silently rendered **nothing at all** —
  no error, no video, just a "no exported Scene found" warning. Every
  single file `py2ts` had ever converted was unusable via the CLI.
- **`py2ts`: `self.attr = value` assignments never rewrote the
  assignment's left-hand side.** `rewriteStatement` (which does the
  `self.` → `this.` rewrite) only ever ran on the right-hand side of an
  `=`, so `self.circle = Circle()` produced literal, undefined-at-runtime
  `self.circle = ...` — silently broken for what's likely the single most
  common Python-manim idiom for keeping a mobject reference across a
  scene.
- **`py2ts`: `.append(x)` wasn't converted to `.push(x)`** — passed
  through as syntactically valid but nonexistent-at-runtime JS.
- **`VMobject.setFill()`/`setStroke()` silently accepted the wrong
  argument shape.** Python's `set_fill(color, opacity=0.3)` naturally
  supports keyword args; `py2ts` folds them into a trailing config object
  like it does everywhere else (`setFill(RED, { opacity: 0.3 })`) — but
  the actual signature took a bare number, so `fillOpacity` silently
  became the *object* `{opacity: 0.3}`, not `0.3`. No error, no crash —
  just a wrong value once rendered. Both methods now also accept a
  trailing options object, matching the config-object convention the rest
  of the API already uses.

### Added
- **`CHAR_ASPECT` and `estimateTextSize(text, fontSize, opts?)` exported**
  from `ecmanim`/`ecmanim/node` (`src/mobject/text/Text.ts`). `CHAR_ASPECT`
  (the per-character width factor `RasterText`/`Text` use to size themselves
  before real glyph layout is available) was previously an unexported
  module-private constant — any code that wanted a fast width/height
  estimate without constructing a mobject had to hardcode a duplicate `0.55`
  and hope it never silently drifted from the real one. `RasterText._buildBox()`
  and `Text._buildRasterBox()` (which previously each inlined a slightly
  different copy of the same formula — one hard-coded a `1.2` line height,
  the other used the instance's own `lineSpacing`) now both call this one
  shared, exported function, so there's exactly one formula, used
  identically inside and outside the library. Pure refactor: verified
  byte-identical output for both call sites before and after.
- **`skills/ecmanim-practical-authoring`** — a field guide synthesized from
  real scene-authoring work: frame-geometry/layout math (verified against
  `src/core/constants.ts`), a measured-not-estimated text-width helper, an
  `Axes`-centering helper (`solveAxesShift`), a verification discipline
  (pixel-level clip checks, multi-frame sampling, minimal-repro debugging),
  and confirmed library gotchas with workarounds — including two bug
  reports that turned out to still be open despite being cited as fixed,
  independently re-verified while writing this skill. Includes
  `assets/layout.ts` (a working, runtime-verified helper module) and
  `assets/bug_report_template.md` (modeled on this repo's own best real
  bug reports, issues #1-#3).
  - `assets/layout.ts` gained `solveAxesShift(axes, { left/right/bottom/top })`
    (pin a specific axes-box edge at an exact world-space margin, in
    addition to the existing auto-center form), `assertGap()` (clearance
    between two elements, distinct from `assertClear()`'s frame-boundary
    check), and `buildStatBlock()` for a live-updating label + numeric-value
    row — built on `DecimalNumber`'s `edgeToFix` option (verified against
    `src/mobject/value_tracker.ts`), which keeps a pinned edge stationary
    across `setValue()` regardless of digit-count changes, rather than
    pre-computing a "worst-case width" externally.

## 0.0.6

### Added
- **Pointer-driven interactive camera + `<manim-chart>`** — browser-interactive
  graphing, requested after the mpld3 comparison. New `ecmanim/studio` exports:
  `attachInteractiveCamera(canvas, camera, opts)` attaches drag-to-pan/orbit and
  wheel-to-zoom to any `Camera` (2D `CanvasRenderer`, 2D-orthographic or 3D
  `ThreeRenderer`), plus `onClick`/`onHover` screen-space bounding-box picking
  via the new `pickAt()`. The base `Camera` gained a `zoom` field (default
  no-op), unifying zoom across all three renderer configurations. `<manim-chart>`
  (`ManimChartElement`/`defineManimChart`) is a new custom element that renders
  a static graph once via `CanvasRenderer` (no `Player`/frame-recording
  involved) and layers the interactive camera on top, dispatching
  `manim-chart-pick`/`manim-chart-hover` `CustomEvent`s. `startStudio({
  interactive: true })` wires the same controller into the dev-server's live
  preview via a new `Player.rerenderCurrentFrame()`. See
  [`docs/authoring-studio.md`](docs/authoring-studio.md) and
  [`examples/browser/manim-chart.html`](examples/browser/manim-chart.html).

## 0.0.5

### Fixed
- **`Axes`/`NumberPlane`'s `c2p()` didn't track transforms applied after
  construction** (`shift()`, `moveTo()`, nesting inside a shifted parent,
  etc.), reported as
  [#2](https://github.com/johnhenry/ecmanim/issues/2) — the same category of
  bug as #1, just triggered by a different code path: the *drawn* axis line
  moved (since `shift()` mutates a mobject's `points` directly) but
  `c2p()`/`coordsToPoint()` still computed from frozen construction-time
  scalars (`_leftX`/`unit`), so its output never changed. Fixed at the root:
  `NumberLine.numberToPoint()`/`pointToNumber()` now derive from the axis
  line's *current* rendered endpoints (`axisLine.getStart()`/`getEnd()`) via
  affine-transform-safe interpolation/projection, instead of the frozen
  scalars — so they stay correct under any subsequent shift/scale/rotate, or
  nesting inside a transformed parent group. `Axes.coordsToPoint()`/
  `pointToCoords()` were simplified to sum/project per-axis displacements
  from a shared origin (mirroring upstream Python manim's
  `CoordinateSystem.coords_to_point`), replacing the more fragile
  reference-relative `_xWorld`/`_yWorld`/`_rawYPoint` scalar arithmetic added
  for #1. Added a regression test covering a post-construction `shift()`,
  including the #1 (asymmetric range) + #2 (shift) cases composed together.

## 0.0.4

### Fixed
- **`Axes`/`NumberPlane` placed points at the wrong x-coordinate for any
  `xRange` not centered on zero** (e.g. `[0, 70]`), reported as
  [#1](https://github.com/johnhenry/ecmanim/issues/1). `coordsToPoint()`
  (`c2p`) computed its x-coordinate via `xAxis.numberToPoint()`, which uses
  the `NumberLine`'s pre-shift `_leftX` and ignores the `shift()` applied in
  the `Axes` constructor to re-center the axis on its zero-reference — so the
  *drawn* axis line moved but every plotted point/line/dot didn't, producing
  a constant horizontal offset. Invisible for a symmetric range (shift is
  zero) — exactly why it slipped through the bundled example and test suite.
  Fixed by mirroring the y-axis's already-correct `_yWorld()` pattern with an
  analogous `_xWorld()`, used by `coordsToPoint`, `pointToCoords`, and
  `getXAxisLabel`. Added a regression test asserting `c2p()` output lands on
  the actual rendered axis line for an asymmetric range, plus a round-trip
  `c2p`/`p2c` check.

## 0.0.3

### Added
- A hierarchical `skills/` folder (root `ecmanim` skill + 9 domain skills:
  timeline, captions/audio, voiceover, presentation, interchange, physics,
  authoring-pipeline, studio, render-cli) for LLM coding agents. Ships as
  plain reference material — nothing auto-activates on install.

### Fixed
- **`skills/` was never actually published to npm.** It was committed to git
  but missing from `package.json`'s `files` array, so `0.0.1`/`0.0.2` shipped
  without it despite existing in the repo. Now included.
- `skills/README.md` documents [`skills-npm`](https://github.com/antfu/skills-npm)
  (`npx skills-npm`) as the standard opt-in way to symlink these skills into
  an agent's skills directory, alongside the existing manual copy/symlink
  instructions.

## 0.0.2

### Fixed
- **The published npm CLI was completely broken.** `bin/ecmanim.ts` and
  `bin/py2ts.ts` shipped as raw `.ts` source; Node refuses zero-config
  TypeScript type-stripping for anything under `node_modules`, so every
  `npx ecmanim <command>` and `npx py2ts` crashed immediately with
  `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` for any real install — 100%
  broken for every consumer, every subcommand. Only ever "worked" when run
  from inside a git checkout of the repo itself, which is how it had always
  been tested. Fixed by compiling `bin/*.ts` to `dist/bin/*.js` (new
  `tsconfig.bin.json`) and pointing `package.json`'s `bin` field there.
  Verified against a real `npm pack` + fresh install in an unrelated
  directory, not just source-mode.
- `ecmanim --help`/`-h` with no subcommand exited 1 instead of 0 (only
  `<subcommand> --help` exited 0 correctly).
- **`applyWatermark()` crashed the whole render on ffmpeg builds without
  `libfreetype`** (e.g. Homebrew's default `ffmpeg` formula, which omits the
  `drawtext` filter it needs). Now probes for the filter and warns + no-ops
  instead of throwing, matching the project's established fallback pattern
  (TeX → MathJax, TTS → silent).
- **`renderGL()`/browser `record()` frame-capture pacing.** Captured frames
  were pushed on every `requestAnimationFrame` tick with no throttling, so
  under a headless/software WebGL backend (rAF firing faster than the target
  fps) the captured WebM's wall-clock timestamps compressed the whole clip
  into a fraction of its real runtime (e.g. a 1.4s scene reporting ~0.33s /
  ~117fps). Now paced to each frame's real target time, matching the live
  `play()` path. See [docs/renderers.md](docs/renderers.md).
- **macOS: vector-text font resolution.** `loadVectorFont()`'s fallback font
  scanner only checked Linux font directories, so on macOS (where `fc-match`
  commonly resolves `sans-serif` to a rejected `.ttc` collection) `VText`,
  `MathTex`, and `VectorDecimalNumber` failed with "needs a font" even though
  `checkhealth` reported fonts as OK. The scanner now also checks the standard
  macOS font directories. See [docs/external-tools.md](docs/external-tools.md#macos-notes).
- **Test suite: partial-cache race across concurrently-run test files.**
  `test/media.test.ts` and `test/cli-config.test.ts` both rendered into the
  bare OS tmpdir, so they shared `render()`'s `dirname(output)/partial` cache
  directory; one test's cleanup could delete it while another was mid-render
  under the default parallel test runner, corrupting the ffmpeg concat step.
  Each now renders into its own unique subdirectory.
- The `applyWatermark` test's ffmpeg guard only checked the binary existed,
  not that it had `drawtext` — now checks `ffmpeg -filters` and skips cleanly
  on builds that lack it instead of failing.

### Added
- `examples/plugins-demo.ts` — the plugin system end to end: a native
  `use()` plugin and a portable JSON manifest (`loadManifestFromFile()`)
  together in one scene, including a real shaded 3D surface (`MobiusStrip`)
  defined purely as JSON math expressions.
- `examples/coverage-mobjects.ts`, `examples/coverage-animations.ts` — a
  registry audit found 24 mobjects and 29 animations with zero usage
  anywhere in the repo; these exercise all of them against their actual
  constructor signatures. Example/test coverage is now 121/121 mobjects and
  67/67 animations (100%).

## 0.0.1

The first published release. Version reset to 0.0.1 — the earlier 1.x/2.0
numbers tracked development phases, not releases.

### Renamed
- **Project renamed from `manim-js` to `ecmanim`** ("ecma" + "manim") — package
  name, CLI binary (`ecmanim`, formerly `manim-js`; `bin/ecmanim.ts`), GitHub
  repo (`github.com/johnhenry/ecmanim`), and all docs/examples/import
  specifiers updated. Not yet published, so no compatibility shim or deprecated
  alias was needed. The bundled `manim-wasm` and `manim-portable-plugins`
  sub-packages keep their names — they describe Manim-ecosystem/Python-manim
  compatibility, not this package's brand.

### Fixed
- **Cache soundness — container mobjects.** Segment hashes fingerprinted only an
  animation target's own `points`, which are empty for containers (VGroup,
  vector Text, diagram boards) — so moving/re-styling them between renders
  silently reused stale partial movie files. The fingerprint now walks the whole
  family (found by dogfooding the explainer video; regression-tested in
  `test/hash-invalidation.test.ts`). All existing partial caches invalidate once.
- `AnimationGroup.begin()` had a tautological ternary in the timing rescale.
- Browser backends dropped `finalizeSections()` for construct-function scenes
  (drifted copies of `makeScene`/`runConstruct` — now shared in
  `scene/orchestrate.ts`).
- Explainer/diagram polish: bullets left-anchor instead of centering off-screen;
  diagram arrows trim to node-box boundaries; layered layout gained barycenter
  crossing-reduction sweeps.

### Added
- **TypeScript `strict: true`** across the codebase (was `strict: false`).
- **Frame-snapshot visual regression tests** (`test/snapshot.test.ts` + golden
  PNGs): the first tests that catch "renders but looks wrong"; includes a
  byte-determinism guard for the render cache.
- **Real Format-layer payload**: `explainer` (sections + bullets + diagrams +
  TTS narration), `chart-reveal` (animated bar charts), `quote-card` (social
  aspect presets) — all zero-network with optional LLM enhancement.
- `VoiceoverTracker.timingSource` (`"word-boundaries" | "proportional"`).
- `SimpleEngine` bodies accept `angularVelocity` (kinematic spin).
- `examples/explainer-video.ts` — a real explainer about ecmanim, made by the
  explainer format (dogfooding).

### Docs
- Honesty pass: Lottie static-only scope, OTIO skeleton scope, voiceover
  bookmark-drift warning, SimpleEngine limits, Studio's actual feature set,
  diagram layout limits.

# `manim-js` (original name, never published to npm)

Versions 1.0.0 → 2.0.0 were never published to npm. Only `v1.0.0` and
`v1.1.0` were tagged. The project was renamed to `ecmanim` in unscoped 0.0.1.

## 2.0.0 — adoption phase 7: authoring layer + Studio

Two new opt-in subpath entries keep the core lean while adding a higher-level
authoring/orchestration layer and a live-preview Studio.

### `ecmanim/authoring`
- **Plan IR + dry-run** (`toPlanIR`/`toPlanString`, CLI `ecmanim plan`): harvest a
  scene's segments/sections/duration as inspectable JSON **without rendering**.
- **Quality gates** (`runQualityGates`, `slideshowRisk`, `checkDeliveryPromise`):
  automated checks incl. a "slideshow-risk" score (is it actually animated?) and
  "delivery-promise" contracts (does the output match a declared intent?).
- **Format lifecycle** (`Format` = `plan`/`generateAssets`/`compose`/`revise`) +
  **provider abstraction** (`llm`/`tts`/`render`), and a **ecmanim render
  provider** + example `title-card` format — so ecmanim can back prompt→video
  pipelines.

### `ecmanim/studio`
- **Live-preview dev server** (`startStudio`): serves your Scene in a
  `<manim-player>` and **hot-reloads the browser on save** (file-watch + SSE),
  dependency-free. The foundation for checkpoint replay / mouse-camera / eval REPL.
- **`schemaToControls`**: turn a `defineSchema` spec into props-panel control
  descriptors (the data half of a schema-driven editor).

18 new tests (590 total); type-clean; both subpaths build + import; example
`examples/authoring.ts` (format → real render + plan dry-run).

## 1.12.0 — adoption phase 6: physics

- **Analytic EM fields** (`ElectricField`, `MagneticField`, `electricFieldFunc`,
  `magneticFieldFunc`): formula-based vector fields (Coulomb / out-of-plane
  currents) as `ArrowVectorField` subclasses — cheap and deterministic.
- **Waves** (`LinearWave`, `StandingWave`, `WaveCurve`): time-parameterized sine
  curves that advance via an updater.
- **Optics**: `thinLensRefract` (paraxial thin-lens ray bending).
- **Rigid-body**: a dependency-free `SimpleEngine` (semi-implicit Euler + gravity
  + floor collision) stepped per frame (`physics(scene, opts)`), plus an ODE
  `Pendulum`. The engine is pluggable — swap in planck.js (pure-JS Box2D,
  recommended optional dep) or @dimforge/rapier2d for heavy collision/determinism.

10 new tests (582 total); type-clean; example `examples/physics.ts` (field +
pendulum + bouncing bodies).

## 1.11.0 — adoption phase 5: interchange + fidelity

- **OTIO** (`sceneToOtio`, `toOtioJSON`/`fromOtioJSON`, `RationalTime`): export a
  scene's play/wait segments (or sections) as a frame-exact OpenTimelineIO `.otio`
  JSON that round-trips to Resolve/Premiere/FCPXML/EDL. Reimplemented in TS.
- **Lottie import/export** (`vmobjectToLottieShapes`, `vmobjectToLottieJSON`,
  `loadLottie`): map VMobject cubic-Bézier subpaths to Lottie's `{v,i,o,c}` shape
  model and back — export manim shapes to a format every web/iOS/Android Lottie
  player understands (geometry; ThorVG-WASM noted for full fidelity).
- **Watermark** (`applyWatermark`, `render({ watermark })`): burn a text or image
  watermark into the output via an ffmpeg overlay, positionable with opacity.
- **Real-TeX** backend confirmed shipped (`texToSVGViaDvisvgm`: `latex → dvi →
  dvisvgm → SVG → Béziers` with detection + MathJax fallback).

6 new tests (572 total); type-clean; example `examples/interchange.ts`
(watermarked render + `.otio` + Lottie export).

## 1.10.0 — adoption phase 4: animation depth + presentation

- **`TransformMatchingAuto`** — automatic shared-element matching (à la Reveal.js
  Auto-Animate / Motion `layoutId`): pairs pieces across two states by identity
  (`matchId` → text → shape, position-independent), Transforms matched pairs
  (tweening the move/size/color delta) and fades the rest.
- **Presenter controls on `Player`** + `<manim-player>`: `playbackRate`, `volume`,
  `presenterMode` (pause/loop at section boundaries via `SectionType.LOOP`),
  `seekToSection`/`nextSection`/`prevSection`, and keyboard nav (space, arrows,
  `f` fullscreen) + `presenter`/`playback-rate`/`volume` attributes on the element.
- **Diagram-as-code** (`parseDiagram`, `layoutDiagram`, `buildBoard`, `diagram`):
  a tiny Mermaid/D2-ish DSL → deterministic layered/circular layout → a board
  (VGroup of node + edge mobjects tagged with `matchId`), so board-to-board
  transitions animate via `TransformMatchingAuto` (elkjs is an optional future backend).

12 new tests (566 total); type-clean; example `examples/diagram.ts` (board morph).

## 1.9.0 — adoption phase 3: voiceover / TTS-synced narration

- **`voiceover(scene, text, callback, opts)`** (manim-voiceover style): synthesize
  narration, mux it at the current scene time, and get a **tracker** whose
  `.duration` you feed into `play({runTime})` so animations stretch to the speech.
  Inline `<bookmark mark="name"/>` tags + `tracker.waitUntilBookmark("name")`
  trigger animations at specific words. `parseBookmarks` exported.
- **TTS provider abstraction** (`registerTTSProvider`/`resolveTTSProvider`): built-in
  `silent` (no key — a silent clip of the estimated duration, for timing/offline),
  `system` (macOS `say` / Linux espeak), and `openai`/`elevenlabs` HTTP adapters
  (used only when an API key is present). Register your own.

5 new tests (554 total); type-clean; example `examples/voiceover.ts` (bookmark-synced,
runs with the no-key `silent` provider) + docs.

## 1.8.0 — adoption phase 2: captions + audio-reactive

- **Captions** (`parseSrt`/`serializeSrt`, `createTikTokStyleCaptions`,
  `captionAt`, `Caption`): a framework-agnostic caption model + SRT round-trip +
  TikTok-style karaoke pages (token→page grouping). Transcription (Whisper/etc.)
  stays an external step that emits `Caption[]`.
- **`CaptionTrack`** mobject: an in-scene overlay that shows the active caption for
  the current time with optional karaoke reveal (reuses `RasterText.revealFraction`).
- **Audio analysis** (`getAudioData`, `visualizeAudio`, `getWaveformPortion`,
  `createSmoothSvgPath`): decode audio to PCM (Node ffmpeg / browser
  `decodeAudioData`) and get per-frame frequency spectra for audio-reactive
  visuals. Ships a compact dependency-free radix-2 FFT (`fftInPlace`,
  `magnitudeSpectrum`).

12 new tests (549 total); type-clean; example `examples/audio-reactive.ts`
(spectrum bars + captions + muxed audio), docs.

## 1.7.0 — adoption phase 1: pure primitives

First phase of the tool-survey adoption program (Manim / Remotion / GSAP / Motion
Canvas / …). Small, dependency-free, isomorphic wins:

- **AE-style expression helpers** (`wiggle`, `remap`, `ramp`, `valueAtTime`,
  `compose`, `mulberry32`): pure, deterministic (order-independent) drivers for
  animating properties from updaters. `wiggle` is value-noise, safe under scrubbing.
- **GSAP-style `Timeline`** (`timeline()`): place animations with a compact
  position grammar (`"+=1"`, `"-=0.5"`, `"<"`/`">"` with offsets, labels, absolute
  seconds) → one `AnimationGroup` for `scene.play()`. Removes manual `t` bookkeeping.
- **`VectorDecimalNumber`**: a live number rendered as crisp vector glyph outlines
  (SVG-friendly, individually animatable digits), mirroring `DecimalNumber`'s
  formatting + edge-fix — fixes the raster gap.
- **`renderStill(scene, {frame|time})`** + a **composition registry**
  (`registerComposition`/`listCompositions`/`compositionsToJSON`) for thumbnails,
  poster frames, and enumerable renderable scenes.
- **Style + aspect-ratio presets**: `STYLE_PRESETS` (named looks incl. `3b1b-dark`)
  and `ASPECT_RATIO_PRESETS` (`16:9`/`9:16`/`1:1`/…); `render()` gains `style` and
  `aspectRatio` options (aspect overrides dimensions; style sets background/font).

27 new tests (537 total); type-clean; verified end-to-end (still + preset renders).

## 1.6.0 — video metadata (schema.org · IIIF · provenance)

Export the web's video metadata standards straight from a render — ecmanim knows
a video's duration, dimensions, and `nextSection()` structure at render time, so
it doesn't have to reverse-engineer them. See [docs/metadata.md](docs/metadata.md).

- **`toVideoObject`** — schema.org `VideoObject` JSON-LD (discovery); chapters
  become `hasPart` `Clip`s. `toVideoObjectScript` returns an embeddable
  `<script type="application/ld+json">`.
- **`toIIIFManifest`** — IIIF Presentation 3.0 Manifest (presentation/navigation):
  Canvas with `duration`, a painting `Video` body, and — the standout —
  **`structures` Ranges (chapters) derived from `nextSection()`**, targeting
  temporal fragments.
- **Provenance sliver** — opt-in `provenance` adds a ecmanim `creator`
  `SoftwareApplication` and the IPTC digital-source-type for algorithmic media
  (folded into both formats). Full IPTC VMH is intentionally out of scope.
- **IIIF ingest** — `loadVideo` (Node + browser) accepts a IIIF manifest (object,
  or a URL with `{ iiif: true }`), resolves the video body URL, and attaches the
  manifest's chapters to the `VideoMobject` (`mob.chapters`). `resolveIIIFVideo`
  is exported. Node reads remote URLs through ffmpeg (cached by URL).
- **`<manim-player>`** injects the `VideoObject` JSON-LD when you set `metadata`
  (off otherwise); also `getVideoObject()` / `injectSchema()`.
- `render()` results now include `sections` (feeds the metadata input).

All isomorphic (exported from `ecmanim`). 15 new tests (510 total); type-clean;
verified end-to-end (scene sections → VideoObject + IIIF manifest, round-tripped).

## 1.5.0 — WebCodecs browser video decode

Upgrades the browser `VideoMobject` path with a WebCodecs decoder, behind the
same synchronous `frameAt()` contract (drop-in; VideoMobject unchanged). See
[docs/video.md](docs/video.md).

- **`WebCodecsProvider`**: demuxes an mp4/mov with `mp4box.js` and decodes the
  whole stream in a single pass through a WebCodecs `VideoDecoder`, then resamples
  the decoded frames onto the target fps grid as `ImageBitmap`s. Much faster than
  the seek-and-capture path (one decode pass vs. O(frames) sequential seeks).
- **`loadVideo` mode `"auto"` (new default)**: prefers `webcodecs` for a URL
  source when the browser supports it and mp4box can demux it, and transparently
  falls back to the dependency-free `precapture` path otherwise (or on any
  demux/decode failure). Explicit `mode: "webcodecs" | "precapture" | "live"`
  still available; `webcodecs` surfaces errors instead of falling back.
- `mp4box` added as a dependency, imported lazily (never at module load) so the
  module stays Node-import-safe and unbundled-browser-safe. Also exports
  `webCodecsAvailable()`.

Verified in live headless Chrome (Mesa): mode `"webcodecs"` demuxed + decoded an
h264 mp4 to 10 `ImageBitmap` frames with correct dims and frame-swapping. 4 new
tests (492 total, WebCodecs decode itself covered by the browser e2e).

## 1.4.0 — VideoMobject (external-video ingestion)

Place an external video clip inside a scene. `VideoMobject` is an `ImageMobject`
whose bitmap is swapped per scene frame to the clip's frame for the current time,
so it plays through `play()`/`wait()` and stays in sync with scene time. See
[docs/video.md](docs/video.md).

- **Isomorphic core** (`VideoMobject`, `VideoFrameProvider`): the class depends
  only on a small sync `frameAt(t)` provider interface; each backend supplies a
  provider. Frame-accurate by construction (exact frame extraction, not
  `<video>` keyframe seeking). Deterministic `dt` accumulation, so it composes
  with the partial-movie cache and `renderParallel`.
- **Node** (`loadVideo`): frames extracted with ffmpeg into a content-hash decode
  cache, pre-decoded to memory for O(1) sync lookup. Optional **audio
  ingestion** — the clip's audio track is muxed into the render via the existing
  `scene.addSound` path (output carries both video + audio). Also exports
  `probeVideo` / `extractFrames`.
- **Browser** (`loadVideo`): a `precapture` provider (dependency-free,
  frame-accurate — seeks a `<video>` and captures each frame to an `ImageBitmap`)
  and a `live` provider (real-time `<video>` passthrough). Node-import-safe; a
  WebCodecs path is noted as a future upgrade.

New example `examples/video.ts` (synthesizes its own clip). 34 new tests
(488 total); type-clean; Node path verified end-to-end (rendered mp4 carrying
both h264 video and muxed aac audio).

## 1.3.0 — alternate renderers

Two opt-in render targets that share the same backend-agnostic scene graph. The
CPU Canvas-2D rasterizer stays the default (its determinism underpins the
content-hash cache); see [docs/renderers.md](docs/renderers.md).

- **SVG / vector output** (`SVGRenderer`, `mobjectsToSVG`, and Node
  `format: "svg"`). A second render backend that emits an SVG document per frame
  — VMobjects → `<path>` cubic Béziers, raster `Text` → `<text>`, `ImageMobject`
  → `<image>` — projected through the exact same `camera.toPixel` as the canvas,
  so geometry matches pixel-for-pixel but is resolution-independent, tiny, and
  editable. `render(Scene, { format: "svg" })` writes a single `.svg` (with
  `saveLastFrame`) or a numbered sequence. Deterministic, no GPU, no browser. 3D
  is a documented painter's-order vector approximation (no per-pixel z-buffer).
- **Opt-in headless GPU** (`renderGL`, Node). Renders the existing Three.js/WebGL
  backend inside a CDP-accessible headless Chrome (WebGL2 via Mesa llvmpipe — no
  physical GPU) and captures the video back to disk, giving real per-pixel
  lighting, MSAA, and GPU strokes. Zero-dependency CDP client (Node global
  `fetch`/`WebSocket`); reuses `browser-three`'s `record()` and the shared
  ffmpeg helpers for webm→mp4/mov. Non-deterministic vs. the CPU path, so it
  stays out of the partial-movie cache. Also exports `probeCDP`/`connectCDP`.

New examples: `examples/svg-output.ts`, `examples/render-gl.ts` (+ the
browser-importable `examples/scenes/gl-demo-scene.ts`). 19 new tests (473 total);
type-clean; both paths verified end-to-end (SVG on disk; GL via live headless
Chrome producing valid H.264/VP9).

## 1.2.0 — Remotion-inspired features

Eight features borrowed from studying [Remotion](https://www.remotion.dev)'s
philosophy and source, adapted to ecmanim's imperative, GPU-less architecture
(no React/DOM authoring model, no Chromium-screenshot capture):

- **`interpolate(input, inputRange, outputRange, opts)`** — Remotion-style range
  mapping with `easing` and `extrapolateLeft`/`extrapolateRight` (`clamp` /
  `extend` / `identity` / `wrap`). Claims the bare top-level name; the existing
  2-arg lerp stays namespaced as `bezier.interpolate`.
- **`spring()` / `measureSpring()` / `springRate()`** — analytic (closed-form)
  damped-harmonic-oscillator easing where the duration is *derived* from the
  physics (`mass`/`damping`/`stiffness`/`overshootClamping`). Pure function of
  frame, so it preserves the deterministic content-hash render cache.
- **`Easing.in/out/inOut(fn)` + `Easing.bezier(x1,y1,x2,y2)`** — composable
  easing combinators over any base curve, plus a CSS-style cubic-bezier factory.
- **`renderParallel()` / `discoverSegments()` / `partitionSegments()`** —
  worker-thread parallel rendering that shards play()/wait() *segments* across
  cores and reuses the existing partial-movie-file cache + ffmpeg concat. (The
  segment is the parallel unit; per-frame parallelism is impossible since frame
  N depends on 0..N-1 within a play.)
- **`delayRender()` / `continueRender()` / `waitForRender()`** — a unified
  async-asset gate; the Node renderer now registers font/MathJax warm-up as
  blockers and awaits the gate before running `construct()`.
- **`Sequence()` + `crossFade`/`slide`/`wipe`** — a frame-origin time-shift
  wrapper (extends the AnimationGroup timings machinery) and a mobject-level
  transition catalogue that keeps timing orthogonal to visual presentation.
- **`<manim-player>` Web Component** (`defineManimPlayer()`) — a
  framework-agnostic custom element wrapping `Player`, with attributes,
  imperative `seekTo`/`play`/`pause`, and `ready`/`frame`/`ended` events.
  Node-import-safe (the `HTMLElement` reference is lazily guarded).
- **Typed scene params + `calculateMetadata`** — `defineSchema()` (a tiny local
  validator, no Zod) plus `resolveSceneMetadata()`; the Node renderer resolves a
  scene's static `schema`/`calculateMetadata` to fill fps/width/height defaults.

80 new tests (435 total); type-clean; browser `<manim-player>` verified headless.

## 1.1.0 — prior-art learnings

Features informed by studying other manim/web ports (JazonJiao/Manim.js,
maloyan/manim-web, the Dart manim-web, Motion Canvas, MathBox, ManimGL):

- **Python→TypeScript scene converter** (`py2ts` / `bin/py2ts.ts`): transpiles the
  common manim-scene subset to ecmanim (imports, `Scene` subclass, `self.play`
  → `await this.play`, kwargs → config objects, snake_case → camelCase).
- **Signals reactivity** (`createSignal`/`computed`/`effect`/`reactive`/`bind`): a
  lazy dependency-tracking alternative to updaters/`always_redraw`.
- **Hardened browser MathJax loader**: npm → CDN fallback with handler-registration
  verification (fixes bundler code-splitting breakage). Plus `texToSVG()`.
- **Raster LaTeX** (`MathTexImage`/`mathTexImage`): render a MathJax equation to a
  bitmap for dense/static equations (cheaper than glyph Béziers).
- **Reliable `TransformMatchingTex`**: explicit key matching by tex-part + `keyMap`
  override + `matchingParts()`.
- **In-browser GIF/MP4 export** (`recordGif`/`recordMp4`/`recordVideo` via gifenc +
  WebCodecs/mp4-muxer) alongside the existing WebM.
- **GPU SDF strokes + lighting** in the Three.js backend (`strokeMode: 'sdf'`,
  `lit: true`) — crisp anti-aliased strokes and real GPU-lit surfaces.
- **Optional dvisvgm Node LaTeX backend** (`mathTexDvisvgm`): real TeX → SVG →
  Béziers with a disk cache, graceful fallback to MathJax when TeX is absent.
- **Live playground + scrubber** (`examples/playground/`, `Player`) and a
  `Scene.onLog` observability hook.
- Fix: `polygon-clipping` is now lazily imported so the unbundled browser bundle
  loads (a Phase-4 regression).

## 1.0.0 — manim parity milestone

A near-complete TypeScript port of ManimCommunity manim, delivered as a phased
program (0–8). Renders the same `Scene` code in Node (MP4/WebM/GIF/MOV/PNG) and
the browser (Canvas-2D + optional WebGL/Three.js). ~390 exports, ~120 registered
mobjects, ~67 animations, ~2200 colors, 318 tests, type-clean.

### Highlights by phase

- **Phase 0 — bug fixes.** Real `DashedLine` dashes, `FadeIn`/`FadeOut` `scale`,
  removed the duplicate `Rotate`, `AnimationGroup` linear rate func, `DecimalNumber`
  edge-fix/commas/sign, and default-value parity (Circle=RED, etc.).
- **Phase 1 — TypeScript.** Full migration; Node 25 runs `.ts` directly, `tsc`
  emits `dist/` + `.d.ts`. Type-clean project.
- **Phase 2 — plugin registry.** `use(plugin)` + a typed registry (mobjects,
  animations, rate funcs, colors, scenes); built-ins registered; name-resolving
  `Color.parse` and `running()`.
- **Phase 3 — core infrastructure.** `become`/`saveState`/`restore`/`generateTarget`,
  `match_*`, `applyMatrix`/`applyComplexFunction`, `arrangeInGrid`; VMobject
  smoothing/anchors/partials/background-stroke/gradient; per-submobject `lag_ratio`,
  `reverseRateFunc`, `Transform` `pathArc`; smooth-handle solver, `paths.ts`, and
  the full space-ops (rotation matrices, quaternions, ear-clipping, …).
- **Phase 4 — the missing class library.** Geometry (tips, arcs, Sector/Angle,
  polygrams/Star/RoundedRectangle, boolean ops, Matrix/Table/Brace, Graph/DiGraph);
  vector `Text` (`.chars`/`t2c`) + `MarkupText` + `MathTex` token/part model +
  text-mode `Tex` + Code/Paragraph/Title/Variable; full Axes helpers (area/Riemann/
  secant/tangent/labels) + PolarPlane/ComplexPlane/LogBase + ParametricFunction/
  FunctionGraph/ImplicitFunction + BarChart/SampleSpace + vector fields; 3D solids
  (caps, Dot3D/Line3D/Arrow3D/Prism, polyhedra) + camera gamma/light/fixed-in-frame
  + real ThreeDAxes; the full animation catalogue (~46 added, incl.
  TransformMatchingShapes/Tex, MoveToTarget/Restore, Homotopy, DrawBorderThenFill).
- **Phase 5 — rate functions, colors, constants.** All ease families +
  squishRateFunc etc.; the full ~2200-color palette (core + X11/XKCD/SVG/BS381/
  AS2700/DVIPS) + color utilities; constants/enums.
- **Phase 6 — CLI, config, caching, cameras/scenes.** MovingCameraScene (animatable
  `camera.frame`), ZoomedScene, VectorScene, LinearTransformationScene, Mapping/
  MultiCamera; layered config, partial-movie-file caching, sections; a full CLI
  (`render` flags + `cfg`/`init`/`plugins`/`checkhealth`).
- **Phase 7 — cross-language plugins.** A portable JSON manifest (colors/rate-funcs/
  surfaces/shapes as portable expressions) loadable by both ecmanim and Python
  manim, plus a shared Rust→WASM math core callable from JS and Python (wasmtime),
  verified byte-identical.
- **Phase 8 — parity suite, docs, release.** A structural parity/coverage harness,
  a rendered gallery, a full 50-row parity table, and `docs/` (architecture, CLI,
  plugins).

### Honest divergences

`DecimalNumber` stays raster-backed; `MathTex`/`VText` in the browser need a font
(`setDefaultFont`) / bundler; LaTeX is MathJax→SVG→Béziers (no LaTeX binary); 3D is
CPU projection + z-buffer + Gouraud (no per-pixel Phong); the Python side of the
manifest/WASM needs `manim`/`wasmtime` installed.
