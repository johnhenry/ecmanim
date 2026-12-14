// Internal: draw camera-space rectangles as ordinary mobjects. Measurement reports are in camera space (centered
// on the visible frame, scene units of what the camera shows now); a mobject added to a scene lives in world
// space. The two coincide only while the camera is unmoved, so every overlay converts through the camera it will
// be drawn with. Not exported from the package entry points.

import { Polygon } from "../mobject/geometry.ts";
import type { Rect } from "./geometry.ts";
import { createSpaceConverter } from "./spaces.ts";
import type { CameraLike } from "./spaces.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";

export interface OutlineStyle { color: string; strokeWidth: number; opacity?: number }

/** The world-space (z = 0) corners of a camera-space rectangle, or null when it cannot be mapped (a degenerate camera). */
export function cameraRectToWorld(rect: Rect, camera: CameraLike | null | undefined): number[][] | null {
  const conv = createSpaceConverter(camera ?? new Camera(), { sync: true });
  const c = conv.convertRect(rect, "camera", "world", { z: 0 });
  if (!c.ok) return null;
  return c.quad.map((p) => [p.x, p.y, 0]);
}

/** The world-space position of a camera-space point (z = 0), or null. */
export function cameraPointToWorld(p: { x: number; y: number }, camera: CameraLike | null | undefined): number[] | null {
  const conv = createSpaceConverter(camera ?? new Camera(), { sync: true });
  const r = conv.convertPoint(p, "camera", "world", { z: 0 });
  return r.ok ? [r.point.x, r.point.y, 0] : null;
}

/** An outline of a camera-space rectangle, placed where the camera will draw it. Null when it cannot be mapped. */
export function outlineRect(rect: Rect, camera: CameraLike | null | undefined, style: OutlineStyle): Polygon | null {
  const quad = cameraRectToWorld(rect, camera);
  if (!quad) return null;
  const poly = new Polygon(quad, { color: style.color, strokeWidth: style.strokeWidth, fillOpacity: 0 });
  if (style.opacity != null) poly.setOpacity?.(style.opacity);
  return poly;
}
