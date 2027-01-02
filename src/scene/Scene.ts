// The Scene orchestrates mobjects and animations and emits frames at a fixed
// fps. It is backend-agnostic: a backend sets `frameHandler` (called with the
// list of top-level mobjects once per frame) and awaits `render()`.

import { numberArg } from "../core/number_arg.ts";
import { backgroundText } from "../core/background.ts";
import type { Color } from "../core/color.ts";
import type { ColorLike } from "../core/types.ts";
import type { Caption } from "../captions/captions.ts";
import { Fingerprinter, fnv1a, foreignOwner, foreignSource } from "./fingerprint.ts";
import { Mobject, Group, afterPlacementClock } from "../mobject/Mobject.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import { TransformMatchingAuto } from "../animation/auto_matching.ts";
import type { AutoMatchingConfig } from "../animation/auto_matching.ts";
import { PlayableKeyframeTrack } from "../reactive/keyframes.ts";
import type { Keyframe, KeyframeTrackOptions } from "../animation/keyframe_track.ts";
import { MarkerTable } from "../timeline/markers.ts";
import { retargetAfterHold } from "../animation/retarget.ts";
import { inSceneRun } from "../core/noise.ts";
import { checkSeed, startRandom, startRandomOfFields } from "../core/random.ts";
import { mediaClock } from "../timeline/media_clock.ts";
import type { Marker, MarkerSidecar, TimeRef } from "../timeline/markers.ts";
import { work } from "../core/work.ts";
import { running } from "../animation/rate_functions.ts";
import { warnOnce } from "../core/warn_once.ts";
import { logMessage } from "../core/log.ts";
import type { LogLevel } from "../core/log.ts";
import { familyWithPoints } from "../animation/Animation.ts";
import { addAnimated, bringTo, comeIn, comeInAll, enterScene, hiddenText, leaveScene, noted, noteList, putInPlace, restOf, setList, shown, shownFamily, together, withdraw } from "../animation/hand_over.ts";
import { SceneState, mobjectsOf } from "./scene_state.ts";
import { dropHidden } from "../core/drawn_parts.ts";
import { config as manimConfig } from "../_config.ts";

/** play() was given a lagRatio that `a` does not use, although its mobject has several parts to spread over. */
function warnIfNotStaggered(a: any): void {
  if (!(a.lagRatio > 0) || Array.isArray(a.animations) || a.usesSubmobjectStagger?.() !== false) return;
  if (typeof a.mobject?.getFamily !== "function" || familyWithPoints(a.mobject).length < 2) return;
  const name = a.constructor?.name || "this animation";
  warnOnce(`lagRatio ${name}`, `play(): ${name} does not use lagRatio, so the submobjects move together.`);
}

/** A frame callback invoked once per frame with the top-level mobjects. */
export type FrameHandler = ((mobjects: Mobject[], frameCount: number, time: number) => void | Promise<void>) & {
  /** Optional backend fast path for subsequent frames of a static wait.
   * Called INSTEAD of the ordinary callback, once per frame with the same
   * clock semantics. The first frame of every wait uses the ordinary callback.
   * Leave unset when a callback itself changes scene state. */
  repeat?: (mobjects: Mobject[], frameCount: number, time: number) => void | Promise<void>;
};

/** A scheduled audio clip. */
export interface SceneSound {
  file: string;
  time: number;
  gain: number;
}

/** Section types, mirroring manim's `PresentationSectionType`. */
export const SectionType = {
  NORMAL: "section.normal",
  SKIP: "section.skip",
  LOOP: "section.loop",
  COMPLETE_LOOP: "section.complete_loop",
} as const;

/**
 * A section boundary, recorded by `nextSection()`. `startFrame` is the frame
 * count at the moment the section began; the backend fills `endFrame` when the
 * next section starts (or at end of render).
 */
export interface SceneSection {
  name: string;
  type: string;
  skipAnimations: boolean;
  startFrame: number;
  endFrame: number;
  id: number;
  /** Presenter-mode speaker notes for this section, if given to nextSection(). */
  notes?: string;
}

/** A descriptor recorded for each play() call, used for content-addressed caching. */
export interface PlayRecord {
  index: number;       // 0-based play() ordinal
  kind: string;        // "play" | "wait"
  hash: string;        // content hash of the animation descriptors
  startFrame: number;  // frame count when this segment began
  endFrame: number;    // frame count when this segment ended
  /** True for a segment that must be rendered every time (a `wait()` with a stop condition, or frames that depend on code the key cannot read): never reuse a cached partial for it. */
  uncached?: boolean;
}

/** Options of {@link Scene.wait}. */
export interface WaitOptions {
  /** Seconds to hold (the maximum, when `stopCondition` is given). Only read in the `wait({ ... })` form. Default 1. */
  duration?: number;
  /** Checked after each frame: the hold ends once it returns true. The hold is then not cached. */
  stopCondition?: () => boolean;
  /** true: hold the picture without running updaters or background tasks. Ignored with `stopCondition`. */
  frozenFrame?: boolean;
}

/**
 * How play()/wait() turn a length in seconds into a number of frames.
 *
 * - `"grid"` (the default): every segment ends on frame `round(t * fps)` for
 *   the scene time `t` it ends at, so the video never is more than half a
 *   frame away from `scene.time`, where sounds and voiceovers are placed. A
 *   segment too short to reach the next frame draws none.
 * - `"segment"`: every segment rounds its own length (at least one frame), so
 *   the rounding errors of a scene add up and the video drifts from
 *   `scene.time`.
 */
export type FrameRounding = "segment" | "grid";

/** Configuration accepted by the Scene constructor. */
export interface SceneConfig {
  fps?: number;
  /** See {@link FrameRounding}. Default: the config key `frame_rounding`, else `"grid"`. */
  frameRounding?: FrameRounding;
  /** Seed of the random numbers of this scene, see `random()`. Default: the config key `seed`, else none. */
  seed?: number | null;
  camera?: Camera | null;
  frameHandler?: FrameHandler;
  /** Schema-validated scene params (Remotion-style) — see scene_params.ts. */
  params?: Record<string, any>;
  /** Named time-event durations for waitUntil() (Motion Canvas's editor-
   *  draggable time events, expressed as config): `{ intro: 2.5 }` makes
   *  `waitUntil("intro")` hold 2.5s regardless of its inline fallback. */
  timeEvents?: Record<string, number>;
  /** Timing markers (beat:N, bar:N, section:name, word:N, cue:name) that
   *  play()'s `at` / `until` can anchor to: a list or a sidecar object. */
  markers?: Marker[] | MarkerSidecar;
  [key: string]: any;
}

/** A pure function of scene time driving one channel of a mobject (see Scene.functionTrack). */
export interface FunctionTrack {
  target: Mobject;
  channel: string;
  fn: (t: number) => any;
  /** Where the function lives, so a timeline can point back at the code. */
  ref?: { module: string; export: string };
  apply: (target: Mobject, value: any) => void;
}

/** Options for Scene.functionTrack(). */
export interface FunctionTrackOptions {
  /** Module path + export name of `fn`, recorded in timeline.json. */
  ref?: { module: string; export: string };
  /** How to apply a value (default: a built-in applier for the channel, else a property set). */
  apply?: (target: Mobject, value: any) => void;
}

// Built-in channel appliers for function tracks.
const FUNCTION_TRACK_APPLIERS: Record<string, (m: any, v: any) => void> = {
  position: (m, v) => m.moveTo(v),
  x: (m, v) => m.setX ? m.setX(v) : m.moveTo([v, m.getCenter()[1], m.getCenter()[2]]),
  y: (m, v) => m.setY ? m.setY(v) : m.moveTo([m.getCenter()[0], v, m.getCenter()[2]]),
  opacity: (m, v) => m.setOpacity ? m.setOpacity(v) : (m.opacity = v),
  fillOpacity: (m, v) => m.setFill ? m.setFill(null, v) : (m.fillOpacity = v),
  strokeOpacity: (m, v) => m.setStroke ? m.setStroke(null, null, v) : (m.strokeOpacity = v),
  width: (m, v) => m.setWidth ? m.setWidth(v) : undefined,
  height: (m, v) => m.setHeight ? m.setHeight(v) : undefined,
  color: (m, v) => m.setColor(v),
};

// The `apply` functions given to functionTrack(): what they do cannot be read.
const customAppliers = new WeakSet<object>();

/** Handle to a background task started with Scene.spawn(). */
export interface TaskHandle {
  /** Stop the task where it is (its current animation is left mid-state).
   *  Calls the generator's `return()` once, so its `finally` blocks run; an
   *  error thrown there propagates from cancel() (or from the frame loop when
   *  another task or an updater cancelled it). A no-op once the task is done. */
  cancel(): void;
  /** Emit frames (holding the scene) until the task runs to completion.
   *  Resolves immediately if the task is already done or canceled. */
  join(): Promise<void>;
  /** True once the task's generator is exhausted or cancel() was called. */
  readonly done: boolean;
}

/** What a {@link SceneObserver} is told when a play()/wait() segment starts. */
export interface SceneSegmentStart {
  /** 0-based segment ordinal (same numbering as PlayRecord.index). */
  index: number;
  kind: "play" | "wait";
  /** Frame count when the segment began (its first frame's index). */
  startFrame: number;
  /** Scene clock time when the segment began, in seconds. */
  time: number;
  /** Segment length in seconds (max runTime for a play, duration for a wait). */
  runTime: number;
  /** Its number of frames. A wait() with a stop condition can end before the last one. */
  frames: number;
  /** The animations of a play() segment (empty for a wait). */
  animations: any[];
  /** The trailing play() config object, if one was passed ({} otherwise). */
  config: Record<string, any>;
  /** True when a backend asked for the segment's frames to be skipped. */
  skipped: boolean;
}

/** What a {@link SceneObserver} is told once per frame. */
export interface SceneFrameInfo {
  /** Index of the frame being produced (Scene.frameCount before increment). */
  frame: number;
  /** Scene clock time this frame shows, in seconds. */
  time: number;
  /** The scene's top-level mobjects (live objects: copy if you keep them). */
  mobjects: Mobject[];
  /** True when the frame is counted but not drawn (a skipped segment). */
  skipped: boolean;
}

/**
 * An input event delivered to `scene.on()` listeners. `type` uses the DOM
 * names (`pointerdown`, `pointermove`, `pointerup`, `wheel`, `keydown`,
 * `keyup`); any other string works for events of your own. The fields that
 * apply to an event are set by whoever emits it.
 */
export interface SceneEvent {
  type: string;
  /** Scene time in seconds when the event was delivered. */
  time: number;
  /** The scene the event was emitted on. */
  scene: Scene;
  /** Pointer position in scene coordinates, or null where the camera has no inverse. */
  point?: number[] | null;
  /** Pointer position in canvas pixels. */
  pixel?: [number, number];
  button?: number;
  buttons?: number;
  deltaX?: number;
  deltaY?: number;
  key?: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  /** The DOM event this came from, when there is one. */
  originalEvent?: unknown;
  [key: string]: unknown;
}

export type SceneEventType =
  | "pointerdown" | "pointermove" | "pointerup" | "wheel" | "keydown" | "keyup"
  | (string & {});

export type SceneEventHandler = (event: SceneEvent) => void;

/**
 * A listener on the scene clock, attached with Scene.observe(). Used by seek
 * recording (src/scene/seek.ts) and the timeline recorder
 * (src/timeline/recorder.ts). Observers are read-only, with ONE documented
 * exception: the placement stage. An observer may write geometry only when it
 * runs in that stage, that is, when it sets a negative `priority` and
 * `editsGeometry: true` (what `attachPlacementHook` does). The frame is then
 * evaluated in this order: updaters, camera effects, function tracks,
 * placement-stage observers (priority < 0), `stage: "after-placement"`
 * updaters, then every other observer (recorders, inspectors) and drawing.
 */
export interface SceneObserver {
  /**
   * Order among observers for the per-frame hook: lower runs first, ties keep
   * attach order. Default 0. Negative priorities form the placement stage
   * (see the interface comment): they run before the `after-placement`
   * updaters and before every observer with priority >= 0, so recorders
   * attached earlier still see their result.
   */
  priority?: number;
  /** True for a placement-stage observer that writes geometry. Such an observer defeats the repeated-hold-frame shortcut. */
  editsGeometry?: boolean;
  /**
   * Contribution to the partial-movie segment hash: anything that changes what
   * this observer writes (solver identity, options, state) must change this
   * string, or a cached segment can replay stale frames. Observers that write
   * nothing return nothing.
   */
  fingerprint?(): string;
  /**
   * Called once after a play() segment's animations have finished (their final
   * state assigned), before the next segment. A placement-stage observer
   * re-places here, so the state the scene is left in between play() calls is
   * the placed state, not the raw animation end state.
   */
  settled?(info: SceneFrameInfo): void;
  segmentStart?(info: SceneSegmentStart): void;
  frame?(info: SceneFrameInfo): void;
  segmentEnd?(record: PlayRecord): void;
  /** A `moveCamera()` starts. It is no segment: `index` counts the camera moves of the scene, from 0. */
  moveStart?(info: SceneMoveStart): void;
  /** The last frame of a `moveCamera()` was made. */
  moveEnd?(info: { index: number; startFrame: number; endFrame: number }): void;
}

/** What a {@link SceneObserver} is told when a `moveCamera()` starts: see {@link SceneSegmentStart}. */
export type SceneMoveStart = Omit<SceneSegmentStart, "kind" | "config">;

// Internal background-task record: an iterator of animation steps advanced
// dt-by-dt from the play()/wait() frame loops.
interface BackgroundTask {
  iterator: Iterator<any>;
  current: { anim?: any; runTime: number; elapsed: number } | null;
  done: boolean;
  onDone: Array<() => void>;
  /** True while iterator.next() is executing (return() would throw then). */
  stepping: boolean;
  /** Cancelled mid-step: return() is deferred until next() comes back. */
  returnPending: boolean;
}

// Anchors closer than this to the clock count as "now" (float noise from
// summing per-frame dt, never a whole frame).
const ANCHOR_TOLERANCE = 1e-6;

export class Scene {
  mobjects: Mobject[];
  fps: number;
  camera: Camera | null;
  /** Schema-validated params this render was invoked with (default {}).
   *  Scene subclasses read them in construct() via `this.params`; bare
   *  construct functions receive them as a 2nd argument instead. */
  params: Record<string, any>;
  frameHandler: FrameHandler;
  time: number;
  frameCount: number;
  /** How play()/wait() lengths become frame counts; see {@link FrameRounding}. Set it before the first play(). */
  frameRounding: FrameRounding;
  /** Seed of the random numbers in `construct()` (manim's `random_seed`), or null. */
  randomSeed: number | null;
  sounds: SceneSound[];
  /** waitUntil() duration overrides by event name (see SceneConfig.timeEvents). */
  timeEvents: Record<string, number>;
  /** Chronological record of waitUntil() events: name + the scene time at
   *  which each STARTED (tooling / assertions can read the timeline back). */
  timeEventRecords: Array<{ name: string; time: number; duration: number }>;
  private _tasks: BackgroundTask[] = [];
  private _observers: SceneObserver[] = [];
  private _listeners: Map<string, SceneEventHandler[]> = new Map();
  /**
   * Whether `_emit()` delivers events to `on()` listeners. True by default.
   * The browser recorders (`record`, `recordVideo`, `recordMp4`, ...) set it
   * to false unless called with `liveInput: true`, so a recording does not
   * depend on what the user happened to press while it ran.
   */
  acceptsEvents = true;
  /** Timing markers that play()'s `at` / `until` anchor to. */
  markers: MarkerTable = new MarkerTable();
  /** Function-of-time tracks registered with functionTrack(), applied every frame. */
  functionTracks: FunctionTrack[] = [];
  /** Property-keyframe tracks created via track() (mirrors sounds/sections). */
  keyframeTracks: PlayableKeyframeTrack<any>[];

  // --- Sections (manim's next_section) ---
  sections: SceneSection[];
  private _sectionId: number;

  // --- Per-play tracking (for caching + from/upto animation ranges) ---
  playCount: number;                 // number of play() calls seen so far
  playRecords: PlayRecord[];         // one record per play()/wait segment
  /**
   * Optional hook invoked by a backend at the start of each play()/wait segment,
   * BEFORE any frames are emitted. It receives a descriptor and returns
   * per-segment directives:
   *   { skip: true }  — don't render this segment's frames (still advance time)
   * Used by node.ts for caching and from/upto animation ranges.
   * `rec.uncached` is true for a segment whose frames must not come from a
   * cache (a `wait()` with a stop condition, or one that runs code the key
   * cannot read, see docs/cli.md); skipping it for another reason
   * (a frame range, another worker's segment) is still fine.
   */
  onSegment?: (rec: { index: number; kind: string; hash: string; startFrame: number; uncached?: boolean }) => { skip?: boolean } | undefined;

  /**
   * Optional observability hook. When set, the Scene emits lightweight,
   * structured log events at interesting moments (play/wait start, section
   * boundaries). DEFAULT-OFF: if unset, `log()` is a no-op and there is no
   * behavior change. Useful for embedding the engine in a playground/UI or for
   * tracing what a construct() is doing without touching stdout.
   */
  onLog?: (level: string, msg: string, data?: any) => void;

  constructor(config: SceneConfig = {}) {
    this.mobjects = [];
    this.fps = config.fps ?? 30;
    this.camera = config.camera ?? null;
    this.params = config.params ?? {};
    this.frameHandler = config.frameHandler ?? (async () => {});
    this.time = 0;
    this.frameCount = 0;
    this.frameRounding = config.frameRounding ?? manimConfig.frame_rounding ?? "grid";
    if (this.frameRounding !== "segment" && this.frameRounding !== "grid") {
      throw new Error(`Scene: frameRounding must be "segment" or "grid" (got ${JSON.stringify(this.frameRounding)})`);
    }
    this.randomSeed = checkSeed(config.seed, "Scene: seed") ?? checkSeed(manimConfig.seed, "config: seed");
    startRandomOfFields(this.randomSeed);
    this.sounds = [];
    this.timeEvents = config.timeEvents ?? {};
    this.timeEventRecords = [];
    this.keyframeTracks = [];
    this.sections = [];
    this._sectionId = 0;
    this.playCount = 0;
    this.playRecords = [];
    if (config.markers) this.markers.addAll(config.markers);
  }

  /** Add (or move) a timing marker, e.g. `addMarker("cue:door", 3.2)`. */
  addMarker(id: string, t: number, label?: string): this {
    this.markers.add(id, t, label);
    return this;
  }

  /** Add timing markers from a list or a sidecar (`{ beats, bars, sections, words, cues, markers }`). */
  addMarkers(input: Marker[] | MarkerSidecar): this {
    this.markers.addAll(input);
    return this;
  }

  /** Seconds of marker `id`; throws for an unknown id. */
  markerTime(id: string): number {
    return this.markers.time(id);
  }

  /** Resolve seconds, a marker id, or `{ marker, offset }` to seconds of scene clock. */
  resolveTime(ref: TimeRef, offset = 0): number {
    return this.markers.resolve(ref) + offset;
  }

  /**
   * Hold the scene until a marker (or an absolute time), plus `offset`
   * seconds. A no-op when the clock is already there; throws when the clock
   * has already passed it, so a late anchor is never silently ignored.
   */
  async waitUntilMarker(at: TimeRef, offset = 0): Promise<this> {
    const target = this.resolveTime(at, offset);
    const gap = target - this.time;
    if (gap < -ANCHOR_TOLERANCE) {
      throw new Error(`waitUntilMarker(${JSON.stringify(at)}): the scene clock is already at ${this.time.toFixed(4)}s, past ${target.toFixed(4)}s`);
    }
    if (gap > ANCHOR_TOLERANCE) await this._holdTo(target);
    return this;
  }

  // Frame count for the next play()/wait(), set by marker anchors so the
  // segment ends on the absolute frame grid (frame round(t * fps) for clock
  // time t) instead of rounding its own length: per-segment rounding would
  // let output frames drift from the clock (and the music) anchor by anchor.
  private _anchorFrames: number | null = null;
  private _frameDt = 0;

  /**
   * Frames for the segment about to start, `duration` seconds long: the anchor
   * count if one is set, else by {@link Scene.frameRounding}. 0 is possible in
   * `"grid"` mode only: the segment then moves the clock without a frame.
   * @internal
   */
  protected _segmentFrames(duration: number, atLeast = 0): number {
    const anchored = this._anchorFrames;
    this._anchorFrames = null;
    // A wait with a stop condition steps through its frames, as the condition is looked at after each one.
    if (this._skipping) return atLeast && Math.max(atLeast, Math.round(duration * this.fps));
    if (anchored != null) return anchored;
    if (this.frameRounding !== "grid") return Math.max(1, Math.round(duration * this.fps));
    return Math.max(atLeast, Math.round((this.time + duration) * this.fps) - this.frameCount);
  }

  // A segment whose frame count is not its own rounded length holds other
  // frames than the same animation elsewhere, so it needs its own cache key.
  // One without frames gets a key nothing else has: a frame drawn by hand right
  // after it is stored under that key.
  private _frameSalt(hash: string, duration: number, nFrames: number, index: number): string {
    if (nFrames === Math.max(1, Math.round(duration * this.fps))) return hash;
    return fnv1a(`${hash}|frames:${nFrames || `0#${index}`}`);
  }

  // Hold until clock time `target` (> now), ending on the frame grid.
  private async _holdTo(target: number): Promise<void> {
    const gap = target - this.time;
    const frames = Math.round(target * this.fps) - this.frameCount;
    if (frames >= 1) {
      this._anchorFrames = frames;
      await this.wait(gap);
      return;
    }
    // Less than half a frame to go (or the output is already ahead of the
    // clock): move the clock without drawing a frame.
    this.updateMobjects(gap);
    this._tickTasks(gap);
    this._updateSelf(gap);
    this.time += gap;
  }

  /**
   * Drive one channel of `target` from a pure function of scene time,
   * evaluated every frame from the absolute clock (so it is seek-safe and is
   * recorded in timeline.json as a function track). Built-in channels:
   * position, x, y, opacity, fillOpacity, strokeOpacity, width, height,
   * color; any other name sets that property unless `apply` is given.
   * Returns a function that removes the track.
   *
   * ```ts
   * scene.functionTrack(dot, "y", (t) => Math.sin(t * Math.PI), { ref: { module: "./motion.ts", export: "bob" } });
   * ```
   */
  functionTrack(target: Mobject, channel: string, fn: (t: number) => any, options: FunctionTrackOptions = {}): () => void {
    // The channel names a track in timeline.json, so it follows the schema's track-name rule.
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(channel)) {
      throw new Error(`functionTrack(): channel ${JSON.stringify(channel)} must start with a letter or _ and use only letters, digits, _ . -`);
    }
    const apply = options.apply ?? FUNCTION_TRACK_APPLIERS[channel] ?? ((m: any, v: any) => { m[channel] = v; });
    const track: FunctionTrack = { target, channel, fn, apply, ...(options.ref ? { ref: options.ref } : {}) };
    if (options.apply) customAppliers.add(options.apply);
    this.functionTracks.push(track);
    apply(target, fn(this.time));
    return () => {
      const i = this.functionTracks.indexOf(track);
      if (i >= 0) this.functionTracks.splice(i, 1);
    };
  }

  /**
   * Attach an observer to the scene clock (read-only, except a placement-stage
   * observer: see {@link SceneObserver}): it is told when each
   * play()/wait() segment starts and ends, and once per frame (drawn or
   * skipped) just before the frame is handed to the backend. Returns a
   * function that detaches it. With no observer attached the frame loop is
   * unchanged.
   */
  observe(observer: SceneObserver): () => void {
    // Stable insert by priority (default 0): with no priorities this is a push.
    const pr = observer.priority ?? 0;
    let at = this._observers.length;
    while (at > 0 && (this._observers[at - 1].priority ?? 0) > pr) at--;
    this._observers.splice(at, 0, observer);
    return () => {
      const i = this._observers.indexOf(observer);
      if (i >= 0) this._observers.splice(i, 1);
    };
  }

  // Per-frame clock hook: runs right before a frame is drawn (from emitFrame)
  // or counted (skipped segments). A no-op unless something is attached.
  // Order: function tracks, placement-stage observers (priority < 0),
  // `after-placement` updaters, then the remaining observers.
  protected _clockTick(skipped: boolean): void {
    if (mediaClock.count > 0) this._driveMediaLayers(this.mobjects);
    if (this.functionTracks.length > 0) {
      for (const ft of this.functionTracks) ft.apply(ft.target, ft.fn(this.time));
    }
    if (this._observers.length === 0 && afterPlacementClock.count === 0) return;
    // A skipped frame is not drawn, so emitFrame never set the camera effects
    // for it; a placement hook measures through the camera, so do it here.
    if (skipped && this._observers.length > 0) this.camera?.setEffectTime?.(this.time);
    const info: SceneFrameInfo = { frame: this.frameCount, time: this.time, mobjects: this.mobjects, skipped };
    this._runObservers(info, (o) => o.frame?.(info), this._frameDt);
  }

  // Run `call` on every observer in priority order, with the `after-placement`
  // updaters between the negative-priority (placement) observers and the rest.
  private _runObservers(info: SceneFrameInfo, call: (o: SceneObserver) => void, dt: number): void {
    const list = this._observers.slice();
    let i = 0;
    for (; i < list.length && (list[i].priority ?? 0) < 0; i++) call(list[i]);
    if (afterPlacementClock.count > 0) for (const m of this.mobjects) m.updateAfterPlacement(dt);
    for (; i < list.length; i++) call(list[i]);
    void info;
  }

  // After a play() segment's animations finish: let placement-stage observers
  // re-place, and refresh `after-placement` updaters, so the scene is not left
  // in the raw animation end state between segments.
  private _settle(): void {
    if (this._observers.length === 0 && afterPlacementClock.count === 0) return;
    const info: SceneFrameInfo = { frame: this.frameCount, time: this.time, mobjects: this.mobjects, skipped: false };
    this._runObservers(info, (o) => o.settled?.(info), 0);
  }

  // Clock-driven layers (MediaLayer) show the frame for the scene time.
  private _driveMediaLayers(mobjects: Mobject[]): void {
    for (const m of mobjects) {
      if ((m as any)._isMediaLayer) (m as any).setSceneTime(this.time, this);
      if (m.submobjects.length) this._driveMediaLayers(m.submobjects);
    }
  }

  // Segment-hash salt for what the scene clock drives (media layers, function
  // tracks) over [time, time + duration]: none of it shows in mobject state at
  // the segment start, so without this the partial-movie cache could replay a
  // hold over a different part of a clip. "" (no change to the hash) when the
  // scene has neither.
  private _clockFingerprint(duration: number, nFrames: number, print: Fingerprinter): string {
    const parts: string[] = [];
    if (mediaClock.count > 0) {
      const visit = (ms: Mobject[]) => {
        for (const m of ms as any[]) {
          if (m._isMediaLayer) {
            if (m.provider && !m.source?.hash) print.cannotRead("a media layer without source.hash");
            const untilT = m.until == null ? null : typeof m.until === "number" ? m.until : this.resolveTime(m.until);
            parts.push(`media:${JSON.stringify(m.source)}:${m.in}:${m.out}:${m.rate}:${m.loop}:${m.afterEnd}:${m.startTime(this)}:${untilT}`);
          }
          if (m.submobjects?.length) visit(m.submobjects);
        }
      };
      visit(this.mobjects);
    }
    // Observers that write geometry (a placement hook) are part of what the
    // frames depend on: their fingerprint salts the hash.
    for (const o of this._observers) {
      const f = o.fingerprint?.();
      if (f) parts.push(`observer:${f}`);
      else if (o.editsGeometry) print.cannotRead("an observer that edits geometry without a fingerprint()");
    }
    for (const ft of this.functionTracks) {
      if (customAppliers.has(ft.apply)) print.cannotRead(`the apply() of function track "${ft.channel}"`);
      const vals: string[] = [];
      for (let i = 0; i <= Math.max(4, nFrames); i++) {
        const v = ft.fn(this.time + (duration * i) / Math.max(4, nFrames));
        vals.push(typeof v?.toHex === "function" ? v.toHex() : JSON.stringify(v));
      }
      parts.push(`fn:${ft.channel}:${print.mobject(ft.target)}:${vals.join(";")}`);
    }
    return parts.length ? `clock:${this.time}:${duration}:${parts.join("|")}` : "";
  }

  private _notifySegmentStart(info: SceneSegmentStart): void {
    if (this._observers.length === 0) return;
    for (const o of this._observers.slice()) o.segmentStart?.(info);
  }

  private _moves = 0;
  /** @internal Tells the observers of a moveCamera(). Call the answer after its last frame. */
  _notifyMove(info: Omit<SceneMoveStart, "index" | "startFrame" | "time">): () => void {
    const index = this._moves++, startFrame = this.frameCount;
    for (const o of this._observers.slice()) o.moveStart?.({ ...info, index, startFrame, time: this.time });
    return () => { for (const o of this._observers.slice()) o.moveEnd?.({ index, startFrame, endFrame: this.frameCount }); };
  }

  private _notifySegmentEnd(record: PlayRecord): void {
    if (this._observers.length === 0) return;
    for (const o of this._observers.slice()) o.segmentEnd?.(record);
  }

  /**
   * Listen for an input event on this scene: `pointerdown`, `pointermove`,
   * `pointerup`, `wheel`, `keydown`, `keyup`, or a name of your own. Returns
   * a function that removes the listener. Listeners run in the order they
   * were added. Nothing emits these events in a Node render, so a listener
   * there is never called and the render is unaffected.
   */
  on(type: SceneEventType, handler: SceneEventHandler): () => void {
    if (typeof handler !== "function") throw new TypeError("scene.on(type, handler): handler must be a function");
    const list = this._listeners.get(type);
    if (list) list.push(handler);
    else this._listeners.set(type, [handler]);
    return () => { this.off(type, handler); };
  }

  /**
   * Remove a listener added with `on()`. Without `handler`, removes every
   * listener of `type`. Removing one that is not there does nothing.
   */
  off(type: SceneEventType, handler?: SceneEventHandler): this {
    const list = this._listeners.get(type);
    if (!list) return this;
    if (handler === undefined) {
      this._listeners.delete(type);
      return this;
    }
    const i = list.indexOf(handler);
    if (i >= 0) {
      // Replace, not splice: an emit in progress keeps iterating its own copy.
      const next = list.slice(0, i).concat(list.slice(i + 1));
      if (next.length) this._listeners.set(type, next);
      else this._listeners.delete(type);
    }
    return this;
  }

  /** How many listeners `type` has. */
  listenerCount(type: SceneEventType): number {
    return this._listeners.get(type)?.length ?? 0;
  }

  /**
   * Deliver an event to the listeners of `type`. Called by whatever turns
   * real input into scene events (and by tests); `type`, `time` and `scene`
   * are filled in. Returns false, delivering nothing, when there are no
   * listeners or `acceptsEvents` is false. Every listener runs even if one
   * throws; the first error is thrown again afterwards.
   */
  _emit(type: SceneEventType, data: Record<string, unknown> = {}): boolean {
    if (!this.acceptsEvents) return false;
    const list = this._listeners.get(type);
    if (!list || list.length === 0) return false;
    const event: SceneEvent = { ...data, type, time: this.time, scene: this };
    let failed = false;
    let error: unknown;
    for (const handler of list.slice()) {
      try {
        handler(event);
      } catch (e) {
        if (!failed) { failed = true; error = e; }
      }
    }
    if (failed) throw error;
    return true;
  }

  /**
   * Emit a structured log event through the optional `onLog` hook. With the
   * config `verbosity: "DEBUG"` it is also printed. Neither is so by default.
   */
  log(level: string, msg: string, data?: any): void {
    this.onLog?.(level, msg, data);
    logMessage("DEBUG", msg);
  }

  /**
   * Start a new section (manim's `self.next_section(...)`). Records the section
   * boundary at the current frame. The backend uses these boundaries to split
   * the rendered video into per-section files + a JSON index.
   */
  nextSection(name = "unnamed", type: string = SectionType.NORMAL, skipAnimations = false, notes?: string): this {
    // Close the previous section (if any) at the current frame.
    if (this.sections.length) {
      const prev = this.sections[this.sections.length - 1];
      if (prev.endFrame < 0) prev.endFrame = this.frameCount;
    }
    this.sections.push({
      name,
      type,
      skipAnimations,
      startFrame: this.frameCount,
      endFrame: -1,
      id: this._sectionId++,
      notes,
    });
    this.log("section", `section: ${name}`, { name, type, skipAnimations, startFrame: this.frameCount, notes });
    return this;
  }

  /** Close out the final open section (called by the backend at end of render). */
  finalizeSections(): void {
    if (this.sections.length) {
      const last = this.sections[this.sections.length - 1];
      if (last.endFrame < 0) last.endFrame = this.frameCount;
    }
  }

  /**
   * Opt-in Reveal.js Auto-Animate-style section transition: snapshot the
   * scene's current mobjects, let `buildNext()` mutate `this.mobjects` into
   * the next section's state, then `play()` a `TransformMatchingAuto` between
   * the two snapshots instead of a hard cut.
   *
   * This can't hook inside a plain `nextSection()` call itself -- the "after"
   * state doesn't exist yet at that point; it's the author's own code
   * (running after `nextSection()` returns) that builds it. Strictly opt-in:
   * plain `nextSection()` never triggers whole-tree matching, since matching
   * unrelated same-shape elements by default would be surprising.
   */
  async autoAnimateToNextSection(
    name: string,
    buildNext: () => void | Promise<void>,
    config: AutoMatchingConfig & { type?: string; skipAnimations?: boolean } = {},
  ): Promise<this> {
    noteList(this);
    const before = new Group(...dropHidden(this.mobjects, this.mobjects.map((m) => m.copy())));
    await buildNext();
    noteList(this);
    // A shape without one of its parts comes in as a copy that does not have it.
    const live = [...this.mobjects];
    const after = new Group(...dropHidden(this.mobjects, live.map((m) => (shownFamily(this, m).length < m.getFamily().length ? m.copy() : m))));
    // Swap the live "after" mobjects out for the "before" copies: matched/
    // unmatched-source Transforms/FadeOuts built below animate the "before"
    // copies (disposable stand-ins that are actually in `this.mobjects` so
    // they render), not the true live originals -- Transform.begin() would
    // otherwise snapshot the ALREADY-mutated live state as its own start
    // value and produce no visible motion. Unmatched-target FadeIns
    // introduce the true live (new) mobjects directly.
    const back = noted(this, () => { this.remove(...live); });
    this.add(...before.submobjects);
    this.nextSection(name, config.type, config.skipAnimations ?? false);
    await this.play(new TransformMatchingAuto(before, after, config));
    // Land on the true live mobjects (already in their correct final state,
    // untouched throughout) rather than the disposable "before" driver
    // copies, so any later code holding a reference to the originals still
    // affects what's rendered.
    this.remove(after, ...before.submobjects);
    back();
    return this;
  }

  /**
   * Compute a stable content hash for a set of animations, for caching: what
   * each animation is and holds (see fingerprint.ts), the frame rate, the
   * number of mobjects on screen, and the mobjects none of them animates.
   * Content-addressed (like manim), NOT object identity, so the same
   * construct() re-run produces the same hash and reuses partials.
   */
  hashAnimations(anims: any[], kind: string, print = new Fingerprinter()): string {
    const parts: string[] = [kind, `mob:${this.mobjects.length}`, `fps:${this.fps}`];
    const patches = print.library();
    if (patches) parts.push(patches);
    for (const a of anims) parts.push(print.animation(a));
    // Every mobject on screen in its draw order: by its place in `anims` when
    // one of them animates it (it is in that animation's text), else by its
    // own content, since moving or recolouring it changes the frames too.
    const animated = new Map<any, number>();
    anims.forEach((a: any, i) => { if (a?.mobject && !animated.has(a.mobject)) animated.set(a.mobject, i); });
    parts.push(`scene:${this.mobjects.map((m) => (animated.has(m) ? `a${animated.get(m)}` : print.mobject(m))).join(",")}`);
    const hidden = hiddenText(this);
    if (hidden) parts.push(`out:${hidden}`);
    if (this.camera) {
      parts.push(`cam:${print.camera(this.camera)}`);
      // Camera-motion effects change pixels without touching any mobject, by the scene clock.
      const fx = this.camera.effectsFingerprint?.();
      if (fx) {
        parts.push(`camfx:${this.time}:${fx}`);
        for (const e of this.camera.effects ?? []) {
          if (typeof e.fx === "function" ? typeof (e.fx as any).hashExtra !== "function" : !e.fx.fingerprint) print.cannotRead("a camera effect without fingerprint()");
          if (typeof e.fx !== "function") parts.push(foreignSource(e.fx));
        }
      }
    }
    if (this.updaters.length) parts.push(`updaters:${print.functions(this.updaters, "an updater of the scene")}`);
    const own = this._stateFingerprint(print);
    if (own) parts.push(`state:${own}`);
    // Overrides of the frame loop, and generators that run beside it.
    for (const method of ["updateMobjects", "emitFrame"]) {
      const owner = foreignOwner(this, method);
      if (owner) parts.push(print.cannotRead(`${owner}.${method}()`) + fnv1a(String((this as any)[method])));
    }
    if (work) work.bytesHashed += print.read;
    return fnv1a(parts.join("|"));
  }

  /** @internal What a scene class changes from frame to frame by itself (a turning camera), as cache-key text. */
  protected _stateFingerprint(_print: Fingerprinter): string { return ""; }

  // A segment whose frames cannot be told from outside (see Fingerprinter.opaque)
  // is drawn every time: its key is its own place in the scene, and the backend
  // is told not to look for it in the cache.
  private _uncached(hash: string, print: Fingerprinter, index: number): { hash: string; uncached?: true } {
    if (print.opaque === undefined) return { hash };
    this.log("cache", `segment ${index} is not cached: ${print.opaque}`, { index, reason: print.opaque });
    return { hash: fnv1a(`${hash}|uncached#${index}`), uncached: true };
  }

  /** @internal True while a frame of a play() or wait() is drawn; a frame drawn outside them belongs to no segment. */
  _inSegment = false;
  private async _emitSegmentFrame(repeatPrevious = false): Promise<void> {
    this._inSegment = true;
    try { await this.emitFrame(repeatPrevious); } finally { this._inSegment = false; }
  }

  // Schedule an audio clip. Defaults to the current animation time, so calling
  // it between play()/wait() lines lands the sound at that moment. The Node
  // backend muxes these into the video with ffmpeg; the browser backend plays
  // them live during playback.
  addSound(file: string, { timeOffset, gain = 1 }: { timeOffset?: number; gain?: number } = {}): this {
    this.sounds.push({ file, time: timeOffset ?? this.time, gain });
    return this;
  }

  /** The subcaptions of the scene, in the order in which they were added. A render writes them beside the video, as `<name>.srt`. */
  subcaptions: Caption[] = [];

  /**
   * A line of text for the `.srt` file beside the video, from now on for `duration` seconds (CE `add_subcaption`).
   * `offset` moves its start. Players show such a file over the video; it is not drawn into the picture.
   * `play(..., { subcaption: "..." })` does the same for the time of one play.
   */
  addSubcaption(content: string, { duration = 1, offset = 0 }: { duration?: number; offset?: number } = {}): this {
    numberArg(duration, "addSubcaption(): duration");
    if (!Number.isFinite(offset)) throw new TypeError(`addSubcaption(): offset must be a number, got ${String(offset)}`);
    const startMs = Math.max(0, (this.time + offset) * 1000), endMs = Math.max(startMs, (this.time + offset + duration) * 1000);
    // An empty line ends an entry of an .srt file.
    const text = String(content).replace(/\r\n?/g, "\n").replace(/\n\s*\n/g, "\n").trim();
    if (text) this.subcaptions.push({ text, startMs, endMs, timestampMs: null, confidence: null });
    return this;
  }

  /** What `addUpdater()` added, in that order. */
  updaters: ((dt: number) => void)[] = [];

  /**
   * Call `fn(dt)` in every frame, after the updaters of the mobjects (CE `Scene.add_updater`). A scene that has one
   * draws every frame, also while it waits, and keeps none of them for the next render, unless `fn.hashExtra()` says
   * what it does, as for `Mobject.addUpdater()`. To move one mobject, its own updater is better.
   */
  addUpdater(fn: (dt: number) => void): this {
    this.updaters.push(fn);
    return this;
  }

  /** Take an updater out again (CE `Scene.remove_updater`). */
  removeUpdater(fn: (dt: number) => void): this {
    this.updaters = this.updaters.filter((f) => f !== fn);
    return this;
  }

  /** Another background from the next frame on: a color, or `#rrggbbaa` for one with an opacity. Without a camera there is none to change. */
  setBackgroundColor(color: ColorLike | Color): this {
    const background = backgroundText(color);
    if (this.camera) this.camera.background = background;
    return this;
  }

  private _skipping = false;
  /**
   * Run what `fn` plays at once: every animation goes to its end, nothing is drawn, and the clock stands afterwards
   * where it was (ManimGL's `temp_skip`). A `wait()` calls the updaters once, with its whole time, and one with a stop
   * condition step by step until the condition is met. Sounds and subcaptions that `fn` adds are left out. For the part
   * of a scene that you have finished and do not want to see each time.
   *
   * ```ts
   * await scene.skip(async () => { await scene.play(new Create(square)); await scene.wait(3); });
   * ```
   */
  async skip(fn: () => unknown): Promise<this> {
    if (this._skipping) { await fn(); return this; }
    const { time } = this, sounds = this.sounds.length, subcaptions = this.subcaptions.length;
    this._skipping = true;
    try { await fn(); } finally {
      this._skipping = false;
      this.time = time;
      this.sounds.length = Math.min(sounds, this.sounds.length);
      this.subcaptions.length = Math.min(subcaptions, this.subcaptions.length);
    }
    return this;
  }

  /** Create a property-keyframe track (mirrors addSound()'s ergonomic).
   *  Bind it to a mobject property with bindTrack() (src/reactive/keyframes.ts). */
  track<T = number>(keyframes: Keyframe<T>[], options?: KeyframeTrackOptions<T>): PlayableKeyframeTrack<T> {
    const t = new PlayableKeyframeTrack<T>(keyframes, options);
    this.keyframeTracks.push(t);
    return t;
  }

  add(...mobs: (Mobject | Mobject[])[]): this {
    comeInAll(this, mobs.flat().filter(Boolean));
    this._restackForeground();
    return this;
  }

  /** Advance exactly ONE frame (Motion Canvas's bare `yield`): emits a
   *  frame and moves the clock by 1/fps. */
  async nextFrame(): Promise<void> {
    await this.wait(1 / this.fps);
  }

  /** Motion-Canvas-style logger handle (their `useLogger()`): levels route
   *  through the scene's onLog hook (no-op unless wired) AND the console
   *  for warn/error, so ports keep their shape. The config `verbosity: "DEBUG"`
   *  prints all of them, and `log_to_file` writes those from info up. */
  get logger(): { debug: (m: any) => void; info: (m: any) => void; warn: (m: any) => void; error: (m: any) => void } {
    const route = (level: string, as: LogLevel, print: boolean) => (msg: any) => {
      this.onLog?.(level, typeof msg === "string" ? msg : JSON.stringify(msg));
      logMessage(as, msg, print);
    };
    return {
      debug: route("debug", "DEBUG", false),
      info: route("info", "INFO", false),
      warn: route("warn", "WARNING", true),
      error: route("error", "ERROR", true),
    };
  }

  /** manim parity (add_foreground_mobject(s)): keep these drawn LAST, above
   *  everything later add()s introduce. */
  addForegroundMobject(...mobs: (Mobject | Mobject[])[]): this {
    for (const m of mobs.flat()) {
      if (!m) continue;
      if (!this._foreground.includes(m)) this._foreground.push(m);
      // One that was taken out of its shape comes in front, not in the shape.
      if (shown(this).has(m)) comeIn(this, m);
      else bringTo(this, "front", [m]);
    }
    this._restackForeground();
    return this;
  }
  /** Alias matching manim's plural spelling. */
  addForegroundMobjects(...mobs: (Mobject | Mobject[])[]): this {
    return this.addForegroundMobject(...mobs);
  }

  removeForegroundMobject(...mobs: (Mobject | Mobject[])[]): this {
    const set = new Set(mobs.flat());
    this._foreground = this._foreground.filter((m) => !set.has(m));
    return this;
  }

  private _foreground: Mobject[] = [];
  /** @internal */
  _restackForeground(): void {
    if (!this._foreground.length) return;
    const fg = this._foreground.filter((m) => this.mobjects.includes(m));
    if (!fg.length) return;
    setList(this, [...this.mobjects.filter((m) => !fg.includes(m)), ...fg]);
  }

  /**
   * Take mobjects out of the scene with all their members, wherever they are in
   * it. When only a part of a group goes, the other members take the place of
   * the group in the scene, and the group object keeps all its members (as in
   * Manim CE); `add()` of the group puts it back whole. A shape with members of
   * its own, such as a square with a label added to it, stays. The part is not
   * drawn any more, but stays in its `submobjects`: it moves with the shape and
   * is back in it when it is added again.
   */
  remove(...mobs: (Mobject | Mobject[])[]): this {
    withdraw(this, mobs.flat());
    return this;
  }

  /** Move the given mobjects to the end of the draw list, in the order given, so they draw on top (manim's `bring_to_front`). */
  bringToFront(...mobs: (Mobject | Mobject[])[]): this {
    bringTo(this, "front", mobs.flat());
    return this;
  }

  /** Move the given mobjects to the start of the draw list, in the order given, so they draw underneath (manim's `bring_to_back`). */
  bringToBack(...mobs: (Mobject | Mobject[])[]): this {
    bringTo(this, "back", mobs.flat());
    return this;
  }

  /** Remove every mobject except the given ones, which are kept (and added if absent) in the order given (ManimGL's `remove_all_except`). */
  removeAllExcept(...mobs: (Mobject | Mobject[])[]): this {
    bringTo(this, "alone", mobs.flat());
    this._restackForeground();
    return this;
  }

  /**
   * Put `newMobject` where `oldMobject` is, keeping its place in the draw
   * order (manim's `Scene.replace`). Looks through the scene's mobjects and
   * then their submobjects, and replaces the first match. Throws if
   * `oldMobject` is not in the scene. Neither mobject is moved or restyled.
   */
  replace(oldMobject: Mobject, newMobject: Mobject): this {
    if (!putInPlace(this, oldMobject, newMobject)) throw new Error("replace(): the mobject to replace is not in the scene");
    this._foreground = [...new Set(this._foreground.map((m) => (m === oldMobject ? newMobject : m)))];
    return this;
  }

  /** The scene's mobjects that are not also inside another scene mobject's family (manim's `get_top_level_mobjects`). */
  getTopLevelMobjects(): Mobject[] {
    const nested = new Set<Mobject>();
    for (const m of this.mobjects) for (const f of shownFamily(this, m)) if (f !== m) nested.add(f);
    return this.mobjects.filter((m) => !nested.has(m));
  }

  /** Every scene mobject with all its submobjects, depth-first in draw order, each listed once (manim's `get_mobject_family_members`). */
  getMobjectFamilyMembers(): Mobject[] {
    return [...shown(this)];
  }

  /** A copy of each mobject of the scene, in draw order (ManimGL's `get_mobject_copies`). */
  getMobjectCopies(): Mobject[] {
    return this.mobjects.map((m) => m.copy());
  }

  clear(): this {
    setList(this, []);
    return this;
  }

  // --- Scene state (ManimGL's SceneState, #159) ---
  /**
   * True while a backend is writing this scene's frames to an output (a video
   * or image file). Set by the render backends; `restoreState()` refuses to
   * run then, because frames already written cannot be taken back.
   */
  writingFrames = false;
  /**
   * Set by the real-time browser backends: called with the milliseconds the
   * scene waited for something other than scene time (a voiceover clip being
   * synthesized), so that playback does not hurry to make up for them.
   */
  onExternalWait: ((ms: number) => void) | null = null;
  private _savedState: SceneState | null = null;

  /**
   * Take a snapshot of the scene: a copy of every mobject, the draw order,
   * the camera and the scene clock (ManimGL's `SceneState`). Returns the
   * state and also remembers it as the scene's latest one.
   *
   * It copies every mobject, so call it where you need a checkpoint, not
   * every frame. The copies do not use up mobject ids.
   */
  saveState(): SceneState {
    return (this._savedState = new SceneState(this, this._foreground));
  }

  /**
   * Rewind the scene to `state` (default: the latest `saveState()`): mobjects,
   * draw order, camera and the scene clock (`time`, `frameCount`,
   * `playCount`, and the play / time-event / sound records made since).
   *
   * The ORIGINAL mobjects are kept and get their saved data back, member by
   * member, so references held by the scene code (also to children of a
   * group) stay valid and updaters stay attached. Mobjects added since the
   * save leave the scene; removed ones come back.
   *
   * Throws while a render is writing frames (`writingFrames`): the frames
   * already written cannot be rewound. Also during a `play()`, `wait()` or
   * `moveCamera()` that has not ended, except from the `stopCondition` of a
   * `wait()`. Not restored: a mobject that is not in the scene (add a
   * `ValueTracker` to it to have it saved), sections, background
   * tasks (`spawn`), observers, function tracks and markers.
   *
   * A string is the name of a {@link Scene.checkpoint}. The history of
   * {@link Scene.undo} keeps what lies before the state; `redo()` has nothing
   * left after this.
   */
  restoreState(state?: SceneState | string): this {
    if (typeof state === "string" && !this._checkpoints.has(state)) {
      const names = [...this._checkpoints.keys()].map((n) => JSON.stringify(n)).join(", ");
      throw new Error(`restoreState(): no checkpoint ${JSON.stringify(state)}; ${names ? `there are ${names}` : "call scene.checkpoint(name) first"}`);
    }
    this._mayRewind("restoreState", this._inStopCondition);
    this._rewind(typeof state === "string" ? this._checkpoints.get(state) : state ?? this._savedState);
    this._undoStack = this._undoStack.filter((s) => s._steps < this._steps);
    this._redoStack = [];
    return this;
  }

  private _rewind(st: SceneState | null | undefined): void {
    if (!st) throw new Error("restoreState(): no saved state; call scene.saveState() first");
    if (!(st instanceof SceneState)) throw new TypeError("restoreState(): expected a state returned by scene.saveState()");
    st._restoreMobjects();
    restOf(this).recall(st._rest);
    setList(this, [...st._order]);
    this._foreground = [...st._foreground];
    st._restoreCamera(this.camera);
    Object.assign(this, st._scene);
    this.time = st.time;
    this.frameCount = st.frameCount;
    this.playCount = st.playCount;
    this._steps = st._steps;
    this.playRecords.length = Math.min(this.playRecords.length, st._lengths.playRecords);
    this.timeEventRecords.length = Math.min(this.timeEventRecords.length, st._lengths.timeEventRecords);
    this.sounds.length = Math.min(this.sounds.length, st._lengths.sounds);
    this.subcaptions.length = Math.min(this.subcaptions.length, st._lengths.subcaptions);
    this._anchorFrames = null;
  }

  private _mayRewind(method: string, betweenFrames = false): void {
    if (this._running > (betweenFrames ? 1 : 0)) throw new Error(`${method}(): a play(), wait() or moveCamera() of this scene is still running; await it first.`);
    if (this.writingFrames) {
      throw new Error(
        method + "(): this scene's frames are being written to an output, and frames already written cannot be rewound. " +
        "Use restoreState() in a preview or the Studio, or use mobject.saveState() / mobject.restore() to put single mobjects back during a render.",
      );
    }
  }

  /**
   * How many steps `undo()` can go back. Default 0: nothing is remembered,
   * since every `play()`, `wait()` and `moveCamera()` would copy every mobject
   * of the scene. With a lower number the older steps are dropped at the next
   * step, `undo()` or `redo()`. While frames are written to a file nothing is
   * remembered either. A subclass can set it as a field: `undoDepth = 20`.
   */
  undoDepth: number = 0;
  private _undoStack: SceneState[] = [];
  private _redoStack: SceneState[] = [];
  private _checkpoints = new Map<string, SceneState>();

  /** Steps taken so far: every play(), wait() and moveCamera(). */
  /** @internal */ _steps = 0;
  private _running = 0;
  /** A wait() is asking its stopCondition, which may call restoreState(): no frame is half done then. */
  private _inStopCondition = false;

  /** @internal Before every step, with its animations: what they change may be outside the scene, such as a ValueTracker. */
  _remember(animations: unknown[] = []): void {
    if (this.undoDepth >= 1 && !this.writingFrames) {
      this._redoStack = [];
      this._undoStack.push(new SceneState(this, this._foreground, mobjectsOf(animations)));
    }
    this._trimHistory();
    this._steps++;
  }

  /** Drop the steps beyond `undoDepth`, the ones farthest from the current state first. */
  private _trimHistory(): void {
    const depth = this.undoDepth >= 1 ? Math.floor(this.undoDepth) : 0;
    for (const stack of [this._undoStack, this._redoStack]) stack.splice(0, Math.max(0, stack.length - depth));
  }

  /** @internal Run a step; until it is over the scene cannot be rewound. */
  async _step<T>(run: () => Promise<T>): Promise<T> {
    this._running++;
    try { return await run(); } finally { this._running--; }
  }

  /**
   * ManimGL `undo()`: rewind the scene to where the last `play()`, `wait()` or
   * `moveCamera()` started, as `restoreState()` does. The mobjects its
   * animations changed go back too when they are not in the scene, such as a
   * `ValueTracker`. Returns false when there is nothing to undo. Set
   * {@link Scene.undoDepth} first. Throws during a `play()` and while a render
   * is writing frames.
   */
  undo(): boolean {
    return this._moveInHistory("undo", this._undoStack, this._redoStack);
  }

  /** ManimGL `redo()`: take back the last `undo()`. Returns false when there is none, also after a new step. */
  redo(): boolean {
    return this._moveInHistory("redo", this._redoStack, this._undoStack);
  }

  private _moveInHistory(method: string, from: SceneState[], to: SceneState[]): boolean {
    this._mayRewind(method);
    this._trimHistory();
    const state = from.pop();
    if (!state) return false;
    to.push(new SceneState(this, this._foreground, state._entries.map((e) => e.mobject)));
    this._rewind(state);
    return true;
  }

  /**
   * Take a snapshot under a name, for `restoreState(name)`; the same name
   * again replaces it. It leaves the state that `restoreState()` without a
   * name goes back to as it is.
   */
  checkpoint(name: string): SceneState {
    if (typeof name !== "string" || name === "") throw new TypeError("checkpoint(): the name must be a string that is not empty");
    const state = new SceneState(this, this._foreground);
    this._checkpoints.set(name, state);
    return state;
  }

  /** The checkpoints, each with the index of the `play()` or `wait()` that came after it, and its frame. */
  checkpointSteps(): { name: string; step: number; frame: number }[] {
    return [...this._checkpoints].map(([name, state]) => ({ name, step: state._lengths.playRecords, frame: state.frameCount }));
  }

  /** @internal As `saveState()`, but the scene does not remember it. */
  _noteState(): SceneState { return new SceneState(this, this._foreground); }

  /**
   * @internal Set by the Player. A `moveCamera()` is no segment and has no record, but in a preview it is a step:
   * `key` tells its frames from others, and the answer whether they are left out.
   */
  _onMove?: (move: { startFrame: number; seconds: number; key: () => { hash: string; uncached?: true } }) => { skip: boolean; end: () => void };
  /** @internal */
  protected _moveKey(anims: any[], what: object, duration: number, nFrames: number): { hash: string; uncached?: true } {
    const print = new Fingerprinter();
    const key = fnv1a([this.hashAnimations(anims, "move", print), this._clockFingerprint(duration, nFrames, print), print.value(what)].join("|"));
    return this._uncached(this._frameSalt(key, duration, nFrames, this.playCount), print, this.playCount);
  }

  // Override in subclasses (or pass config.construct) to define the animation.
  async construct(): Promise<void> {}

  async emitFrame(repeatPrevious = false): Promise<void> {
    if (this._skipping) {
      for (const ft of this.functionTracks) ft.apply(ft.target, ft.fn(this.time)); // a stop condition may look at their value
      return;
    }
    // Camera motion effects are pure functions of absolute scene time (seek /
    // parallel safe). No-op for a camera without effects.
    this.camera?.setEffectTime?.(this.time);
    this._clockTick(false);
    noteList(this);
    if (repeatPrevious && this.frameHandler.repeat) {
      await this.frameHandler.repeat(this.mobjects, this.frameCount, this.time);
    } else {
      await this.frameHandler(this.mobjects, this.frameCount, this.time);
    }
    this.frameCount++;
  }

  updateMobjects(dt: number): void {
    this._frameDt = dt;
    for (const m of this.mobjects) m.update(dt);
  }

  protected _updateSelf(dt: number): void {
    for (const fn of this.updaters.slice()) fn(dt);
  }

  hasUpdaters(): boolean {
    return this.updaters.length > 0 || this.mobjects.some((m) => m.hasUpdaters());
  }

  /**
   * Play one or more animations in parallel for max(runTime). As in CE, a mobject
   * that they animate and that is not in the scene is added first, and stays,
   * unless the animation removes it (`FadeOut`). A plain object as
   * the last argument sets options for this play: `runTime`, `rateFunc` (a
   * function or a registered name), `lagRatio`, and the anchors `at`, `offset`
   * and `until`. `subcaption`, with `subcaptionDuration` and `subcaptionOffset`, is a
   * line for the `.srt` file: see {@link Scene.addSubcaption}.
   *
   * As in CE, the first three are set on every animation given here, in
   * place of its own, and stay set on it. A group (`AnimationGroup`,
   * `Succession`, `LaggedStart`, a matching transform) gets them as a whole:
   * its parts keep their own rate functions, which run inside the group's. An
   * animation that plays backwards (`Uncreate`, `Unwrite`) still does.
   *
   * `lagRatio` spreads one animation over the submobjects of its mobject; it does
   * not make the animations given here start one after the other. As in CE it
   * works for `.animate`, `Transform` and what is like it (`FadeIn`, `FadeOut`,
   * `Rotate`, `Indicate`, the `Grow...` ones), `Create`, `Write`,
   * `DrawBorderThenFill` and their opposites, `Homotopy`, `ApplyWave` and
   * `ShowPassingFlash`. An animation that does not use it warns. A group works
   * out its timing when it is built, so it keeps its own `lagRatio`, as in CE.
   */
  async play(...animations: any[]): Promise<this> {
    return this._step(() => this._play(animations));
  }

  private async _play(animations: any[]): Promise<this> {
    let config: any = {};
    const last = animations[animations.length - 1];
    // A trailing config object is recognized either by the internal
    // `_playConfig: true` marker (still supported), OR structurally: a
    // plain object that isn't animation-shaped (no `.begin`, not an
    // `.animate` builder, not an array). Every real call site in this
    // codebase already marks its config with `_playConfig`, but a bare
    // `{ runTime: ... }` passed WITHOUT the marker previously fell through
    // to `anims` and crashed on `a.begin()` -- a real footgun (see GitHub
    // issue #19) since the marker is undocumented and easy to omit. Any
    // object this check newly accepts as config was previously guaranteed
    // to crash, so this is a strictly safer, backward-compatible fix.
    const looksLikeConfig = last != null && typeof last === "object" && !Array.isArray(last) &&
      (last._playConfig || (typeof last.begin !== "function" && !last._isAnimateBuilder));
    if (animations.length && looksLikeConfig) {
      config = animations.pop();
    }
    const given = animations.flat().filter(Boolean);
    if (given.length === 0) return this;

    // Marker anchors: `at` (seconds or "beat:12") + `offset` set when the
    // play starts -- the scene holds until then; `until` sets when it ends.
    // Animations that took their target from a mobject's state when they
    // were written (a `.animate` builder, also one already built inside an
    // AnimationGroup / LaggedStart / Succession; ApplyFunction-style
    // self-transforms) were built before the hold, so after a hold each
    // re-derives its target from the mobject's current state: the play then
    // behaves as if every animation passed to it was built when it starts.
    let runTimeOverride = config.runTime;
    const rateFunc = config.rateFunc != null ? running(config.rateFunc) : undefined;
    const lagRatio = config.lagRatio ?? undefined;
    if (lagRatio !== undefined && !Number.isFinite(lagRatio)) throw new TypeError(`play(): lagRatio must be a number, got ${typeof lagRatio === "object" ? "an object" : String(lagRatio)}`);
    if (runTimeOverride != null) numberArg(runTimeOverride, "play(): runTime");
    if (config.subcaptionDuration != null) numberArg(config.subcaptionDuration, "play(): subcaptionDuration");
    if (config.subcaptionOffset != null && !Number.isFinite(config.subcaptionOffset)) throw new TypeError(`play(): subcaptionOffset must be a number, got ${String(config.subcaptionOffset)}`);
    if (config.at != null || config.offset != null || config.until != null) {
      const before = this.time;
      runTimeOverride = await this._applyAnchors(config, runTimeOverride);
      if (this.time !== before) for (const a of given) retargetAfterHold(a);
    }
    this._remember(given);
    const anims = given.map((a) => a && a._isAnimateBuilder ? a.build() : a);

    const playIndex = this.playCount++;

    addAnimated(this, anims);
    for (const a of anims) a._enterScene?.(this);
    together(this, () => { for (const a of anims) {
      if (runTimeOverride != null) a.runTime = runTimeOverride;
      if (rateFunc) { if (typeof a.setRateFunc === "function") a.setRateFunc(rateFunc); else a.rateFunc = rateFunc; }
      if (lagRatio !== undefined) { a.lagRatio = lagRatio; warnIfNotStaggered(a); }
      // A timeSpan window is never cut short (ManimGL: run time = max(run_time, time_span[1])).
      if (a.timeSpan) {
        if (config.until != null && a.timeSpan[1] > (runTimeOverride ?? 0) + ANCHOR_TOLERANCE) {
          throw new Error(`play(): until ${JSON.stringify(config.until)} leaves ${(runTimeOverride ?? 0).toFixed(4)}s, less than an animation's timeSpan end (${a.timeSpan[1]}s)`);
        }
        a.runTime = Math.max(a.runTime, a.timeSpan[1]);
      }
      // Suspend the target's updaters while the animation runs so an updater and
      // the animation don't fight over the same mobject (manim's default).
      if (a.suspendMobjectUpdating !== false) a.mobject?.suspendUpdating?.();
      a.begin();
      enterScene(this, a);
    } });

    // Notify a backend that a play() segment is starting (for caching / ranges).
    const startFrame = this.frameCount;
    const totalTime = Math.max(...anims.map((a) => a.runTime));
    const nFrames = this._segmentFrames(totalTime);
    const print = new Fingerprinter();
    if (this._tasks.some((t) => !t.done)) print.cannotRead("a task started with spawn()");
    let key = this.hashAnimations(anims, "play", print);
    const clock = this._clockFingerprint(totalTime, nFrames, print);
    if (clock) key = fnv1a(`${key}|${clock}`);
    const { hash, uncached } = this._uncached(this._frameSalt(key, totalTime, nFrames, playIndex), print, playIndex);
    const directive = this.onSegment?.({ index: playIndex, kind: "play", hash, startFrame, ...(uncached ? { uncached } : {}) });
    const skip = !!directive?.skip;

    const dt = totalTime / nFrames;

    this.log("play", `play: ${anims.length} animation(s)`, {
      index: playIndex, count: anims.length, runTime: totalTime, nFrames, startFrame,
    });
    this._notifySegmentStart({
      index: playIndex, kind: "play", startFrame, time: this.time, runTime: totalTime, frames: nFrames,
      animations: anims, config, skipped: skip,
    });

    for (let f = 1; f <= nFrames; f++) {
      const elapsed = (f / nFrames) * totalTime;
      for (const a of anims) {
        const localAlpha = a.runTime === 0 ? 1 : Math.max(0, Math.min(1, elapsed / a.runTime));
        a.interpolate(localAlpha);
      }
      this.updateMobjects(dt);
      this._tickTasks(dt);
      this._updateSelf(dt);
      this.time += dt;
      if (skip) { this._clockTick(true); this.frameCount++; }
      else await this._emitSegmentFrame();
    }
    if (nFrames === 0) {
      // Too short to reach the next frame: finish() below lands the
      // animations; the clock and the updaters still get the whole time.
      this.updateMobjects(totalTime);
      this._tickTasks(totalTime);
      this._updateSelf(totalTime);
      this.time += totalTime;
    }

    const playRecord: PlayRecord = { index: playIndex, kind: "play", hash, startFrame, endFrame: this.frameCount };
    if (uncached) playRecord.uncached = true;
    this.playRecords.push(playRecord);
    if (config.subcaption) this.addSubcaption(config.subcaption, { duration: config.subcaptionDuration ?? totalTime, offset: (config.subcaptionOffset ?? 0) - totalTime });
    this._notifySegmentEnd(playRecord);

    together(this, () => { for (const a of anims) {
      a.finish();
      // Resume updaters that were suspended for the duration of the animation.
      if (a.suspendMobjectUpdating !== false) a.mobject?.resumeUpdating?.();
      leaveScene(this, a);
    } });
    this._settle();
    return this;
  }

  // Resolve play()'s at/offset/until: hold until the start (a real wait()
  // segment), return the run time `until` implies (or the given one).
  private async _applyAnchors(config: any, runTime: number | undefined): Promise<number | undefined> {
    const start = config.at != null ? this.resolveTime(config.at, config.offset ?? 0) : this.time + (config.offset ?? 0);
    const gap = start - this.time;
    if (gap < -ANCHOR_TOLERANCE) {
      throw new Error(
        `play(): anchor ${JSON.stringify(config.at ?? null)}${config.offset ? ` + ${config.offset}s` : ""} is ${start.toFixed(4)}s, ` +
        `but the scene clock is already at ${this.time.toFixed(4)}s (earlier animations run past it)`,
      );
    }
    if (gap > ANCHOR_TOLERANCE) await this._holdTo(start);
    if (config.until == null) return runTime;
    if (runTime != null) throw new Error("play(): pass either runTime or until, not both");
    const end = this.resolveTime(config.until);
    if (!(end - this.time > ANCHOR_TOLERANCE)) {
      throw new Error(`play(): until ${JSON.stringify(config.until)} (${end.toFixed(4)}s) is not after the start (${this.time.toFixed(4)}s)`);
    }
    this._anchorFrames = Math.max(1, Math.round(end * this.fps) - this.frameCount);
    return end - this.time;
  }

  // Conservative proof for the built-in update path. Custom update hooks
  // (including video clips and moving/3D cameras) can change pixels without
  // registered updaters, so they retain ordinary rendering. Backend opt-in
  // keeps user callbacks and browser/PNG exporters on their existing path.
  private canRepeatWaitFrame(): boolean {
    if (!this.frameHandler.repeat || this.emitFrame !== Scene.prototype.emitFrame ||
        this.updateMobjects !== Scene.prototype.updateMobjects || this._tasks.some(t => !t.done) ||
        this.functionTracks.length > 0 || this.updaters.length > 0 || this._observers.some((o) => o.editsGeometry)) return false;
    const camera = this.camera;
    if (camera && (Object.getPrototypeOf(camera) !== Camera.prototype || camera.frame ||
        camera.effects?.length || camera.frameEffects?.length ||
        Object.values(camera).some(value => typeof value === "function"))) return false;
    const staticFamily = (m: Mobject): boolean => m.update === Mobject.prototype.update &&
      m.updaters.length === 0 && m.submobjects.every(staticFamily);
    return this.mobjects.every(staticFamily);
  }

  /**
   * Hold for `duration` seconds, running updaters each frame.
   *
   * `options.stopCondition` (Manim's `wait(stop_condition=...)`): called after
   * each frame; the hold ends as soon as it returns true, and after `duration`
   * at the latest. At least one frame is always held. Such a hold is never
   * taken from the partial-movie cache, because its length is only known by
   * running it: it is rendered every time, and `onSegment` gets
   * `uncached: true` for it. On a skipped pass (a frame range, a parallel
   * worker's unassigned segments, a seek) the condition is still evaluated,
   * so the hold has the same length there.
   *
   * `options.frozenFrame: true` (Manim CE's `frozen_frame`): hold the picture
   * as it is, without running updaters or background tasks; the scene clock
   * still advances. Ignored when a `stopCondition` is given, as in Manim.
   *
   * `wait({ duration, stopCondition, frozenFrame })` is the same call with
   * the duration inside the options.
   */
  async wait(duration: number | WaitOptions = 1, options: WaitOptions = {}): Promise<this> {
    return this._step(() => this._wait(duration, options));
  }

  private async _wait(duration: number | WaitOptions, options: WaitOptions): Promise<this> {
    if (typeof duration === "object" && duration !== null) {
      options = duration;
      duration = options.duration ?? 1;
    }
    numberArg(duration, "wait(): the duration");
    const stopCondition = typeof options.stopCondition === "function" ? options.stopCondition : null;
    const frozen = !stopCondition && options.frozenFrame === true;
    const nFrames = this._segmentFrames(duration, stopCondition ? 1 : 0);
    const dt = duration / nFrames;

    this._remember();
    const playIndex = this.playCount++;
    const startFrame = this.frameCount;
    // A wait's frames depend on what is on screen (hashAnimations() reads every
    // mobject with its family), the updaters and the duration.
    const print = new Fingerprinter({ frozen });
    if (!frozen && this._tasks.some((t) => !t.done)) print.cannotRead("a task started with spawn()");
    const clock = this._clockFingerprint(duration, nFrames, print);
    // A stop-condition hold is keyed by its place in the scene as well: two of
    // them over the same picture can run for different lengths, so they must
    // not share a partial. A frozen hold differs from a live one over the
    // same picture.
    const variant = stopCondition ? `:until#${playIndex}` : frozen ? ":frozen" : "";
    const { hash, uncached } = this._uncached(this._frameSalt(
      this.hashAnimations([], `wait:${duration}${clock ? `:${clock}` : ""}${variant}`, print), duration, nFrames, playIndex), print, playIndex);
    const segment: { index: number; kind: string; hash: string; startFrame: number; uncached?: boolean } = { index: playIndex, kind: "wait", hash, startFrame };
    if (stopCondition || uncached) segment.uncached = true;
    const directive = this.onSegment?.(segment);
    const skip = !!directive?.skip;

    this.log("wait", `wait: ${duration}s`, { index: playIndex, duration, nFrames, startFrame });
    const repeat = !skip && !stopCondition && this.canRepeatWaitFrame();
    this._notifySegmentStart({
      index: playIndex, kind: "wait", startFrame, time: this.time, runTime: duration, frames: nFrames,
      animations: [], config: stopCondition ? { stopCondition: true } : frozen ? { frozenFrame: true } : {}, skipped: skip,
    });

    for (let f = 0; f < nFrames; f++) {
      if (!frozen) {
        // When the frame can be repeated nothing has an updater: there is no need to look again for each frame.
        if (!repeat || f === 0) this.updateMobjects(dt);
        this._tickTasks(dt);
        this._updateSelf(dt);
      }
      this.time += dt;
      if (skip && !this._skipping) { this._clockTick(true); this.frameCount++; }
      else await this._emitSegmentFrame(repeat && f > 0);
      if (stopCondition) {
        this._inStopCondition = true;
        try { if (stopCondition()) break; } finally { this._inStopCondition = false; }
      }
    }
    if (nFrames === 0) {
      if (!frozen) {
        this.updateMobjects(duration);
        this._tickTasks(duration);
        this._updateSelf(duration);
      }
      this.time += duration;
    }
    const waitRecord: PlayRecord = { index: playIndex, kind: "wait", hash, startFrame, endFrame: this.frameCount };
    if (segment.uncached) waitRecord.uncached = true;
    this.playRecords.push(waitRecord);
    this._notifySegmentEnd(waitRecord);
    return this;
  }

  /**
   * Hold at a NAMED time event (Motion Canvas's `waitUntil`). The hold
   * duration is `timeEvents[name]` from SceneConfig when present, else
   * `fallbackDuration` — the config map is the editor-less equivalent of
   * MC's draggable events: retime a scene without touching construct().
   */
  async waitUntil(name: string, fallbackDuration?: number): Promise<this>;
  /**
   * Hold until `stopCondition()` returns true, checked after each frame, and
   * for `maxTime` seconds at the latest (ManimGL's `wait_until`; default 60).
   * The same as `wait(maxTime, { stopCondition })`: see {@link Scene.wait}
   * for how such a hold is cached (it is not) and skipped.
   */
  async waitUntil(stopCondition: () => boolean, maxTime?: number): Promise<this>;
  async waitUntil(name: string | (() => boolean), fallbackDuration?: number): Promise<this> {
    if (typeof name === "function") return this.wait(fallbackDuration ?? 60, { stopCondition: name });
    fallbackDuration ??= 1;
    const duration = this.timeEvents[name] ?? fallbackDuration;
    this.timeEventRecords.push({ name, time: this.time, duration });
    this.log("waitUntil", `waitUntil: ${name} (${duration}s)`, { name, duration });
    if (duration <= 0) return this;
    return this.wait(duration);
  }

  /**
   * Start a BACKGROUND task (Motion Canvas's `spawn`): a generator yielding
   * animation steps that advance alongside the foreground play()/wait()
   * frames. Yield an Animation to run it, or a number to idle that many
   * seconds. The task only progresses while frames are being emitted (it is
   * ticked by the same clock as updaters), so it is fully deterministic.
   *
   * ```ts
   * const orbit = scene.spawn(function* () {
   *   while (true) yield new Rotate(dot, { angle: Math.PI, runTime: 2 });
   * });
   * await scene.play(...foreground...);
   * orbit.cancel();
   * ```
   */
  spawn(source: (() => Iterator<any> | Iterable<any>) | Iterator<any> | Iterable<any>): TaskHandle {
    let it: Iterator<any>;
    const resolved = typeof source === "function" ? (source as () => any)() : source;
    if (resolved && typeof (resolved as any)[Symbol.iterator] === "function") {
      it = (resolved as Iterable<any>)[Symbol.iterator]();
    } else {
      it = resolved as Iterator<any>;
    }
    const task: BackgroundTask = { iterator: it, current: null, done: false, onDone: [], stepping: false, returnPending: false };
    this._tasks.push(task);
    const finish = () => this._finishTask(task);
    return {
      cancel: () => {
        if (task.done) return;
        finish();
        // Run the generator's `finally` blocks, once. A generator that is
        // executing right now (a task cancelling itself) cannot be returned
        // re-entrantly; _tickTasks does it as soon as its step comes back.
        if (task.stepping) task.returnPending = true;
        else task.iterator.return?.();
      },
      join: async () => {
        while (!task.done) await this.wait(1 / this.fps);
      },
      get done() { return task.done; },
    };
  }

  /** Sugar over spawn(): run `factory()`'s animation forever (MC's infinite
   *  `loop`). Cancel the returned handle to stop it. */
  loopForever(factory: () => any): TaskHandle {
    return this.spawn(function* () {
      for (;;) yield factory();
    });
  }

  private _finishTask(task: BackgroundTask): void {
    if (task.done) return;
    task.done = true;
    for (const cb of task.onDone) cb();
    task.onDone.length = 0;
  }

  /**
   * End every live background task the way cancel() does: mark it done and
   * call its generator's `return()` once, so `finally` blocks run. Called when
   * the scene itself ends (render()/runConstruct() and the render paths built
   * on them), never at the end of a play(): a task may outlive a play(). Every
   * task is cancelled even if one `finally` throws; the first such error is
   * rethrown afterwards. Idempotent.
   */
  dispose(): void {
    let failed = false;
    let error: unknown;
    for (const task of this._tasks.slice()) {
      if (task.done) continue;
      this._finishTask(task);
      try {
        if (task.stepping) task.returnPending = true;
        else task.iterator.return?.();
      } catch (e) {
        if (!failed) { failed = true; error = e; }
      }
    }
    this._tasks = this._tasks.filter((t) => !t.done);
    if (failed) throw error;
  }

  // Advance every live background task by dt: pull the next step from its
  // iterator when idle, interpolate the current animation, finish and move
  // on when it completes. Runs from the play()/wait() frame loops right
  // after updateMobjects — background tasks are clocked exactly like
  // updaters and never emit frames themselves.
  private _tickTasks(dt: number): void {
    if (this._tasks.length === 0) return;
    for (const task of this._tasks) {
      if (task.done) continue;
      let budget = dt;
      let pulls = 0;
      // A step can complete mid-frame; the remainder of the frame flows into
      // the next step so long chains don't drift by a frame per step. The
      // pull cap breaks a generator that yields zero-duration steps forever
      // (`while (true) yield 0;`) instead of hanging the frame loop.
      try {
        while (budget > 1e-12 && !task.done && pulls < 1000) {
          if (!task.current) {
            pulls++;
            task.stepping = true;
            let next: IteratorResult<any>;
            try {
              next = task.iterator.next();
            } catch (e) {
              // A generator that threw is finished (iterator protocol): mark the
              // task done so the error surfaces once, not on every later frame.
              // return() is NOT called: there is nothing left to unwind.
              task.stepping = false;
              task.returnPending = false;
              task.current = null;
              this._finishTask(task);
              throw e;
            }
            task.stepping = false;
            if (task.returnPending) {
              // cancel() ran during this step: finish the generator now.
              task.returnPending = false;
              if (!next.done) task.iterator.return?.();
              break;
            }
            if (next.done) {
              this._finishTask(task);
              break;
            }
            const step = next.value;
            if (typeof step === "number") {
              task.current = { runTime: Math.max(0, step), elapsed: 0 };
            } else if (step && typeof step.begin === "function") {
              const anim = step._isAnimateBuilder ? step.build() : step;
              addAnimated(this, [anim]);
              anim._enterScene?.(this);
              anim.begin();
              enterScene(this, anim);
              task.current = { anim, runTime: Math.max(anim.runTime ?? 0, 0), elapsed: 0 };
            } else if (step && step._isAnimateBuilder) {
              const anim = step.build();
              addAnimated(this, [anim]);
              anim._enterScene?.(this);
              anim.begin();
              enterScene(this, anim);
              task.current = { anim, runTime: Math.max(anim.runTime ?? 0, 0), elapsed: 0 };
            } else {
              // Unknown step (null/undefined/other): skip it.
              task.current = { runTime: 0, elapsed: 0 };
            }
          }
          const cur = task.current!;
          const advance = Math.min(budget, cur.runTime - cur.elapsed);
          cur.elapsed += advance;
          budget -= advance;
          if (cur.anim) {
            const alpha = cur.runTime === 0 ? 1 : Math.min(1, cur.elapsed / cur.runTime);
            cur.anim.interpolate(alpha);
          }
          if (cur.elapsed >= cur.runTime - 1e-12) {
            if (cur.anim) {
              cur.anim.finish();
              leaveScene(this, cur.anim);
            }
            task.current = null;
          }
        }
      } catch (e) {
        if (!task.done) {
          // An animation step (begin/interpolate/finish) threw: the generator
          // itself did not, so finish the task and unwind it once like cancel().
          task.current = null;
          this._finishTask(task);
          try { task.iterator.return?.(); } catch { /* the step error wins */ }
        }
        throw e;
      }
    }
    // Drop finished tasks so a long render doesn't accumulate dead entries.
    this._tasks = this._tasks.filter((t) => !t.done);
  }

  // Add mobjects and show them for a moment (manim's self.add + a frame).
  async pause(duration = 0.5): Promise<this> {
    return this.wait(duration);
  }

  // Full run: emit an initial frame, then the user's construct().
  async render(): Promise<this> {
    // A scene run (see "Scene runs" in core/noise.ts): nested in
    // runConstruct()'s, or on its own when called directly.
    await runAndDispose(this, () => inSceneRun(() => { startRandom(this.randomSeed); return this.construct(); }));
    this.finalizeSections();
    return this;
  }
}

/**
 * Run `fn` (a scene run), then dispose the scene's still-live background tasks
 * (see Scene.dispose()). If `fn` threw, tasks are still disposed but that
 * error wins over any error from a `finally`.
 */
export async function runAndDispose(scene: Scene, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    try { scene.dispose(); } catch { /* the run's own error wins */ }
    throw e;
  }
  scene.dispose();
}

export { fnv1a };

/**
 * Fingerprint the render-time config that affects final pixel output but is
 * invisible to hashAnimations() above (which only looks at animation/mobject
 * content): resolution, background, fps, transparency, and (for a 3D camera)
 * orientation/zoom/rasterizer settings AT render() CALL TIME.
 *
 * Confirmed bug this fixes: node.ts/node-parallel.ts's partial-segment cache
 * used to key solely off hashAnimations()'s content hash, so re-rendering the
 * identical scene code with a different background/resolution/3D camera
 * setting (or this session's new camera.superSample anti-aliasing option)
 * silently reused a stale cached segment from a run with different config --
 * e.g. asking for a blue background produced red output, because a cached
 * red segment matched the (config-blind) content hash. Salting every partial
 * filename with this fingerprint's return value fixes that.
 *
 * Deliberately shared between node.ts and node-parallel.ts (rather than each
 * computing its own) so both cache paths stay byte-compatible, matching the
 * existing "single source of truth" convention for their partial files
 * (see node-parallel.ts's own header comment).
 *
 * Camera state that changes during the scene is in each segment's own key
 * (hashAnimations()).
 */
export function computeRenderConfigHash(config: {
  pixelWidth: number;
  pixelHeight: number;
  background: string;
  fps: number;
  transparent?: boolean;
  camera?: any;
}): string {
  const parts: any[] = [config.pixelWidth, config.pixelHeight, config.background, config.fps, !!config.transparent];
  const c = config.camera;
  if (c && typeof c.projectionDepth === "function") {
    parts.push(
      c.phi, c.theta, c.gamma ?? 0, c.zoom ?? 1, c.superSample ?? 1,
      !!c.disableZBuffer, !!c.flatShading, c.focalDistance ?? "",
    );
  }
  // Camera-motion effects registered before render start (appended only when
  // present, so the hash of an effect-free camera is unchanged).
  const fx = c?.effectsFingerprint?.();
  if (fx) parts.push(`camfx:${fx}`);
  return fnv1a(parts.join("|"));
}

// JSON.stringify with recursively-sorted object keys, so two params objects
// with the same contents in different insertion order hash identically.
function stableStringify(value: any): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/**
 * Fingerprint a render's scene params for the partial-segment cache key.
 * Params change what construct() builds, but hashAnimations() can miss that
 * (e.g. a param used only in a raster label) — and two personalized renders
 * writing to the same output directory MUST NOT collide on cached partials.
 * Shared by node.ts and node-parallel.ts the same way computeRenderConfigHash
 * is, so parallel and sequential partials stay interchangeable.
 */
export function computeParamsHash(params: Record<string, any>): string {
  return fnv1a(stableStringify(params));
}
