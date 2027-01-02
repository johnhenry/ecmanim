// What is added to a finished video file: the scene's sounds and its section
// videos. render() does it after its last frame, renderParallel() after it has
// joined the segments of its workers.

/// <reference types="node" />
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Scene } from "../scene/Scene.ts";
import { backgroundAlpha } from "../core/background.ts";
import { filterNumber } from "../core/ffmpeg_args.ts";
import { applyWatermark } from "../core/watermark.ts";
import type { WatermarkConfig } from "../core/watermark.ts";
import { partialExtension } from "../core/render_format.ts";
import { giveName, keepAlphaArgs, runFfmpeg } from "./ffmpeg.ts";
import { isTemporary } from "./leftovers.ts";
import { serializeSrt } from "../captions/captions.ts";
import { logMessage } from "../core/log.ts";

/** Whether the frames of a scene can have alpha, so that a second encode has to keep it. */
const hasAlpha = (scene: Scene): boolean => backgroundAlpha((scene.camera as any)?.background) < 1;

/**
 * In this order; the watermark is not in the section files. `flattened`: the
 * frames were blended over the background (frameEncoding().flatten).
 */
export async function addSoundAndSections(scene: Scene, outPath: string, options: { format: string; saveSections: boolean; watermark?: WatermarkConfig; flattened: boolean; verbose: boolean; span?: { from: number; to: number } }): Promise<void> {
  /** The part of the scene that is in the video, in seconds of the scene. */
  const { from, to } = options.span ?? { from: 0, to: Infinity };
  const { format, saveSections, watermark, flattened, verbose } = options;
  if (format === "gif" && flattened && hasAlpha(scene)) {
    logMessage("WARNING", "warning: the background became transparent inside construct(); give it to the render for a transparent gif.");
  }
  if (scene.sounds?.length) {
    if (format === "gif") logMessage("WARNING", "note: a gif has no sound; the sounds of the scene are left out.");
    else await muxAudio(outPath, scene.sounds, format, verbose);
  }
  // In the order of their time, and only what is seen: a player can stop reading at an entry without length.
  const startMs = from * 1000, lengthMs = (to - from) * 1000;
  const lines = (scene.subcaptions ?? [])
    .map((c) => ({ ...c, startMs: Math.max(0, c.startMs - startMs), endMs: Math.min(lengthMs, c.endMs - startMs) }))
    .filter((c) => Math.round(c.endMs) > Math.round(c.startMs))
    .sort((a, b) => a.startMs - b.startMs);
  if (lines.length) {
    const path = outPath.replace(/\.[^./\\]+$/, "") + ".srt";
    writeFileSync(path, serializeSrt(lines));
    logMessage("INFO", `✓ Wrote ${lines.length} subcaption(s) -> ${path}`, verbose);
  }
  if (saveSections) await writeSections(scene, outPath, format, verbose);
  if (watermark) await applyWatermark(outPath, watermark, { transparent: hasAlpha(scene) });
}

// Write each section to media/sections/<name>.<ext> and a <Scene>.json index in
// manim's sections format: [{ name, type, video, id, ... }].
async function writeSections(scene: Scene, outPath: string, format: string, verbose: boolean): Promise<void> {
  scene.finalizeSections();
  if (!scene.sections || scene.sections.length === 0) return;
  // The sections of a gif are mp4 files, which cannot hold its alpha.
  const clearGif = format === "gif" && hasAlpha(scene);
  const ext = clearGif ? "gif" : partialExtension(format);
  const sectionsDir = join(dirname(outPath), "sections");
  mkdirSync(sectionsDir, { recursive: true });
  const sceneName = basename(outPath).replace(/\.[^.]+$/, "");
  const fps = scene.fps;
  const index: any[] = [];
  for (const sec of scene.sections) {
    const videoName = `${sceneName}_${String(sec.id).padStart(4, "0")}.${ext}`;
    const videoPath = join(sectionsDir, videoName);
    const start = sec.startFrame / fps;
    const dur = Math.max(0, (sec.endFrame - sec.startFrame) / fps);
    // Extract the section's time range from the full output (re-encode to be safe).
    const alpha = hasAlpha(scene) ? keepAlphaArgs(outPath) : { input: [], output: [], filter: undefined };
    const args = ["-y", ...alpha.input, "-ss", String(start), "-i", outPath, "-t", String(dur || 1 / fps), ...(alpha.filter ? ["-vf", alpha.filter] : []), ...alpha.output, videoPath];
    await runFfmpeg(args, verbose, false);
    index.push({
      name: sec.name,
      type: sec.type,
      video: videoName,
      codec_name: clearGif ? "gif" : format === "webm" ? "vp9" : format === "mov" ? "prores" : "h264",
      width: scene.camera?.pixelWidth ?? 0,
      height: scene.camera?.pixelHeight ?? 0,
      avg_frame_rate: `${fps}/1`,
      duration: dur,
      nb_frames: sec.endFrame - sec.startFrame,
      id: sec.id,
    });
  }
  writeFileSync(join(sectionsDir, `${sceneName}.json`), JSON.stringify(index, null, 2));
  logMessage("INFO", `✓ Wrote ${index.length} section(s) -> ${sectionsDir}`, verbose);
}

/**
 * @internal The ffmpeg filters that delay, scale and mix the sounds. Input 0 is
 * the video, and the sounds follow it.
 *
 * `all=1` delays every channel. A list of delays leaves the channels after it
 * where they are, so a 5.1 sound was heard from the start as well (#480).
 *
 * `adelay` may send its silence before it has read any sound. That silence then
 * has no time, or one far below zero, and all of the sound track but its last
 * bit was lost, now and then, with exit code 0 (#461). `asetpts` gives such
 * silence its time: the number of samples before it.
 */
export function soundFilters(sounds: any[]): { filter: string; label: string } {
  const filters = sounds.map((s, i) => {
    const d = Math.max(0, Math.round(filterNumber("sound time", s.time ?? 0) * 1000));
    return `[${i + 1}:a]adelay=${d}:all=1,asetpts='if(gt(PTS,-1e12),PTS,N/SR/TB)',volume=${filterNumber("sound gain", s.gain ?? 1)}[a${i}]`;
  });
  if (sounds.length === 1) return { filter: filters[0], label: "[a0]" };
  return { filter: `${filters.join(";")};${sounds.map((_, i) => `[a${i}]`).join("")}amix=inputs=${sounds.length}:normalize=0[aout]`, label: "[aout]" };
}

// Overlay scheduled audio clips onto a rendered video with ffmpeg (delay each to
// its start time, apply gain, mix, and remux keeping the video stream as-is).
async function muxAudio(videoPath: string, sounds: any[], format: string, verbose: boolean) {
  const inputs = ["-i", videoPath];
  for (const s of sounds) inputs.push("-i", resolve(s.file));
  const { filter, label } = soundFilters(sounds);
  const audioCodec = format === "webm" ? "libopus" : "aac";
  const tmp = videoPath.replace(/(\.[^.]+)$/, ".withaudio$1");
  isTemporary(tmp);

  const args = [
    "-y", ...inputs,
    "-filter_complex", filter,
    "-map", "0:v", "-map", label,
    "-c:v", "copy", "-c:a", audioCodec, tmp,
  ];
  await new Promise<void>((res, rej) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "inherit", verbose ? "inherit" : "ignore"] });
    ff.on("close", (code: number) => (code === 0 ? res() : rej(new Error("ffmpeg audio mux exited " + code))));
    ff.on("error", rej);
  });
  await giveName(tmp, videoPath);
}
