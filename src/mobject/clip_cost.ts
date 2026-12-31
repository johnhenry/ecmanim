import { VMobject } from "./VMobject.ts";
import { flattenMobject } from "../renderer/geometry_util.ts";

/** The most columns, and rows, that the sides are sorted into. */
const CELLS = 256;
/** How often the sides of one intersection may be in a cell, all together: this is kept in memory. */
const MAX_PLACED = 20_000_000;
/** What a place where two sides meet costs, in sides. */
const CROSSING = 3;

/** The straight sides of an outline, as [x1, y1, x2, y2, ...]. */
export function sidesOf(mob: VMobject): Float64Array {
  const loops = flattenMobject(mob);
  const sides = new Float64Array(4 * loops.reduce((n, loop) => n + loop.length, 0));
  let at = 0;
  for (const loop of loops) loop.forEach((p, i) => {
    const q = loop[(i + 1) % loop.length]; // the last side closes the outline
    sides.set([p[0], p[1], q[0], q[1]], at);
    at += 4;
  });
  return sides;
}

export function boxOf(sides: Float64Array): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < sides.length; i += 2) {
    minX = Math.min(minX, sides[i]); maxX = Math.max(maxX, sides[i]);
    minY = Math.min(minY, sides[i + 1]); maxY = Math.max(maxY, sides[i + 1]);
  }
  return [minX, minY, maxX, maxY];
}

/** What may still be done for one file: work, counted in sides, and pairs of sides to look at. */
export interface ClipBudget { work: number; pairs: number }

/**
 * Take the cost of an intersection of two outlines from `budget`: their sides,
 * and the places where any two sides meet, as each of these splits both. False,
 * and nothing taken from `work`, when there is not enough left.
 */
export function payForClip(a: Float64Array, b: Float64Array, budget: ClipBudget): boolean {
  const count = (a.length + b.length) / 4;
  budget.pairs -= 10 * count; // the look itself takes time as well
  if (count > budget.work || budget.pairs < 0) return false;
  const sides = new Float64Array(a.length + b.length);
  sides.set(a);
  sides.set(b, a.length);
  const [minX, minY, maxX, maxY] = boxOf(sides);
  const n = Math.max(1, Math.min(CELLS, Math.ceil(Math.sqrt(count))));
  const sx = n / (maxX - minX || 1), sy = n / (maxY - minY || 1);
  const column = (x: number): number => Math.max(0, Math.min(n - 1, Math.floor((x - minX) * sx)));
  const row = (y: number): number => Math.max(0, Math.min(n - 1, Math.floor((y - minY) * sy)));
  let placed = 0;
  const cells: number[][] = Array.from({ length: n * n }, () => []);
  for (let i = 0; i < sides.length; i += 4) {
    const [x1, y1, x2, y2] = sides[i] <= sides[i + 2] ? [sides[i], sides[i + 1], sides[i + 2], sides[i + 3]] : [sides[i + 2], sides[i + 3], sides[i], sides[i + 1]];
    if (x1 === x2 && y1 === y2) continue;
    const c0 = column(x1), c1 = column(x2);
    for (let c = c0; c <= c1; c++) {
      // The part of the side in this column.
      const at = (x: number): number => (x2 === x1 ? y1 : y1 + ((y2 - y1) * (x - x1)) / (x2 - x1));
      const from = c === c0 ? y1 : at(minX + c / sx), to = c === c1 ? y2 : at(minX + (c + 1) / sx);
      const r1 = row(Math.max(from, to));
      const r0 = row(Math.min(from, to));
      placed += r1 - r0 + 1;
      if ((budget.pairs -= r1 - r0 + 1) < 0 || placed > MAX_PLACED) return false;
      for (let r = r0; r <= r1; r++) cells[r * n + c].push(i);
    }
  }
  let work = budget.work - count;
  for (let cell = 0; cell < cells.length; cell++) {
    const here = cells[cell];
    if (here.length < 2) continue;
    // In the order of their starts along the axis on which they are shorter,
    // so that only those that overlap there are compared.
    let wide = 0, high = 0;
    for (const i of here) {
      wide += Math.abs(sides[i + 2] - sides[i]);
      high += Math.abs(sides[i + 3] - sides[i + 1]);
    }
    const axis = wide * sx <= high * sy ? 0 : 1;
    const start = (i: number): number => Math.min(sides[i + axis], sides[i + 2 + axis]);
    budget.pairs -= here.length;
    here.sort((a, b) => start(a) - start(b));
    for (let j = 0; j < here.length; j++) {
      const q = here[j], qx = sides[q], qy = sides[q + 1], dx = sides[q + 2] - qx, dy = sides[q + 3] - qy;
      const end = Math.max(sides[q + axis], sides[q + 2 + axis]);
      for (let k = j + 1; k < here.length && start(here[k]) <= end; k++) {
        if (--budget.pairs < 0) return false;
        const p = here[k], px = sides[p], py = sides[p + 1], ex = sides[p + 2] - px, ey = sides[p + 3] - py;
        const across = ex * dy - ey * dx;
        if (across === 0) {
          // Parallel: they meet when they lie on one line, over each other.
          if ((qx - px) * ey !== (qy - py) * ex) continue;
          const along = (x: number, y: number): number => (x - px) * ex + (y - py) * ey;
          const s = along(qx, qy), t = along(qx + dx, qy + dy);
          if (Math.max(s, t) <= 0 || Math.min(s, t) >= ex * ex + ey * ey) continue;
          // In several cells, counted in the first that has both.
          if (cell === firstShared(p, q)) work -= CROSSING;
        } else {
          const u = ((qx - px) * dy - (qy - py) * dx) / across, v = ((qx - px) * ey - (qy - py) * ex) / across;
          if (u < 0 || u > 1 || v < 0 || v > 1 || ((u === 0 || u === 1) && (v === 0 || v === 1))) continue;
          if (row(py + u * ey) * n + column(px + u * ex) === cell) work -= CROSSING;
        }
        if (work < 0) return false;
      }
    }
  }
  budget.work = work;
  return true;

  function firstShared(p: number, q: number): number {
    const x = Math.max(Math.min(sides[p], sides[p + 2]), Math.min(sides[q], sides[q + 2]));
    const alongX = sides[p] !== sides[p + 2];
    if (!alongX) return row(Math.max(Math.min(sides[p + 1], sides[p + 3]), Math.min(sides[q + 1], sides[q + 3]))) * n + column(x);
    const t = (x - sides[p]) / (sides[p + 2] - sides[p]);
    return row(sides[p + 1] + t * (sides[p + 3] - sides[p + 1])) * n + column(x);
  }
}
