---
title: CLI reference
description: The ecmanim and py2ts commands, their flags, the config file, output formats, caching and sections.
---

# CLI reference

The `ecmanim` command (`bin/ecmanim.ts`) is a JavaScript port of manim's
`manim` command. It runs directly on the `.ts` source under Node 26 or newer.

```
ecmanim render <file> [scene] [options]
ecmanim serve --project <dir> [--port 5990] [--host 127.0.0.1] [--data <dir>]
ecmanim worker --coordinator <url> --project <dir>
ecmanim submit <scene> [--coordinator <url>] [options]
ecmanim jobs [--coordinator <url>] [--status <state>] [--watch]
ecmanim inspect <file> [scene] [-t 1.5,8,end] [--json]
ecmanim cfg [--write]
ecmanim cache <list|clear> [dir]
ecmanim init [file]
ecmanim plugins
ecmanim checkhealth
ecmanim validate-timeline <file.json>...
ecmanim mcp --project <dir> [--allow-render]
py2ts <input.py> [-o <output.ts>] [--wildcard] [--import-from <spec>]   # separate command
```

Run `ecmanim` (or `-h` / `--help`) with no command to print usage.

---

## `inspect`

```
ecmanim inspect <file> [scene] [-t 1.5,8,end] [--every-frame] [--json] [--output <file>]
                [--from <s>] [--to <s>] [--fps <n>] [--min-text-px <n>]
                [--fail-on error|warning|note] [--storyboard <dir>]
                [--no-marks] [--before <file>] [--before-scene <name>]
```

Runs a scene without encoding and checks what is on screen for layout problems:
`cut`, `off-screen`, `text-overlap`, `small-text`, `crossing` and `covered`, each
reported by the object's own name and the `file:line` of the play()/wait() that
showed it. By default it samples the settled state at the end of every play and
wait; `-t` lists scene times (`end` is the last frame) and stops after the last
one; `--every-frame` checks all frames and adds jitter, abrupt-move and side-flip.
The state after the last statement is always checked too. Exit status is 0 when clean, 1 when a problem at or above `--fail-on` (default
`error`) remains, 2 when the scene could not be run or the request was empty (`-t` past the end, an empty range, an unknown scene, `--fps 0`). See
[measurement.md](measurement.md#ecmanim-inspect) (what each check means) and [placement.md](placement.md#motion-checks) (the temporal checks behind `--every-frame`). `ecmanim plan --sources` adds
`source` and `animations` to each plan segment.

stdout has only the report. What the scene prints, also with `console.log()`, goes
to stderr, and so it does for `plan` and `cfg`.

`--storyboard <dir>` also writes pictures of the inspected frames as contact
sheets, `storyboard-01.png`, `storyboard-02.png` and so on: six 960 by 540 tiles
to a sheet, each captioned `#idx t=1.50 file:line` (the segment's index in the
report, the frame's scene time, and the play()/wait() call). By default that is
the frame at the end of every play and wait, and a frame whose pixels equal the
one before it is left out; with `-t` it is exactly the frames asked for. The
report on stdout and the exit status are the same with or without it; the line
saying what was written goes to stderr. With `--from`/`--to` only the frames
whose time is inside that window are drawn. It cannot be combined with
`--every-frame`, and it needs `@napi-rs/canvas`. Problems are boxed in red with
their number, 1 for the first problem of the report; stderr lists each number
with the problem's `key`. `--no-marks` leaves the boxes out of the pictures; the
list on stderr stays. See [measurement.md](measurement.md#storyboards).

`--before <file>` compares with an earlier version of the scene and writes
`before-after-01.png` and so on instead: each moment before the change on the
left and after it on the right, three pairs to a sheet. It takes the scene of the
same name from that file; `--before-scene <name>` names another, and on its own
compares two scenes of one file. stderr says which problems are resolved,
unresolved, new or unknown. The report and the exit status stay those of
`<file>`. A file with relative imports needs them where the copy is, so keep the
earlier version beside the new one. The three flags need `--storyboard`. See
[measurement.md](measurement.md#before-and-after).

---

## `render`

```
ecmanim render <file> [scene] [options]
```

Loads a scene file and renders one or more scenes to video (or a PNG). The scene
file may:

- **export a `Scene` subclass** — selected by `[scene]` positional, `--scene`, or
  the default export; or
- **export default an async function** `(scene) => { … }`; or
- **render itself on import** (fallback — the CLI reports it found no exported
  Scene and returns).

Scene selection order: `--scene`/positional name if it matches an export → the
default export (with a warning, when the name is not its own) → the first exported `Scene` subclass found; when there are
several, a terminal asks which ones, and elsewhere a note says which one it is. With `-a` /
`--write_all`, every exported `Scene` subclass is rendered. `-o` is for one scene: with several it is not used, and a note
says where they go.

A script is only asked when its input and output are both a terminal. To be sure that it never waits for an answer, name
the scene, give `-a`, or add `< /dev/null`.

### Options

A name of two words can have a hyphen as well: `--dry-run` is `--dry_run`.
`--fps=30` is the same as `--fps 30`, and `--draft=false` the same as no `--draft`.
A number, size or range that cannot be used, such as `--fps 0`, `-r 1920` or `-n a,b`, ends the command with exit code 1 before the scene is loaded. So does an option
that the command does not have, such as `--ouput`, and one that misses its value. This holds for
every command (`inspect` and `mcp` exit with 2). An empty value, such as `--scene ""` from a shell
variable that is not set, is a missing one. Options that a scene reads itself from `process.argv` go after
`--`: `ecmanim render scene.ts Intro -- --myopt`.

| Flag | Long | Arg | Default | Meaning |
|------|------|-----|---------|---------|
| `-o` | `--output` | path | `media/<Scene>.<ext>` | Output file (only applied when rendering a single target) |
|  | `--media_dir` | dir | `media` | Directory for the videos when `-o` is not given. Wins over `output_dir` of the config file. `cache` does not know it: name the directory there too, as in `ecmanim cache clear <dir>` |
| `-p` | `--open` | — | off | Open each result in the default program when it is done. `--preview`, its name in Manim, is the same (`ECMANIM_OPENER` names another program). When that fails there is a note, and the command still succeeds |
|  | `--dry_run` | — | off | Draw every frame and write nothing, to see that the scene works. Prints how many frames there are. `--workers`, `--flush_cache`, `--timeline` and `--open` do nothing with it |
|  | `--zero_pad` | n | `6` | Digits of the frame number in the file names of a png or svg sequence, 0 to 20. Manim CE has 4 |
|  | `--seed` | n | — | Seed of the random numbers, a whole number, so that each render draws the same ([below](#config-file-format)). Wins over the config file, not over the option `seed` of a scene |
| `-q` | `--quality` | preset | `medium` | `low` \| `medium` \| `high` \| `fourk` \| `production`, or Manim's letters: `-ql`, `-qm`, `-qh`, `-qk`, `-qp` |
| `-r` | `--resolution` | `WxH` | — | Explicit resolution, e.g. `1920x1080` or `1920,1080` (overrides quality dims) |
|  | `--fps` | n | preset fps | Frames per second (overrides the preset) |
| `-f` | `--format` | fmt | `mp4` | `mp4` \| `webm` \| `gif` \| `mov` \| `png` \| `apng` \| `zip` |
| `-s` | `--save_last_frame` | — | off | Write only the final frame as a PNG (no video). Renders sequentially: `--workers` is ignored with `-s` |
| `-t` | `--transparent` | — | off | Transparent background, and keep the alpha (an `mp4` request falls back to `.mov` / ProRes 4444, also when `-o` names another kind of video: give `--format webm` for a webm). A background that you give with `--bg` is kept: `-t --bg black` has an opaque one, as `-t` alone had up to 0.27 |
| `-a` | `--write_all` | — | off | Render every exported `Scene` in the file |
| `-n` | `--from_upto` | `a,b` | — | Render only `play()` indices in `[a, b]` (either side may be empty; an end of `-1` is the last one). A `moveCamera()` goes with the one before it. Renders sequentially: `--workers` is ignored with `-n` |
|  | `--disable_caching` | — | off | Bypass the partial-movie-file cache |
|  | `--flush_cache` | — | off | Delete the `media/partial` cache before rendering. `--clear-cache` is the same |
|  | `--max_files_cached` | n | no limit | Keep at most `n` files in the partial cache; the least recently used are deleted after the render (`-1` = no limit). See [Caching](#caching-partial-movie-files) |
|  | `--save_sections` | — | off | Also write per-section videos + a JSON index |
|  | `--timeline` | — | off | Also write `<output>.timeline.json`, validated against the timeline schema ([timeline.md](timeline.md)); with `-n` it covers the rendered range |
| `-c` | `--config` | file | — | Load a `manim.config.{js,json}`, or a `manim.cfg` of Manim CE, before rendering |
|  | `--bg` | color | `#000000` | Background color |
|  | `--renderer` | r | `canvas` | `canvas` (default) \| `webgl` (browser-only; note printed) |
|  | `--encoder` | enc | `ffmpeg` | `ffmpeg` \| `js`. `js` encodes gif/apng/zip without ffmpeg; errors with mp4/webm/mov/png |
|  | `--draft` | — | off | Fast, low-quality `mp4` for previews: x264 `ultrafast` and CRF 28. An explicit `--encoder_preset` or `--crf` wins |
|  | `--encoder_preset` | preset | `medium` | x264 preset for `mp4`: `ultrafast` \| `superfast` \| `veryfast` \| `faster` \| `fast` \| `medium` \| `slow` \| `slower` \| `veryslow` |
|  | `--crf` | n | `18` | x264 constant rate factor for `mp4`, an integer 0 to 51 (higher is smaller and lower quality) |
|  | `--threads` | n | ffmpeg's choice | ffmpeg `-threads` for the frame encode |
| `-v` | `--verbose` | — | off | Verbose ffmpeg output |
|  | `--verbosity` | level | `INFO` | The lowest level of the messages that are printed: `DEBUG`, `INFO`, `WARNING`, `ERROR` or `CRITICAL` ([below](#messages-progress-and-log-files)) |
|  | `--progress_bar` | how | `none` | A bar for each `play()` and `wait()` in the terminal: `display` (it goes when it is done), `leave` (it stays) or `none` |
|  | `--log_to_file` | — | off | Also write the messages to `<log_dir>/<Scene>.log`, one JSON object a line |
|  | `--log_dir` | dir | `logs`, next to the video | Directory for them |
| `-h` | `--help` | — | — | Show help |

Notes:

- **`--scene <Name>`** is an alias for the `[scene]` positional.
- **Output extension** is derived from the format: `-s` forces `.png`; `-f png`
  writes a PNG sequence directory; `-t` with `mp4` yields `.mov`. When `-o` is
  given and exactly one scene is rendered, it wins; otherwise output goes to
  `media/<Scene>.<ext>`.
- **`--renderer webgl`** prints a note and still renders with the canvas
  renderer — WebGL is a browser-only backend (see
  `examples/browser-three/index.html`).
- Short boolean flags may be bundled (e.g. `-st`); a value-taking short flag must
  be the last char of a bundle.

### Examples

```bash
ecmanim render examples/basic.ts BasicScene -q high -o out.mp4
ecmanim render myscene.ts --scene IntroScene --format webm
ecmanim render scene.ts -s                 # just the final frame as PNG
ecmanim render scene.ts -n 2,5             # only play() indices 2..5
ecmanim render scene.ts -a                 # render every exported Scene
ecmanim render scene.ts --save_sections    # per-section videos + JSON index
ecmanim render scene.ts --flush_cache -q high
```

---

## `cfg`

```
ecmanim cfg [show] [--config <file>] [--quality <q>] [--format <f>] [--bg <color>]
ecmanim cfg export [dir] [--force] [the same options]
```

Prints the resolved default config as JSON (defaults < loaded config file <
overrides). `export` saves it to `manim.config.json` in `dir`, or in the current
directory, instead of printing; give it to `render` with `-c manim.config.json`.
A file that is there stays, and `cfg export` fails, unless `--force` is given.
`cfg --write` saves to the current directory and replaces the file.

---

## `cache`

```
ecmanim cache list [dir] [-c <config>]
ecmanim cache clear [dir] [-c <config>]
```

`list` prints the files of the [partial cache](#caching-partial-movie-files),
the least recently used first, each with its time and its size in bytes.
`clear` deletes them. `dir` is the directory the videos are written to, or its
`partial/` directory; without it, the `output_dir` of the config (`media`).

Only files with the names that a render gives its partials are listed and
deleted, in a directory named `partial`. Any other file stays, also in there, and
so do files that a render is writing and partials of a version before 0.21
(`--flush_cache` deletes the whole directory). A config file that is not there
is an error. Do not clear a cache while a render uses it: the render still needs its partials at
the end.

---

## `init`

```
ecmanim init [file] [--force]
```

Scaffolds a starter scene file (default `scene.js`). Refuses to overwrite an
existing file unless `--force` is passed. The starter demonstrates `Text`,
`Circle`, `Square`, `Create`, `Transform`, `FadeOut`, and a `nextSection()`
marker, and prints the render command to run next. It imports from the `./node`
entry of the installed package (`@johnhenry/ecmanim` or `ecmanim`). The project
needs `"type": "module"` in `package.json` for the file's `import` to load.

---

## `plugins`

```
ecmanim plugins
```

Lists everything currently registered in the shared registry: the installed
plugins (name + version), then the registered **mobjects**, **animations**,
**scenes**, **rate functions**, **renderers**, and **colors** with counts. Useful
for discovering names added by `use()` or `loadManifest()`.

---

## `validate-timeline`

```
ecmanim validate-timeline out.timeline.json [more.json ...]
```

Checks timeline documents against the bundled timeline JSON Schema (0.1.x) and
its extra rules (unique ids, marker references, key order). Exits 1 if any file
is invalid. The same check ships standalone as `timeline-validate` in
`packages/timeline-schema`.

---

## `mcp`

```
ecmanim mcp --project <dir> [--allow-render]
```

Serves ecmanim to an MCP client over stdio, confined to `--project`. Tools that run scene code are refused
unless `--allow-render` (or `ECMANIM_MCP_ALLOW_RENDER=1`) is given. Needs the optional packages
`@modelcontextprotocol/server` and `zod`. Exit status 2 when it cannot start (no `--project`, a bad directory, an
unknown flag, or the packages are not installed). See [MCP server](mcp.md).

## `checkhealth`

```
ecmanim checkhealth
```

Reports the environment the Node backend needs and exits non-zero if any check
fails:

- **node** — version
- **ffmpeg** / **ffprobe** — present on `PATH` (required for video/audio)
- **@napi-rs/canvas** — installed and exposing `createCanvas`
- **fonts** — number of font families auto-registered

---

## `py2ts`

```
py2ts <input.py> [-o <output.ts> | --output <output.ts>] [--wildcard] [--import-from <spec>]
```

A separate command (the `py2ts` bin of the same package, `bin/py2ts.ts` in the repo),
not an `ecmanim` subcommand. It converts a Python manim scene script to ecmanim
TypeScript on a best-effort basis: constructs it cannot translate are passed through
with a `/* TODO py2ts: ... */` marker, and a few are not marked at all (list
comprehensions, and statements whose arguments span several lines), so review the output.

- `-o`, `--output <file>`: write the TypeScript to a file (prints `Wrote <file>` on stderr). Without it the TypeScript goes to stdout.
- `--wildcard`: emit a single `import * as mn from ...` instead of a named import of the identifiers it detected.
- `--import-from <spec>`: the module specifier the generated import uses (default: the name of the installed package, `@johnhenry/ecmanim` or `ecmanim`; the `py2ts()` function itself still defaults to `ecmanim`).
- `-h`, `--help`: print usage. An unknown flag, or a second input file, prints usage and exits 2; an unreadable input exits 1.

---

## Render service: `serve`, `worker`, `submit`, `jobs`

Four commands run and use the render service (`@johnhenry/ecmanim/service`): a coordinator
that keeps a job queue and stores artifacts, pull-model workers that render the jobs, and
two client commands. The coordinator and the workers must be able to read the same project
directory; `submit` names a scene by its path inside it.

```
ecmanim serve  --project <dir> [--port 5990] [--host 127.0.0.1] [--data <dir>]
ecmanim worker --coordinator <url> --project <dir>
ecmanim submit <scene> [--coordinator <url>] [--export <name>] [--params <json> | --params-file <path>]
               [--webhook <url> [--webhook-secret <s>]] [--priority <n>] [--wait] [--download <path>]
               [-q|--quality <preset>] [-f|--format <fmt>] [--fps <n>] [--resolution <WxH>] [--bg <color>]
ecmanim jobs   [--coordinator <url>] [--status <state>] [--watch]
```

- **`serve`** starts the coordinator and prints its URL. `--project` is required (exit 1
  without it). Defaults: port 5990, host `127.0.0.1`; queue database and artifacts live in
  `--data` (default `<project>/.ecmanim-service`), readable by their owner only. It runs until killed.
- **`worker`** polls the coordinator for jobs, renders them from `--project` and uploads the result.
  `--project` is required. Stop it with Ctrl+C.
- **`submit`** posts a job for `<scene>` (a path relative to the deployed project) and prints
  `job <id> queued`. `--export` picks a scene export, `--params` / `--params-file` pass JSON
  parameters, `--webhook` registers a callback URL (signed with `--webhook-secret`, or with
  `ECMANIM_WEBHOOK_SECRET` from the environment, which other users of the machine cannot see in the
  list of processes), `--priority` orders the queue, and the render flags set the job's render options.
  `--wait` polls once a second, printing the state and segment progress, and exits 1 if the
  job ends `failed` or `canceled`; `--download <path>` implies `--wait` and saves the finished
  artifact there. Without either it returns right after queueing. A rejected job exits 1.
- **`jobs`** lists jobs as `<id>  <state>  <segments done>/<total>  <scene>`, or `(no jobs)`. `--status` filters by state and `--watch` re-lists every
  two seconds until interrupted. States: `queued`, `claimed`, `running`, `uploading`, `done`,
  `failed`, `canceled`.

Where it runs: `--coordinator` defaults to the `ECMANIM_COORDINATOR_URL` environment variable, then
`http://127.0.0.1:5990`. Authentication uses bearer tokens from the environment:
`ECMANIM_API_TOKEN` (clients: `submit`, `jobs`) and `ECMANIM_WORKER_TOKEN` (workers). If either is
unset when `serve` starts, it warns that the matching API is unauthenticated. Set both before
exposing the coordinator beyond loopback.

---

## Config file format

`render` and `cfg` load the file you give with `--config <file>` (`-c`). A file
in the current folder is not loaded by itself, whatever its name; in code,
`loadConfigFile()` without a path takes `manim.config.{js,mjs,json}` from there. It feeds the **middle layer** of a
three-tier config (hard-coded defaults < config file < CLI/per-call overrides).

A JSON file is the settings object directly; a JS/MJS module may `export default`
either the settings or `{ config, plugins }` (the loader reads `config`). Field
names may be **snake_case or camelCase** — both resolve to the same value — and a
`quality` preset expands to `pixelWidth`/`pixelHeight`/`fps` unless you set those
explicitly.

```jsonc
// manim.config.json
{
  "quality": "high",          // low | medium | high | fourk | production
  "background": "#0d1117",     // alias: "bg"
  "format": "mp4",             // mp4 | webm | gif | mov | png | png-sequence
  "output_dir": "media",       // alias: outputDir; where `render` writes without -o,
                                // relative to the current directory
  "fps": 60,                    // alias: frame_rate
  "disable_caching": false,     // alias: disableCaching
  "max_files_cached": null,     // alias: maxFilesCached; null or -1 = no limit
  "frame_rounding": "grid",     // alias: frameRounding; "segment" is the rounding of 0.28 and earlier (docs/timeline.md)
  "transparent": false,
  "save_last_frame": false,     // alias: saveLastFrame
  "from_animation_number": null,// alias: fromAnimationNumber
  "upto_animation_number": null,// alias: uptoAnimationNumber; null or -1 = to the end
  "save_sections": false,       // alias: saveSections
  "dry_run": false,             // alias: dryRun; draw every frame, write nothing
  "zero_pad": 6,                // alias: zeroPad; digits in the names of a png or svg sequence
  "output_file": null,          // alias: outputFile; what -o says, for the command line
  "background_opacity": 1,      // alias: backgroundOpacity; below 1 is like "transparent", with this much background
  "verbosity": "INFO",          // DEBUG | INFO | WARNING | ERROR | CRITICAL
  "progress_bar": "none",       // alias: progressBar; none | display | leave
  "log_to_file": false,         // alias: logToFile
  "log_dir": null,              // alias: logDir; null = logs, next to the video
  "seed": null,                 // of the random numbers, see below; null = other ones each time
  "renderer": "canvas"          // canvas | webgl
}
```

A file whose name ends in `.cfg` is read as a `manim.cfg` of Manim CE, so a
Manim project can keep its own: `ecmanim render scene.js -c manim.cfg`. Of its
`[CLI]` section these are used: `quality`, `pixel_width`, `pixel_height`,
`frame_rate`, `format`, `background_color`, `background_opacity`, `transparent`,
`media_dir` (as `output_dir`; the videos go straight into it), `output_file`,
`save_last_frame`, `save_sections`, `from_animation_number`,
`upto_animation_number`, `disable_caching`, `max_files_cached`, `zero_pad`,
`dry_run`, `seed`, `verbosity`, `progress_bar`, `log_to_file` and `log_dir` (not with a
name in braces, such as `{media_dir}`). A warning names the others. A key without a value is not set.

With a `seed` (`--seed 7`), `randomColor()`, `randomBrightColor()`,
`RandomColorGenerator` without a seed of its own, `shuffle()` and `random()` give
the same numbers each time, also with `--workers`. `random()` is there for scene
code: `Math.random()` does not follow the seed. The option `seed` of a `Scene`
wins over the config. The numbers are not those of Python for the same seed.

Only load a config file that you trust. A `.js` file runs as a program when it is
loaded. A `.json` or `.cfg` file does not, but it says where files are written,
and can replace files there.

An option given on the command line, or to `render()` and `renderParallel()`,
wins over the config file. `-t` is fully clear, whatever `background_opacity`
says, as in Manim CE. Two settings would replace a format you ask for, so
they do not apply to a given `--format` (`format` in code):

- `save_last_frame`: `--format gif` writes the gif. To get the picture, give `-s`.
- `transparent`, for `--format mp4` only, which has no alpha channel: the mp4 is
  opaque. For a transparent `.mov`, give `-t` or `--format mov`.

With `transparent` the `background` of the config file, or that of a `style`,
keeps its colour and becomes clear. Only a background given to the command or to
`render()` stays as it is, and one that is partly clear already.

The format does not follow the name in `-o`: with `"format": "gif"` in the file,
`-o A.mp4` still gets the gif format. A note says so; give `--format` as well.

`null` means not set. For `format`, `transparent`, `save_last_frame`,
`from_animation_number`, `upto_animation_number`, `output_dir` and `renderer`, a
value of the wrong type stops the render with an error that names the key, and
so does an unknown `renderer`. A value that is not used, because an option
overrides it, is not checked. The same holds for `config` in code. On the command
line, `pixelWidth`, `pixelHeight` and `fps` are checked too.

A given `-q` replaces `quality`, `pixelWidth`, `pixelHeight` and `fps` of the file
together. `-r` replaces the size only, and `--fps` the frame rate only.

A given `-n` replaces `from_animation_number` and `upto_animation_number`
together.

### Quality presets

| Preset | Resolution | fps |
|--------|-----------|-----|
| `low` | 854×480 | 15 |
| `medium` | 1280×720 | 30 |
| `high` | 1920×1080 | 60 |
| `fourk` | 3840×2160 | 60 |
| `production` | 2560×1440 | 60 |

`-r WxH` / `--resolution` and `--fps` override the preset's dimensions/fps.

Another name is ignored, with a warning.

From code, the same table is `QUALITY_PRESETS` in `@johnhenry/ecmanim/node`, a
record of `{ pixelWidth, pixelHeight, fps }` by preset name
(`QUALITY_PRESETS.high.fps` is 60). `resolveConfig(overrides?)` returns the
settings a render would use, as a new object: the defaults, then the loaded
config, then `overrides`. Keys may be snake_case or camelCase, and a `quality`
fills in the width, height and fps that were not given explicitly:

```js
import { resolveConfig, QUALITY_PRESETS } from "@johnhenry/ecmanim/node";

resolveConfig({ quality: "low" }).pixelWidth;               // 854
resolveConfig({ quality: "low", fps: 24 }).fps;             // 24
resolveConfig({ outputDir: "out" }).output_dir;             // "out" (stored under manim's snake_case name)
```

---

## Messages, progress and log files

`verbosity` says which messages of `render` are printed. `INFO`, the default, is
all but the details. `WARNING` leaves the results out, `ERROR` the warnings as
well. An error that stops the command is always printed. `DEBUG` adds each
`play()` and `wait()`, whether its video came from the cache and why not, and
what `scene.logger.debug()` and `.info()` say. It is one setting for the process,
for `render()` in code too: set `config.verbosity`, or use `withConfig()`.

`progress_bar` draws a bar on stderr, and only when that is a terminal. With
`--workers` it counts the segments that are done instead of the frames. Manim CE
has `display` as its default; here it is `none`.

With `log_to_file` each render writes `<log_dir>/<name of the output>.log`, new
each time, one JSON object a line:

```json
{"time":"2026-12-30T12:00:00.000Z","levelname":"INFO","message":"✓ Rendered 60 frames @ 30fps -> media/A.mp4"}
```

It has the messages of the render from `verbosity` up, also the results that the
command line does not print, and the error when the scene fails. What a worker
of `--workers` says is only printed. A `--dry_run` writes no log file.

## Output formats

| `--format` | Extension | Container / codec |
|------------|-----------|-------------------|
| `mp4` | `.mp4` | H.264 (the default) |
| `webm` | `.webm` | VP9/VP8 |
| `gif` | `.gif` | animated GIF |
| `mov` | `.mov` | QuickTime (used automatically for transparent mp4 → ProRes 4444) |
| `png` | directory | a PNG frame sequence |
| `apng` | `.apng` | lossless animated PNG (JS encoder; no ffmpeg) |
| `zip` | `.zip` | `frame-000001.png`... + `animation.json` (JS encoder; no ffmpeg) |
| `-s` / `--save_last_frame` | `.png` | single final frame, no video |

`--format gif --encoder js` produces a GIF with no ffmpeg; `apng`/`zip` are always
JS-encoded. These bypass the partial-movie cache and `--workers` (sequential
fallback); audio is not applied. See [encoders.md](encoders.md).

With a background that is not opaque (`-t`, or `--bg "rgba(0,0,0,0)"`), `webm`, `mov`, `png`,
`apng` and `zip` keep the alpha of every pixel. In a `gif` a pixel is either
transparent or opaque: from an alpha of 50 % up it is opaque, in its own colour.
An `mp4` has no alpha (without `-t`), so its frames are blended over the colour of
the background. Give the background to the render or its camera: `gif` and its
cached segments follow the one the render starts with, not one that `construct()`
sets later.

Video encoding pipes `@napi-rs/canvas` PNG frames to `ffmpeg`; audio added via
`scene.addSound(...)` is muxed in during encoding. `ffmpeg` and `ffprobe` must be
on `PATH`.

---

## Caching (partial movie files)

Each `play()` / `wait()` segment is rendered to its own **partial movie file** in
a sibling `partial/` directory (next to the output), keyed by a **content hash**
of that segment. On re-render, segments whose hash is unchanged are **reused**
(their frames are not re-buffered), and all partials are concatenated with
ffmpeg's concat demuxer into the final video — so editing one animation only
re-renders that animation.

- `--disable_caching` — render everything fresh, no partials reused or written.
  With `--workers` the segments are kept in a temporary directory until the
  video is put together.
- `--flush_cache` — delete the `partial/` directory before rendering.

From code, `flushCache(outputOrDir)` in `@johnhenry/ecmanim/node` does what
`--flush_cache` does: given an output file it deletes the `partial/` directory
beside it, and given a directory it deletes the `partial/` directory inside it.
It does nothing when there is none.

### What the key covers

A segment's key is made of what is on screen and in which order it is drawn
(points, paint, opacity, effects, text, the pixels of a bitmap), the fields of the
animations playing (target, angle, child animations), the values of the rate
function, the camera, the length, the frame rate, the resolution, the
background, the scene parameters, the files of registered fonts and the
version of ecmanim. It has no object ids in it, so the same `construct()` gives
the same keys in another process. A script made by a bundler does not know the
version: use `--flush_cache` or `flushCache()` after an update there.

### Segments that are drawn every time

The key cannot show what your own code does: the variables a function uses, a
`#private` field, a class it does not know. A segment that depends on such
code is not cached. It is drawn on every render, and the rest of the scene is
still reused. That goes for a segment with

- an updater, on anything on screen (this includes `alwaysRedraw`, `fAlways`,
  `bind()`, captions, video and physics);
- an animation that runs a function you gave it, such as `UpdateFromFunc`,
  `UpdateFromAlphaFunc`, `Homotopy`, `PhaseFlow`, `ChangingDecimal` or
  `tween()`, or a custom `pathFunc`;
- an animation of your own: a class, whether or not it extends `Animation`, or
  a plain object with `begin`, `interpolate` and `finish`;
- a mobject or camera whose class, or which itself, replaces a method of the
  library (`getSubpaths()`, `interpolate()`, `getCenter()`, `strokeScale()`,
  ...), or a mobject class that defines `update()`; a class that only adds
  methods, or overrides `copy()`, is fine;
- a scene class that overrides `updateMobjects()` or `emitFrame()`;
- a `MediaLayer` made from a frame provider without `source.hash`
  (`loadMedia()` sets it);
- a task started with `spawn()` that is still running;
- a stop condition (`wait()` with `stopCondition`, `waitUntil`).

A method replaced on a class of the library (`VMobject.prototype.getSubpaths =
...`) makes every segment one of these, unless the new function has `hashExtra`.

`scene.onLog` gets a message of level `"cache"` with the reason for each. To
have such a segment cached, say what the code depends on:

```ts
mob.addUpdater((m, dt) => m.rotate(speed * dt), { hashExtra: () => `${speed}` });

const wave = Object.assign((x, y, z, t) => [x, y + height * t, z], { hashExtra: () => `${height}` });
scene.play(new Homotopy(wave, mob));

class Swing extends Animation {
  _hashExtra() { return `${this.angle}`; }
}
```

The text has to name everything the function uses that is not on screen, or a
changed value shows the old frames. An edit of the function itself or of a
method of the class is noticed. An edit of another function that it calls is
not: use `--flush_cache` after that.

`alwaysRotate`, `alwaysShift`, `always`, `followCamera()`, `ParticleSystem`,
`StreamLines` and `Clip` do this themselves.

Rate functions need nothing: the key has their values. They are called more
often than once per frame for that, so a rate function must give the same
value for the same time. One that does not makes its segment uncached.

Frames drawn outside `play()` and `wait()`, which is what `moveCamera()` and
your own calls of `scene.emitFrame()` do, are never cached.

### Limiting the cache size (`max_files_cached`)

The `partial/` directory keeps every segment it has ever rendered, so it grows
as a scene is edited. `max_files_cached` caps it:

```bash
ecmanim render scene.ts --max_files_cached 200
```

```jsonc
// manim.config.json
{ "max_files_cached": 200 }
```

From code: `render(scene, { maxFilesCached: 200 })`, the same option on
`renderParallel`, or `withConfig({ max_files_cached: 200 }, () => render(scene))`.

- **The default is no limit**, which is how the cache has always behaved.
  Manim CE defaults to 100 files; set that value yourself if you want CE's
  behaviour. Unset, `null`, `-1` and `Infinity` all mean no limit; any other
  value must be a non-negative integer.
- When a limit is set, a render deletes the least recently used partials after
  it has written its output, until at most `n` files remain. "Used" is the
  file's modification time: a render with a limit set refreshes the time of
  every partial it uses, including the ones it reused.
- A render never deletes the partials of the video it has just written, so a
  scene with more segments than the limit still renders and still reuses all
  of its segments next time; the directory then holds more than `n` files.
- Only files with the names that a render gives its partials are counted and
  deleted, not another movie in that directory.
- The cache is one directory per output directory, shared by every scene
  written there. The limit counts all of them. Do not set a limit on renders
  that run at the same time into one output directory: one may delete a
  partial the other is about to use.
- Renders that had no limit set do not refresh modification times, so their
  partials look older than they are to a later render that has a limit.
- With `--workers`, pruning runs once in the main process after the final
  concat; worker threads never delete cache files.
- It does not apply with `--disable_caching` or `-n`, which do not use the
  cache.

To empty the cache, use `--flush_cache` or `flushCache()`. From code,
`prunePartialCache(cacheDir, maxFiles, keep?)` in `@johnhenry/ecmanim/node`
runs the same pruning on a directory. `ecmanim cache list` shows what is in the
cache and `ecmanim cache clear` empties it without a render ([`cache`](#cache)).

The render summary reports how many partials were reused.

### Draft encodes

`--draft` (API: `render(scene, { draft: true })`) encodes `mp4` with x264's
`ultrafast` preset at CRF 28 instead of `medium` at CRF 18. The frames drawn are
the same; only the encode is quicker and lossier, so it helps most on large
frames. `--encoder_preset`, `--crf` and `--threads` (API: `encoderPreset`, `crf`,
`threads`) set each value on its own, and work with `--workers`.

- A preset or CRF other than the default gets its own partial files, so a draft
  never reuses a full-quality segment and a full-quality render never picks up a
  draft one. `--threads` does not change the cache key.
- `--draft`, `--encoder_preset` and `--crf` apply to `mp4` only. `webm`, `mov`,
  `gif`, the PNG outputs and `--encoder js` ignore them.
- They are not read from `manim.config.{js,json}`, and `renderGL` (the
  headless-Chrome WebGL path) does not take them.
- A bad value (an unknown preset, a CRF outside 0 to 51) is refused before
  rendering starts.

---

## Sections

`scene.nextSection(name, type?, skipAnimations?)` marks section boundaries (the
starter from `init` shows one). With `--save_sections` (or `save_sections` in the
config), in addition to the full video, each section is written to
`media/sections/<name>.<ext>` alongside a `<Scene>.json` index in manim's
sections format (`[{ name, type, video, id, … }]`).
