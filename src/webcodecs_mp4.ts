// Frame-exact MP4 encoding with WebCodecs: each frame is handed to a
// VideoEncoder with its own timestamp (frame / fps), so the file's timing is
// the scene's timing however long a frame took to draw. Used by
// browser-three's recordMp4(). Browser-only at run time (VideoEncoder,
// VideoFrame, Blob); importing this module needs none of them.

import { AUDIO_SAMPLE_RATE, encodeAudio } from "./scene_audio.ts";
import type { AudioCodec, EncodedPart } from "./scene_audio.ts";

/** H.264 first (profiles that cover 720p, 1080p and 4K), then VP9. */
export const MP4_CODEC_CANDIDATES: ReadonlyArray<{ codec: string; muxer: "avc" | "vp9" }> = [
  { codec: "avc1.42001f", muxer: "avc" },
  { codec: "avc1.640028", muxer: "avc" },
  { codec: "avc1.640033", muxer: "avc" },
  { codec: "vp09.00.10.08", muxer: "vp9" },
  { codec: "vp09.00.40.08", muxer: "vp9" },
];

export interface Mp4FrameEncoderOptions {
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
  /** Seconds between forced keyframes. Default 2. */
  keyframeInterval?: number;
  /** The `mp4-muxer` module; imported when omitted. */
  muxer?: any;
  /** Encode the mix given to finish() with this codec (from `pickAudioCodec()`). Without it the file is video only. */
  audio?: AudioCodec;
}

export interface Mp4FrameEncoder {
  /** The WebCodecs codec string in use, e.g. `avc1.640028` or `vp09.00.10.08`. */
  readonly codec: string;
  /** Frames added so far. */
  readonly frames: number;
  /** Encode what `source` (a canvas) shows now as the next frame. */
  addFrame(source: any): Promise<void>;
  /** Flush the encoder and return the MP4, typed `video/mp4; codecs="..."`. `mix` becomes its audio track; needs the `audio` option. */
  finish(mix?: AudioBuffer | null): Promise<Blob>;
  /** Stop without producing a file. */
  abort(): void;
}

/** The first candidate this browser's VideoEncoder supports at this size, or null. */
export async function pickMp4Codec(
  width: number,
  height: number,
  VideoEncoderCtor: any = (globalThis as any).VideoEncoder,
): Promise<{ codec: string; muxer: "avc" | "vp9" } | null> {
  if (typeof VideoEncoderCtor?.isConfigSupported !== "function") return MP4_CODEC_CANDIDATES[0];
  for (const candidate of MP4_CODEC_CANDIDATES) {
    const ok = await VideoEncoderCtor.isConfigSupported({ codec: candidate.codec, width, height })
      .then((r: any) => !!r?.supported).catch(() => false);
    if (ok) return candidate;
  }
  return null;
}

export async function createMp4FrameEncoder(options: Mp4FrameEncoderOptions): Promise<Mp4FrameEncoder> {
  const VE: any = (globalThis as any).VideoEncoder;
  const VF: any = (globalThis as any).VideoFrame;
  if (typeof VE !== "function" || typeof VF !== "function") {
    throw new Error("WebCodecs (VideoEncoder / VideoFrame) is not available in this environment");
  }
  const { width, height, fps } = options;
  if (!(fps > 0)) throw new RangeError(`fps must be positive, got ${fps}`);
  const picked = await pickMp4Codec(width, height, VE);
  if (!picked) throw new Error(`this browser's VideoEncoder supports neither H.264 nor VP9 at ${width}x${height}`);

  const { Muxer, ArrayBufferTarget } = options.muxer ?? await import("mp4-muxer");
  const target = new ArrayBufferTarget();
  const createMuxer = (audio?: AudioCodec): any => new Muxer({
    target,
    video: { codec: picked.muxer, width, height, frameRate: fps },
    ...(audio ? { audio: { codec: audio.muxer, numberOfChannels: 2, sampleRate: AUDIO_SAMPLE_RATE } } : {}),
    fastStart: "in-memory",
  } as any);
  // Tracks are declared up front, but whether the scene has a sound is only
  // known at its end: with `audio`, the video chunks wait for finish().
  const waiting: EncodedPart[] | null = options.audio ? [] : null;
  const muxer = waiting ? null : createMuxer();

  // An error in the encoder's callback cannot be thrown to the caller from
  // there; keep it and throw it from the next addFrame() / finish().
  let failure: unknown = null;
  const encoder = new VE({
    output: (chunk: any, meta: any) => {
      try { if (waiting) waiting.push({ chunk, meta }); else muxer.addVideoChunk(chunk, meta); } catch (e) { failure ??= e; }
    },
    error: (e: any) => { failure ??= e; },
  });
  encoder.configure({ codec: picked.codec, width, height, bitrate: options.bitrate ?? 8_000_000, framerate: fps });

  const keyEvery = Math.max(1, Math.round((options.keyframeInterval ?? 2) * fps));
  let frames = 0;
  let closed = false;
  const check = (): void => { if (failure) throw failure instanceof Error ? failure : new Error(String(failure)); };

  return {
    codec: picked.codec,
    get frames() { return frames; },
    async addFrame(source: any): Promise<void> {
      check();
      // Whole microseconds from the frame number, so the error never adds up.
      const timestamp = Math.round((frames * 1_000_000) / fps);
      const duration = Math.round(((frames + 1) * 1_000_000) / fps) - timestamp;
      const frame = new VF(source, { timestamp, duration, alpha: "discard" });
      try {
        encoder.encode(frame, { keyFrame: frames % keyEvery === 0 });
      } finally {
        frame.close();
      }
      frames++;
      // Let the encoder catch up instead of queueing every frame in memory.
      while (encoder.encodeQueueSize > 4 && !failure) await new Promise<void>((r) => setTimeout(r, 0));
      check();
    },
    async finish(mix?: AudioBuffer | null): Promise<Blob> {
      check();
      if (frames === 0) throw new Error("no frames were encoded");
      await encoder.flush();
      check();
      encoder.close();
      closed = true;
      if (!waiting) {
        muxer.finalize();
        return new Blob([target.buffer], { type: `video/mp4; codecs="${picked.codec}"` });
      }
      const audio = mix ? options.audio : undefined;
      const sound = audio ? await encodeAudio(mix!, audio) : [];
      const out = createMuxer(audio);
      // In time order, so a player finds sound and picture of a moment close together.
      let a = 0;
      for (const v of waiting) {
        while (a < sound.length && sound[a].chunk.timestamp <= v.chunk.timestamp) { out.addAudioChunk(sound[a].chunk, sound[a].meta); a++; }
        out.addVideoChunk(v.chunk, v.meta);
      }
      for (; a < sound.length; a++) out.addAudioChunk(sound[a].chunk, sound[a].meta);
      out.finalize();
      return new Blob([target.buffer], { type: `video/mp4; codecs="${picked.codec}${audio ? `, ${audio.codec}` : ""}"` });
    },
    abort(): void {
      if (closed) return;
      closed = true;
      try { encoder.close(); } catch { /* already closed */ }
    },
  };
}
