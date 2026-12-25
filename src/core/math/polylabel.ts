// The pole of inaccessibility of a polygon: the point inside it that is
// furthest from its outline, where a label has the most room. Found as Agafonkin
// describes it for "polylabel": cover the bounding box with square cells and
// keep splitting the one that could still hold the best point.

type P = number[];

/** Distance from (x, y) to the outline: positive inside (even-odd), negative outside. */
function signedDistance(x: number, y: number, rings: P[][]): number {
  let inside = false, best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      best = Math.min(best, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(best);
}

interface Cell { x: number; y: number; half: number; d: number; max: number }

/** Splits after which the best point so far is taken. */
const MAX_CELLS = 100_000;

/**
 * The point inside the polygon given by `rings` (outlines and holes, even-odd,
 * z ignored) that is furthest from every ring, to within `precision`, and its
 * distance from the nearest one.
 */
export function polylabel(rings: number[][][], precision = 0.01): { point: number[]; distance: number } {
  if (!(precision > 0)) throw new RangeError("polylabel: precision must be greater than 0.");
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const size = Math.min(x1 - x0, y1 - y0);
  if (!Number.isFinite(size)) throw new RangeError("polylabel: the rings need finite points.");
  const cell = (x: number, y: number, half: number): Cell => {
    const d = signedDistance(x, y, rings);
    return { x, y, half, d, max: d + half * Math.SQRT2 };
  };
  let best = cell((x0 + x1) / 2, (y0 + y1) / 2, 0);
  if (size === 0) return { point: [best.x, best.y, 0], distance: 0 };

  // A binary heap, the cell with the largest possible distance first.
  const heap: Cell[] = [];
  const push = (c: Cell): void => {
    let i = heap.push(c) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up].max >= heap[i].max) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
    }
  };
  const pop = (): Cell => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let big = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k].max > heap[big].max) big = k;
        if (big === i) break;
        [heap[big], heap[i]] = [heap[i], heap[big]];
        i = big;
      }
    }
    return top;
  };
  const consider = (c: Cell): void => { if (c.d > best.d) best = c; };

  // At most 64 cells along a side: a very long, thin polygon starts coarser.
  const step = Math.max(size, Math.max(x1 - x0, y1 - y0) / 64);
  for (let x = x0; x < x1; x += step) {
    for (let y = y0; y < y1; y += step) {
      const c = cell(x + step / 2, y + step / 2, step / 2);
      consider(c);
      push(c);
    }
  }
  for (let n = 0; heap.length && n < MAX_CELLS; n++) {
    const c = pop();
    if (c.max - best.d <= precision) break; // nothing left can beat it by more
    const h = c.half / 2;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const child = cell(c.x + sx * h, c.y + sy * h, h);
      consider(child);
      push(child);
    }
  }
  return { point: [best.x, best.y, 0], distance: best.d };
}
