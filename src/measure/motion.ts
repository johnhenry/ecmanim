// Motion checks between keyframes (#206, epic #200).
//
// End-of-play checks miss a collision that begins and ends during a transition.
// `inspectMotion` runs a scene without drawing, measures the live scene at
// chosen frames (an observer after updaters, camera effects, function tracks
// and any placement hook, so it sees what would be drawn), runs the layout
// checks on every sample and adds temporal checks over the per-object
// positions: `jitter`, `abrupt-move` and `side-flip`. Problems are aggregated
// across samples with their first, last and worst occurrence and the IDs
// involved.
//
// Sampling cannot prove clearance unless every rendered frame was checked,
// and even then only the rendered frames are proven, not the time between
// them: the report's `proof` says which case applies. Scoped exemptions
// (id, check, time window, reason) separate planned overlaps from passes and
// are reported under `suppressed`. Inspection is read-only: it holds frozen
// measurements, never copies of or writes to the scene.

import type { Mobject } from "../mobject/Mobject.ts";
import { VGroup } from "../mobject/VMobject.ts";
import { Scene } from "../scene/Scene.ts";
import type { SceneFrameInfo } from "../scene/Scene.ts";
import { recordScene } from "../scene/seek.ts";
import type { CoordinateSpace, Rect } from "./geometry.ts";
import { SPACES, freezeDeep, rectCenter } from "./geometry.ts";
import { runChecks, snapshotFrame } from "./inspect.ts";
import { captureSources } from "./sources.ts";
import { outlineRect } from "./overlay_util.ts";
import type { CameraLike } from "./spaces.ts";
import type { CapturedSegment, SourceCapture } from "./sources.ts";
import type { FrameSnapshot, InspectCheck, InspectOptions, InspectProblem, InspectReport, InspectSeverity, SkippedItem } from "./inspect.ts";

export type MotionCheck = InspectCheck | "jitter" | "abrupt-move" | "side-flip";

export type MotionSampling =
  /** Every frame in the range. */
  | { mode: "exact" }
  /** Every `stride`-th frame (the first and last frame of the range are always included). */
  | { mode: "stride"; stride: number }
  /** About one frame per `seconds`. */
  | { mode: "interval"; seconds: number }
  /** The first frame at or after each listed time. `end: true` also measures the scene's final frame and runs to the end. */
  | { mode: "times"; times: ReadonlyArray<number>; end?: boolean }
  /** The last frame of every play(), wait() and moveCamera() (the settled state between calls). */
  | { mode: "segments" };

export interface MotionExemption {
  /** Checks exempted (default: all). */
  checks?: ReadonlyArray<MotionCheck>;
  /** Exempt only findings whose objects are all in this list (default: any). */
  ids?: ReadonlyArray<string>;
  /** Scene-time window, inclusive (default: the whole range). */
  from?: number;
  to?: number;
  reason: string;
}

export interface MotionThresholds {
  /**
   * A speed between consecutive frames above this many visible-frame WIDTHS PER
   * SECOND is `abrupt-move`. Per second, not per frame, so 15, 30 and 60 fps agree
   * (a teleport is still caught: it is a huge speed over one frame interval).
   * Default 9 (what 0.3 of the frame width per frame is at 30 fps).
   */
  abruptMove?: number;
  /** Movement above this many visible-frame HEIGHTS PER SECOND counts toward `jitter`. Default 0.15 (0.005 per frame at 30 fps). */
  jitterAmplitude?: number;
  /** Consecutive direction reversals that make jitter. Default 3. */
  jitterReversals?: number;
  /**
   * Returns to a side the object already left (left, right, left is one) between two nearby objects that
   * make `side-flip`. A single pass (left, then above, then right) is never a flip. The history
   * resets whenever the two are not nearby. Default 2.
   */
  sideFlips?: number;
  /** Objects closer than this (scene units of an 8-high frame, scaled with the frame) are "nearby" for `side-flip`. Default 1. */
  proximity?: number;
}

export interface MotionOptions extends InspectOptions {
  /** Frames per second when the scene is built from a class or function (default 30). */
  fps?: number;
  params?: Record<string, any>;
  /** Build the Scene to drive (see `recordScene`). */
  sceneFactory?: () => Scene | Promise<Scene>;
  /** Scene-time window to inspect (default: the whole scene). */
  range?: { from?: number; to?: number };
  /** Abort the inspection: the run stops at the next frame and the promise rejects with an `AbortError`. */
  signal?: AbortSignal;
  /** Default `{ mode: "exact" }`. */
  sampling?: MotionSampling;
  exempt?: ReadonlyArray<MotionExemption>;
  thresholds?: MotionThresholds;
  /**
   * Record the `file:line` of each play()/wait() call and credit objects to the
   * play that first showed them (see `captureSources`). Default true; ignored when
   * `locations` is given.
   */
  sources?: boolean;
  /**
   * Also list every sample a problem was seen at, as the problem's `all`
   * (default false: only `first`, `last` and `worst`). A storyboard uses it to
   * box a problem on every frame that shows it.
   */
  allOccurrences?: boolean;
}

/** One place and time a problem was seen. */
export interface MotionOccurrence {
  time: number;
  frame: number;
  /** Camera-space rects involved at that sample. */
  bounds: Rect[];
  /** How bad it was (overlap fraction, distance past the edge, jump as a frame fraction, ...). */
  magnitude: number;
}

export interface MotionProblem {
  key: string;
  check: MotionCheck;
  severity: InspectSeverity;
  message: string;
  objects: Array<{ id: string; name: string; source: string | null }>;
  first: MotionOccurrence;
  last: MotionOccurrence;
  worst: MotionOccurrence;
  /** Number of samples showing the problem. */
  samples: number;
  /** Separate runs of consecutive offending samples. */
  occurrences: number;
  /** The problem began after the first sample and ended before the last: the endpoints are clean. */
  transient: boolean;
  threshold: number;
  evidence: Record<string, number | string | boolean | null>;
  /** Every sample the problem was seen at, in time order (only with `allOccurrences: true`). */
  all?: MotionOccurrence[];
}

export interface MotionReport {
  version: 1;
  space: CoordinateSpace;
  fps: number;
  sampling: MotionSampling;
  /** First and last sampled time. */
  range: { from: number; to: number } | null;
  /** The frames that were measured. */
  samples: Array<{ frame: number; time: number; final?: true }>;
  /** Seconds the scene ran for (null when it was stopped before its end or analysed from snapshots). */
  sceneDuration: number | null;
  /** Requested times (`times` sampling) the scene never reached: it ended earlier, or the range stopped before them. */
  unreached: number[];
  /** Frames the scene produced inside the range, measured or not. */
  framesInRange: number;
  problems: MotionProblem[];
  /** Findings removed by an exemption or an intentional-overlap setting, counted by samples. */
  suppressed: Array<{ key: string; check: MotionCheck; reason: string; samples: number; objects: string[] }>;
  /** Checks that are not implemented at all. */
  skipped: Array<{ check: InspectCheck; reason: string }>;
  /** Items or per-item checks that could not be evaluated on some samples. */
  skippedItems: Array<SkippedItem & { samples: number }>;
  notes: string[];
  /** play(), wait() and moveCamera() calls with their authoring `file:line` and animation descriptions (when `sources` is on). */
  segments?: CapturedSegment[];
  proof: {
    /** Every frame in the range was measured. */
    everyFrame: boolean;
    /** Every frame was measured and none showed a problem. Frames between samples are never proven. */
    clearanceProven: boolean;
    note: string;
  };
  ok: boolean;
  counts: { error: number; warning: number; note: number };
}

const camSpace = (): CoordinateSpace => {
  const c = SPACES.camera;
  return { name: c.name, units: c.units, origin: c.origin, yAxis: c.yAxis };
};
const EPS = 1e-9;

class StopMotion extends Error {
  aborted: boolean;
  constructor(aborted = false) { super(aborted ? "inspectMotion aborted" : "stop"); this.aborted = aborted; }
}

interface Sample { frame: number; time: number; final: boolean; snap: FrameSnapshot; report: InspectReport }

// --- aggregation -------------------------------------------------------------

class Aggregator {
  private map = new Map<string, MotionProblem & { _lastIdx: number }>();
  private lastIndex: number;
  private keepAll: boolean;
  constructor(lastIndex: number, keepAll = false) { this.lastIndex = lastIndex; this.keepAll = keepAll; }
  add(p: {
    key: string; check: MotionCheck; severity: InspectSeverity; message: string;
    objects: MotionProblem["objects"]; threshold: number; evidence: MotionProblem["evidence"];
  }, idx: number, occ: MotionOccurrence): void {
    const cur = this.map.get(p.key);
    if (!cur) {
      this.map.set(p.key, { ...p, first: occ, last: occ, worst: occ, samples: 1, occurrences: 1, transient: false, ...(this.keepAll ? { all: [occ] } : {}), _lastIdx: idx });
      return;
    }
    cur.last = occ;
    cur.all?.push(occ);
    cur.samples++;
    if (idx !== cur._lastIdx + 1 && idx !== cur._lastIdx) cur.occurrences++;
    cur._lastIdx = idx;
    if (occ.magnitude > cur.worst.magnitude) { cur.worst = occ; cur.evidence = p.evidence; cur.message = p.message; }
  }
  firstIdx = new Map<string, number>();
  result(sampleIndexOf: (frame: number) => number): MotionProblem[] {
    const out: MotionProblem[] = [];
    for (const { _lastIdx, ...p } of this.map.values()) {
      const a = sampleIndexOf(p.first.frame), b = sampleIndexOf(p.last.frame);
      out.push({ ...p, transient: a > 0 && b < this.lastIndex });
      void _lastIdx;
    }
    return out;
  }
}

const exempted = (ex: ReadonlyArray<MotionExemption> | undefined, check: MotionCheck, ids: string[], time: number): string | null => {
  for (const e of ex ?? []) {
    if (e.checks && !e.checks.includes(check)) continue;
    if (e.ids && !ids.every((i) => e.ids!.includes(i))) continue;
    if (e.from != null && time < e.from - EPS) continue;
    if (e.to != null && time > e.to + EPS) continue;
    return e.reason;
  }
  return null;
};

const magnitudeOf = (p: InspectProblem): number => {
  const e = p.evidence;
  if (p.check === "text-overlap") return Number(e.fractionOfSmaller ?? 0);
  if (p.check === "cut" || p.check === "off-screen") return Number(e.pastEdge ?? 0);
  if (p.check === "crossing") return Number(e.crossedLength ?? 0);
  if (p.check === "covered") return Number(e.coveredFraction ?? 0);
  if (p.check === "small-text") return p.threshold - Number(e.emPx1080 ?? p.threshold);
  return 0;
};

/**
 * Aggregate measured samples into a motion report. Pure: use it to analyse
 * snapshots you took yourself (the samples need consecutive `frame` numbers for
 * the jump and jitter checks).
 */
export function analyzeMotion(
  samplesIn: ReadonlyArray<{ frame: number; time: number; snapshot: FrameSnapshot; final?: boolean }>,
  opts: MotionOptions & { fps: number; framesInRange?: number; segments?: CapturedSegment[]; sceneDuration?: number; unreached?: number[] },
): MotionReport {
  const sampling: MotionSampling = opts.sampling ?? { mode: "exact" };
  const samples: Sample[] = samplesIn.map((s) => ({ frame: s.frame, time: s.time, final: !!s.final, snap: s.snapshot, report: runChecks(s.snapshot, opts) }));
  const n = samples.length;
  const framesInRange = opts.framesInRange ?? n;
  const notes: string[] = [];
  const agg = new Aggregator(n - 1, opts.allOccurrences === true);
  const suppressedMap = new Map<string, { key: string; check: MotionCheck; reason: string; samples: number; objects: string[] }>();
  const suppress = (key: string, check: MotionCheck, reason: string, objects: string[]) => {
    const k = `${key}|${reason}`;
    const e = suppressedMap.get(k);
    if (e) e.samples++; else suppressedMap.set(k, { key, check, reason, samples: 1, objects });
  };
  const skippedMap = new Map<string, SkippedItem & { samples: number }>();
  const idxOfFrame = new Map(samples.map((s, i) => [s.frame, i]));

  // 1. The layout checks, sample by sample.
  samples.forEach((s, i) => {
    for (const p of s.report.problems) {
      const ids = p.objects.map((o) => o.id).sort();
      const why = exempted(opts.exempt, p.check, ids, s.time);
      if (why) { suppress(p.key, p.check, why, ids); continue; }
      agg.add(
        { key: p.key, check: p.check, severity: p.severity, message: p.message, objects: p.objects, threshold: p.threshold, evidence: p.evidence },
        i, { time: s.time, frame: s.frame, bounds: [...p.bounds], magnitude: magnitudeOf(p) },
      );
    }
    for (const sp of s.report.suppressed) suppress(sp.key, sp.check, sp.reason, sp.objects);
    for (const k of s.report.skippedItems) {
      const kk = `${k.id}|${k.check}|${k.reason}`;
      const e = skippedMap.get(kk);
      if (e) e.samples++; else skippedMap.set(kk, { ...k, samples: 1 });
    }
  });

  // 2. Temporal checks over per-object positions.
  const th = { abruptMove: 9, jitterAmplitude: 0.15, jitterReversals: 3, sideFlips: 2, proximity: 1, ...(opts.thresholds ?? {}) };
  type Pt = { idx: number; frame: number; time: number; final: boolean; rect: Rect; name: string; source: string | null };
  const series = new Map<string, Pt[]>();
  samples.forEach((s, idx) => {
    for (const it of s.snap.items) {
      if (!it.rect.ok) continue;
      let a = series.get(it.id);
      if (!a) series.set(it.id, a = []);
      a.push({ idx, frame: s.frame, time: s.time, final: s.final, rect: it.rect.rect, name: it.name, source: it.source });
    }
  });
  // The final state after the last statement is not a rendered frame: it is never a step of motion.
  const consecutive = (a: Pt, b: Pt) => !a.final && !b.final && b.frame === a.frame + 1 && b.idx === a.idx + 1;
  const strideOne = n >= 2 && samples.every((s, i) => i === 0 || (!s.final && s.frame === samples[i - 1].frame + 1));
  if (n >= 2 && !strideOne) {
    notes.push("abrupt-move and jitter need consecutive frames: not evaluated for this sampling (use sampling mode `exact` to check them)");
  }
  const obj = (id: string, p: Pt) => ({ id, name: p.name, source: p.source });
  const heightOf = (i: number) => samples[i].snap.frame.height;
  const widthOf = (i: number) => samples[i].snap.frame.width;

  for (const [id, pts] of series) {
    if (!strideOne) break;
    // abrupt jumps
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (!consecutive(a, b)) continue;
      const ca = rectCenter(a.rect), cb = rectCenter(b.rect);
      const dist = Math.hypot(cb.x - ca.x, cb.y - ca.y);
      const dt = Math.max(b.time - a.time, 1e-9);
      const frac = dist / widthOf(b.idx);
      const speed = frac / dt; // frame widths per second
      if (speed <= th.abruptMove) continue;
      const why = exempted(opts.exempt, "abrupt-move", [id], b.time);
      const key = `abrupt-move:${id}`;
      if (why) { suppress(key, "abrupt-move", why, [id]); continue; }
      agg.add({
        key, check: "abrupt-move", severity: "warning", objects: [obj(id, b)], threshold: th.abruptMove,
        message: `${b.name} jumps ${(100 * frac).toFixed(0)}% of the frame width between consecutive frames (${speed.toFixed(1)} widths per second)`,
        evidence: { jumpFraction: frac, distance: dist, speed },
      }, b.idx, { time: b.time, frame: b.frame, bounds: [a.rect, b.rect], magnitude: speed });
    }
    // jitter: consecutive reversals of per-frame motion above the amplitude
    let run = 0, prevD: { x: number; y: number } | null = null, prevPt: Pt | null = null;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      if (!consecutive(a, b)) { run = 0; prevD = null; continue; }
      const ca = rectCenter(a.rect), cb = rectCenter(b.rect);
      const d = { x: cb.x - ca.x, y: cb.y - ca.y };
      const amp = Math.hypot(d.x, d.y);
      const min = th.jitterAmplitude * heightOf(b.idx) * Math.max(b.time - a.time, 1e-9);
      if (amp > min && prevD && Math.hypot(prevD.x, prevD.y) > min && d.x * prevD.x + d.y * prevD.y < 0) {
        run++;
        if (run >= th.jitterReversals) {
          const why = exempted(opts.exempt, "jitter", [id], b.time);
          const key = `jitter:${id}`;
          if (why) suppress(key, "jitter", why, [id]);
          else agg.add({
            key, check: "jitter", severity: "warning", objects: [obj(id, b)], threshold: th.jitterAmplitude,
            message: `${b.name} reverses direction on ${run} consecutive frames (${amp.toFixed(3)} per frame)`,
            evidence: { reversals: run, amplitude: amp },
          }, b.idx, { time: b.time, frame: b.frame, bounds: [prevPt!.rect, b.rect], magnitude: amp });
        }
      } else if (amp <= min || !prevD || Math.hypot(prevD.x, prevD.y) <= min) run = 0;
      else run = 0;
      prevD = amp > min ? d : null;
      prevPt = b;
    }
  }

  // alternating sides between nearby pairs
  const ids = [...series.keys()];
  if (ids.length > 60) notes.push("side-flip skipped: more than 60 measured objects");
  else {
    for (let x = 0; x < ids.length; x++) {
      for (let y = x + 1; y < ids.length; y++) {
        const A = series.get(ids[x])!, B = series.get(ids[y])!;
        const byIdx = new Map(B.map((p) => [p.idx, p]));
        // Walk the shared samples keeping the distinct sides visited since the pair was last far apart.
        // A flip is a RETURN to a side that was already left, so a smooth pass (left, above, right) has none.
        let flips = 0, last: string | null = null, prevBefore: string | null = null;
        const flipEvents: Array<{ a: Pt; b: Pt; side: string }> = [];
        for (const a of A) {
          const b = byIdx.get(a.idx);
          if (!b) continue;
          const scale = samples[a.idx].snap.frame.height / 8;
          const gapX = Math.max(0, Math.max(a.rect.x, b.rect.x) - Math.min(a.rect.x + a.rect.width, b.rect.x + b.rect.width));
          const gapY = Math.max(0, Math.max(a.rect.y, b.rect.y) - Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height));
          if (Math.hypot(gapX, gapY) > th.proximity * scale) { last = null; prevBefore = null; continue; }
          const ca = rectCenter(a.rect), cb = rectCenter(b.rect);
          const nx = (cb.x - ca.x) / ((a.rect.width + b.rect.width) / 2 || 1), ny = (cb.y - ca.y) / ((a.rect.height + b.rect.height) / 2 || 1);
          const side = Math.abs(nx) >= Math.abs(ny) ? (nx < 0 ? "left" : "right") : (ny < 0 ? "below" : "above");
          if (last && side !== last) {
            if (side === prevBefore) { flips++; flipEvents.push({ a, b, side }); }
            prevBefore = last;
          }
          last = side;
        }
        if (flips < th.sideFlips) continue;
        const pair = [ids[x], ids[y]].sort();
        const key = `side-flip:${pair.join("+")}`;
        const lastFlip = flipEvents[flipEvents.length - 1];
        const why = exempted(opts.exempt, "side-flip", pair, lastFlip.a.time);
        if (why) { suppress(key, "side-flip", why, pair); continue; }
        flipEvents.forEach((ev, q) => agg.add({
          key, check: "side-flip", severity: "warning", threshold: th.sideFlips,
          objects: [obj(ids[x], ev.a), obj(ids[y], ev.b)],
          message: `${ev.b.name} alternates sides of ${ev.a.name} (${flips} changes)`,
          evidence: { sideChanges: flips, side: ev.side },
        }, ev.a.idx, { time: ev.a.time, frame: ev.a.frame, bounds: [ev.a.rect, ev.b.rect], magnitude: q + 1 }));
      }
    }
  }

  const problems = agg.result((f) => idxOfFrame.get(f) ?? -1).sort((a, b) => a.first.time - b.first.time || (a.key < b.key ? -1 : 1));
  const counts = { error: 0, warning: 0, note: 0 };
  for (const p of problems) counts[p.severity]++;
  const everyFrame = n > 0 && n === framesInRange && strideOne;
  const ok = counts.error === 0;
  const clearanceProven = everyFrame && problems.length === 0;
  notes.push(...new Set(samples.flatMap((s) => s.report.notes)));
  return freezeDeep({
    version: 1 as const,
    space: camSpace(),
    fps: opts.fps,
    sampling,
    range: n ? { from: samples[0].time, to: samples[n - 1].time } : null,
    samples: samples.map((s) => (s.final ? { frame: s.frame, time: s.time, final: true as const } : { frame: s.frame, time: s.time })),
    framesInRange,
    sceneDuration: opts.sceneDuration ?? null,
    unreached: opts.unreached ?? [],
    problems,
    suppressed: [...suppressedMap.values()],
    skipped: n ? [...samples[0].report.skipped] : [],
    skippedItems: [...skippedMap.values()],
    notes,
    ...(opts.segments ? { segments: opts.segments } : {}),
    proof: {
      everyFrame, clearanceProven,
      note: everyFrame
        ? "Every rendered frame in the range was checked; clearance between frames (continuous time) is not proven."
        : `Measured ${n} of ${framesInRange} frames: sampling cannot prove clearance, because a problem shorter than the gap between samples can be missed.`,
    },
    ok, counts,
  });
}

/**
 * Run a scene without drawing and check its motion. Measures the live scene at
 * the sampled frames, so object IDs are stable across samples. Pass a Scene
 * subclass, a construct function, or `sceneFactory`.
 */
export async function inspectMotion(sceneOrConstruct: any, opts: MotionOptions = {}): Promise<MotionReport> {
  const sampling: MotionSampling = opts.sampling ?? { mode: "exact" };
  if (sampling.mode === "stride" && !(sampling.stride >= 1)) throw new RangeError("inspectMotion: stride must be >= 1");
  if (sampling.mode === "interval" && !(sampling.seconds > 0)) throw new RangeError("inspectMotion: interval must be > 0");
  const from = opts.range?.from ?? 0;
  const to = opts.range?.to ?? Infinity;
  if (!(from <= to)) throw new RangeError(`inspectMotion: empty range (from ${from} is after to ${to})`);
  const taken: Array<{ frame: number; time: number; snapshot: FrameSnapshot; final?: boolean }> = [];
  let framesInRange = 0;
  let fps = opts.fps ?? 30;
  let scene!: Scene;
  let prevTime: number | null = null;
  let nextInterval = from;
  const pending = sampling.mode === "times" ? [...sampling.times].sort((a, b) => a - b) : [];
  const runToEnd = sampling.mode === "times" && !!sampling.end;
  let capture: SourceCapture | null = null;

  const measure = (frame: number, time: number, mobjects: Mobject[], final = false): void => {
    if (!final && taken.length && taken[taken.length - 1].frame === frame) return; // already measured this frame
    taken.push({
      frame, time, ...(final ? { final: true } : {}),
      snapshot: snapshotFrame(mobjects, {
        ...opts, camera: opts.camera ?? (scene.camera as any), time, frameIndex: frame,
        ...(capture && !opts.locations ? { locations: (capture as SourceCapture).locations } : {}),
      }),
    });
  };

  const onSegmentEnd = (rec: { startFrame: number; endFrame: number }): void => {
    if (sampling.mode !== "segments") return;
    if (rec.endFrame <= rec.startFrame) return;
    const t = scene.time;
    if (t < from - EPS || t > to + EPS) return;
    measure(rec.endFrame - 1, t, scene.mobjects);
  };

  const onFrame = (info: SceneFrameInfo): void => {
    if (opts.signal?.aborted) throw new StopMotion(true);
    const t = info.time;
    if (t > to + EPS) throw new StopMotion();
    if (t < from - EPS) return;
    framesInRange++;
    let take = false;
    // The next frame is one real frame spacing away (anchored segments can stretch it), not a nominal 1/fps.
    const spacing = prevTime != null && t > prevTime ? t - prevTime : 1 / fps;
    prevTime = t;
    const isLast = Number.isFinite(to) && t + spacing > to + EPS && sampling.mode !== "segments";
    switch (sampling.mode) {
      case "exact": take = true; break;
      case "stride": take = (framesInRange - 1) % Math.floor(sampling.stride) === 0 || isLast; break;
      case "interval": if (t >= nextInterval - EPS || isLast) { take = true; while (nextInterval <= t + EPS) nextInterval += sampling.seconds; } break;
      case "segments": break; // measured at each segment's end, below
      case "times": if (pending.length && t >= pending[0] - EPS) { take = true; while (pending.length && t >= pending[0] - EPS) pending.shift(); } break;
    }
    if (take) measure(info.frame, t, info.mobjects);
    if (sampling.mode === "times" && pending.length === 0 && !runToEnd) throw new StopMotion();
    if (isLast && sampling.mode !== "times") throw new StopMotion();
  };

  let completed = false;
  try {
    await recordScene(sceneOrConstruct, {
      fps: opts.fps, params: opts.params, keep: () => false,
      ...(opts.sceneFactory ? { sceneFactory: opts.sceneFactory } : {}),
      onScene: (s) => {
        scene = s;
        fps = s.fps;
        // Last in line: sees the frame after updaters, tracks and placement hooks, never edits it.
        if (opts.sources !== false && !opts.locations) capture = captureSources(s, { ids: opts.ids });
        s.observe({ priority: 1000, frame: onFrame, segmentEnd: onSegmentEnd, moveEnd: onSegmentEnd });
      },
    });
    completed = true;
  } catch (e) {
    if (e instanceof StopMotion && e.aborted) {
      const err = new Error("inspectMotion was aborted");
      err.name = "AbortError";
      throw err;
    }
    if (!(e instanceof StopMotion)) throw e;
  }
  // The scene ran to its end: always measure the state after its last statement. Keyframe sampling alone
  // would miss anything add()ed after the last play()/wait(), and a scene with no animation at all.
  let sceneDuration: number | null = null;
  if (completed && scene) {
    sceneDuration = scene.time;
    const endT = scene.time;
    if (endT >= from - EPS && endT <= to + EPS && (sampling.mode !== "times" || runToEnd)) {
      const frameIdx = Math.max(0, scene.frameCount - 1);
      const last = taken[taken.length - 1];
      if (!last || last.frame < frameIdx) measure(frameIdx, endT, scene.mobjects);
      else {
        // Same frame as the last sample: keep both when the state changed after it.
        const before = last.snapshot;
        measure(frameIdx + 1, endT, scene.mobjects, true);
        const after = taken[taken.length - 1].snapshot;
        const key = (f: FrameSnapshot): string => JSON.stringify(f.items);
        if (key(before) === key(after)) taken.pop();
      }
    }
  }
  return analyzeMotion(taken, {
    ...opts, fps, framesInRange, ...(capture ? { segments: (capture as SourceCapture).segments } : {}),
    ...(sceneDuration != null ? { sceneDuration } : {}), unreached: [...pending],
  });
}

/** Where one play(), wait() or moveCamera() ends. */
export interface SegmentEnd {
  /** The segment's index, as in `MotionReport.segments`. */
  index: number;
  kind: "play" | "wait" | "move";
  /** Scene time at which the segment ends: the next segment's start, or the scene's duration for the last one. */
  time: number;
  /** The segment's last frame, or null when it has none (see `frames`) or its end is not known. */
  frame: number | null;
  /** Frames in the segment (0 for a segment that produced none, such as a skipped wait); null when not known. */
  frames: number | null;
  source: string | null;
  animations: string[];
}

/**
 * The end of every captured segment. A captured segment records where it
 * starts; it ends where the next one starts, and the last one ends with the
 * scene (`sceneDuration`, from the same report). Without a duration the last
 * segment is left out, because its end is not known. `lastFrame` is the index
 * of the scene's final frame when you have it; it only fills in the last
 * segment's `frame` and `frames`.
 */
export function segmentEnds(
  segments: ReadonlyArray<CapturedSegment>, sceneDuration?: number | null, lastFrame?: number | null,
): SegmentEnd[] {
  const out: SegmentEnd[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const next = segments[i + 1];
    if (!next && sceneDuration == null) break;
    const endFrame = next ? next.startFrame - 1 : lastFrame ?? null;
    const frames = endFrame == null ? null : Math.max(0, endFrame - s.startFrame + 1);
    out.push({
      index: s.index, kind: s.kind, time: next ? next.time : sceneDuration as number,
      frame: frames ? endFrame : null, frames,
      source: s.source, animations: [...s.animations],
    });
  }
  return out;
}

/** One picture of a storyboard: which frame to draw and what to caption it with. */
export interface StoryboardFrame {
  /** Index of the play()/wait() segment the frame belongs to (-1 when the report has no segments). */
  index: number;
  /** It belongs to a moveCamera(), and `index` counts those. */
  move?: true;
  frame: number;
  time: number;
  /** `file:line` of that segment's play()/wait() call, or null when it is not known. */
  source: string | null;
}

/**
 * The frames a storyboard of `report` shows. With `times` sampling (`-t`) it
 * is the sampled frames, as asked for (`explicit: true`). Otherwise it is the
 * last frame of every play(), wait() and moveCamera(), which needs the report's
 * `segments` (`sources` on, the default). A state that has no frame of its own
 * (something add()ed after the last play/wait, reported as a `final` sample)
 * cannot be drawn and is left out. `window` keeps only the frames whose time
 * is inside `[from, to]` (either end may be left out).
 */
export function storyboardFrames(
  report: Pick<MotionReport, "samples" | "sampling" | "segments" | "sceneDuration">,
  window?: { from?: number; to?: number } | null,
): { explicit: boolean; frames: StoryboardFrame[] } {
  if (window && (window.from != null || window.to != null)) {
    // A time window (`inspect --from/--to`): only the frames whose time is inside it, ends included.
    const all = storyboardFrames(report);
    const from = window.from ?? -Infinity, to = window.to ?? Infinity;
    return { explicit: all.explicit, frames: all.frames.filter((f) => f.time >= from - 1e-9 && f.time <= to + 1e-9) };
  }
  const segments = report.segments ?? [];
  const drawn = report.samples.filter((s) => !s.final);
  const containing = (frame: number): CapturedSegment | undefined => {
    let hit: CapturedSegment | undefined;
    for (const s of segments) { if (s.startFrame <= frame) hit = s; else break; }
    return hit;
  };
  if (report.sampling.mode === "times" || segments.length === 0) {
    return {
      explicit: report.sampling.mode === "times",
      frames: drawn.map((s) => {
        const seg = containing(s.frame);
        return { index: seg ? seg.index : -1, ...(seg?.kind === "move" ? { move: true as const } : {}), frame: s.frame, time: s.time, source: seg?.source ?? null };
      }),
    };
  }
  // The scene's final frame is the last drawn sample when the scene ran to its end.
  const last = report.sceneDuration != null && drawn.length ? drawn[drawn.length - 1] : null;
  const frames: StoryboardFrame[] = [];
  for (const end of segmentEnds(segments, report.sceneDuration, last?.frame)) {
    if (end.frame == null) continue;
    // The clock time of the frame itself: the sample's when it was measured, else the segment's end.
    // With `segments` it is the one that was checked: scene.emitFrame() can have added frames after it.
    const first = end.frame - end.frames! + 1;
    const sample = report.sampling.mode === "segments" ? drawn.filter((s) => s.frame >= first && s.frame <= end.frame!).at(-1) : drawn.find((s) => s.frame === end.frame);
    frames.push({ index: end.index, ...(end.kind === "move" ? { move: true as const } : {}), frame: sample?.frame ?? end.frame, time: sample ? sample.time : end.time, source: end.source });
  }
  return { explicit: false, frames };
}

/** A problem as a storyboard marks it. */
export interface NumberedProblem {
  /** The problem's place in the report, from 1: `report.problems[number - 1]`, and the order of the text report. */
  number: number;
  /** The problem's `key`, its id in the JSON report. */
  key: string;
  check: MotionCheck;
  severity: InspectSeverity;
  /** Camera-space rects of the problem at this frame. */
  bounds: Rect[];
}

/**
 * The problems a report saw at one frame, each with its number (its place in
 * `report.problems`, from 1). Take the report with `allOccurrences: true` to
 * know every frame a problem was seen at; without it only its `first`, `last`
 * and `worst` frames are known.
 */
export function problemsAtFrame(report: Pick<MotionReport, "problems">, frame: number): NumberedProblem[] {
  const out: NumberedProblem[] = [];
  report.problems.forEach((p, i) => {
    const seen = (p.all ?? [p.worst, p.first, p.last]).find((o) => o.frame === frame);
    if (seen) out.push({ number: i + 1, key: p.key, check: p.check, severity: p.severity, bounds: seen.bounds.map((b) => ({ ...b })) });
  });
  return out;
}

/**
 * Diagnostic overlay for a report: a red outline for the bounds of each
 * problem at its `first`, `last` or `worst` occurrence, as an ordinary VGroup.
 * Report bounds are in camera space; the outlines are placed in world space
 * through `camera` (the camera they will be drawn with, as it was when the
 * sample was taken), so they land on the right pixels under a panned, zoomed or
 * rolled camera. Without a camera the default one is assumed, where the two
 * spaces coincide. It is a separate object: inspection never adds it to a scene.
 */
export function motionOverlay(report: Pick<MotionReport, "problems">, opts: { at?: "first" | "last" | "worst"; color?: string; strokeWidth?: number; camera?: CameraLike | null } = {}): VGroup {
  const at = opts.at ?? "worst";
  const g = new VGroup();
  for (const p of report.problems) {
    for (const r of p[at].bounds) {
      if (!(r.width > 0 && r.height > 0)) continue;
      const o = outlineRect(r, opts.camera, { color: opts.color ?? "#FF3B30", strokeWidth: opts.strokeWidth ?? 3 });
      if (o) g.add(o);
    }
  }
  return g;
}
