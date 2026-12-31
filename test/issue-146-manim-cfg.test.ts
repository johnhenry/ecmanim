// #146, points 3, 6 and 7: output_file and background_opacity, the choice among several scenes, and manim.cfg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { config, renderConfig, resetConfig, loadConfigFile, withConfig } from "../src/_config.ts";
import { fillFromConfig, resolveRenderSettings } from "../src/core/render_settings.ts";
import { parseChoice } from "../src/core/scene_choice.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-146b-")));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let count = 0;
function folder(files: Record<string, string> = {}): string {
  const cwd = join(dir, String(++count));
  mkdirSync(cwd);
  writeFileSync(join(cwd, "scene.mjs"), `export default async (s) => { await s.wait(0.4); };`);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
  return cwd;
}
const run = (cwd: string, args: string[]) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd });
const two = `import { Scene } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
export class One extends Scene { async construct() { await this.wait(0.2); } }
export class Two extends Scene { async construct() { await this.wait(0.4); } }`;
const small = ["-r", "64x36", "--fps", "5"];

test("a manim.cfg of Manim CE", async () => {
  const cwd = folder({ "manim.cfg": `# my project
[CLI]
; a comment
quality = high_quality
frame_rate: 24
background_color = #112233
background_opacity = 0.5
media_dir = ./out
output_file =
save_sections = True
disable_caching = no
from_animation_number = 2
upto_animation_number = -1
verbosity = DEBUG
tex_template_file = a=b.tex

[ffmpeg]
format = gif
` });
  const warnings: string[] = [], warn = console.warn;
  console.warn = (m: string) => void warnings.push(m);
  try {
    await loadConfigFile(join(cwd, "manim.cfg"));
    const { quality, pixelWidth, fps, background, background_opacity, output_dir, output_file, save_sections, disable_caching, from_animation_number, format } = config;
    assert.deepEqual({ quality, pixelWidth, fps, background, background_opacity, output_dir, output_file, save_sections, disable_caching, from_animation_number, format }, {
      quality: "high", pixelWidth: 1920, fps: 24, background: "#112233", background_opacity: 0.5, output_dir: "./out", output_file: undefined, save_sections: true, disable_caching: false, from_animation_number: 2, format: "mp4",
    });
    assert.equal(renderConfig().upto_animation_number, undefined);
  } finally { console.warn = warn; resetConfig(); }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /manim\.cfg: not used: verbosity, tex_template_file$/);
});

test("a value of a manim.cfg that cannot be used is an error that names the key", async () => {
  const cwd = folder({ "manim.cfg": "[CLI]\ntransparent = maybe\n" });
  const r = run(cwd, ["render", "scene.mjs", "-c", "manim.cfg", ...small]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /config: transparent must be true or false, got "maybe"/);
});

test("output_file is what -o says; -o, --media_dir and -a win", () => {
  const cwd = folder({ "c.json": JSON.stringify({ output_file: "films/a.mp4" }), "two.mjs": two });
  const there = () => ["films/a.mp4", "b.mp4", "m/scene.mp4", "media/One.mp4", "media/Two.mp4"].filter((f) => existsSync(join(cwd, f)));
  for (const [args, file] of [[[], "films/a.mp4"], [["-o", "b.mp4"], "b.mp4"], [["--media_dir", "m"], "m/scene.mp4"]] as Array<[string[], string]>) {
    assert.equal(run(cwd, ["render", "scene.mjs", "-c", "c.json", ...small, ...args]).status, 0, file);
    assert.deepEqual(there(), [file]);
    rmSync(join(cwd, file));
  }
  assert.equal(run(cwd, ["render", "two.mjs", "-a", "-c", "c.json", ...small]).status, 0);
  assert.deepEqual(there(), ["media/One.mp4", "media/Two.mp4"]);
});

test("background_opacity: like transparent, with so much of the background", async () => {
  const background = async (options: any) => { const o = fillFromConfig(options); return [o.transparent, (await resolveRenderSettings(null, o)).background]; };
  await withConfig({ backgroundOpacity: 0.25, background: "#102030" }, async () => {
    assert.deepEqual(await background({}), [true, "rgba(16, 32, 48, 0.25)"]);
    assert.deepEqual(await background({ format: "mp4" }), [false, "#102030"]);
    assert.deepEqual(await background({ transparent: true }), [true, "rgba(16, 32, 48, 0)"]);
    assert.deepEqual(await background(fillFromConfig({})), [true, "rgba(16, 32, 48, 0.25)"]); // the command line fills twice
    assert.deepEqual(await background({ background: "#ffffff" }), [true, "#ffffff"]);
  });
  await withConfig({ background_opacity: 1 }, async () => assert.deepEqual(await background({}), [false, "#000000"]));
  await withConfig({ background_opacity: 2 }, async () => assert.throws(() => renderConfig().background_opacity, /background_opacity must be a number from 0 to 1, got 2/));
});

test("several scenes: the first one and a note when nobody can be asked", () => {
  const cwd = folder({ "two.mjs": two });
  const r = run(cwd, ["render", "two.mjs", ...small]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /two\.mjs has 2 scenes \(One, Two\); rendering One\./);
  assert.deepEqual(readdirSync(join(cwd, "media")).filter((f) => f.endsWith(".mp4")), ["One.mp4"]);
  assert.doesNotMatch(run(cwd, ["render", "two.mjs", "Two", ...small]).stderr, /scenes/);
  assert.doesNotMatch(run(cwd, ["render", "two.mjs", "-a", ...small]).stderr, /scenes/);
});

test("the answer to the question which scenes", () => {
  const names = ["One", "Two", "Three"];
  assert.deepEqual(parseChoice("2", names), ["Two"]);
  assert.deepEqual(parseChoice(" 3, One,3 ", names), ["Three", "One"]);
  assert.deepEqual(parseChoice("*", names), names);
  for (const none of ["", " , ", "0", "4", "1, Four", "one", "1.5"]) assert.deepEqual(parseChoice(none, names), [], none);
});

test("the command line: how clear the background is, and a note when -o is not used", () => {
  const cwd = folder({ "c.json": JSON.stringify({ background_opacity: 0.5, background: "#ffffff" }), "two.mjs": two });
  const alpha = (...args: string[]): number => {
    const r = run(cwd, ["render", "scene.mjs", "-c", "c.json", ...small, "-s", "-o", "a.png", ...args]);
    assert.equal(r.status, 0, r.stderr);
    const raw = spawnSync("ffmpeg", ["-v", "error", "-i", join(cwd, "a.png"), "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
    return raw.stdout[3];
  };
  assert.ok(Math.abs(alpha() - 128) <= 1);
  assert.equal(alpha("-t"), 0);
  const r = run(cwd, ["render", "two.mjs", "-a", "-o", "b.mp4", ...small]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /note: -o b\.mp4 is for one scene; the 2 scenes go to media/);
  assert.equal(existsSync(join(cwd, "b.mp4")), false);
});
