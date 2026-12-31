// Animations such as Rotate copy the points of a mobject and its parts when they
// begin, and set the points from the copies in every frame. An animation that runs
// at the same time can add points or parts meanwhile: Transform does, when its
// target has more (#375).

/**
 * The copied `points`, with the last one repeated up to `count`: the same outline. The
 * mobject keeps its number of points, which the other animation goes by.
 * Undefined when there is nothing to repeat.
 */
export function atLeast(points: number[][] | undefined, count: number): number[][] | undefined {
  if (!points || points.length >= count) return points;
  return points.length ? [...points, ...new Array(count - points.length).fill(points[points.length - 1])] : undefined;
}

/**
 * Calls `each` for the mobject and its parts, with the copy of its points (at least
 * as many as it has now). A part that was added later has no copy and is left alone.
 */
export function forEachCopied(mobject: any, copies: number[][][], each: (m: any, points: number[][], i: number) => void): void {
  mobject.getFamily().forEach((m: any, i: number) => {
    const points = atLeast(copies[i], m.points.length);
    if (points) each(m, points, i);
  });
}
