// Timeline recorder: compiles what a scene actually did into keyframe tracks.
//
// Attached to a Scene as a SceneObserver, it samples every top-level mobject
// (a "layer") once per frame -- position, size, opacity, paint -- and, when the
// run ends, compresses each channel into the fewest keyframes that reproduce
// the sampled values:
//   * a channel that doesn't change is one key;
//   * a play() segment whose values follow one of its animations' rate
//     functions becomes two keys, `{t0, a}` and `{t1, b, ease: "smooth"}`;
//   * anything else (updaters, physics, spawn()ed tasks, camera moves) is
//     baked: linear keys simplified with Ramer-Douglas-Peucker, within a
//     small per-channel tolerance.
// Function tracks registered with scene.functionTrack() are recorded as
// `kind: "function"` with their code reference and per-frame samples.
//
// The result is a plain object matching the timeline JSON Schema v0.1.0
// (packages/timeline-schema). Times are scene-clock seconds; frame i of the
// rendered output shows `firstFrameTime + i / fps` (one frame after the clock
// starts, as ecmanim has always emitted frames).
//
// Isomorphic: no filesystem access here (src/node.ts writes the file).

import type { Scene, SceneObserver, SceneSegmentStart, SceneFrameInfo, PlayRecord } from "../scene/Scene.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { RATE_FUNCTIONS } from "../animation/rate_functions.ts";
import { registry } from "../plugins/registry.ts";
import type { TimeRef } from "./markers.ts";

export const TIMELINE_SCHEMA_VERSION = "0.1.0";

type Value = number | number[] | string;

/** One keyframe in timeline.json. `ease` eases the segment arriving at this key. */
export interface TimelineKey {
  t: number;
  v: Value;
  ease?: string;
  easeOut?: string;
}

export interface TimelineKeyframesTrack {
  kind: "keyframes";
  keys: TimelineKey[];
}

export interface TimelineFunctionTrack {
  kind: "function";
  ref?: { module: string; export: string };
  sampleRate: number;
  keys: TimelineKey[];
}

export type TimelineTrack = TimelineKeyframesTrack | TimelineFunctionTrack;

export interface TimelineLayer {
  id: string;
  type: string;
  name?: string;
  source?: Record<string, any>;
  timeRange: [TimeRef, TimeRef];
  tracks: Record<string, TimelineTrack>;
  blend: string;
  mask: null | { layer: string; mode?: string; invert?: boolean };
}

export interface TimelineSegment {
  index: number;
  kind: "play" | "wait";
  start: number;
  end: number;
  animations?: string[];
  at?: TimeRef;
  offset?: number;
  until?: TimeRef;
}

export interface TimelineDocument {
  schemaVersion: string;
  generator?: { name: string; version?: string };
  fps: number;
  duration: number;
  frameCount: number;
  firstFrameTime: number;
  size?: { width: number; height: number };
  frame?: { width: number; height: number };
  markers: Array<{ id: string; t: number; label?: string }>;
  segments: TimelineSegment[];
  layers: TimelineLayer[];
}

/** Options for {@link TimelineRecorder}. */
export interface TimelineRecorderOptions {
  /**
   * Leave out the frames and segments a backend skipped (`info.skipped`), so
   * the timeline describes only the frames that reach the output. Use it when
   * skipped frames are not in the video, as with an animation range
   * (`fromAnimationNumber`/`uptoAnimationNumber`, CLI `-n`). Times stay
   * scene-clock seconds; `firstFrameTime`, `frameCount` and `duration` then
   * describe the emitted frames. Default false: every clock tick is recorded,
   * skipped or not (a cached segment is skipped but still in the video).
   */
  omitSkippedFrames?: boolean;
}

export interface TimelineBuildOptions {
  generator?: { name: string; version?: string };
  /** Output size in pixels, recorded as `size`. */
  size?: { width: number; height: number };
}

interface LayerRec {
  mob: Mobject;
  order: number;          // first-appearance order (frame, then index)
  firstFrame: number;
  zIndex: number;
  frames: number[];       // frame indices where present
  samples: Array<Record<string, Value>>; // parallel to frames
  starts: Map<number, Record<string, Value>>; // segment index -> begin() state
  fnTracks: Map<string, { ref?: { module: string; export: string }; keys: TimelineKey[] }>;
}

const ROUND = 1e6;
const round = (x: number) => Math.round(x * ROUND) / ROUND;

// Per-channel tolerances for compression (world units, 0..1, or 0..255 RGB).
const TOL = { color: 0.75, default: 5e-4 };
const tolFor = (channel: string) => (/color/i.test(channel) ? TOL.color : TOL.default);

function toHex(c: any): string | undefined {
  if (!c) return undefined;
  const r = c.r ?? c[0], g = c.g ?? c[1], b = c.b ?? c[2];
  if (typeof r !== "number") return undefined;
  const scale = c.r != null ? 255 : 1; // Color stores 0..1 channels
  const h = (x: number) => Math.max(0, Math.min(255, Math.round(x * scale))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function rgbOf(c: any): number[] | undefined {
  const hex = toHex(c);
  if (!hex) return undefined;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function family(m: any): any[] {
  return typeof m.getFamily === "function" ? m.getFamily() : [m];
}

function drawable(m: any): any[] {
  return family(m).filter((x) => (Array.isArray(x.points) && x.points.length > 0) || x.image != null);
}

// Sample one layer's channels. Colors are sampled as RGB triplets (0..255) for
// fitting and written as #rrggbb.
function sampleLayer(m: any): Record<string, Value> {
  const out: Record<string, Value> = {};
  const leaves = drawable(m);
  if (leaves.length > 0 || (m.points?.length ?? 0) > 0) {
    try {
      const c = m.getCenter();
      const w = m.getWidth(), h = m.getHeight();
      // Degenerate geometry (no points, NaN) has no position to record.
      if ([c[0], c[1], c[2] ?? 0, w, h].every(Number.isFinite)) {
        out.position = [round(c[0]), round(c[1]), round(c[2] ?? 0)];
        out.width = round(w);
        out.height = round(h);
      }
    } catch { /* a mobject without geometry */ }
  }
  let alpha = 0;
  for (const l of leaves) {
    const base = l.opacity ?? 1;
    const a = l.image != null ? base : Math.max(l.fillOpacity ?? 0, (l.strokeWidth ?? 0) > 0 ? (l.strokeOpacity ?? 0) : 0) * base;
    if (a > alpha) alpha = a;
  }
  out.opacity = round(alpha);
  const v = leaves.find((l) => l.fillColor != null || l.strokeColor != null);
  if (v) {
    const fc = rgbOf(v.fillColor); if (fc) out.fillColor = fc;
    const sc = rgbOf(v.strokeColor); if (sc) out.strokeColor = sc;
    if (typeof v.fillOpacity === "number") out.fillOpacity = round(v.fillOpacity);
    if (typeof v.strokeOpacity === "number") out.strokeOpacity = round(v.strokeOpacity);
    if (typeof v.strokeWidth === "number") out.strokeWidth = round(v.strokeWidth);
    if (typeof v.strokeEnd === "number") out.strokeEnd = round(v.strokeEnd);
  }
  if (typeof m.sourceTimeAt === "function") {
    const st = m.sourceTimeAt();
    if (typeof st === "number") out.sourceTime = round(st);
  }
  return out;
}

const isColor = (ch: string) => /color/i.test(ch);

function dist(a: Value, b: Value): number {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b);
  if (Array.isArray(a) && Array.isArray(b)) {
    let d = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i++) d = Math.max(d, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
    return d;
  }
  return a === b ? 0 : Infinity;
}

function lerpV(a: Value, b: Value, u: number): Value {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * u;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => x + ((b[i] ?? 0) - x) * u);
  return u < 1 ? a : b;
}

function rateFuncName(fn: any): string | undefined {
  if (typeof fn !== "function") return undefined;
  for (const [name, f] of registry.rateFunctions) if (f === fn) return name;
  for (const [name, f] of Object.entries(RATE_FUNCTIONS)) if (f === fn) return name;
  return undefined;
}

interface SegRec {
  index: number;
  kind: "play" | "wait";
  start: number;
  end: number;
  eases: Array<{ name: string; fn: (t: number) => number }>;
  animations: string[];
  config: Record<string, any>;
}

/** Ramer-Douglas-Peucker on (t, value) points; keeps endpoints. */
function simplify(pts: Array<[number, Value]>, tol: number): Array<[number, Value]> {
  if (pts.length <= 2) return pts;
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [t0, v0] = pts[i], [t1, v1] = pts[j];
    let worst = -1, wd = tol;
    for (let k = i + 1; k < j; k++) {
      const u = t1 === t0 ? 0 : (pts[k][0] - t0) / (t1 - t0);
      const d = dist(pts[k][1], lerpV(v0, v1, u));
      if (d > wd) { wd = d; worst = k; }
    }
    if (worst >= 0) { keep[worst] = true; stack.push([i, worst], [worst, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}

const outValue = (ch: string, v: Value): Value =>
  isColor(ch) && Array.isArray(v) ? `#${v.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}` : v;

/**
 * Compile one channel's samples into keys. `windows` are the play()/wait()
 * segments (start value from begin(), samples after it); samples outside any
 * segment form their own windows.
 */
function compileChannel(
  ch: string, times: number[], values: Value[], segs: SegRec[], starts: (seg: number) => Value | undefined,
): TimelineKey[] {
  const tol = tolFor(ch);
  const keys: TimelineKey[] = [];
  // Keys at the same time merge, except a jump: `force` adds a second key at
  // the same t (the first is the value at t, the second the value right after).
  const push = (t: number, v: Value, ease?: string, force = false) => {
    const last = keys[keys.length - 1];
    if (!force && last && Math.abs(last.t - t) < 1e-9) { last.v = v; if (ease) last.ease = ease; return; }
    const k: TimelineKey = { t: round(t), v };
    if (ease && ease !== "linear") k.ease = ease;
    keys.push(k);
  };
  let cur: Value | undefined;
  let lastT = -Infinity;
  const emitRun = (pts: Array<[number, Value]>, seg?: SegRec) => {
    if (pts.length === 0) return;
    const [t0, a] = pts[0];
    const changed = pts.some(([, v]) => cur === undefined || dist(v, cur) > tol);
    // An unchanged run still holds the value up to its end.
    if (!changed) { lastT = pts[pts.length - 1][0]; return; }
    if (cur !== undefined && dist(a, cur) > tol) {
      // A jump at t0 (a value set between segments, or begin() resetting it):
      // the old value holds through t0, the new one starts right after.
      const lk = keys[keys.length - 1];
      if (!lk || lk.t < t0 - 1e-9) push(t0, cur);
      push(t0, a, undefined, true);
    } else {
      // Hold the previous value up to the start of this run.
      if (cur !== undefined && lastT < t0 - 1e-9) push(t0, cur);
      // Key the run's start when the last key is earlier, so an eased run
      // starts at t0 rather than at the previous key.
      const lastKey = keys[keys.length - 1];
      if (cur === undefined || !lastKey || lastKey.t < t0 - 1e-9) push(t0, a);
    }
    const [t1, b] = pts[pts.length - 1];
    if (pts.every(([, v]) => dist(v, a) <= tol)) { cur = a; lastT = t1; return; }
    if (pts.length >= 2 && seg && t1 > t0) {
      for (const e of [...seg.eases, { name: "linear", fn: (x: number) => x }]) {
        let ok = true;
        for (const [t, v] of pts) {
          const u = e.fn((t - t0) / (t1 - t0));
          if (dist(v, lerpV(a, b, u)) > tol) { ok = false; break; }
        }
        if (ok) { push(t1, b, e.name); cur = b; lastT = t1; return; }
      }
    }
    const simp = simplify(pts, tol);
    for (const [t, v] of simp.slice(1)) push(t, v);
    cur = b; lastT = t1;
  };
  let si = 0;
  let free: Array<[number, Value]> = [];
  const flushFree = () => { if (free.length) { emitRun(free); free = []; } };
  let i = 0;
  while (i < times.length) {
    while (si < segs.length && segs[si].end < times[i] - 1e-9) si++;
    const seg = segs[si];
    if (seg && times[i] > seg.start + 1e-9 && times[i] <= seg.end + 1e-9) {
      flushFree();
      const pts: Array<[number, Value]> = [];
      const sv = starts(seg.index);
      if (sv !== undefined) pts.push([seg.start, sv]);
      while (i < times.length && times[i] <= seg.end + 1e-9) { pts.push([times[i], values[i]]); i++; }
      emitRun(pts, seg);
      si++;
    } else {
      free.push([times[i], values[i]]);
      i++;
    }
  }
  flushFree();
  if (keys.length === 0 && values.length) push(times[0], values[0]);
  return keys.map((k) => ({ ...k, v: outValue(ch, k.v) }));
}

function slug(s: string): string {
  return s.replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").replace(/-+$/, "") || "layer";
}

/** Whether the parts of `a` run at different times, so that its rate function is not the easing of each. */
function isStaggered(a: any): boolean {
  // A group's timing is worked out when it is built; a lagRatio set later does not change it.
  if (Array.isArray(a?.timings)) return a.timings.some((t: any) => t.start > 0);
  return a?.lagRatio > 0 && a.usesSubmobjectStagger?.() !== false;
}

/** Records a scene run into a timeline document (see recordTimeline()). */
export class TimelineRecorder implements SceneObserver {
  scene: Scene;
  private _layers = new Map<Mobject, LayerRec>();
  private _segs: SegRec[] = [];
  private _frameTimes: number[] = [];
  private _detach: () => void;
  private _orderCounter = 0;
  // With omitSkippedFrames: scene frame index -> recorded (output) frame index.
  private _omitSkipped: boolean;
  private _outIndex = new Map<number, number>();

  constructor(scene: Scene, options: TimelineRecorderOptions = {}) {
    this.scene = scene;
    this._omitSkipped = !!options.omitSkippedFrames;
    this._detach = scene.observe(this);
  }

  /** Stop recording (the document can still be built). */
  detach(): void {
    this._detach();
  }

  segmentStart(info: SceneSegmentStart): void {
    if (this._omitSkipped && info.skipped) return;
    const eases: SegRec["eases"] = [];
    const animations: string[] = [];
    for (const a of info.animations) {
      animations.push(a?.constructor?.name ?? "Animation");
      const rt = Math.max(0, a?.runTime ?? 0);
      if (Math.abs(rt - info.runTime) < 1e-6 && !isStaggered(a)) {
        const name = rateFuncName(a?.rateFunc);
        if (name && name !== "linear" && !eases.some((e) => e.name === name)) eases.push({ name, fn: a.rateFunc });
      }
    }
    this._segs.push({
      index: info.index, kind: info.kind, start: info.time, end: info.time + info.runTime,
      eases, animations, config: info.config ?? {},
    });
    for (const m of this.scene.mobjects) {
      const sample = this._startSample(m, info.time);
      if (!sample) continue;
      const rec = this._layers.get(m);
      if (rec) rec.starts.set(info.index, sample);
      else this._pendingStart(m, info.index, sample);
    }
  }

  // The state a layer starts a segment in. A clock-driven media layer is
  // judged at the segment's start time, not by its last tick (which can be
  // stale, e.g. before the first frame): off screen it gets no start key.
  private _startSample(m: Mobject, t: number): Record<string, Value> | null {
    const media: any = m;
    if (!media._isMediaLayer || typeof media.sourceTimeAtSceneTime !== "function") return sampleLayer(m);
    const untilT = media.until == null ? null : this.scene.resolveTime(media.until);
    const st = media.sourceTimeAtSceneTime(t, media.startTime(this.scene), untilT);
    if (st == null) return null;
    const sample = sampleLayer(m);
    if (media.image == null) sample.opacity = round(media.opacity ?? 1); // hidden at its last tick
    if (media.provider) sample.sourceTime = round(st);
    return sample;
  }

  // A mobject introduced by begin() (FadeIn, Create) gets its alpha-0 state
  // recorded before it has a frame.
  private _pending = new Map<Mobject, Map<number, Record<string, Value>>>();
  private _pendingStart(m: Mobject, seg: number, sample: Record<string, Value>): void {
    let mm = this._pending.get(m);
    if (!mm) this._pending.set(m, (mm = new Map()));
    mm.set(seg, sample);
  }

  segmentEnd(record: PlayRecord): void {
    const seg = this._segs.find((s) => s.index === record.index);
    if (seg) {
      const lastFrame = this._omitSkipped ? this._outIndex.get(record.endFrame - 1) : record.endFrame - 1;
      const last = lastFrame == null ? undefined : this._frameTimes[lastFrame];
      if (typeof last === "number") seg.end = last;
    }
  }

  frame(info: SceneFrameInfo): void {
    if (this._omitSkipped && info.skipped) return;
    let frame = info.frame;
    if (this._omitSkipped) {
      frame = this._frameTimes.length;
      this._outIndex.set(info.frame, frame);
    }
    this._frameTimes[frame] = info.time;
    info.mobjects.forEach((m, idx) => {
      // A clock-driven media layer outside its time range isn't on screen.
      if ((m as any)._isMediaLayer && (m as any).isShowing?.() === false) return;
      let rec = this._layers.get(m);
      if (!rec) {
        rec = {
          mob: m, order: this._orderCounter++ * 1e4 + idx, firstFrame: frame,
          zIndex: (m as any).zIndex ?? 0, frames: [], samples: [],
          starts: this._pending.get(m) ?? new Map(), fnTracks: new Map(),
        };
        this._pending.delete(m);
        this._layers.set(m, rec);
      }
      rec.frames.push(frame);
      rec.samples.push(sampleLayer(m));
    });
    for (const ft of this.scene.functionTracks) {
      const layer = this._layerOf(ft.target, info.mobjects);
      if (!layer) continue;
      const key = layer.mob === ft.target ? ft.channel : `${slug(ft.target.name || "child")}.${ft.channel}`;
      let t = layer.fnTracks.get(key);
      if (!t) layer.fnTracks.set(key, (t = { ...(ft.ref ? { ref: ft.ref } : {}), keys: [] }));
      let v = ft.fn(info.time);
      if (v && typeof v === "object" && !Array.isArray(v)) v = toHex(v) ?? JSON.stringify(v);
      t.keys.push({ t: round(info.time), v: Array.isArray(v) ? v.map(round) : typeof v === "number" ? round(v) : v });
    }
  }

  private _layerOf(target: Mobject, tops: Mobject[]): LayerRec | undefined {
    for (const m of tops) {
      if (m === target || family(m).includes(target)) return this._layers.get(m);
    }
    return undefined;
  }

  /** Build the timeline document from everything recorded so far. */
  build(options: TimelineBuildOptions = {}): TimelineDocument {
    const scene = this.scene;
    const fps = scene.fps;
    const frameTimes = this._frameTimes;
    const recs = [...this._layers.values()].sort((a, b) => a.zIndex - b.zIndex || a.order - b.order);
    const used = new Map<string, number>();
    const counters = new Map<string, number>();
    const layers: TimelineLayer[] = [];
    const segs = [...this._segs].sort((a, b) => a.start - b.start || a.index - b.index);
    for (const rec of recs) {
      const m: any = rec.mob;
      const ctor = m.constructor?.name ?? "Mobject";
      let id: string;
      if (m.name && m.name !== ctor) id = slug(m.name);
      else {
        const n = (counters.get(ctor) ?? 0) + 1;
        counters.set(ctor, n);
        id = `${slug(ctor.toLowerCase())}-${n}`;
      }
      const dup = used.get(id) ?? 0;
      used.set(id, dup + 1);
      if (dup) id = `${id}-${dup + 1}`;

      const times = rec.frames.map((f) => frameTimes[f]);
      const channels = new Set<string>();
      for (const s of rec.samples) for (const k of Object.keys(s)) channels.add(k);
      const tracks: Record<string, TimelineTrack> = {};
      for (const ch of channels) {
        const ts: number[] = [], vs: Value[] = [];
        rec.samples.forEach((s, i) => { if (s[ch] !== undefined) { ts.push(times[i]); vs.push(s[ch]); } });
        tracks[ch] = {
          kind: "keyframes",
          keys: compileChannel(ch, ts, vs, segs, (segIdx) => rec.starts.get(segIdx)?.[ch]),
        };
      }
      // Presence gaps: a hold-stepped visibility track.
      const vis: TimelineKey[] = [];
      for (let i = 1; i < rec.frames.length; i++) {
        if (rec.frames[i] !== rec.frames[i - 1] + 1) {
          if (vis.length === 0) vis.push({ t: round(times[0]), v: 1, easeOut: "hold" });
          vis.push({ t: round(frameTimes[rec.frames[i - 1] + 1]), v: 0, easeOut: "hold" });
          vis.push({ t: round(times[i]), v: 1, easeOut: "hold" });
        }
      }
      if (vis.length) tracks.visible = { kind: "keyframes", keys: vis };
      for (const [key, ft] of rec.fnTracks) {
        tracks[key] = ft.ref
          ? { kind: "function", ref: ft.ref, sampleRate: fps, keys: ft.keys }
          : { kind: "keyframes", keys: ft.keys.length > 2 ? bakeKeys(ft.keys, tolFor(key)) : ft.keys };
      }
      const isMedia = !!m._isMediaLayer;
      const layer: TimelineLayer = {
        id,
        type: isMedia ? "media" : "ecmanim",
        ...(m.name && m.name !== ctor && slug(m.name) !== m.name ? { name: m.name } : {}),
        ...(isMedia && typeof m.timelineSource === "function" ? { source: m.timelineSource() } : {}),
        timeRange: [round(times[0]), round(times[times.length - 1])],
        tracks,
        blend: typeof m.compositeOperation === "string" && m.compositeOperation !== "source-over" ? m.compositeOperation : "normal",
        mask: null,
      };
      if (!isMedia) (layer as any).class = ctor;
      layers.push(layer);
    }
    const cam: any = scene.camera;
    const doc: TimelineDocument = {
      schemaVersion: TIMELINE_SCHEMA_VERSION,
      ...(options.generator ? { generator: options.generator } : {}),
      fps,
      duration: round(frameTimes.length ? frameTimes[frameTimes.length - 1] : scene.time),
      frameCount: frameTimes.length,
      firstFrameTime: round(frameTimes.length ? frameTimes[0] : 0),
      ...(options.size ? { size: options.size } : {}),
      ...(cam && typeof cam.frameWidth === "number" ? { frame: { width: round(cam.frameWidth), height: round(cam.frameHeight) } } : {}),
      markers: scene.markers.list().map((mk) => ({ ...mk, t: round(mk.t) })),
      segments: segs.map((s) => {
        const out: TimelineSegment = { index: s.index, kind: s.kind, start: round(s.start), end: round(s.end) };
        if (s.animations.length) out.animations = s.animations;
        if (s.config.at != null) out.at = s.config.at;
        if (s.config.offset != null) out.offset = s.config.offset;
        if (s.config.until != null) out.until = s.config.until;
        return out;
      }),
      layers,
    };
    return doc;
  }
}

function bakeKeys(keys: TimelineKey[], tol: number): TimelineKey[] {
  if (keys.some((k) => typeof k.v === "string")) return keys;
  return simplify(keys.map((k) => [k.t, k.v] as [number, Value]), tol).map(([t, v]) => ({ t, v }));
}

/**
 * Start recording a scene's timeline. Attach BEFORE construct() runs; call
 * `.build()` afterwards for the timeline document.
 *
 * ```ts
 * const scene = new MyScene({ fps: 30 });
 * const rec = recordTimeline(scene);
 * await scene.render();
 * const doc = rec.build();
 * ```
 */
export function recordTimeline(scene: Scene, options: TimelineRecorderOptions = {}): TimelineRecorder {
  return new TimelineRecorder(scene, options);
}

/**
 * Bake any function of time (a simulation, a noise field) into linear keys at
 * `fps`, simplified within `tolerance`. For stateful simulations, step them
 * in order inside `fn` -- it is called with increasing t exactly once each.
 */
export function bakeKeyframes(
  fn: (t: number) => number | number[], start: number, end: number, fps: number, tolerance = 1e-4,
): TimelineKey[] {
  const n = Math.max(1, Math.round((end - start) * fps));
  const pts: Array<[number, Value]> = [];
  for (let i = 0; i <= n; i++) {
    const t = start + ((end - start) * i) / n;
    const v = fn(t);
    pts.push([round(t), Array.isArray(v) ? v.map(round) : round(v)]);
  }
  return simplify(pts, tolerance).map(([t, v]) => ({ t, v }));
}

const hexToRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbToHex = (v: number[]) => `#${v.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}`;

/**
 * Evaluate a timeline track at time `t` (seconds of scene clock): keys hold
 * before the first and after the last, segments interpolate linearly unless
 * the arriving key names an `ease` (any ecmanim rate-function name) or the
 * leaving key says `easeOut: "hold"`. Colors (#rrggbb) interpolate per RGB
 * channel. Two keys at the same `t` are a jump (the first is the value at `t`).
 * This is the reference reading of a track that the recorder's
 * compression is checked against.
 */
export function trackValueAt(track: TimelineTrack, t: number): Value {
  const keys = track.keys;
  if (keys.length === 0) throw new Error("trackValueAt: track has no keys");
  if (t <= keys[0].t || keys.length === 1) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t < t) i++;
  const k0 = keys[i], k1 = keys[i + 1];
  if (k0.easeOut === "hold") return t >= k1.t ? k1.v : k0.v;
  const span = k1.t - k0.t;
  let u = span > 0 ? (t - k0.t) / span : 1;
  const easeName = k0.easeOut ?? k1.ease;
  if (easeName && easeName !== "linear") {
    const fn = registry.rateFunctions.get(easeName) ?? RATE_FUNCTIONS[easeName];
    if (!fn) throw new Error(`trackValueAt: unknown ease "${easeName}"`);
    u = fn(u);
  }
  if (typeof k0.v === "string" && typeof k1.v === "string" && k0.v.startsWith("#") && k1.v.startsWith("#")) {
    return rgbToHex(lerpV(hexToRgb(k0.v), hexToRgb(k1.v), u) as number[]);
  }
  return lerpV(k0.v, k1.v, u);
}
