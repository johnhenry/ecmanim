// Watermark overlay for rendered video (Node/ffmpeg): burn a text or image
// watermark into a finished video via an ffmpeg filter, in place. Node-only.

import { filterNumber, filterValue } from "./ffmpeg_args.ts";
import { logMessage } from "./log.ts";

export type WatermarkPosition =
  | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "center";

export interface WatermarkConfig {
  /** Watermark text, drawn as it is, except for `%{pts}`, `%{n}`, `%{localtime}`, `%{gmtime}` and `%{pict_type}`, which ffmpeg's drawtext expands. */
  text?: string;
  /** Watermark image path (overlay). Takes precedence over text if both set. */
  image?: string;
  position?: WatermarkPosition;
  opacity?: number;     // 0..1 (default 0.6)
  fontSize?: number;    // px for text (default 36)
  color?: string;       // text color (default white)
  margin?: number;      // px from the edge (default 24)
}

// Text watermarks need ffmpeg's `drawtext` filter, which requires an ffmpeg
// build with libfreetype compiled in. Homebrew's default `ffmpeg` formula on
// macOS omits it (the separate `ffmpeg-full` formula has it); most Linux
// distro packages include it by default. Image watermarks use `overlay` +
// `colorchannelmixer`, which are always-built-in filters, so they need no gate.
let drawtextAvailable: boolean | null = null;
export async function ffmpegHasDrawtext(): Promise<boolean> {
  if (drawtextAvailable !== null) return drawtextAvailable;
  const { execFile } = await import("node:child_process");
  drawtextAvailable = await new Promise<boolean>((resolve) => {
    execFile("ffmpeg", ["-filters"], (err, stdout) => resolve(!err && /drawtext/.test(stdout)));
  });
  return drawtextAvailable;
}

function posExpr(position: WatermarkPosition, margin: number, kind: "text" | "image"): { x: string; y: string } {
  // For drawtext the box is text_w/text_h; for overlay it's overlay_w/overlay_h.
  const w = kind === "text" ? "text_w" : "overlay_w";
  const h = kind === "text" ? "text_h" : "overlay_h";
  const m = margin;
  switch (position) {
    case "top-left": return { x: `${m}`, y: `${m}` };
    case "top-right": return { x: `W-${w}-${m}`, y: `${m}` };
    case "bottom-left": return { x: `${m}`, y: `H-${h}-${m}` };
    case "center": return { x: `(W-${w})/2`, y: `(H-${h})/2` };
    case "bottom-right":
    default: return { x: `W-${w}-${m}`, y: `H-${h}-${m}` };
  }
}

// The expansions that only print a value. The others are drawn as they are
// written: `%{e:...}` and `%{eif:...}` evaluate an expression, which may never end.
const EXPANSION = /%\{(?:pts|n|frame_num|localtime|gmtime|pict_type)(?::[^{}]*)?\}/g;

/** The text for drawtext with `expansion=normal`: only an {@link EXPANSION} keeps its meaning. */
function expandable(text: string): string {
  const escape = (s: string): string => s.replace(/[\\%]/g, "\\$&");
  let out = "", at = 0;
  for (const m of text.matchAll(EXPANSION)) {
    out += escape(text.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + escape(text.slice(at));
}

/**
 * Apply a watermark to `videoPath` in place (via a temp file + rename).
 * `transparent: true` keeps the alpha channel of a `.mov` or `.webm`; render()
 * sets it when the background is transparent.
 */
export async function applyWatermark(videoPath: string, config: WatermarkConfig, options: { transparent?: boolean } = {}): Promise<void> {
  const { spawn } = await import("node:child_process");
  const { existsSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { resolve: absolute, join } = await import("node:path");
  videoPath = absolute(videoPath); // a name that starts with "-" is not an option
  const position = config.position ?? "bottom-right";
  // These go into the filter graph, which has its own syntax.
  const opacity = filterNumber("watermark opacity", config.opacity ?? 0.6);
  const margin = filterNumber("watermark margin", config.margin ?? 24);
  const fontSize = filterNumber("watermark fontSize", config.fontSize ?? 36);
  const tmp = videoPath.replace(/(\.[^.]+)$/, ".wm$1");

  const alpha = options.transparent
    ? (await import("../renderer/ffmpeg.ts")).keepAlphaArgs(videoPath)
    : { input: [], output: [], filter: undefined };
  const keepsAlpha = alpha.output.length > 0 || alpha.filter !== undefined;
  const last = alpha.filter ? `,${alpha.filter}` : "";
  let args: string[];
  let cwd: string | undefined;
  if (config.image) {
    const { x, y } = posExpr(position, margin, "image");
    // Scale the logo alpha by opacity, then overlay.
    const filter = `[1:v]format=rgba,colorchannelmixer=aa=${opacity}[wm];[0:v][wm]overlay=${x}:${y}${keepsAlpha ? ":format=rgb" : ""}${last}`;
    args = ["-y", ...alpha.input, "-i", videoPath, "-i", config.image, "-filter_complex", filter, ...alpha.output, "-c:a", "copy", tmp];
  } else {
    if (!(await ffmpegHasDrawtext())) {
      logMessage("WARNING",
        "applyWatermark: this ffmpeg build has no `drawtext` filter (needs libfreetype) — " +
        "skipping the text watermark; the video is otherwise unchanged. " +
        "On macOS, `brew install ffmpeg-full` has it; most Linux ffmpeg packages include it by default.",
      );
      return;
    }
    const { x, y } = posExpr(position, margin, "text");
    const text = String(config.text ?? "");
    // The text goes through a file, so that no character of it is read as a
    // part of the filter. ffmpeg runs in the folder of that file: a path in the
    // filter would have to be escaped as well.
    const expand = text.search(EXPANSION) >= 0;
    cwd = mkdtempSync(join((await import("node:os")).tmpdir(), "ecmanim-watermark-"));
    (await import("../renderer/leftovers.ts")).isTemporary(cwd);
    writeFileSync(join(cwd, "text.txt"), expand ? expandable(text) : text);
    const color = filterValue(`${config.color ?? "white"}@${opacity}`);
    const draw = `drawtext=textfile=text.txt:expansion=${expand ? "normal" : "none"}:fontcolor=${color}:fontsize=${fontSize}:x=${x}:y=${y}:box=0`;
    args = ["-y", ...alpha.input, "-i", videoPath, "-vf", draw + last, ...alpha.output, "-c:a", "copy", tmp];
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const ff = spawn("ffmpeg", ["-v", "error", ...args], { stdio: ["ignore", "inherit", "inherit"], cwd });
      ff.on("error", reject);
      ff.on("close", (code: number) => (code === 0 ? resolve() : reject(new Error("watermark ffmpeg exited " + code))));
    });
  } finally {
    if (cwd) rmSync(cwd, { recursive: true, force: true });
  }
  if (existsSync(tmp)) await (await import("../renderer/ffmpeg.ts")).giveName(tmp, videoPath);
}
