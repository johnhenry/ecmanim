// Node backend: render a Scene to an MP4 (or frames) using @napi-rs/canvas and
// ffmpeg. This is the "runs everywhere manim runs" path.

/// <reference types="node" />
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync, rmSync, readdirSync } from "node:fs";
import { dirname, resolve, join, basename } from "node:path";
import { Camera, CanvasRenderer } from "./renderer/CanvasRenderer.ts";
import { autoRegisterFonts, loadVectorFont, loadVectorFontSync, registeredFontsCacheSalt, resolveFontPath } from "./renderer/fonts-node.ts";
import { registerNodeFontAutoLoader } from "./mobject/vectorized_text.ts";
import { Scene, computeRenderConfigHash, computeParamsHash } from "./scene/Scene.ts";
import { makeScene, runConstruct } from "./scene/orchestrate.ts";
import type { KeepFrames, SceneRecording, SceneSnapshot } from "./scene/seek.ts";
import { findQuality, qualityOrMedium } from "./core/quality.ts";
import { resolveOutputFormat, isJsEncoderFormat } from "./core/render_format.ts";
import { config as manimConfig, resolveConfig, loadConfigFile } from "./_config.ts";
import { createFfmpegEncoder, runFfmpeg, concatPartials, remuxCopy, tempPathFor } from "./renderer/ffmpeg.ts";
import { createRgbaFrameHandler, createPartialEncoder } from "./renderer/raw_frames.ts";
import { prunePartialCache, resolveMaxFilesCached, partialNames } from "./renderer/partial_cache.ts";
import "./scene/known_classes.ts";
import { resolveEncoderSettings, encoderCacheSalt } from "./core/encoder_settings.ts";
import type { EncoderPreset } from "./core/encoder_settings.ts";
import { contactSheets, contactSheetLayout, storyboardCaption, loadContactSheetCanvas } from "./measure/contact_sheet.ts";
import type { ContactSheet, ContactSheetBox, ContactSheetFrame, ContactSheetOptions, ContactSheetTile } from "./measure/contact_sheet.ts";
import { problemsAtFrame, storyboardFrames } from "./measure/motion.ts";
import { compareProblems, comparedProblemsAtFrame, storyboardPairs } from "./measure/before_after.ts";
import type { ComparableReport, ComparedProblem } from "./measure/before_after.ts";
import { isThreeDCamera, visibleFrame } from "./measure/spaces.ts";
import { codeFromFile, codeFromUrl } from "./mobject/text/code_file.ts";
import type { Code, CodeConfig } from "./mobject/text/code.ts";
import type { MotionReport, NumberedProblem, StoryboardFrame } from "./measure/motion.ts";

// Once ecmanim/node has been imported, Text/VText/VectorDecimalNumber lazily
// auto-resolve a default system font the first time none is registered yet
// (issue #16) -- so a caller who measures/constructs Text ahead of a
// render() call no longer needs to remember an explicit loadVectorFont()
// call to avoid the raster/CHAR_ASPECT estimate fallback. Registration
// itself is free; the actual fc-match/directory-scan cost is only paid
// lazily, on that first real lookup.
registerNodeFontAutoLoader(() => loadVectorFontSync());

export * from "./index.ts";
// Force-load (and register as the library default) a specific system vector
// font ahead of time -- e.g. to pick a non-default `pattern`, or to pay the
// fc-match/scan cost eagerly instead of at the first Text construction.
// Text/VText already auto-load a default font lazily on first use (above),
// so this is no longer required just to avoid the raster/estimate fallback.
export { loadVectorFont, loadVectorFontSync, resolveFontPath };
// registerFont / registerFontSync (#137): these Node versions replace the
// vector-only ones from the root barrel. They also accept a file path and
// register the family with the canvas, so raster text uses the same font.
export { registerFont, registerFontSync } from "./renderer/fonts-node.ts";
export { MathTexDvisvgm, mathTexDvisvgm, mathTexDvisvgmOrFallback, texToSVGViaDvisvgm, detectDvisvgmToolchain } from "./mobject/mathtex_dvisvgm.ts";
export { config, resolveConfig, loadConfigFile, withConfig, QUALITY_PRESETS } from "./_config.ts";
export { prunePartialCache } from "./renderer/partial_cache.ts";
export type { PrunePartialCacheResult } from "./renderer/partial_cache.ts";
// Parallel segment rendering (worker_threads over the partial-movie cache).
export { renderParallel, renderSegmentRange } from "./node-parallel.ts";
export { discoverSegments, partitionSegments } from "./scene/render_frame.ts";
export type { SegmentRecord } from "./scene/render_frame.ts";
// Opt-in headless GPU/WebGL rendering (drives the Three.js backend inside a
// CDP-accessible Chrome; see docs/renderers.md).
export { renderGL } from "./node-gl.ts";
export type { RenderGLOptions } from "./node-gl.ts";
export { probeCDP, connectCDP } from "./renderer/cdp.ts";
// Inspection storyboards (#173): contact sheets of frames, drawn with @napi-rs/canvas.
export { contactSheets, contactSheetLayout, storyboardCaption } from "./measure/contact_sheet.ts";
export type { ContactSheet, ContactSheetBox, ContactSheetFrame, ContactSheetOptions, ContactSheetPage, ContactSheetTile } from "./measure/contact_sheet.ts";
// VideoMobject (Node): ffmpeg-backed frame extraction + decode cache.
export { loadVideo } from "./video-node.ts";
export type { LoadVideoOptions } from "./video-node.ts";
export { loadMedia, hashFile } from "./media-node.ts";
export type { LoadMediaOptions } from "./media-node.ts";
export { probeVideo, extractFrames } from "./renderer/ffmpeg.ts";
export type { ProbeResult } from "./renderer/ffmpeg.ts";
// Watermark overlay (Phase 5) — also applied automatically via the `watermark` render option.
export { applyWatermark } from "./core/watermark.ts";
export type { WatermarkConfig, WatermarkPosition } from "./core/watermark.ts";
// Voiceover / TTS-synced narration (Phase 3).
export { voiceover, parseBookmarks, VoiceoverTracker } from "./voiceover/voiceover.ts";
export type { VoiceoverOptions, Bookmark } from "./voiceover/voiceover.ts";
export {
  registerTTSProvider, getTTSProvider, listTTSProviders, resolveTTSProvider,
  audioDurationSeconds, silentProvider, systemProvider, openaiProvider, elevenLabsProvider,
} from "./voiceover/providers.ts";
export type { TTSProvider, TTSResult, TTSSynthesizeOptions, WordBoundary } from "./voiceover/providers.ts";
export { readTimingSidecar, writeTimingSidecar, timingSidecarPath, wordsFromCharacterTimings } from "./voiceover/providers.ts";
export type { VoiceTimingSidecar } from "./voiceover/providers.ts";

// Options accepted by render(). All fields are optional; sensible defaults are
// applied inside the function.
export interface RenderOptions {
  output?: string;
  quality?: string;
  background?: string;
  format?: string; // "mp4" | "png-sequence" | "webm" | "gif" | "mov" | "png" | "apng" | "zip"
  fps?: number;
  pixelWidth?: number;
  pixelHeight?: number;
  resolution?: [number, number]; // [w, h] override; wins over quality/pixel*
  camera?: any;
  verbose?: boolean;
  vectorFont?: string;
  fonts?: Array<{ path: string; name: string }>;
  // manim-parity additions:
  saveLastFrame?: boolean;            // write only the final frame as PNG, no video
  transparent?: boolean;              // preserve alpha (mp4 -> .mov prores4444 fallback)
  fromAnimationNumber?: number | null; // render only play() indices >= this
  uptoAnimationNumber?: number | null; // render only play() indices <= this
  disableCaching?: boolean;           // bypass the partial-movie-file cache
  /** Cap on the files kept in `<output dir>/partial` (config key
   *  `max_files_cached`). When set, this render deletes the least recently
   *  used partials beyond it after writing the output; its own segments are
   *  never deleted. Unset, `null` or `-1` (the default): no limit. */
  maxFilesCached?: number | null;
  saveSections?: boolean;             // write per-section videos + JSON index
  // Remotion-style additions:
  params?: Record<string, any>;       // scene params validated by a static `schema`
  /** Coarse render progress: fires at each play()/wait segment boundary.
   *  segmentsTotal is -1 on this sequential path (segments are discovered
   *  during construct); renderParallel reports a real total. */
  onProgress?: (p: { segmentsDone: number; segmentsTotal: number }) => void;
  // Phase 1 additions:
  style?: string;                     // named STYLE_PRESET (e.g. "3b1b-dark")
  aspectRatio?: string;               // named ASPECT_RATIO_PRESET (e.g. "9:16") or "W:H"
  stillFrame?: number;                // capture exactly this frame index as PNG (see renderStill)
  stillTime?: number;                 // the same by time in the video, in seconds; stillFrame wins
  watermark?: import("./core/watermark.ts").WatermarkConfig; // burn a text/image watermark
  /** Backend for formats that have a choice. "ffmpeg" (default) = today's behaviour.
   *  "js" = first-party ffmpeg-free encoders (src/encoders): gif (gifenc), apng, zip.
   *  "js" + mp4/webm/mov throws. "apng"/"zip" are always JS-encoded. */
  encoder?: "ffmpeg" | "js";
  /** Also write the run's timeline JSON (validated against the bundled
   *  timeline schema). `true` writes `<output>.timeline.json`; a string is
   *  the path. Default off: renders are unchanged. */
  timeline?: boolean | string;
  /** libx264 preset for mp4 output: "ultrafast" ... "veryslow" (default
   *  "medium"). Faster presets encode sooner and write larger files at the
   *  same `crf`. Ignored by webm, mov, gif and the JS encoders. */
  encoderPreset?: EncoderPreset | (string & {});
  /** libx264 constant rate factor for mp4 output, an integer 0-51 (default
   *  18; higher is smaller and lower quality). Ignored by other formats. */
  crf?: number;
  /** ffmpeg `-threads` for the frame encode (integer >= 0; 0 or unset lets
   *  ffmpeg choose). */
  threads?: number;
  /** Fast, low-quality mp4 for previews: `encoderPreset: "ultrafast"` and
   *  `crf: 28`. An explicit `encoderPreset` or `crf` wins. Draft partials are
   *  cached apart from full-quality ones. */
  draft?: boolean;
  [key: string]: any;
}

// @napi-rs/canvas is dynamically imported and may lack precise types here; treat
// its surface as `any`.
async function loadCanvas(): Promise<any> {
  try {
    return await import("@napi-rs/canvas");
  } catch (e: any) {
    throw new Error(
      "@napi-rs/canvas is required for Node rendering. Install it with:\n" +
      "  npm install @napi-rs/canvas\n" +
      "(prebuilt binaries, no system Cairo needed).\nOriginal error: " + e.message,
    );
  }
}

/** Options for {@link createFrameSeeker} / {@link renderFrameAt}: render()'s options plus which frames to keep. */
export interface FrameSeekerOptions extends RenderOptions {
  /** Frames to keep a snapshot of (default "all"). See recordScene(). */
  keep?: KeepFrames;
}

/** Random-access frame renderer over one recorded pass of a scene. */
export interface FrameSeeker {
  fps: number;
  pixelWidth: number;
  pixelHeight: number;
  /** Number of frames the scene produces. */
  readonly frameCount: number;
  /** Scene duration in seconds (clock time of the last frame). */
  readonly duration: number;
  /** The underlying recording (frame times + snapshots). */
  recording: SceneRecording;
  /** Index of the frame showing scene time t (last frame at or before t, clamped). */
  frameIndexAt(t: number): number;
  /** Draw one frame by index and return it as a PNG buffer. */
  renderFrame(frame: number): Promise<Buffer>;
  /** Draw the frame showing scene time t and return it as a PNG buffer. */
  renderAt(t: number): Promise<Buffer>;
  /** Draw one frame by index and return raw RGBA bytes (pixelWidth*pixelHeight*4). */
  renderFrameRGBA(frame: number): Promise<Uint8ClampedArray>;
}

// Draw a snapshot with the renderer render() would use: point the renderer at
// the snapshot's frozen camera, then draw its frozen mobjects.
function drawSnapshot(renderer: CanvasRenderer, snap: SceneSnapshot): void {
  if (snap.camera) (renderer as any).camera = snap.camera;
  renderer.renderScene(snap.mobjects);
}

/**
 * Seek to any time: run the scene's construct() once with no drawing, then
 * render any frame on demand, in any order, without replaying the scene.
 * A seeked frame is byte-identical to the same frame of a render() of the
 * same scene and options (same resolution, fps, camera, background).
 *
 * ```ts
 * const seeker = await createFrameSeeker(MyScene, { quality: "low" });
 * writeFileSync("t2.5.png", await seeker.renderAt(2.5));
 * ```
 *
 * Time is the scene clock (the time play()/wait() advance and that
 * timeline.json keys use): frame i shows `recording.frameTimes[i]`, which is
 * (i + 1) / fps for a plain scene. Keeps a deep copy of every frame by
 * default; pass `keep` to bound memory on long scenes.
 */
export async function createFrameSeeker(sceneOrConstruct: any, options: FrameSeekerOptions = {}): Promise<FrameSeeker> {
  const prep = await prepareRender(sceneOrConstruct, { ...options, verbose: false });
  const { recordScene } = await import("./scene/seek.ts");
  const recording = await recordScene(sceneOrConstruct, {
    keep: options.keep ?? "all",
    params: prep.resolvedParams,
    sceneFactory: () => prep.scene,
  });
  const { renderer, canvas, ctx, pixelWidth, pixelHeight, fps } = prep;
  const snapAt = (frame: number): SceneSnapshot => {
    if (!(frame >= 0 && frame < recording.frameCount)) {
      throw new RangeError(`createFrameSeeker: frame ${frame} is out of range [0, ${recording.frameCount - 1}]`);
    }
    const snap = recording.snapshot(frame);
    if (!snap) throw new Error(`createFrameSeeker: frame ${frame} was not kept (see the keep option)`);
    return snap;
  };
  return {
    fps, pixelWidth, pixelHeight, recording,
    get frameCount() { return recording.frameCount; },
    get duration() { return recording.duration; },
    frameIndexAt: (t: number) => recording.frameIndexAt(t),
    async renderFrame(frame: number) {
      drawSnapshot(renderer, snapAt(frame));
      return canvas.toBuffer("image/png");
    },
    async renderAt(t: number) {
      drawSnapshot(renderer, snapAt(recording.frameIndexAt(t)));
      return canvas.toBuffer("image/png");
    },
    async renderFrameRGBA(frame: number) {
      drawSnapshot(renderer, snapAt(frame));
      return ctx.getImageData(0, 0, pixelWidth, pixelHeight).data;
    },
  };
}

/**
 * Render the single frame showing scene time `t` to a PNG, running construct()
 * only up to that frame and drawing nothing else. Returns the PNG buffer, the
 * frame index and its exact clock time; writes `options.output` when given.
 * Byte-identical to that frame of a render() with the same options.
 */
export async function renderFrameAt(
  sceneOrConstruct: any, t: number, options: RenderOptions = {},
): Promise<{ buffer: Buffer; frame: number; time: number; output?: string; pixelWidth: number; pixelHeight: number; fps: number }> {
  const { snapshotSceneAt } = await import("./scene/seek.ts");
  let prep: Awaited<ReturnType<typeof prepareRender>> | null = null;
  const seekOptions: { sceneFactory: () => Promise<Scene>; params?: Record<string, any> } = {
    sceneFactory: async () => {
      prep = await prepareRender(sceneOrConstruct, { ...options, verbose: false });
      // construct() receives the schema-resolved params, as in render().
      seekOptions.params = prep.resolvedParams;
      return prep.scene;
    },
  };
  const snap = await snapshotSceneAt(sceneOrConstruct, t, seekOptions);
  const p = prep!;
  drawSnapshot(p.renderer, snap);
  const buffer = p.canvas.toBuffer("image/png");
  let output: string | undefined;
  if (options.output) {
    output = resolve(options.output);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, buffer);
  }
  return { buffer, frame: snap.frame, time: snap.time, output, pixelWidth: p.pixelWidth, pixelHeight: p.pixelHeight, fps: p.fps };
}

/** Options for {@link renderStoryboard}: render()'s options plus the sheet layout. */
export interface StoryboardOptions extends RenderOptions {
  /** Layout of each sheet (tile size, grid, caption strip). The tile size is also the default render size. */
  sheet?: ContactSheetOptions;
  /**
   * Drop a frame whose pixels equal those of the frame before it. Default:
   * true for segment-end frames, false when the report sampled explicit times.
   */
  dropIdentical?: boolean;
  /** Only draw the frames whose time is inside this window, ends included (`inspect --from/--to`). Default: all of them. */
  window?: { from?: number; to?: number };
  /** Box each problem the report saw at a frame, with its number (default true). false: the pictures alone. */
  marks?: boolean;
}

/** One frame of a rendered storyboard. */
export interface StoryboardEntry extends StoryboardFrame {
  /** The caption drawn under it. */
  caption: string;
  /** Which sheet it is on (0-based) and where, or null when it was dropped. */
  sheet: number | null;
  tile: ContactSheetTile | null;
  /** The report's problems at this frame, by number (their place in `report.problems`, from 1). Boxed on the tile unless `marks` is false. */
  problems: NumberedProblem[];
  /** Why it is not on a sheet: its pixels equal the previous frame's and it shows no further problem, or the scene has no such frame. */
  dropped?: "identical" | "no-such-frame";
}

export interface Storyboard {
  /** The sheets, in order, as PNG bytes with their tile layout. */
  sheets: ContactSheet[];
  /** Every frame the report asked for, in order, dropped ones included. */
  frames: StoryboardEntry[];
  fps: number;
  pixelWidth: number;
  pixelHeight: number;
}

/**
 * Draw a storyboard for an inspection report (#173): the frame at the end of
 * every play() and wait() (or at the report's explicit times), tiled six to a
 * sheet, each captioned `#idx t=1.50 file:line`. `report` comes from
 * `inspectMotion()` of the same scene (`@johnhenry/ecmanim/measure`); the
 * scene is run once more, at the report's fps, and only the wanted frames are
 * drawn. A problem the report saw at a frame is boxed in red with its number,
 * its place in `report.problems` from 1; take the report with
 * `allOccurrences: true` to have it boxed on every frame that shows it.
 * Returns PNG bytes; writes nothing.
 *
 * ```ts
 * const report = await inspectMotion(MyScene, { sampling: { mode: "segments" }, allOccurrences: true });
 * const { sheets } = await renderStoryboard(MyScene, report);
 * sheets.forEach((s, i) => writeFileSync(`storyboard-${i + 1}.png`, s.png));
 * ```
 */
export async function renderStoryboard(
  sceneOrConstruct: any,
  report: Pick<MotionReport, "samples" | "sampling" | "segments" | "sceneDuration" | "fps"> & Partial<Pick<MotionReport, "problems">>,
  options: StoryboardOptions = {},
): Promise<Storyboard> {
  const { sheet = {}, dropIdentical, window, marks = true, ...renderOptions } = options;
  // Fail on a bad layout or a missing canvas before the scene is run.
  contactSheetLayout(0, sheet);
  const canvasModule = sheet.canvasModule ?? await loadContactSheetCanvas();
  const { explicit, frames } = storyboardFrames(report, window);
  const seeker = await storyboardSeeker(sceneOrConstruct, report.fps, frames, renderOptions, sheet);
  const drop = dropIdentical ?? !explicit;
  const entries: StoryboardEntry[] = [];
  const shown: ContactSheetFrame[] = [];
  const shownEntries: StoryboardEntry[] = [];
  let previous: Uint8ClampedArray | null = null;
  let previousProblems = new Set<number>();
  for (const f of frames) {
    const problems = problemsAtFrame({ problems: report.problems ?? [] }, f.frame);
    const entry: StoryboardEntry = { ...f, caption: storyboardCaption(f), sheet: null, tile: null, problems };
    entries.push(entry);
    if (f.frame >= seeker.frameCount) { entry.dropped = "no-such-frame"; continue; }
    const data = await seeker.renderFrameRGBA(f.frame);
    // An equal picture that shows a problem the last one did not is kept: dropping it would hide the problem.
    const nothingNew = !marks || problems.every((p) => previousProblems.has(p.number));
    if (drop && previous && nothingNew && sameBytes(previous, data)) { entry.dropped = "identical"; continue; }
    previous = data;
    previousProblems = new Set(problems.map((p) => p.number));
    const boxes = marks ? problemBoxes(problems, seeker.recording.snapshot(f.frame)?.camera, seeker.pixelWidth, seeker.pixelHeight) : [];
    shown.push({ data, width: seeker.pixelWidth, height: seeker.pixelHeight, caption: entry.caption, ...(boxes.length ? { boxes } : {}) });
    shownEntries.push(entry);
  }
  const sheets = await contactSheets(shown, { ...sheet, canvasModule });
  sheets.forEach((s, i) => { for (const tile of s.tiles) { shownEntries[tile.frame].sheet = i; shownEntries[tile.frame].tile = tile; } });
  return { sheets, frames: entries, fps: seeker.fps, pixelWidth: seeker.pixelWidth, pixelHeight: seeker.pixelHeight };
}

/** Run a scene once, keeping only the frames a storyboard shows, at the tile's size unless a size was asked for. */
function storyboardSeeker(scene: any, fps: number, frames: ReadonlyArray<StoryboardFrame>, renderOptions: RenderOptions, sheet: ContactSheetOptions): Promise<FrameSeeker> {
  const sized = renderOptions.pixelWidth != null || renderOptions.pixelHeight != null || renderOptions.resolution != null || renderOptions.quality != null;
  return createFrameSeeker(scene, {
    ...renderOptions,
    ...(sized ? {} : { pixelWidth: sheet.tileWidth ?? 960, pixelHeight: sheet.tileHeight ?? 540 }),
    fps,
    keep: frames.map((f) => f.frame),
  });
}

/** One of the two scenes of a {@link renderStoryboardComparison}: the scene, and the `inspectMotion()` report of it. */
export interface StoryboardSubject {
  scene: any;
  report: ComparableReport & Pick<MotionReport, "fps">;
}

/** What the camera showed at a frame, to tell a moved object from a moved camera. */
export interface StoryboardCameraView {
  /** Middle of the visible frame, in scene units. */
  center: number[];
  /** Size of the visible frame, in scene units. */
  width: number;
  height: number;
  /** Roll in radians. */
  rotation: number;
  /** 3D cameras only: the viewing angles in radians. */
  phi?: number;
  theta?: number;
  gamma?: number;
}

/** One side of a pair: a frame, how it was captioned and what was seen there. */
export interface StoryboardPairSide extends StoryboardFrame {
  caption: string;
  /** Where it is on the pair's sheet, or null when the pair was dropped. */
  tile: ContactSheetTile | null;
  /** The problems this side's report saw at the frame, by the comparison's numbers. Boxed unless `marks` is false. */
  problems: NumberedProblem[];
  camera: StoryboardCameraView | null;
}

/** Two frames of the same moment, before on the left and after on the right. */
export interface StoryboardPairEntry {
  /** null when the scene has no such frame: its tile is empty and says so. */
  before: StoryboardPairSide | null;
  after: StoryboardPairSide | null;
  /** Which sheet it is on (0-based), or null when it was dropped. */
  sheet: number | null;
  /** Both pictures equal those of the pair before it, and neither shows a further problem. */
  dropped?: "identical";
  /** The two pictures are the same, pixel for pixel (null when a side is missing). */
  samePicture: boolean | null;
  /** The camera showed the same view on both sides (null when a side is missing). */
  sameCamera: boolean | null;
  /** Seconds by which the moment comes later after the change (null when a side is missing). */
  timeShift: number | null;
}

export interface StoryboardComparison {
  sheets: ContactSheet[];
  /** Every pair, in order, dropped ones included. */
  pairs: StoryboardPairEntry[];
  /** What became of each problem. Their numbers are the ones on the boxes, the same on both sides. */
  problems: ComparedProblem[];
}

/**
 * Draw two versions of a scene side by side (#173): for every moment of the
 * storyboard, the frame before a change on the left and the one after it on the
 * right, three pairs to a sheet. Each side is a scene and its `inspectMotion()`
 * report, both sampled alike. A problem has one number on both sides, and
 * `problems` says whether it is unresolved, resolved, new or unknown (see
 * `compareProblems`). Takes `renderStoryboard`'s options; `sheet.columns` must
 * be even. Returns PNG bytes; writes nothing.
 *
 * ```ts
 * const opts = { sampling: { mode: "segments" }, allOccurrences: true };
 * const { sheets, problems } = await renderStoryboardComparison(
 *   { scene: Draft, report: await inspectMotion(Draft, opts) },
 *   { scene: Fixed, report: await inspectMotion(Fixed, opts) },
 * );
 * ```
 */
export async function renderStoryboardComparison(
  before: StoryboardSubject, after: StoryboardSubject, options: StoryboardOptions = {},
): Promise<StoryboardComparison> {
  const { sheet: given = {}, dropIdentical, window, marks = true, ...renderOptions } = options;
  const sheet: ContactSheetOptions = { columns: 2, rows: 3, ...given };
  contactSheetLayout(0, sheet);
  if (sheet.columns! % 2) throw new RangeError(`renderStoryboardComparison: sheet.columns must be even, to keep each pair in one row (got ${sheet.columns})`);
  const canvasModule = sheet.canvasModule ?? await loadContactSheetCanvas();
  const { explicit, pairs } = storyboardPairs(before.report, after.report, window);
  const problems = compareProblems(before.report, after.report);
  const sides = ["before", "after"] as const;
  const seekers = {} as Record<(typeof sides)[number], FrameSeeker>;
  for (const side of sides) {
    const subject = side === "before" ? before : after;
    seekers[side] = await storyboardSeeker(subject.scene, subject.report.fps, pairs.flatMap((p) => p[side] ?? []), renderOptions, sheet);
  }

  const drop = dropIdentical ?? !explicit;
  const entries: StoryboardPairEntry[] = [];
  const shown: ContactSheetFrame[] = [];
  const shownPairs: StoryboardPairEntry[] = [];
  type Picture = { data: Uint8ClampedArray; width: number; height: number };
  const same = (a: Picture | null, b: Picture | null) => (a && b ? a.width === b.width && sameBytes(a.data, b.data) : a === b);
  let previous: { pictures: Array<Picture | null>; seen: Set<string> } | null = null;
  for (const pair of pairs) {
    const pictures: Array<Picture | null> = [];
    const parts: Array<StoryboardPairSide | null> = [];
    const tiles: ContactSheetFrame[] = [];
    for (const side of sides) {
      const f = pair[side], seeker = seekers[side];
      if (!f || f.frame >= seeker.frameCount) {
        const named = (f ?? pair[side === "before" ? "after" : "before"])!;
        pictures.push(null);
        parts.push(null);
        tiles.push({ data: new Uint8ClampedArray(4), width: 1, height: 1, caption: `${side} ${explicit ? `t=${named.time.toFixed(2)}` : `#${named.index}`}: no such frame` });
        continue;
      }
      const picture = { data: await seeker.renderFrameRGBA(f.frame), width: seeker.pixelWidth, height: seeker.pixelHeight };
      const camera = seeker.recording.snapshot(f.frame)?.camera ?? null;
      const seen = comparedProblemsAtFrame(problems, side, f.frame);
      const boxes = marks ? problemBoxes(seen, camera, picture.width, picture.height) : [];
      const caption = `${side} ${storyboardCaption(f)}`;
      pictures.push(picture);
      parts.push({ ...f, caption, tile: null, problems: seen, camera: camera && cameraView(camera) });
      tiles.push({ ...picture, caption, ...(boxes.length ? { boxes } : {}) });
    }
    const [b, a] = parts;
    const entry: StoryboardPairEntry = {
      before: b, after: a, sheet: null,
      samePicture: b && a ? same(pictures[0], pictures[1]) : null,
      sameCamera: b?.camera && a?.camera ? sameView(b.camera, a.camera) : null,
      timeShift: b && a ? a.time - b.time : null,
    };
    entries.push(entry);
    const seen = new Set(parts.flatMap((p, i) => (p?.problems ?? []).map((q) => `${sides[i]} ${q.number}`)));
    const nothingNew = !marks || [...seen].every((k) => previous?.seen.has(k));
    if (drop && previous && nothingNew && pictures.every((p, i) => same(p, previous!.pictures[i]))) { entry.dropped = "identical"; continue; }
    previous = { pictures, seen };
    shown.push(...tiles);
    shownPairs.push(entry);
  }
  const sheets = await contactSheets(shown, { ...sheet, canvasModule });
  sheets.forEach((s, i) => {
    for (const tile of s.tiles) {
      const entry = shownPairs[tile.frame >> 1], part = entry[sides[tile.frame % 2]];
      entry.sheet = i;
      if (part) part.tile = tile;
    }
  });
  return { sheets, pairs: entries, problems };
}

function cameraView(camera: any): StoryboardCameraView {
  const angles = isThreeDCamera(camera) ? { phi: camera.phi ?? 0, theta: camera.theta ?? 0, gamma: camera.gamma ?? 0 } : {};
  // Camera effects (a shake, a kick) move the picture as a pan or roll of the camera would.
  const [dx, dy] = camera.effectOffset ?? [0, 0];
  const center = [camera.frameCenter[0] + dx, camera.frameCenter[1] + dy, camera.frameCenter[2] ?? 0];
  return { center, ...visibleFrame(camera), rotation: (camera.rotation ?? 0) + (camera.effectRoll ?? 0), ...angles };
}

function sameView(a: StoryboardCameraView, b: StoryboardCameraView): boolean {
  const flat = (v: StoryboardCameraView) => [...v.center, v.width, v.height, v.rotation, v.phi ?? 0, v.theta ?? 0, v.gamma ?? 0];
  const x = flat(a), y = flat(b);
  return x.length === y.length && ("phi" in a) === ("phi" in b) && x.every((v, i) => Math.abs(v - y[i]) < 1e-6);
}

// Camera space is centred on the visible frame, y up, in the scene units the camera shows: map it onto the picture.
function problemBoxes(problems: NumberedProblem[], camera: any, pixelWidth: number, pixelHeight: number): ContactSheetBox[] {
  if (!camera) return [];
  const view = visibleFrame(camera);
  const sx = pixelWidth / view.width, sy = pixelHeight / view.height;
  return problems.flatMap((p) => p.bounds.map((r) => ({
    x: pixelWidth / 2 + r.x * sx, y: pixelHeight / 2 - (r.y + r.height) * sy,
    width: r.width * sx, height: r.height * sy, label: String(p.number),
  })));
}

function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Render a single still frame (by frame index or time in seconds) to a PNG.
//   await renderStill(MyScene, { output: "poster.png", time: 1.5 })
// `time` is the time in the video, at the frame rate a render with these options
// has. At or past the end it is the scene as construct() leaves it.
export async function renderStill(
  sceneOrConstruct: any,
  options: RenderOptions & { frame?: number; time?: number } = {},
) {
  // The frame rate can come from the scene or the config file, so only the render knows which frame `time` is.
  const at = options.frame != null ? { stillFrame: options.frame } : { stillTime: options.time ?? 0 };
  return render(sceneOrConstruct, { ...options, output: options.output ?? "still.png", ...at });
}

// Render a Scene subclass (or a construct function) to a video file.
//   await render(MyScene, { output: "out.mp4", quality: "medium" })
//   await render(async (scene) => { ... }, { output: "out.mp4" })
// Shared setup for render() and the frame seeker: resolve params, size, fps,
// fonts and camera exactly as render() always has, then build the canvas,
// renderer and Scene. Returns the resolved values; writes nothing to disk.
async function prepareRender(sceneOrConstruct: any, options: RenderOptions = {}) {
  const verbose = options.verbose ?? true;
  // Refuse a bad encoderPreset / crf / threads before anything is built.
  const encoderSettings = resolveEncoderSettings(options);

  // F8: resolve schema-validated params + calculateMetadata (Remotion-style). A
  // scene may expose a static `schema` (validates options.params) and/or a
  // static/instance `calculateMetadata` computing fps/width/height. Its result
  // is a fallback layer below explicit options.
  let sceneMeta: any = {};
  let resolvedParams: Record<string, any> | undefined;
  try {
    const { resolveSceneMetadata } = await import("./scene/scene_params.ts");
    const resolved = await resolveSceneMetadata(sceneOrConstruct, options.params);
    sceneMeta = resolved.metadata ?? {};
    if (options.params !== undefined) resolvedParams = resolved.params;
  } catch (e) {
    if (options.params !== undefined) throw e; // opted in -> surface schema errors
  }

  // Resolve dimensions / fps: resolution > pixel* > quality preset. We use the
  // layered config so a loaded manim.config file's defaults participate, but
  // explicit options always win.
  const preset = findQuality(options.quality);
  const q = preset ?? qualityOrMedium();
  let pixelWidth = options.pixelWidth ?? sceneMeta.width ?? manimConfig.pixelWidth ?? q.pixelWidth;
  let pixelHeight = options.pixelHeight ?? sceneMeta.height ?? manimConfig.pixelHeight ?? q.pixelHeight;
  if (preset) {
    pixelWidth = options.pixelWidth ?? preset.pixelWidth;
    pixelHeight = options.pixelHeight ?? preset.pixelHeight;
  }
  if (options.resolution) { [pixelWidth, pixelHeight] = options.resolution; }
  // Phase 1: style/aspect presets. Aspect ratio overrides dimensions; the style
  // preset supplies a background/font look. Explicit options still win.
  const { resolveStyle, resolveAspectRatio } = await import("./core/presets.ts");
  const stylePreset = resolveStyle(options.style);
  if (options.aspectRatio) {
    const ar = resolveAspectRatio(options.aspectRatio, options.pixelHeight ?? undefined);
    if (ar) {
      pixelWidth = options.pixelWidth ?? ar.pixelWidth;
      pixelHeight = options.pixelHeight ?? ar.pixelHeight;
    }
  }
  const fps = options.fps ?? preset?.fps ?? sceneMeta.fps ?? manimConfig.fps ?? q.fps;

  const background = options.background ?? stylePreset?.background ?? manimConfig.background ?? "#000000";
  const transparent = options.transparent ?? false;
  const saveLastFrame = options.saveLastFrame ?? false;
  const disableCaching = options.disableCaching ?? manimConfig.disable_caching ?? false;
  const saveSections = options.saveSections ?? manimConfig.save_sections ?? false;
  const fromNum = options.fromAnimationNumber ?? null;
  const uptoNum = options.uptoAnimationNumber ?? null;

  // Resolve the output path + effective format. transparent mp4 has no clean
  // path, so fall back to a .mov/prores4444 container (manim's behavior).
  // (shared with node-parallel.ts -- see core/render_format.ts)
  const { format, output } = resolveOutputFormat({
    format: options.format, output: options.output, transparent, encoder: options.encoder,
  });

  const { createCanvas, GlobalFonts } = await loadCanvas();
  autoRegisterFonts(GlobalFonts);
  // F5: register the async-asset preloads as delayRender blockers, then await the
  // gate. This unifies font/MathJax warm-up with any user delayRender() calls so
  // render() only proceeds once every registered asset has resolved.
  const { delayRenderUntil, waitForRender } = await import("./core/async_gate.ts");
  delayRenderUntil(loadVectorFont(options.vectorFont ?? stylePreset?.font ?? "sans-serif").catch(() => null), "font"); // for VText
  // Warm MathJax so MathTex(...) construction is synchronous inside construct().
  delayRenderUntil(import("./mobject/mathtex.ts").then((m) => m.initMathTex()).catch(() => null), "mathjax");
  await waitForRender();
  if (options.fonts && GlobalFonts) {
    for (const f of options.fonts) GlobalFonts.registerFromPath(f.path, f.name);
  }

  const canvas = createCanvas(pixelWidth, pixelHeight);
  const ctx = canvas.getContext("2d");
  // options.camera may be a ready-made Camera instance (e.g. a ThreeDCamera) or
  // a plain config object.
  const camera = options.camera instanceof Camera
    ? options.camera
    : new Camera({ pixelWidth, pixelHeight, background, ...options.camera });
  camera.pixelWidth = pixelWidth;
  camera.pixelHeight = pixelHeight;
  if (!camera.background) camera.background = background;
  // The createCanvas factory enables the effects pipeline's offscreen
  // compositing and cacheStatic() under Node (the renderer can't reach
  // @napi-rs/canvas itself -- it's only available via this file's async import).
  const renderer = new CanvasRenderer(ctx, camera, { createCanvas: (w, h) => createCanvas(w, h) });

  // See Scene.ts's computeRenderConfigHash() doc comment: the partial-segment
  // cache key needs this salt, or a render-config change (background,
  // resolution, 3D camera settings) can silently reuse a stale cached
  // segment from a run with different config.
  // Params-salted: two personalized renders sharing an output directory must
  // never collide on cached partials (see computeParamsHash's doc comment).
  const cacheConfigHash =
    computeRenderConfigHash({ pixelWidth, pixelHeight, background, fps, transparent, camera }) +
    (resolvedParams !== undefined ? `-p${computeParamsHash(resolvedParams)}` : "") +
    // Empty for the default preset / CRF, so existing caches still hit; a
    // draft partial never lands in a full-quality render.
    encoderCacheSalt(format, encoderSettings) +
    // Empty unless registerFont() was used (#137).
    registeredFontsCacheSalt();


  const scene = makeScene(sceneOrConstruct, { fps, camera, ...(resolvedParams !== undefined ? { params: resolvedParams } : {}) });

  // A Scene subclass may UPGRADE its camera in its constructor (ThreeDScene
  // swaps in a ThreeDCamera) — the renderer was bound to the camera built
  // above, so without re-binding, 3D scenes silently rendered with no
  // projection (found by the 3b1b sphere-unwrap recreation). Re-point the
  // renderer and carry the resolution/background onto the upgraded camera.
  if (scene.camera && scene.camera !== camera) {
    scene.camera.pixelWidth = pixelWidth;
    scene.camera.pixelHeight = pixelHeight;
    if (!scene.camera.background) scene.camera.background = background;
    (renderer as any).camera = scene.camera;
  }
  return { verbose, resolvedParams, pixelWidth, pixelHeight, fps, background, transparent, saveLastFrame, disableCaching, saveSections, fromNum, uptoNum, format, output, createCanvas, canvas, ctx, camera, renderer, cacheConfigHash, encoderSettings, scene };
}

/**
 * Render a scene to a file. With `options.timeline` set, also records the
 * run's timeline (markers, segments, per-layer keyframe/function tracks),
 * validates it against the bundled timeline JSON Schema, and writes it as
 * JSON (`<output>.timeline.json`, or the path given). The result then carries
 * `timeline` (the path). Without `timeline`, the render is unchanged.
 *
 * With an animation range (`fromAnimationNumber`/`uptoAnimationNumber`) the
 * timeline describes the frames the video holds: segments outside the range
 * are left out, and `firstFrameTime`/`frameCount`/`duration` are those of the
 * emitted frames (times stay scene-clock seconds, so they match a full render).
 *
 * @example
 * await render(MyScene, { output: "out.mp4", timeline: true });
 * // -> out.mp4 + out.timeline.json
 */
export async function render(sceneOrConstruct: any, options: RenderOptions = {}) {
  if (!options.timeline) return renderInner(sceneOrConstruct, options);
  const { TimelineRecorder } = await import("./timeline/recorder.ts");
  // With a range, frames of skipped segments are not in the video, so the
  // timeline leaves them out. (The cached path skips reused segments whose
  // frames ARE in the video, but it is never used with a range.)
  const ranged = options.fromAnimationNumber != null || options.uptoAnimationNumber != null;
  let recorder: InstanceType<typeof TimelineRecorder> | undefined;
  let size: { width: number; height: number } | undefined;
  let output = options.output ?? "media/scene.mp4";
  const result: any = await renderInner(sceneOrConstruct, options, (scene, prep) => {
    recorder = new TimelineRecorder(scene, { omitSkippedFrames: ranged });
    size = { width: prep.pixelWidth, height: prep.pixelHeight };
    output = prep.output;
  });
  if (!recorder) return result;
  recorder.detach();
  const timelinePath = await writeTimelineDoc(recorder, size, output, options);
  return { ...result, timeline: timelinePath };
}

// Build, validate and write a recorder's timeline document; returns its path.
async function writeTimelineDoc(
  recorder: { build(o: any): any },
  size: { width: number; height: number } | undefined,
  output: string,
  options: RenderOptions,
): Promise<string> {
  const { assertValidTimeline } = await import("./timeline/validate.ts");
  const doc = recorder.build({ generator: { name: "ecmanim", version: packageVersion() }, size });
  assertValidTimeline(doc);
  const outPath = resolve(output);
  const timelinePath = typeof options.timeline === "string"
    ? resolve(options.timeline)
    : outPath.replace(/\.[^./\\]+$/, "") + ".timeline.json";
  mkdirSync(dirname(timelinePath), { recursive: true });
  writeFileSync(timelinePath, JSON.stringify(doc, null, 2) + "\n");
  if (options.verbose !== false) console.log(`✓ Timeline -> ${timelinePath}`);
  return timelinePath;
}

/**
 * Write a scene's timeline JSON without rendering any frames: runs
 * construct() once with drawing switched off, records the timeline exactly
 * as `render(scene, { timeline: true })` would, validates it and writes it to
 * `options.timeline` (a path) or `<output>.timeline.json`. Size and fps come
 * from the same options as render(). renderParallel() uses this to add a
 * timeline to a parallel render.
 *
 * @example
 * const { timeline } = await renderTimeline(MyScene, { output: "out.mp4", quality: "low" });
 * // -> out.timeline.json (no video written)
 */
export async function renderTimeline(
  sceneOrConstruct: any, options: RenderOptions = {},
): Promise<{ timeline: string; frames: number; fps: number; pixelWidth: number; pixelHeight: number }> {
  const { TimelineRecorder } = await import("./timeline/recorder.ts");
  const prep = await prepareRender(sceneOrConstruct, { ...options, verbose: false });
  const { scene } = prep;
  // Every segment is skipped and no frame is drawn; the clock, the animations
  // and the recorder run exactly as in a render.
  scene.frameHandler = async () => {};
  scene.onSegment = () => ({ skip: true });
  const recorder = new TimelineRecorder(scene);
  try {
    await runConstruct(sceneOrConstruct, scene, prep.resolvedParams);
  } finally {
    recorder.detach();
  }
  const timeline = await writeTimelineDoc(
    recorder, { width: prep.pixelWidth, height: prep.pixelHeight }, prep.output,
    { ...options, timeline: options.timeline || true },
  );
  return { timeline, frames: scene.frameCount, fps: prep.fps, pixelWidth: prep.pixelWidth, pixelHeight: prep.pixelHeight };
}

let _pkgVersion: string | undefined;
function packageVersion(): string | undefined {
  if (_pkgVersion !== undefined) return _pkgVersion || undefined;
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    _pkgVersion = typeof pkg.version === "string" ? pkg.version : "";
  } catch {
    _pkgVersion = "";
  }
  return _pkgVersion || undefined;
}

type OnPrepared = (scene: Scene, prep: { pixelWidth: number; pixelHeight: number; fps: number; output: string }) => void;

async function renderInner(sceneOrConstruct: any, options: RenderOptions = {}, onPrepared?: OnPrepared) {
  // max_files_cached (#146): validated up front so a bad value fails before rendering.
  const maxFilesCached = resolveMaxFilesCached(options.maxFilesCached !== undefined ? options.maxFilesCached : manimConfig.max_files_cached);
  const prep = await prepareRender(sceneOrConstruct, options);
  // render() always writes this scene's frames to a file, so a clock rewind
  // (scene.restoreState(), #159) is refused for its whole run.
  prep.scene.writingFrames = true;
  try {
    return await renderPrepared(sceneOrConstruct, options, prep, maxFilesCached, onPrepared);
  } finally {
    prep.scene.writingFrames = false;
  }
}

async function renderPrepared(
  sceneOrConstruct: any,
  options: RenderOptions,
  prep: Awaited<ReturnType<typeof prepareRender>>,
  maxFilesCached: number | null,
  onPrepared?: OnPrepared,
) {
  const { verbose, resolvedParams, pixelWidth, pixelHeight, fps, background, transparent, saveLastFrame, disableCaching, saveSections, fromNum, uptoNum, format, output, createCanvas, canvas, ctx, camera, renderer, cacheConfigHash, encoderSettings, scene } = prep;
  onPrepared?.(scene, { pixelWidth, pixelHeight, fps, output });
  const outPath = resolve(output);
  mkdirSync(dirname(outPath), { recursive: true });

  // Range filtering (from/upto animation number). When active we mark segments
  // outside the range as skipped so their frames are not emitted, but time still
  // advances so downstream mobject state is correct.
  if (fromNum != null || uptoNum != null) {
    scene.onSegment = (rec: { index: number; kind: string; hash: string; startFrame: number }) => {
      const below = fromNum != null && rec.index < fromNum;
      const above = uptoNum != null && rec.index > uptoNum;
      return (below || above) ? { skip: true } : undefined;
    };
  }

  // --- renderStill: capture exactly one frame (by index) as PNG and return. ---
  const still = options.stillFrame ?? (options.stillTime != null ? Math.round(options.stillTime * fps) : null);
  if (still != null) {
    const target = Math.max(0, Math.floor(still));
    const pngPath = outPath.replace(/\.[^.]+$/, "") + ".png";
    let captured: any = null;
    scene.frameHandler = async (mobjects: any, frame: number) => {
      if (frame === target && captured == null) {
        renderer.renderScene(mobjects);
        captured = canvas.toBuffer("image/png");
      }
    };
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (captured == null) { renderer.renderScene(scene.mobjects); captured = canvas.toBuffer("image/png"); }
    writeFileSync(pngPath, captured);
    if (verbose) console.log(`✓ Saved still frame ${target} -> ${pngPath}`);
    return { output: pngPath, frame: target, fps, pixelWidth, pixelHeight, sounds: 0, still: true };
  }

  // --- svg: emit resolution-independent vector output. With saveLastFrame a
  //     single .svg; otherwise a numbered .svg sequence. Uses the SVGRenderer
  //     (same camera projection as canvas). See docs/renderers.md. ---
  if (format === "svg") {
    const { SVGRenderer } = await import("./renderer/SVGRenderer.ts");
    const svg = new SVGRenderer(camera, { background: transparent ? null : (background as string) });
    if (saveLastFrame) {
      const svgPath = outPath.replace(/\.[^.]+$/, "") + ".svg";
      let last = "";
      scene.frameHandler = async (mobjects: any[]) => { last = svg.renderToString(mobjects); };
      await runConstruct(sceneOrConstruct, scene, resolvedParams);
      if (!last) last = svg.renderToString(scene.mobjects);
      writeFileSync(svgPath, last);
      if (verbose) console.log(`✓ Saved SVG -> ${svgPath}`);
      return { output: svgPath, frames: 1, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections, lastFrame: true };
    }
    const frameDir = outPath.replace(/\.[^.]+$/, "") + "_svg";
    mkdirSync(frameDir, { recursive: true });
    let frameIndex = 0, emitted = 0;
    scene.frameHandler = async (mobjects: any[]) => {
      emitted++;
      writeFileSync(`${frameDir}/frame_${String(frameIndex++).padStart(6, "0")}.svg`, svg.renderToString(mobjects));
    };
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (verbose) console.log(`✓ Wrote ${emitted} SVG frames -> ${frameDir}`);
    return { output: frameDir, frames: emitted, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections };
  }

  // --- saveLastFrame: render everything, keep only the final drawn frame, write
  //     it as a single PNG, and return (no video). ---
  if (saveLastFrame) {
    const pngPath = outPath.replace(/\.[^.]+$/, "") + ".png";
    let lastBuf: any = null;
    scene.frameHandler = async (mobjects: any[]) => {
      renderer.renderScene(mobjects);
      lastBuf = canvas.toBuffer("image/png");
    };
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (!lastBuf) { renderer.renderScene(scene.mobjects); lastBuf = canvas.toBuffer("image/png"); }
    writeFileSync(pngPath, lastBuf);
    if (verbose) console.log(`✓ Saved last frame -> ${pngPath}`);
    return { output: pngPath, frames: 1, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections, lastFrame: true };
  }

  // --- png-sequence: write numbered PNGs to a directory. ---
  if (format === "png-sequence") {
    const frameDir = outPath.replace(/\.[^.]+$/, "") + "_frames";
    mkdirSync(frameDir, { recursive: true });
    let frameIndex = 0;
    let emitted = 0;
    scene.frameHandler = async (mobjects: any[]) => {
      renderer.renderScene(mobjects);
      emitted++;
      writeFileSync(`${frameDir}/frame_${String(frameIndex++).padStart(6, "0")}.png`, canvas.toBuffer("image/png"));
    };
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (emitted === 0) await scene.emitFrame();
    if (verbose) console.log(`✓ Rendered ${emitted} frames @ ${fps}fps -> ${frameDir}`);
    return { output: frameDir, frames: emitted, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections };
  }

  // --- First-party JS encoders (apng | zip | gif with encoder:"js"): frames are
  //     read back as raw RGBA and streamed into src/encoders -- no ffmpeg, no
  //     partial-movie cache. Audio, sections and watermark need ffmpeg and are
  //     not applied on this path. ---
  if (isJsEncoderFormat(format, options.encoder)) {
    if (options.watermark) {
      throw new Error(`render(): watermark needs ffmpeg and is not supported with format "${format}" (JS encoders)`);
    }
    const { createFrameEncoder } = await import("./encoders/index.ts");
    const enc = await createFrameEncoder(format as "apng" | "zip" | "gif", { width: pixelWidth, height: pixelHeight, fps });
    let jsEmitted = 0;
    scene.frameHandler = async (mobjects: any[]) => {
      renderer.renderScene(mobjects);
      jsEmitted++;
      enc.addFrame(ctx.getImageData(0, 0, pixelWidth, pixelHeight).data);
    };
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (jsEmitted === 0) await scene.emitFrame();
    // Atomic write, same pattern as the ffmpeg single-stream path.
    const tmp = tempPathFor(outPath);
    try {
      writeFileSync(tmp, enc.finish());
      renameSync(tmp, outPath);
    } catch (err) {
      try { rmSync(tmp, { force: true }); } catch { /* never created */ }
      throw err;
    }
    if (verbose) console.log(`✓ Rendered ${jsEmitted} frames @ ${fps}fps -> ${outPath} (JS ${format} encoder)`);
    return { output: outPath, frames: jsEmitted, fps, pixelWidth, pixelHeight, sounds: 0, sections: scene.sections };
  }

  // --- Caching path: render each play()/wait segment to its own partial movie
  //     file keyed by content hash; reuse unchanged partials; concat to final. ---
  const cacheDir = join(dirname(outPath), "partial");
  let emitted = 0;
  let reusedPartials = 0;
  const useCache = !disableCaching && (fromNum == null && uptoNum == null);

  if (useCache) {
    mkdirSync(cacheDir, { recursive: true });
    const partialExt = format === "webm" ? "webm" : format === "mov" ? "mov" : "mp4";

    // Stream emitted frames by segment id. Each play()/wait bumps activeSeg to
    // rec.index; a segment whose partial already exists on disk is skipped.
    // Frames drawn outside a segment (moveCamera(), scene.emitFrame()) have no
    // key: they go to a file of their own after segment activeSeg (-1: before
    // the first one), written anew by every render.
    const segments = createPartialEncoder({ fps, pixelWidth, pixelHeight, format, transparent, verbose, encoderSettings });
    const segPaths = new Map<number, string>();   // segId -> partial file
    const loose = new Set<number>();
    let activeSeg = -1;
    // Salt every partial's cache key with cacheConfigHash (see above) so a
    // render-config change can never reuse a segment produced under a
    // different config, even when the animation content hash is identical.
    const names = partialNames(cacheDir, cacheConfigHash, partialExt, outPath);

    scene.onSegment = (rec: { index: number; kind: string; hash: string; startFrame: number; uncached?: boolean }) => {
      activeSeg = rec.index;
      const partialPath = names.segment(rec);
      segPaths.set(rec.index, partialPath);
      options.onProgress?.({ segmentsDone: rec.index, segmentsTotal: -1 });
      // A segment that is rendered every time: drop the partial an earlier render left under its key.
      if (rec.uncached) rmSync(partialPath, { force: true });
      const reuse = existsSync(partialPath);
      if (reuse) reusedPartials++;
      return reuse ? { skip: true } : undefined;
    };
    scene.frameHandler = createRgbaFrameHandler(renderer, ctx, pixelWidth, pixelHeight, async (frame) => {
      emitted++;
      if (scene._inSegment) return segments.write(activeSeg, segPaths.get(activeSeg)!, frame);
      const path = names.loose(activeSeg);
      if (!loose.has(activeSeg)) { loose.add(activeSeg); rmSync(path, { force: true }); }
      await segments.write(`after${activeSeg}`, path, frame);
    });

    try {
      await runConstruct(sceneOrConstruct, scene, resolvedParams);
      // A fully reused scene already has its frames on disk. Only a scene
      // without any segments or explicit frames needs the still fallback.
      if (emitted === 0 && scene.frameCount === 0) await scene.emitFrame();
      await segments.finish();
    } catch (err) {
      await segments.abort();
      throw err;
    }
    reusedPartials += segments.reused;

    // Build the concat order: one partial per play()/wait record (in play
    // order), each followed by the frames drawn after it. Reused segments
    // contribute their existing on-disk partial.
    const concatList = names.inOrder(scene.playRecords, (i) => loose.has(i));

    if (concatList.length === 1) {
      await remuxCopy(concatList[0], outPath, verbose);
    } else if (concatList.length > 1) {
      await concatPartials(concatList, outPath, verbose);
    }
    // max_files_cached (#146): off unless set. Never removes this render's own partials.
    if (maxFilesCached !== null) {
      const pruned = prunePartialCache(cacheDir, maxFilesCached, concatList);
      if (verbose && pruned.removed.length) console.log(`Pruned ${pruned.removed.length} cached partial(s) (max_files_cached = ${maxFilesCached})`);
    }

    if (scene.sounds && scene.sounds.length) {
      await muxAudio(outPath, scene.sounds, format, verbose);
    }
    if (saveSections) await writeSections(scene, outPath, format, verbose);

    if (verbose) {
      console.log(`✓ Rendered ${emitted} frames @ ${fps}fps -> ${outPath} (${reusedPartials} partial(s) reused)`);
    }
    if (options.watermark) await (await import("./core/watermark.ts")).applyWatermark(outPath, options.watermark);
    return { output: outPath, frames: emitted, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections, reusedPartials, cached: true };
  }

  // --- Single-stream path (caching disabled or range filtering active). ---
  const encoder = createFfmpegEncoder({ fps, pixelWidth, pixelHeight, outPath, format, transparent, verbose, inputFormat: "rgba", encoderSettings });
  scene.frameHandler = createRgbaFrameHandler(renderer, ctx, pixelWidth, pixelHeight, async (frame) => {
    emitted++;
    await encoder.write(frame);
  });

  try {
    await runConstruct(sceneOrConstruct, scene, resolvedParams);
    if (emitted === 0) await scene.emitFrame();
    await encoder.finish();
  } catch (err) {
    await encoder.abort();
    throw err;
  }

  if (scene.sounds && scene.sounds.length) {
    await muxAudio(outPath, scene.sounds, format, verbose);
  }
  if (saveSections) await writeSections(scene, outPath, format, verbose);

  if (verbose) {
    console.log(`✓ Rendered ${emitted} frames @ ${fps}fps -> ${outPath}`);
  }
  if (options.watermark) await (await import("./core/watermark.ts")).applyWatermark(outPath, options.watermark);
  return { output: outPath, frames: emitted, fps, pixelWidth, pixelHeight, sounds: scene.sounds?.length ?? 0, sections: scene.sections };
}


/** Delete the partial-movie-file cache directory next to an output path. */
export function flushCache(outputOrDir: string): void {
  const p = resolve(outputOrDir);
  // Accept either an output file (whose sibling `partial/` is cleared) or a dir.
  let dir = p;
  try {
    if (existsSync(p) && !readdirSync(p)) { /* is dir */ }
  } catch { dir = dirname(p); }
  const partial = existsSync(join(p, "partial")) ? join(p, "partial") : join(dirname(p), "partial");
  if (existsSync(partial)) rmSync(partial, { recursive: true, force: true });
}

// Write each section to media/sections/<name>.<ext> and a <Scene>.json index in
// manim's sections format: [{ name, type, video, id, ... }].
async function writeSections(scene: Scene, outPath: string, format: string, verbose: boolean): Promise<void> {
  scene.finalizeSections();
  if (!scene.sections || scene.sections.length === 0) return;
  const ext = format === "webm" ? "webm" : format === "mov" ? "mov" : "mp4";
  const sectionsDir = join(dirname(outPath), "sections");
  mkdirSync(sectionsDir, { recursive: true });
  const sceneName = basename(outPath).replace(/\.[^.]+$/, "");
  const fps = scene.fps;
  const index: any[] = [];
  for (const sec of scene.sections) {
    const videoName = `${sceneName}_${String(sec.id).padStart(4, "0")}.${ext}`;
    const videoPath = join(sectionsDir, videoName);
    const start = sec.startFrame / fps;
    const dur = Math.max(0, (sec.endFrame - sec.startFrame) / fps);
    // Extract the section's time range from the full output (re-encode to be safe).
    const args = ["-y", "-ss", String(start), "-i", outPath, "-t", String(dur || 1 / fps), videoPath];
    await runFfmpeg(args, verbose, false);
    index.push({
      name: sec.name,
      type: sec.type,
      video: videoName,
      codec_name: format === "webm" ? "vp9" : format === "mov" ? "prores" : "h264",
      width: scene.camera?.pixelWidth ?? 0,
      height: scene.camera?.pixelHeight ?? 0,
      avg_frame_rate: `${fps}/1`,
      duration: dur,
      nb_frames: sec.endFrame - sec.startFrame,
      id: sec.id,
    });
  }
  writeFileSync(join(sectionsDir, `${sceneName}.json`), JSON.stringify(index, null, 2));
  if (verbose) console.log(`✓ Wrote ${index.length} section(s) -> ${sectionsDir}`);
}

// Overlay scheduled audio clips onto a rendered video with ffmpeg (delay each to
// its start time, apply gain, mix, and remux keeping the video stream as-is).
async function muxAudio(videoPath: string, sounds: any[], format: string, verbose: boolean) {
  const inputs = ["-i", videoPath];
  const filters: string[] = [];
  const labels: string[] = [];
  sounds.forEach((s: any, i: number) => {
    inputs.push("-i", resolve(s.file));
    const d = Math.max(0, Math.round((s.time ?? 0) * 1000));
    filters.push(`[${i + 1}:a]adelay=${d}|${d},volume=${s.gain ?? 1}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  const filterComplex = sounds.length === 1
    ? filters[0]
    : `${filters.join(";")};${labels.join("")}amix=inputs=${sounds.length}:normalize=0[aout]`;
  const audioLabel = sounds.length === 1 ? "[a0]" : "[aout]";
  const audioCodec = format === "webm" ? "libopus" : "aac";
  const tmp = videoPath.replace(/(\.[^.]+)$/, ".withaudio$1");

  const args = [
    "-y", ...inputs,
    "-filter_complex", filterComplex,
    "-map", "0:v", "-map", audioLabel,
    "-c:v", "copy", "-c:a", audioCodec, tmp,
  ];
  await new Promise<void>((res, rej) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "inherit", verbose ? "inherit" : "ignore"] });
    ff.on("close", (code: number) => (code === 0 ? res() : rej(new Error("ffmpeg audio mux exited " + code))));
    ff.on("error", rej);
  });
  renameSync(tmp, videoPath);
}

// Load a bitmap for ImageMobject (Node: via @napi-rs/canvas).
export async function loadImage(src: any) {
  const { loadImage: load } = await loadCanvas();
  return load(src);
}

// Convenience: load an image file straight into an ImageMobject.
export async function imageMobject(src: any, config: any = {}) {
  const { ImageMobject } = await import("./mobject/image_mobject.ts");
  return new ImageMobject(await loadImage(src), config);
}

// manim parity: `ImageMobject(np.uint8([[...]]))` — build a drawable bitmap
// from a raw pixel array (2D grayscale or 3D RGB/RGBA). Returns a canvas
// usable anywhere a loaded image is (e.g. `new ImageMobject(await
// imageFromArray(arr))`).
export async function imageFromArray(array: any): Promise<any> {
  const { normalizePixelArray } = await import("./core/pixel_array.ts");
  const { width, height, data } = normalizePixelArray(array);
  const { createCanvas } = await loadCanvas();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(data);
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

// Load an SVG file into an SVGMobject (Node: read from disk).
export async function loadSVG(path: string, config: any = {}) {
  const { readFileSync } = await import("node:fs");
  const { SVGMobject } = await import("./mobject/svg_mobject.ts");
  return new SVGMobject(readFileSync(resolve(path), "utf8"), config);
}

/**
 * Read a source file into a `Code` (manim's `Code(code_file=...)`). The
 * language comes from the file's extension unless `config.language` names one.
 * An `http:` or `https:` URL is fetched; an error response throws.
 */
export async function loadCode(path: string | URL, config: CodeConfig = {}): Promise<Code> {
  if (/^https?:\/\//i.test(String(path))) return codeFromUrl(path, config);
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const file = /^file:/i.test(String(path)) ? fileURLToPath(path) : resolve(String(path));
  return codeFromFile(readFileSync(file, "utf8"), file, config);
}

// Node-only plugin loader (the analog of manim.cfg's `[CLI] plugins`). Accepts a
// config object `{ plugins: [...] }` or a path to a manim.config.{js,json} that
// default-exports one. Each entry is a plugin object or a module specifier whose
// default export is the plugin. Registered via the shared registry.
export async function loadPlugins(config: string | { plugins?: any[] } = "manim.config.js") {
  const { registry } = await import("./index.ts");
  let cfg: any = config;
  if (typeof config === "string") {
    const { pathToFileURL } = await import("node:url");
    const p = resolve(config);
    if (p.endsWith(".json")) {
      const { readFileSync } = await import("node:fs");
      cfg = JSON.parse(readFileSync(p, "utf8"));
    } else {
      const mod = await import(pathToFileURL(p).href);
      cfg = mod.default ?? mod;
    }
  }
  for (const entry of cfg?.plugins ?? []) {
    const plugin = typeof entry === "string" ? (await import(entry)).default : entry;
    if (plugin) registry.use(plugin);
  }
  return registry;
}
