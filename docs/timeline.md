---
title: "Timeline: seek, markers, keyframe tracks and media layers"
description: "Seek to any time, named markers, keyframe tracks, a versioned JSON timeline readback and timed image or video layers for pipeline use."
---

# Timeline: seek, markers, keyframe tracks and media layers

These pieces let ecmanim act as one stage of a larger pipeline: other tools can
ask for any frame without playing the scene, line motion up with audio through
named markers, read back what happened as a versioned JSON timeline, and bring
generated images or video clips in as timed layers.

## Seek to any time

```ts
import { createFrameSeeker, renderFrameAt } from "@johnhenry/ecmanim/node";

// Many frames: one recording pass, then random access.
const seeker = await createFrameSeeker(MyScene, { quality: "low", fps: 30 });
const png = await seeker.renderFrame(120);     // by output frame index
const png2 = await seeker.renderAt(4.25);      // by scene time (seconds)
const rgba = await seeker.renderFrameRGBA(0);  // raw pixels

// One frame: stops construct() as soon as the frame is reached.
const { buffer, frame } = await renderFrameAt(MyScene, 4.25, { output: "still.png" });
```

A seeked frame is byte-identical to the same frame of a full `render()` (tested
for 2D scenes, a moving camera and a 3D scene). Output frame `i` shows scene
time `frameTimes[i]` (`(i + 1) / fps` for a scene built from play()/wait()).

The isomorphic core is `recordScene()` / `snapshotSceneAt()` (exported from the
root), which return deep-copied mobject and camera snapshots any backend can draw.

## Markers and anchored play()

Markers are namespaced ids with a time in seconds: `beat:N`, `bar:N`,
`section:name`, `word:N`, `cue:name`. Give them to the scene up front (usually
from audio analysis) or add them as you go:

```ts
class Video extends Scene {
  constructor(config = {}) {
    super({ ...config, markers: { beats: [0.5, 1.0, 1.5], sections: [{ name: "chorus", t: 12 }] } });
  }
  async construct() {
    await this.play(new FadeIn(title), { at: "beat:1" });             // starts on beat 1
    await this.play(box.animate.shift(RIGHT), { at: "beat:2", until: "beat:3" });
    await this.play(new Create(ring), { at: { marker: "section:chorus", offset: -0.25 } });
    await this.waitUntilMarker("section:chorus");
  }
}
```

- `at` starts the play() at the marker; the gap since the last segment becomes
  an ordinary `wait()`. `offset` shifts it (seconds). `until` sets the end
  (pass either `runTime` or `until`, not both).
- An anchor the clock has already passed throws (it would need time to run
  backwards), naming the marker and the current time.
- An anchored play() is exactly `wait()` then `play()`. Animations whose
  target is worked out from the mobject's current state are worked out again
  after the hold, so updaters that moved the mobject meanwhile are kept: a
  `mob.animate...` builder (passed straight in, built with `.build()`, or
  inside `AnimationGroup` / `LaggedStart` / `Succession` / `Repeat`),
  `ApplyFunction`, `ApplyPointwiseFunction`, `ApplyPointwiseFunctionToCenter`,
  `ApplyMatrix`, `ApplyComplexFunction`, `ScaleInPlace`,
  `TransformFromCopy`, and the grow/shrink point of `GrowFromCenter`,
  `GrowFromEdge`, `SpinInFromNothing` and `ShrinkToCenter`. A `Transform` to an explicit target mobject already
  uses that mobject as it is when the play() starts. A custom `Animation`
  subclass that copies state in its constructor keeps what it copied; build it
  after `await scene.waitUntilMarker(...)` if the mobject changes during the
  hold.
- Anchors keep the output on the clock's frame grid: the hold before an
  anchored play() (and a `waitUntilMarker()`) ends at frame `round(t * fps)`
  for the marker's time `t`, and so does a play() with `until`, so frames don't
  drift from the music however many anchors a scene has. A hold shorter than
  half a frame moves the clock without drawing a frame.
- A play() without `at`/`offset`/`until` ends on the same grid (below).

### Keeping the video on the clock (`frameRounding`)

Sounds, voiceovers and markers are placed at `scene.time`, in seconds. A video
has whole frames, so every play() and wait() has to be rounded to some. There
are two ways, set by the Scene option `frameRounding`:

- `"grid"` (the default): each one ends at frame `round(t * fps)` for the scene
  time `t` it ends at, as anchored plays do. The video is never more than half a
  frame away from `scene.time`.
- `"segment"`: each play() or wait() rounds its own length, to at least one
  frame, as every version up to 0.28 did. A 0.37 s animation at 15 fps is 6
  frames, which is 0.4 s of video; after a hundred of them the picture is 3 s
  behind the sound.

```ts
class AsBefore extends Scene {
  constructor(config = {}) { super({ frameRounding: "segment", ...config }); }
}
```

For a whole project, set the config key `frame_rounding` in
`manim.config.json` (see [cli.md](cli.md)); a scene's own option wins.

With `"grid"`:

- Lengths that are whole frames give exactly the same video as with
  `"segment"`, and reuse the same cached partial movies.
- Other segments can get one frame more or less than the same segment elsewhere
  in the scene. Each frame count has its own cache entry.
- A segment too short to reach the next frame draws none. Its animation still
  ends in its final state, updaters and background tasks get the time, and the
  clock moves on. (A `wait()` with a `stopCondition` always draws at least one.)
- `wait(0)` draws no frame, and frames you draw yourself with `scene.emitFrame()`
  without moving `scene.time` count: the next segment draws that many fewer.
- A drawn frame's state is a function of the clock, so a source sampled at
  `scene.time` gives the same value for the same time after a seek, backwards,
  or in a second pass.

## Function tracks

A track is either keyframes or a function of time. `functionTrack()` sets a
channel from `fn(t)` on every frame (seek-safe, unlike accumulating updaters):

```ts
this.functionTrack(dot, "y", (t) => Math.sin(t * Math.PI), { ref: { module: "./motion.ts", export: "bob" } });
```

Built-in channels: `position`, `x`, `y`, `opacity`, `fillOpacity`,
`strokeOpacity`, `width`, `height`, `color`; pass `apply` for anything else.
With a `ref` the timeline records it as a `function` track (plus samples);
without one it is baked to keyframes. `bakeKeyframes(fn, start, end, fps)` does
the same for any stateful simulation you can sample.

## The timeline document

```ts
await render(MyScene, { output: "out.mp4", timeline: true });   // also writes out.timeline.json
await renderTimeline(MyScene, { output: "out.mp4" });           // only out.timeline.json, no video
```

CLI: `ecmanim render scene.ts --timeline` (also with `-n` and `--workers`). The document is validated before it
is written. It holds the markers, the play()/wait() segments, and one layer per
top-level mobject (bottom to top) with keyframe tracks for `position`, `width`,
`height`, `opacity`, `fillColor`, `strokeColor`, `fillOpacity`,
`strokeOpacity`, `strokeWidth`, `strokeEnd`, and `sourceTime` for media.

Tracks are fitted from what was actually drawn each frame: a segment whose
values follow one of its animations' rate functions becomes two keys with that
`ease` (e.g. `smooth`); anything else (updaters, mixed motion) is simplified to
the fewest keys that reproduce every frame within tolerance. A value that
changes between segments (set directly, or reset by an animation's begin()) is
written as two keys with the same `t`: the first is the value at `t`, the
second the value right after it. `trackValueAt()` evaluates a track;
`recordTimeline(scene)` records a scene you run yourself; pass
`{ omitSkippedFrames: true }` to leave out segments a backend skipped.

The schema (JSON Schema draft 2020-12, version 0.1.0) lives in
[`packages/timeline-schema`](../packages/timeline-schema/), a separate package
with a zero-dependency validator and a `timeline-validate` CLI. ecmanim bundles
a copy (`TIMELINE_JSON_SCHEMA`, `validateTimeline()`), kept identical by a test;
`ecmanim validate-timeline file.json` checks files without the separate package.

## Media layers (generated images and clips)

```ts
import { loadMedia } from "@johnhenry/ecmanim/node";

const clip = await loadMedia("assets/storm.mp4", {
  at: "section:chorus", height: 8, fps: 30,
  in: 1.5, rate: 1, loop: false,               // source in-point, speed, looping
  provenance: { generator: "video-api", model: "m-2", prompt: "storm over a city", seed: 42, licence: "owned" },
});
this.add(clip);
```

A `MediaLayer` shows source time `in + (t - start) * rate` at scene time `t`,
so its frame never depends on earlier frames (seeking matches playback). Before
`at` it is not drawn; past `out` it holds the last frame (`afterEnd: "hide"` to
remove it); `until` ends it. `loadMedia()` hashes the file (sha256) and the
timeline records it as a `media` layer with `source` (uri, hash, kind, in/out,
rate, loop, start marker, provenance) and a `sourceTime` track. In the browser,
pass any `VideoFrameProvider` (see [video.md](video.md)) or a drawable image to
`new MediaLayer(...)`.

## Under these functions

- A marker id is `namespace:name`, such as `beat:12`. `isMarkerId(value)` checks that with `MARKER_ID_PATTERN`.
  `MARKER_NAMESPACES` lists the usual namespaces: beat, bar, section, word and cue. Others are allowed.
- `markersFromSidecar(json)` reads a marker file, or a list, into markers. `MarkerTable` is what `scene.markers` is made
  of: `add(id, t)`, `addAll(list)`, `has(id)`, `get(id)`, `list()`, `time(id)` and `resolve(ref)`.
- `TimelineRecorder` writes the document while a scene runs: `new TimelineRecorder(scene)`, and
  `build()` after the run. `renderTimeline()` does this for you.
- `assertValidTimeline(doc)` throws with a list of what is wrong in a document: the first 20 faults, and how many more there are.
  `TIMELINE_SCHEMA_VERSION` is the version of the format that this release writes, and
  `timelineVersionSatisfies(version)` says whether it can read another one.

## Limits

- Seeking still runs `construct()` once (ecmanim can't enter imperative scene
  code mid-way); `createFrameSeeker()` keeps a copy of every frame's mobjects in
  memory. Use `keep` to limit which frames are kept.
- Seeking runs `construct()` again, so a seeked frame matches a `render()` only
  when construct() draws the same thing every time it runs. Seeded generators
  (`useRandom()`, `mulberry32()`) repeat on every run, even when they are
  created once at module level, and `loadMermaid()` labels gitGraph commits
  without an id the same way on every load. `Math.random()`, `Date.now()`, or
  anything else outside ecmanim that changes between runs can't be replayed:
  a scene that draws with them gives different frames when seeked. Seed the
  randomness instead: `useRandom(seed)`, or a `seed` for the scene, which
  `random()`, `randomColor()`, `randomBrightColor()` and `Mobject.shuffle()`
  follow. Without a seed these are different each time.
- Several seeks of the same scene at once (`Promise.all` over
  `renderFrameAt()` calls) each keep their own place in a shared seeded
  generator under Node, Deno and Bun. In a browser, runs of construct() that
  overlap in time share it, so run them one after another there.
- `renderFrameAt()` with a time past the end of the scene runs construct() a
  second time and copies every frame on that pass (slow on long scenes); clamp
  `t` to the scene's duration when you know it.
- The timeline describes layers by their transforms, colour, opacity and stroke
  reveal. Shape changes (a Transform morph's points) and 3D camera motion are
  not recorded as tracks yet.
- `render({ timeline })` is opt-in. With an animation range
  (`fromAnimationNumber` / `uptoAnimationNumber`, CLI `-n`) the timeline holds
  only the segments in the range and the frames the video holds; times stay
  on the scene clock, so `firstFrameTime` is the time of the range's first
  frame. A scene that draws frames before its first play() (an explicit
  `emitFrame()`) and is rendered from a later segment has a jump in time after
  those frames, which `firstFrameTime + i / fps` doesn't describe.
- `renderParallel({ timeline })` and CLI `--workers` with `--timeline` record
  the timeline with one extra run of construct() in the main thread, without
  drawing (`renderTimeline()`); it is the same document a sequential render
  writes, for the same reason the workers need: construct() must draw the
  same thing every time it runs.
- A play() with `runTime: 0` draws a frame at the same clock time as the frame
  before it; a timeline track (or a seek) at that time gives the later one.
- `MediaLayer` checks its settings when it is created: `rate` must be above 0,
  `out` can't be before `in`, `at + offset` can't be before 0, and a provenance
  `seed` is an integer or a string. `functionTrack()` channel names start with a
  letter or `_` and use letters, digits, `_`, `.` and `-`.
- Video media is decoded into memory up front (as with `loadVideo()`): bound it
  with `fps` and `scale`.
