// ecmanim/studio — a live-preview dev server (file-watch → browser hot-reload of
// your Scene in a <manim-player>) plus a schema→props-controls helper for a
// props panel, a pointer-driven interactive camera (pan/zoom/orbit/pick), and
// the <manim-chart> custom element. Import from "ecmanim/studio". The dev
// server is Node-only; everything else is browser-safe (import-time only —
// see the Node-safety notes in interactive.ts/chart_element.ts).

export { startStudio, buildStudioHarness } from "./studio/dev_server.ts";
export type { StudioOptions, StudioHandle } from "./studio/dev_server.ts";

export { mountSteps } from "./studio/steps.ts";
export type { StepsOptions, StepsPanel, StepsTarget } from "./studio/steps.ts";
export { mountCodeField } from "./studio/code_field.ts";
export type { CodeField, CodeFieldOptions } from "./studio/code_field.ts";

export { schemaToControls } from "./studio/props.ts";
export type { PropControl } from "./studio/props.ts";

export { attachInteractiveCamera, pickAt } from "./studio/interactive.ts";
export type { InteractiveCameraOptions, InteractiveCameraHandle, PickResult } from "./studio/interactive.ts";

export { ManimChartElement, defineManimChart } from "./studio/chart_element.ts";
export type { ChartGraphBuilder } from "./studio/chart_element.ts";

export {
  timeToPixel, pixelToTime, frameToPixel, pixelToFrame,
  computeSectionThumbnails, renderSectionOverview, computeStepMarkers,
  computeWaveformBars, renderWaveform,
  computeKeyframeMarkers, renderKeyframeTimeline, attachKeyframeTimelineEditor,
} from "./studio/timeline.ts";
export type {
  TimeAxisOptions, FrameAxisOptions, SectionThumbnailLayout, StepMarkerLayout, WaveformBar,
  KeyframeMarkerLayout, KeyframeTimelineEditorOptions,
} from "./studio/timeline.ts";

export {
  onionOffsets, onionFrames, onionTimes, speedColor, sampleMotionPath, sampleKeyframeMarkers,
  motionPathSegments, onionVectorGhosts, renderOnionRaster, renderMotionPath,
  attachOnionSkin, attachMotionPath,
} from "./studio/overlays.ts";
export type {
  OnionOptions, OnionOffset, OnionFrame, OnionTime, SpeedColorOptions, MotionSource, MotionSample,
  MotionPath, KeyMarker, PathSegment, VectorGhost, CanvasFactory, RasterOnionOptions,
  MotionPathRenderOptions, OverlayHandle, OnionSkinOverlayOptions, MotionPathOverlayOptions,
} from "./studio/overlays.ts";
export {
  rigToControls, applyRigControl, ikHandles, pickIKHandle, createIKDrag, attachIKDrag,
} from "./studio/rig.ts";
export type {
  RigControl, RigControlTarget, IKHandle, IKDrag, IKDragOptions, AttachIKDragOptions,
} from "./studio/rig.ts";

export { createCorrectionSession, renderCorrectionPanel, mountCorrectionPanel } from "./studio/corrections.ts";
export type {
  CorrectionOptions, CorrectionSession, Fail as CorrectionFailure, DiagnosticView, DiagnosticDetail, ProposalView, CorrectionState, HistoryEntry, OverlayOptions,
  ActionResult as CorrectionActionResult, PanelOptions as CorrectionPanelOptions, CorrectionPanel, CorrectionPlayerLike, MountOptions as CorrectionMountOptions, MountedCorrections,
} from "./studio/corrections.ts";

// Selection (click, shift-click, rectangle), its highlight boxes, and copy-as-code for a moved mobject.
export { createEditHistory } from "./studio/history.ts";
export type { EditHistory, HistoryResult, HistoryStep } from "./studio/history.ts";
export { cameraAsCode, createEditor, mountEditor } from "./studio/editor.ts";
export type { Editor, EditorOptions, EditorTarget, MountEditorOptions, MountedEditor } from "./studio/editor.ts";
export { createSelection, screenRectOf, renderSelectionOverlay } from "./studio/selection.ts";
export type {
  SelectionOptions, SelectionSession, SelectionHighlight, ScreenRect, CopyAsCodeOptions, SelectionOverlayStyle,
} from "./studio/selection.ts";
