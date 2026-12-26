// Shared output-format resolution for the Node render paths. Previously this
// logic was duplicated inline in node.ts (render) and node-parallel.ts
// (resolveRender); both now call here so they cannot drift. Isomorphic and
// node-free. Behaviour for every pre-existing format string is unchanged and
// pinned by test/render-format.test.ts.

/** Which encoder backs the file formats that can use either. */
export type EncoderKind = "ffmpeg" | "js";

/** Formats only the first-party JS encoders can produce. */
const JS_ONLY_FORMATS = new Set(["apng", "zip"]);
/** Formats that need ffmpeg (video codecs); rejected with encoder: "js". */
const FFMPEG_ONLY_FORMATS = new Set(["mp4", "webm", "mov"]);
/** The end of a file name that names a kind of video. */
const VIDEO_NAME = /\.(mp4|m4v|webm|gif|apng|mkv|avi)$/i;

/** Default format ("mp4") and the "png" -> "png-sequence" alias. */
export function normalizeFormat(format?: string): string {
  let f = format ?? "mp4";
  if (f === "png") f = "png-sequence";
  return f;
}

/** Container extension used for cached partial-movie files. */
export function partialExtension(format: string): "webm" | "mov" | "mp4" {
  return format === "webm" ? "webm" : format === "mov" ? "mov" : "mp4";
}

/** How the video frames of a render, and the segments in its cache, are encoded. */
export interface FrameEncoding {
  /** The `format` for ffmpegEncodeArgs() of a cached segment. */
  partialFormat: string;
  partialExt: "webm" | "mov" | "mp4";
  /** Partial cache-key suffix. Segments that are encoded differently must not share a key. "" for an opaque mp4, webm or mov. */
  salt: string;
  /** The video cannot hold the alpha of a frame: blend it over the background colour first. */
  flatten: boolean;
}

/**
 * `clear`: the background is not opaque. A gif then stays transparent, so its
 * cached segments are lossless with alpha. h264 (mp4) has no alpha.
 */
export function frameEncoding(format: string, clear: boolean): FrameEncoding {
  const partialExt = partialExtension(format);
  if (partialExt !== "mp4") return { partialFormat: format, partialExt, salt: "", flatten: false };
  if (format === "gif" && clear) return { partialFormat: "rgba-mov", partialExt: "mov", salt: "-rgba", flatten: false };
  // The segments of an opaque gif are h264 .mp4 files too, but in yuv444p and through a palette: many players cannot show them.
  return { partialFormat: format, partialExt, salt: format === "gif" ? "-gif" : clear ? "-flat" : "", flatten: true };
}

/** True when frames go through src/encoders instead of ffmpeg. */
export function isJsEncoderFormat(format: string, encoder?: EncoderKind): boolean {
  return JS_ONLY_FORMATS.has(format) || (format === "gif" && encoder === "js");
}

export interface ResolveFormatInput {
  format?: string;
  output?: string;
  transparent?: boolean;
  encoder?: EncoderKind;
  /** One picture is written, not a video: `output` keeps its name. */
  picture?: boolean;
}

/**
 * Resolve the effective { format, output }. transparent mp4 has no clean path,
 * so it falls back to a .mov/prores4444 container (manim's behaviour). A name
 * for another kind of video gets the extension .mov too, any other name has it added.
 */
export function resolveOutputFormat(input: ResolveFormatInput): { format: string; output: string } {
  const encoder = input.encoder ?? "ffmpeg";
  if (encoder !== "ffmpeg" && encoder !== "js") {
    throw new Error(`render(): unknown encoder ${JSON.stringify(input.encoder)} (expected "ffmpeg" | "js")`);
  }
  const transparent = input.transparent ?? false;
  let format = normalizeFormat(input.format);
  if (encoder === "js" && FFMPEG_ONLY_FORMATS.has(format)) {
    throw new Error(
      `render(): encoder: "js" cannot produce format "${format}" (video codecs need ffmpeg). ` +
      `Use format "apng", "zip" or "gif" with encoder: "js", or drop the encoder option.`,
    );
  }
  let output = input.output ?? (JS_ONLY_FORMATS.has(format) ? `output.${format}` : "output.mp4");
  if (transparent && format === "mp4") {
    format = "mov";
    if (!input.picture) {
      output = output.replace(VIDEO_NAME, ".mov");
      if (!/\.mov$/i.test(output)) output += ".mov";
    }
  }
  if (transparent && format === "mov" && !input.picture) {
    if (!/\.mov$/i.test(output)) output = output.replace(/\.[^.]+$/, ".mov");
  }
  return { format, output };
}
