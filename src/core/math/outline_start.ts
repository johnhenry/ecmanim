// Where on a closed outline a morph should start (Transform's `matchStarts`).
// An outline is a list of points: a start, then three points for every curve.

/** The most starting points tried, and the most curves compared for each; a long outline is then looked at more closely around the best one. */
const MOST = 64;

/** Whether an outline ends where it starts, but for rounding. */
export function isClosed(path: number[][]): boolean {
  const a = path[0], b = path[path.length - 1];
  let size = 0;
  for (const p of path) for (let k = 0; k < 3; k++) size = Math.max(size, Math.abs((p[k] ?? 0) - (a[k] ?? 0)));
  return Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0)) <= 1e-6 * size;
}

/** `path` with the straight line back to its start that a fill has anyway. */
export function closedUp(path: number[][]): number[][] {
  if (isClosed(path)) return path;
  const a = path[path.length - 1], b = path[0];
  return [...path, ...[1 / 3, 2 / 3, 1].map((t) => a.map((v, k) => v + (b[k] - v) * t))];
}

function middle(path: number[][]): number[] {
  const m = [0, 0, 0], n = path.length - 1; // the last point is the first
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) m[k] += path[i][k] / n;
  return m;
}

/**
 * By how many curves to turn the closed outline `b` so that its points are as
 * near as can be to those of `a`, which has as many, each measured from the
 * middle of its own outline. 0 when no other start is better.
 */
export function bestTurn(a: number[][], b: number[][]): number {
  const n = (a.length - 1) / 3;
  if (n < 2) return 0;
  const step = Math.ceil(n / MOST), ma = middle(a), mb = middle(b), off = ma.map((v, k) => mb[k] - v);
  const way = (turn: number, most: number): number => {
    let sum = 0;
    for (let i = 0; i < n; i += step) {
      const from = 3 * i, to = 3 * ((i + turn) % n);
      for (let h = 0; h < 3; h++) {
        const p = a[from + h], q = b[to + h];
        const x = q[0] - p[0] - off[0], y = q[1] - p[1] - off[1], z = q[2] - p[2] - off[2];
        sum += x * x + y * y + z * z;
      }
      if (sum >= most) return Infinity;
    }
    return sum;
  };
  let best = way(0, Infinity), turn = 0;
  const attempt = (t: number): void => {
    // Not for a gain that is only rounding: a square to a circle has four equal starts.
    const w = way(t, best * (1 - 1e-6));
    if (w < best) { best = w; turn = t; }
  };
  for (let t = step; t < n; t += step) attempt(t);
  if (step > 1) for (let t = turn - step + 1, end = turn + step; t < end; t++) attempt((t + n) % n);
  return turn;
}

/** The closed outline `path`, starting `turn` curves further on. */
export function turned(path: number[][], turn: number): number[][] {
  const at = 3 * turn;
  return [...path.slice(at, -1), ...path.slice(0, at), [...path[at]]];
}
