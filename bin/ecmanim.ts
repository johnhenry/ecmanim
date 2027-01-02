#!/usr/bin/env node
// ecmanim CLI — a JavaScript port of manim's `manim` command.
//
//   ecmanim render <file> [scene] [flags]
//   ecmanim cfg [--write]
//   ecmanim init [file]
//   ecmanim plugins
//   ecmanim checkhealth
//   ecmanim validate-timeline <file.json>...
//   ecmanim mcp --project <dir> [--allow-render]
//
// The scene file may either:
//   (a) export a Scene subclass (default export, or named via [scene]/-a), or
//   (b) export default an async function (scene) => { ... }, or
//   (c) render itself on import (fallback).

import { Console } from "node:console";
import { pathToFileURL } from "node:url";
import { resolve, basename, dirname, join } from "node:path";
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";

// ---------------------------------------------------------------------------
// argv parsing
// ---------------------------------------------------------------------------

// Short flags that take a value.
const SHORT_VALUE: Record<string, string> = {
  o: "output",
  q: "quality",
  r: "resolution",
  f: "format",
  n: "from_upto",
  c: "config",
};
// Short boolean flags.
const SHORT_BOOL: Record<string, string> = {
  s: "save_last_frame",
  t: "transparent",
  a: "write_all",
  v: "verbose",
  h: "help",
  p: "open", // Manim's --preview
};
// Manim's letters for the quality, as in -ql.
const QUALITY_LETTER: Record<string, string> = {
  l: "low",
  m: "medium",
  h: "high",
  p: "production",
  k: "fourk",
};

/** The exit code for a wrong command line: 2 for `inspect`, whose 1 means that it found problems, and for `mcp`. */
const USAGE = ["inspect", "mcp"].includes(process.argv[2]) ? 2 : 1;

/** `--name=value` in two; the value is undefined without a "=". */
function splitFlag(a: string): [string, string | undefined] {
  const at = a.indexOf("=");
  if (at < 0) return [a.slice(2), undefined];
  if (at === a.length - 1) { console.error(`${a} needs a value`); process.exit(USAGE); }
  return [a.slice(2, at), a.slice(at + 1)];
}

/** The value of a flag that is on or off: --draft, --draft=true or --draft=false. */
function onOff(name: string, value: string | undefined): true | undefined {
  if (value === undefined || value === "true") return true;
  if (value === "false") return undefined;
  console.error(`--${name} takes true or false, not ${value}`);
  process.exit(USAGE);
}

/** Every option that was given, by the name that it has in `args`, and as it was written. */
const given = new Map<string, string>();

function parseArgs(argv: string[]) {
  const args: any = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { args._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const [name, value] = splitFlag(a);
      const key = TWO_WORDS.get(name.replaceAll("-", "_")) ?? (name === "preview" ? "open" : name);
      given.set(key, `--${name}`);
      const next = argv[i + 1];
      // Value-taking long flags: anything whose next token isn't another flag. -3 is a number.
      if (BOOL_LONG.has(key)) args[key] = onOff(name, value);
      else if (value !== undefined) args[key] = value;
      else if (next !== undefined && (!next.startsWith("-") || /^-\.?\d/.test(next))) {
        args[key] = next; i++;
      } else {
        args[key] = true;
      }
    } else if (a.startsWith("-") && a.length >= 2) {
      // Possibly bundled short flags, e.g. -st. Handle each char.
      const chars = a.slice(1).split("");
      for (let c = 0; c < chars.length; c++) {
        const ch = chars[c];
        given.set(SHORT_VALUE[ch] ?? SHORT_BOOL[ch] ?? ch, `-${ch}`);
        if (SHORT_VALUE[ch]) {
          const rest = chars.slice(c + 1).join("").replace(/^=/, "");
          // The value can follow at once: -ql, -n2,5. In -qs low, -s is a flag of its own.
          if (rest && ((ch === "q" && QUALITY_LETTER[rest.toLowerCase()]) || !/^[stavh]+$/.test(rest))) {
            args[SHORT_VALUE[ch]] = rest;
            break;
          }
          args[SHORT_VALUE[ch]] = argv[++i];
        } else if (SHORT_BOOL[ch]) {
          args[SHORT_BOOL[ch]] = true;
        } else {
          args[ch] = true;
        }
      }
    } else {
      args._.push(a);
    }
  }
  const letter = String(args.quality).toLowerCase();
  if (Object.hasOwn(QUALITY_LETTER, letter)) args.quality = QUALITY_LETTER[letter];
  return args;
}

// Long flags that are always boolean (never consume the next token).
const BOOL_LONG = new Set([
  "save_last_frame", "transparent", "write_all", "verbose", "help",
  "disable_caching", "flush_cache", "clear-cache", "save_sections", "write",
  "dry_run", "force", "open", "log_to_file", "wait", "watch", "timeline", "sources", "draft",
]);

// The long flags of two words. Both spellings work: --dry_run and --dry-run.
const TWO_WORDS = new Map([
  "clear-cache", "disable_caching", "dry_run", "encoder_preset", "flush_cache", "from_upto", "log_dir", "log_to_file", "max_files_cached",
  "media_dir", "params_file", "progress_bar", "save_last_frame", "save_sections", "webhook_secret", "write_all", "zero_pad",
].map((key) => [key.replace("-", "_"), key]));

// The options of `inspect` that are on or off.
const SWITCHES = ["every-frame", "no-marks", "json"];

// The options of each command. Those after the "|" need a value, and nothing else checks that they have one.
const OPTIONS: Record<string, string> = Object.fromEntries(Object.entries({
  render: `open dry_run save_last_frame transparent write_all disable_caching flush_cache clear-cache save_sections timeline draft verbose
    log_to_file zero_pad resolution fps from_upto max_files_cached seed workers crf threads verbosity progress_bar log_dir
    | output media_dir quality format encoder scene config bg renderer encoder_preset`,
  serve: "port | project host data",
  worker: "| project coordinator",
  submit: "wait resolution fps priority | coordinator export params params_file webhook webhook_secret download quality format bg",
  jobs: "watch | coordinator status",
  plan: "sources fps | scene promise output",
  cfg: "write force | config quality format bg",
  cache: "| config",
  init: "force",
  plugins: "", checkhealth: "", "validate-timeline": "",
}));
/** What a name of Manim CE, or a likely one, is here. */
const OTHER_NAMES: Record<string, string> = {
  frame_rate: "fps", background_color: "bg", background: "bg", out: "output", save_as_gif: "format gif", i: "format gif",
  save_pngs: "format png", g: "format png", config_file: "config",
  low_quality: "quality low", medium_quality: "quality medium", high_quality: "quality high", fourk_quality: "quality fourk", production_quality: "quality production",
};

/** How many letters differ. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1])) : i], []);
  return row[b.length];
}

/** The option of a command that `name` was probably meant to be. */
function closest(name: string, known: string[]): string {
  const key = name.replaceAll("-", "_"), other = Object.hasOwn(OTHER_NAMES, key) && OTHER_NAMES[key];
  if (other && known.includes(other.split(" ")[0])) return ` (here it is --${other})`;
  if (["write_to_movie", "w"].includes(key) && known.includes("save_last_frame")) return " (a video is written anyway)";
  // Never the opposite of what was meant.
  const off = key.startsWith("no_") && known.find((one) => one.replaceAll("-", "_") === key.slice(3));
  if (off) return BOOL_LONG.has(off) || SWITCHES.includes(off) ? ` (here it is --${off}=false)` : "";
  const [best] = known.map((one) => ({ one, d: distance(key, one.replaceAll("-", "_")) })).sort((a, b) => a.d - b.d);
  return name.length > 1 && best && best.d <= Math.ceil(name.length / 3) ? ` (did you mean --${best.one}?)` : "";
}

/** Ends the command when it does not have an option that was given, or when one has no value (#543). */
function checkOptions(command: string, args: any): void {
  const [other, values] = OPTIONS[command].split("|").map((part) => part.split(/\s+/).filter(Boolean)), known = [...other, ...(values ?? [])];
  for (const [key, written] of given) {
    if (!known.includes(key)) console.error(`${command}: there is no option ${written}${closest(written.replace(/^-+/, ""), known)}`);
    else if (values?.includes(key) && (typeof args[key] !== "string" || !args[key])) console.error(`${command}: ${written} needs a value`);
    else continue;
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// help text
// ---------------------------------------------------------------------------

const HELP = `ecmanim — a JavaScript port of manim (Mathematical Animation Engine)

Usage:
  ecmanim render <file> [scene] [options]
  ecmanim serve --project <dir> [--port 5990] [--host 127.0.0.1]
  ecmanim worker --coordinator <url> --project <dir>
  ecmanim submit <scene> [--coordinator <url>] [options]
  ecmanim jobs [--coordinator <url>] [--status <state>] [--watch]
  ecmanim inspect <file> [scene] [-t 1.5,8,end] [--json] [options]
  ecmanim cfg [show | export [dir] [--force]] [--write]
  ecmanim cache <list|clear> [dir]
  ecmanim init [file]
  ecmanim plugins
  ecmanim checkhealth
  ecmanim validate-timeline <file.json>...
  ecmanim mcp --project <dir> [--allow-render]

Render options:
  -o, --output <path>        Output file (default: media/<Scene>.<ext>)
      --media_dir <dir>      Directory for the videos when -o is not given (default: media)
  -p, --open                 Open the result in the default program when it is done (also: --preview, as in Manim)
      --dry_run              Draw every frame and write nothing, to see that the scene works
      --zero_pad <n>         Digits of the frame number in a png or svg sequence (default: 6)
  -q, --quality <preset>     low | medium | high | fourk | production  (default: medium);
                             -ql -qm -qh -qk -qp for short, as in Manim
  -r, --resolution <WxH>     Explicit resolution, e.g. 1920x1080 (overrides quality)
      --fps <n>              Frames per second (overrides preset)
  -f, --format <fmt>         mp4 | webm | gif | mov | png | apng | zip  (default: mp4)
      --encoder <enc>        ffmpeg | js  (default: ffmpeg; js = no-ffmpeg gif/apng/zip)
  -s, --save_last_frame      Write only the final frame as a PNG (no video)
  -t, --transparent          Transparent background (mp4 falls back to .mov / ProRes 4444);
                             a background given with --bg is kept
  -a, --write_all            Render every exported Scene in the file
  -n, --from_upto <a,b>      Render only play() indices in [a, b]  (e.g. -n 2,5)
      --disable_caching      Bypass the partial-movie-file cache
      --flush_cache          Delete the media/partial cache before rendering (also: --clear-cache)
      --max_files_cached <n> Keep at most N files in the partial cache (default: no limit)
      --save_sections        Also write per-section videos + a JSON index
      --timeline             Also write <output>.timeline.json (validated timeline)
      --seed <n>             Seed of the random numbers, so that each render draws the same
  -c, --config <file>        Load a manim.config.{js,json}, or a manim.cfg of Manim CE
      --bg <color>           Background color (default: #000000)
      --renderer <r>         canvas | webgl  (canvas default; webgl documented)
      --workers <n>          Render segments across N worker threads (renderParallel)
      --draft                Fast, low-quality mp4 (x264 ultrafast, crf 28)
      --encoder_preset <p>   x264 preset for mp4: ultrafast ... veryslow  (default: medium)
      --crf <n>              x264 quality for mp4, 0-51, lower is better  (default: 18)
      --threads <n>          ffmpeg encoder threads (default: ffmpeg chooses)
  -v, --verbose              Verbose ffmpeg output
      --verbosity <level>    DEBUG | INFO | WARNING | ERROR | CRITICAL: the lowest level that is printed (default: INFO)
      --progress_bar <how>   none | display | leave: a bar for each play() and wait(), in a terminal (default: none)
      --log_to_file          Also write the messages to <log_dir>/<Scene>.log, one JSON object a line
      --log_dir <dir>        Directory for them (default: logs, next to the video)
  -h, --help                 Show this help

Render service:
  serve   --project <dir>    Start the coordinator (queue + artifact store + webhooks)
          [--port 5990] [--host 127.0.0.1] [--data <dir>]
          Auth via ECMANIM_API_TOKEN / ECMANIM_WORKER_TOKEN env vars.
  worker  --coordinator <url> --project <dir>   Start a pull-model render worker
  submit  <scene> [--coordinator <url>] [--export <name>] [--params <json>]
          [--params-file <path>] [--webhook <url> [--webhook-secret <s>]] [--priority <n>]
          [--wait] [--download <path>] [-q --quality, -f --format, --fps ...]
  jobs    [--coordinator <url>] [--status <state>] [--watch]

Inspect (layout checks without rendering):
  inspect <file> [scene]     Run the scene with no encoding and check what is on screen:
                             cut, off-screen, text-overlap, small-text, crossing, covered
  -t, --times <list>         Sample at these scene times, e.g. 1.5,8,end (default: the end of every play/wait/moveCamera)
      --every-frame          Check every frame (exact, slow; also reports jitter, abrupt moves, side flips)
      --from <s> --to <s>    Limit to a scene-time window
      --fps <n>              Frames per second (default 30)
      --min-text-px <n>      small-text threshold in px at 1080p (default 20)
      --fail-on <level>      error (default) | warning | note: lowest severity that exits 1
      --json                 Print the versioned JSON report instead of text
      --storyboard <dir>     Also write contact sheets (storyboard-01.png, ...): the frame at the end of each
                             play/wait, six to a sheet, captioned #idx t= file:line, with each problem boxed in red
                             and numbered in report order. With -t: those frames.
                             With --from/--to: only the frames inside that window
      --no-marks             With --storyboard: the pictures alone, without boxes and numbers
      --before <file>        With --storyboard: compare with an earlier version of the scene. Writes
                             before-after-01.png, ... instead: each moment before (left) and after (right), a problem
                             with the same number on both sides, and lists on stderr which problems are resolved,
                             unresolved, new or unknown. The report and exit status are those of <file> alone
      --before-scene <name>  The scene to compare with (default: the same scene name; alone: in the same file)
      --output <file>        Write the report there instead of stdout
                             Exit status: 0 clean, 1 problems, 2 could not run

Subcommands:
  cfg          Print the resolved default config (--write to save manim.config.json, export [dir] to save it in dir,
               where --force replaces a file that is there)
  cache list [dir]   List the files of the partial cache in an output directory, the least recently used first
  cache clear [dir]  Delete them (default directory: media, or output_dir of the config file given with -c)
  init [file]  Scaffold a starter scene file (default: scene.js)
  plugins      List registered mobjects/animations/scenes from the registry
  checkhealth  Report node / ffmpeg / @napi-rs/canvas / font availability
  validate-timeline <file.json>...  Check timeline JSON against the timeline schema
  mcp --project <dir> [--allow-render]  Serve ecmanim to an MCP client over stdio (needs @modelcontextprotocol/server and zod; scene-running tools are off unless --allow-render)

Examples:
  ecmanim render examples/basic.ts BasicScene -q high -o out.mp4
  ecmanim render myscene.js --scene IntroScene --format webm
  ecmanim render scene.js -s               # just the final frame as PNG
  ecmanim render scene.js -n 2,5           # only animations 2..5
`;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

// Resolve a "../src/X.ts"-shaped path relative to this file, for both:
//   - dev: this file running as bin/ecmanim.ts, "../src/X.ts" is correct as-is.
//   - published: this file running as the compiled dist/bin/ecmanim.js (Node
//     refuses type-stripping for anything under node_modules, so published
//     bins must be plain JS) — the library itself compiles to dist/X.js (no
//     "src/" segment), so "../src/X.ts" becomes "../X.js" relative to dist/bin/.
function nodePath(rel: string): string {
  const resolved = import.meta.url.endsWith(".js")
    ? rel.replace(/^\.\.\/src\//, "../").replace(/\.ts$/, ".js")
    : rel;
  return new URL(resolved, import.meta.url).href;
}

/** Ends the command: the value of `--key` cannot be used. */
function wrongValue(command: string, args: any, key: string, needed: string): never {
  console.error(`${command}: --${key} needs ${needed}${typeof args[key] === "string" ? `, got ${JSON.stringify(args[key])}` : ""}`);
  process.exit(1);
}

/** The number given with `--key`; undefined when the flag is not there. Any other value ends the command. */
function numberFlag(command: string, args: any, key: string, needed: string, ok: (n: number) => boolean): number | undefined {
  if (!(key in args)) return undefined;
  const n = typeof args[key] === "string" && args[key].trim() !== "" ? Number(args[key]) : NaN;
  return Number.isFinite(n) && ok(n) ? n : wrongValue(command, args, key, needed);
}
const fpsFlag = (command: string, args: any) => numberFlag(command, args, "fps", "a number above 0", (n) => n > 0);

function resolutionFlag(command: string, args: any): [number, number] | undefined {
  if (!("resolution" in args)) return undefined;
  const m = /^(\d+)\s*[xX,]\s*(\d+)$/.exec(String(args.resolution).trim());
  const size = m && [Number(m[1]), Number(m[2])] as [number, number];
  return size && size[0] > 0 && size[1] > 0 ? size : wrongValue(command, args, "resolution", "a size in pixels, such as 1920x1080");
}

function fromUptoFlag(command: string, args: any): { from: number | null; upto: number | null } | undefined {
  if (!("from_upto" in args)) return undefined;
  const m = typeof args.from_upto === "string" && args.from_upto.trim() !== "" && /^\s*(\d*)\s*(?:,\s*(\d*|-1)\s*)?$/.exec(args.from_upto);
  if (!m) return wrongValue(command, args, "from_upto", "the numbers of the first and the last play(), such as 2,5 or 2, for all from 2");
  // An end of -1 is the last one, as in the config file and in Manim CE.
  return { from: m[1] ? Number(m[1]) : null, upto: m[2] && m[2] !== "-1" ? Number(m[2]) : null };
}

// ---------------------------------------------------------------------------
// subcommands
// ---------------------------------------------------------------------------

/**
 * For a command whose stdout is its result: from here on everything that the library, a scene or a config
 * file prints goes to stderr, also with console.log(). Returns what prints the result.
 */
function resultOnStdout(): (text: string) => void {
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
  return (text) => void process.stdout.write(text + "\n");
}

async function cmdCfg(args: any) {
  const [, action = "show", dir, ...more] = args._;
  if ((action !== "show" && action !== "export") || more.length || (action === "show" && dir !== undefined)) {
    console.error("Usage: ecmanim cfg [show | export [dir] [--force]] [-c <config>] [--quality <q>] [--format <f>] [--bg <color>] [--write]");
    process.exit(1);
  }
  const print = resultOnStdout();
  const cfg = await import(nodePath("../src/_config.ts"));
  if (args.config) await cfg.loadConfigFile(args.config);
  const resolved = cfg.resolveConfig({
    quality: args.quality,
    format: args.format,
    background: args.bg,
  });
  if (args.write || action === "export") {
    const out = resolve(dir ?? ".", "manim.config.json");
    // `cfg --write` replaces the file, as it always did.
    const keep = action === "export" && !args.force;
    try {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify(resolved, null, 2), { flag: keep ? "wx" : "w" });
    } catch (e: any) {
      console.error(keep && e.code === "EEXIST" && existsSync(out)
        ? `cfg export: ${out} is there already; give --force to replace it`
        : `cfg: cannot write ${out}: ${e.message}`);
      process.exit(1);
    }
    print(`Wrote ${out}`);
  } else {
    print(cfg.configToJSON(resolved));
  }
}

// `cache list` and `cache clear`: only files named as a render names its partials, in a directory named `partial`.
async function cmdCache(args: any) {
  const [, action, given, ...more] = args._;
  if ((action !== "list" && action !== "clear") || more.length) {
    console.error("Usage: ecmanim cache <list|clear> [dir] [-c <config>]");
    process.exit(1);
  }
  if (args.config) {
    if (!statSync(resolve(args.config), { throwIfNoEntry: false })?.isFile()) { console.error(`No such config file: ${args.config}`); process.exit(1); }
  }
  const cfg = await import(nodePath("../src/_config.ts"));
  const { partialFiles, prunePartialCache } = await import(nodePath("../src/renderer/partial_cache.ts"));
  if (args.config) await cfg.loadConfigFile(args.config);
  const dir = resolve(given ?? cfg.renderConfig().output_dir);
  if (given !== undefined && (given === "" || !existsSync(dir))) {
    console.error(`No such directory: ${given && dir}`);
    process.exit(1);
  }
  const cache = basename(dir) === "partial" ? dir : join(dir, "partial");
  const files: Array<{ path: string; mtime: number; size: number }> = partialFiles(cache);
  const megabytes = (list: typeof files) => `${(list.reduce((sum, f) => sum + f.size, 0) / 1e6).toFixed(1)} MB`;
  const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  if (action === "list") {
    for (const f of files) console.log(`${new Date(f.mtime).toISOString()}  ${String(f.size).padStart(10)}  ${basename(f.path)}`);
    console.log(`${count(files.length)}, ${megabytes(files)} in ${cache}`);
    return;
  }
  const removed = new Set<string>(prunePartialCache(cache, 0).removed);
  console.log(`Deleted ${count(removed.size)}, ${megabytes(files.filter((f) => removed.has(f.path)))} from ${cache}`);
  const left = partialFiles(cache).length;
  if (left) {
    console.error(`${count(left)} could not be deleted.`);
    process.exit(1);
  }
}

// The name this copy was installed under (the package ships as both
// `@johnhenry/ecmanim` and `ecmanim`), so scaffolded imports resolve.
function packageName(): string {
  const rel = import.meta.url.endsWith(".js") ? "../../package.json" : "../package.json";
  return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")).name;
}

const starter = (pkg: string) => `// A starter ecmanim scene. Render with:
//   ecmanim render scene.js MyScene -q medium
import { Scene, Circle, Square, Text, Create, Transform, FadeOut, BLUE, YELLOW } from "${pkg}/node";

export class MyScene extends Scene {
  async construct() {
    const title = new Text("Hello, ecmanim", { fontSize: 0.8, color: YELLOW, point: [0, 3, 0] });
    await this.play(new Create(title));

    const circle = new Circle({ radius: 1.5, color: BLUE, fillColor: BLUE, fillOpacity: 0.5 });
    await this.play(new Create(circle));

    this.nextSection("transform");
    const square = new Square({ sideLength: 2.4 });
    await this.play(new Transform(circle, square));
    await this.wait(0.5);
    await this.play(new FadeOut(circle), new FadeOut(title));
  }
}
`;

function cmdInit(args: any) {
  const file = args._[1] ?? "scene.js";
  const out = resolve(file);
  if (existsSync(out) && !args.force) {
    console.error(`Refusing to overwrite existing file: ${out} (pass --force)`);
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, starter(packageName()));
  console.log(`Scaffolded starter scene -> ${out}`);
  console.log(`Render it with:  ecmanim render ${file} MyScene`);
}

async function cmdPlugins() {
  const mod = await import(nodePath("../src/index.ts"));
  const reg = mod.registry;
  const kinds: Array<["mobject" | "animation" | "rateFunction" | "color" | "renderer" | "scene", string]> = [
    ["mobject", "Mobjects"],
    ["animation", "Animations"],
    ["scene", "Scenes"],
    ["rateFunction", "Rate functions"],
    ["renderer", "Renderers"],
    ["color", "Colors"],
  ];
  console.log(`Registered plugins: ${reg.plugins.length}`);
  for (const p of reg.plugins) {
    console.log(`  - ${p.name ?? "(anonymous)"}${p.version ? " v" + p.version : ""}`);
  }
  for (const [kind, label] of kinds) {
    const names = reg.list(kind);
    console.log(`\n${label} (${names.length}):`);
    if (names.length) console.log("  " + names.sort().join(", "));
  }
}

async function cmdCheckhealth() {
  const rows: Array<[string, boolean, string]> = [];

  // node
  rows.push(["node", true, process.version]);

  // ffmpeg
  let ffmpegOk = false, ffmpegVer = "not found";
  try {
    const { execFileSync } = await import("node:child_process");
    const out = execFileSync("ffmpeg", ["-version"], { encoding: "utf8" });
    ffmpegVer = out.split("\n")[0];
    ffmpegOk = true;
  } catch { /* not found */ }
  rows.push(["ffmpeg", ffmpegOk, ffmpegVer]);

  // ffprobe
  let ffprobeOk = false, ffprobeVer = "not found";
  try {
    const { execFileSync } = await import("node:child_process");
    ffprobeVer = execFileSync("ffprobe", ["-version"], { encoding: "utf8" }).split("\n")[0];
    ffprobeOk = true;
  } catch { /* not found */ }
  rows.push(["ffprobe", ffprobeOk, ffprobeVer]);

  // @napi-rs/canvas
  let canvasOk = false, canvasInfo = "not installed";
  try {
    const c = await import("@napi-rs/canvas");
    canvasOk = true;
    canvasInfo = typeof c.createCanvas === "function" ? "available" : "loaded (no createCanvas?)";
  } catch (e: any) { canvasInfo = e?.message?.split("\n")[0] ?? "not installed"; }
  rows.push(["@napi-rs/canvas", canvasOk, canvasInfo]);

  // fonts
  let fontOk = false, fontInfo = "unknown";
  try {
    const c: any = await import("@napi-rs/canvas");
    const { autoRegisterFonts } = await import(nodePath("../src/renderer/fonts-node.ts"));
    autoRegisterFonts(c.GlobalFonts);
    const n = c.GlobalFonts?.families?.length ?? 0;
    fontOk = n > 0;
    fontInfo = `${n} font family(ies) registered`;
  } catch (e: any) { fontInfo = e?.message?.split("\n")[0] ?? "unavailable"; }
  rows.push(["fonts", fontOk, fontInfo]);

  // Optional external tools — reported for information, never fail the check.
  // (See docs/external-tools.md for what each enables and the fallback.)
  const opt: Array<[string, boolean, string]> = [];
  const which = async (bin: string): Promise<boolean> => {
    try {
      const { execFileSync } = await import("node:child_process");
      execFileSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" });
      return true;
    } catch { return false; }
  };
  const sayOk = await which("say");
  const espeakOk = (await which("espeak-ng")) || (await which("espeak"));
  opt.push(["system TTS", sayOk || espeakOk,
    sayOk ? "say (macOS)" : espeakOk ? "espeak-ng" : "not found — voiceover falls back to silent pacing"]);
  const latexOk = (await which("latex")) || (await which("pdflatex"));
  const dvisvgmOk = await which("dvisvgm");
  opt.push(["TeX toolchain", latexOk && dvisvgmOk,
    latexOk && dvisvgmOk ? "latex + dvisvgm" : "not found — MathTex uses MathJax (default)"]);
  const cdpUrl = process.env.MANIM_CDP_URL ?? "http://localhost:9222";
  let cdpOk = false;
  try {
    const { probeCDP } = await import(nodePath("../src/renderer/cdp.ts"));
    cdpOk = await probeCDP(cdpUrl, 1500);
  } catch { /* unreachable */ }
  opt.push(["Chrome (CDP)", cdpOk, cdpOk ? `reachable at ${cdpUrl}` : `no DevTools endpoint at ${cdpUrl} — renderGL unavailable`]);

  console.log("ecmanim checkhealth\n");
  for (const [name, ok, info] of rows) {
    console.log(`  [${ok ? "OK " : "!! "}] ${name.padEnd(16)} ${info}`);
  }
  console.log("\n  optional:");
  for (const [name, ok, info] of opt) {
    console.log(`  [${ok ? "OK " : " - "}] ${name.padEnd(16)} ${info}`);
  }
  const allOk = rows.every((r) => r[1]);
  console.log(`\n${allOk ? "All required checks passed." : "Some required checks failed (see above)."}`);
  return allOk;
}

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

// `ecmanim plan scene.ts [Scene]` — dry-run a scene into a plan IR (JSON) without
// rendering; prints to stdout or --output.
async function cmdPlan(args: any) {
  const file = args._[1];
  if (!file || !existsSync(resolve(file))) { console.error(`Scene file not found: ${file}`); process.exit(1); }
  const fps = fpsFlag("plan", args) ?? 30;
  const { isSceneLike } = await import(nodePath("../src/scene/orchestrate.ts"));
  const { toPlanIR } = await import(nodePath("../src/authoring.ts"));
  const print = resultOnStdout();
  const mod: any = await import(pathToFileURL(resolve(file)).href);
  const sceneName = args.scene ?? args._[2];
  const target = (sceneName && mod[sceneName]) || mod.default ||
    Object.values(mod).find((v: any) => isSceneLike(v));
  if (!target) { console.error("No scene found in " + file); process.exit(1); }
  if (sceneName && !mod[sceneName] && mod.default?.name !== sceneName) {
    const found = Object.keys(mod).filter((k) => isSceneLike(mod[k]));
    console.error(`warning: no scene named ${sceneName} in ${file}` + (found.length ? ` (found: ${found.join(", ")})` : "") +
      `; planning ${mod.default ? "the default export" : found[0]} instead`);
  }
  const plan = await toPlanIR(target, { fps, promise: args.promise, name: sceneName, sources: !!args.sources });
  const json = JSON.stringify(plan, null, 2);
  if (args.output) { const { writeFileSync } = await import("node:fs"); writeFileSync(resolve(args.output), json); console.error(`Wrote plan -> ${args.output}`); }
  else print(json);
}

// `ecmanim inspect scene.ts [Scene] [-t 1.5,8,end] [--json]` — run a scene with no
// encoding and report layout problems by object name and file:line (#172).
async function cmdInspect(): Promise<number> {
  const print = resultOnStdout();
  // -t means "transparent" to the shared parser; this command reads its own flags.
  const argv = process.argv.slice(3);
  const pos: string[] = [];
  const flag: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { pos.push(...argv.slice(i + 1)); break; }
    const VALUE = ["times", "from", "to", "fps", "min-text-px", "fail-on", "output", "scene", "storyboard", "before", "before-scene"];
    const [name, value] = a === "-t" ? ["times", undefined] : a.startsWith("--") ? splitFlag(a) : ["", undefined];
    if (VALUE.includes(name)) {
      // Another option is not the value of this one.
      flag[name] = value ?? (/^--?[a-z]/i.test(argv[i + 1] ?? "-x") ? "" : argv[++i]);
    } else if (SWITCHES.includes(name)) { if (onOff(name, value)) flag[name] = true; }
    else if (/^-./.test(a)) { console.error(`inspect: there is no option ${a}${closest(a.replace(/^-+|=.*/g, ""), [...VALUE, ...SWITCHES])}`); return 2; }
    else pos.push(a);
  }
  const fail = (m: string): number => { console.error(m); return 2; };
  const file = pos[0];
  if (!file || !existsSync(resolve(file))) return fail(`Scene file not found: ${file}`);
  // The others have a message of their own.
  for (const k of ["times", "from", "to", "fps", "min-text-px", "fail-on", "output", "scene"]) if (flag[k] === "") return fail(`inspect: ${k === "times" ? "-t" : `--${k}`} needs a value`);
  const num = (k: string, d?: number): number | undefined => {
    if (flag[k] === undefined) return d;
    const n = Number(flag[k]);
    return Number.isFinite(n) ? n : NaN;
  };
  for (const k of ["from", "to", "fps", "min-text-px"]) if (Number.isNaN(num(k))) return fail(`--${k} needs a number`);
  if (flag["fps"] !== undefined && !(num("fps")! > 0)) return fail("--fps must be greater than 0");
  if (flag["from"] !== undefined && num("from")! < 0) return fail("--from must be 0 or more");
  if (num("from") !== undefined && num("to") !== undefined && !(num("from")! <= num("to")!)) return fail(`empty range: --from ${num("from")} is after --to ${num("to")}`);
  if (flag["every-frame"] && flag["times"] !== undefined) return fail("-t and --every-frame cannot be combined: -t picks the times, --every-frame measures every frame");
  const failOn = (flag["fail-on"] as string | undefined) ?? "error";
  if (!["error", "warning", "note"].includes(failOn)) return fail(`--fail-on must be error, warning or note`);
  if (flag["storyboard"] !== undefined && (typeof flag["storyboard"] !== "string" || !flag["storyboard"])) return fail("--storyboard needs a directory to write the sheets to");
  if (flag["storyboard"] !== undefined && flag["every-frame"]) return fail("--storyboard and --every-frame cannot be combined: a storyboard shows the end of each play/wait/moveCamera, or the -t times");
  for (const k of ["no-marks", "before", "before-scene"]) if (flag[k] !== undefined && flag["storyboard"] === undefined) return fail(`--${k} needs --storyboard <dir>`);
  if (flag["before"] !== undefined && !flag["before"]) return fail("--before needs a scene file");
  if (flag["before-scene"] !== undefined && !flag["before-scene"]) return fail("--before-scene needs a scene name");
  const comparing = flag["before"] !== undefined || flag["before-scene"] !== undefined;
  const beforeFile = (flag["before"] as string | undefined) ?? file;
  if (comparing && !existsSync(resolve(beforeFile))) return fail(`Scene file not found: ${beforeFile}`);

  const { isSceneLike, sceneExport } = await import(nodePath("../src/scene/orchestrate.ts"));
  const measure: any = await import(nodePath("../src/measure/index.ts"));
  await import(nodePath("../src/node.ts")); // registers the system-font auto-loader
  let sampling: any = { mode: "segments" };
  if (flag["every-frame"]) sampling = { mode: "exact" };
  if (typeof flag["times"] === "string") {
    const t = measure.parseTimes(flag["times"]);
    if (!t.ok) return fail(`-t: ${t.reason}`);
    sampling = t.value;
  }
  const load = async (path: string, name: string | undefined): Promise<{ scene: any } | { error: string }> => {
    let mod: any;
    try { mod = await import(pathToFileURL(resolve(path)).href); } catch (e: any) { return { error: `Could not load ${path}: ${e?.message ?? e}` }; }
    const named = name && sceneExport(mod, name);
    if (name && !isSceneLike(named)) {
      const names = Object.entries(mod).filter(([, v]) => isSceneLike(v)).map(([k]) => k);
      return { error: `No scene named ${name} in ${path}` + (names.length ? ` (found: ${names.join(", ")})` : "") };
    }
    const scene = named || mod.default || Object.values(mod).find((v: any) => isSceneLike(v));
    return scene ? { scene } : { error: "No scene found in " + path };
  };
  const sceneName = (flag["scene"] as string | undefined) ?? pos[1];
  const loaded = await load(file, sceneName);
  if ("error" in loaded) return fail(loaded.error);
  const target = loaded.scene;
  const inspect = (scene: any): Promise<any> => measure.inspectMotion(scene, {
    fps: num("fps", 30), sampling,
    range: { from: num("from"), to: num("to") },
    ...(num("min-text-px") !== undefined ? { minTextPx: num("min-text-px") } : {}),
    ...(flag["storyboard"] !== undefined ? { allOccurrences: true } : {}),
  });
  let report: any;
  try {
    report = await inspect(target);
  } catch (e: any) { return fail(`Inspection failed: ${e?.message ?? e}`); }
  if (report.unreached?.length) {
    const d = report.sceneDuration;
    return fail(`-t ${report.unreached.join(",")} ${d != null ? `is beyond the end of the scene (${d.toFixed(3)} s)` : "was not reached before --to"}: nothing was inspected there`);
  }
  if (!report.samples.length) return fail("No frames were inspected: the range is outside the scene's duration" + (report.sceneDuration != null ? ` (${report.sceneDuration.toFixed(3)} s)` : ""));
  // The storyboard's extra occurrence lists stay out of the report: it is the same with or without --storyboard.
  const text = flag["json"] ? JSON.stringify({ ...report, problems: report.problems.map(({ all: _all, ...p }: any) => p) }, null, 2) : measure.formatInspectReport(report, { title: `${file}${sceneName ? " " + sceneName : ""}` });
  if (typeof flag["output"] === "string" && flag["output"]) { const { writeFileSync } = await import("node:fs"); writeFileSync(resolve(flag["output"] as string), text + "\n"); console.error(`Wrote report -> ${flag["output"]}`); }
  else print(text);
  if (typeof flag["storyboard"] === "string") {
    // Pictures of the same frames the report describes, six to a sheet (#173).
    const { renderStoryboard, renderStoryboardComparison } = await import(nodePath("../src/node.ts"));
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    let board: any;
    // With --from/--to only the frames inside the window are drawn.
    const window = num("from") !== undefined || num("to") !== undefined ? { window: { from: num("from"), to: num("to") } } : {};
    const drawing = { verbose: false, ...window, ...(flag["no-marks"] ? { marks: false } : {}) };
    const dir = resolve(flag["storyboard"]);
    const save = (stem: string, sheets: any[]): void => {
      mkdirSync(dir, { recursive: true });
      sheets.forEach((sheet: any, i: number) => writeFileSync(join(dir, `${stem}-${String(i + 1).padStart(2, "0")}.png`), sheet.png));
    };
    const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
    const nameOf = (f: any): string => `${f.move ? "camera " : ""}#${f.index}`;
    const note3D = (frames: string[]): void => {
      if (frames.length) console.error(`  3D: ${frames.join(", ")}: the places in the picture were checked, but not what is in front of what. Look at the picture for that.`);
    };
    if (comparing) {
      // The earlier version runs second, so it cannot change the ids in the report above.
      const earlier = await load(beforeFile, (flag["before-scene"] as string | undefined) ?? sceneName);
      if ("error" in earlier) return fail(earlier.error);
      let made: any;
      try {
        made = await renderStoryboardComparison({ scene: earlier.scene, report: await inspect(earlier.scene) }, { scene: target, report }, drawing);
      } catch (e: any) { return fail(`Storyboard failed: ${e?.message ?? e}`); }
      save("before-after", made.sheets);
      const drawn = made.pairs.filter((p: any) => p.sheet !== null);
      const same = made.pairs.length - drawn.length;
      console.error(`Wrote ${plural(made.sheets.length, "before/after sheet")} (${plural(drawn.length, "pair")}${same ? `, ${same} identical to the one before left out` : ""}) -> ${flag["storyboard"]}`);
      const tag = (p: any): string => nameOf(p.after ?? p.before);
      for (const p of made.problems) {
        const on = drawn.filter((d: any) => [d.before, d.after].some((s: any) => s?.problems.some((q: any) => q.number === p.number))).map(tag);
        const key = p.after?.key ?? p.before.key;
        console.error(`  ${p.number}  ${p.change} ${p.check} ${key}  ${on.length ? `on ${[...new Set(on)].join(", ")}` : "not on a drawn frame"}` +
          (p.reason ? ` (${p.reason})` : "") + (p.ambiguous ? " (several alike, matched by time and place: name the objects to tell them apart)" : ""));
      }
      for (const p of made.pairs) {
        if (p.timeShift && Math.abs(p.timeShift) > 1e-6) console.error(`  ${tag(p)}  is ${Math.abs(p.timeShift).toFixed(2)} s ${p.timeShift > 0 ? "later" : "earlier"} than before`);
        if (p.sameCamera === false) console.error(`  ${tag(p)}  the camera shows another view than before`);
      }
      note3D(drawn.filter((p: any) => [p.before, p.after].some((s: any) => s?.camera?.phi !== undefined)).map(tag));
      return measure.inspectExitCode(report, failOn);
    }
    try { board = await renderStoryboard(target, report, drawing); } catch (e: any) { return fail(`Storyboard failed: ${e?.message ?? e}`); }
    save("storyboard", board.sheets);
    const shown = board.frames.filter((f: any) => f.sheet !== null).length;
    const same = board.frames.filter((f: any) => f.dropped === "identical").length;
    console.error(`Wrote ${board.sheets.length} storyboard sheet${board.sheets.length === 1 ? "" : "s"} (${shown} frame${shown === 1 ? "" : "s"}${same ? `, ${same} identical to the one before left out` : ""}) -> ${flag["storyboard"]}`);
    // Which number is which problem: its place in the report, and its key in the JSON.
    report.problems.forEach((p: any, i: number) => {
      const on = board.frames.filter((f: any) => f.sheet !== null && f.problems.some((q: any) => q.number === i + 1)).map(nameOf);
      console.error(`  ${i + 1}  ${p.check} ${p.key}  ${on.length ? `on ${on.join(", ")}` : "not on a drawn frame"}`);
    });
    note3D(board.frames.filter((f: any) => f.sheet !== null && f.threeD).map(nameOf));
  }
  return measure.inspectExitCode(report, failOn);
}

/** Open a file in the program the system has for it. A failure is only a note: the file is written. */
async function openFile(path: string): Promise<void> {
  const { spawn } = await import("node:child_process");
  const program = process.env.ECMANIM_OPENER ?? ({ darwin: "open", win32: "explorer.exe" } as Record<string, string>)[process.platform] ?? "xdg-open";
  if (!program.trim()) { console.error(`note: could not open ${path}: ECMANIM_OPENER is empty`); return; }
  const child = spawn(program, [resolve(path)], { stdio: "ignore", detached: true });
  child.unref();
  await new Promise<void>((done) => {
    child.once("spawn", done);
    child.once("error", (e) => { console.error(`note: could not open ${path}: ${e.message}`); done(); });
  });
}

/** Which of several scenes to render: asked for in a terminal, as Manim does, and the first one elsewhere. */
async function pickScenes(names: string[], file: string): Promise<string[]> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    (await import(nodePath("../src/core/log.ts"))).logMessage("WARNING", `note: ${file} has ${names.length} scenes (${names.join(", ")}); rendering ${names[0]}. Name another one, or give -a for all.`);
    return names.slice(0, 1);
  }
  const { createInterface } = await import("node:readline/promises");
  const { parseChoice } = await import(nodePath("../src/core/scene_choice.ts"));
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  let done = false;
  // Ctrl+C and the end of the input stop the command.
  ask.on("close", () => { if (!done) process.exit(130); });
  console.log(names.map((name, i) => `${i + 1}: ${name}`).join("\n"));
  for (;;) {
    const choice = parseChoice(await ask.question("Scenes to render, by number or name, with commas between (* for all): "), names);
    if (choice.length) { done = true; ask.close(); return choice; }
    console.log("There is no such scene.");
  }
}

async function cmdRender(args: any) {
  const file = args._[1];
  if (!file || !existsSync(resolve(file))) {
    console.error(`Scene file not found: ${file}`);
    process.exit(1);
  }
  // Before anything is loaded or written.
  const fps = fpsFlag("render", args), resolution = resolutionFlag("render", args), range = fromUptoFlag("render", args);
  const workers = numberFlag("render", args, "workers", "a whole number from 0", (n) => Number.isInteger(n) && n >= 0) ?? 0;
  const nodeMod: any = await import(nodePath("../src/node.ts"));
  const { render, flushCache } = nodeMod;
  const { isSceneLike } = await import(nodePath("../src/scene/orchestrate.ts"));

  // Load a config file if requested, so its defaults participate.
  if (args.config) await nodeMod.loadConfigFile(args.config);
  const { logMessage } = await import(nodePath("../src/core/log.ts"));
  const { renderConfig } = await import(nodePath("../src/_config.ts"));
  for (const key of ["verbosity", "progress_bar", "log_dir"]) {
    if (args[key] === true || args[key] === "") { console.error(`render: --${key} needs a value`); process.exit(1); }
    if (args[key] !== undefined) nodeMod.config[key] = args[key];
  }
  if (args.log_to_file) nodeMod.config.log_to_file = true;
  try {
    const c = renderConfig();
    void [c.verbosity, c.progress_bar, c.log_to_file];
    if (c.log_to_file && c.log_dir !== undefined && existsSync(resolve(c.log_dir)) && !statSync(resolve(c.log_dir)).isDirectory()) throw new Error(`log_dir: ${c.log_dir} is not a folder`);
  } catch (e: any) {
    console.error(`render: ${e.message}`);
    process.exit(1);
  }
  // Before the scene file is loaded: it may draw random colours at once.
  if (args.seed !== undefined) {
    const seed = args.seed === true || args.seed === "" ? NaN : Number(args.seed);
    if (!Number.isSafeInteger(seed)) { console.error("render: --seed needs a whole number"); process.exit(1); }
    nodeMod.config.seed = seed;
  }
  try {
    (await import(nodePath("../src/core/random.ts"))).checkSeed(nodeMod.config.seed, "config: seed");
  } catch (e: any) {
    console.error(`render: ${e.message}`);
    process.exit(1);
  }
  // render <file> [scene]: -qp low was "-q low" once, and is -q production now.
  // After "--" there can be options of the scene's own, which it reads from process.argv.
  const words: string[] = args._.slice(2), own = words.findIndex((word) => word.startsWith("-"));
  const [positionalScene, ...unused] = own < 0 ? words : words.slice(0, own);
  if (unused.length) logMessage("WARNING", `warning: not used: ${unused.join(" ")}`);

  const mod = await import(pathToFileURL(resolve(file)).href);

  // Which scene(s) to render.
  const sceneName = args.scene ?? positionalScene;

  const isScene = isSceneLike;

  // Build the list of targets.
  let targets: Array<{ name: string; target: any; exportName?: string }> = [];
  if (args.write_all) {
    for (const [k, v] of Object.entries(mod)) if (isScene(v)) targets.push({ name: k, target: v });
    if (!targets.length && isScene(mod.default)) targets.push({ name: "default", target: mod.default });
  } else if (sceneName && mod[sceneName]) {
    targets.push({ name: sceneName, target: mod[sceneName] });
  } else if (mod.default) {
    // The name is for the output file; the workers load the export by its own (#330).
    targets.push({ name: sceneName ?? "default", target: mod.default, exportName: "default" });
  } else {
    const names = Object.keys(mod).filter((k) => isScene(mod[k]));
    for (const name of names.length > 1 && !sceneName ? await pickScenes(names, file) : names.slice(0, 1)) targets.push({ name, target: mod[name] });
  }

  // A name that nothing has is not an error here, but the video shows another scene than the one asked for.
  if (sceneName && targets.length && !args.write_all && !mod[sceneName] && mod.default?.name !== sceneName) {
    const found = Object.keys(mod).filter((k) => isScene(mod[k]));
    logMessage("WARNING", `warning: no scene named ${sceneName} in ${file}` + (found.length ? ` (found: ${found.join(", ")})` : "") +
      `; rendering ${mod.default ? "the default export" : targets[0].name} instead`);
  }

  if (!targets.length) {
    logMessage("INFO", "No exported Scene found — assuming the file renders on import.");
    return;
  }

  // Resolve common options.
  // What the command line leaves out comes from the config file.
  const { fillFromConfig } = await import(nodePath("../src/core/render_settings.ts"));
  let ownOutput: string | undefined = targets.length === 1 && args.output ? args.output : undefined;
  for (const key of ["media_dir", "zero_pad"]) {
    if (args[key] === true) { console.error(`render: --${key} needs a value`); process.exit(1); }
  }
  let filled: any, outputDir = "", renderer: string, dryRun = false;
  let size: { quality?: string; pixelWidth?: number; pixelHeight?: number; fps?: number };
  try {
    // Only what is not given is read, so a value that is overridden cannot fail.
    const configured = renderConfig();
    filled = fillFromConfig({
      format: args.format,
      saveLastFrame: args.save_last_frame,
      transparent: args.transparent,
      fromAnimationNumber: range?.from,
      uptoAnimationNumber: range?.upto,
    });
    if (ownOutput === undefined && targets.length === 1 && !args.media_dir) ownOutput = configured.output_file;
    if (ownOutput === undefined) outputDir = args.media_dir ?? configured.output_dir;
    dryRun = !!args.dry_run || configured.dry_run;
    if (args.zero_pad === undefined && !dryRun && !filled.saveLastFrame && ["png", "png-sequence", "svg"].includes(filled.format)) void configured.zero_pad;
    renderer = args.renderer ?? configured.renderer;
    // Always one of the two, also without a config file: a scene's own size and
    // frame rate (calculateMetadata) do not apply on the command line.
    size = args.quality ? { quality: args.quality } : {
      ...(resolution ? {} : { pixelWidth: configured.pixelWidth, pixelHeight: configured.pixelHeight }),
      ...(fps !== undefined ? {} : { fps: configured.fps }),
    };
    if (fps !== undefined) size.fps = fps;
  } catch (e: any) {
    console.error(`render: ${e.message}`);
    process.exit(1);
  }
  const { format, saveLastFrame, transparent, fromAnimationNumber, uptoAnimationNumber } = filled;
  const backgroundOpacity = filled._backgroundOpacity === undefined ? {} : { _backgroundOpacity: filled._backgroundOpacity };
  if (args.output && targets.length > 1) logMessage("WARNING", `note: -o ${args.output} is for one scene; the ${targets.length} scenes go to ${outputDir}, each under its own name`);
  // Only passed when given, so the config file's value still applies.
  const disableCaching = !!args.disable_caching;
  // --max_files_cached N (#146): only passed when given, so the config file's value still applies.
  const maxFilesCachedOpt = args.max_files_cached !== undefined && args.max_files_cached !== true
    ? { maxFilesCached: Number(args.max_files_cached) }
    : {};
  if (args.max_files_cached === true || ("maxFilesCached" in maxFilesCachedOpt && !Number.isInteger(maxFilesCachedOpt.maxFilesCached))) {
    console.error("render: --max_files_cached needs an integer (use -1 for no limit)");
    process.exit(1);
  }
  const zeroPad = args.zero_pad === undefined ? undefined : Number(args.zero_pad);
  if (zeroPad !== undefined && !(Number.isInteger(zeroPad) && zeroPad >= 0 && zeroPad <= 20)) {
    console.error("render: --zero_pad needs a whole number from 0 to 20");
    process.exit(1);
  }
  const saveSections = !!args.save_sections;
  let encoderOpt: { encoder?: "ffmpeg" | "js" };
  try {
    const { cliEncoderOption } = await import(nodePath("../src/core/cli_encoder.ts"));
    encoderOpt = cliEncoderOption({ encoder: args.encoder, format });
  } catch (e: any) {
    console.error(`render: ${e.message}`);
    process.exit(1);
  }
  let encoderSettingsOpt: { draft?: boolean; encoderPreset?: string; crf?: number; threads?: number };
  try {
    const { cliEncoderSettings } = await import(nodePath("../src/core/encoder_settings.ts"));
    encoderSettingsOpt = cliEncoderSettings(args);
  } catch (e: any) {
    console.error(`render: ${e.message}`);
    process.exit(1);
  }

  // Choose output extension.
  const extFor = (fmt: string) => {
    if (saveLastFrame) return "png";
    if (fmt === "png") return "png-sequence-dir";
    if (transparent && fmt === "mp4") return "mov";
    return fmt === "png-sequence" ? "mp4" : fmt;
  };

  if (renderer === "webgl") {
    logMessage("INFO", "Note: the WebGL renderer runs in the browser (see examples/browser-three). " +
      "The Node CLI renders with the canvas renderer.");
  }

  /** Say when the file has another name than the one given with -o. */
  const noteName = (written: string) => {
    if (ownOutput === undefined || resolve(written) === resolve(ownOutput)) return;
    const other = ownOutput.match(/\.(webm|gif|apng)$/i)?.[1].toLowerCase();
    logMessage("WARNING", transparent && format === "mp4" && /\.mov$/i.test(written)
      ? `note: a transparent mp4 is written as ${written}, not ${ownOutput}` + (other ? `; give --format ${other} for ${other === "apng" ? "an" : "a"} ${other}` : "")
      : `note: written to ${written}, not ${ownOutput}`);
  };

  for (const { name, target, exportName = name } of targets) {
    const ext = extFor(format);
    const baseName = name && name !== "default" ? name : basename(file).replace(/\.[^.]+$/, "");
    const output = ownOutput ?? join(outputDir, `${baseName}.${ext === "png-sequence-dir" ? "mp4" : ext}`);

    // Without this, a file name that says otherwise looks like the choice of a format.
    const named = ownOutput?.match(/\.(mp4|webm|gif|mov|apng|zip)$/i)?.[1].toLowerCase();
    if (args.format === undefined && named && named !== ext.toLowerCase() && format !== "mp4" && !saveLastFrame) {
      logMessage("WARNING", `note: the format is ${format}, from the config file, not ${named} as in ${output}; give --format to choose another.`);
    }

    if ((args.flush_cache || args["clear-cache"]) && !dryRun) {
      try { flushCache(output); logMessage("INFO", `Flushed cache for ${output}`); } catch { /* ignore */ }
    }

    // --workers N: segment-parallel render across worker threads. Falls back
    // to the sequential path automatically when it wouldn't pay off. The
    // parallel render has no animation range, so -n renders sequentially
    // (it used to drop -n and render the whole scene).
    const ranged = fromAnimationNumber != null || uptoAnimationNumber != null;
    if (workers > 1 && ranged) {
      logMessage("WARNING", "note: -n renders sequentially; --workers is ignored for an animation range.");
    }
    if (workers > 1 && !ranged && saveLastFrame) {
      logMessage("WARNING", "note: -s renders sequentially; --workers is ignored for the last frame.");
    }
    if (workers > 1 && !ranged && !saveLastFrame && dryRun) {
      logMessage("WARNING", "note: --dry_run draws sequentially; --workers is ignored.");
    }
    if (workers > 1 && !ranged && !saveLastFrame && !dryRun) {
      const { renderParallel } = await import(nodePath("../src/node-parallel.ts"));
      const res = await renderParallel(resolve(file), exportName, {
        outPath: output,
        ...size,
        format,
        ...encoderOpt,
        ...encoderSettingsOpt,
        resolution,
        background: args.bg ?? undefined,
        workers,
        transparent,
        ...backgroundOpacity,
        ...(disableCaching ? { disableCaching } : {}),
        ...(saveSections ? { saveSections } : {}),
        ...maxFilesCachedOpt,
        ...(args.timeline ? { timeline: true } : {}),
        verbose: !!args.verbose,
      });
      logMessage("INFO", `✓ ${res.outPath} (${res.segments} segments, ${res.workers} workers, ${res.reused} reused)`);
      if (res.timeline) logMessage("INFO", `✓ Timeline -> ${res.timeline}`);
      noteName(res.outPath);
      if (args.open) await openFile(res.outPath);
      continue;
    }

    const res = await render(target, {
      output,
      ...size,
      format,
      ...encoderOpt,
      ...encoderSettingsOpt,
      resolution,
      background: args.bg ?? undefined,
      saveLastFrame,
      transparent,
      ...backgroundOpacity,
      fromAnimationNumber,
      uptoAnimationNumber,
      ...(disableCaching ? { disableCaching } : {}),
      ...maxFilesCachedOpt,
      ...(saveSections ? { saveSections } : {}),
      ...(args.timeline ? { timeline: true } : {}),
      ...(dryRun ? { dryRun } : {}),
      ...(zeroPad !== undefined ? { zeroPad } : {}),
      verbose: !!args.verbose,
    });
    if (dryRun) {
      logMessage("INFO", `✓ ${name === "default" ? file : name}: ${res.frames} frames drawn, nothing written`);
      continue;
    }
    noteName(res.output);
    if (args.open) await openFile(res.output);
  }
}

async function cmdValidateTimeline(args: any): Promise<boolean> {
  const files: string[] = args._.slice(1);
  if (files.length === 0) {
    console.error("validate-timeline: give one or more timeline JSON files");
    return false;
  }
  const { validateTimeline } = await import(nodePath("../src/timeline/validate.ts"));
  const { readFileSync } = await import("node:fs");
  let ok = true;
  for (const f of files) {
    let doc: any;
    try {
      doc = JSON.parse(readFileSync(f, "utf8"));
    } catch (e: any) {
      console.error(`${f}: cannot read JSON: ${e.message}`);
      ok = false;
      continue;
    }
    const { valid, errors } = validateTimeline(doc);
    if (valid) console.log(`${f}: valid (schemaVersion ${doc.schemaVersion})`);
    else {
      ok = false;
      for (const e of errors) console.error(`${f}: ${e.path || "(root)"}: ${e.message}`);
    }
  }
  return ok;
}

// ---------------------------------------------------------------------------
// render-service subcommands
// ---------------------------------------------------------------------------

function coordinatorUrl(args: any): string {
  return String(args.coordinator ?? process.env.ECMANIM_COORDINATOR_URL ?? "http://127.0.0.1:5990");
}

function apiHeaders(): Record<string, string> {
  const token = process.env.ECMANIM_API_TOKEN;
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function cmdServe(args: any) {
  if (!args.project) { console.error("serve: --project <dir> is required"); process.exit(1); }
  const port = numberFlag("serve", args, "port", "a whole number from 0 to 65535", (n) => Number.isInteger(n) && n >= 0 && n <= 65535);
  const { startCoordinator } = await import(nodePath("../src/service/coordinator.ts"));
  const c = await startCoordinator({
    projectDir: String(args.project),
    ...(args.data ? { dataDir: String(args.data) } : {}),
    ...(args.host ? { host: String(args.host) } : {}),
    ...(port !== undefined ? { port } : {}),
    verbose: true,
  });
  console.log(`ecmanim render service: ${c.url}`);
  if (!process.env.ECMANIM_API_TOKEN) console.log("warning: ECMANIM_API_TOKEN unset — client API is unauthenticated");
  if (!process.env.ECMANIM_WORKER_TOKEN) console.log("warning: ECMANIM_WORKER_TOKEN unset — worker API is unauthenticated");
  await new Promise(() => {}); // run until killed
}

async function cmdWorker(args: any) {
  if (!args.project) { console.error("worker: --project <dir> is required"); process.exit(1); }
  const { ServiceWorker } = await import(nodePath("../src/service/worker.ts"));
  const worker = new ServiceWorker({
    coordinatorUrl: coordinatorUrl(args),
    projectDir: String(args.project),
    verbose: true,
  });
  console.log(`worker ${worker.workerId} polling ${coordinatorUrl(args)}`);
  process.on("SIGINT", () => { worker.stop(); process.exit(0); });
  await worker.run();
}

async function cmdSubmit(args: any) {
  const scene = args._[1];
  if (!scene) { console.error("submit: scene path (relative to the deployed project) is required"); process.exit(1); }
  const fps = fpsFlag("submit", args), resolution = resolutionFlag("submit", args);
  const priority = numberFlag("submit", args, "priority", "a number", () => true);
  if (args.webhook_secret && !args.webhook) { console.error("submit: --webhook-secret needs --webhook <url>"); process.exit(1); }
  const secret = args.webhook_secret ?? process.env.ECMANIM_WEBHOOK_SECRET;
  const base = coordinatorUrl(args);
  let params: any;
  if (args.params_file) {
    const { readFileSync } = await import("node:fs");
    params = JSON.parse(readFileSync(String(args.params_file), "utf8"));
  } else if (args.params) {
    params = JSON.parse(String(args.params));
  }
  const renderOpts: Record<string, any> = {};
  if (args.quality) renderOpts.quality = args.quality;
  if (args.format) renderOpts.format = args.format;
  if (fps !== undefined) renderOpts.fps = fps;
  if (resolution) renderOpts.resolution = resolution;
  if (args.bg) renderOpts.background = args.bg;
  const body: any = {
    scene: String(scene),
    ...(args.export ? { exportName: String(args.export) } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(Object.keys(renderOpts).length ? { render: renderOpts } : {}),
    ...(args.webhook ? { webhook: { url: String(args.webhook), ...(secret ? { secret: String(secret) } : {}) } } : {}),
    ...(priority !== undefined ? { priority } : {}),
  };
  const res = await fetch(`${base}/api/v1/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", ...apiHeaders() },
    body: JSON.stringify(body),
  });
  const json: any = await res.json();
  if (res.status !== 201) { console.error(`submit failed (HTTP ${res.status}): ${JSON.stringify(json)}`); process.exit(1); }
  const job = json.job;
  console.log(`job ${job.id} queued (${job.scene})`);
  if (!args.wait && !args.download) return;

  // --wait: poll with a progress line until terminal.
  let lastLine = "";
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const j: any = (await (await fetch(`${base}/api/v1/jobs/${job.id}`, { headers: apiHeaders() })).json()).job;
    const progress = j.progress ? ` ${j.progress.segmentsDone}/${j.progress.segmentsTotal} segments` : "";
    const line = `  ${j.state}${progress}`;
    if (line !== lastLine) { console.log(line); lastLine = line; }
    if (["done", "failed", "canceled"].includes(j.state)) {
      if (j.state !== "done") { console.error(`job ${j.state}${j.error ? `: ${j.error}` : ""}`); process.exit(1); }
      if (args.download) {
        const { createWriteStream } = await import("node:fs");
        const { Readable } = await import("node:stream");
        const { pipeline } = await import("node:stream/promises");
        const artifact = await fetch(`${base}/api/v1/jobs/${job.id}/artifact`, { headers: apiHeaders() });
        if (artifact.status !== 200 || !artifact.body) { console.error(`download failed: HTTP ${artifact.status}`); process.exit(1); }
        await pipeline(Readable.fromWeb(artifact.body as any), createWriteStream(String(args.download)));
        console.log(`✓ downloaded ${args.download}`);
      }
      return;
    }
  }
}

async function cmdJobs(args: any) {
  const base = coordinatorUrl(args);
  const list = async () => {
    const q = args.status ? `?state=${encodeURIComponent(String(args.status))}` : "";
    const res = await fetch(`${base}/api/v1/jobs${q}`, { headers: apiHeaders() });
    if (res.status !== 200) { console.error(`jobs failed: HTTP ${res.status}`); process.exit(1); }
    const { jobs }: any = await res.json();
    if (!jobs.length) { console.log("(no jobs)"); return; }
    for (const j of jobs) {
      const progress = j.progress ? ` ${j.progress.segmentsDone}/${j.progress.segmentsTotal}` : "";
      console.log(`${j.id}  ${j.state.padEnd(9)}${progress}  ${j.scene}${j.error ? `  (${j.error.split("\n")[0]})` : ""}`);
    }
  };
  await list();
  if (args.watch) {
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      console.log("---");
      await list();
    }
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  // Exit 0 for an explicit --help (with or without a subcommand); exit 1 only
  // for a genuinely missing-usage invocation (bare `ecmanim`, no help flag).
  if (cmd !== "mcp" && (args.help || (!cmd))) { console.log(HELP); process.exit(!cmd && !args.help ? 1 : 0); }

  if (Object.hasOwn(OPTIONS, cmd)) checkOptions(cmd, args);
  switch (cmd) {
    case "render": {
      // A scene may wait for something that does not keep Node running (#346).
      const awake = setInterval(() => {}, 60_000);
      const { removeLeftoversAtEnd } = await import(nodePath("../src/renderer/leftovers.ts"));
      const finished = removeLeftoversAtEnd();
      try { return await cmdRender(args); } finally { await finished(); clearInterval(awake); }
    }
    case "serve": return cmdServe(args);
    case "worker": return cmdWorker(args);
    case "submit": return cmdSubmit(args);
    case "jobs": return cmdJobs(args);
    case "plan": return cmdPlan(args);
    case "inspect": process.exit(await cmdInspect());
    case "cfg": return cmdCfg(args);
    case "cache": return cmdCache(args);
    case "init": return cmdInit(args);
    case "plugins": return cmdPlugins();
    case "validate-timeline": {
      const ok = await cmdValidateTimeline(args);
      process.exit(ok ? 0 : 1);
    }
    case "mcp": {
      // Loaded lazily: the MCP SDK and zod are optional peers and must never be imported by the other commands.
      const { runMcpCommand } = await import(nodePath("../src/mcp/cli.ts"));
      const code = await runMcpCommand(process.argv.slice(3));
      process.exit(code);
    }
    case "checkhealth": {
      const ok = await cmdCheckhealth();
      process.exit(ok ? 0 : 1);
    }
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
