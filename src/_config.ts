// A ManimConfig-style layered configuration object, mirroring the structure of
// ManimCommunity's `manim._config`. There is a single mutable `config` object
// holding the defaults; `resolveConfig(overrides)` produces a plain merged
// snapshot (defaults < config-file < overrides) that the render pipeline reads.
//
// The layering order is:
//   1. hard-coded DEFAULTS (below)
//   2. `config` (the mutable process-wide defaults — may be mutated by a loaded
//      config file or by the CLI)
//   3. per-call `overrides` passed to resolveConfig()
//
// Field names use manim's snake_case where manim uses them (output_dir,
// disable_caching, save_last_frame, from/upto_animation_number) but also keep
// the camelCase ergonomics used elsewhere in this port. resolveConfig()
// normalizes so both spellings resolve to the same value.

import { QUALITIES } from "./core/constants.ts";
import type { Quality } from "./core/constants.ts";
import { findQuality } from "./core/quality.ts";
import { LOG_LEVELS, logMessage } from "./core/log.ts";
import type { LogLevel } from "./core/log.ts";

/** Quality presets mirroring manim's -ql / -qm / -qh / -qk / -qp flags: `QUALITIES` under its name here. */
export const QUALITY_PRESETS: Record<string, Quality> = QUALITIES;

/** Shape of a resolved config snapshot. */
export interface ManimConfig {
  quality: string;
  pixelWidth: number;
  pixelHeight: number;
  fps: number;
  background: string;
  format: string; // mp4 | webm | gif | mov | png | png-sequence
  output_dir: string;
  disable_caching: boolean;
  transparent: boolean;
  save_last_frame: boolean;
  from_animation_number: number | null;
  upto_animation_number: number | null;
  save_sections: boolean;
  renderer: string; // canvas | webgl
  /**
   * Cap on the files kept in `<output dir>/partial`; a render that has it set
   * deletes the least recently used partials beyond it. Absent, `null` or `-1`
   * (the default) means no limit. Manim CE defaults to 100.
   */
  max_files_cached?: number | null;
  /**
   * How play()/wait() lengths become frame counts, for scenes that do not set
   * `frameRounding` themselves: `"segment"` (each rounds its own length) or
   * `"grid"` (each ends on the scene clock's frame grid, so the video and the
   * audio placed at `scene.time` stay together). Absent: `"segment"`.
   */
  frame_rounding?: "segment" | "grid";
  /** Draw every frame, to see that the scene works, and write no file. Absent: false. */
  dry_run?: boolean;
  /** Digits of the frame number in the names of a png or svg sequence. Absent: 6. Manim CE has 4. */
  zero_pad?: number;
  /** Where to write, as `-o` and `output` say. Absent or empty: a name in `output_dir`. */
  output_file?: string | null;
  /** Alpha of the background, 0 to 1. Below 1 is like `transparent`, with this much of the background. Absent: 1. */
  background_opacity?: number;
  /** The lowest level of the messages that are printed: "DEBUG", "INFO", "WARNING", "ERROR" or "CRITICAL". Absent: "INFO". */
  verbosity?: string;
  /** A bar in the terminal for each play() and wait(): "display" (it goes when it is done), "leave" (it stays) or "none". Absent: "none". */
  progress_bar?: "none" | "display" | "leave";
  /** Also write the messages of a render to `<log_dir>/<name of the output>.log`, one JSON object a line. Absent: false. */
  log_to_file?: boolean;
  /** Absent: `logs`, next to the output. */
  log_dir?: string | null;
  /** Seed of the random numbers of a scene that has none of its own, see `random()`. Absent or null: other ones each time. */
  seed?: number | null;
  [key: string]: any;
}

/** Hard-coded defaults (layer 1). */
const DEFAULTS: ManimConfig = {
  quality: "medium",
  pixelWidth: 1280,
  pixelHeight: 720,
  fps: 30,
  background: "#000000",
  format: "mp4",
  output_dir: "media",
  disable_caching: false,
  transparent: false,
  save_last_frame: false,
  from_animation_number: null,
  upto_animation_number: null,
  save_sections: false,
  renderer: "canvas",
};

/**
 * The mutable, process-wide defaults object (layer 2). Mutating this changes the
 * defaults for subsequent resolveConfig() calls — this is what loadConfigFile()
 * and the CLI mutate. Mirrors `manim.config`.
 */
export const config: ManimConfig = { ...DEFAULTS };

/** Reset `config` back to the hard-coded defaults. */
export function resetConfig(): ManimConfig {
  for (const k of Object.keys(config)) delete (config as any)[k];
  Object.assign(config, DEFAULTS);
  return config;
}

/**
 * Run `fn` with `overrides` merged into the process-wide `config`, then put
 * `config` back exactly as it was (manim's `tempconfig`). The restore also
 * happens when `fn` throws; when `fn` returns a promise, it happens once the
 * promise settles, and the same promise outcome is passed through. Returns
 * what `fn` returns.
 *
 * `overrides` may use snake_case or camelCase names, and a `quality` preset
 * expands to dimensions and fps unless the overrides give those, as in a
 * config file. Changes `fn` itself makes to `config` are undone too.
 *
 * `config` is one shared object: two overlapping async `withConfig()` calls
 * see each other's values, so run them one after the other.
 */
export function withConfig<T>(overrides: Record<string, any>, fn: () => T): T {
  const saved = { ...config };
  const restore = (): void => {
    for (const k of Object.keys(config)) delete (config as any)[k];
    Object.assign(config, saved);
  };
  let result: T;
  try {
    const norm = normalizeKeys(overrides ?? {});
    applyQuality(config, norm);
    Object.assign(config, norm);
    result = fn();
  } catch (err) {
    restore();
    throw err;
  }
  if (result != null && typeof (result as any).then === "function") {
    return (result as any).then(
      (value: any) => { restore(); return value; },
      (err: any) => { restore(); throw err; },
    ) as T;
  }
  restore();
  return result;
}

// Map alternate (snake_case <-> camelCase) spellings so a config file / override
// may use either.
const ALIASES: Record<string, string> = {
  pixel_width: "pixelWidth",
  pixel_height: "pixelHeight",
  frame_rate: "fps",
  disableCaching: "disable_caching",
  saveLastFrame: "save_last_frame",
  fromAnimationNumber: "from_animation_number",
  uptoAnimationNumber: "upto_animation_number",
  outputDir: "output_dir",
  saveSections: "save_sections",
  maxFilesCached: "max_files_cached",
  frameRounding: "frame_rounding",
  dryRun: "dry_run",
  zeroPad: "zero_pad",
  outputFile: "output_file",
  backgroundOpacity: "background_opacity",
  progressBar: "progress_bar",
  logToFile: "log_to_file",
  logDir: "log_dir",
  bg: "background",
};

function normalizeKeys(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[ALIASES[k] ?? k] = v;
  }
  return out;
}

/** Apply a quality preset's dimensions/fps unless explicitly overridden. */
function applyQuality(target: ManimConfig, source: Record<string, any>): void {
  const q = findQuality(source.quality);
  if (q) {
    // Only fill fields the source did not itself specify.
    if (source.pixelWidth === undefined) target.pixelWidth = q.pixelWidth;
    if (source.pixelHeight === undefined) target.pixelHeight = q.pixelHeight;
    if (source.fps === undefined) target.fps = q.fps;
  }
}

/**
 * Produce a resolved config snapshot: DEFAULTS < config < overrides.
 * `overrides` may use either snake_case or camelCase field names.
 */
export function resolveConfig(overrides: Record<string, any> = {}): ManimConfig {
  const merged: ManimConfig = { ...DEFAULTS, ...config };
  const ov = normalizeKeys(overrides);

  // If a quality is being set (by config or override) and dimensions were not
  // explicitly provided, derive them from the preset.
  const effectiveQuality = ov.quality ?? merged.quality;
  if (findQuality(effectiveQuality)) {
    merged.quality = effectiveQuality;
    // config-level explicit dims win unless override provides them.
    applyQuality(merged, { quality: effectiveQuality, ...ov });
  }

  Object.assign(merged, ov);
  return merged;
}

/** The keys of Manim CE's `[CLI]` section that mean something here, and their names here. */
const CFG_KEYS: Record<string, string> = {
  quality: "quality", pixel_width: "pixelWidth", pixel_height: "pixelHeight", frame_rate: "fps", format: "format",
  background_color: "background", background_opacity: "background_opacity", transparent: "transparent",
  media_dir: "output_dir", output_file: "output_file", save_last_frame: "save_last_frame", save_sections: "save_sections",
  from_animation_number: "from_animation_number", upto_animation_number: "upto_animation_number",
  disable_caching: "disable_caching", max_files_cached: "max_files_cached", zero_pad: "zero_pad", dry_run: "dry_run", seed: "seed",
  verbosity: "verbosity", progress_bar: "progress_bar", log_to_file: "log_to_file", log_dir: "log_dir",
};
const CFG_TEXT = new Set(["quality", "format", "background_color", "media_dir", "output_file", "verbosity", "progress_bar", "log_dir"]);
const CFG_BOOLEANS = new Set(["dry_run", "log_to_file"]);
const CFG_FLAGS: Record<string, boolean> = { true: true, yes: true, on: true, 1: true, false: false, no: false, off: false, 0: false };

/** Read the `[CLI]` section of a `manim.cfg`, as Python's configparser does. `unused`: the keys that there is nothing for. */
function parseManimCfg(text: string): { settings: Record<string, any>; unused: string[] } {
  const settings: Record<string, any> = {}, unused: string[] = [];
  let section = "";
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (/^\s*(?:[#;]|$)/.test(line)) continue;
    const head = /^\[([^\]]*)\]/.exec(line);
    if (head) { section = head[1]; continue; }
    if (section !== "CLI") continue;
    const at = line.search(/[=:]/);
    if (at < 1) continue;
    const key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    if (value === "") continue; // not set
    // CE's own default is {media_dir}/logs, and such a name in braces is nothing here.
    if (!Object.hasOwn(CFG_KEYS, key) || (key === "log_dir" && value.includes("{"))) { unused.push(key); continue; }
    const flag = value.toLowerCase();
    // A value that cannot be read stays as it is: the error of the render names it.
    settings[CFG_KEYS[key]] = key === "quality" ? value.replace(/_quality$/, "")
      : CFG_TEXT.has(key) ? value
      : typeof (DEFAULTS as any)[CFG_KEYS[key]] === "boolean" || CFG_BOOLEANS.has(key) ? (Object.hasOwn(CFG_FLAGS, flag) ? CFG_FLAGS[flag] : value)
      : Number.isFinite(Number(value)) ? Number(value) : value;
  }
  return { settings, unused };
}

/**
 * Load a `manim.config.{js,json}` (or a caller-supplied path) and merge it INTO
 * the mutable `config` object (layer 2). Returns the mutated `config`. If no
 * file is found, returns `config` unchanged. Field names may be snake_case or
 * camelCase; a quality preset expands to dimensions/fps. A path that ends in
 * `.cfg` is a `manim.cfg` of Manim CE: what its `[CLI]` section says is used
 * where there is something like it here.
 */
export async function loadConfigFile(path?: string): Promise<ManimConfig> {
  const { resolve } = await import("node:path");
  const { existsSync, readFileSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");

  const candidates = path
    ? [path]
    : ["manim.config.js", "manim.config.mjs", "manim.config.json"];

  let found: string | null = null;
  for (const c of candidates) {
    const p = resolve(c);
    if (existsSync(p)) { found = p; break; }
  }
  if (!found) return config;

  let raw: any;
  if (found.endsWith(".cfg")) {
    const { settings, unused } = parseManimCfg(readFileSync(found, "utf8"));
    if (unused.length) logMessage("WARNING", `[ecmanim] ${path}: not used: ${unused.join(", ")}`);
    raw = settings;
  } else if (found.endsWith(".json")) {
    raw = JSON.parse(readFileSync(found, "utf8"));
  } else {
    const mod = await import(pathToFileURL(found).href);
    raw = mod.default ?? mod;
  }
  // A config module may nest the settings under `config` (alongside `plugins`).
  const settings = raw?.config && typeof raw.config === "object" ? raw.config : raw;
  const norm = normalizeKeys(settings);
  applyQuality(config, norm);
  Object.assign(config, norm);
  return config;
}

/** What a render takes from `config`, checked. */
export interface RenderConfig {
  pixelWidth: number;
  pixelHeight: number;
  fps: number;
  format: string;
  transparent: boolean;
  save_last_frame: boolean;
  from_animation_number?: number;
  upto_animation_number?: number;
  output_dir: string;
  renderer: string;
  dry_run: boolean;
  zero_pad: number;
  output_file?: string;
  background_opacity: number;
  verbosity: LogLevel;
  progress_bar: "none" | "display" | "leave";
  log_to_file: boolean;
  log_dir?: string;
}

/**
 * The values of `config` that decide what a render writes. `null` means not
 * set, and an `upto_animation_number` of -1 means to the end, as in Manim CE.
 * Reading a value that cannot be used throws a TypeError that names the key, so
 * a render does not stop for one it does not need.
 */
export function renderConfig(): RenderConfig {
  const read = (key: string, allowed: string, ok: (value: any) => boolean): any => {
    const value = config[key] ?? undefined;
    if (value === undefined || ok(value)) return value;
    const got = typeof value === "number" ? String(value) : JSON.stringify(value) ?? typeof value;
    throw new TypeError(`config: ${key} must be ${allowed}, got ${got}`);
  };
  const flag = (key: string): boolean => read(key, "true or false", (v) => typeof v === "boolean") ?? false;
  const pixels = (key: "pixelWidth" | "pixelHeight"): number =>
    read(key, "a whole number of pixels from 1", (v) => Number.isInteger(v) && v > 0) ?? DEFAULTS[key];
  return {
    get pixelWidth() { return pixels("pixelWidth"); },
    get pixelHeight() { return pixels("pixelHeight"); },
    get fps() { return read("fps", "a number above 0", (v) => Number.isFinite(v) && v > 0) ?? DEFAULTS.fps; },
    get format() { return read("format", 'the name of a format, such as "mp4", "webm", "gif", "mov" or "png"', (v) => typeof v === "string" && v.trim() !== "") ?? DEFAULTS.format; },
    get transparent() { return flag("transparent") || this.background_opacity < 1; },
    get save_last_frame() { return flag("save_last_frame"); },
    get from_animation_number() { return read("from_animation_number", "a whole number from 0", (v) => Number.isInteger(v) && v >= 0); },
    get upto_animation_number() {
      const upto = read("upto_animation_number", "a whole number from 0, or -1 for the end", (v) => Number.isInteger(v) && v >= -1);
      return upto === -1 ? undefined : upto;
    },
    get output_dir() { return read("output_dir", "the path of a folder", (v) => typeof v === "string") ?? DEFAULTS.output_dir; },
    get renderer() { return read("renderer", '"canvas" or "webgl"', (v) => v === "canvas" || v === "webgl") ?? DEFAULTS.renderer; },
    get dry_run() { return flag("dry_run"); },
    get zero_pad() { return read("zero_pad", "a whole number from 0 to 20", (v) => Number.isInteger(v) && v >= 0 && v <= 20) ?? 6; },
    get output_file() { return read("output_file", "the path of a file", (v) => typeof v === "string") || undefined; },
    get background_opacity() { return read("background_opacity", "a number from 0 to 1", (v) => typeof v === "number" && v >= 0 && v <= 1) ?? 1; },
    get verbosity() { return (read("verbosity", `one of ${LOG_LEVELS.join(", ")}`, (v) => LOG_LEVELS.includes(String(v).toUpperCase() as LogLevel)) ?? "INFO").toUpperCase(); },
    get progress_bar() { return read("progress_bar", '"none", "display" or "leave"', (v) => ["none", "display", "leave"].includes(v)) ?? "none"; },
    get log_to_file() { return flag("log_to_file"); },
    get log_dir() { return read("log_dir", "the path of a folder", (v) => typeof v === "string") || undefined; },
  };
}

/** Serialize the current default config to a JSON string (for `cfg` CLI). */
export function configToJSON(cfg: ManimConfig = config): string {
  return JSON.stringify(cfg, null, 2);
}
