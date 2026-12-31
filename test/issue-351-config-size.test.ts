// The size and frame rate of the config file hold on the command line, and a given option wins over them (#351).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "ecm-351-"));
const root = fileURLToPath(new URL("..", import.meta.url));
const sceneFile = join(dir, "scene.ts");
writeFileSync(sceneFile, `
import { Scene, Square } from ${JSON.stringify(pathToFileURL(join(root, "src/node.ts")).href)};
export class A extends Scene {
  async construct() {
    this.add(new Square());
    for (let i = 0; i < 4; i++) await this.wait(0.4); // three frames or more at 12 fps: joining shorter pieces upsets the frame rate that ffprobe reports
  }
}
export class Own extends A {
  static calculateMetadata = () => ({ width: 200, height: 100, fps: 5 });
}
`);

let count = 0;
function run(scene: string, config: Record<string, any> | null, args: string[], name = "c.json") {
  const cwd = join(dir, `cli${++count}`);
  mkdirSync(cwd);
  if (config) writeFileSync(join(cwd, name), JSON.stringify(config));
  const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", sceneFile, scene, "-o", "v.mp4", ...args], { cwd, encoding: "utf8" });
  return { file: join(cwd, "v.mp4"), text: res.stdout + res.stderr, status: res.status };
}
/** The size and frame rate of the video, such as "64x36@12". */
function video(scene: string, config: Record<string, any> | null, args: string[], name?: string): string {
  const res = run(scene, config, args, name);
  assert.equal(res.status, 0, res.text);
  const [s] = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", res.file], { encoding: "utf8" })).streams;
  return `${s.width}x${s.height}@${s.r_frame_rate.replace(/\/1$/, "")}`;
}

test("size and frame rate of the config file on the command line", { timeout: 480_000 }, async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const c = ["-c", "c.json"];
  const small = { pixelWidth: 64, pixelHeight: 36, fps: 12 };

  await t.test("without a config file nothing changes", () => {
    assert.equal(video("A", null, []), "1280x720@30");
    assert.equal(video("Own", null, []), "1280x720@30");
    assert.equal(video("Own", null, ["-q", "low"]), "854x480@15");
    assert.equal(video("Own", null, ["-r", "64x36"]), "64x36@30");
    assert.equal(video("Own", null, ["--fps", "10"]), "1280x720@10");
  });

  await t.test("the file's values", () => {
    for (const workers of [[], ["--workers", "2"]]) {
      assert.equal(video("A", small, [...c, ...workers]), "64x36@12");
      assert.equal(video("A", { quality: "low" }, [...c, ...workers]), "854x480@15");
    }
    assert.equal(video("A", { quality: "low", fps: 12 }, c), "854x480@12");
    assert.equal(video("A", { pixel_width: 64, pixel_height: 36, frame_rate: 12 }, c), "64x36@12");
    assert.equal(video("A", { pixelWidth: null, pixelHeight: null, fps: null }, c), "1280x720@30");
    assert.equal(video("A", { background: "#ffffff" }, c), "1280x720@30");
    assert.equal(video("Own", small, c), "64x36@12");
  });

  await t.test("an option wins", () => {
    for (const workers of [[], ["--workers", "2"]]) {
      assert.equal(video("A", small, [...c, "-q", "low", ...workers]), "854x480@15");
      assert.equal(video("A", small, [...c, "-r", "80x40", ...workers]), "80x40@12");
      assert.equal(video("A", small, [...c, "--fps", "10", ...workers]), "64x36@10");
    }
    assert.equal(video("A", small, [...c, "-q", "low", "--fps", "10"]), "854x480@10");
    assert.equal(video("A", small, [...c, "-q", "low", "-r", "80x40"]), "80x40@15");
  });

  await t.test("a wrong value is an error, unless an option takes its place", () => {
    for (const [key, value] of [["pixelWidth", "64"], ["pixelHeight", 0], ["pixelWidth", 64.5], ["fps", "12"], ["fps", -1], ["fps", true]] as const) {
      const res = run("A", { ...small, [key]: value }, c);
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, new RegExp(`^render: config: ${key} must be [^\\n]+\\n$`));
      assert.equal(existsSync(res.file), false);
    }
    assert.equal(video("A", { ...small, fps: "12" }, [...c, "--fps", "10"]), "64x36@10");
    assert.equal(video("A", { ...small, pixelWidth: "x" }, [...c, "-r", "80x40"]), "80x40@12");
    assert.equal(video("A", { pixelWidth: "x", fps: "x" }, [...c, "-q", "low"]), "854x480@15");
  });

  await t.test("a file that is not given is not loaded", () => {
    assert.equal(video("A", small, [], "manim.config.json"), "1280x720@30");
  });
});
