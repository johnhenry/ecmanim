---
title: "Voiceover / TTS-synced narration"
description: "TTS-synced narration via voiceover(): system, OpenAI, ElevenLabs, and silent providers, bookmark cues with a tracker API, and notes on bookmark timing accuracy."
---

# Voiceover / TTS-synced narration

Phase-3 adoption (manim-voiceover style). Exported from `ecmanim/node`. The
browser entries have a live, spoken form: see
[Voiceover in the browser](#voiceover-in-the-browser-live-speech).

```js
import { render, voiceover } from "@johnhenry/ecmanim/node";

class Narrated extends Scene {
  async construct() {
    await voiceover(
      this,
      "First a circle <bookmark mark='sq'/> then a square.",
      async (vt) => {
        await this.play(new Create(circle), { _playConfig: true, runTime: vt.duration });
        await vt.waitUntilBookmark("sq");     // advance the scene to the '<bookmark>'
        await this.play(new FadeIn(square));
      },
      { provider: "system" },                  // or "openai" | "elevenlabs" | "silent"
    );
  }
}
```

`voiceover()` synthesizes the narration, adds it to the scene at the current time
(muxed into the render), invokes your callback with a **tracker**, then waits out
any remaining audio so scene time reaches the clip's end. The tracker exposes
`duration`, `timeAtBookmark(name)`, `timeUntilBookmark(name)`, and
`waitUntilBookmark(name)`.

## Providers

| name | needs | notes |
|------|-------|-------|
| `silent` | ffmpeg | no key — a silent clip of the **estimated** duration. Great for laying out timing offline / in CI. |
| `system` | macOS `say` or Linux `espeak-ng` | real local speech, no key. |
| `openai` | `OPENAI_API_KEY` | `gpt-4o-mini-tts`. |
| `elevenlabs` | `ELEVENLABS_API_KEY` | `eleven_multilingual_v2`. |

`resolveTTSProvider(preferred)` picks the first available (falling back to
`silent`). Register your own with `registerTTSProvider({ name, available, synthesize })`
— `synthesize(text) → { file, durationSeconds, wordBoundaries? }`.

The four built-in providers are also exported from `@johnhenry/ecmanim/node` as
objects, each with `name`, `available()` and `synthesize(text, opts)`:
`silentProvider`, `systemProvider`, `openaiProvider` and `elevenLabsProvider`.
Use one directly to synthesize a clip outside a scene, to test for a key or a
TTS program before rendering, or as the base of a provider of your own:

```js
import { systemProvider, silentProvider, registerTTSProvider } from "@johnhenry/ecmanim/node";

const tts = (await systemProvider.available()) ? systemProvider : silentProvider;
const { file, durationSeconds } = await tts.synthesize("Hello.", { cacheDir: "media/voiceovers" });

registerTTSProvider({ ...systemProvider, name: "narrator", synthesize: (text, opts) => systemProvider.synthesize(text, { ...opts, voice: "Samantha" }) });
```

`synthesize` options are `voice`, `model` (the two network providers), `speed`
(words per second for the `silent` estimate, default 2.6) and `cacheDir`. A clip
is written once per text and settings and reused after that. Neither network
provider returns word timings.

`parseBookmarks(text)` is the parser `voiceover()` uses for the script. It
returns `{ clean, bookmarks }`: the text with the `<bookmark mark="name"/>` tags
removed and trimmed, and one `{ name, charIndex }` per tag, where `charIndex` is
the position in the tag-free text where the tag stood.

```js
parseBookmarks("First a circle <bookmark mark='sq'/> then a square.");
// { clean: "First a circle  then a square.", bookmarks: [{ name: "sq", charIndex: 15 }] }
```

### The `system` provider needs an external TTS program

`say` (macOS, built in) and `espeak-ng` (Linux, **not** built in — install it:
`apt install espeak-ng`, `nix-install espeak-ng`, `brew install espeak-ng`, …)
are system binaries, not npm dependencies. If neither is on `PATH`, `system`
reports unavailable and resolution falls through to `silent` — narration pacing
still works, the video is just mute.

Quality expectations: espeak-ng uses formant synthesis — clear and instant but
distinctly robotic. For natural local speech, [Piper](https://github.com/OHF-Voice/piper1-gpl)
(neural, fast, offline) is the usual step up — wrap it with
`registerTTSProvider` (it emits WAV files, so the adapter is a few lines).
Other local options in the same space: Festival/flite (classic, also robotic),
Coqui/XTTS (heavier neural). For cloud quality use the built-in `openai` /
`elevenlabs` providers.

Bookmarks: put `<bookmark mark="name"/>` inline in the narration text; the tag is
stripped from what's spoken and its position becomes a cue you can wait for.

## Bookmark timing accuracy — important

Bookmarks are only *word-exact* when the provider returns `wordBoundaries`.
**None of the built-in providers do** — the OpenAI and ElevenLabs adapters use
plain audio endpoints that return no word timings, and `system`/`silent` have
none either. Without word boundaries, a bookmark's time is **estimated
proportionally from its character offset** in the text. Real speech pace varies,
so expect drift — typically up to a few hundred milliseconds, more on long
sentences with pauses.

Check `tracker.timingSource` at runtime: `"word-boundaries"` (exact) or
`"proportional"` (estimated). If you need exact sync today: keep narration
segments short (drift scales with segment length), place bookmarks near the
start of sentences, or register a custom provider for a TTS API that returns
timings (e.g. Azure Speech's word-boundary events or ElevenLabs'
`/with-timestamps` endpoint) and pass them through as `wordBoundaries`.

The provider's words do not have to match the script's spacing. A bookmark is
matched to the provider's words by letters and digits, so free-standing
punctuation, a number the provider splits (`3.14` as `3` and `14`) or spells out
(`3` as `three`), and text without spaces (Chinese, Japanese) all land on the
word that follows the bookmark.

## Voiceover in the browser (live speech)

`@johnhenry/ecmanim/browser` and `@johnhenry/ecmanim/browser-three` export
`voiceover()` too. There it speaks the narration through the device with the
Web Speech API (`speechSynthesis`), while `play()` runs the scene:

```js
import { play, voiceover, Scene, Circle, Square, Create, FadeIn } from "@johnhenry/ecmanim/browser";

class Narrated extends Scene {
  async construct() {
    await voiceover(this, "First a circle <bookmark mark='sq'/> then a square.", async (vt) => {
      await this.play(new Create(new Circle()), { _playConfig: true, runTime: vt.timeUntilBookmark("sq") });
      await vt.waitUntilBookmark("sq");
      await this.play(new FadeIn(new Square()));
    }, { voice: "Samantha", rate: 1.1 });
  }
}
button.onclick = () => play(Narrated, { canvas });   // browsers only speak after a user gesture
```

The call, the bookmarks and the tracker are the same as on `./node`. The
provider is `"web-speech"` (`webSpeechProvider`), registered by both browser
entries; its options are `voice` (a voice's `name` or `voiceURI` from
`speechSynthesis.getVoices()`), `language`, `rate`, `pitch`, `volume`, and
`speed` (words per second at rate 1 for the duration estimate, default 2.6).
`options.provider` may name another provider you registered with
`registerTTSProvider`. The browser `voiceover()` does not fall back to another
provider, since the built-in ones need Node: it throws when the chosen one
cannot run. Aborting `play()` through its `signal` stops the speech;
`cancelWebSpeech()` does the same by hand.

What it does not do:

- **The speech is not in any recording.** `record()`, `recordMp4()`,
  `recordGif()` and the other exporters capture the canvas, and a browser gives
  no way to route `speechSynthesis` into Web Audio or `MediaRecorder`. Nothing
  is added to `scene.sounds`, and the result's `file` is `""`. For narration
  that is part of the file, render in Node, or register a provider whose `file`
  is a URL the browser can play (`play()` plays `scene.sounds` with `Audio`).
- **The duration is an estimate the first time.** Speech starts when
  `voiceover()` is called and its real length is only known when it ends, so
  `tracker.duration` and the bookmark times come from the word count
  (`timingSource` is `"proportional"`). When an utterance has finished, its
  measured length and, where the browser sent `boundary` events, its word
  timings are kept for the page: the next `voiceover()` of the same text and
  settings (a looped `play()`, a replay) starts with them, and bookmarks are
  then word-exact. `clearWebSpeechMeasurements()` forgets them.
- **Boundary events are not universal.** Some voices (most network voices) send
  none; bookmarks then stay proportional.

`webSpeechProvider.synthesize(text, options)` can be used on its own. It
resolves, as soon as the utterance is queued, to a `WebSpeechResult`: a
`TTSResult` (`file: ""`, `durationSeconds`, `wordBoundaries` when measured
before) plus `live: true`, `durationSource` (`"estimated"` or `"measured"`),
`cancel()`, and `finished`, a promise of `{ durationSeconds, wordBoundaries,
boundarySource, completed }` that settles when the utterance ends, is cancelled
or fails. With no boundary events, `wordBoundaries` there is
`proportionalWordBoundaries(text, durationSeconds)`: the words spread by
character position.
