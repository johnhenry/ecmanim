// A generated (or any outside) image or video clip placed in the scene as a
// timed layer. Unlike VideoMobject, which advances by accumulating updater dt,
// a MediaLayer's frame is a pure function of the scene clock: it shows source
// time `in + (t - start) * rate` (looped or held), where `start` is resolved
// from a marker (`at: "beat:9"`) or seconds. That makes it seekable (the frame
// at t never depends on earlier frames) and lets the timeline record it as a
// `media` layer with its source, provenance and a sourceTime track.
//
// The scene drives it: on every frame tick the Scene calls setSceneTime() on
// each MediaLayer in its mobject tree, before function tracks and observers.

import { ImageMobject } from "./image_mobject.ts";
import type { ImageMobjectConfig } from "./image_mobject.ts";
import type { VideoFrameProvider } from "./video_mobject.ts";
import type { TimeRef } from "../timeline/markers.ts";
import { mediaClock } from "../timeline/media_clock.ts";

/** Where an outside asset came from, so it can be found, credited and reused. */
export interface MediaProvenance {
  /** Service or tool that made it, e.g. a video-generation API. */
  generator?: string;
  model?: string;
  modelVersion?: string;
  prompt?: string;
  negativePrompt?: string;
  seed?: number | string;
  /** Licence or terms the output is under. */
  licence?: string;
  /** ISO 8601 date-time. */
  createdAt?: string;
  /** Hashes of assets this one was made from. */
  parents?: string[];
  extra?: Record<string, unknown>;
}

/** Description of the file a MediaLayer shows, written into the timeline. */
export interface MediaSourceInfo {
  uri?: string;
  /** "sha256:<64 hex>" content hash. */
  hash?: string;
  kind?: "image" | "video";
  width?: number;
  height?: number;
  /** Source length in seconds (video). */
  duration?: number;
  provenance?: MediaProvenance;
}

export interface MediaLayerConfig extends ImageMobjectConfig {
  /** Composition time at which the source's in-point plays: seconds, a marker
   *  id ("beat:9", "section:chorus") or { marker, offset }. Default 0. */
  at?: TimeRef;
  /** Seconds added to `at`. */
  offset?: number;
  /** Composition time after which the layer is no longer shown (inclusive). */
  until?: TimeRef;
  /** Source in-point in seconds (default 0). */
  in?: number;
  /** Source out-point in seconds (default: the clip's duration). */
  out?: number;
  /** Playback rate (default 1). */
  rate?: number;
  /** Loop [in, out) instead of stopping at out (default false). */
  loop?: boolean;
  /** Past `out` (not looping): keep showing the last frame ("hold", default)
   *  or disappear ("hide"). */
  afterEnd?: "hold" | "hide";
  /** File description and provenance, written to the timeline. */
  source?: MediaSourceInfo;
}

const isProvider = (m: any): m is VideoFrameProvider =>
  !!m && typeof m.frameAt === "function" && typeof m.duration === "number";

/**
 * A still image or video clip shown on the scene clock.
 *
 * @example
 * // Node: load a generated clip and start it on beat 9.
 * const clip = await loadMedia("assets/sky.mp4", {
 *   at: "beat:9", height: 8,
 *   provenance: { generator: "video-api", model: "m-2", prompt: "storm clouds", seed: 7 },
 * });
 * this.add(clip);
 */
export class MediaLayer extends ImageMobject {
  _isMediaLayer = true;
  /** Frame source for a video; null for a still image. */
  provider: VideoFrameProvider | null;
  /** The still image (or the in-point frame) used when nothing else applies. */
  still: any;
  at: TimeRef;
  offset: number;
  until: TimeRef | null;
  in: number;
  out: number;
  rate: number;
  loop: boolean;
  afterEnd: "hold" | "hide";
  source: MediaSourceInfo;
  /** Scene time of the last tick (also keys the partial-movie cache). */
  _sceneTime = 0;
  /** Composition time the in-point plays at, resolved on the last tick. */
  _startTime: number | null = null;
  _showing = true;
  _sourceTime = 0;

  constructor(media: VideoFrameProvider | any, config: MediaLayerConfig = {}) {
    const provider = isProvider(media) ? media : null;
    const sourceIn = Math.max(0, config.in ?? 0);
    const first = provider ? provider.frameAt(sourceIn) : media;
    const iw = provider ? provider.width : media?.width;
    const ih = provider ? provider.height : media?.height;
    super(first, { imageWidth: iw, imageHeight: ih, ...config });
    // The timeline schema requires these; catch them here rather than when
    // timeline.json is written at the end of a render.
    const rate = config.rate ?? 1;
    if (!(Number.isFinite(rate) && rate > 0)) throw new Error(`MediaLayer: rate must be a number > 0, got ${rate}`);
    if (config.out != null && config.out < sourceIn) throw new Error(`MediaLayer: out (${config.out}) is before in (${sourceIn})`);
    const atSeconds = config.at == null ? 0 : typeof config.at === "number" ? config.at : null;
    if (atSeconds != null && atSeconds + (config.offset ?? 0) < 0) {
      throw new Error(`MediaLayer: at + offset is ${atSeconds + (config.offset ?? 0)}s, before the start of the scene`);
    }
    const seed = (config.source as any)?.provenance?.seed;
    if (typeof seed === "number" && !Number.isInteger(seed)) throw new Error(`MediaLayer: provenance seed must be an integer or a string, got ${seed}`);
    this.provider = provider;
    this.still = first;
    this.at = config.at ?? 0;
    this.offset = config.offset ?? 0;
    this.until = config.until ?? null;
    this.in = sourceIn;
    this.out = config.out ?? (provider ? provider.duration : 0);
    this.rate = config.rate ?? 1;
    this.loop = config.loop ?? false;
    this.afterEnd = config.afterEnd ?? "hold";
    this.source = {
      kind: provider ? "video" : "image",
      ...(iw ? { width: Math.round(iw) } : {}),
      ...(ih ? { height: Math.round(ih) } : {}),
      ...(provider ? { duration: provider.duration } : {}),
      ...(config.source ?? {}),
    };
    this._sourceTime = sourceIn;
    mediaClock.count++;
  }

  /** Composition time at which the in-point plays, given a scene (for markers). */
  startTime(scene?: { resolveTime(ref: TimeRef, offset?: number): number }): number {
    if (typeof this.at === "number") return this.at + this.offset;
    if (!scene) throw new Error(`MediaLayer: at=${JSON.stringify(this.at)} needs a scene to resolve the marker`);
    const start = scene.resolveTime(this.at, this.offset);
    if (start < 0) throw new Error(`MediaLayer: at ${JSON.stringify(this.at)} + offset ${this.offset}s is ${start}s, before the start of the scene`);
    return start;
  }

  /** Length of the source span at the current rate, in composition seconds. */
  get playDuration(): number {
    return Math.max(0, this.out - this.in) / this.rate;
  }

  /** Source time (seconds) shown at composition time `t`, or null when the
   *  layer isn't on screen then. */
  sourceTimeAtSceneTime(t: number, start: number, untilT: number | null): number | null {
    const eps = 1e-9;
    if (t < start - eps) return null;
    if (untilT != null && t > untilT + eps) return null;
    if (!this.provider) return this.in;
    const span = Math.max(0, this.out - this.in);
    let local = (t - start) * this.rate;
    if (this.loop && span > 0) local = ((local % span) + span) % span;
    else if (local > span + eps) {
      if (this.afterEnd === "hide") return null;
      local = span;
    }
    return this.in + Math.max(0, local);
  }

  /** Show the frame for composition time `t`. Called by the Scene each tick. */
  setSceneTime(t: number, scene?: { resolveTime(ref: TimeRef, offset?: number): number }): this {
    this._sceneTime = t;
    const start = this.startTime(scene);
    const untilT = this.until == null ? null : typeof this.until === "number" ? this.until : scene!.resolveTime(this.until);
    this._startTime = start;
    const st = this.sourceTimeAtSceneTime(t, start, untilT);
    if (st == null) {
      this._showing = false;
      this.image = null; // the renderers skip an ImageMobject with no image
      return this;
    }
    this._showing = true;
    this._sourceTime = st;
    const frame = this.provider ? this.provider.frameAt(st) : this.still;
    this.image = frame ?? this.still;
    return this;
  }

  /** Whether the layer was on screen at the last tick. */
  isShowing(): boolean {
    return this._showing;
  }

  /** Source time shown at the last tick (recorded as the `sourceTime` track). */
  sourceTimeAt(): number | undefined {
    return this.provider && this._showing ? this._sourceTime : undefined;
  }

  /** The `source` block of this layer in the timeline JSON. */
  timelineSource(): Record<string, unknown> {
    const out: Record<string, unknown> = { ...this.source };
    if (this.provider) {
      out.in = this.in;
      out.out = this.out;
      out.rate = this.rate;
      out.loop = this.loop;
    }
    out.start = this.offset && typeof this.at !== "number"
      ? { marker: typeof this.at === "string" ? this.at : this.at.marker, offset: this.offset + (typeof this.at === "object" ? this.at.offset ?? 0 : 0) }
      : typeof this.at === "number" ? this.at + this.offset : this.at;
    return out;
  }

  // Overriding update() (even as a pass-through) tells the Scene this mobject
  // changes every frame, so a wait() renders each frame instead of repeating one.
  update(dt: number): this {
    return super.update(dt);
  }

  dispose(): void {
    this.provider?.dispose?.();
  }
}
