// WebGL browser backend: same API as ./browser.js (play / record) but renders
// with Three.js on the GPU. Reuses the identical Scene / mobjects / animations.
//
//   import { play, Scene, Sphere, Create } from "ecmanim/browser-three";
//   await play(MyScene, { canvas, camera: new ThreeDCamera({ phi: 70*DEGREES }) });
//
// Three.js is loaded lazily (via an import map or bundler) or can be injected as
// options.three.

import { ThreeRenderer } from "./renderer/ThreeRenderer.ts";
import { Camera } from "./renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "./scene/three_d.ts";
import { Scene } from "./scene/Scene.ts";
import { adoptSceneCamera, makeScene, runConstruct } from "./scene/orchestrate.ts";
import { cameraRounds } from "./scene/seek.ts";
import { mixSounds, playSound, recordSceneWithAudio, requireAudioCodec } from "./scene_audio.ts";
import type { PlacedSound } from "./scene_audio.ts";
import { qualityOrMedium } from "./core/quality.ts";
import { nextFrame as abortableFrame } from "./abortable_frame.ts";
import { createMp4FrameEncoder } from "./webcodecs_mp4.ts";
import { drainRecorder, streamOf, webmFrom } from "./recorder_drain.ts";

export * from "./index.ts";
export { ThreeRenderer };

// Voiceover in the browser: live speech through the Web Speech API (spoken, not
// recorded: never part of record()/recordMp4()/... output), and OpenAI or
// ElevenLabs clips as Blob URLs, which `audio: true` puts into a recording.
export { browserSay as say, browserVoiceover as voiceover, webSpeechProvider, cancelWebSpeech, clearWebSpeechMeasurements, proportionalWordBoundaries } from "./voiceover/web-speech.ts";
export type { WebSpeechOptions, WebSpeechResult, WebSpeechMeasurement } from "./voiceover/web-speech.ts";
export { openaiBlobProvider, elevenLabsBlobProvider } from "./voiceover/blob-tts.ts";
export type { BlobTTSProvider, BlobTTSProviderOptions, BlobTTSResult } from "./voiceover/blob-tts.ts";
export { parseBookmarks, parseSpans, VoiceoverTracker } from "./voiceover/voiceover.ts";
export type { VoiceoverOptions, Bookmark, NarrationSpan } from "./voiceover/voiceover.ts";
export { registerTTSProvider, getTTSProvider, listTTSProviders } from "./voiceover/providers.ts";
export type { TTSProvider, TTSResult, TTSSynthesizeOptions, WordBoundary } from "./voiceover/providers.ts";

// Options accepted by the WebGL browser backend's play() / record(). All optional.
export interface ThreeOptions {
  canvas?: any;
  background?: string;
  /** false: draw a background that is not opaque without its alpha. By default the canvas, and what record() makes of it, keep the alpha. */
  alpha?: boolean;
  loop?: boolean;
  quality?: string;
  pixelWidth?: number;
  pixelHeight?: number;
  fps?: number;
  camera?: any;
  mode?: string;
  antialias?: boolean;
  /** Shade fills with real GPU lights (default false: unlit, colours as on the
   *  CPU renderer). Needed for light mobjects to have an effect. */
  lit?: boolean;
  bitrate?: number;
  three?: any;
  /** recordMp4() only: the `mp4-muxer` module, when the page cannot import it by name. */
  mp4Muxer?: any;
  /** Put `scene.sounds` (addSound(), voiceover()) into the recording, and play
   *  them in play(). Off by default. record() needs a user gesture on the page
   *  first, as any audio does; recordMp4() does not. */
  audio?: boolean;
  /** play() only: aborting stops playback (including `loop: true`) and
   *  rejects play() with `signal.reason`. */
  signal?: AbortSignal;
  /** record() only: deliver input events to `scene.on()` listeners while
   *  recording. Off by default, so a recording does not depend on live input. */
  liveInput?: boolean;
  // Post-processing pass config (bloom/film/glitch/LUT/custom shaders) --
  // see src/renderer/three_post.ts. Loaded via enablePostProcessing() before
  // the render loop starts.
  postProcessing?: import("./renderer/three_post.ts").PostProcessingConfig;
  [key: string]: any;
}

// import("three") result is treated as `any` (may lack precise types here).
async function loadThree(options: ThreeOptions): Promise<any> {
  return options.three ?? (await import("three"));
}



function resolveCamera(options: ThreeOptions, pixelWidth: number, pixelHeight: number, background: string): any {
  let camera = options.camera;
  if (!camera) camera = options.mode === "2d" ? new Camera() : new ThreeDCamera();
  camera.pixelWidth = pixelWidth;
  camera.pixelHeight = pixelHeight;
  if (camera.frameWidth == null) camera.frameWidth = (camera.frameHeight * pixelWidth) / pixelHeight;
  camera.background = background;
  return camera;
}

// Live real-time playback on a canvas, GPU-rendered.
export async function play(sceneOrConstruct: any, options: ThreeOptions = {}) {
  const { canvas, background = "#000000", loop = false, signal } = options;
  if (!canvas) throw new Error("browser-three play() requires an options.canvas element");
  signal?.throwIfAborted();
  const THREE = await loadThree(options);

  const q = qualityOrMedium(options.quality);
  const pixelWidth = options.pixelWidth ?? canvas.width ?? q.pixelWidth;
  const pixelHeight = options.pixelHeight ?? canvas.height ?? q.pixelHeight;
  const fps = options.fps ?? q.fps;
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;

  const camera = resolveCamera(options, pixelWidth, pixelHeight, background);
  const renderer = new ThreeRenderer(THREE, { canvas, camera, background, alpha: options.alpha, antialias: options.antialias ?? true, lit: options.lit });
  if (options.postProcessing) await renderer.enablePostProcessing(options.postProcessing);

  const playing: HTMLAudioElement[] = [];
  signal?.addEventListener("abort", () => { for (const a of playing) a.pause(); }, { once: true });

  try {
    const again = cameraRounds(camera); // a round before may have moved it
    do {
      again();
      renderer.camera = camera;
      const scene = makeScene(sceneOrConstruct, { fps, camera });
      adoptSceneCamera(scene, camera, { pixelWidth, pixelHeight, background }, renderer);
      let start = performance.now();
      // Waiting for a voiceover clip is not scene time (see browser.ts).
      scene.onExternalWait = (ms) => { start += ms; };
      let frame = 0;
      const played = new Set<PlacedSound>();
      scene.frameHandler = async (mobjects: any) => {
        signal?.throwIfAborted();
        renderer.render(mobjects);
        if (options.audio) {
          for (const s of scene.sounds) {
            if (played.has(s) || (s.time ?? 0) > scene.time) continue;
            played.add(s);
            const a = playSound(s);
            if (a) playing.push(a);
          }
        }
        frame++;
        const target = start + (frame * 1000) / fps;
        while (performance.now() < target) await abortableFrame(signal);
      };
      await runConstruct(sceneOrConstruct, scene);
      // Also covers a construct() that caught the rejection itself.
      signal?.throwIfAborted();
    } while (loop);
  } catch (e) {
    // A rejected caller never receives the renderer, so free it here.
    if (signal?.aborted) renderer.dispose();
    throw e;
  }

  return { canvas, renderer };
}

// Record a scene to a WebM Blob, GPU-rendered.
export async function record(sceneOrConstruct: any, options: ThreeOptions = {}) {
  const THREE = await loadThree(options);
  const q = qualityOrMedium(options.quality);
  const pixelWidth = options.pixelWidth ?? q.pixelWidth;
  const pixelHeight = options.pixelHeight ?? q.pixelHeight;
  const fps = options.fps ?? q.fps;
  const background = options.background ?? "#000000";

  const canvas = options.canvas ?? document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const camera = resolveCamera(options, pixelWidth, pixelHeight, background);
  const renderer = new ThreeRenderer(THREE, { canvas, camera, background, alpha: options.alpha, antialias: options.antialias ?? true, lit: options.lit });
  if (options.postProcessing) await renderer.enablePostProcessing(options.postProcessing);

  if (options.audio) {
    const scene = makeScene(sceneOrConstruct, { fps, camera });
    adoptSceneCamera(scene, camera, { pixelWidth, pixelHeight, background }, renderer);
    scene.acceptsEvents = options.liveInput === true;
    return await recordSceneWithAudio(scene, () => runConstruct(sceneOrConstruct, scene), {
      canvas, fps, bitrate: options.bitrate, render: (mobjects) => renderer.render(mobjects),
    });
  }

  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm";
  const chunks: any[] = [];
  let recorder: any, capture = () => {}, whole = false;
  // At the first frame and not before: Firefox begins the file with a picture of the canvas as it was.
  const begin = () => {
    const from = streamOf(canvas);
    ({ capture, whole } = from);
    recorder = new MediaRecorder(from.stream, { mimeType: mime, videoBitsPerSecond: options.bitrate ?? 8_000_000 });
    recorder.ondataavailable = (e: any) => { if (e.data.size) chunks.push(e.data); };
    recorder.start();
  };

  const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
  const scene = makeScene(sceneOrConstruct, { fps, camera });
  adoptSceneCamera(scene, camera, { pixelWidth, pixelHeight, background }, renderer);
  scene.acceptsEvents = options.liveInput === true;
  // MediaRecorder timestamps captured frames by real wall-clock time (there is
  // no way to hand it synthetic per-frame durations), so each frame must be
  // paced to its real target time — exactly like play() below — or rAF firing
  // faster than `fps` (e.g. unthrottled headless Chrome) compresses the whole
  // clip into a fraction of its intended runTime.
  let start = 0;
  let frame = 0;
  let firstAt = 0, lastAt = 0; // when the first and the last frame were captured
  scene.writingFrames = true; // frames go to the recording: no scene.restoreState() here (#159)
  scene.frameHandler = async (mobjects: any) => {
    renderer.render(mobjects);
    if (frame === 0) begin();
    capture();
    lastAt = performance.now();
    if (frame === 0) start = firstAt = lastAt; // the file begins here, however long the first frame took to draw
    frame++;
    const target = start + (frame * 1000) / fps;
    // ALWAYS yield at least one rAF per frame (do-while, not while): when a
    // single render exceeds the frame budget -- e.g. post-processing bloom
    // under software GL -- a plain while-loop's condition is already false,
    // the page never yields to the browser's rendering steps, the canvas
    // never PRESENTS, and requestFrame() captures nothing: the recording
    // comes out as a header-only ~110-byte WebM with zero frames. One
    // guaranteed yield lets presentation (and the queued capture) happen.
    do { await nextFrame(); } while (performance.now() < target);
  };
  try { await runConstruct(sceneOrConstruct, scene); } finally { scene.writingFrames = false; }

  if (frame === 0) begin(); // a scene without a frame
  if (!whole) await drainRecorder(recorder, frame, { until: Math.max(0, lastAt - firstAt - 500 / fps) });
  await new Promise<void>((res) => { recorder.onstop = () => res(); recorder.stop(); });
  return await webmFrom(chunks, 1000 / fps);
}

// Record a scene to an MP4 Blob, GPU-rendered, with WebCodecs.
//   const blob = await recordMp4(MyScene, { quality: "high" });
// Unlike record(), which captures the canvas through MediaRecorder at
// wall-clock time, every frame is encoded with its own timestamp (frame / fps):
// the file has exactly one frame per scene frame at exactly `fps`, and the
// recording takes as long as drawing and encoding take, not as long as the
// scene runs. H.264 where the browser can encode it, else VP9; the Blob's
// type names the codec (`video/mp4; codecs="avc1..."`). Neither has an alpha channel
// here, so a transparent background is drawn opaque, in its colour. Needs WebCodecs and
// the `mp4-muxer` package (or pass the module as `options.mp4Muxer`).
export async function recordMp4(sceneOrConstruct: any, options: ThreeOptions = {}): Promise<Blob> {
  const THREE = await loadThree(options);
  const q = qualityOrMedium(options.quality);
  const pixelWidth = options.pixelWidth ?? q.pixelWidth;
  const pixelHeight = options.pixelHeight ?? q.pixelHeight;
  const fps = options.fps ?? q.fps;
  const background = options.background ?? "#000000";

  const canvas = options.canvas ?? document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const encoder = await createMp4FrameEncoder({
    width: pixelWidth, height: pixelHeight, fps, bitrate: options.bitrate, muxer: options.mp4Muxer,
    ...(options.audio ? { audio: await requireAudioCodec() } : {}),
  });
  const camera = resolveCamera(options, pixelWidth, pixelHeight, background);
  const renderer = new ThreeRenderer(THREE, { canvas, camera, background, alpha: false, antialias: options.antialias ?? true });
  try {
    if (options.postProcessing) await renderer.enablePostProcessing(options.postProcessing);
    const scene = makeScene(sceneOrConstruct, { fps, camera });
    adoptSceneCamera(scene, camera, { pixelWidth, pixelHeight, background }, renderer);
    scene.acceptsEvents = options.liveInput === true;
    scene.frameHandler = async (mobjects: any) => {
      renderer.render(mobjects);
      // Read the canvas now, in the same task as the draw: a WebGL drawing
      // buffer is cleared once the page has presented it.
      await encoder.addFrame(canvas);
    };
    await runConstruct(sceneOrConstruct, scene);
    if (encoder.frames === 0) throw new Error("recordMp4() produced no frames");
    return await encoder.finish(options.audio ? await mixSounds(scene.sounds, encoder.frames / fps) : null);
  } catch (e) {
    encoder.abort();
    throw e;
  }
}
