// Work counters for the cost-law tests (#170): count work, not time, so a
// performance regression shows up as a number that is the same on every
// machine.
//
// Test-only. `work` is null unless a test turns counting on, so each counted
// site pays one null check. This module is imported by path from tests and is
// not exported from any package entry point.
//
// What each counter counts, and where:
//   mobjectUpdates    updater functions run (Mobject.update and
//                     updateAfterPlacement). The per-frame walk over the
//                     family that finds no updater is not counted.
//   mobjectsVisited   mobjects the update walk reaches (every Mobject.update
//                     and updateAfterPlacement call, family-deep), whether or
//                     not they have an updater. Where frames are repeated, once
//                     for a hold in which nothing has one.
//   pointsComputed    points written by a transform (Mobject.applyToPoints)
//                     or by the base Mobject.interpolate.
//   bytesHashed       characters and coordinates fed to the content fingerprint
//                     (scene/fingerprint.ts), one per segment hash.
//   drawCalls         mobjects dispatched to a draw method by the Canvas
//                     renderer's 2D path (CanvasRenderer.renderMobjects). The
//                     3D z-buffer path is not counted.
//   outlinesRead      glyph outlines that a Text reads from the font. None for
//                     a line that the memo in text_shaping.ts knows.
//   mobjectsSearched  mobjects that a scene looks at to find out what it draws,
//                     when something comes in or goes.
//   framesRasterized  CanvasRenderer.renderScene calls: frames actually drawn,
//                     as opposed to frames written out.

export interface WorkCounters {
  mobjectUpdates: number;
  mobjectsVisited: number;
  pointsComputed: number;
  bytesHashed: number;
  drawCalls: number;
  outlinesRead: number;
  mobjectsSearched: number;
  framesRasterized: number;
}

/** The live counters, or null when nothing is counting. Read it as `if (work) work.x += n`. */
export let work: WorkCounters | null = null;

const zero = (): WorkCounters => ({ mobjectUpdates: 0, mobjectsVisited: 0, pointsComputed: 0, bytesHashed: 0, drawCalls: 0, mobjectsSearched: 0, outlinesRead: 0, framesRasterized: 0 });

/** Start counting from zero and return the live counters (replacing any already running). */
export function startWorkCount(): WorkCounters {
  work = zero();
  return work;
}

/** Stop counting and return the final counts (null if nothing was counting). */
export function stopWorkCount(): WorkCounters | null {
  const done = work;
  work = null;
  return done ? { ...done } : null;
}

/** Count the work `fn` does. Counting is off again afterwards, also when `fn` throws. */
export async function countWork(fn: () => unknown): Promise<WorkCounters> {
  const counters = startWorkCount();
  try {
    await fn();
    return { ...counters };
  } finally {
    if (work === counters) work = null;
  }
}
