// F4 — parallel segment rendering orchestration + worker entry (NODE-ONLY).
//
// Reuses the EXISTING partial-movie-file cache (see node.ts): each play()/wait()
// segment is encoded to `partial/{hash}.{ext}` and the final video is the ffmpeg
// concat of those partials in play order. The only thing this file changes is
// WHERE each segment is encoded — instead of one process rendering every
// segment sequentially, we shard the segments across worker_threads.
//
// PARALLELISM MECHANISM: worker_threads. Node runs `.ts` natively in this
// project, and `new Worker(fileURL_to_ts)` inherits that — verified working
// (workerData passes through, the worker's own `.ts` imports resolve). We do NOT
// use child_process; worker_threads is lighter and shares the module cache
// warm-up cost less. (If a future Node dropped native `.ts` in workers, the
// fallback would be child_process spawning `node <this-file>`; not needed here.)
//
// DETERMINISM REQUIREMENT: construct() MUST be deterministic. Each worker
// re-runs the *entire* construct() (advancing time through skipped segments to
// keep mobject state correct) and only emits frames for its assigned segments.
// The content hash of a segment must therefore be identical across workers and
// across runs. Unseeded Math.random(), Date.now(), or other nondeterminism in
// construct() will produce mismatched hashes / wrong frames. Seed any randomness.
//
// Only the standard mp4/webm(/mov) cache path is parallelized. saveLastFrame and
// png-sequence are NOT supported here (they have no segment/partial model) — the
// caller should use node.ts render() for those.

/// <reference types="node" />
import { mkdirSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import os from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { Camera, CanvasRenderer } from "./renderer/CanvasRenderer.ts";
import { Scene, computeRenderConfigHash, computeParamsHash, runAndDispose } from "./scene/Scene.ts";
import { inSceneRun } from "./core/noise.ts";
import { checkSeed, startRandom, startRandomOfFields } from "./core/random.ts";
import { config as manimConfig, renderConfig } from "./_config.ts";
import { muteWarnOnce } from "./core/warn_once.ts";
import { sceneExport } from "./scene/orchestrate.ts";
import { discoverScene, partitionSegments } from "./scene/render_frame.ts";
// Shared ffmpeg helpers — the single source of truth for both the sequential
// (node.ts) and parallel cache paths, keeping partial files byte-compatible.
import { frameEncoding, isJsEncoderFormat, resolveOutputFormat } from "./core/render_format.ts";
import { notANumber } from "./core/number_arg.ts";
import { adoptSceneCamera, fillFromConfig, resolveRenderSettings } from "./core/render_settings.ts";
import { snapshotCamera } from "./scene/seek.ts";
import { joinPartials, removeTempFilesOf } from "./renderer/ffmpeg.ts";
import { hasTempFilesIn, isTemporary } from "./renderer/leftovers.ts";
import { stayAwake } from "./renderer/stay_awake.ts";
import { addSoundAndSections } from "./renderer/finish_video.ts";
import { fontOptionCacheSalt, registeredFontEntries, registeredFontsCacheSalt, restoreRegisteredFonts } from "./renderer/fonts-node.ts";
import { prunePartialCache, resolveMaxFilesCached, partialNames } from "./renderer/partial_cache.ts";
import "./scene/known_classes.ts";
import { createRgbaFrameHandler, createPartialEncoder } from "./renderer/raw_frames.ts";
import { backgroundAlpha } from "./core/background.ts";
import { resolveEncoderSettings, encoderCacheSalt } from "./core/encoder_settings.ts";
import type { EncoderPreset, EncoderSettings } from "./core/encoder_settings.ts";
import { logMessage } from "./core/log.ts";
import { withLogFile } from "./renderer/log_file.ts";
import { openBar } from "./renderer/progress_bar.ts";

/**
 * Takes every option of render(), see RenderOptions. What the workers cannot
 * share out (a still, the last frame, an animation range, numbered image
 * files, the JS encoders, a ready-made Camera) is rendered without them.
 */
export interface RenderParallelOptions {
  fps?: number;
  quality?: string;
  format?: string;
  /** "js" = first-party apng/zip/gif encoders (rendered sequentially). See RenderOptions.encoder. */
  encoder?: "ffmpeg" | "js";
  outPath?: string;
  output?: string; // alias for outPath (parity with node.ts render())
  background?: string;
  pixelWidth?: number;
  pixelHeight?: number;
  resolution?: [number, number];
  workers?: number;
  verbose?: boolean;
  /** Draw every segment anew and leave the partial cache alone, as RenderOptions.disableCaching does. */
  disableCaching?: boolean;
  /** Cap on the files kept in `<output dir>/partial`; same contract as
   *  RenderOptions.maxFilesCached. Pruning runs once, in the main thread,
   *  after the concat; workers never delete cache files. */
  maxFilesCached?: number | null;
  /** Keep the alpha channel; mp4 becomes a .mov file. */
  transparent?: boolean;
  /** Also write one video per section and their JSON index, as RenderOptions.saveSections does. */
  saveSections?: boolean;
  /** Burn a text or image watermark into the finished video. */
  watermark?: import("./core/watermark.ts").WatermarkConfig;
  /** Named STYLE_PRESET. */
  style?: string;
  /** Named ASPECT_RATIO_PRESET or "W:H". */
  aspectRatio?: string;
  /** Only the final frame, as a PNG: rendered without workers. */
  saveLastFrame?: boolean;
  camera?: any;
  /** libx264 preset / CRF for mp4 output, ffmpeg `-threads`, and the `draft`
   *  shortcut (ultrafast + crf 28). Same contract as RenderOptions; workers
   *  encode with them and non-default partials are cached apart. */
  encoderPreset?: EncoderPreset | (string & {});
  crf?: number;
  threads?: number;
  draft?: boolean;
  /** Scene params, validated by the scene's static `schema` (same contract
   *  as node.ts render()). Salted into the partial cache key — personalized
   *  renders never collide on cached partials. */
  params?: Record<string, any>;
  /** Progress at worker-completion granularity (segmentsTotal known upfront
   *  from the discovery manifest). */
  onProgress?: (p: { segmentsDone: number; segmentsTotal: number }) => void;
  /** Also write the run's timeline JSON, as node.ts render()'s `timeline`:
   *  `true` writes `<outPath>.timeline.json`; a string is the path. Recorded
   *  in the main thread by one drawing-free run of construct() (renderTimeline),
   *  so it is the same document a sequential render writes. Default off. */
  timeline?: boolean | string;
  [k: string]: any;
}

// The options with the size, frame rate, background and font that render() would
// use, and the resolved params (undefined when the caller didn't opt in).
// Deterministic: workers and the concat step must derive the SAME params (and
// thus the same cache salt) independently.
async function resolveOptions(target: any, given: RenderParallelOptions): Promise<{ options: RenderParallelOptions; params?: Record<string, any> }> {
  const options = fillFromConfig(given);
  const { resolvedParams, pixelWidth, pixelHeight, fps, background, vectorFont } = await resolveRenderSettings(target, options);
  return {
    options: { ...options, pixelWidth, pixelHeight, fps, background, vectorFont, quality: undefined, resolution: undefined, style: undefined, aspectRatio: undefined },
    params: resolvedParams,
  };
}

// ---------------------------------------------------------------------------
// Output path, format and cache of a render — mirrors node.ts render() so partials
// produced here are byte-compatible with (and reusable by) node.ts's cache.
// ---------------------------------------------------------------------------
interface Resolved {
  fps: number;
  pixelWidth: number;
  pixelHeight: number;
  background: string;
  format: string;
  transparent: boolean;
  outPath: string;
  cacheDir: string;
  encoderSettings: EncoderSettings;
  /** Partial cache-key suffix for non-default encoder settings ("" by default). */
  encoderSalt: string;
}

function resolveRender(options: RenderParallelOptions, partialDir?: string): Resolved {
  // Set by resolveOptions().
  const { pixelWidth, pixelHeight, fps, background } = options as Required<RenderParallelOptions>;
  const transparent = options.transparent ?? false;
  const { format, output } = resolveOutputFormat({
    format: options.format, output: options.outPath ?? options.output, transparent, encoder: options.encoder,
  });

  const outPath = resolve(output);
  const cacheDir = partialDir ?? join(dirname(outPath), "partial");
  const encoderSettings = resolveEncoderSettings(options);
  const encoderSalt = encoderCacheSalt(format, encoderSettings);
  return { fps, pixelWidth, pixelHeight, background, format, transparent, outPath, cacheDir, encoderSettings, encoderSalt };
}

// ---------------------------------------------------------------------------
// Scene module loading — dynamic import by path + export name. A module may
// export a Scene subclass, a Scene instance factory, or a plain construct fn.
// ---------------------------------------------------------------------------
async function loadSceneTarget(sceneModulePath: string, sceneExportName: string): Promise<any> {
  const url = pathToFileURL(resolve(sceneModulePath)).href;
  startRandomOfFields(checkSeed(manimConfig.seed, "config: seed")); // what the file draws at once is the same in every worker
  const mod = await import(url);
  const exp = sceneExport(mod, sceneExportName);
  if (exp == null) {
    throw new Error(`Scene export "${sceneExportName}" not found in ${sceneModulePath}`);
  }
  return exp;
}

// Best-effort warmups mirroring node.ts render(): register fonts + warm MathJax
// so a scene that builds Text/MathTex during construct() works inside a worker.
async function warmupBackend(canvasMod: any, vectorFont?: string, fonts?: Array<{ path: string; name: string }>) {
  try {
    const { autoRegisterFonts, loadVectorFont } = await import("./renderer/fonts-node.ts");
    autoRegisterFonts(canvasMod.GlobalFonts);
    await loadVectorFont(vectorFont ?? "sans-serif").catch(() => null);
    if (fonts && canvasMod.GlobalFonts) {
      for (const f of fonts) canvasMod.GlobalFonts.registerFromPath(f.path, f.name);
    }
  } catch { /* fonts optional */ }
  try {
    await import("./mobject/mathtex.ts").then((m: any) => m.initMathTex());
  } catch { /* MathJax optional */ }
}

async function loadCanvasMod(): Promise<any> {
  try {
    return await import("@napi-rs/canvas");
  } catch (e: any) {
    throw new Error("@napi-rs/canvas is required for Node rendering. npm install @napi-rs/canvas\n" + e.message);
  }
}

// Build a Scene instance from a loaded target, wiring the CanvasRenderer, and
// returning both the scene and a function that runs its construct(). Shared by
// discovery (via render_frame) and the worker render path.
function buildScene(target: any, opts: { fps: number; camera: Camera; params?: Record<string, any> }): { scene: Scene; run: () => Promise<void> } {
  const { fps, camera, params } = opts;
  if (target instanceof Scene) {
    const scene = target;
    (scene as any).fps = fps;
    (scene as any).camera = camera;
    if (params !== undefined) scene.params = params;
    return { scene, run: async () => { await scene.render(); } };
  }
  if (typeof target === "function" && target.prototype instanceof Scene) {
    const scene = new target({ fps, camera, ...(params !== undefined ? { params } : {}) });
    return { scene, run: async () => { await scene.render(); } };
  }
  if (typeof target === "function") {
    // Plain construct(scene) function; params ride as the 2nd argument
    // (same contract as orchestrate.ts's runConstruct props).
    const scene = new Scene({ fps, camera, ...(params !== undefined ? { params } : {}) });
    // One scene run, as in runConstruct() (see "Scene runs" in core/noise.ts).
    return {
      scene,
      run: async () => {
        await inSceneRun(() => (startRandom(scene.randomSeed), runAndDispose(scene, async () => { await target(scene, params); })));
        scene.finalizeSections();
      },
    };
  }
  const scene = new Scene({ fps, camera, ...(params !== undefined ? { params } : {}) });
  return { scene, run: async () => { await scene.render(); } };
}

// ---------------------------------------------------------------------------
// PUBLIC: renderSegmentRange — render exactly the assigned segments to their
// partial files. Used by workers (and directly callable / testable).
// ---------------------------------------------------------------------------
export async function renderSegmentRange(
  sceneModulePath: string,
  sceneExportName: string,
  assignedIndices: number[],
  options: RenderParallelOptions,
  /** Registered-font cache salt of the main thread; default: this thread's own. */
  fontSalt?: string,
  /** An existing directory for this render alone, used instead of the cache (`disableCaching`). */
  partialDir?: string,
  /** The longest time, in seconds, that the main thread's run of the scene went without a frame. */
  waited = 0,
): Promise<{ encoded: number; reused: number }> {
  const target = await loadSceneTarget(sceneModulePath, sceneExportName);
  const resolved = await resolveOptions(target, options);
  const params = resolved.params;
  options = resolved.options;
  const r = resolveRender(options, partialDir);
  const disableCaching = options.disableCaching ?? manimConfig.disable_caching ?? false;
  const verbose = options.verbose ?? false;
  const assigned = new Set(assignedIndices);

  const canvasMod = await loadCanvasMod();
  await warmupBackend(canvasMod, options.vectorFont, options.fonts);

  const { createCanvas } = canvasMod;
  const canvas = createCanvas(r.pixelWidth, r.pixelHeight);
  const ctx = canvas.getContext("2d");
  const camera = options.camera instanceof Camera
    ? options.camera
    : new Camera({ pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight, background: r.background, ...options.camera });
  camera.pixelWidth = r.pixelWidth;
  camera.pixelHeight = r.pixelHeight;
  if (!camera.background) camera.background = r.background;
  // Same factory threading as node.ts -- workers must render effects (and
  // cacheStatic offscreens) identically to the sequential path, or a
  // parallel render's partials would differ from sequential ones.
  const renderer = new CanvasRenderer(ctx, camera, { createCanvas: (w, h) => createCanvas(w, h) });

  // See Scene.ts's computeRenderConfigHash() doc comment. Must use the exact
  // same salt as node.ts's sequential path (and this file's own renderParallel()
  // concat step below) so partials stay byte-compatible/shareable between them.
  const encoding = frameEncoding(r.format, backgroundAlpha(camera.background) < 1);
  const cacheConfigHash = computeRenderConfigHash({
    pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight, background: r.background, fps: r.fps, transparent: r.transparent, camera,
  }) + (params !== undefined ? `-p${computeParamsHash(params)}` : "") + r.encoderSalt + encoding.salt + (fontSalt ?? registeredFontsCacheSalt()) + fontOptionCacheSalt(options.fonts);
  const names = partialNames(r.cacheDir, cacheConfigHash, encoding.partialExt, r.outPath, partialDir !== undefined);

  if (partialDir === undefined) mkdirSync(r.cacheDir, { recursive: true });

  const { scene, run } = buildScene(target, { fps: r.fps, camera, ...(params !== undefined ? { params } : {}) });
  adoptSceneCamera(scene, camera, r, renderer);

  // Stream assigned segments directly to ffmpeg. Segments NOT assigned to
  // this worker are skipped (frames not emitted) but time still advances — so the
  // scene state entering each assigned segment is identical to a full render.
  const segments = createPartialEncoder({ fps: r.fps, pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight, format: encoding.partialFormat, transparent: r.transparent, verbose, encoderSettings: r.encoderSettings, endWithWorker: !isMainThread });
  let segPath = "";
  let activeSeg = -1; // the last segment that started; -1 = none yet
  let drawing = false; // whether this worker renders it
  // Frames drawn outside a segment (moveCamera()) belong to the worker of the
  // segment before them; those before the first one to the worker of segment 0.
  const ours = () => scene._inSegment ? drawing : assigned.has(Math.max(0, activeSeg));
  let reused = 0;

  scene.onSegment = (rec) => {
    activeSeg = rec.index;
    drawing = false;
    if (!assigned.has(rec.index)) return { skip: true }; // not ours: advance time, no frames
    // Ours: check the cache. If the partial already exists, skip re-encoding.
    segPath = names.segment(rec);
    // A segment that is rendered every time: drop the partial an earlier render left under its key.
    if (rec.uncached || disableCaching) rmSync(segPath, { force: true });
    if (existsSync(segPath)) {
      reused++;
      return { skip: true };
    }
    drawing = true;
    return undefined; // emit frames for this segment
  };

  scene.writingFrames = true; // frames go to partial files: no scene.restoreState() here (#159)
  scene.frameHandler = createRgbaFrameHandler(renderer, ctx, r.pixelWidth, r.pixelHeight, async (frame) => {
    if (scene._inSegment) await segments.write(activeSeg, segPath, frame);
    else await segments.write(`after${activeSeg}`, names.loose(activeSeg), frame);
  }, ours, encoding.flatten);

  try {
    await stayAwake(scene, run, isMainThread ? undefined : waited);
    await segments.finish();
  } catch (err) {
    await segments.abort();
    throw err;
  } finally {
    scene.writingFrames = false;
  }

  return { encoded: segments.encoded, reused: reused + segments.reused };
}

// ---------------------------------------------------------------------------
// PUBLIC: renderParallel — orchestrate discovery, sharding, workers, concat.
// ---------------------------------------------------------------------------
export async function renderParallel(
  sceneModulePath: string,
  sceneExportName: string,
  options: RenderParallelOptions = {},
): Promise<RenderParallelResult> {
  void renderConfig().verbosity;
  if (options.dryRun ?? renderConfig().dry_run) {
    // Nothing is written, so there is nothing for workers to hand over.
    const { workers: _workers, outPath, ...rest } = options;
    const { render } = await import("./node.ts");
    const drawn = await render(await loadSceneTarget(sceneModulePath, sceneExportName), { ...rest, output: outPath, dryRun: true });
    return { outPath: drawn.output, segments: 0, workers: 1, reused: 0, sounds: drawn.sounds };
  }
  return withLogFile(options.outPath ?? options.output ?? "output.mp4", () => renderWithWorkers(sceneModulePath, sceneExportName, options));
}

async function renderWithWorkers(sceneModulePath: string, sceneExportName: string, options: RenderParallelOptions): Promise<RenderParallelResult> {
  if (!(options.disableCaching ?? manimConfig.disable_caching)) return renderSegments(sceneModulePath, sceneExportName, options);
  // The workers hand their segments over as files, so without the cache they
  // need another place for them (#329).
  const partialDir = mkdtempSync(join(os.tmpdir(), "ecmanim-partial-"));
  isTemporary(partialDir);
  try {
    return await renderSegments(sceneModulePath, sceneExportName, { ...options, disableCaching: true }, partialDir);
  } finally {
    // Retried: the ffmpeg of a stopped worker can still be closing its file.
    rmSync(partialDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

/** What renderParallel() returns. */
export interface RenderParallelResult {
  outPath: string;
  segments: number;
  /** 1 when it was rendered without workers. */
  workers: number;
  reused: number;
  /** Number of sounds in the scene. */
  sounds: number;
  timeline?: string;
}

/**
 * End a worker. It is asked first, because only its own exit handler can stop its
 * ffmpeg and remove the unfinished file; one that is too busy to answer is terminated.
 */
async function stopWorker(worker: Worker): Promise<void> {
  if (worker.threadId === -1) return; // has ended
  const ended = new Promise<void>((done) => worker.once("exit", () => done()));
  worker.postMessage("stop");
  const timer = setTimeout(() => void worker.terminate(), 2000);
  await ended;
  clearTimeout(timer);
}

/** The entries of `config` that can be sent to a worker. */
function cloneable(config: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => {
    try { structuredClone(value); return true; } catch { return false; }
  }));
}

async function renderSegments(
  sceneModulePath: string,
  sceneExportName: string,
  given: RenderParallelOptions,
  partialDir?: string,
): Promise<RenderParallelResult> {
  const target = await loadSceneTarget(sceneModulePath, sceneExportName);
  const { options, params } = await resolveOptions(target, given);
  if (options.workers != null && Number.isNaN(Number(options.workers))) throw notANumber("workers", options.workers);
  const verbose = options.verbose ?? false;
  const r = resolveRender(options, partialDir);
  const maxFilesCached = resolveMaxFilesCached(options.maxFilesCached !== undefined ? options.maxFilesCached : manimConfig.max_files_cached);
  const workers = Math.max(1, Math.floor(options.workers ?? Math.max(1, os.cpus().length - 2)));

  // See Scene.ts's computeRenderConfigHash() doc comment and renderSegmentRange()'s
  // matching computation above -- must reconstruct the camera the same way each
  // worker does, so this main-thread concat step's keys agree with what the
  // workers actually wrote to disk.
  const concatCamera = options.camera instanceof Camera
    ? snapshotCamera(options.camera) // the scene moves it, and it is rendered afterwards
    : new Camera({ pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight, background: r.background, ...options.camera });
  // 1. Discover the segment manifest cheaply (no PNG encoding). Params must
  //    participate in discovery too — they can change the segment structure.
  //    construct() runs here first, so fonts and MathJax must be ready as in a worker.
  await warmupBackend(await loadCanvasMod(), options.vectorFont, options.fonts);
  // Taken once and handed to the workers: a registerFont() inside construct()
  // must not give the workers other file names than the concat step looks for.
  const fontSalt = registeredFontsCacheSalt();
  const encoding = frameEncoding(r.format, backgroundAlpha(concatCamera.background) < 1);
  const cacheConfigHash = computeRenderConfigHash({
    pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight, background: r.background, fps: r.fps, transparent: r.transparent, camera: concatCamera,
  }) + (params !== undefined ? `-p${computeParamsHash(params)}` : "") + r.encoderSalt + encoding.salt + fontSalt + fontOptionCacheSalt(options.fonts);
  const names = partialNames(r.cacheDir, cacheConfigHash, encoding.partialExt, r.outPath, partialDir !== undefined);

  let waited = 0;
  const { scene, segments: manifest } = await discoverScene(
    () => target,
    // With the workers' camera: it is part of every segment's key.
    { fps: r.fps, camera: concatCamera, prepare: (s) => adoptSceneCamera(s, concatCamera, r), around: async (s, run) => { waited = await stayAwake(s, run); }, ...(params !== undefined ? { params } : {}) },
  );
  const segmentCount = manifest.length;

  // Fallback to sequential node.ts render() when parallelism wouldn't pay off:
  // too few segments, or a single worker. Also covers segmentCount === 0, and
  // segments that are all too short to draw a frame.
  const jsEncoded = isJsEncoderFormat(r.format, options.encoder);
  // What only a render in one piece can do. A live Camera cannot be sent to a worker.
  const onePiece = jsEncoded || r.format === "png-sequence" || r.format === "svg" || options.saveLastFrame
    || options.stillFrame != null || options.stillTime != null
    || options.fromAnimationNumber != null || options.uptoAnimationNumber != null
    || options.camera instanceof Camera;
  if (workers <= 1 || onePiece || segmentCount < 2 * workers || manifest.every((s) => s.endFrame === s.startFrame)) {
    logMessage("INFO", `[parallel] ${segmentCount} segment(s), ${workers} worker(s) — falling back to sequential render()`, verbose);
    const { render } = await import("./node.ts");
    // Every option as it was given, so that none is lost here.
    const { outPath: _outPath, workers: _workers, ...rest } = given;
    const res = await render(target, { ...rest, output: given.outPath ?? given.output ?? "output.mp4" });
    return {
      outPath: res.output ?? r.outPath,
      segments: segmentCount,
      workers: 1,
      reused: (res as any).reusedPartials ?? 0,
      sounds: (res as any).sounds ?? 0,
      ...((res as any).timeline ? { timeline: (res as any).timeline } : {}),
    };
  }

  // 2. Partition segment indices across workers, balanced by frame span.
  const buckets = partitionSegments(manifest, workers);

  mkdirSync(r.cacheDir, { recursive: true });
  hasTempFilesIn(r.cacheDir);
  mkdirSync(dirname(r.outPath), { recursive: true });
  // Frames drawn outside a segment are never reused, so none may be left over.
  for (let i = -1; i < segmentCount; i++) rmSync(names.loose(i), { force: true });

  // 3. Spawn one worker per non-empty bucket; each renders its assigned segments.
  const thisFileUrl = new URL(import.meta.url);
  const workerOpts: RenderParallelOptions = {
    ...options,
    // Functions can't structured-clone into workerData; progress is reported
    // from the main thread as workers finish.
    onProgress: undefined,
    outPath: r.outPath,
    // Force these into the worker so its resolveRender matches ours exactly.
    fps: r.fps,
    pixelWidth: r.pixelWidth,
    pixelHeight: r.pixelHeight,
    format: r.format,
    background: r.background,
    // Done here in the main thread, not by the workers.
    timeline: undefined,
    watermark: undefined,
    saveSections: undefined,
  };

  const registeredFonts = registeredFontEntries();

  const jobs = buckets
    .map((indices, i) => ({ indices, i }))
    .filter((j) => j.indices.length > 0);

  let totalReused = 0;
  let segmentsDone = 0;
  // Only the workers know the frames, so this bar counts the segments.
  const bar = openBar();
  const progress = (): void => {
    options.onProgress?.({ segmentsDone, segmentsTotal: segmentCount });
    bar?.show(`${jobs.length} workers, segments`, segmentsDone, segmentCount);
  };
  progress();
  const started = new Map<number, Worker>(); // by threadId, which a worker that has ended no longer has
  const results = await Promise.all(jobs.map(({ indices }) =>
    new Promise<{ encoded: number; reused: number }>((res, rej) => {
      const w = new Worker(thisFileUrl, {
        workerData: {
          __manimParallel: true,
          sceneModulePath: resolve(sceneModulePath),
          sceneExportName,
          assignedIndices: indices,
          options: workerOpts,
          // Families registered with registerFont() in this thread (#137).
          registeredFonts,
          fontSalt,
          partialDir,
          waited,
          // A worker has its own `config`; the scene must read the same values in every thread.
          config: cloneable(manimConfig),
        },
      });
      started.set(w.threadId, w);
      w.once("message", (m: any) => {
        if (m && m.ok) {
          segmentsDone += indices.length;
          progress();
          res({ encoded: m.encoded ?? 0, reused: m.reused ?? 0 });
        } else rej(new Error(m?.error ?? "worker failed"));
      });
      w.once("error", rej);
      // Its message comes before this event, so after a result this does nothing.
      // Code 0 too: process.exit(0) in the scene, or an await that never resolves.
      w.once("exit", (code) => rej(new Error(`a worker ended before its segments were done (exit code ${code})`)));
    }),
  )).catch(async (err) => {
    // Nobody needs the other workers now, and renderParallel() may remove their directory next.
    await Promise.all([...started.values()].map(stopWorker));
    for (const thread of started.keys()) await removeTempFilesOf(thread, r.cacheDir);
    throw err;
  }).finally(() => bar?.end());
  for (const res of results) totalReused += res.reused;

  // 4. Concat the manifest's partials in play order, each followed by the
  //    frames drawn after it.
  const concatList = names.inOrder(manifest);

  if (concatList.length === 0) {
    throw new Error("renderParallel: no partial files were produced");
  }
  await joinPartials(concatList, r.outPath, { partialFormat: encoding.partialFormat, fps: r.fps, verbose });

  await addSoundAndSections(scene, r.outPath, { format: r.format, saveSections: options.saveSections ?? manimConfig.save_sections ?? false, watermark: options.watermark, flattened: encoding.flatten, verbose });

  // max_files_cached (#146): off unless set. Runs here only, after every worker
  // has finished and the output is written, so no worker's partial is removed
  // before it is concatenated; this render's own partials are always kept.
  if (maxFilesCached !== null && partialDir === undefined) {
    const pruned = prunePartialCache(r.cacheDir, maxFilesCached, concatList);
    if (pruned.removed.length) logMessage("INFO", `[parallel] pruned ${pruned.removed.length} cached partial(s) (max_files_cached = ${maxFilesCached})`, verbose);
  }

  logMessage("INFO", `✓ [parallel] ${segmentCount} segment(s), ${jobs.length} worker(s) -> ${r.outPath} (${totalReused} reused)`, verbose);

  // 5. The timeline, when asked for: one drawing-free run of construct() in
  //    this thread, with the same size/fps/params as the sequential path.
  let timeline: string | undefined;
  if (options.timeline) {
    const { renderTimeline } = await import("./node.ts");
    timeline = (await renderTimeline(target, { ...given, output: given.outPath ?? given.output ?? "output.mp4", verbose })).timeline;
  }

  return { outPath: r.outPath, segments: segmentCount, workers: jobs.length, reused: totalReused, sounds: scene.sounds?.length ?? 0, ...(timeline ? { timeline } : {}) };
}

// ---------------------------------------------------------------------------
// Worker entry: when this module is loaded as a worker (workerData carries the
// job), run renderSegmentRange and report back. isMainThread guards this so the
// module is import-safe from the main thread and from tests.
// ---------------------------------------------------------------------------
if (!isMainThread && workerData && (workerData as any).__manimParallel) {
  const wd = workerData as any;
  // The main thread ran the scene to find its segments, so it has warned.
  muteWarnOnce();
  // Re-create the main thread's registerFont() families before the scene is built (#137).
  restoreRegisteredFonts(wd.registeredFonts);
  Object.assign(manimConfig, wd.config);
  // The main thread ran the scene and said the rest.
  if (String(manimConfig.verbosity).toUpperCase() === "DEBUG") manimConfig.verbosity = "INFO";
  // stopWorker(). The listener must not keep this worker alive.
  parentPort!.on("message", () => process.exit(0));
  parentPort!.unref();
  renderSegmentRange(wd.sceneModulePath, wd.sceneExportName, wd.assignedIndices, wd.options, wd.fontSalt, wd.partialDir, wd.waited)
    .then((r) => parentPort!.postMessage({ ok: true, ...r }))
    .catch((e) => parentPort!.postMessage({ ok: false, error: e?.stack ?? String(e) }));
}

// Allow running directly as `node src/node-parallel.ts` in a child_process
// fallback design (not used by default, but keeps that door open per spec).
// Reads a JSON job from argv[2] if present.
if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) && process.argv[2]) {
  try {
    const job = JSON.parse(process.argv[2]);
    renderSegmentRange(job.sceneModulePath, job.sceneExportName, job.assignedIndices, job.options)
      .then((r) => { process.stdout.write(JSON.stringify({ ok: true, ...r })); process.exit(0); })
      .catch((e) => { process.stderr.write(String(e?.stack ?? e)); process.exit(1); });
  } catch (e) {
    process.stderr.write("bad job json: " + String(e));
    process.exit(2);
  }
}
