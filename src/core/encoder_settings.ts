// Encoder settings for the Node ffmpeg render paths (#169): the libx264
// preset, CRF and thread count, plus the `draft` shortcut. Isomorphic and
// node-free so it is unit testable without ffmpeg. With nothing set every
// function here resolves to "no change", so the ffmpeg command line and the
// partial-movie cache key stay exactly what they were.

/** libx264 presets, fastest to slowest. */
export const ENCODER_PRESETS = [
  "ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow",
] as const;

/** A libx264 preset name. */
export type EncoderPreset = (typeof ENCODER_PRESETS)[number];

/** The encoder options a render accepts (all optional). */
export interface EncoderOptions {
  /** libx264 preset for mp4 output (default "medium"). Other formats ignore it. */
  encoderPreset?: EncoderPreset | (string & {});
  /** libx264 constant rate factor for mp4 output, an integer 0-51 (default 18; higher is smaller and worse). Other formats ignore it. */
  crf?: number;
  /** ffmpeg `-threads` for the encode, an integer >= 0 (0 lets ffmpeg choose, which is also what leaving it out does). */
  threads?: number;
  /** Shortcut for a fast, low-quality mp4: `encoderPreset: "ultrafast"` and `crf: 28`. An explicit `encoderPreset` or `crf` wins. */
  draft?: boolean;
}

/** Validated settings: only the values that were asked for. */
export interface EncoderSettings {
  encoderPreset?: EncoderPreset;
  crf?: number;
  threads?: number;
}

/** What ffmpeg.ts passes to libx264 when nothing is set. */
export const DEFAULT_ENCODER_PRESET: EncoderPreset = "medium";
export const DEFAULT_CRF = 18;
/** What `draft: true` stands for. */
export const DRAFT_ENCODER_PRESET: EncoderPreset = "ultrafast";
export const DRAFT_CRF = 28;

/**
 * Validate the encoder options of a render and apply `draft`. Returns `{}`
 * when none is set. Throws a TypeError / RangeError naming the option.
 */
export function resolveEncoderSettings(options: EncoderOptions | undefined): EncoderSettings {
  const out: EncoderSettings = {};
  if (!options) return out;
  const { encoderPreset, crf, threads, draft } = options;
  if (draft !== undefined && typeof draft !== "boolean") {
    throw new TypeError(`draft must be a boolean, got ${JSON.stringify(draft)}`);
  }
  if (encoderPreset !== undefined) {
    if (!(ENCODER_PRESETS as readonly unknown[]).includes(encoderPreset)) {
      throw new RangeError(`encoderPreset must be one of ${ENCODER_PRESETS.join(" | ")}, got ${JSON.stringify(encoderPreset)}`);
    }
    out.encoderPreset = encoderPreset as EncoderPreset;
  } else if (draft) {
    out.encoderPreset = DRAFT_ENCODER_PRESET;
  }
  if (crf !== undefined) {
    if (typeof crf !== "number" || !Number.isInteger(crf) || crf < 0 || crf > 51) {
      throw new RangeError(`crf must be an integer from 0 to 51, got ${JSON.stringify(crf)}`);
    }
    out.crf = crf;
  } else if (draft) {
    out.crf = DRAFT_CRF;
  }
  if (threads !== undefined) {
    if (typeof threads !== "number" || !Number.isInteger(threads) || threads < 0) {
      throw new RangeError(`threads must be an integer >= 0, got ${JSON.stringify(threads)}`);
    }
    out.threads = threads;
  }
  return out;
}

/**
 * Suffix for the partial-movie cache key. Empty unless the settings change
 * the encoded stream of this format, so default renders keep their cache and
 * a draft partial is never concatenated into a full-quality render (or the
 * other way round). `threads` is left out: it does not change what is asked
 * of the encoder.
 */
export function encoderCacheSalt(format: string, settings: EncoderSettings): string {
  if (!usesX264(format)) return "";
  const preset = settings.encoderPreset ?? DEFAULT_ENCODER_PRESET;
  const crf = settings.crf ?? DEFAULT_CRF;
  if (preset === DEFAULT_ENCODER_PRESET && crf === DEFAULT_CRF) return "";
  return `-enc-${preset}-${crf}`;
}

/** True for the formats ffmpeg.ts encodes with libx264 (mp4, and anything that is not webm / gif / mov). */
export function usesX264(format: string): boolean {
  return format !== "webm" && format !== "gif" && format !== "mov";
}

/**
 * CLI flags `--draft`, `--encoder_preset`, `--crf`, `--threads` to render
 * options. Returns `{}` when none is given, so the options handed to render()
 * are what they were before the flags existed. Throws a user-facing Error.
 */
export function cliEncoderSettings(
  args: { draft?: unknown; encoder_preset?: unknown; crf?: unknown; threads?: unknown },
): EncoderOptions {
  const out: EncoderOptions = {};
  if (args.draft !== undefined) {
    if (args.draft !== true) throw new Error(`--draft takes no value (got ${JSON.stringify(args.draft)})`);
    out.draft = true;
  }
  if (args.encoder_preset !== undefined) {
    if (!(ENCODER_PRESETS as readonly unknown[]).includes(args.encoder_preset)) {
      throw new Error(`unknown --encoder_preset ${JSON.stringify(args.encoder_preset)} (expected ${ENCODER_PRESETS.join(" | ")})`);
    }
    out.encoderPreset = args.encoder_preset as EncoderPreset;
  }
  const int = (flag: string, value: unknown, min: number, max: number): number => {
    const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!(n >= min && n <= max)) {
      throw new Error(`--${flag} needs an integer${max === Infinity ? ` >= ${min}` : ` from ${min} to ${max}`} (got ${JSON.stringify(value)})`);
    }
    return n;
  };
  if (args.crf !== undefined) out.crf = int("crf", args.crf, 0, 51);
  if (args.threads !== undefined) out.threads = int("threads", args.threads, 0, Infinity);
  return out;
}
