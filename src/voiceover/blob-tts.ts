// Text to speech over HTTP for a page: the `openai` and `elevenlabs` providers
// without Node. The audio comes back as a Blob URL in `TTSResult.file`, which
// `play()` can play and `record({ audio: true })` / `recordMp4({ audio: true })`
// mix into the file.
//
// Nothing is registered by default: a page has no environment to read a key
// from, so the author creates a provider and says where the key comes from.
//
//   registerTTSProvider(openaiBlobProvider({ baseUrl: "/api/openai" }));  // your server adds the key
//   await voiceover(this, "Hello.", cb, { provider: "openai" });

import { decodeAudioBytes } from "../scene_audio.ts";
import { ttsHeaders, ttsJson, voiceSegment, wordsFromCharacterTimings } from "./providers.ts";
import type { TTSProvider, TTSResult, TTSSynthesizeOptions, WordBoundary } from "./providers.ts";

export interface BlobTTSProviderOptions {
  /** Name to register under. Default `"openai"` / `"elevenlabs"`, which replaces the Node provider of that name in this page. */
  name?: string;
  /**
   * Where requests go, without a trailing path: default
   * `https://api.openai.com/v1` / `https://api.elevenlabs.io/v1`. Point it at a
   * route of your own server that forwards to that address and adds the key.
   */
  baseUrl?: string;
  /**
   * The API key, or a function that returns it. Anyone who can open the page can
   * read a key it holds, so use this for local tools and keys the visitor typed
   * in, never in a published page. Not needed when `baseUrl` adds it.
   */
  apiKey?: string | (() => string | Promise<string>);
  /** Extra request headers (a session token for your own route). */
  headers?: Record<string, string>;
  /** Default voice and model; the same options on a `voiceover()` call win. */
  voice?: string;
  model?: string;
}

/** A synthesized clip held in memory. */
export interface BlobTTSResult extends TTSResult {
  /** A `blob:` URL, valid until the page closes or the provider's `clear()`. */
  file: string;
  /** The audio itself, to save or upload. */
  blob: Blob;
}

export interface BlobTTSProvider extends TTSProvider {
  synthesize(text: string, opts?: TTSSynthesizeOptions): Promise<BlobTTSResult>;
  /** Forget the finished clips and revoke their Blob URLs; a request under way is kept. Scenes that still name one can no longer play or record it. */
  clear(): void;
}

interface Service {
  label: string;
  name: string;
  baseUrl: string;
  voice: string;
  model: string;
  keyHeader(key: string): Record<string, string>;
  request(text: string, voice: string, model: string, timestamps: boolean): { path: string; body: unknown };
  /** ElevenLabs has an endpoint that returns the audio as base64 with character timings. */
  timestamps: boolean;
}

const OPENAI: Service = {
  label: "OpenAI",
  name: "openai",
  baseUrl: "https://api.openai.com/v1",
  voice: "alloy",
  model: "gpt-4o-mini-tts",
  keyHeader: (key) => ({ Authorization: `Bearer ${key}` }),
  request: (input, voice, model) => ({ path: "/audio/speech", body: { model, voice, input } }),
  timestamps: false,
};

const ELEVENLABS: Service = {
  label: "ElevenLabs",
  name: "elevenlabs",
  baseUrl: "https://api.elevenlabs.io/v1",
  voice: "21m00Tcm4TlvDq8ikWAM",
  model: "eleven_multilingual_v2",
  keyHeader: (key) => ({ "xi-api-key": key }),
  request: (text, voice, model_id, timestamps) => ({
    path: `/text-to-speech/${voiceSegment("ElevenLabs", voice)}${timestamps ? "/with-timestamps" : ""}`,
    body: { text, model_id },
  }),
  timestamps: true,
};

function bytesFromBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function blobProvider(service: Service, options: BlobTTSProviderOptions): BlobTTSProvider {
  // One request per text and settings while the page lives, so a looped play()
  // or a recording after a preview does not pay for the clip again.
  const clips = new Map<string, Promise<BlobTTSResult>>();
  const finished = new Map<string, string>(); // the same keys, to the Blob URL

  async function fetchClip(text: string, voice: string, model: string, timestamps: boolean): Promise<BlobTTSResult> {
    const { path, body } = service.request(text, voice, model, timestamps);
    const key = typeof options.apiKey === "function" ? await options.apiKey() : options.apiKey;
    const url = (options.baseUrl ?? service.baseUrl).replace(/\/+$/, "") + path;
    const resp = await fetch(url, {
      method: "POST",
      headers: ttsHeaders(service.label, { "Content-Type": "application/json", ...(key ? service.keyHeader(key) : {}), ...options.headers }),
      body: JSON.stringify(body),
    });
    // Status only: an error body can quote part of the key.
    if (!resp.ok) throw new Error(`${service.label} TTS failed: ${resp.status}`);
    let bytes: ArrayBuffer;
    let wordBoundaries: WordBoundary[] = [];
    if (timestamps) {
      const data = await ttsJson(service.label, resp);
      if (typeof data?.audio_base64 !== "string") throw new Error(`${service.label} TTS failed: the response has no audio_base64`);
      bytes = bytesFromBase64(data.audio_base64);
      wordBoundaries = wordsFromCharacterTimings(data.alignment ?? data.normalized_alignment);
    } else {
      bytes = await resp.arrayBuffer();
    }
    const { duration } = await decodeAudioBytes(bytes);
    const blob = new Blob([bytes], { type: "audio/mpeg" });
    const result: BlobTTSResult = { file: URL.createObjectURL(blob), durationSeconds: duration, blob };
    if (wordBoundaries.length) result.wordBoundaries = wordBoundaries;
    return result;
  }

  return {
    name: options.name ?? service.name,
    available() {
      const g = globalThis as any;
      return !!(options.apiKey || options.baseUrl) && typeof g.fetch === "function"
        && typeof g.OfflineAudioContext === "function" && typeof g.URL?.createObjectURL === "function";
    },
    async synthesize(text, opts = {}) {
      if (!options.apiKey && !options.baseUrl) {
        throw new Error(`voiceover: the browser "${service.name}" provider needs a baseUrl (a route on your server that adds the API key) or an apiKey`);
      }
      const voice = opts.voice ?? options.voice ?? service.voice;
      const model = opts.model ?? options.model ?? service.model;
      const timestamps = service.timestamps && !!opts.timestamps;
      const id = JSON.stringify([text, voice, model, timestamps]);
      let clip = clips.get(id);
      if (!clip) {
        clip = fetchClip(text, voice, model, timestamps);
        clips.set(id, clip);
        // A failed request is not remembered: the next call tries again.
        clip.then((r) => { finished.set(id, r.file); }, () => { clips.delete(id); });
      }
      const result = await clip;
      return result.wordBoundaries ? { ...result, wordBoundaries: result.wordBoundaries.map((w) => ({ ...w })) } : { ...result };
    },
    clear() {
      // A clip still being made is kept: whoever asked for it is about to get its URL.
      for (const [id, file] of finished) { URL.revokeObjectURL(file); clips.delete(id); }
      finished.clear();
    },
  };
}

/** OpenAI text to speech for a page: see {@link BlobTTSProviderOptions}. No word timings. */
export function openaiBlobProvider(options: BlobTTSProviderOptions = {}): BlobTTSProvider {
  return blobProvider(OPENAI, options);
}

/** ElevenLabs text to speech for a page: see {@link BlobTTSProviderOptions}. `timestamps: true` on the call returns word timings. */
export function elevenLabsBlobProvider(options: BlobTTSProviderOptions = {}): BlobTTSProvider {
  return blobProvider(ELEVENLABS, options);
}
