// The size, frame rate, background and font of a Node render, resolved from its
// options. render() and renderParallel() both use this, so a scene looks the
// same with and without workers.
import { config as manimConfig, renderConfig } from "../_config.ts";
import { backgroundAlpha, backgroundRgb } from "./background.ts";
import { notANumber, videoNumbers } from "./number_arg.ts";
import { findQuality, qualityOrMedium } from "./quality.ts";

export interface RenderSettings {
  /** The scene's params, when `options.params` was given. */
  resolvedParams?: Record<string, any>;
  pixelWidth: number;
  pixelHeight: number;
  fps: number;
  background: string;
  vectorFont?: string;
}

/**
 * `options` with what it leaves out taken from `config`: the format, the
 * transparent background, the last frame only, the animation range. What the
 * caller gave always wins. That includes a `format` against the two settings
 * that would replace it: a given format is written as a video although `config`
 * says `save_last_frame`, and a given "mp4", which has no alpha channel, stays
 * opaque although `config` says `transparent`. Throws when a value it
 * takes from `config` cannot be used, see renderConfig().
 *
 * `picture`: one frame of the whole scene is drawn, so the format, the last
 * frame and the range in `config` are not for it.
 */
export function fillFromConfig<T extends Record<string, any>>(options: T, picture = options.stillFrame != null || options.stillTime != null): T {
  const configured = renderConfig();
  const { format, transparent, saveLastFrame, fromAnimationNumber: from, uptoAnimationNumber: upto } = options;
  // A range is taken whole, or not at all: `2,` means "to the end".
  const ownRange = picture || from !== undefined || upto !== undefined;
  return {
    ...options,
    format: format ?? (picture ? undefined : configured.format),
    transparent: transparent ?? (format === "mp4" ? false : configured.transparent),
    // Only for the transparency that `config` asks for: `-t` is fully clear, as in Manim CE.
    ...(transparent === undefined && format !== "mp4" && configured.background_opacity < 1 ? { _backgroundOpacity: configured.background_opacity } : {}),
    saveLastFrame: saveLastFrame ?? (picture || format != null ? false : configured.save_last_frame),
    fromAnimationNumber: ownRange ? from : configured.from_animation_number,
    uptoAnimationNumber: ownRange ? upto : configured.upto_animation_number,
  };
}

/**
 * `options` have been through {@link fillFromConfig}. With `transparent` a
 * background that the caller did not give keeps its colour and becomes clear,
 * as in Manim CE (#350), unless it is not opaque already.
 */
export async function resolveRenderSettings(sceneOrConstruct: any, options: Record<string, any>): Promise<RenderSettings> {
  // F8: resolve schema-validated params + calculateMetadata (Remotion-style). A
  // scene may expose a static `schema` (validates options.params) and/or a
  // static/instance `calculateMetadata` computing fps/width/height. Its result
  // is a fallback layer below explicit options.
  let sceneMeta: any = {};
  let resolvedParams: Record<string, any> | undefined;
  try {
    const { resolveSceneMetadata } = await import("../scene/scene_params.ts");
    const resolved = await resolveSceneMetadata(sceneOrConstruct, options.params);
    sceneMeta = resolved.metadata ?? {};
    if (options.params !== undefined) resolvedParams = resolved.params;
  } catch (e) {
    if (options.params !== undefined) throw e; // opted in -> surface schema errors
  }

  // Resolve dimensions / fps: resolution > pixel* > quality preset. We use the
  // layered config so a loaded manim.config file's defaults participate, but
  // explicit options always win.
  const preset = findQuality(options.quality);
  const q = preset ?? qualityOrMedium();
  let pixelWidth = options.pixelWidth ?? sceneMeta.width ?? manimConfig.pixelWidth ?? q.pixelWidth;
  let pixelHeight = options.pixelHeight ?? sceneMeta.height ?? manimConfig.pixelHeight ?? q.pixelHeight;
  if (preset) {
    pixelWidth = options.pixelWidth ?? preset.pixelWidth;
    pixelHeight = options.pixelHeight ?? preset.pixelHeight;
  }
  if (options.resolution) { [pixelWidth, pixelHeight] = options.resolution; }
  // Phase 1: style/aspect presets. Aspect ratio overrides dimensions; the style
  // preset supplies a background/font look. Explicit options still win.
  const { resolveStyle, resolveAspectRatio } = await import("./presets.ts");
  const stylePreset = resolveStyle(options.style);
  if (options.aspectRatio) {
    const ar = resolveAspectRatio(options.aspectRatio, options.pixelHeight ?? undefined);
    if (ar) {
      pixelWidth = options.pixelWidth ?? ar.pixelWidth;
      pixelHeight = options.pixelHeight ?? ar.pixelHeight;
    }
  }
  const fps = options.fps ?? preset?.fps ?? sceneMeta.fps ?? manimConfig.fps ?? q.fps;

  videoNumbers({ fps, pixelWidth, pixelHeight, zeroPad: options.zeroPad });
  // NaN is in no range and outside none, so the whole scene would be rendered.
  for (const key of ["fromAnimationNumber", "uptoAnimationNumber"]) if (options[key] != null && Number.isNaN(Number(options[key]))) throw notANumber(key, options[key]);

  let background = options.background ?? stylePreset?.background ?? manimConfig.background ?? "#000000";
  if (options.transparent && options.background == null && backgroundAlpha(background) === 1) {
    background = `rgba(${backgroundRgb(background).join(", ")}, ${options._backgroundOpacity ?? 0})`;
  }
  return { resolvedParams, pixelWidth, pixelHeight, fps, background, vectorFont: options.vectorFont ?? stylePreset?.font };
}

/**
 * A Scene subclass may UPGRADE its camera in its constructor (ThreeDScene
 * swaps in a ThreeDCamera), while the renderer is bound to the camera the scene
 * was built with: without this, 3D scenes render with no projection. Points the
 * renderer at the scene's camera and gives that the size and background.
 */
export function adoptSceneCamera(scene: any, camera: any, size: { pixelWidth: number; pixelHeight: number; background: string }, renderer?: any): void {
  if (!scene.camera || scene.camera === camera) return;
  scene.camera.pixelWidth = size.pixelWidth;
  scene.camera.pixelHeight = size.pixelHeight;
  if (!scene.camera.background) scene.camera.background = size.background;
  if (renderer) renderer.camera = scene.camera;
}
