// A live voiceover provider for the browser, on the Web Speech API
// (`speechSynthesis`). It SPEAKS the narration through the device; it does not
// produce an audio file. The browser gives no way to route `speechSynthesis`
// output into Web Audio or `MediaRecorder`, so this speech is never part of a
// recording (`record()`, `recordMp4()`, ...): see docs/voiceover.md.
//
// `synthesize()` starts speaking at once and returns an ESTIMATED duration, as
// the real one is only known when the utterance ends. While it speaks, the
// browser's `boundary` events are timed; once an utterance has finished, its
// measured duration and word timings are kept for this page, so the next
// `synthesize()` of the same text and settings (a looped `play()`, a replay)
// returns them up front.
//
// Import-safe anywhere: nothing here touches `speechSynthesis` until
// `available()` or `synthesize()` runs.

import { registerTTSProvider, getTTSProvider } from "./providers.ts";
import { _say, voiceover } from "./voiceover.ts";
import type { VoiceoverOptions, VoiceoverTracker } from "./voiceover.ts";
import type { TTSProvider, TTSResult, TTSSynthesizeOptions, WordBoundary } from "./providers.ts";

export interface WebSpeechOptions extends TTSSynthesizeOptions {
  /** A voice's `name` or `voiceURI` from `speechSynthesis.getVoices()`. Unknown names fall back to the default voice. */
  voice?: string;
  /** BCP 47 language tag for the utterance (`"en-GB"`). */
  language?: string;
  /** Utterance rate, 0.1 to 10 (default 1). Also scales the duration estimate. */
  rate?: number;
  pitch?: number;
  volume?: number;
  /** Words per second at rate 1, for the duration estimate (default 2.6, as the `silent` provider). */
  speed?: number;
  /** The `SpeechSynthesis` to speak with (default `globalThis.speechSynthesis`). */
  speechSynthesis?: any;
  /** The utterance constructor (default `globalThis.SpeechSynthesisUtterance`). */
  SpeechSynthesisUtterance?: any;
  /** Clock in milliseconds (default `performance.now`). */
  now?: () => number;
}

/** What one finished (or stopped) utterance measured. */
export interface WebSpeechMeasurement {
  /** Seconds from the utterance's `start` event to its `end`. */
  durationSeconds: number;
  wordBoundaries: WordBoundary[];
  /** "boundary-events": timed from the browser's `boundary` events. "proportional": the browser sent none, so words are spread by character position. */
  boundarySource: "boundary-events" | "proportional";
  /** False when the utterance was cancelled or failed before its end. */
  completed: boolean;
}

/** The result of the live provider: a `TTSResult` with no file, plus the handle on the running speech. */
export interface WebSpeechResult extends TTSResult {
  /** Always empty: live speech has no audio file, and nothing is added to the scene's sounds. */
  file: "";
  /** Marks a result whose audio plays live and is not in any export. */
  live: true;
  /** "estimated": `durationSeconds` is a guess from the word count. "measured": taken from an earlier run of the same text and settings. */
  durationSource: "estimated" | "measured";
  /** Resolves when the utterance ends, is cancelled or fails. Never rejects. */
  finished: Promise<WebSpeechMeasurement>;
  /** Stop this utterance (and anything else queued on the same `SpeechSynthesis`). */
  cancel(): void;
}

const measured = new Map<string, WebSpeechMeasurement>();
const active = new Set<{ cancel(): void }>();

function estimateSeconds(text: string, wordsPerSecond: number, rate: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const r = Number.isFinite(rate) && rate > 0 ? rate : 1;
  return Math.max(0.4, words / (wordsPerSecond * r));
}

/** Word timings spread over `durationSeconds` by character position: the fallback when no `boundary` event arrives. */
export function proportionalWordBoundaries(text: string, durationSeconds: number): WordBoundary[] {
  const out: WordBoundary[] = [];
  const len = text.length;
  if (!len) return out;
  const ms = durationSeconds * 1000;
  for (const m of text.matchAll(/\S+/g)) {
    const at = m.index ?? 0;
    out.push({ word: m[0], startMs: (at / len) * ms, endMs: ((at + m[0].length) / len) * ms });
  }
  return out;
}

function synthOf(opts: WebSpeechOptions): any {
  return opts.speechSynthesis ?? (globalThis as any).speechSynthesis;
}
function utteranceOf(opts: WebSpeechOptions): any {
  return opts.SpeechSynthesisUtterance ?? (globalThis as any).SpeechSynthesisUtterance;
}

/** Stop every utterance this provider started that is still speaking or queued. */
export function cancelWebSpeech(): void {
  for (const a of Array.from(active)) a.cancel();
}

/** Forget the measured durations and word timings kept from earlier utterances. */
export function clearWebSpeechMeasurements(): void {
  measured.clear();
}

/**
 * Live narration through the browser's `speechSynthesis`. Registered as
 * `"web-speech"` by `@johnhenry/ecmanim/browser` and `/browser-three`.
 * Not muxed into recordings.
 */
export const webSpeechProvider: TTSProvider & {
  synthesize(text: string, opts?: WebSpeechOptions): Promise<WebSpeechResult>;
} = {
  name: "web-speech",
  available() {
    const g = globalThis as any;
    return typeof g.speechSynthesis?.speak === "function" && typeof g.SpeechSynthesisUtterance === "function";
  },
  async synthesize(text: string, opts: WebSpeechOptions = {}): Promise<WebSpeechResult> {
    const synth = synthOf(opts);
    const Utterance = utteranceOf(opts);
    if (typeof synth?.speak !== "function" || typeof Utterance !== "function") {
      throw new Error('voiceover: the "web-speech" provider needs speechSynthesis and SpeechSynthesisUtterance (a browser)');
    }
    const now = opts.now ?? (() => (globalThis as any).performance?.now?.() ?? Date.now());
    const rate = opts.rate ?? 1;
    const key = JSON.stringify([text, opts.voice ?? null, opts.language ?? null, rate, opts.pitch ?? null]);
    const prior = measured.get(key);

    const u = new Utterance(text);
    if (opts.language) u.lang = opts.language;
    if (opts.rate != null) u.rate = opts.rate;
    if (opts.pitch != null) u.pitch = opts.pitch;
    if (opts.volume != null) u.volume = opts.volume;
    if (opts.voice) {
      let voices: any[] = [];
      try { voices = synth.getVoices?.() ?? []; } catch { /* no voice list */ }
      const v = voices.find((x) => x?.name === opts.voice || x?.voiceURI === opts.voice);
      if (v) u.voice = v;
    }

    const words: WordBoundary[] = [];
    let t0 = now();
    let settled = false;
    let resolveFinished!: (m: WebSpeechMeasurement) => void;
    const finished = new Promise<WebSpeechMeasurement>((r) => { resolveFinished = r; });
    const handle = { cancel() { try { synth.cancel?.(); } catch { /* nothing to stop */ } settle(false); } };

    function settle(completed: boolean): void {
      if (settled) return;
      settled = true;
      active.delete(handle);
      const durationSeconds = Math.max(0, (now() - t0) / 1000);
      if (words.length) words[words.length - 1].endMs = Math.max(words[words.length - 1].startMs, durationSeconds * 1000);
      const m: WebSpeechMeasurement = words.length
        ? { durationSeconds, wordBoundaries: words, boundarySource: "boundary-events", completed }
        : { durationSeconds, wordBoundaries: proportionalWordBoundaries(text, durationSeconds), boundarySource: "proportional", completed };
      if (completed) measured.set(key, m);
      resolveFinished(m);
    }

    u.onstart = () => { t0 = now(); };
    u.onboundary = (e: any) => {
      if (settled || (e?.name != null && e.name !== "word")) return;
      const at = Number(e?.charIndex) || 0;
      const length = Number(e?.charLength) > 0 ? Number(e.charLength) : (text.slice(at).match(/^\S+/)?.[0].length ?? 0);
      // Our own clock: `elapsedTime` is seconds in the spec and milliseconds in some browsers.
      const startMs = Math.max(0, now() - t0);
      if (words.length) words[words.length - 1].endMs = startMs;
      words.push({ word: text.slice(at, at + length), startMs, endMs: startMs });
    };
    u.onend = () => settle(true);
    u.onerror = () => settle(false);

    active.add(handle);
    synth.speak(u);

    return {
      file: "",
      live: true,
      durationSeconds: prior?.durationSeconds ?? estimateSeconds(text, opts.speed ?? 2.6, rate),
      durationSource: prior ? "measured" : "estimated",
      // Only real boundary events count as word timings; a proportional split adds nothing voiceover() does not do itself.
      wordBoundaries: prior?.boundarySource === "boundary-events" ? prior.wordBoundaries.map((w) => ({ ...w })) : undefined,
      finished,
      cancel: () => handle.cancel(),
    };
  },
};

registerTTSProvider(webSpeechProvider);

/**
 * `voiceover()` for the browser entries: the same call as on `./node`, with the
 * live `"web-speech"` provider as the default. `options.provider` may name any
 * registered provider. Unlike the Node call it does not fall back to another
 * provider (the built-in ones need Node): it throws when the chosen one cannot
 * run here.
 */
export async function browserVoiceover(
  scene: any,
  text: string,
  callback: (tracker: VoiceoverTracker) => Promise<void> | void,
  options: VoiceoverOptions & WebSpeechOptions = {},
): Promise<VoiceoverTracker> {
  const name = options.provider ?? "web-speech";
  const provider = getTTSProvider(name);
  if (!provider) throw new Error(`voiceover: no provider "${name}" is registered`);
  if (!(await provider.available())) {
    throw new Error(`voiceover: the "${name}" provider is not available here` + (name === "web-speech" ? " (no speechSynthesis)" : ""));
  }
  // Available, so resolveTTSProvider() picks it and never reaches its Node-only fallbacks.
  return voiceover(scene, text, callback, { ...options, provider: name });
}

/** `say()` for the browser entries, on top of their `voiceover()`. */
export async function browserSay(scene: any, script: string, animations: any = [], options: VoiceoverOptions & WebSpeechOptions = {}): Promise<VoiceoverTracker> {
  return _say(browserVoiceover, scene, script, animations, options);
}
