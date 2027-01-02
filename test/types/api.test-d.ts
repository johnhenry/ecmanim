// Type pins for the public option/config shapes (epic #61, child #63).
//
// Compiled (never run) by `npm run type-check` via tsconfig.test-types.json.
// Each pin lists the CURRENT keys of an interface with their exact types and
// optionality, and asserts the interface still has precisely that shape for
// those keys, in BOTH directions. So:
//   * adding a new OPTIONAL field to an interface: still compiles (the pin
//     only looks at the listed keys);
//   * removing/renaming/re-typing a listed field, or making an optional field
//     required (or vice versa): compile error here, with the pin name in it.
// When a change here is deliberate and additive, ADD the new key to the pin
// (as optional); never edit or delete an existing line.
//
// Note: RenderOptions / BrowserOptions carry `[key: string]: any`; pinning via
// `Pick<T, keys>` still checks the declared keys individually.

import type { RenderOptions } from "../../src/node.ts";
import type { BrowserOptions, RecordVideoOptions } from "../../src/browser.ts";
import type { Keyframe, KeyframeTrackOptions, ParticleSystemConfig, Camera } from "../../src/index.ts";

type IsEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
/** Compile error unless `T` is exactly `true`. */
type Expect<T extends true> = T;
/** Both-way assignability on the listed keys, incl. optionality and readonly-ness. */
type Pinned<Actual, Keys extends keyof Actual, Pin> = IsEqual<Pick<Actual, Keys>, Pin>;

// --- RenderOptions (src/node.ts) -------------------------------------------
type RenderOptionsPin = {
  output?: string;
  quality?: string;
  background?: string;
  format?: string;
  fps?: number;
  pixelWidth?: number;
  pixelHeight?: number;
  resolution?: [number, number];
  camera?: any;
  verbose?: boolean;
  vectorFont?: string;
  fonts?: Array<{ path: string; name: string }>;
  saveLastFrame?: boolean;
  transparent?: boolean;
  fromAnimationNumber?: number | null;
  uptoAnimationNumber?: number | null;
  disableCaching?: boolean;
  saveSections?: boolean;
  params?: Record<string, any>;
  onProgress?: (p: { segmentsDone: number; segmentsTotal: number }) => void;
  style?: string;
  aspectRatio?: string;
  stillFrame?: number;
  watermark?: import("../../src/core/watermark.ts").WatermarkConfig;
  encoder?: "ffmpeg" | "js"; // added by #70 (additive)
  timeline?: boolean | string; // added for the timeline pipeline (additive)
  crf?: number; // added by #169 (additive)
  threads?: number; // added by #169 (additive)
  draft?: boolean; // added by #169 (additive)
};
export type _RenderOptions = Expect<Pinned<RenderOptions, keyof RenderOptionsPin, RenderOptionsPin>>;

// --- BrowserOptions (src/browser.ts) ---------------------------------------
type BrowserOptionsPin = {
  canvas?: any;
  background?: string;
  loop?: boolean;
  quality?: string;
  pixelWidth?: number;
  pixelHeight?: number;
  fps?: number;
  camera?: any;
  mimeType?: string;
  bitrate?: number;
};
export type _BrowserOptions = Expect<Pinned<BrowserOptions, keyof BrowserOptionsPin, BrowserOptionsPin>>;

// --- RecordVideoOptions (src/browser.ts) -----------------------------------
// `format` may only ever WIDEN (e.g. add "apng" | "zip"); the existing members
// must stay assignable. Checked as: old union assignable to the current type,
// and every BrowserOptions key still present.
type RecordVideoFormat = NonNullable<RecordVideoOptions["format"]>;
export type _RecordVideoFormatKeepsOld = Expect<"webm" | "gif" | "mp4" extends RecordVideoFormat ? true : false>;
export type _RecordVideoAddsJsFormats = Expect<"apng" | "zip" extends RecordVideoFormat ? true : false>;
export type _RecordVideoIsOptional = Expect<{} extends Pick<RecordVideoOptions, "format"> ? true : false>;
export type _RecordVideoExtendsBrowserOptions = Expect<RecordVideoOptions extends BrowserOptions ? true : false>;

// --- Keyframe (src/animation/keyframe_track.ts) ----------------------------
type KeyframePin = { t: number; value: string; ease?: import("../../src/core/types.ts").RateFunc | string };
export type _Keyframe = Expect<Pinned<Keyframe<string>, keyof KeyframePin, KeyframePin>>;
// Additive fields (#65): optional, so existing Keyframe literals stay valid.
type KeyframeOutgoingPin = { easeOut?: import("../../src/core/types.ts").RateFunc | string };
export type _KeyframeOutgoing = Expect<Pinned<Keyframe<string>, keyof KeyframeOutgoingPin, KeyframeOutgoingPin>>;

// --- KeyframeTrackOptions ---------------------------------------------------
type KeyframeTrackOptionsPin = { duration?: number; interpolate?: (a: string, b: string, alpha: number) => string };
export type _KeyframeTrackOptions = Expect<
  Pinned<KeyframeTrackOptions<string>, keyof KeyframeTrackOptionsPin, KeyframeTrackOptionsPin>
>;
// Additive field (#65).
type KeyframeTrackEaseModePin = { easeMode?: "incoming" | "outgoing" };
export type _KeyframeTrackEaseMode = Expect<
  Pinned<KeyframeTrackOptions<string>, keyof KeyframeTrackEaseModePin, KeyframeTrackEaseModePin>
>;

// --- ParticleSystemConfig (src/mobject/particles.ts) -----------------------
type Range = number | [number, number];
type ParticleSystemConfigPin = {
  emitterPoint?: number[];
  emitterRadius?: number;
  emitterLine?: [number[], number[]];
  rate?: number;
  lifetime?: Range;
  speed?: Range;
  direction?: number;
  spread?: number;
  gravity?: number | [number, number];
  drag?: number;
  size?: Range;
  particleOpacity?: Range;
  colorRamp?: import("../../src/core/types.ts").ColorLike[];
  seed?: number;
  maxParticles?: number;
  maxParticlesMode?: "total" | "alive";
  shape?: "circle" | "square";
  autoAdvance?: boolean;
};
export type _ParticleSystemConfig = Expect<
  Pinned<ParticleSystemConfig, keyof ParticleSystemConfigPin, ParticleSystemConfigPin>
>;

// --- Camera public fields (src/renderer/CanvasRenderer.ts) -----------------
type CameraPin = {
  pixelWidth: number;
  pixelHeight: number;
  frameHeight: number;
  frameWidth: number;
  frameCenter: number[];
  background: import("../../src/core/types.ts").ColorLike;
  disableZBuffer?: boolean;
  flatShading?: boolean;
  focalDistance?: number;
  superSample?: number;
  frame?: any;
  zoom?: number;
  rotation?: number;
  frameEffects?: import("../../src/core/effects.ts").FrameEffect[];
};
export type _Camera = Expect<Pinned<Camera, keyof CameraPin, CameraPin>>;
export type _CameraMethods = Expect<
  Camera extends { toPixel(p: number[]): [number, number] } ? true : false
>;
export type _CameraFromPixel = Expect<
  Camera extends { fromPixel(pixel: number[]): [number, number, number] | null } ? true : false
>;

// --- measurement geometry contract (./measure, epic #200) -----------------------
// Structural types shared with Constrain and Window Algebra; the shape is the contract.
import type { Point, Size, Rect, Insets, CoordinateSpace, RectResult, Failure, FailureCategory } from "../../src/measure/index.ts";
export type _Point = Expect<IsEqual<Point, { x: number; y: number }>>;
export type _Size = Expect<IsEqual<Size, { width: number; height: number }>>;
export type _Rect = Expect<Pinned<Rect, "x" | "y" | "width" | "height", { x: number; y: number; width: number; height: number }>>;
export type _RectIsPointAndSize = Expect<Rect extends Point & Size ? true : false>;
export type _RectGeneric = Expect<Pinned<Rect<string>, "x" | "y" | "width" | "height", { x: string; y: string; width: string; height: string }>>;
export type _Insets = Expect<IsEqual<Insets, { top: number; right: number; bottom: number; left: number }>>;
export type _CoordinateSpace = Expect<Pinned<
  CoordinateSpace, "name" | "units" | "origin" | "yAxis",
  { name: string; units: string; origin: "top-left" | "center" | (string & {}); yAxis: "down" | "up" }
>>;
export type _RectResult = Expect<IsEqual<
  RectResult,
  { ok: true; rect: Rect } | { ok: false; reason: string; category: FailureCategory; detail?: string; message?: string }
>>;
// The unreleased #210 failure shape gained the shared `category` (epic #200 review decision; nothing was published).
export type _FailureCategory = Expect<IsEqual<FailureCategory, "invalid" | "missing" | "conflict" | "failed">>;
export type _Failure = Expect<IsEqual<Failure, { ok: false; reason: string; category: FailureCategory; detail?: string; message?: string }>>;

// --- placement / reflow / motion (./measure, epic #200 #207 #205 #206) ----------------
import type { PlacementProposal, PlacementProblem, PlacementSolver, PlacementDiagnostic, ReflowResult, ReflowStrategy, MotionSampling } from "../../src/measure/index.ts";
export type _PlacementProposal = Expect<IsEqual<
  PlacementProposal,
  { ok: true; placements: ReadonlyArray<{ id: string; rect: Rect }> } | { ok: false; reason: string; category?: FailureCategory; detail?: unknown; message?: string }
>>;
export type _PlacementSolver = Expect<IsEqual<PlacementSolver, ((problem: PlacementProblem) => PlacementProposal) & { fingerprint?: string | (() => string) }>>;
export type _PlacementDiagnostic = Expect<Pinned<
  PlacementDiagnostic, "severity" | "reason" | "category" | "ids",
  { severity: "error" | "warning" | "note"; reason: PlacementDiagnostic["reason"]; category: FailureCategory; ids: string[] }
>>;
export type _ReflowFailure = Expect<Extract<ReflowResult, { ok: false }>["category"] extends FailureCategory ? true : false>;
export type _PlacementProblemKeys = Expect<Pinned<
  PlacementProblem, "version" | "frame" | "safe" | "items",
  { version: 1; frame: Rect; safe: Rect | null; items: Array<{ id: string; name: string; rect: Rect; movable: boolean }> }
>>;
export type _ReflowKinds = Expect<IsEqual<
  ReflowStrategy["kind"],
  "wrap" | "line-spacing" | "tracking" | "grow" | "shrink" | "ellipsize" | "hide" | "reject"
>>;
// `segments` was added in the same unreleased series (#206 completion); MotionSampling has never shipped.
export type _MotionModes = Expect<IsEqual<MotionSampling["mode"], "exact" | "stride" | "interval" | "times" | "segments">>;

// --- inspection completion (./measure, #172 #206) ------------------------------------
import type { InspectCheck, InspectItem, ShapePath, SampleSpec, CapturedSegment, SourceCapture, MotionReport } from "../../src/measure/index.ts";
export type _InspectChecks = Expect<IsEqual<InspectCheck, "cut" | "off-screen" | "text-overlap" | "small-text" | "crossing" | "covered">>;
export type _InspectItemShape = Expect<Pinned<InspectItem, "order" | "shape", { order: number; shape: { paths: ShapePath[]; complete: boolean } | null }>>;
export type _ShapePath = Expect<Pinned<
  ShapePath, "order" | "stroke" | "fill" | "fillOpaque" | "grid" | "subpaths",
  { order: number; stroke: boolean; fill: boolean; fillOpaque: boolean; grid: boolean; subpaths: Point[][] }
>>;
export type _SampleSpec = Expect<IsEqual<SampleSpec["mode"], "segments" | "exact" | "times">>;
export type _CapturedSegment = Expect<Pinned<
  CapturedSegment, "index" | "kind" | "source" | "animations",
  { index: number; kind: "play" | "wait" | "move"; source: string | null; animations: string[] }
>>;
export type _SourceCapture = Expect<Pinned<SourceCapture, "locations" | "segments" | "detach", { readonly locations: Map<string, string>; readonly segments: CapturedSegment[]; detach(): void }>>;

export type _MotionReportEnd = Expect<Pinned<
  MotionReport, "sceneDuration" | "unreached" | "samples",
  { sceneDuration: number | null; unreached: number[]; samples: Array<{ frame: number; time: number; final?: true }> }
>>;

// --- comparison adapter and Studio corrections (#209, #208) ---------------------------
import type { TopLeftProblem, TopLeftSolver, TopLeftItem, ConstrainedRules } from "../../src/measure/index.ts";
import type { CorrectionSession, ProposalView, CorrectionPanel, CorrectionActionResult, MountedCorrections, CorrectionFailure, DiagnosticDetail } from "../../src/studio.ts";
export type _TopLeftItem = Expect<Pinned<TopLeftItem, "id" | "rect" | "movable", { id: string; rect: Rect; movable: boolean }>>;
export type _TopLeftProblem = Expect<Pinned<TopLeftProblem, "version" | "container" | "safe", { version: 1; container: Size; safe: Rect | null }>>;
export type _TopLeftSolverOk = Expect<ReturnType<TopLeftSolver> extends { ok: boolean } ? true : false>;
export type _ConstrainedRules = Expect<Pinned<ConstrainedRules, "gap" | "pins" | "anchors", { gap?: number; pins?: Record<string, Point>; anchors?: Record<string, Point> }>>;
export type _ProposalView = Expect<Pinned<ProposalView, "id" | "name" | "from" | "to" | "delta", { id: string; name: string; from: Rect; to: Rect; delta: { dx: number; dy: number } }>>;
export type _SessionActions = Expect<Pinned<CorrectionSession, "canUndo" | "canRedo" | "stale" | "provider", { readonly canUndo: boolean; readonly canRedo: boolean; readonly stale: boolean; readonly provider: boolean }>>;

export type _SessionDetail = Expect<Pinned<CorrectionSession, "detail" | "pin" | "unpin" | "exclude" | "reinclude", {
  readonly detail: DiagnosticDetail | null;
  pin(id: string): CorrectionActionResult; unpin(id: string): CorrectionActionResult;
  exclude(id: string): CorrectionActionResult; reinclude(id: string): CorrectionActionResult;
}>>;
export type _ActionResult = Expect<IsEqual<CorrectionActionResult, { ok: true } | CorrectionFailure>>;
export type _CorrectionPanel = Expect<Pinned<CorrectionPanel, "root" | "render" | "overlayOptions", { root: any; render(): void; readonly overlayOptions: { authored: boolean; proposed: boolean; arrows: boolean } }>>;
export type _Mounted = Expect<Pinned<MountedCorrections, "session" | "panel" | "redraw" | "dispose", { session: CorrectionSession; panel: CorrectionPanel; redraw(): void; dispose(): void }>>;
export type _TopLeftSolverFingerprint = Expect<TopLeftSolver extends { fingerprint?: string | (() => string) } ? true : false>;

// --- Self-test: prove the pins actually bite -------------------------------
// Each line below MUST be an error if the pin machinery works; if one stops
// erroring, `@ts-expect-error` itself fails the build.
type _P1 = { a?: number; b: string };
// @ts-expect-error removed key is detected
export type _NegRemoved = Expect<Pinned<{ a?: number }, "a", _P1>>;
// @ts-expect-error optional -> required is detected
export type _NegRequired = Expect<Pinned<{ a: number }, "a", { a?: number }>>;
// @ts-expect-error re-typed (narrowed) key is detected
export type _NegNarrowed = Expect<Pinned<{ a?: "x" }, "a", { a?: string }>>;
// @ts-expect-error re-typed (widened) key is detected
export type _NegWidened = Expect<Pinned<{ a?: string | number }, "a", { a?: string }>>;
// An added optional field does NOT trip the pin:
export type _PosAdded = Expect<Pinned<{ a?: number; extra?: string }, "a", { a?: number }>>;
