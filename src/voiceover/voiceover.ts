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
import { Succession } from "../animation/composition.ts";
import { Wait } from "../animation/specialized.ts";
import type { Caption } from "../captions/captions.ts";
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

/** For each letter and digit of a text: 1 when a word begins with it, 2 when one ends, 3 for both. */
function wordEdges(text: string): number[] {
  const at = [...text.matchAll(ALNUM)].map((m) => [m.index, m.index + m[0].length]);
  return at.map(([from, to], i) => (i && at[i - 1][1] === from ? 0 : 1) | (i < at.length - 1 && at[i + 1][0] === to ? 0 : 2));
}

const bits = (n: number): number => (n & 1) + (n >> 1);

/**
 * For each script character, the index of the spoken character it lines up with, or -1. A longest common
 * subsequence, so a word the provider spells differently ("3" spoken as "three") leaves its neighbours aligned.
 * Of several that are equally long, the one in which most words begin and end together.
 */
function alignChars(script: string[], spoken: string[], scriptEdges: number[], spokenEdges: number[]): Int32Array {
  const n = script.length, m = spoken.length, w = m + 1;
  const match = new Int32Array(n).fill(-1);
  const best = new Uint32Array((n + 1) * w);
  // One letter more always counts for more than the words that begin and end together.
  const letter = 2 * Math.min(n, m) + 1;
  const pair = (i: number, j: number): number => (script[i] === spoken[j] ? letter + bits(scriptEdges[i] & spokenEdges[j]) + best[(i + 1) * w + j + 1] : 0);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) best[i * w + j] = Math.max(pair(i, j), best[(i + 1) * w + j], best[i * w + j + 1]);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    const here = best[i * w + j];
    if (here && pair(i, j) === here) { match[i] = j; i++; j++; }
    else if (best[(i + 1) * w + j] === here) i++;
    else j++;
  }
  return match;
}

/** Seconds into the clip for places in the clean text: where what follows begins, and where what came before ends. */
interface SpeechTimeline { startAt(charIndex: number): number; endAt(charIndex: number): number }

// Maps a character index in the clean text to a time (seconds), using word
// boundaries if available, else proportional to character position.
//
// With word boundaries the script and the provider's words are aligned by
// their letters and digits, not by whitespace tokens: a provider does not
// split words where the script has spaces (a free-standing "," or "-" is no
// word, "3.14" may come back as "3" and "14", Chinese or Japanese has no
// spaces at all). `startAt` is the start of the provider word holding
// the first letter or digit after the place, or, with none after it, the end of
// the last word; `endAt` the end of the word holding the last one before it.
// Where the provider spells a word
// differently (a "3" reported as "three") the rest still lines up.
function speechTimeline(cleanText: string, durationSeconds: number, wordBoundaries?: WordBoundary[]): SpeechTimeline {
  if (!cleanText.length) return { startAt: () => 0, endAt: () => durationSeconds };
  if (!wordBoundaries?.length) {
    const share = (charIndex: number): number => (charIndex / cleanText.length) * durationSeconds;
    return { startAt: share, endAt: share };
  }
  const words = wordBoundaries, count = words.length;
  const startOf = (i: number): number => (words[i]?.startMs ?? 0) / 1000;
  // Without an end of its own, a word lasts until the next one, and the last one until the end of the clip.
  const endOf = (i: number): number => {
    const endMs = words[i]?.endMs, next = words[i + 1]?.startMs;
    if (typeof endMs === "number" && Number.isFinite(endMs)) return endMs / 1000;
    return i < count - 1 && typeof next === "number" && Number.isFinite(next) ? next / 1000 : durationSeconds;
  };
  const letters = words.map((wb) => alnums(String(wb?.word ?? "")));
  const spoken = letters.flat(), script = alnums(cleanText);
  if (spoken.length > 0 && script.length > 0) {
    const same = spoken.length === script.length && spoken.every((c, i) => c === script[i]);
    const match = !same && script.length * spoken.length <= ALIGN_CELL_LIMIT ? alignChars(script, spoken, wordEdges(cleanText), words.flatMap((wb) => wordEdges(String(wb?.word ?? "")))) : null;
    /** The spoken character for letter `k` of the script, or the next one (`step` 1, -1) that lines up. */
    const target = (k: number, step: 1 | -1): number => {
      if (same) return k;
      if (!match) return (k / script.length) * spoken.length;
      while (k >= 0 && k < script.length && match[k] < 0) k += step;
      return k < 0 ? -1 : k < script.length ? match[k] : spoken.length;
    };
    const wordOf = (at: number): number => {
      let seen = 0;
      for (let i = 0; i < count; i++) {
        seen += letters[i].length;
        if (letters[i].length > 0 && seen > at) return i;
      }
      return count - 1;
    };
    const before = (charIndex: number): number => alnums(cleanText.slice(0, charIndex)).length;
    return {
      startAt: (charIndex) => {
        const k = before(charIndex);
        return k >= script.length ? endOf(count - 1) : startOf(wordOf(target(k, 1)));
      },
      endAt: (charIndex) => {
        const k = before(charIndex) - 1, at = k < 0 ? -1 : target(k, -1);
        return at < 0 ? startOf(0) : endOf(wordOf(at));
      },
    };
  }
  // No letters or digits to align on (words without text): count whitespace tokens.
  const tokens = (charIndex: number): number => cleanText.slice(0, charIndex).match(/\S+/g)?.length ?? 0;
  return {
    startAt: (charIndex) => (cleanText.slice(charIndex).trim() ? startOf(Math.min(tokens(charIndex), count - 1)) : endOf(count - 1)),
    endAt: (charIndex) => { const n = tokens(charIndex); return n ? endOf(Math.min(n, count) - 1) : startOf(0); },
  };
}

const TAG = /<bookmark\s+mark\s*=\s*["'][^"']+["']\s*\/?>/g;

/** A part of a narration, as character positions in its clean text. */
export interface NarrationSpan { start: number; end: number }

/**
 * Take the brackets out of a narration: `"[This side] is a"` is the text
 * "This side is a" with one span. `\[` and `\]` are brackets that are read as such.
 * `text` keeps its bookmark tags; the spans count without them.
 */
export function parseSpans(script: string): { text: string; spans: NarrationSpan[] } {
  const open: number[] = [], found: Array<[number, number]> = [];
  let text = "";
  const fail = (what: string): never => { throw new Error(`narration: ${what} in ${JSON.stringify(script)}. Write \\[ and \\] for brackets that are part of the text`); };
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (c === "\\" && (script[i + 1] === "[" || script[i + 1] === "]")) text += script[++i];
    else if (c === "[") {
      if (open.length) fail("a bracket inside a bracket");
      if (found.at(-1)?.[1] === text.length && !/\s$/.test(text)) text += " "; // "[One][Two]": two words
      open.push(text.length);
    }
    else if (c === "]") {
      if (!open.length) fail("a ] without a [");
      const from = open.pop()!;
      if (!text.slice(from).replace(TAG, "").trim()) fail("empty brackets");
      found.push([from, text.length]);
    } else text += c;
  }
  if (open.length) fail("a [ without a ]");
  const plain = (to: number): string => text.slice(0, to).replace(TAG, "");
  const clean = text.replace(TAG, ""), lead = clean.length - clean.trimStart().length, all = clean.trim().length;
  const place = (to: number): number => Math.max(0, Math.min(all, plain(to).length - lead));
  return { text, spans: found.map(([from, to]) => ({ start: place(from), end: place(to) })) };
}

/** The narration in lines of at most `maxLength` characters, cut after a sentence or between words. */
function captionLines(text: string, maxLength: number): NarrationSpan[] {
  const lines: NarrationSpan[] = [];
  for (let from = 0; from < text.length;) {
    while (/\s/.test(text[from] ?? "")) from++;
    if (from >= text.length) break;
    let to = text.length;
    if (to - from > maxLength) {
      const window = text.slice(from, from + maxLength + 1);
      const sentence = Math.max(...[...window.matchAll(/[.!?…]["')\]]*(?=\s)|[。！？]/g)].map((m) => m.index + m[0].length), 0);
      const space = window.search(/\s\S*$/);
      to = from + (sentence >= maxLength / 3 ? Math.min(sentence, maxLength) : space > 0 ? space : maxLength);
      // Not between the two halves of a character.
      if (/[\uD800-\uDBFF]/.test(text[to - 1]) && to - 1 > from) to--;
    }
    lines.push({ start: from, end: to });
    from = to;
  }
  return lines;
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
  /** What is spoken: the narration without its bookmark tags. Character positions count in it. */
  readonly text: string;
  private timeline: SpeechTimeline;

  constructor(
    scene: any,
    duration: number,
    startTime: number,
    bookmarkTimes: Map<string, number>,
    timingSource: "word-boundaries" | "proportional" = "proportional",
    { text = "", wordBoundaries }: { text?: string; wordBoundaries?: WordBoundary[] } = {},
  ) {
    this.text = text;
    this.timeline = speechTimeline(text, duration, wordBoundaries);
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

  /**
   * Scene times (seconds) at which the characters `start` to `end` of `text` are spoken: from the
   * start of the word with the first of them to the end of the word with the last one.
   */
  timeOfCharRange(start: number, end: number): { start: number; end: number } {
    if (!(start >= 0 && start <= end && end <= this.text.length)) throw new RangeError(`voiceover: characters ${start} to ${end} are not a part of the text, which has ${this.text.length}`);
    const from = this.timeline.startAt(start);
    return { start: this.startTime + from, end: this.startTime + Math.max(from, this.timeline.endAt(end)) };
  }

  /** The narration as captions with scene times, for `serializeSrt()`, in lines of at most `maxLength` characters. */
  captions({ maxLength = 70 }: { maxLength?: number } = {}): Caption[] {
    if (!(maxLength >= 1)) throw new RangeError(`voiceover: maxLength must be at least 1, got ${maxLength}`);
    return captionLines(this.text, Math.floor(maxLength)).map(({ start, end }) => {
      const at = this.timeOfCharRange(start, end), startMs = Math.round(at.start * 1000);
      return { text: this.text.slice(start, end).replace(/\s+/g, " "), startMs, endMs: Math.round(at.end * 1000), timestampMs: startMs, confidence: null };
    });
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
  /**
   * Put the narration in the `.srt` file of the video, as `Scene.addSubcaption()` does.
   * A number is the longest line, in characters (default 70). Default: false, and true for `say()`.
   */
  subcaptions?: boolean | number;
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

  const timeline = speechTimeline(clean, duration, wordBoundaries);
  const bookmarkTimes = new Map<string, number>();
  for (const b of bookmarks) bookmarkTimes.set(b.name, timeline.startAt(b.charIndex));

  const startTime = scene.time, soundsBefore = scene.sounds?.length ?? 0, linesBefore = scene.subcaptions?.length ?? 0;
  if (result.file) scene.addSound(result.file, { timeOffset: startTime, gain: options.gain ?? 1 });

  const timingSource = wordBoundaries?.length ? "word-boundaries" as const : "proportional" as const;
  const tracker = new VoiceoverTracker(scene, duration, startTime, bookmarkTimes, timingSource, { text: clean, wordBoundaries });
  if (options.subcaptions) {
    for (const c of tracker.captions(typeof options.subcaptions === "number" ? { maxLength: options.subcaptions } : {})) {
      if (c.endMs > c.startMs) scene.addSubcaption(c.text, { duration: (c.endMs - c.startMs) / 1000, offset: c.startMs / 1000 - startTime });
    }
  }
  const sounds = scene.sounds?.slice(soundsBefore) ?? [], lines = scene.subcaptions?.slice(linesBefore) ?? [];
  try { await callback(tracker); } catch (error) {
    // For a scene that catches it: nothing of a narration that did not take place stays.
    for (const [list, had] of [[scene.sounds, sounds], [scene.subcaptions, lines]]) for (const x of had) { const i = list.indexOf(x); if (i >= 0) list.splice(i, 1); }
    throw error;
  }

  const remaining = startTime + duration - scene.time;
  if (remaining > 1e-2) await scene.wait(remaining);
  return tracker;
}

/**
 * Speak a script and play one animation for each part of it in brackets:
 *
 *   await say(this, "[This side] is a, [this one] b.", [new Create(a), new Create(b)]);
 *
 * Each animation begins when its part is spoken, and lasts as long as the part
 * or its own run time, whichever is longer. Without brackets, every animation
 * runs during the whole narration. For anything else there is `voiceover()`.
 */
export async function say(scene: any, script: string, animations: any = [], options: VoiceoverOptions = {}): Promise<VoiceoverTracker> {
  return _say(voiceover, scene, script, animations, options);
}

/** @internal `say()` on top of one of the two `voiceover()`s. */
export async function _say(speak: typeof voiceover, scene: any, script: string, animations: any, options: VoiceoverOptions): Promise<VoiceoverTracker> {
  const { text, spans } = parseSpans(script);
  const anims: any[] = [animations].flat(Infinity).filter(Boolean).map((a: any) => (a._isAnimateBuilder ? a.build() : a));
  anims.forEach((a, i) => { if (typeof a.begin !== "function") throw new TypeError(`say(): animation ${i + 1} is not an animation`); });
  if (spans.length && spans.length !== anims.length) throw new Error(`say(): ${spans.length} parts in brackets, but ${anims.length} animations`);
  return speak(scene, text, async (tracker) => {
    if (!anims.length) return;
    await scene.play(...anims.map((anim, i) => {
      const { start, end } = spans[i] ?? { start: 0, end: tracker.text.length };
      const at = spans.length ? tracker.timeOfCharRange(start, end) : { start: scene.time, end: scene.time + tracker.duration };
      anim.runTime = Math.max(anim.runTime, at.end - at.start);
      const wait = at.start - scene.time;
      return wait > 1e-3 ? new Succession([new Wait(wait), anim]) : anim;
    }));
  }, { subcaptions: true, ...options });
}
