// The partial-movie cache after an edit, through the real CLI (#275): render,
// change a file, render again, and compare with a render without the cache.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, copyFileSync, cpSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import * as M from "../src/node.ts";
import { fnv1a, Fingerprinter } from "../src/scene/fingerprint.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const SRC = new URL("../src/node.ts", import.meta.url).href;
const [W, H] = [160, 90];
let dir = "";
before(() => { dir = mkdtempSync(join(tmpdir(), "ecm-edits-")); });
after(() => rmSync(dir, { recursive: true, force: true }));

function frames(file: string): Buffer {
  return execFileSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28 });
}
/** Pixels that differ by more than the noise of compressing each segment on its own. */
function differing(a: Buffer, b: Buffer): number {
  assert.equal(a.length, b.length, "number of frames");
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 24) n++;
  return n;
}

const cli = (scene: string, out: string, ...flags: string[]) => promisify(execFile)(process.execPath, [
  "--no-warnings", CLI, "render", scene, "S", "-o", out, "--resolution", `${W}x${H}`, "--fps", "10", ...flags,
]);

/** Render, `edit`, render again; the second video must be the one a render without the cache gives, and must have changed. */
function edited(name: string, source: string, edit: (scene: string) => void, prepare: () => void = () => {}): void {
  test(`an edit shows: ${name}`, async () => {
    const id = name.replace(/\W+/g, "-");
    const scene = join(dir, `${id}.ts`), out = join(dir, id, "cached.mp4"), fresh = join(dir, `${id}-fresh`, "fresh.mp4");
    writeFileSync(scene, `import * as M from ${JSON.stringify(SRC)};\nconst DIR = ${JSON.stringify(dir)};\n${source}`);
    prepare();
    await cli(scene, out);
    const first = frames(out);
    edit(scene);
    await cli(scene, out);
    await cli(scene, fresh, "--disable_caching");
    const want = frames(fresh);
    assert.ok(differing(first, want) > 500, "the edit changes the picture");
    const off = differing(frames(out), want);
    assert.ok(off < 40, `the cached render shows the edit: ${off} pixels differ`);
  });
}
const replace = (from: string, to: string) => (scene: string) => {
  const text = readFileSync(scene, "utf8");
  assert.ok(text.includes(from));
  writeFileSync(scene, text.replaceAll(from, to));
};

const png = (file: string, color: string) => {
  const c = createCanvas(40, 40), ctx = c.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 40, 40);
  writeFileSync(join(dir, file), c.toBuffer("image/png"));
};
edited("another image in the same file", `
  export class S extends M.Scene { async construct() {
    const image = await M.imageMobject(DIR + "/photo.png", { height: 4 });
    this.add(image); await this.wait(0.3); await this.play(image.animate.shift([1, 0, 0]), { runTime: 0.3 });
  } }`, () => png("photo.png", "#ffffff"), () => png("photo.png", "#404040"));

const SVG = (r: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#333"/><circle cx="5" cy="5" r="${r}" fill="#fff"/></svg>`;
edited("another drawing in the same SVG file", `
  export class S extends M.Scene { async construct() { this.add((await M.loadSVG(DIR + "/art.svg")).scale(2)); await this.wait(0.3); } }`,
  () => writeFileSync(join(dir, "art.svg"), SVG(4.5)), () => writeFileSync(join(dir, "art.svg"), SVG(1)));

const CLASS = (base: string, method: string, body: string, extra = "") => `
  class Mine ${base} { ${extra} ${method} { ${body} } }
  const box = () => new M.Square({ fillOpacity: 1, color: "#ffffff", sideLength: 3 });`;
edited("a method of an animation class with _hashExtra()", `${CLASS("extends M.Animation", "interpolateMobject(alpha)", "this.mobject.moveTo([2 * alpha, 0, 0]);", "_hashExtra() { return \"\"; }")}
  export class S extends M.Scene { async construct() { const m = box(); this.add(m); await this.play(new Mine(m, { runTime: 0.4 })); } }`,
  replace("[2 * alpha", "[-2 * alpha"));
edited("an animation class that does not extend Animation", `${CLASS("", "interpolate(alpha)", "this.mobject.moveTo([2 * alpha, 0, 0]);", `
    runTime = 0.4; constructor(m) { this.mobject = m; } begin() { return this; } finish() { return this; }
    getMobjectsToIntroduce() { return []; } getMobjectsToRemove() { return []; }`)}
  export class S extends M.Scene { async construct() { const m = box(); this.add(m); await this.play(new Mine(m)); } }`,
  replace("[2 * alpha", "[-2 * alpha"));
edited("a plain animation object and a value it uses", `
  const by = 2;
  export class S extends M.Scene { async construct() {
    const m = new M.Square({ fillOpacity: 1, color: "#ffffff", sideLength: 3 }); this.add(m);
    await this.play({ mobject: m, runTime: 0.4, begin() {}, finish() {}, interpolate(a) { m.moveTo([by * a, 0, 0]); },
      getMobjectsToIntroduce: () => [], getMobjectsToRemove: () => [] });
  } }`, replace("by = 2", "by = -2"));
for (const [method, body] of [
  ["getSubpaths()", "return super.getSubpaths().map((s) => s.map((p) => [p[0] + BY, p[1], p[2]]));"],
  ["getFamily()", "if (BY < 0) this.fillOpacity = 0; return super.getFamily();"],
  ["getCenter()", "return [BY, 0, 0];"],
]) edited(`a mobject class with its own ${method}`, `const BY = 2;${CLASS("extends M.Square", method, body)}
  export class S extends M.Scene { async construct() {
    const m = new Mine({ fillOpacity: 1, color: "#ffffff", sideLength: 3 }), dot = new M.Square({ fillOpacity: 1, sideLength: 2 });
    this.add(m, dot); await this.play(new M.MaintainPositionRelativeTo(dot, m, { runTime: 0.3 })); dot.moveTo(m.getCenter()); await this.wait(0.3);
  } }`, replace("BY = 2", "BY = -2"));
edited("a method of the library that the scene file replaces", `
  const BY = 2, getSubpaths = M.VMobject.prototype.getSubpaths;
  M.VMobject.prototype.getSubpaths = function () { return getSubpaths.call(this).map((s) => s.map((p) => [p[0] + BY, p[1], p[2]])); };
  export class S extends M.Scene { async construct() { this.add(new M.Square({ fillOpacity: 1, color: "#ffffff" })); await this.wait(0.3); } }`,
  replace("BY = 2", "BY = -2"));
edited("a method that a library class only inherits, replaced on that class", `
  const BY = 2;
  M.FadeIn.prototype.interpolate = function (alpha) { this.mobject.moveTo([BY * alpha, 0, 0]); };
  export class S extends M.Scene { async construct() { await this.play(new M.FadeIn(new M.Square({ fillOpacity: 1, color: "#ffffff" }), { runTime: 0.4 })); } }`,
  replace("BY = 2", "BY = -2"));
edited("strokeScale() of the camera", `
  const K = 30;
  export class S extends M.Scene { async construct() {
    this.camera.strokeScale = () => K; this.add(new M.Square({ strokeWidth: 1, color: "#ffffff" })); await this.wait(0.3);
  } }`, replace("K = 30", "K = 2"));

edited("what a replaced method says it depends on with hashExtra", `
  const BY = 2;
  export class S extends M.Scene { async construct() {
    const m = new M.Square({ fillOpacity: 1, color: "#ffffff" }), own = m.getSubpaths;
    m.getSubpaths = Object.assign(function () { return own.call(this).map((s) => s.map((p) => [p[0] + BY, p[1], p[2]])); }, { hashExtra: () => String(BY) });
    this.add(m); await this.wait(0.3);
  } }`, replace("BY = 2", "BY = -2"));
edited("what a patch of the library says it depends on with hashExtra", `
  const BY = 2, own = M.VMobject.prototype.getSubpaths;
  M.VMobject.prototype.getSubpaths = Object.assign(function () { return own.call(this).map((s) => s.map((p) => [p[0] + BY, p[1], p[2]])); }, { hashExtra: () => String(BY) });
  export class S extends M.Scene { async construct() { this.add(new M.Square({ fillOpacity: 1, color: "#ffffff" })); await this.wait(0.3); } }`,
  replace("BY = 2", "BY = -2"));

const systemFonts = ["/System/Library/Fonts/Supplemental", "/usr/share/fonts"].filter((d) => existsSync(d))
  .flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)(Arial|Courier New|DejaVuSans|DejaVuSansMono|LiberationSans-Regular|LiberationMono-Regular)\.ttf$/.test(f)).sort().map((f) => join(d, f)));
if (systemFonts.length > 1) {
  edited("another font in the same file, registered inside construct()", `
    export class S extends M.Scene { async construct() {
      await M.registerFont(DIR + "/face.ttf", "My Face");
      this.add(new M.RasterText("Hamburg 123", { font: "My Face", fontSize: 1.5 })); await this.wait(0.3);
    } }`, () => copyFileSync(systemFonts.at(-1)!, join(dir, "face.ttf")), () => copyFileSync(systemFonts[0], join(dir, "face.ttf")));
}

test("a replaced method of a transform's mobject or target is noticed after begin(), when the transform holds copies", () => {
  const why = (change: (a: any, b: any) => void) => {
    const a = new M.VGroup(new M.Square()), b = new M.VGroup(new M.Circle());
    change(a, b);
    const anim = new M.Transform(a, b), print = new Fingerprinter();
    anim.begin();
    print.animation(anim);
    return print.opaque;
  };
  const replaced = (m: any) => { const own = m.getSubpaths; m.getSubpaths = function () { return own.call(this); }; };
  assert.equal(why(() => {}), undefined);
  assert.match(why((a) => replaced(a.submobjects[0]))!, /getSubpaths/);
  assert.match(why((_, b) => replaced(b.submobjects[0]))!, /getSubpaths/);
});

test("another file for a font of the `fonts` option gives other partial files", async () => {
  const path = join(dir, "option.ttf"), names: string[][] = [];
  class S extends M.Scene { async construct() { this.add(new M.Square()); await this.wait(0.1); } }
  for (const bytes of ["one", "two"]) {
    writeFileSync(path, bytes);
    const output = join(dir, `fonts-${bytes}`, "v.mp4");
    await M.render(S, { output, pixelWidth: W, pixelHeight: H, fps: 10, verbose: false, fonts: [{ path, name: "Option Face" }] });
    names.push(readdirSync(join(dir, `fonts-${bytes}`, "partial")));
  }
  assert.notDeepEqual(names[0], names[1]);
});

test("a new method on a library class, which the library does not know, leaves segments cached", () => {
  const why = () => { const print = new Fingerprinter(); print.library(); return print.opaque; };
  const proto = M.Square.prototype as any;
  try {
    proto.wobble = () => {};
    assert.equal(why(), undefined);
    proto.getSubpaths = () => [];
    assert.match(why()!, /Square\.prototype\.getSubpaths/);
  } finally { delete proto.wobble; delete proto.getSubpaths; }
  assert.equal(why(), undefined);
});

test("render() works and caches without the package.json of the library, as in a bundled script", () => {
  // The source alone, below the package.json of another project.
  const app = join(dir, "bundled"), root = fileURLToPath(new URL("..", import.meta.url));
  cpSync(join(root, "src"), join(app, "lib", "src"), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(app, "node_modules"), "junction");
  const render = () => execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `
    import * as M from ${JSON.stringify(new URL(`file://${join(app, "lib", "src", "node.ts")}`).href)};
    class S extends M.Scene { async construct() { this.add(new M.Square()); await this.wait(0.1); } }
    const r = await M.render(S, { output: ${JSON.stringify(join(app, "out", "v.mp4"))}, pixelWidth: ${W}, pixelHeight: ${H}, fps: 10, verbose: false });
    console.log(r.reusedPartials);`], { cwd: app, encoding: "utf8" }).trim();
  assert.equal(render(), "0");
  assert.equal(render(), "1");
  // A package.json that is there but belongs to the app says nothing about the library.
  const names = readdirSync(join(app, "out", "partial"));
  writeFileSync(join(app, "lib", "package.json"), JSON.stringify({ name: "app", version: "9.9.9", type: "module" }));
  assert.equal(render(), "1");
  assert.deepEqual(readdirSync(join(app, "out", "partial")), names);
});

test("the partial files are named by the version of the library", async () => {
  const out = join(dir, "version", "v.mp4");
  await M.render(class extends M.Scene { async construct() { this.add(new M.Square()); await this.wait(0.1); } }, { output: out, pixelWidth: W, pixelHeight: H, fps: 10, verbose: false });
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const [file] = readdirSync(join(dir, "version", "partial"));
  assert.ok(file.includes(`-v${fnv1a(version)}`), file);
});
