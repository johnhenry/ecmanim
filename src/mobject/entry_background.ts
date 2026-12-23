// Shared by Table and Matrix `addBackgroundToEntries`. Kept out of
// shape_matchers.ts so it is not part of the package's public exports.

import type { Mobject } from "./Mobject.ts";
import { BackgroundRectangle } from "./shape_matchers.ts";
import type { BackgroundRectangleConfig } from "./shape_matchers.ts";

/**
 * Table / Matrix `addBackgroundToEntries`: give `entry` a
 * BackgroundRectangle and record it as `entry.backgroundRectangle`. As in
 * manim it becomes the entry's first submobject, so it moves with the entry.
 * An entry that draws itself (a shape with points, raster text) is drawn
 * before its submobjects, which would put the rectangle on top of it, so for
 * those the rectangle goes to the back of `container` instead.
 */
export function _addEntryBackground(container: Mobject, entry: Mobject, config: BackgroundRectangleConfig = {}): BackgroundRectangle {
  const drawsItself = entry.points.length > 0 || (entry as any)._isText === true;
  if (!drawsItself) {
    const { color, fillOpacity, ...rest } = config;
    entry.addBackgroundRectangle({ ...rest, ...(color != null ? { color } : {}), opacity: fillOpacity ?? 0.75 });
    return entry.backgroundRectangle as BackgroundRectangle;
  }
  const rect = new BackgroundRectangle(entry, config);
  entry.backgroundRectangle = rect;
  container.addToBack(rect);
  return rect;
}
