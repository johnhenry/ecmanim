// say(): parts of a script in brackets drive the animations; captions from speech (#174).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSpans, say, voiceover } from "../src/voiceover/voiceover.ts";
import { browserSay } from "../src/voiceover/web-speech.ts";
import { registerTTSProvider, resolveTTSProvider } from "../src/voiceover/providers.ts";
import type { WordBoundary } from "../src/voiceover/providers.ts";
import { Create, FadeIn, LaggedStart, Scene, Square, serializeSrt } from "../src/index.ts";

const spoken: string[] = [];
let words: WordBoundary[] | undefined, seconds = 5;
registerTTSProvider({ name: "174", available: () => true, async synthesize(text: string) { spoken.push(text); return { file: "", durationSeconds: seconds, wordBoundaries: words }; } });
const say174 = { provider: "174" };
const each = (text: string, ms = 500, gap = 100): WordBoundary[] => text.split(" ").map((word, i) => ({ word, startMs: i * ms, endMs: (i + 1) * ms - gap }));
const near = (a: number, b: number, what?: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${what ?? ""} ${a} ~ ${b}`);

/** A scene, and for each square the first and last time at which it changed. */
function watched(...squares: Square[]): { scene: Scene; seen: Map<Square, number[]> } {
  const scene = new Scene({ fps: 10 }), seen = new Map<Square, number[]>();
  const last = new Map<Square, string>();
  scene.frameHandler = async () => {
    for (const s of squares) {
      const now = scene.mobjects.includes(s) ? JSON.stringify([s.points, s.opacity, s.fillOpacity, s.strokeOpacity, s.strokeStart, s.strokeEnd]) : "";
      if (now !== (last.get(s) ?? "")) seen.set(s, [seen.get(s)?.[0] ?? scene.time, scene.time]);
      last.set(s, now);
    }
  };
  return { scene, seen };
}

test("parseSpans: text and spans, without bookmark tags", () => {
  assert.deepEqual(parseSpans("[This side] is a, [this one] b"), { text: "This side is a, this one b", spans: [{ start: 0, end: 9 }, { start: 16, end: 24 }] });
  const tagged = parseSpans("  <bookmark mark='x[1]'/>One ".replace("[1]", "") + "[two <bookmark mark='y'/>three] ");
  assert.deepEqual(tagged.spans, [{ start: 4, end: 13 }]);
  assert.equal("One two three".slice(4, 13), "two three");
  assert.deepEqual(parseSpans("a\\[0\\] is [x]"), { text: "a[0] is x", spans: [{ start: 8, end: 9 }] });
  for (const [bad, why] of [["a [b", /a \[ without a \]/], ["a b]", /a \] without a \[/], ["[a [b]]", /inside a bracket/], ["a [ ] b", /empty brackets/]] as const) assert.throws(() => parseSpans(bad), why);
});

test("each animation begins with its part, and lasts at least as long", async () => {
  words = each("This side is a this one is b"); seconds = 4.5;
  const a = new Square(), b = new Square(), { scene, seen } = watched(a, b);
  scene.time = 0;
  const t = await say(scene, "[This side] is a, [this one] is b.", [new Create(a, { runTime: 0.2 }), new Create(b, { runTime: 2 })], say174);
  assert.equal(spoken.at(-1), "This side is a, this one is b.");
  assert.deepEqual([t.timeOfCharRange(0, 9), t.timeOfCharRange(16, 24)], [{ start: 0, end: 0.9 }, { start: 2, end: 2.9 }]);
  near(seen.get(a)![1], 0.9, "a ends with its words");
  assert.ok(seen.get(b)![0] >= 2 - 1e-6 && seen.get(b)![0] <= 2.11, `b begins at ${seen.get(b)![0]}`);
  near(seen.get(b)![1], 4, "b has its own two seconds");
  near(scene.time, 4.5, "the scene waits for the end of the speech");
});

test("later in a scene, estimated times, groups and .animate", async () => {
  words = undefined; seconds = 2;
  const a = new Square(), b = new Square(), { scene, seen } = watched(a, b);
  await scene.wait(1);
  await say(scene, "0123456789 [abcdefgh]", [new LaggedStart([new FadeIn(a), new FadeIn(b)])], say174);
  near(Math.round(seen.get(a)![0] * 10) / 10, 2.2, "19/20 letters");
  const end = 1 + 22 / 19 + 1.05; // after 11 of 19 letters, two animations of 1 s, the second 0.05 later
  near(scene.time, end, "the run time of the group is longer than its part");
  await say(scene, "[move]", [(a as any).animate.shift([1, 0, 0])], say174);
  near(a.getCenter()[0], 1);
  near(scene.time, end + 2);
});

test("without brackets the animations run during all of it; the numbers must fit", async () => {
  words = undefined; seconds = 2;
  const a = new Square(), { scene, seen } = watched(a);
  await say(scene, "Hello there", new Create(a), say174);
  near(seen.get(a)![1], 2);
  await assert.rejects(say(scene, "[a] b [c]", [new Create(a)], say174), /2 parts in brackets, but 1 animations/);
  await assert.rejects(say(scene, "[a]", [a], say174), /animation 1 is not an animation/);
  await say(scene, "Only words", [], say174);
  near(scene.time, 4);
});

test("timeOfCharRange with respelled words, and a word without an end", async () => {
  words = [{ word: "It", startMs: 0, endMs: 200 }, { word: "costs", startMs: 300 } as any, { word: "three", startMs: 700, endMs: 900 }, { word: "euros", startMs: 1000, endMs: 1400 }]; seconds = 1.5;
  await voiceover(new Scene({ fps: 10 }), "It costs 3 euros!", (t) => {
    assert.deepEqual(t.timeOfCharRange(3, 8), { start: 0.3, end: 0.7 });
    assert.deepEqual(t.timeOfCharRange(11, 17), { start: 1, end: 1.4 });
    assert.deepEqual(t.timeOfCharRange(0, 17), { start: 0, end: 1.4 });
    assert.throws(() => t.timeOfCharRange(3, 99), /are not a part of the text, which has 17/);
  }, say174);
});

test("captions: lines with times, in the .srt file", async () => {
  words = each("One two three. Four five six seven eight nine ten"); seconds = 5;
  const scene = new Scene({ fps: 10 });
  await scene.wait(1);
  const t = await voiceover(scene, "One two three. Four five six seven eight nine ten", () => {}, { ...say174, subcaptions: 25 });
  const lines = t.captions({ maxLength: 25 });
  assert.deepEqual(lines.map((c) => [c.text, c.startMs, c.endMs]), [["One two three.", 1000, 2400], ["Four five six seven eight", 2500, 4900], ["nine ten", 5000, 5900]]);
  assert.deepEqual(scene.subcaptions.map((c: any) => [c.text, Math.round(c.startMs), Math.round(c.endMs)]), lines.map((c) => [c.text, c.startMs, c.endMs]));
  assert.match(serializeSrt(lines), /^1\n00:00:01,000 --> 00:00:02,400\nOne two three\.\n/);
  words = undefined;
  const quiet = new Scene({ fps: 10 });
  await voiceover(quiet, "Hello", () => {}, say174);
  assert.equal(quiet.subcaptions.length, 0, "voiceover() writes none unless it is asked to");
  await say(quiet, "Hello", [], say174);
  assert.equal(quiet.subcaptions.length, 1);
  await say(quiet, "Hello", [], { ...say174, subcaptions: false });
  assert.equal(quiet.subcaptions.length, 1);
  const long = await voiceover(quiet, "日本語の文章です。とても長いです\u{1F600}\u{1F600}", () => {}, say174);
  const cut = long.captions({ maxLength: 10 }).map((c) => c.text);
  assert.equal(cut.join(""), long.text);
  assert.equal(cut[0], "日本語の文章です。");
  assert.ok(cut.every((c) => c.isWellFormed()));
});

test("the browser form takes its own voiceover()", async () => {
  words = undefined; seconds = 1;
  const scene = new Scene({ fps: 10 }), a = new Square();
  await browserSay(scene, "[Go]", [new Create(a)], say174);
  near(scene.time, 1);
  assert.equal(scene.subcaptions.length, 1);
});

test("parts without a space, a script over several lines, an unknown provider, and an error in the scene", async () => {
  assert.deepEqual(parseSpans("[One][Two], [Three] [Four]"), { text: "One Two, Three Four", spans: [{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 9, end: 14 }, { start: 15, end: 19 }] });
  words = undefined; seconds = 1;
  const scene = new Scene({ fps: 10 });
  await voiceover(scene, "One line\n      and another", () => {}, { ...say174, subcaptions: true });
  assert.deepEqual(scene.subcaptions.map((c) => c.text), ["One line and another"]);

  const warn = console.warn, seen: string[] = [];
  console.warn = (...a: any[]) => { seen.push(a.join(" ")); };
  try { for (let i = 0; i < 2; i++) await resolveTTSProvider("sytem"); } finally { console.warn = warn; }
  assert.equal(seen.length, 1);
  assert.match(seen[0], /no provider "sytem".*Known: .*system.*174/);

  registerTTSProvider({ name: "174 file", available: () => true, async synthesize() { return { file: "data:audio/wav;base64,", durationSeconds: 1 }; } });
  scene.addSound("before.wav");
  await assert.rejects(voiceover(scene, "Not to the end", () => { scene.addSound("mine.wav"); throw new Error("mine"); }, { provider: "174 file", subcaptions: true }), /mine/);
  assert.deepEqual([scene.subcaptions.length, scene.sounds.map((s) => s.file)], [1, ["before.wav", "mine.wav"]]);
});
