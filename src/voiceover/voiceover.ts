// Voiceover: synthesize narration, add it to the scene at the current time, and
// give back a tracker whose `.duration` you feed into play({runTime}) so
// animations stretch to the speech. Inline `<bookmark mark="name"/>` tags let you
// trigger animations at specific words via `waitUntilBookmark("name")`.
// Modeled on manim-voiceover, adapted to an async callback (no Python `with`).
//
//   await voiceover(this, "First <bookmark mark='a'/> then second.", async (vt) => {
//     await this.play(new Create(a), { _playConfig: true, runTime: vt.duration });
//     await vt.waitUntilBookmark("a");
//     await this.play(new Create(b));
//   });

import { resolveTTSProvider, readTimingSidecar, writeTimingSidecar, defaultVoiceCacheDir } from "./providers.ts";
import type { TTSSynthesizeOptions, WordBoundary } from "./providers.ts";

export interface Bookmark { name: string; charIndex: number; }

/** Strip <bookmark mark="name"/> tags, returning clean text + tag char positions. */
export function parseBookmarks(text: string): { clean: string; bookmarks: Bookmark[] } {
  const bookmarks: Bookmark[] = [];
  let clean = "";
  const re = /<bookmark\s+mark\s*=\s*["']([^"']+)["']\s*\/?>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    clean += text.slice(last, m.index);
    bookmarks.push({ name: m[1], charIndex: clean.length });
    last = m.index + m[0].length;
  }
  clean += text.slice(last);
  return { clean: clean.trim(), bookmarks };
}

/** Letters and digits in any script: the characters a TTS engine speaks and both sides of the alignment share. */
const ALNUM = /[\p{L}\p{N}]/gu;
const alnums = (s: string): string[] => (s.match(ALNUM) ?? []).map((c) => c.toLowerCase());

/** Above this many table cells the alignment falls back to scaling the position (about 2000 x 2000 characters). */
const ALIGN_CELL_LIMIT = 4_000_000;

/**
 * For each script character, the index of the spoken character it lines up with, or -1. A longest common
 * subsequence, so a word the provider spells differently ("3" spoken as "three") leaves its neighbours aligned.
 */
function alignChars(script: string[], spoken: string[]): Int32Array {
  const n = script.length, m = spoken.length, w = m + 1;
  const match = new Int32Array(n).fill(-1);
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = script[i] === spoken[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (script[i] === spoken[j]) { match[i] = j; i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) i++;
    else j++;
  }
  return match;
}

// Map a character index in the clean text to a time (seconds), using word
// boundaries if available, else proportional to character position.
//
// With word boundaries the script and the provider's words are aligned by
// their letters and digits, not by whitespace tokens: a provider does not
// split words where the script has spaces (a free-standing "," or "-" is no
// word, "3.14" may come back as "3" and "14", Chinese or Japanese has no
// spaces at all). The bookmark takes the start of the provider word holding
// the first letter or digit after it, or, with none after it, the end of the
// last word. Where the provider spells a word
// differently (a "3" reported as "three") the rest still lines up.
function charIndexToTime(
  charIndex: number,
  cleanText: string,
  durationSeconds: number,
  wordBoundaries?: WordBoundary[],
): number {
  if (!cleanText.length) return 0;
  // A bookmark after the last word: the time that word ends.
  const endOfSpeech = (): number => {
    const endMs = wordBoundaries?.[wordBoundaries.length - 1]?.endMs;
    return typeof endMs === "number" && Number.isFinite(endMs) ? endMs / 1000 : durationSeconds;
  };
  if (wordBoundaries && wordBoundaries.length) {
    const words = wordBoundaries.map((wb) => alnums(String(wb?.word ?? "")));
    const spoken = words.flat();
    const script = alnums(cleanText);
    if (spoken.length > 0 && script.length > 0) {
      const before = alnums(cleanText.slice(0, charIndex)).length;
      if (before >= script.length) return endOfSpeech();
      // The spoken character the bookmark sits in front of.
      let target = (before / script.length) * spoken.length;
      const same = spoken.length === script.length && spoken.every((c, i) => c === script[i]);
      if (same) target = before;
      else if (script.length * spoken.length <= ALIGN_CELL_LIMIT) {
        const match = alignChars(script, spoken);
        let k = before;
        while (k < script.length && match[k] < 0) k++;
        target = k < script.length ? match[k] : spoken.length;
      }
      let seen = 0;
      for (let i = 0; i < wordBoundaries.length; i++) {
        seen += words[i].length;
        if (words[i].length > 0 && seen > target) return (wordBoundaries[i].startMs ?? 0) / 1000;
      }
      return (wordBoundaries[wordBoundaries.length - 1].startMs ?? 0) / 1000;
    }
    // No letters or digits to align on (words without text): count whitespace tokens.
    if (!cleanText.slice(charIndex).trim()) return endOfSpeech();
    const before = cleanText.slice(0, charIndex).trim();
    const wordIndex = before.length ? before.split(/\s+/).length : 0;
    const wb = wordBoundaries[Math.min(wordIndex, wordBoundaries.length - 1)];
    return (wb?.startMs ?? 0) / 1000;
  }
  return (charIndex / cleanText.length) * durationSeconds;
}

/** Is `file` directly inside the clip cache directory in use (`cacheDir`, or the default temp one)? */
async function inCacheDir(file: string, cacheDir?: string): Promise<boolean> {
  try {
    const path = await import("node:path");
    const dir = path.resolve(cacheDir ?? await defaultVoiceCacheDir());
    return path.resolve(path.dirname(file)) === dir;
  } catch { return false; }
}

export class VoiceoverTracker {
  readonly duration: number;
  /**
   * How bookmark times were derived. "word-boundaries" means the TTS provider
   * returned per-word timings and bookmarks are exact; "proportional" means the
   * bookmark time is estimated from its character offset (speech pace varies,
   * so expect drift of up to a few hundred ms on real narration).
   */
  readonly timingSource: "word-boundaries" | "proportional";
  private scene: any;
  private startTime: number;
  private bookmarkTimes: Map<string, number>;

  constructor(
    scene: any,
    duration: number,
    startTime: number,
    bookmarkTimes: Map<string, number>,
    timingSource: "word-boundaries" | "proportional" = "proportional",
  ) {
    this.scene = scene;
    this.duration = duration;
    this.startTime = startTime;
    this.bookmarkTimes = bookmarkTimes;
    this.timingSource = timingSource;
  }

  /** Absolute scene time (seconds) of a bookmark. */
  timeAtBookmark(name: string): number {
    const t = this.bookmarkTimes.get(name);
    if (t == null) throw new Error(`voiceover: no bookmark "${name}"`);
    return this.startTime + t;
  }

  /** Seconds from now until a bookmark (>= 0). */
  timeUntilBookmark(name: string): number {
    return Math.max(0, this.timeAtBookmark(name) - this.scene.time);
  }

  /** Advance the scene (a wait) until the given bookmark. */
  async waitUntilBookmark(name: string): Promise<void> {
    const dt = this.timeUntilBookmark(name);
    if (dt > 1e-3) await this.scene.wait(dt);
  }
}

export interface VoiceoverOptions extends TTSSynthesizeOptions {
  /** Preferred provider name (else the first available; falls back to "silent"). */
  provider?: string;
  gain?: number;
}

/**
 * Run `callback` under a synthesized voiceover. Synthesizes the narration, adds
 * it to the scene at the current time, invokes `callback(tracker)`, then waits
 * for any remaining audio so the scene time reaches the end of the clip.
 */
export async function voiceover(
  scene: any,
  text: string,
  callback: (tracker: VoiceoverTracker) => Promise<void> | void,
  options: VoiceoverOptions = {},
): Promise<VoiceoverTracker> {
  const { clean, bookmarks } = parseBookmarks(text);
  const provider = await resolveTTSProvider(options.provider);
  const asked = performance.now();
  const result = await provider.synthesize(clean, options);
  if (result.file) scene.onExternalWait?.(performance.now() - asked);
  let duration = result.durationSeconds || 0;
  let wordBoundaries = result.wordBoundaries;
  // A URL (a clip made in a page) has no cache directory and no timing JSON beside it.
  if (result.file && !/^(blob|data|https?):/i.test(result.file)) {
    if (wordBoundaries?.length) {
      // Keep the provider's word timings beside the clip (only inside the clip
      // cache directory), so a later cache hit that returns none still has them.
      if (await inCacheDir(result.file, options.cacheDir)) await writeTimingSidecar(result.file, { durationSeconds: duration, wordBoundaries });
    } else {
      // No timings from the provider: a timing JSON beside the clip wins over
      // the proportional estimate (a cached clip, or a hand recording).
      const side = await readTimingSidecar(result.file);
      if (side?.wordBoundaries?.length) wordBoundaries = side.wordBoundaries;
      if (!duration && side?.durationSeconds) duration = side.durationSeconds;
    }
  }

  const bookmarkTimes = new Map<string, number>();
  for (const b of bookmarks) {
    bookmarkTimes.set(b.name, charIndexToTime(b.charIndex, clean, duration, wordBoundaries));
  }

  const startTime = scene.time;
  if (result.file) scene.addSound(result.file, { timeOffset: startTime, gain: options.gain ?? 1 });

  const timingSource = wordBoundaries?.length ? "word-boundaries" as const : "proportional" as const;
  const tracker = new VoiceoverTracker(scene, duration, startTime, bookmarkTimes, timingSource);
  await callback(tracker);

  const remaining = startTime + duration - scene.time;
  if (remaining > 1e-2) await scene.wait(remaining);
  return tracker;
}
