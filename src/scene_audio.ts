// Browser: put `scene.sounds` into a recording. Two ways, for the two kinds of
// recorder:
//
//   - recordMp4() encodes frames faster or slower than real time, and all
//     sounds are known when the scene has run: mixSounds() renders them offline
//     and encodeAudio() turns the mix into AAC (or Opus) chunks for the muxer.
//   - record() captures in real time with MediaRecorder: recordSceneWithAudio()
//     plays the sounds into the recorded stream as the scene reaches them.
//
// Import-safe anywhere: Web Audio, WebCodecs and MediaRecorder are only touched
// when a function runs.

import { WebMFrameCounter, drainRecorder, isWebM, readSoFar, streamOf, webmFrom } from "./recorder_drain.ts";

/** One entry of `scene.sounds`. */
export interface PlacedSound {
  file: string;
  time?: number;
  gain?: number;
}

export const AUDIO_SAMPLE_RATE = 48000;
const CHANNELS = 2;

const shortName = (file: string): string => (file.length > 80 ? `${file.slice(0, 77)}...` : file);
const messageOf = (e: unknown): string => (e as any)?.message ?? String(e);

/** Decode audio bytes. Needs no user gesture: an OfflineAudioContext may always decode. The bytes are copied first, as decoding detaches them. */
export async function decodeAudioBytes(bytes: ArrayBuffer): Promise<AudioBuffer> {
  const Offline: any = (globalThis as any).OfflineAudioContext;
  if (typeof Offline !== "function") throw new Error("Web Audio (OfflineAudioContext) is not available in this environment");
  return await new Offline(CHANNELS, 1, AUDIO_SAMPLE_RATE).decodeAudioData(bytes.slice(0));
}

async function loadSound(file: string): Promise<AudioBuffer> {
  try {
    const resp = await fetch(file);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await decodeAudioBytes(await resp.arrayBuffer());
  } catch (e) {
    // A recording that is quietly missing its narration is worse than an error.
    throw new Error(`recording audio: could not load the sound "${shortName(file)}": ${messageOf(e)}`);
  }
}

/**
 * Mix `sounds` into one stereo buffer of `duration` seconds: each starts at its
 * `time` (before 0 counts as 0, as in the Node render) with its `gain`, and what
 * runs past the end is cut. Null when no sound starts within the duration.
 */
export async function mixSounds(sounds: PlacedSound[], duration: number): Promise<AudioBuffer | null> {
  const placed = sounds.filter((s) => (s.time ?? 0) < duration);
  if (!placed.length || !(duration > 0)) return null;
  const files = [...new Set(placed.map((s) => s.file))];
  const decoded = new Map(await Promise.all(files.map(async (f) => [f, await loadSound(f)] as const)));
  const ctx = new (globalThis as any).OfflineAudioContext(CHANNELS, Math.max(1, Math.round(duration * AUDIO_SAMPLE_RATE)), AUDIO_SAMPLE_RATE);
  for (const s of placed) startSound(ctx, ctx.destination, decoded.get(s.file)!, s.gain, Math.max(0, s.time ?? 0));
  return await ctx.startRendering();
}

function startSound(ctx: BaseAudioContext, out: AudioNode, buffer: AudioBuffer, gain: number | undefined, when: number): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const volume = ctx.createGain();
  volume.gain.value = gain ?? 1;
  source.connect(volume).connect(out);
  // Late (the page could not keep up): join where the sound should be by now.
  const late = ctx.currentTime - when;
  if (late > 0) source.start(0, late);
  else source.start(when);
  return source;
}

/** Play one sound now, through an <audio> element. Undefined where there is none. */
export function playSound(s: PlacedSound): HTMLAudioElement | undefined {
  try {
    const audio = new Audio(s.file);
    audio.volume = Math.max(0, Math.min(1, s.gain ?? 1));
    audio.play().catch(() => {});
    return audio;
  } catch { /* no audio available */ }
}

// --- MP4 -------------------------------------------------------------------

export interface AudioCodec { codec: string; muxer: "aac" | "opus" }

const audioConfig = (codec: string) => ({ codec, sampleRate: AUDIO_SAMPLE_RATE, numberOfChannels: CHANNELS, bitrate: 128_000 });

/** AAC where this browser encodes it, else Opus, else null. */
export async function pickAudioCodec(): Promise<AudioCodec | null> {
  const AE: any = (globalThis as any).AudioEncoder;
  if (typeof AE?.isConfigSupported !== "function") return null;
  for (const c of [{ codec: "mp4a.40.2", muxer: "aac" }, { codec: "opus", muxer: "opus" }] as AudioCodec[]) {
    const ok = await AE.isConfigSupported(audioConfig(c.codec)).then((r: any) => !!r?.supported).catch(() => false);
    if (ok) return c;
  }
  return null;
}

export interface EncodedPart { chunk: any; meta: any }

/** {@link pickAudioCodec} for a recorder: fails before the scene runs, not after. */
export async function requireAudioCodec(): Promise<AudioCodec> {
  const codec = await pickAudioCodec();
  if (!codec) throw new Error("recordMp4({ audio: true }): this browser's WebCodecs encodes neither AAC nor Opus (AudioEncoder)");
  return codec;
}

/** Encode a mix from {@link mixSounds} with WebCodecs. */
export async function encodeAudio(buffer: AudioBuffer, codec: AudioCodec): Promise<EncodedPart[]> {
  const { AudioEncoder: AE, AudioData: AD } = globalThis as any;
  const parts: EncodedPart[] = [];
  let failure: unknown = null;
  const encoder = new AE({
    output: (chunk: any, meta: any) => { parts.push({ chunk, meta }); },
    error: (e: any) => { failure ??= e; },
  });
  const check = (): void => { if (failure) throw failure instanceof Error ? failure : new Error(String(failure)); };
  try {
    encoder.configure(audioConfig(codec.codec));
    const block = AUDIO_SAMPLE_RATE / 10;
    for (let at = 0; at < buffer.length; at += block) {
      const n = Math.min(block, buffer.length - at);
      const data = new Float32Array(n * CHANNELS);
      for (let c = 0; c < CHANNELS; c++) data.set(buffer.getChannelData(c).subarray(at, at + n), c * n);
      const audio = new AD({
        format: "f32-planar", sampleRate: AUDIO_SAMPLE_RATE, numberOfFrames: n, numberOfChannels: CHANNELS,
        timestamp: Math.round((at * 1_000_000) / AUDIO_SAMPLE_RATE), data,
      });
      encoder.encode(audio);
      audio.close();
      while (encoder.encodeQueueSize > 20 && !failure) await new Promise<void>((r) => setTimeout(r, 0));
      check();
    }
    await encoder.flush();
    check();
  } finally {
    try { encoder.close(); } catch { /* closed by its own error */ }
  }
  return parts;
}

// --- WebM (real time) --------------------------------------------------------

export interface RecordSceneOptions {
  canvas: any;
  fps: number;
  /** Draw the scene on `canvas`. Called right before the frame is captured. */
  render(mobjects: any): void;
  mimeType?: string;
  bitrate?: number;
}

/** How long construct() may leave the recorder without a frame before the recording is paused. */
const STALL_MS = 40;
/** How long the browser may take to start sound. Without a click it never does; a slow output, such as a virtual one, was seen to need 2 s. */
const START_MS = 5000;
/** How often to look what the recorder has written, and how far it may be behind (ms). */
const LOOK_MS = 500, BEHIND_MS = 1000;
/** How long, at most, a single frame is captured again until it is written (ms). */
const AGAIN_MS = 1000;
/** Chromium's MediaRecorder drops up to this much sound (seconds) after it starts or resumes, so a new sound waits that long, and the picture with it. */
const LEAD = 0.12;

/**
 * Run a scene in real time and record canvas and `scene.sounds` into one WebM.
 * The AudioContext is the clock for both: frame `n` is captured when it reaches
 * `n / fps`, and each sound starts at its scene time on it. Whatever makes the
 * scene wait for something other than time (a narration being synthesized, a
 * sound being decoded) pauses recorder and clock together, so it is not in the
 * file and nothing drifts.
 */
export async function recordSceneWithAudio(scene: any, run: () => Promise<void>, options: RecordSceneOptions): Promise<Blob> {
  const { canvas, fps, render } = options;
  const AC: any = (globalThis as any).AudioContext;
  if (typeof AC !== "function") throw new Error("record({ audio: true }) needs Web Audio (AudioContext)");
  const ctx: AudioContext = new AC({ sampleRate: AUDIO_SAMPLE_RATE });
  let recorder: MediaRecorder | null = null;
  let stallTimer: any = null;
  let stopped: Promise<void> | null = null;
  const chunks: any[] = [];
  const tracks: MediaStreamTrack[] = [];
  try {
    // resume() stays pending while the browser waits for a user gesture.
    const running = await Promise.race([
      ctx.resume().then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), START_MS)),
    ]);
    if (!running && ctx.state !== "running") {
      throw new Error("record({ audio: true }): the browser did not start audio. It keeps audio off until the user has clicked or pressed a key on the page, so start the recording from such an event; it also needs an audio output on this device.");
    }
    const out = ctx.createMediaStreamDestination();
    // Silence all along: without a running source the track would only begin with the first sound.
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.connect(out);
    silence.start();
    const { track: video, capture, whole } = streamOf(canvas);
    tracks.push(video, ...out.stream.getAudioTracks());
    const stream = new MediaStream(tracks);
    const mimeType = options.mimeType
      ?? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"].find((t) => MediaRecorder.isTypeSupported(t))
      ?? "video/webm";
    const rec = (recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: options.bitrate ?? 8_000_000 }));
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    stopped = new Promise<void>((res) => { rec.onstop = () => res(); });

    let base = 0; // ctx time of scene time 0
    let frame = 0;
    let last: any; // what the last frame shows
    let drawing = 0; // how long the last frame took to draw (seconds)
    let waiting: PlacedSound[] = []; // sounds the scene has not reached yet
    const seen = new Set<PlacedSound>();
    const decoded = new Map<string, AudioBuffer>();
    // Suspending is asynchronous, so pauses and resumes queue up behind each other.
    let clock: Promise<void> = Promise.resolve();
    let paused = false;
    let firstAt = 0, lastAt = 0; // when the first and the last frame were captured
    let pausedAt = 0, pausedFor = 0;
    const file = new WebMFrameCounter(); // what the recorder has written so far
    let looking = false, lookedAt = performance.now(), behind = false;
    // The last frame that has had BEHIND_MS to be written, and those after it. A
    // newer one says nothing: the page may have been hidden or busy before it.
    const captured: { at: number; time: number }[] = [];
    const look = async (): Promise<void> => {
      looking = true;
      const now = performance.now();
      while (captured.length > 1 && captured[1].at <= now - BEHIND_MS) captured.shift();
      const upTo = captured.length && captured[0].at <= now - BEHIND_MS ? captured[0].time : 0;
      await readSoFar(rec, file);
      // Several frames wait: a page that takes a second for each frame is slow, not behind.
      behind = captured.length > 3 && upTo - file.lastFrame > 500 / fps;
      looking = false;
      lookedAt = performance.now();
    };
    const pause = (): void => {
      if (paused || rec.state !== "recording") return;
      paused = true;
      rec.pause();
      pausedAt = performance.now();
      clock = clock.then(() => ctx.suspend());
      clock.catch(() => {}); // the next resume() reports it
    };
    const resume = async (): Promise<void> => {
      if (!paused) return;
      clock = clock.then(() => ctx.resume());
      await clock;
      rec.resume();
      pausedFor += performance.now() - pausedAt;
      paused = false;
    };
    /** The canvas with the same picture, but drawn on: only then can it be captured again. The scene may have changed since. */
    const drawAgain = (): void => {
      const g = canvas.getContext("2d");
      if (!g) return render(last); // WebGL
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = "copy";
      g.drawImage(canvas, 0, 0);
      g.restore();
    };
    const until = async (time: number): Promise<void> => {
      do { await new Promise<number>((r) => requestAnimationFrame(r)); } while (ctx.currentTime < time);
    };

    scene.writingFrames = true; // frames go to the recording: no scene.restoreState() here (#159)
    scene.frameHandler = async (mobjects: any) => {
      clearTimeout(stallTimer);
      // Chromium drops frames once about ten wait to be encoded. On a machine
      // that is too busy to encode, stop the clock until it has caught up.
      if (!whole && frame > 0 && !looking && !paused && isWebM(rec) && performance.now() - lookedAt > LOOK_MS) {
        const looked = look().catch(() => { looking = false; }); // a recorder that has failed: its end says so
        // A page that is late may have no time for the recorder's events either: then wait for them.
        if (ctx.currentTime > base + frame / fps) await looked;
      }
      if (behind && !looking) {
        pause();
        await drainRecorder(rec, frame, { until: Math.max(0, lastAt - firstAt - 500 / fps), file });
        behind = false;
        captured.length = 0;
      }
      const added = (scene.sounds as PlacedSound[]).filter((s) => !seen.has(s));
      if (added.some((s) => !decoded.has(s.file))) {
        pause();
        for (const s of added) if (!decoded.has(s.file)) decoded.set(s.file, await loadSound(s.file));
      }
      for (const s of added) { seen.add(s); waiting.push(s); }
      // A sound is only started by the frame it belongs to, when it is known how late the picture is.
      const due = waiting.filter((s) => (s.time ?? 0) < (frame + 1) / fps - 1e-9);
      waiting = waiting.filter((s) => !due.includes(s));
      if (frame === 0) {
        rec.start();
        base = ctx.currentTime;
      }
      const cold = frame === 0 || paused;
      await resume();
      if (cold && due.length) base += LEAD;
      if (due.length) {
        // Drawing may have kept the page busy, and the clock is only right again after a turn of the event loop.
        if (!cold) await new Promise<void>((r) => setTimeout(r, 0));
        // The picture is late when construct() or drawing took longer than a
        // frame. Then the scene moves on to when this frame can be seen, so
        // that the sound starts with it and nothing is cut off its start.
        const start = base + Math.max(frame / fps, Math.min(...due.map((s) => Math.max(0, s.time ?? 0))));
        base += Math.max(0, ctx.currentTime + drawing - start);
      }
      for (const s of due) startSound(ctx, out, decoded.get(s.file)!, s.gain, base + Math.max(0, s.time ?? 0));
      // Wait first and draw then: construct() runs a frame ahead, which gives a
      // sound that starts on this frame time to be scheduled, and a WebGL
      // canvas is captured right after it was drawn.
      if (frame > 0) await until(base + frame / fps);
      const drawFrom = performance.now();
      render(last = mobjects);
      capture();
      lastAt = performance.now() - pausedFor;
      if (frame === 0) firstAt = lastAt;
      drawing = (performance.now() - drawFrom) / 1000;
      captured.push({ at: performance.now(), time: lastAt - firstAt });
      frame++;
      stallTimer = setTimeout(pause, STALL_MS);
    };
    await run();
    clearTimeout(stallTimer);
    if (frame === 0) throw new Error("record() produced no frames");
    await resume();
    await until(base + frame / fps); // the last frame's own duration
    // Chromium holds a frame back until it has the next one, so a scene of one
    // frame is seen, silently, a moment longer, and captured again (#411).
    if (frame === 1 && !whole && isWebM(rec)) {
      const from = performance.now();
      while (!file.frames && performance.now() - from < AGAIN_MS) {
        drawAgain();
        capture();
        await until(ctx.currentTime + 0.05);
        await readSoFar(rec, file);
      }
    }
    // Stopping loses what is still on the way (#379). Without the clock there is
    // no more sound, so the file does not get longer while it waits for the frames.
    await ctx.suspend();
    while (looking) await new Promise<void>((r) => setTimeout(r, 5));
    if (!whole) await drainRecorder(rec, frame, { until: Math.max(0, lastAt - firstAt - 500 / fps), file });
    rec.stop();
    await stopped;
    return await webmFrom(chunks, 1000 / fps);
  } finally {
    clearTimeout(stallTimer);
    scene.writingFrames = false;
    if (recorder && recorder.state !== "inactive") { try { recorder.stop(); } catch { /* already stopping */ } }
    for (const t of tracks) t.stop();
    await ctx.close().catch(() => {});
  }
}
