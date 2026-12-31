// #146: the seed. With one, the random numbers of a scene are the same each time it is built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Dot, RandomColorGenerator, Scene, VGroup, random, randomBrightColor, randomColor } from "../src/index.ts";
import { loadConfigFile, resetConfig, withConfig } from "../src/_config.ts";
import { runConstruct } from "../src/scene/orchestrate.ts";
import { renderParallel } from "../src/node-parallel.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url)), SRC = new URL("../src/node.ts", import.meta.url).href;
const dirs: string[] = [];
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), "ecm-seed-")); dirs.push(d); return d; };
test.after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Everything that draws random numbers. */
const draw = (): unknown[] => [
  random(), randomColor().toHex(), randomBrightColor().toHex(), new RandomColorGenerator().next().toHex(),
  (() => { const dots = Array.from({ length: 9 }, () => new Dot()), g = new VGroup(...dots); g.shuffle(); return g.submobjects.map((m) => dots.indexOf(m as any)); })(),
];
class Draws extends Scene {
  field = draw();
  inside: unknown[] = [];
  async construct(): Promise<void> { this.inside = draw(); await this.wait(0.1); this.inside.push(random()); }
}
const built = async (config: object = {}): Promise<unknown[]> => { const s = new Draws(config); await runConstruct(s, s); return [s.field, s.inside]; };

test("the same seed draws the same, another one or none does not", async () => {
  const seven = await built({ seed: 7 });
  assert.deepEqual(await built({ seed: 7 }), seven);
  for (const other of [{ seed: 8 }, { seed: 0 }, {}]) assert.notDeepEqual(await built(other), seven);
  assert.notDeepEqual(await built(), await built());
  const again = new Draws({ seed: 7 });
  await again.render();
  await again.render();
  assert.deepEqual(again.inside, seven[1], "the second run of one scene starts again");
});

test("scenes that are built at the same time do not take each other's numbers", async () => {
  const [seven, eight] = [await built({ seed: 7 }), await built({ seed: 8 })];
  assert.deepEqual(await Promise.all([built({ seed: 7 }), built(), built({ seed: 8 }), built({ seed: 7 })]).then((all) => [all[0], all[2], all[3]]), [seven, eight, seven]);
});

test("a function as a scene, and a seed from the config; the scene's own wins", async () => {
  const run = async (config = {}) => { let out: unknown; const s = new Scene(config); await runConstruct(async () => { out = draw(); }, s); return [out, s.randomSeed]; };
  const [seven] = await run({ seed: 7 });
  assert.deepEqual(await withConfig({ seed: 7 }, () => run()), [seven, 7]);
  assert.deepEqual(await withConfig({ seed: 8 }, () => run({ seed: 7 })), [seven, 7]);
  assert.equal((await run())[1], null);
});

test("a generator with a seed of its own does not follow the scene's", async () => {
  const pick = () => { const g = new RandomColorGenerator({ seed: 3 }); return [g.next().toHex(), g.next().toHex()]; };
  let inside: unknown;
  await runConstruct(async () => { inside = pick(); }, new Scene({ seed: 7 }));
  assert.deepEqual(inside, pick());
});

test("the numbers are from 0 up to 1 and spread", async () => {
  await runConstruct(async () => {
    const all = Array.from({ length: 10000 }, random);
    assert.ok(all.every((x) => x >= 0 && x < 1));
    assert.ok(Math.abs(all.reduce((a, b) => a + b) / all.length - 0.5) < 0.02);
  }, new Scene({ seed: -1 }));
});

test("a seed that is no whole number is an error", async () => {
  for (const seed of [1.5, NaN, "7", 2 ** 60] as any[]) assert.throws(() => new Scene({ seed }), /Scene: seed must be a whole number/);
  await withConfig({ seed: "many" }, async () => { assert.throws(() => new Scene(), /config: seed must be a whole number, got "many"/); });
});

test("seed in a manim.cfg", async () => {
  const cfg = join(temp(), "manim.cfg");
  writeFileSync(cfg, "[CLI]\nseed = 12\n");
  try { assert.equal((await loadConfigFile(cfg)).seed, 12); } finally { resetConfig(); }
});

const SCENE = `import { Scene, Square, random, randomColor } from ${JSON.stringify(SRC)};
const atLoad = randomColor();
export class A extends Scene {
  async construct() {
    for (let i = 0; i < 4; i++) {
      const s = new Square({ sideLength: 3, color: randomColor(), fillOpacity: 1 }).shift([random() * 4 - 2, 0, 0]);
      this.add(s, new Square({ color: atLoad, fillOpacity: 1 }));
      await this.play(s.animate.shift([random(), 0, 0]), { runTime: 0.3 });
      this.remove(s);
    }
  }
}`;
const pictures = (dir: string): string => {
  const hash = createHash("sha256");
  for (const f of readdirSync(dir).sort()) hash.update(readFileSync(join(dir, f)));
  return hash.digest("hex");
};

test("--seed: two renders draw the same frames, also colours chosen while the file is loaded", () => {
  const cwd = temp(), run = (...more: string[]) => spawnSync(process.execPath, [CLI, "render", "scene.mjs", "-f", "png", "-r", "160x90", "--fps", "10", ...more], { cwd, encoding: "utf8" });
  writeFileSync(join(cwd, "scene.mjs"), SCENE);
  const frames = (name: string, ...more: string[]): string => {
    const r = run("--media_dir", name, ...more);
    assert.equal(r.status, 0, r.stderr);
    const dir = readdirSync(join(cwd, name), { withFileTypes: true }).find((d) => d.isDirectory() && d.name !== "partial")!;
    return pictures(join(cwd, name, dir.name));
  };
  const seven = frames("a", "--seed", "7");
  assert.equal(frames("b", "--seed", "7"), seven);
  assert.notEqual(frames("c", "--seed", "8"), seven);
  assert.equal(frames("e", "--seed=7"), seven);
  assert.equal(frames("n", "--seed", "-3"), frames("m", "--seed=-3"));
  for (const bad of ["many", "1.5"]) {
    const r = run("--seed", bad);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^render: --seed needs a whole number\n$/);
  }
  writeFileSync(join(cwd, "c.json"), '{ "seed": "many" }');
  assert.equal(run("-c", "c.json").stderr, 'render: config: seed must be a whole number, got "many"\n');
});

test("in several workers the segments are those of one render", async (t) => {
  if (spawnSync("ffmpeg", ["-version"]).error) return t.skip("no ffmpeg");
  const cwd = temp(), file = join(cwd, "scene.mjs");
  writeFileSync(file, SCENE);
  await withConfig({ seed: 7 }, async () => {
    const options = { quality: "low", pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false } as any, md5 = (path: string) =>
      spawnSync("ffmpeg", ["-v", "error", "-i", path, "-f", "framemd5", "-"], { encoding: "utf8" }).stdout;
    const many = await renderParallel(file, "A", { ...options, outPath: join(cwd, "p", "a.mp4"), workers: 2 });
    assert.ok(many.workers > 1, "it did run in several workers");
    const one = spawnSync(process.execPath, [CLI, "render", "scene.mjs", "--seed", "7", "-r", "160x90", "--fps", "10", "-o", join(cwd, "q", "a.mp4")], { cwd, encoding: "utf8" });
    assert.equal(one.status, 0, one.stderr);
    assert.equal(md5(many.outPath), md5(join(cwd, "q", "a.mp4")));
  });
});
