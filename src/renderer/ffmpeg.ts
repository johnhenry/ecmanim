// Shared ffmpeg helpers for the Node backends. Both the sequential renderer
// (node.ts) and the parallel segment renderer (node-parallel.ts) drive ffmpeg
// the same way, so these live in one leaf module to keep partial-movie files
// byte-compatible across both cache paths. Node-only (spawns the `ffmpeg` CLI).

/// <reference types="node" />
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, rmSync, readdirSync, renameSync, statSync } from "node:fs";
import { dirname, join, extname, basename } from "node:path";
import { threadId } from "node:worker_threads";
import { DEFAULT_CRF, DEFAULT_ENCODER_PRESET } from "../core/encoder_settings.ts";
import type { EncoderSettings } from "../core/encoder_settings.ts";
import { filterNumber } from "../core/ffmpeg_args.ts";
import { hasTempFilesIn, isTemporary, processMark } from "./leftovers.ts";

// The encoders that keep an alpha channel.
const VP9_ALPHA = ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30"];
const PRORES_ALPHA = ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le"];
// Lossless, for the cached segments of a transparent gif.
const RGBA_MOV = ["-c:v", "qtrle", "-pix_fmt", "argb"];
/** One palette for the whole gif, with a transparent entry when a frame needs it. */
const GIF_PALETTE = "split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse";
export const gifFilter = (fps: number): string => `fps=${filterNumber("fps", fps)},${GIF_PALETTE}`;

// Process- and thread-unique, monotonically-increasing suffix for temp partial
// files (see encodeFrames() below). worker_threads share one process.pid, so
// pid alone can't distinguish concurrent workers -- threadId does (0 = main
// thread, unique per Worker). The counter guards against two temp files from
// the SAME thread landing in the same call. The random tag in processMark is a
// filesystem-safety concern, not scene/animation content, so it doesn't touch
// this project's render-determinism contract.
let _tempFileCounter = 0;
function tempSuffix(): string {
  return `${processMark}-t${threadId}-${_tempFileCounter++}`;
}

// The temp path a caller should write to before giveName()-ing it into
// `outPath` (see encodeFrames() below for why: atomic rename is what makes
// concurrent readers only ever see "doesn't exist yet" or "fully written").
// Shared so every writer of a `outPath`-shaped file -- not just
// encodeFrames() -- can use the same safe write pattern instead of writing
// straight to the real output path.
export function tempPathFor(outPath: string): string {
  const ext = extname(outPath);
  const stem = basename(outPath, ext);
  hasTempFilesIn(dirname(outPath));
  return join(dirname(outPath), `${stem}.tmp-${tempSuffix()}${ext}`);
}

/**
 * Remove the unfinished file of a render that failed. On Windows the system can hold it for a moment after its
 * ffmpeg has ended (#528). It is only a leftover: when it stays, that must not take the place of the error of the scene.
 * @internal
 */
export async function discard(path: string, remove: (path: string) => void = (p) => rmSync(p, { force: true })): Promise<void> {
  for (let left = 40; left > 0; left--) {
    try { return remove(path); } catch { await new Promise<void>((r) => setTimeout(r, 50)); }
  }
}

/**
 * Give a finished file its name. Windows refuses that while another program has one of the two files open, such as a
 * virus scanner that looks at the new one. So there it is tried for about a second before the error counts.
 * @internal
 */
export async function giveName(tempPath: string, path: string, rename: (from: string, to: string) => void = renameSync, platform: string = process.platform): Promise<void> {
  for (let left = platform === "win32" ? 20 : 0; ; left--) {
    try { return rename(tempPath, path); } catch (e: any) {
      if (left <= 0 || !["EPERM", "EBUSY", "EACCES"].includes(e?.code)) throw e;
    }
    await new Promise<void>((r) => setTimeout(r, 50));
  }
}

/** Remove the unfinished files in `dir` of a thread of this process that has ended: its ffmpeg may have made one while it was being stopped. */
export async function removeTempFilesOf(thread: number, dir: string): Promise<void> {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) if (f.includes(`.tmp-${processMark}-t${thread}-`)) await discard(join(dir, f));
}

// The ffmpeg argument vector for a frame encode reading PNGs (default) or
// straight-alpha RGBA from stdin. Pure. Codec/pixel-format is chosen by
// `format` ("webm" | "gif" | "mov" | otherwise mp4/h264). `encoderSettings`
// (see core/encoder_settings.ts) replaces the h264 preset / CRF and adds
// `-threads`; without it the arguments are exactly the long-standing defaults.
export function ffmpegEncodeArgs(
  { fps, pixelWidth, pixelHeight, outPath, format, inputFormat = "png", encoderSettings }: any,
): string[] {
  const settings: EncoderSettings = encoderSettings ?? {};
  const input = inputFormat === "rgba"
    ? ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${pixelWidth}x${pixelHeight}`,
      // @napi-rs/canvas's PNGs carry sRGB tags. Rawvideo has no header, so
      // supply the same input tags to preserve color-managed playback.
      "-color_range", "pc", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1"]
    : ["-f", "image2pipe"];
  const args = [
    "-y",
    ...input,
    "-framerate", String(fps),
    "-i", "-",
    "-s", `${pixelWidth}x${pixelHeight}`,
  ];
  if (format === "webm") {
    // VP9 with alpha (yuva420p) — transparent by default.
    args.push(...VP9_ALPHA);
  } else if (format === "gif") {
    args.push("-vf", gifFilter(fps));
  } else if (format === "rgba-mov") {
    args.push(...RGBA_MOV);
  } else if (format === "mov") {
    // ProRes 4444 preserves an alpha channel — the transparent-capable path.
    args.push(...PRORES_ALPHA);
  } else {
    // mp4 / h264. h264 cannot store alpha; transparency uses the .mov fallback.
    args.push(
      "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-preset", settings.encoderPreset ?? DEFAULT_ENCODER_PRESET,
      "-crf", String(settings.crf ?? DEFAULT_CRF),
      "-movflags", "+faststart",
    );
  }
  if (settings.threads !== undefined) args.push("-threads", String(settings.threads));
  args.push(outPath);
  return args;
}

/**
 * ffmpeg arguments to encode a finished video again with its alpha: `input` goes
 * before its `-i` (ffmpeg's own VP9 decoder drops alpha), `output` before the
 * output file, `filter` at the end of its video filter. Empty for a file type
 * that has no alpha.
 */
export function keepAlphaArgs(file: string): { input: string[]; output: string[]; filter?: string } {
  if (/\.gif$/i.test(file)) return { input: [], output: [], filter: GIF_PALETTE };
  if (/\.webm$/i.test(file)) return { input: ["-c:v", "libvpx-vp9"], output: VP9_ALPHA };
  if (/\.mov$/i.test(file)) return { input: [], output: PRORES_ALPHA };
  return { input: [], output: [] };
}

// Start an ffmpeg process for ffmpegEncodeArgs(). `transparent` is accepted for
// signature compatibility but unused here — transparency is decided upstream by
// picking the .mov (prores) container, since h264 cannot store an alpha channel.
export function startFfmpeg(opts: any) {
  return spawn("ffmpeg", ffmpegEncodeArgs(opts), { stdio: ["pipe", "inherit", opts.verbose ? "inherit" : "ignore"] });
}

/**
 * End an ffmpeg at once. On Windows the `ffmpeg` in the PATH is often a small launcher that starts the real one, as
 * Chocolatey installs it. Ending only the launcher leaves the real ffmpeg running: it finds its input closed, and
 * then writes the file that nobody wants, after it has been removed (#549). So there everything that it started ends too.
 * One that has ended by itself is left alone: another program can have its number by now.
 * @internal
 */
export function killFfmpeg(ff: Pick<ChildProcess, "pid" | "exitCode" | "signalCode" | "kill">): void {
  if (ff.exitCode !== null || ff.signalCode !== null) return;
  if (process.platform === "win32" && ff.pid !== undefined) {
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    if (spawnSync(taskkill, ["/pid", String(ff.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).status === 0) return;
  }
  ff.kill("SIGKILL");
}

// Await the write callback so at most one frame is pending, even for large
// RGBA buffers. The encoder owns the stream's error listener (see below).
export function writeToStream(stream: any, buf: any): Promise<void> {
  return new Promise<void>((res, rej) => {
    stream.write(buf, (error: Error | null | undefined) => error ? rej(error) : res());
  });
}

// The open encoders of this thread. One exit listener stops them all: with one
// each, more than 10 renders at once print a MaxListenersExceededWarning (#347).
const openEncoders = new Set<() => void>();
const stopEncoders = () => {
  for (const stop of openEncoders) { try { stop(); } catch { /* the others too */ } }
};
function addOpenEncoder(stop: () => void): void {
  if (openEncoders.size === 0) process.on("exit", stopEncoders);
  openEncoders.add(stop);
}
function removeOpenEncoder(stop: () => void): void {
  if (openEncoders.delete(stop) && openEncoders.size === 0) process.off("exit", stopEncoders);
}

// A streaming, atomic encoder. Attach lifecycle listeners immediately: ffmpeg
// can fail while construct() is still running or while a raw frame is writing.
// The completion promise resolves with an error rather than rejecting before
// finish() is awaited. abort() reaps the child BEFORE removing its temp file.
export function createFfmpegEncoder(opts: any) {
  const { outPath } = opts;
  mkdirSync(dirname(outPath), { recursive: true });
  const tempPath = tempPathFor(outPath);
  const ff = startFfmpeg({ ...opts, outPath: tempPath });
  let error: Error | undefined;
  let exited = false;
  let finished = false;
  // process.exit() in a scene, or a worker that ends early: nobody calls abort().
  const onExit = () => { killFfmpeg(ff); rmSync(tempPath, { force: true }); };
  addOpenEncoder(onExit);
  // In a worker of renderParallel(), ffmpeg does not keep the thread alive between
  // two frames, so a worker whose scene waits for something that never comes can
  // end, and be noticed: stayAwake() decides when. Any other render lives on.
  const keepAlive = (on: boolean) => {
    if (!opts.endWithWorker) return;
    for (const handle of [ff, ff.stdin as any]) on ? handle.ref?.() : handle.unref?.();
  };
  ff.on("error", (e) => { error ??= e; });
  ff.stdin.on("error", (e) => { error ??= e; });
  const closed = new Promise<Error | undefined>((resolve) => {
    ff.once("close", (code) => {
      exited = true;
      removeOpenEncoder(onExit);
      if (code !== 0) error ??= new Error("ffmpeg partial exited " + code);
      resolve(error);
    });
  });
  return {
    async write(frame: Uint8Array) {
      if (error) throw error;
      if (finished || exited) throw new Error("ffmpeg encoder is closed");
      if (opts.inputFormat === "rgba" && frame.byteLength !== opts.pixelWidth * opts.pixelHeight * 4) {
        throw new Error("RGBA frame size must equal pixelWidth * pixelHeight * 4");
      }
      keepAlive(true);
      try { await writeToStream(ff.stdin, frame); } finally { keepAlive(false); }
    },
    async finish() {
      if (finished) return;
      keepAlive(true);
      ff.stdin.end();
      const failure = await closed;
      if (failure) throw failure;
      await giveName(tempPath, outPath);
      finished = true;
    },
    async abort() {
      // SIGTERM can leave ffmpeg blocked on stdin on macOS. This output is
      // being discarded, so use unconditional termination and wait for close.
      keepAlive(true);
      if (!exited) killFfmpeg(ff);
      await closed;
      await discard(tempPath);
    },
  };
}

// Encode an array of PNG buffers (or RGBA with inputFormat: "rgba") to a file.
// Streaming renderers use createFfmpegEncoder directly to bound memory use.
//
// Writes to a TEMP path in the same directory and giveName() renames it to the
// real `outPath` only after ffmpeg exits 0 -- never straight to `outPath`.
// `partial/{hash}.{ext}` is a SHARED cache directory: node-parallel.ts's
// workers write into it concurrently for one render, and separate Node
// processes rendering DIFFERENT scenes at the same time (e.g. several parity
// demos rendered in parallel) can too. Writing directly to the final path let
// a concurrent reader's `existsSync(partialPath)` check see a file that was
// still mid-write -- reading it then returned truncated/incomplete content,
// or (if two segments happened to share a content hash, e.g. a false
// positive from a since-fixed hashing blind spot) one process's read could
// land mid-stream of a COMPLETELY UNRELATED render, splicing foreign footage
// into its own output (confirmed reproducible during the Reveal.js/Slidev
// campaign's parallel port wave). `rename()` on the same filesystem is
// atomic on POSIX (and effectively atomic in practice on Windows via
// fs.renameSync) -- a concurrent reader now only ever sees "doesn't exist
// yet" or "fully written," never a partial state.
export async function encodeFrames(frames: any[], opts: any): Promise<void> {
  const encoder = createFfmpegEncoder(opts);
  try {
    for (const buf of frames) await encoder.write(buf);
    await encoder.finish();
  } catch (err) {
    await encoder.abort();
    throw err;
  }
}

// Run a one-shot ffmpeg command. Resolves true on exit 0; on failure either
// rejects (throwOnFail) or resolves false so callers can attempt a fallback.
export function runFfmpeg(args: string[], verbose: boolean, throwOnFail = false): Promise<boolean> {
  return new Promise<boolean>((res, rej) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "inherit", verbose ? "inherit" : "ignore"] });
    ff.on("close", (code: number) => {
      if (code === 0) res(true);
      else if (throwOnFail) rej(new Error("ffmpeg exited " + code));
      else res(false);
    });
    ff.on("error", (e) => (throwOnFail ? rej(e) : res(false)));
  });
}

/** The first packets of a video: how many there are, up to `count`, and how many frames the first one is decoded before it is shown. */
async function firstPackets(file: string, count: number): Promise<{ count: number; delay: number }> {
  const text = await new Promise<string>((res) => {
    let out = "";
    const ff = spawn("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-frames:v", String(count), "-avoid_negative_ts", "disabled", "-f", "framecrc", "-"], { stdio: ["ignore", "pipe", "ignore"] });
    ff.stdout.on("data", (d) => (out += d));
    ff.on("error", () => res(""));
    ff.on("close", () => res(out));
  });
  // stream, decoding time, time, duration, size, checksum
  const packets = text.split("\n").filter((l) => /^\d/.test(l)).map((l) => l.split(",").map(Number));
  const [first] = packets;
  return { count: packets.length, delay: first && first[3] > 0 ? Math.round((first[2] - first[1]) / first[3]) : 0 };
}

/**
 * x264 decodes a video of three frames or more some frames ahead, for its B-frames, and a shorter one not.
 * When the first of the videos to join is such a short one, ffmpeg squeezes the decoding times of the others
 * to fit, and the file says that it is some frames shorter than it is (#500). Returns how many; 0 when they fit.
 */
async function delayMissing(partials: string[]): Promise<number> {
  if (!/\.mp4$/i.test(partials[0] ?? "")) return 0;
  const first = await firstPackets(partials[0], 3);
  if (first.count === 0 || first.count > 2) return 0;
  // The largest file has as much of it as any.
  const largest = partials.reduce((a, b) => (statSync(b).size > statSync(a).size ? b : a));
  return (await firstPackets(largest, 1)).delay - first.delay;
}

// Concatenate partial movie files into the final output using ffmpeg's concat
// demuxer (stream copy — no re-encode). Falls back to a re-encode concat if
// stream-copy fails (e.g. mismatched partials). With `filter` they are always
// encoded, through that video filter.
export async function concatPartials(partials: string[], outPath: string, verbose: boolean, filter?: string): Promise<void> {
  // The list is read line by line, with no escape for a line break.
  const broken = partials.find((p) => /[\r\n]/.test(p));
  if (broken !== undefined) throw new Error(`cannot join ${JSON.stringify(broken)}: the path contains a line break`);
  const listPath = outPath.replace(/\.[^.]+$/, "") + ".concat.txt";
  const body = partials.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n") + "\n";
  isTemporary(listPath);
  writeFileSync(listPath, body);
  const args = (how: string[]) => ["-y", "-f", "concat", "-safe", "0", "-i", listPath, ...how, outPath];
  const delay = filter ? 0 : await delayMissing(partials);
  // An ffmpeg without this filter joins them as they are.
  const ok = (delay > 0 && await runFfmpeg(args(["-c", "copy", "-bsf:v", `setts=pts=PTS-STARTPTS:dts=(N-${delay})*DURATION`]), verbose)) ||
    await runFfmpeg(args(filter ? ["-vf", filter] : ["-c", "copy"]), verbose, filter !== undefined);
  if (!ok) {
    // Re-encode fallback.
    const args2 = ["-y", "-f", "concat", "-safe", "0", "-i", listPath, outPath];
    await runFfmpeg(args2, verbose, true);
  }
  if (existsSync(listPath)) rmSync(listPath);
}

/** The finished video from the cached segments of a render, in play order. */
export async function joinPartials(partials: string[], outPath: string, options: { partialFormat: string; fps: number; verbose: boolean }): Promise<void> {
  const { partialFormat, fps, verbose } = options;
  if (partialFormat === "rgba-mov") await concatPartials(partials, outPath, verbose, gifFilter(fps));
  else if (partials.length === 1) await remuxCopy(partials[0], outPath, verbose);
  else await concatPartials(partials, outPath, verbose);
}

// Copy/remux a single partial to the final output (stream copy).
export async function remuxCopy(src: string, outPath: string, verbose: boolean): Promise<void> {
  const ok = await runFfmpeg(["-y", "-i", src, "-c", "copy", outPath], verbose);
  if (!ok) await runFfmpeg(["-y", "-i", src, outPath], verbose, true);
}

// --- ffmpeg version compatibility ---

// Parse the [major, minor] release from `ffmpeg -version`'s first line, e.g.
// "ffmpeg version 9.1 Copyright", "ffmpeg version 6.1.1-3ubuntu5",
// "ffmpeg version n7.1", "ffmpeg version 7.0.2-static". Returns null for
// builds that carry no release number (git snapshots such as
// "ffmpeg version N-118000-g…" or "ffmpeg version 2025-01-01-git-…").
export function parseFfmpegVersion(versionText: string): [number, number] | null {
  const m = /ffmpeg version n?(\d+)\.(\d+)/.exec(versionText);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Whether an ffmpeg of this version takes `-fps_mode` (added in 5.1). A null
// version (git snapshot) counts as modern: snapshots old enough to lack it
// predate 2022, while ffmpeg 9.0 and later no longer accept `-vsync`.
export function versionHasFpsMode(version: [number, number] | null): boolean {
  if (version == null) return true;
  const [major, minor] = version;
  return major > 5 || (major === 5 && minor >= 1);
}

// The output option that passes frames through with no duplication or drop:
// `-fps_mode passthrough` on ffmpeg >= 5.1, `-vsync 0` on older ones.
export function passthroughSyncArgs(hasFpsMode: boolean): string[] {
  return hasFpsMode ? ["-fps_mode", "passthrough"] : ["-vsync", "0"];
}

// Probe `ffmpeg -version` once per process. If the probe itself fails we
// assume a modern ffmpeg; the real command then reports the actual problem.
let _fpsModeProbe: Promise<boolean> | null = null;
export function ffmpegHasFpsMode(): Promise<boolean> {
  if (_fpsModeProbe) return _fpsModeProbe;
  _fpsModeProbe = new Promise<boolean>((res) => {
    let out = "";
    let ff;
    try {
      ff = spawn("ffmpeg", ["-hide_banner", "-version"], { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return res(true);
    }
    ff.stdout.on("data", (d) => (out += d));
    ff.on("error", () => res(true));
    ff.on("close", () => res(versionHasFpsMode(parseFfmpegVersion(out))));
  });
  return _fpsModeProbe;
}

// --- Video input probing / frame extraction (for VideoMobject; see video-node.ts) ---

// Metadata about a source clip, as returned by ffprobe.
export interface ProbeResult {
  duration: number;   // seconds
  width: number;      // px
  height: number;     // px
  fps: number;        // frames per second (avg_frame_rate, resolved from a fraction)
  hasAudio: boolean;  // true if the file carries at least one audio stream
}

// Parse a possibly-fractional rate string like "30000/1001" or "30/1" or "25".
// Returns 0 for empty / "0/0" so callers can fall back to a default.
function parseRate(s: string | undefined): number {
  if (!s) return 0;
  const m = String(s).split("/");
  if (m.length === 2) {
    const num = Number(m[0]);
    const den = Number(m[1]);
    if (!den || !Number.isFinite(num) || !Number.isFinite(den)) return 0;
    return num / den;
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
}

// Probe a media file with ffprobe, returning duration/dimensions/fps/hasAudio.
// Uses `-show_streams -show_format -of json` and reads the first video stream
// for geometry/fps; duration prefers format.duration, then the video stream's.
export function probeVideo(path: string): Promise<ProbeResult> {
  return new Promise<ProbeResult>((res, rej) => {
    const args = ["-v", "error", "-show_streams", "-show_format", "-of", "json", path];
    const pf = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    pf.stdout.on("data", (d) => (out += d));
    pf.stderr.on("data", (d) => (err += d));
    pf.on("error", rej);
    pf.on("close", (code: number) => {
      if (code !== 0) return rej(new Error("ffprobe exited " + code + (err ? ": " + err : "")));
      let json: any;
      try {
        json = JSON.parse(out);
      } catch (e: any) {
        return rej(new Error("ffprobe: unparseable JSON: " + e.message));
      }
      const streams: any[] = json.streams ?? [];
      const video = streams.find((s) => s.codec_type === "video");
      const hasAudio = streams.some((s) => s.codec_type === "audio");
      if (!video) return rej(new Error("ffprobe: no video stream in " + path));

      const width = Number(video.width) || 0;
      const height = Number(video.height) || 0;
      // Prefer avg_frame_rate; fall back to r_frame_rate; then 0 (caller defaults).
      const fps = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate) || 0;
      // Duration: format-level is most reliable across containers; then stream.
      const duration =
        Number(json.format?.duration) ||
        Number(video.duration) ||
        0;

      res({ duration, width, height, fps, hasAudio });
    });
  });
}

// Extract numbered PNG frames from `path` into `opts.dir` at `opts.fps`. Optional
// `scale` ([w,h] or a single width, height auto with -1) applies a scale filter;
// `start`/`end` trim via -ss/-to (input-side -ss for speed, output-side -to).
// Returns the sorted list of written PNG paths.
//
// Frames are named frame_000001.png, frame_000002.png, … (ffmpeg's %06d, 1-based).
export async function extractFrames(
  path: string,
  opts: { fps: number; scale?: [number, number] | number; dir: string; start?: number; end?: number; verbose?: boolean },
): Promise<string[]> {
  const { fps, scale, dir, start, end } = opts;
  mkdirSync(dir, { recursive: true });

  const filters: string[] = [`fps=${filterNumber("fps", fps)}`];
  if (scale != null) {
    const size = (value: unknown): number => filterNumber("scale", value);
    if (Array.isArray(scale)) filters.push(`scale=${size(scale[0])}:${size(scale[1])}`);
    else filters.push(`scale=${size(scale)}:-1`);
  }

  const args: string[] = ["-y"];
  // Input-side seek is fast (keyframe-accurate). For frame-accuracy we let the
  // fps filter resample, which is deterministic for a given (start, fps).
  if (start != null && start > 0) args.push("-ss", String(start));
  args.push("-i", path);
  if (end != null) {
    // -to is relative to the (already -ss'd) input timeline in modern ffmpeg when
    // -ss precedes -i; pass the clip end minus start as duration to be safe.
    const dur = start != null && start > 0 ? Math.max(0, end - start) : end;
    args.push("-t", String(dur));
  }
  args.push("-vf", filters.join(","));
  // Pass the fps filter's frames straight through to the image2 muxer (no
  // dup/drop) and number files by output order, not pts, so content hashing
  // is stable. The pass-through flag is spelled differently across ffmpeg
  // versions (`-vsync 0` before 5.1, `-fps_mode passthrough` from 5.1; ffmpeg
  // 9 rejects `-vsync`), so pick the one this ffmpeg understands.
  args.push(...passthroughSyncArgs(await ffmpegHasFpsMode()), "-frame_pts", "0");
  const pattern = join(dir, "frame_%06d.png");
  args.push(pattern);

  await runFfmpeg(args, opts.verbose === true, true);

  // Collect + sort the written PNGs.
  const files = readdirSync(dir)
    .filter((f) => /^frame_\d+\.png$/.test(f))
    .sort();
  return files.map((f) => join(dir, f));
}
