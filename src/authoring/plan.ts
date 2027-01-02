// Plan IR + dry-run: harvest a scene's structure (segments, sections, duration)
// WITHOUT rendering, into an inspectable JSON "plan" — the separation of planning
// from rendering that OpenMontage and similar pipelines use. Also runs the
// quality gates over the plan. Node-oriented (constructs the scene).

import { runQualityGates } from "./quality.ts";
import type { QualityReport } from "./quality.ts";
import { captureSources } from "../measure/sources.ts";

export interface PlanSegment {
  index: number;
  kind: string;         // "play" | "wait"
  startFrame: number;
  endFrame: number;
  hash?: string;
  /** `file:line` of the author's play()/wait() call (only with `PlanOptions.sources`). */
  source?: string | null;
  /** Animation descriptions such as `Create(Circle#3)` (only with `PlanOptions.sources`). */
  animations?: string[];
}

export interface PlanChapter { name: string; startFrame: number; endFrame: number; }

export interface PlanConfig {
  fps: number;
  width: number;
  height: number;
  quality?: string;
  format?: string;
  background?: string;
  style?: string;
  aspectRatio?: string;
}

export interface PlanIR {
  version: "1";
  scene: { name?: string };
  config: PlanConfig;
  segments: PlanSegment[];
  chapters: PlanChapter[];
  estimatedFrames: number;
  durationSeconds: number;
  quality: QualityReport;
}

export interface PlanOptions {
  fps?: number;
  width?: number;
  height?: number;
  quality?: string;
  format?: string;
  background?: string;
  style?: string;
  aspectRatio?: string;
  /** Declared intent for the delivery-promise gate (e.g. "motion-led"). */
  promise?: string;
  name?: string;
  /** Add `source` (file:line) and `animations` to every segment. Default false: the plan is unchanged. */
  sources?: boolean;
}

/** Build a plan IR by dry-running the scene's construct() (no frames emitted). */
export async function toPlanIR(sceneOrConstruct: any, options: PlanOptions = {}): Promise<PlanIR> {
  const fps = options.fps ?? 30;
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const { Scene } = await import("../scene/Scene.ts");

  const scene: any = sceneOrConstruct?.prototype instanceof Scene ? new sceneOrConstruct({ fps }) : new Scene({ fps });
  scene.fps = fps;
  scene.frameHandler = async () => {};           // no rendering
  scene.onSegment = () => ({ skip: true });       // don't emit frames, but advance time
  const capture = options.sources ? captureSources(scene) : null;

  if (sceneOrConstruct?.prototype instanceof Scene) {
    await scene.render();
  } else if (typeof sceneOrConstruct === "function") {
    const { runAndDispose } = await import("../scene/Scene.ts");
    await runAndDispose(scene, async () => { await sceneOrConstruct(scene); });
    scene.finalizeSections();
  } else {
    await scene.render();
  }

  const segments: PlanSegment[] = (scene.playRecords ?? []).map((r: any) => ({
    index: r.index, kind: r.kind, startFrame: r.startFrame, endFrame: r.endFrame, hash: r.hash,
    ...(capture ? (() => {
      const c = capture.segments.find((x) => x.kind !== "move" && x.index === r.index);
      return { source: c?.source ?? null, animations: c?.animations ?? [] };
    })() : {}),
  }));
  const estimatedFrames = scene.frameCount ?? (segments.length ? segments[segments.length - 1].endFrame : 0);
  const durationSeconds = estimatedFrames / fps;
  const chapters: PlanChapter[] = (scene.sections ?? []).map((s: any) => ({
    name: s.name, startFrame: s.startFrame, endFrame: s.endFrame,
  }));

  const quality = runQualityGates({
    fps, width, height, durationSeconds,
    segments: segments.map((s) => ({ kind: s.kind, startFrame: s.startFrame, endFrame: s.endFrame })),
    promise: options.promise,
  });

  return {
    version: "1",
    scene: { name: options.name ?? sceneOrConstruct?.name },
    config: { fps, width, height, quality: options.quality, format: options.format, background: options.background, style: options.style, aspectRatio: options.aspectRatio },
    segments,
    chapters,
    estimatedFrames,
    durationSeconds,
    quality,
  };
}

/** The plan IR as a pretty JSON string. */
export async function toPlanString(sceneOrConstruct: any, options?: PlanOptions): Promise<string> {
  return JSON.stringify(await toPlanIR(sceneOrConstruct, options), null, 2);
}
