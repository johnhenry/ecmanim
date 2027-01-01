// Every js and ts block in skills/*/SKILL.md runs here against the sources (#176), so a skill cannot show code that
// does not work any more. Most blocks are fragments: `this` and `scene` are an empty scene, every export of the
// package is there without an import, and SETUP has what else a block needs. An import that the block has is real.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mapSpecifiers } from "./_docs_runnable.ts";
import * as everything from "../src/node.ts";
import { loadVectorFont } from "../src/node.ts";

interface Setup {
  /** Code before the block. */
  before?: string;
  /** Code after it, such as an assertion. */
  after?: string;
  /** Words in the block to replace: what would be slow, or need a program or a service. */
  use?: Record<string, string>;
  /** Why it cannot run. */
  skip?: string;
}
const LOW = { '"high"': '"low"' };
const silent = { '"system"': '"silent"' };
const tiny = `class MyScene extends Scene { async construct() { this.add(new Square()); await this.wait(0.2); } }`;
const nodes = `const data = [{ name: "a", value: 3 }, { name: "b", value: 5 }], width = 6, height = 4, marginLeft = 0, marginRight = 0, marginTop = 0, marginBottom = 0;`;
const player = `const player = new Player({ quality: "low", fps: 4 });
await player.record(async (s) => { s.nextSection("intro"); await s.wait(0.5); s.nextSection("proof"); for (let i = 0; i < 4; i++) await s.wait(0.5); }); const frame = 1;`;

/** By a piece of text that only this block of the skill has. */
const SETUP: Array<[skill: string, text: string, setup: Setup]> = [
  ["ecmanim-authoring-pipeline", "toPlanIR(MyScene", { before: tiny, after: `assert.ok(plan.estimatedFrames > 0);` }],
  ["ecmanim-authoring-pipeline", "runQualityGates(ctx)", { before: `const ctx = { fps: 30, width: 640, height: 360, durationSeconds: 1, segments: [{ kind: "play", startFrame: 0, endFrame: 30 }] };`, after: `assert.equal(report.ok, true);` }],
  ["ecmanim-authoring-pipeline", "How caching works", { use: { ...LOW, ...silent } }],
  ["ecmanim-captions-audio", "karaoke: true", { before: `const captions = [{ text: "one", startMs: 0, endMs: 500, timestampMs: null, confidence: null }];` }],
  ["ecmanim-captions-audio", `getAudioData("music.mp3"`, { before: `tone("music.mp3"); const makeBars = (spec) => new VGroup(...Array.from(spec, (v) => new Rectangle({ width: 0.1, height: 0.1 + v })));`, after: `await this.wait(0.5);` }],
  ["ecmanim-dataviz", "scaleBand(groupSort", { before: `${nodes} const d = data[0], pixelY = 1;`, after: `assert.ok(x(d.name) >= 0 && x.bandwidth() > 0 && y(5) < y(0));` }],
  ["ecmanim-dataviz", "arcShape({", { before: `const data = [{ a: 1, b: 2 }, { a: 2, b: 1 }];`, use: { "pieGen()(data)": "pieGen()([1, 2])" } }],
  ["ecmanim-dataviz", "hierarchy(flareJson)", { before: `const width = 6, height = 4, flareJson = { children: [{ value: 1 }, { value: 2 }] };`, after: `assert.ok(root.leaves()[0].x1 > 0);` }],
  ["ecmanim-dataviz", "forceSimulation(nodes", { before: `const nodes = [{ id: "a" }, { id: "b" }], links = [{ source: "a", target: "b" }], stepsThisFrame = 2;`, after: `assert.ok(Number.isFinite(nodes[0].x));` }],
  ["ecmanim-dataviz", "dataJoin([], frame0", { before: `const frames = [[{ name: "a", v: 1 }], [{ name: "b", v: 2 }]], frame0 = frames[0], make = () => new Square(), update = (m, d) => m.animate.moveTo([d.v, 0, 0]);` }],
  ["ecmanim-dataviz", "new PieChart(values", { before: `const values = [1, 2, 3], v = 40, closes = [1, 2, 3, 2, 3, 4], ohlcPoints = closes.map((c) => ({ open: c, high: c + 1, low: c - 1, close: c + 0.5 }));` }],
  ["ecmanim-dataviz", "samplePath(glyph", { before: `const glyph = new Circle(), n = 8, period = 2;`, after: `await scene.wait(0.5);` }],
  ["ecmanim-dataviz", "nn.forwardPass(input", { before: `const input = [0.1, 0.5, 0.2, 0.9], argmax = 1;` }],
  ["ecmanim-dataviz", "new CellularAutomaton", { before: `let acc = 0;`, after: `await scene.wait(0.5);` }],
  ["ecmanim-dataviz", "code.edit(0.8)", { before: `let code = new Code("const x = 1;\\nconst y = 2;\\nconst z = 3;\\n"); const { edit, lines } = codeTools;` }],
  ["ecmanim-interchange", "sceneToOtioString(scene", { before: `await scene.wait(1);`, after: `assert.ok(readFileSync("out.otio", "utf8").includes("out.mp4"));` }],
  ["ecmanim-interchange", "loadLottie(lottieJson", { before: `const lottieJson = vmobjectToLottieJSON(new Circle(), { width: 512, height: 512, fps: 30, name: "Circle 1" });` }],
  ["ecmanim-interchange", "vmobjectToLottieJSON(shape", { before: `const shape = new Circle(), existingLottieJson = [{ ty: "gr", it: [{ ty: "el", p: { k: [0, 0] }, s: { k: [10, 10] } }, { ty: "fl", c: { k: [1, 0, 0, 1] }, o: { k: 100 } }] }];` }],
  ["ecmanim-interchange", `text: "@channel"`, { before: tiny, use: { "watermark: { text": `output: "marked.mp4", quality: "low", watermark: { text` } }],
  ["ecmanim-interchange", `applyWatermark("v.mp4"`, { before: `${tiny}\nawait render(MyScene, { output: "v.mp4", quality: "low" });` }],
  ["ecmanim-physics", "physics(scene", { before: `const ball = new Circle(), spinner = new Square(); scene.add(ball, spinner);`, after: `await scene.wait(0.5); assert.ok(ball.getCenter()[1] < 0);` }],
  ["ecmanim-physics", "new BoidsFlock", { after: `await scene.wait(0.5);` }],
  ["ecmanim-practical-authoring", "estimateTextSize(myString", { before: `const myString = "hello", fontSize = 0.5;`, after: `assert.ok(width > 0 && height > 0);` }],
  ["ecmanim-practical-authoring", "t.getWidth()", { before: `const myString = "hello", fontSize = 0.5, color = "#ffffff", y = 1;`, after: `assert.ok(width > 0);` }],
  ["ecmanim-practical-authoring", `from "./layout.ts"`, { use: { '"./layout.ts"': JSON.stringify(pathToFileURL(resolve(import.meta.dirname, "../skills/ecmanim-practical-authoring/assets/layout.ts")).href) } }],
  ["ecmanim-presentation", `circle.matchId = "hero"`, { before: `const circle = new Circle(), bigCircle = new Circle({ radius: 2 }), stateA = new VGroup(circle), stateB = new VGroup(bigCircle); scene.add(stateA);` }],
  ["ecmanim-presentation", `"slide-2"`, { before: `const oldTitle = new Square(), newTitle = new Square(), newBody = new Circle(); scene.add(oldTitle);` }],
  ["ecmanim-presentation", "player.presenterMode", { before: player }],
  ["ecmanim-presentation", "player.stepContaining", { before: player }],
  ["ecmanim-presentation", "bindPlayerToScroll(player", { skip: "needs a browser" }],
  ["ecmanim-presentation", "flipGetState(", { before: `const card1 = new Square(), card2 = new Square(), card3 = new Square(); scene.add(card1, card2, card3);`, use: { "// ...make": `card1.moveTo([1, 0, 0]); // ...make` } }],
  ["ecmanim-presentation", "deckFromMarkdown(markdownSource", { before: `const markdownSource = "# One\\n\\n- a\\n\\n---\\n\\n# Two\\n";`, use: { '"deck.mp4"': '"deck.mp4", quality: "low"' } }],
  ["ecmanim-render-cli", "perceptionRadius", { before: `const mob = new Square(), fn = () => {}, perceptionRadius = 1, damping = 2;` }],
  ["ecmanim-studio", "startStudio({", { use: { '"scenes/demo.js"': '"demo.js"', '["scenes"]': '["."]' } }],
  ["ecmanim-subtitles", `loadASS(readFileSync`, { before: `writeFileSync("movie.ass", ASS);` }],
  ["ecmanim-subtitles", "wordCaptionTrackToAss(track", { before: `const track = new WordCaptionTrack(createTikTokStyleCaptions({ captions: [{ text: "one", startMs: 0, endMs: 300 }, { text: " two", startMs: 300, endMs: 600 }], combineTokensWithinMilliseconds: 800 }).pages);` }],
  ["ecmanim-timeline", "new Timeline(", { before: `const circle = new Circle(), square = new Square(), label = new Dot();` }],
  ["ecmanim-timeline", "wiggle(0.3", { before: `const mob = new Dot(), easeFn = (t) => t * t, f = (x) => x + 1, g = (x) => x * 2, h = (x) => x - 3; scene.add(mob);`, after: `await scene.wait(0.5); assert.equal(pipeline(1), 1);` }],
  ["ecmanim-timeline", "orderByStaggerGrid(tiles", { before: `const tiles = Array.from({ length: 25 }, () => new Dot());` }],
  ["ecmanim-timeline", "greeting.words()", { before: `const greeting = new Text("Hello you"), paragraph = new Text("a b\\nc");`, after: `assert.deepEqual([words.length, lines.length], [2, 2]);` }],
  ["ecmanim-timeline", "new VectorDecimalNumber", { before: `const counter = new VGroup(), tracker = new ValueTracker(3); scene.add(counter);`, after: `await scene.wait(0.5); assert.equal(n.getValue(), 3);` }],
  ["ecmanim-timeline", `style: "3b1b-dark"`, { before: tiny, use: { ...LOW,  'style: "3b1b-dark"': 'output: "styled.mp4", style: "3b1b-dark"'  } }],
  ["ecmanim-timeline", "renderStill(MyScene", { before: tiny }],
  ["ecmanim-timeline", "registerComposition(", { before: `class IntroScene extends Scene {}`, after: `assert.equal(compositionsToJSON().find((c) => c.name === "intro").width, 1920);` }],
  ["ecmanim-voiceover", "class Narrated", { before: `const circle = new Circle(), square = new Square();`, use: { ...LOW, ...silent } }],
  ["ecmanim-voiceover", `name: "piper"`, { before: `const hasPiperBinary = () => true, audioDurationSeconds = async () => 0.5, cb = async () => { await this.wait(0.2); }, runPiper = async () => { tone("piper.wav"); return "piper.wav"; };` }],
  ["ecmanim", "class Demo", { use: LOW }],
];

const ASS = `[Script Info]
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, Alignment
Style: Default,Arial,48,&H00FFFFFF,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Hello
`;

/** Half a second of a tone, as a WAV file. */
function tone(file: string): void {
  const n = 22050, data = Buffer.alloc(44 + n * 2);
  data.write("RIFF", 0); data.writeUInt32LE(36 + n * 2, 4); data.write("WAVEfmt ", 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(44100, 24); data.writeUInt32LE(88200, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write("data", 36); data.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(8000 * Math.sin(i / 16)), 44 + i * 2);
  writeFileSync(file, data);
}

const SKILLS = resolve(import.meta.dirname, "../skills"), home = process.cwd(), dir = mkdtempSync(join(tmpdir(), "ecmanim-skills-"));
process.chdir(dir);
writeFileSync("demo.js", "");
after(() => { process.chdir(home); rmSync(dir, { recursive: true, force: true }); });

const shared: Record<string, unknown> = { ...everything, assert, tone, ASS, readFileSync, writeFileSync,
  codeTools: { edit: (everything as any).edit, lines: (everything as any).lines } };
(globalThis as any).__skills = shared;
await loadVectorFont();

/** The block as a module: its imports, then the rest in a function with the scene as `this`. */
function program(code: string, setup: Setup): string {
  for (const [from, to] of Object.entries(setup.use ?? {})) { assert.ok(code.includes(from), `the block has no ${from}`); code = code.replaceAll(from, to); }
  code = code.replace(/\b(render\(\w+, \{|renderOptions: \{)/g, "$1 verbose: false,"); // no output of ffmpeg in the log of the tests
  const imports = code.match(/^import\b[^;]*;/gm) ?? [];
  const body = `${setup.before ?? ""}\n${code.replace(/^import\b[^;]*;.*$/gm, "").replace(/^export /gm, "")}\n${setup.after ?? ""}`;
  const imported = new Set(imports.join(" ").match(/[\w$]+/g)), own = new Set([...body.matchAll(/\b(?:class|function|const|let|interface)\s+([\w$]+)/g)].map((m) => m[1]));
  const names = [...new Set(body.match(/[A-Za-z_$][\w$]*/g))].filter((n) => Object.hasOwn(shared, n) && !imported.has(n) && !own.has(n));
  return `${mapSpecifiers(imports.join("\n"))}
export default async function (this: any, scene: any, __all: any) {
  const { ${names.map((n) => `${n}: __${n}`).join(", ")} } = __all;
  ${names.map((n) => `let ${n} = __${n};`).join(" ")}
  {
${body}
  }
}`;
}

const used = new Set<Setup>();
let count = 0;
for (const skill of readdirSync(SKILLS).sort()) {
  let text: string;
  try { text = readFileSync(join(SKILLS, skill, "SKILL.md"), "utf8").replaceAll("\r\n", "\n"); } catch { continue; }
  for (const m of text.matchAll(/^```(?:js|ts)\n([\s\S]*?)^```/gm)) {
    const line = text.slice(0, m.index).split("\n").length, mine = SETUP.filter(([s, t]) => s === skill && m[1].includes(t)), setup = mine[0]?.[2] ?? {};
    mine.forEach(([, , s]) => used.add(s));
    const file = join(dir, `block${count++}.ts`);
    test(`skills/${skill}/SKILL.md, line ${line}`, { skip: setup.skip }, async () => {
      assert.ok(mine.length <= 1, "two entries of SETUP are for this block");
      writeFileSync(file, program(m[1], setup));
      const scene = new everything.Scene({ fps: 4 });
      await (await import(pathToFileURL(file).href)).default.call(scene, scene, shared);
    });
  }
}
test("every entry of SETUP belongs to a block", () => {
  assert.ok(count > 50, `${count} blocks`);
  assert.deepEqual(SETUP.filter(([, , s]) => !used.has(s)).map(([skill, text]) => `${skill}: ${text}`), []);
});
