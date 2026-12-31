// The timeline JSON Schema: the standalone package (packages/timeline-schema)
// and ecmanim's bundled copy must agree, every document ecmanim writes must
// validate, and render({ timeline }) must not change the rendered frames.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Scene } from "../src/scene/Scene.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { FadeIn, Create } from "../src/animation/Animation.ts";
import { render } from "../src/node.ts";
import { TimelineRecorder, TIMELINE_SCHEMA_VERSION } from "../src/timeline/recorder.ts";
import { validateTimeline, timelineVersionSatisfies, assertValidTimeline } from "../src/timeline/validate.ts";
import { TIMELINE_JSON_SCHEMA } from "../src/timeline/schema.generated.ts";
import * as pkg from "../packages/timeline-schema/index.mjs";

const PKG_DIR = new URL("../packages/timeline-schema/", import.meta.url);
const OPTS = { quality: "low" as const, fps: 10, pixelWidth: 160, pixelHeight: 90, verbose: false };

class Beats extends Scene {
  constructor(config: any = {}) {
    super({ ...config, markers: { beats: [0.5, 1, 1.5, 2], sections: [{ name: "intro", t: 0 }] } });
  }
  async construct() {
    const box = new Square({ sideLength: 1.5, color: "#58C4DD", fillOpacity: 0.5 });
    box.name = "box";
    const ring = new Circle({ radius: 0.6, color: "#FC6255" });
    await this.play(new FadeIn(box), { at: "beat:1", runTime: 0.5 });
    await this.play(new Create(ring), box.animate.shift([2, 0, 0]), { at: "beat:3" });
    this.functionTrack(ring, "y", (t) => Math.sin(t * 2) * 0.5, { ref: { module: "./beats.ts", export: "bob" } });
    await this.wait(0.5);
  }
}

const minimal = () => ({ schemaVersion: "0.1.0", fps: 30, duration: 0, markers: [], layers: [] });

const fullDoc = () => ({
  schemaVersion: "0.1.0",
  generator: { name: "test", version: "1" },
  fps: 24,
  duration: 4,
  frameCount: 96,
  firstFrameTime: 1 / 24,
  size: { width: 1920, height: 1080 },
  frame: { width: 14.222222, height: 8 },
  markers: [{ id: "beat:1", t: 0.5 }, { id: "section:chorus", t: 2, label: "Chorus" }],
  segments: [{ index: 0, kind: "play", start: 0.5, end: 1.5, animations: ["FadeIn"], at: "beat:1" }],
  layers: [
    {
      id: "sky",
      type: "media",
      source: {
        uri: "assets/sky.mp4",
        hash: "sha256:" + "a".repeat(64),
        kind: "video",
        in: 0, out: 3, rate: 1, loop: false,
        start: { marker: "beat:1", offset: 0.25 },
        provenance: { generator: "video-api", model: "m", prompt: "a sky", seed: 7, licence: "owned" },
      },
      timeRange: ["beat:1", "section:chorus"],
      tracks: { opacity: { kind: "keyframes", keys: [{ t: 0.5, v: 0 }, { t: 1, v: 1, ease: "smooth" }] } },
      blend: "screen",
      mask: null,
    },
    {
      id: "title",
      type: "ecmanim",
      class: "Text",
      timeRange: [0, 4],
      tracks: {
        position: { kind: "keyframes", keys: [{ t: 0, v: [0, 0, 0], easeOut: "hold" }, { t: 2, v: [1, 0, 0] }] },
        fillColor: { kind: "keyframes", keys: [{ t: 0, v: "#ffffff" }] },
        y: { kind: "function", ref: { module: "./a.ts", export: "f" }, sampleRate: 24, keys: [{ t: 0, v: 0 }] },
      },
      mask: { layer: "sky", mode: "luma" },
      "x-note": "extensions are allowed with an x- prefix",
    },
  ],
});

// Each mutates a valid document into an invalid one.
const INVALID: Array<[string, (d: any) => void]> = [
  ["missing fps", (d) => { delete d.fps; }],
  ["zero fps", (d) => { d.fps = 0; }],
  ["future minor version", (d) => { d.schemaVersion = "0.2.0"; }],
  ["bad marker id", (d) => { d.markers[0].id = "Beat 1"; }],
  ["negative marker time", (d) => { d.markers[0].t = -1; }],
  ["duplicate marker", (d) => { d.markers.push({ id: "beat:1", t: 3 }); }],
  ["unknown top-level key", (d) => { d.extra = 1; }],
  ["unknown layer key", (d) => { d.layers[0].colour = "red"; }],
  ["bad layer type", (d) => { d.layers[0].type = "Media"; }],
  ["timeRange too short", (d) => { d.layers[0].timeRange = [0]; }],
  ["timeRange too long", (d) => { d.layers[0].timeRange = [0, 1, 2]; }],
  ["unknown marker ref", (d) => { d.layers[0].timeRange = ["beat:9", 2]; }],
  ["unknown marker in source.start", (d) => { d.layers[0].source.start = "cue:nope"; }],
  ["bad hash", (d) => { d.layers[0].source.hash = "md5:abc"; }],
  ["bad source kind", (d) => { d.layers[0].source.kind = "gif"; }],
  ["source out before in", (d) => { d.layers[0].source.out = -0; d.layers[0].source.in = 2; }],
  ["keys out of order", (d) => { d.layers[0].tracks.opacity.keys.reverse(); }],
  ["empty keys", (d) => { d.layers[0].tracks.opacity.keys = []; }],
  ["key without v", (d) => { delete d.layers[0].tracks.opacity.keys[0].v; }],
  ["function track without sampleRate", (d) => { delete d.layers[1].tracks.y.sampleRate; }],
  ["unknown track kind", (d) => { d.layers[0].tracks.opacity.kind = "bezier"; }],
  ["bad blend", (d) => { d.layers[0].blend = "glow"; }],
  ["mask to unknown layer", (d) => { d.layers[1].mask.layer = "ghost"; }],
  ["duplicate layer id", (d) => { d.layers[1].id = "sky"; }],
  ["segment ends before start", (d) => { d.segments[0].end = 0; }],
  ["NaN-like value", (d) => { d.duration = "4"; }],
];

test("timeline schema: the bundled copy matches packages/timeline-schema", () => {
  const json = JSON.parse(readFileSync(new URL("timeline.schema.json", PKG_DIR), "utf8"));
  assert.deepEqual(TIMELINE_JSON_SCHEMA, json, "run `npm run timeline-schema:sync`");
  const pkgJson = JSON.parse(readFileSync(new URL("package.json", PKG_DIR), "utf8"));
  assert.equal(pkgJson.version, pkg.SCHEMA_VERSION);
  assert.equal(TIMELINE_SCHEMA_VERSION, pkg.SCHEMA_VERSION);
  assert.match(json.$id, /\/0\.1\//);
  assert.match(json.properties.schemaVersion.pattern, /0\\\.1/);
});

test("timeline schema: valid documents pass in both validators", () => {
  for (const doc of [minimal(), fullDoc()]) {
    assert.deepEqual(validateTimeline(doc), { valid: true, errors: [] });
    assert.deepEqual(pkg.validate(doc), { valid: true, errors: [] });
  }
});

test("timeline schema: invalid documents fail, with the same errors in both validators", () => {
  for (const [label, mutate] of INVALID) {
    const doc = fullDoc();
    mutate(doc);
    const ours = validateTimeline(doc);
    const theirs = pkg.validate(doc);
    assert.equal(ours.valid, false, `${label} should be invalid`);
    assert.ok(ours.errors.length > 0, label);
    assert.deepEqual(ours, theirs, `${label}: validators disagree`);
  }
  assert.equal(validateTimeline(null).valid, false);
  assert.equal(validateTimeline([]).valid, false);
  assert.throws(() => assertValidTimeline({}), /invalid timeline:[\s\S]*schemaVersion/);
});

test("timeline schema: version compatibility", () => {
  for (const [v, ok] of [["0.1.0", true], ["0.1.7", true], ["0.2.0", false], ["1.1.0", false], ["0.1", false], ["x", false]] as const) {
    assert.equal(timelineVersionSatisfies(v), ok, v);
    assert.equal(pkg.satisfies(v), ok, v);
  }
  assert.doesNotThrow(() => pkg.checkVersion({ schemaVersion: "0.1.2" }));
  assert.throws(() => pkg.checkVersion({ schemaVersion: "0.3.0" }), /not supported/);
});

test("timeline schema: documents the recorder builds validate", async () => {
  const scene = new Beats({ fps: 10 });
  const rec = new TimelineRecorder(scene);
  scene.frameHandler = async () => {};
  await scene.construct();
  const doc = rec.build({ generator: { name: "ecmanim" }, size: { width: 160, height: 90 } });
  const res = validateTimeline(doc);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(pkg.validate(JSON.parse(JSON.stringify(doc))).errors, []);
  assert.ok(doc.layers.some((l) => l.id === "box"));
  assert.ok(doc.layers.some((l) => l.tracks.y?.kind === "function"));
});

test("render({ timeline: true }) writes a valid timeline.json and leaves frames unchanged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-timeline-"));
  try {
    const plain = await render(Beats, { ...OPTS, format: "png-sequence", output: join(dir, "plain.mp4") });
    assert.equal(existsSync(join(dir, "plain.timeline.json")), false, "no timeline unless asked");
    assert.equal((plain as any).timeline, undefined);

    const withTl: any = await render(Beats, { ...OPTS, format: "png-sequence", output: join(dir, "tl.mp4"), timeline: true });
    assert.equal(withTl.timeline, join(dir, "tl.timeline.json"));
    const doc = JSON.parse(readFileSync(withTl.timeline, "utf8"));
    assert.deepEqual(validateTimeline(doc).errors, []);
    assert.equal(doc.schemaVersion, TIMELINE_SCHEMA_VERSION);
    assert.equal(doc.generator.name, "ecmanim");
    assert.match(doc.generator.version, /^\d+\.\d+\.\d+/);
    assert.deepEqual(doc.size, { width: 160, height: 90 });
    assert.equal(doc.frameCount, withTl.frames);
    assert.ok(doc.markers.some((m: any) => m.id === "beat:3"));

    const a = readdirSync(plain.output).sort();
    const b = readdirSync(withTl.output).sort();
    assert.deepEqual(a, b);
    for (const f of a) {
      assert.ok(readFileSync(join(plain.output, f)).equals(readFileSync(join(withTl.output, f))), `${f} differs`);
    }

    const custom: any = await render(Beats, { ...OPTS, saveLastFrame: true, output: join(dir, "still.png"), timeline: join(dir, "sub", "t.json") });
    assert.equal(custom.timeline, join(dir, "sub", "t.json"));
    assert.equal(validateTimeline(JSON.parse(readFileSync(custom.timeline, "utf8"))).valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("timeline-validate CLIs: exit 0 on valid, 1 on invalid", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-tlcli-"));
  try {
    const good = join(dir, "good.json");
    const bad = join(dir, "bad.json");
    writeFileSync(good, JSON.stringify(fullDoc()));
    const b = fullDoc() as any;
    b.layers[0].timeRange = ["beat:42", 1];
    writeFileSync(bad, JSON.stringify(b));

    const pkgCli = fileURLToPath(new URL("cli.mjs", PKG_DIR));
    let r = spawnSync(process.execPath, [pkgCli, good], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /valid/);
    r = spawnSync(process.execPath, [pkgCli, good, bad], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /beat:42/);
    r = spawnSync(process.execPath, [pkgCli], { encoding: "utf8" });
    assert.equal(r.status, 2);

    const binCli = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
    r = spawnSync(process.execPath, [binCli, "validate-timeline", good], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    r = spawnSync(process.execPath, [binCli, "validate-timeline", bad], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /unknown marker "beat:42"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
