// What is added to a finished video file: the scene's sounds and its section
// videos. render() does it after its last frame, renderParallel() after it has
// joined the segments of its workers.

/// <reference types="node" />
import { spawn } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Scene } from "../scene/Scene.ts";
import { backgroundAlpha } from "../core/background.ts";
import { filterNumber } from "../core/ffmpeg_args.ts";
import { applyWatermark } from "../core/watermark.ts";
import type { WatermarkConfig } from "../core/watermark.ts";
import { partialExtension } from "../core/render_format.ts";
import { keepAlphaArgs, runFfmpeg } from "./ffmpeg.ts";
import { isTemporary } from "./leftovers.ts";

/** Whether the frames of a scene can have alpha, so that a second encode has to keep it. */
const hasAlpha = (scene: Scene): boolean => backgroundAlpha((scene.camera as any)?.background) < 1;

/**
 * In this order; the watermark is not in the section files. `flattened`: the
 * frames were blended over the background (frameEncoding().flatten).
 */
export async function addSoundAndSections(scene: Scene, outPath: string, options: { format: string; saveSections: boolean; watermark?: WatermarkConfig; flattened: boolean; verbose: boolean }): Promise<void> {
  const { format, saveSections, watermark, flattened, verbose } = options;
  if (format === "gif" && flattened && hasAlpha(scene)) {
    console.warn("warning: the background became transparent inside construct(); give it to the render for a transparent gif.");
  }
  if (scene.sounds?.length) {
    if (format === "gif") console.warn("note: a gif has no sound; the sounds of the scene are left out.");
    else await muxAudio(outPath, scene.sounds, format, verbose);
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
  if (verbose) console.log(`✓ Wrote ${index.length} section(s) -> ${sectionsDir}`);
}

// Overlay scheduled audio clips onto a rendered video with ffmpeg (delay each to
// its start time, apply gain, mix, and remux keeping the video stream as-is).
async function muxAudio(videoPath: string, sounds: any[], format: string, verbose: boolean) {
  const inputs = ["-i", videoPath];
  const filters: string[] = [];
  const labels: string[] = [];
  sounds.forEach((s: any, i: number) => {
    inputs.push("-i", resolve(s.file));
    const d = Math.max(0, Math.round(filterNumber("sound time", s.time ?? 0) * 1000));
    filters.push(`[${i + 1}:a]adelay=${d}|${d},volume=${filterNumber("sound gain", s.gain ?? 1)}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  const filterComplex = sounds.length === 1
    ? filters[0]
    : `${filters.join(";")};${labels.join("")}amix=inputs=${sounds.length}:normalize=0[aout]`;
  const audioLabel = sounds.length === 1 ? "[a0]" : "[aout]";
  const audioCodec = format === "webm" ? "libopus" : "aac";
  const tmp = videoPath.replace(/(\.[^.]+)$/, ".withaudio$1");
  isTemporary(tmp);

  const args = [
    "-y", ...inputs,
    "-filter_complex", filterComplex,
    "-map", "0:v", "-map", audioLabel,
    "-c:v", "copy", "-c:a", audioCodec, tmp,
  ];
  await new Promise<void>((res, rej) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "inherit", verbose ? "inherit" : "ignore"] });
    ff.on("close", (code: number) => (code === 0 ? res() : rej(new Error("ffmpeg audio mux exited " + code))));
    ff.on("error", rej);
  });
  renameSync(tmp, videoPath);
}
