// Node loader for MediaLayer: reads a still image or video clip from disk,
// hashes it (sha256, recorded in the timeline so the asset can be found and
// reused instead of regenerated), and wraps it in a MediaLayer.

/// <reference types="node" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { MediaLayer } from "./mobject/media_layer.ts";
import type { MediaLayerConfig, MediaProvenance } from "./mobject/media_layer.ts";

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".bmp", ".gif", ".svg"]);
const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

export interface LoadMediaOptions extends MediaLayerConfig {
  /** Force the kind instead of guessing from the extension. */
  kind?: "image" | "video";
  /** Provenance of a generated asset (prompt, seed, model, licence, ...). */
  provenance?: MediaProvenance;
  /** URI written to the timeline (default: the path as given). */
  uri?: string;
  /** Video decode fps (default: the scene's usual 30; match your render fps). */
  fps?: number;
  /** Downscale video frames to [w,h] or a width, to bound memory. */
  scale?: [number, number] | number;
  /** Frame cache directory for video decoding. */
  cacheDir?: string;
  verbose?: boolean;
}

/** "sha256:<hex>" of a file's bytes. */
export function hashFile(path: string): string {
  return "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * Load an image or video file as a MediaLayer, with its sha256 hash and any
 * provenance recorded for the timeline.
 *
 * Video frames are decoded up front (see loadVideo()): bound memory with
 * `fps` and `scale`.
 *
 * @example
 * const clip = await loadMedia("assets/storm.mp4", {
 *   at: "section:chorus", height: 8, fps: 30,
 *   provenance: { generator: "video-api", model: "m-2", prompt: "storm over a city", seed: 42 },
 * });
 * scene.add(clip);
 */
export async function loadMedia(path: string, options: LoadMediaOptions = {}): Promise<MediaLayer> {
  const abs = resolve(path);
  const ext = extname(abs).toLowerCase();
  const kind = options.kind ?? (VIDEO_EXT.has(ext) ? "video" : IMAGE_EXT.has(ext) ? "image" : undefined);
  if (!kind) throw new Error(`loadMedia: can't tell whether ${path} is an image or a video; pass { kind }`);
  const hash = hashFile(abs);
  const { kind: _k, provenance, uri, fps, scale, cacheDir, verbose, ...layerConfig } = options;
  const source = {
    uri: uri ?? path,
    hash,
    kind,
    ...(provenance ? { provenance } : {}),
    ...(options.source ?? {}),
  };
  if (kind === "image") {
    const { loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(readFileSync(abs));
    return new MediaLayer(img, { ...layerConfig, source });
  }
  const { loadVideo } = await import("./video-node.ts");
  const video = await loadVideo(abs, { fps: fps ?? 30, scale, cacheDir, verbose });
  return new MediaLayer(video.provider, { ...layerConfig, source });
}
