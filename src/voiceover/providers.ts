// Text-to-speech provider abstraction for voiceover (manim-voiceover style).
// A provider turns text into an audio file + duration (+ optional word timings).
// Node-only in practice (writes temp audio via ffmpeg / system TTS / HTTP), but
// import-safe under any environment (all heavy work is lazy inside methods).
//
// Built-ins: "silent" (no key — generates a silent clip of estimated duration,
// for timing/offline), "system" (macOS `say` / Linux `espeak-ng`), and thin
// "openai"/"elevenlabs" HTTP adapters used only when an API key is present.
// Register your own with registerTTSProvider().

import { logMessage } from "../core/log.ts";

export interface WordBoundary { word: string; startMs: number; endMs: number; }

export interface TTSResult {
  /** Path to the synthesized audio file. */
  file: string;
  durationSeconds: number;
  /** Per-word timings, if the provider supplies them (enables precise bookmarks). */
  wordBoundaries?: WordBoundary[];
  /** True when `file` is a hand-recorded clip found in the cache directory, not synthesized audio. */
  recorded?: boolean;
}

export interface TTSSynthesizeOptions {
  voice?: string;
  speed?: number;          // words-per-second hint for estimators (default ~2.6)
  language?: string;
  cacheDir?: string;
  /**
   * Name new clips `<slug>-<hash>.<ext>` (the slug is the start of the text)
   * instead of `<hash>.<ext>`, so clips kept in a project can be told apart.
   * A clip already cached under the plain hash name is still used. Default
   * false: the plain hash name, as before.
   */
  readableNames?: boolean;
  /**
   * ElevenLabs only: ask for character timings (the `/with-timestamps`
   * endpoint) and return them as `wordBoundaries`, which makes bookmarks
   * word-exact. Default false: the plain audio endpoint, as before.
   */
  timestamps?: boolean;
  [key: string]: any;
}

export interface TTSProvider {
  name: string;
  /** Whether this provider can run here (binary/key present). */
  available(): boolean | Promise<boolean>;
  synthesize(text: string, opts?: TTSSynthesizeOptions): Promise<TTSResult>;
}

const providers = new Map<string, TTSProvider>();
/** Names that a warning was given for. */
const unknown = new Set<string>();

export function registerTTSProvider(p: TTSProvider): void { providers.set(p.name, p); }
export function getTTSProvider(name: string): TTSProvider | undefined { return providers.get(name); }
export function listTTSProviders(): string[] { return Array.from(providers.keys()); }

/** Pick the first available provider from `preferred` (falls back to "silent"). */
export async function resolveTTSProvider(preferred?: string): Promise<TTSProvider> {
  if (preferred && !providers.has(preferred) && !unknown.has(preferred)) {
    unknown.add(preferred);
    logMessage("WARNING", `[ecmanim] voiceover: there is no provider ${JSON.stringify(preferred)}, so the first available one is used. Known: ${listTTSProviders().join(", ")}.`);
  }
  const order = [preferred, "system", "openai", "elevenlabs", "silent"].filter(Boolean) as string[];
  for (const name of order) {
    const p = providers.get(name);
    if (p && (await p.available())) return p;
  }
  return providers.get("silent")!;
}

// --- helpers ---------------------------------------------------------------

async function nodeMods() {
  const cp = await import("node:child_process");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const crypto = await import("node:crypto");
  return { cp, fs, os, path, crypto };
}

// Every command here runs through execFileSync with an argument array, never a
// shell string: text, voice names and cache paths come from the caller.

function hasBinary(cp: any, bin: string): boolean {
  try { cp.execFileSync(bin, [bin === "say" ? "-?" : "--version"], { stdio: "ignore" }); return true; }
  // A non-zero exit still means the program is there; ENOENT / EACCES mean it could not be started.
  catch (err) { return !["ENOENT", "EACCES"].includes((err as any)?.code); }
}

/** @internal Request headers that are safe to give to fetch(): its own error for a value it cannot send quotes the value, which may be the API key. */
export function ttsHeaders(label: string, headers: Record<string, string>): Record<string, string> {
  try { new Headers(headers); } catch {
    throw new Error(`${label} TTS: the API key or another request header has a character that cannot be sent, such as a line break`);
  }
  return headers;
}

/** @internal A voice id as one path segment. "." and ".." survive escaping and would send the request, with the key, to another path. */
export function voiceSegment(label: string, voice: unknown): string {
  const id = String(voice);
  if (id === "" || id === "." || id === "..") throw new Error(`${label} TTS: "${id}" is not a voice id`);
  return encodeURIComponent(id);
}

/** @internal The JSON of a response. The parser's own error quotes the body, so it is not passed on. */
export async function ttsJson(label: string, resp: Response): Promise<any> {
  try { return await resp.json(); } catch { throw new Error(`${label} TTS failed: the response is not JSON`); }
}

/** Audio duration (seconds) via ffprobe. */
export async function audioDurationSeconds(file: string): Promise<number> {
  const { cp } = await nodeMods();
  try {
    const out = cp.execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", "-i", file],
      { encoding: "utf8" },
    );
    const d = parseFloat(String(out).trim());
    return Number.isFinite(d) ? d : 0;
  } catch { return 0; }
}

function estimateDuration(text: string, wordsPerSecond = 2.6): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(0.4, words / wordsPerSecond);
}

/**
 * The cache path of one clip. `settings` are the options that change the audio (voice, model, speed): a clip made
 * with one voice must not be handed back for another. Settings left undefined are not hashed, so a call that sets
 * none keeps the name it had before settings were part of the key. Never pass a secret (an API key) here.
 */
async function cacheFile(
  text: string,
  provider: string,
  ext: string,
  cacheDir?: string,
  settings: Record<string, unknown> = {},
): Promise<string> {
  const { fs, os, path, crypto } = await nodeMods();
  const dir = cacheDir ?? path.join(os.tmpdir(), "ecmanim-voiceover");
  fs.mkdirSync(dir, { recursive: true });
  const set = Object.keys(settings).filter((k) => settings[k] !== undefined).sort();
  const suffix = set.length ? "|" + JSON.stringify(set.map((k) => [k, settings[k]])) : "";
  const hash = crypto.createHash("sha1").update(provider + "|" + text + suffix).digest("hex").slice(0, 16);
  return path.join(dir, `${hash}.${ext}`);
}

/** The start of `text` as a file-name slug: lower-case words joined by "-", at most 40 characters. */
function slugOf(text: string): string {
  const words = text.normalize("NFKD").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  let slug = "";
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w;
    if (next.length > 40) break;
    slug = next;
  }
  return slug || (words[0] ?? "").slice(0, 40);
}

// Extensions a hand recording may have. ".aiff" is left out: the system
// provider leaves its intermediate "<name>.aiff" beside the clip on macOS.
const RECORDING_EXTS = ["wav", "flac", "mp3", "m4a", "aac", "ogg", "opus"];

/**
 * Where one clip lives. `file` is the synthesized clip's cache path (see
 * cacheFile; with `readableNames` a new clip is `<slug>-<hash>.<ext>`, but one
 * already cached under the plain hash name keeps it). `recording` is a hand
 * recording with the clip's name and another audio extension, if there is one
 * in the cache directory: it wins over synthesis.
 */
async function resolveClip(
  text: string,
  provider: string,
  ext: string,
  opts: TTSSynthesizeOptions,
  settings: Record<string, unknown> = {},
): Promise<{ file: string; recording: string | null }> {
  const { fs, path } = await nodeMods();
  const plain = await cacheFile(text, provider, ext, opts.cacheDir, settings);
  const dir = path.dirname(plain);
  const hash = path.basename(plain, `.${ext}`);
  const slug = slugOf(text);
  const readable = slug ? path.join(dir, `${slug}-${hash}.${ext}`) : plain;
  const file = opts.readableNames && !fs.existsSync(plain) ? readable : plain;
  // A recording may carry either name.
  const stems = [...new Set([path.basename(file, `.${ext}`), hash, path.basename(readable, `.${ext}`)])];
  for (const stem of stems) {
    for (const e of RECORDING_EXTS) {
      if (e === ext) continue;
      const candidate = path.join(dir, `${stem}.${e}`);
      if (fs.existsSync(candidate)) return { file, recording: candidate };
    }
  }
  return { file, recording: null };
}

/** A hand recording as a result: duration from ffprobe, word timings from its sidecar JSON if it has one. */
async function recordingResult(file: string): Promise<TTSResult> {
  const side = await readTimingSidecar(file);
  const out: TTSResult = { file, durationSeconds: (await audioDurationSeconds(file)) || side?.durationSeconds || 0, recorded: true };
  if (side?.wordBoundaries?.length) out.wordBoundaries = side.wordBoundaries;
  return out;
}

// --- word-timing sidecar ---------------------------------------------------

/** The JSON kept beside a clip: `<clip name>.json`. */
export interface VoiceTimingSidecar {
  version: 1;
  /** File name of the audio the timings belong to. When present it must match the clip, so timings of a synthesized clip are not applied to a recording that replaced it. */
  file?: string;
  durationSeconds?: number;
  wordBoundaries?: WordBoundary[];
}

/** Path of the timing JSON for an audio file: same name, `.json` extension. */
export function timingSidecarPath(audioFile: string): string {
  return audioFile.replace(/\.[^./\\]+$/, "") + ".json";
}

/**
 * Read the timing JSON beside `audioFile`. Returns null when there is none,
 * it is not valid, or it names another audio file.
 */
export async function readTimingSidecar(audioFile: string): Promise<VoiceTimingSidecar | null> {
  let mods: Awaited<ReturnType<typeof nodeMods>>;
  try { mods = await nodeMods(); } catch { return null; } // no file system (a browser)
  const { fs, path } = mods;
  let raw: any;
  try { raw = JSON.parse(fs.readFileSync(timingSidecarPath(audioFile), "utf8")); } catch { return null; }
  if (!raw || typeof raw !== "object" || raw.version !== 1) return null;
  if (raw.file !== undefined && raw.file !== path.basename(audioFile)) return null;
  const out: VoiceTimingSidecar = { version: 1 };
  if (typeof raw.file === "string") out.file = raw.file;
  if (typeof raw.durationSeconds === "number" && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0) out.durationSeconds = raw.durationSeconds;
  if (Array.isArray(raw.wordBoundaries)) {
    const ok = raw.wordBoundaries.every((w: any) => w && typeof w.word === "string" && Number.isFinite(w.startMs) && Number.isFinite(w.endMs));
    if (!ok) return null;
    out.wordBoundaries = raw.wordBoundaries.map((w: any) => ({ word: w.word, startMs: w.startMs, endMs: w.endMs }));
  }
  return out;
}

/** Write the timing JSON beside `audioFile`. Returns its path, or null when it could not be written. */
export async function writeTimingSidecar(
  audioFile: string,
  timing: { durationSeconds?: number; wordBoundaries?: WordBoundary[] },
): Promise<string | null> {
  const { fs, path } = await nodeMods();
  const doc: VoiceTimingSidecar = { version: 1, file: path.basename(audioFile) };
  if (timing.durationSeconds && Number.isFinite(timing.durationSeconds)) doc.durationSeconds = timing.durationSeconds;
  if (timing.wordBoundaries?.length) doc.wordBoundaries = timing.wordBoundaries.map((w) => ({ word: w.word, startMs: w.startMs, endMs: w.endMs }));
  const target = timingSidecarPath(audioFile);
  try { fs.writeFileSync(target, JSON.stringify(doc, null, 2) + "\n"); return target; } catch { return null; }
}

/** The default clip cache directory: `<os temp dir>/ecmanim-voiceover`. */
export async function defaultVoiceCacheDir(): Promise<string> {
  const { os, path } = await nodeMods();
  return path.join(os.tmpdir(), "ecmanim-voiceover");
}

/**
 * Group ElevenLabs character timings into words (split at whitespace;
 * punctuation stays with its word).
 */
export function wordsFromCharacterTimings(alignment: {
  characters?: string[];
  character_start_times_seconds?: number[];
  character_end_times_seconds?: number[];
} | null | undefined): WordBoundary[] {
  const chars = alignment?.characters ?? [];
  const starts = alignment?.character_start_times_seconds ?? [];
  const ends = alignment?.character_end_times_seconds ?? [];
  const out: WordBoundary[] = [];
  let word = "", start = 0, end = 0;
  const flush = () => { if (word) out.push({ word, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) }); word = ""; };
  for (let i = 0; i < chars.length; i++) {
    const ch = String(chars[i] ?? "");
    if (ch === "" || /^\s+$/.test(ch)) { flush(); continue; }
    const s0 = Number(starts[i]), e0 = Number(ends[i]);
    if (!word) start = Number.isFinite(s0) ? s0 : end;
    word += ch;
    end = Number.isFinite(e0) ? e0 : (Number.isFinite(s0) ? s0 : end);
  }
  flush();
  return out;
}

// --- built-in providers ----------------------------------------------------

/** No-key fallback: a silent clip of the estimated duration (timing/offline). */
export const silentProvider: TTSProvider = {
  name: "silent",
  available() { return true; },
  async synthesize(text, opts = {}) {
    const { cp, fs } = await nodeMods();
    const duration = estimateDuration(text, opts.speed ?? 2.6);
    const clip = await resolveClip(text, "silent", "wav", opts, { speed: opts.speed });
    if (clip.recording) return recordingResult(clip.recording);
    const file = clip.file;
    if (!fs.existsSync(file)) {
      try {
        cp.execFileSync(
          "ffmpeg",
          ["-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", duration.toFixed(3), "-y", file],
          { stdio: "ignore" },
        );
      } catch { /* ffmpeg missing: still return the (missing) path + estimate */ }
    }
    return { file, durationSeconds: duration };
  },
};

/** System TTS: macOS `say` or Linux `espeak-ng`. */
export const systemProvider: TTSProvider = {
  name: "system",
  async available() {
    const { cp } = await nodeMods();
    return hasBinary(cp, "say") || hasBinary(cp, "espeak-ng") || hasBinary(cp, "espeak");
  },
  async synthesize(text, opts = {}) {
    const { cp, fs } = await nodeMods();
    const clip = await resolveClip(text, "system", "wav", opts, { voice: opts.voice });
    if (clip.recording) return recordingResult(clip.recording);
    const file = clip.file;
    if (!fs.existsSync(file)) {
      // "--" ends the options, so narration that starts with "-" is spoken, not parsed.
      try {
        if (hasBinary(cp, "say")) {
          // macOS `say` writes AIFF; convert to wav via ffmpeg.
          const aiff = file.replace(/\.wav$/, ".aiff");
          cp.execFileSync("say", [...(opts.voice ? ["-v", String(opts.voice)] : []), "-o", aiff, "--", text], { stdio: ["ignore", "ignore", "pipe"] });
          cp.execFileSync("ffmpeg", ["-v", "error", "-i", aiff, "-y", file], { stdio: ["ignore", "ignore", "pipe"] });
        } else {
          const bin = hasBinary(cp, "espeak-ng") ? "espeak-ng" : "espeak";
          cp.execFileSync(bin, ["-w", file, "--", text], { stdio: ["ignore", "ignore", "pipe"] });
        }
      } catch (err) {
        // stdio:"ignore" on stderr used to swallow the real reason (missing
        // ffmpeg, no default voice installed, etc.) -- surface it instead of
        // letting the caller see only a bare, message-less crash.
        const stderr = (err as any).stderr?.toString().trim();
        throw new Error(`system TTS synthesis failed: ${stderr || (err as Error).message}`);
      }
    }
    return { file, durationSeconds: await audioDurationSeconds(file) };
  },
};

/** OpenAI TTS (uses OPENAI_API_KEY). No word timings. */
export const openaiProvider: TTSProvider = {
  name: "openai",
  available() { return !!process.env.OPENAI_API_KEY; },
  async synthesize(text, opts = {}) {
    const { fs } = await nodeMods();
    const clip = await resolveClip(text, "openai", "mp3", opts, { voice: opts.voice, model: opts.model });
    if (clip.recording) return recordingResult(clip.recording);
    const file = clip.file;
    if (!fs.existsSync(file)) {
      const resp = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: ttsHeaders("OpenAI", { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }),
        body: JSON.stringify({ model: opts.model ?? "gpt-4o-mini-tts", voice: opts.voice ?? "alloy", input: text }),
      });
      if (!resp.ok) throw new Error("OpenAI TTS failed: " + resp.status);
      fs.writeFileSync(file, Buffer.from(await resp.arrayBuffer()));
    }
    return { file, durationSeconds: await audioDurationSeconds(file) };
  },
};

/**
 * ElevenLabs TTS (uses ELEVENLABS_API_KEY). No word timings by default; with
 * `timestamps: true` it calls `/with-timestamps` and returns `wordBoundaries`
 * (kept in the clip's timing JSON, so a cache hit has them too).
 */
export const elevenLabsProvider: TTSProvider = {
  name: "elevenlabs",
  available() { return !!process.env.ELEVENLABS_API_KEY; },
  async synthesize(text, opts = {}) {
    const { fs } = await nodeMods();
    const clip = await resolveClip(text, "elevenlabs", "mp3", opts, { voice: opts.voice, model: opts.model });
    if (clip.recording) return recordingResult(clip.recording);
    const file = clip.file;
    if (opts.timestamps) {
      // The audio is the same as the plain endpoint's, so the clip shares its
      // cache file; the timings live in the JSON beside it.
      const cached = fs.existsSync(file) ? await readTimingSidecar(file) : null;
      if (cached?.wordBoundaries?.length) {
        return { file, durationSeconds: (await audioDurationSeconds(file)) || cached.durationSeconds || 0, wordBoundaries: cached.wordBoundaries };
      }
      const voice = voiceSegment("ElevenLabs", opts.voice ?? "21m00Tcm4TlvDq8ikWAM");
      const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps`, {
        method: "POST",
        headers: ttsHeaders("ElevenLabs", { "xi-api-key": String(process.env.ELEVENLABS_API_KEY), "Content-Type": "application/json" }),
        body: JSON.stringify({ text, model_id: opts.model ?? "eleven_multilingual_v2" }),
      });
      if (!resp.ok) throw new Error("ElevenLabs TTS failed: " + resp.status);
      const data = await ttsJson("ElevenLabs", resp);
      if (typeof data?.audio_base64 !== "string") throw new Error("ElevenLabs TTS failed: the response has no audio_base64");
      fs.writeFileSync(file, Buffer.from(data.audio_base64, "base64"));
      const wordBoundaries = wordsFromCharacterTimings(data.alignment ?? data.normalized_alignment);
      const spoken = wordBoundaries.length ? wordBoundaries[wordBoundaries.length - 1].endMs / 1000 : 0;
      const durationSeconds = (await audioDurationSeconds(file)) || spoken;
      const out: TTSResult = { file, durationSeconds };
      if (wordBoundaries.length) {
        out.wordBoundaries = wordBoundaries;
        await writeTimingSidecar(file, { durationSeconds, wordBoundaries });
      }
      return out;
    }
    if (!fs.existsSync(file)) {
      const voice = voiceSegment("ElevenLabs", opts.voice ?? "21m00Tcm4TlvDq8ikWAM");
      const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}`, {
        method: "POST",
        headers: ttsHeaders("ElevenLabs", { "xi-api-key": String(process.env.ELEVENLABS_API_KEY), "Content-Type": "application/json" }),
        body: JSON.stringify({ text, model_id: opts.model ?? "eleven_multilingual_v2" }),
      });
      if (!resp.ok) throw new Error("ElevenLabs TTS failed: " + resp.status);
      fs.writeFileSync(file, Buffer.from(await resp.arrayBuffer()));
    }
    return { file, durationSeconds: await audioDurationSeconds(file) };
  },
};

// Register built-ins.
for (const p of [silentProvider, systemProvider, openaiProvider, elevenLabsProvider]) registerTTSProvider(p);
