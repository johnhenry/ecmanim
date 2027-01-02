// Seek: random access to any frame of a scene by time.
//
// A scene's construct() is an imperative script, so the only faithful way to
// know what the scene looks like at time t is to run that script up to t (the
// existing `sampleSceneAt()` in orchestrate.ts does exactly that, once per
// query). `recordScene()` runs it ONCE with no rasterization and keeps a frozen
// copy of the scene (its top-level mobjects plus the camera) for the frames
// you ask for. After that, the state at any recorded time is an O(log n)
// lookup, so a renderer can draw frame 812, then frame 3, then frame 400,
// without replaying anything. This is the "frame = f(t)" contract the
// pipeline's per-layer seek(t) / renderFrame(t) builds on.
//
// Isomorphic: nothing here touches canvas or the filesystem. The Node seeker
// (createFrameSeeker / renderFrameAt in src/node.ts) rasterizes snapshots with
// the same CanvasRenderer that render() uses, so a seeked frame is
// byte-identical to the same frame reached by playing through.

import { Scene } from "./Scene.ts";
import type { SceneFrameInfo } from "./Scene.ts";
import { makeScene, runConstruct } from "./orchestrate.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { dropHidden } from "../core/drawn_parts.ts";

/** One frozen frame of a recorded scene. */
export interface SceneSnapshot {
  /** Output frame index (0-based, same numbering as a rendered sequence). */
  frame: number;
  /** Scene clock time the frame shows, in seconds. */
  time: number;
  /** Deep copies of the scene's top-level mobjects at that frame, in draw order. */
  mobjects: Mobject[];
  /** A copy of the scene camera at that frame (null when the scene has none). */
  camera: any;
}

/** Which frames a recording keeps a snapshot of. */
export type KeepFrames = "all" | number[] | ((frame: number, time: number) => boolean);

export interface RecordSceneOptions {
  /** Frames per second (default 30). */
  fps?: number;
  /** Camera passed to the Scene constructor (a Scene subclass may replace it). */
  camera?: any;
  /** Scene params, as render() takes them. */
  params?: Record<string, any>;
  /** Which frames to keep (default "all"). Frame times are always recorded. */
  keep?: KeepFrames;
  /**
   * Stop running construct() once every frame in `keep` (a non-empty array)
   * has been captured. Default true; ignored for "all", [] or a predicate.
   */
  stopEarly?: boolean;
  /** Called once with the Scene after it is constructed and before construct() runs. */
  onScene?: (scene: Scene) => void;
  /**
   * Build the Scene to drive instead of constructing one from fps/camera/
   * params (a backend uses this to hand over a Scene wired to its camera).
   * snapshotSceneAt() may call it twice (see there).
   */
  sceneFactory?: () => Scene | Promise<Scene>;
}

/** The result of {@link recordScene}: frame times plus the kept snapshots. */
export interface SceneRecording {
  fps: number;
  /** Scene clock time of every frame produced, by frame index. */
  frameTimes: number[];
  /** Number of frames the scene produced (or produced before an early stop). */
  readonly frameCount: number;
  /** Scene duration in seconds (clock time of the last frame; 0 if none). */
  readonly duration: number;
  /** True when construct() was stopped early because every kept frame was captured. */
  stoppedEarly: boolean;
  /** The Scene object that was driven (its final state). */
  scene: Scene;
  /** Index of the frame showing scene time `t`: the last frame whose time is <= t, clamped to [0, frameCount-1]. */
  frameIndexAt(t: number): number;
  /** The kept snapshot for `frame`, or undefined when that frame wasn't kept. */
  snapshot(frame: number): SceneSnapshot | undefined;
  /** The kept snapshot for the frame showing time `t` (see frameIndexAt). */
  snapshotAt(t: number): SceneSnapshot | undefined;
}

// Private sentinel for the early stop (never escapes recordScene).
class RecordingDone {}

const EPS = 1e-9;

/** Copy a camera so later mutation of the live camera can't change the snapshot. */
/** @internal Call the result before each round of a loop: from the second one on it puts `camera` back to where it is now. */
export function cameraRounds(camera: any): () => void {
  const first = snapshotCamera(camera);
  let round = 0;
  return () => {
    if (!round++) return;
    for (const key of Object.keys(camera)) if (!(key in first)) delete camera[key];
    Object.assign(camera, snapshotCamera(first));
  };
}

export function snapshotCamera(camera: any): any {
  if (!camera) return camera ?? null;
  const c = Object.create(Object.getPrototypeOf(camera));
  for (const key of Object.keys(camera)) {
    const v = camera[key];
    if (Array.isArray(v)) {
      c[key] = v.map((x: any) => (Array.isArray(x) ? x.slice() : x && typeof x === "object" ? { ...x } : x));
    } else if (v && typeof v === "object" && typeof v.copy === "function" && Array.isArray(v.points)) {
      // A mobject-valued field (MovingCameraScene's camera.frame).
      c[key] = v.copy();
    } else {
      c[key] = v;
    }
  }
  return c;
}

/** Deep-copy the scene's top-level mobjects (draw order preserved). */
export function snapshotMobjects(mobjects: Mobject[]): Mobject[] {
  const copies = mobjects.map((m) => m.copy());
  // copy() keeps references to other mobjects as they are. A ZoomedScene's
  // display draws its zoomed camera's frame (`_sourceFrame`), which moves on
  // later frames: point the copy at the frame's copy in this snapshot.
  let pairs: Map<Mobject, Mobject> | null = null;
  const visit = (o: Mobject, c: Mobject) => {
    if ((o as any)._sourceFrame) {
      if (!pairs) {
        pairs = new Map();
        const walk = (a: Mobject, b: Mobject) => { pairs!.set(a, b); a.submobjects.forEach((s, i) => walk(s, b.submobjects[i])); };
        mobjects.forEach((m, i) => walk(m, copies[i]));
      }
      const src = (o as any)._sourceFrame;
      (c as any)._sourceFrame = pairs.get(src) ?? src.copy();
    }
    o.submobjects.forEach((s, i) => visit(s, c.submobjects[i]));
  };
  mobjects.forEach((m, i) => visit(m, copies[i]));
  return dropHidden(mobjects, copies);
}

/** Binary search: index of the last time <= t (clamped to the valid range). */
export function frameIndexAtTime(frameTimes: number[], t: number): number {
  const n = frameTimes.length;
  if (n === 0) return -1;
  if (!(t >= frameTimes[0] - EPS)) return 0;
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frameTimes[mid] <= t + EPS) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function buildScene(sceneOrConstruct: any, fps: number, options: RecordSceneOptions): Scene {
  return makeScene(sceneOrConstruct, {
    fps,
    ...(options.camera !== undefined ? { camera: options.camera } : {}),
    ...(options.params !== undefined ? { params: options.params } : {}),
  });
}

/**
 * Run a scene's construct() once, without drawing anything, and keep a frozen
 * snapshot of the frames you ask for. The returned recording answers "what
 * does the scene look like at time t" in O(log n) with no replay.
 *
 * ```ts
 * const rec = await recordScene(MyScene, { fps: 30 });
 * const snap = rec.snapshotAt(2.5);   // mobjects + camera as of t = 2.5s
 * ```
 *
 * Snapshots are deep copies, so memory grows with frames kept x scene size;
 * pass `keep` (an array of frame indices or a predicate) for long scenes.
 */
export async function recordScene(sceneOrConstruct: any, options: RecordSceneOptions = {}): Promise<SceneRecording> {
  const fps = options.fps ?? 30;
  const keep = options.keep ?? "all";
  const keepSet = Array.isArray(keep) ? new Set(keep.map((f) => Math.floor(f))) : null;
  const stopEarly = keepSet != null && keepSet.size > 0 && (options.stopEarly ?? true);
  const wants = (frame: number, time: number): boolean =>
    keep === "all" ? true : keepSet ? keepSet.has(frame) : (keep as (f: number, t: number) => boolean)(frame, time);

  const scene = options.sceneFactory ? await options.sceneFactory() : buildScene(sceneOrConstruct, fps, options);
  options.onScene?.(scene);

  const frameTimes: number[] = [];
  const snapshots = new Map<number, SceneSnapshot>();
  let remaining = keepSet ? keepSet.size : Infinity;

  // The frameHandler receives the exact list the renderer would draw (a
  // ThreeDScene depth-sorts before handing it over), so copy THAT list.
  scene.frameHandler = async (mobjects: Mobject[], frame: number, time: number) => {
    frameTimes[frame] = time;
    if (wants(frame, time) && !snapshots.has(frame)) {
      snapshots.set(frame, { frame, time, mobjects: snapshotMobjects(mobjects), camera: snapshotCamera(scene.camera) });
      if (keepSet && --remaining <= 0 && stopEarly) throw new RecordingDone();
    }
  };
  // Skipped frames (a backend skip directive) still advance the clock; keep
  // their times so frame indices line up with a full render.
  scene.observe({
    frame(info: SceneFrameInfo) {
      if (info.skipped) frameTimes[info.frame] = info.time;
    },
  });

  let stoppedEarly = false;
  try {
    await runConstruct(sceneOrConstruct, scene, options.params);
  } catch (e) {
    if (!(e instanceof RecordingDone)) throw e;
    stoppedEarly = true;
  }
  // A scene that never emitted a frame (construct() only add()s) still
  // renders one frame of its final state: render() does this with
  // emitFrame(), so do the same and keep frame indices aligned.
  if (!stoppedEarly && frameTimes.length === 0) {
    try { await scene.emitFrame(); } catch (e) { if (!(e instanceof RecordingDone)) throw e; }
  }

  const recording: SceneRecording = {
    fps: scene.fps,
    frameTimes,
    get frameCount() { return frameTimes.length; },
    get duration() { return frameTimes.length ? frameTimes[frameTimes.length - 1] : 0; },
    stoppedEarly,
    scene,
    frameIndexAt: (t: number) => frameIndexAtTime(frameTimes, t),
    snapshot: (frame: number) => snapshots.get(frame),
    snapshotAt: (t: number) => snapshots.get(frameIndexAtTime(frameTimes, t)),
  };
  return recording;
}

/**
 * Snapshot the single frame showing scene time `t` (the last frame whose time
 * is <= t; frame 0 when t is before the first frame), running construct() only
 * as far as that frame and drawing nothing. Cheaper than recordScene() when
 * you need one frame: only the latest candidate is kept, and construct() stops
 * as soon as the clock passes t.
 */
export async function snapshotSceneAt(sceneOrConstruct: any, t: number, options: RecordSceneOptions = {}): Promise<SceneSnapshot> {
  if (typeof t !== "number" || Number.isNaN(t)) throw new TypeError(`snapshotSceneAt: t must be a number of seconds (got ${t})`);
  const fps = options.fps ?? 30;
  // A frame step is always < 1.5/fps when a segment rounds its own length and
  // at most 2/fps on the frame grid, so the last frame at or before t is
  // within 3/fps of t: copy only those.
  const first = await snapshotPass(sceneOrConstruct, t, fps, options, 3);
  if (first) return first;
  // t is past the end and the final frame fell outside the window: one more
  // pass that keeps every candidate (rare; only for out-of-range t).
  return (await snapshotPass(sceneOrConstruct, t, fps, options, Infinity))!;
}

async function snapshotPass(
  sceneOrConstruct: any, t: number, fps: number, options: RecordSceneOptions, framesBack: number,
): Promise<SceneSnapshot | null> {
  const scene = options.sceneFactory ? await options.sceneFactory() : buildScene(sceneOrConstruct, fps, options);
  options.onScene?.(scene);
  const span = framesBack / scene.fps;
  let latest: SceneSnapshot | null = null;
  let emitted = false;
  scene.frameHandler = async (mobjects: Mobject[], frame: number, time: number) => {
    emitted = true;
    if ((time <= t + EPS && time > t - span) || (latest == null && time > t + EPS)) {
      latest = { frame, time, mobjects: snapshotMobjects(mobjects), camera: snapshotCamera(scene.camera) };
    }
    if (time > t + EPS) throw new RecordingDone();
  };
  try {
    await runConstruct(sceneOrConstruct, scene, options.params);
  } catch (e) {
    if (!(e instanceof RecordingDone)) throw e;
  }
  if (latest == null && !emitted) {
    // A scene that never emitted a frame renders one frame of its final
    // state, emitted the way render() emits it (emitFrame() runs the clock
    // hooks and hands over the backend's draw order).
    scene.frameHandler = async (mobjects: Mobject[], frame: number, time: number) => {
      latest = { frame, time, mobjects: snapshotMobjects(mobjects), camera: snapshotCamera(scene.camera) };
    };
    await scene.emitFrame();
  }
  return latest;
}
