// A FAKE solver shaped like a Constrain adapter: it takes a top-left, Y-down
// container problem and returns top-left rectangles. It exists so the
// comparison fixtures run without Constrain (johnhenry/constrain#30, the real
// adapter, does not exist yet). It is a small deterministic minimum-
// displacement spreader, not Constrain, and its numbers say nothing about
// Constrain's quality.
//
// Model: items keep their x (clamped into the safe region); on y they are
// ordered by desired position, kept `gap` apart, and moved as little as
// possible (a pool-adjacent-violators fit over the ordered chain), inside the
// safe region and around pinned items. Contradictory pins, pins outside the
// safe region, and an item wider than the region are reported as conflicts
// rather than guessed at.
//
// To plug the real adapter in, export a function with this signature
// (`TopLeftSolver` from `@johnhenry/ecmanim/measure`) and point the fixture's
// `constrained` field, or ECMANIM_CONSTRAIN_SOLVER=<module>:<export>, at it.

import type { TopLeftProblem, TopLeftSolver } from "../../src/measure/index.ts";

type R = { x: number; y: number; width: number; height: number };
const overlapsY = (a: R, b: R, gap: number) => a.y < b.y + b.height + gap - 1e-9 && b.y < a.y + a.height + gap - 1e-9;
const overlapsX = (a: R, b: R) => a.x < b.x + b.width - 1e-9 && b.x < a.x + a.width - 1e-9;

export const solve: TopLeftSolver = (p: TopLeftProblem) => {
  const gap = typeof p.rules.gap === "number" ? p.rules.gap : 0;
  const region: R = p.safe ?? { x: 0, y: 0, width: p.container.width, height: p.container.height };
  const items = p.items.filter((i) => i.movable);
  const fixedObstacles = p.items.filter((i) => !i.movable);
  const placed = new Map<string, R>();

  // x: keep, clamped into the region. An item wider than the region cannot be fixed by translation.
  for (const it of items) {
    if (it.rect.width > region.width + 1e-9) {
      return { ok: false, reason: "too-wide", category: "conflict", detail: { id: it.id, width: it.rect.width, available: region.width }, message: `${it.name} is wider than the region; it needs a smaller size or a wrap, not a move` };
    }
    const x = Math.min(Math.max(it.rect.x, region.x), region.x + region.width - it.rect.width);
    placed.set(it.id, { x, y: it.rect.y, width: it.rect.width, height: it.rect.height });
  }

  // pins: top-left corners. They must fit the region and each other.
  const pinned: Array<{ id: string; rect: R }> = [];
  for (const [id, tl] of Object.entries(p.rules.pins)) {
    const it = items.find((i) => i.id === id);
    if (!it) continue;
    const r: R = { x: tl.x, y: tl.y, width: it.rect.width, height: it.rect.height };
    if (r.x < region.x - 1e-9 || r.y < region.y - 1e-9 || r.x + r.width > region.x + region.width + 1e-9 || r.y + r.height > region.y + region.height + 1e-9) {
      return { ok: false, reason: "pin-outside-region", category: "conflict", detail: { id }, message: `the pin for ${it.name} is outside the safe region` };
    }
    pinned.push({ id, rect: r });
    placed.set(id, r);
  }
  for (let i = 0; i < pinned.length; i++) for (let j = i + 1; j < pinned.length; j++) {
    if (overlapsX(pinned[i].rect, pinned[j].rect) && overlapsY(pinned[i].rect, pinned[j].rect, gap)) {
      return { ok: false, reason: "contradictory-pins", category: "conflict", detail: { ids: [pinned[i].id, pinned[j].id] }, message: "two pins ask for the same space" };
    }
  }

  // y: order the free items by desired centre (the anchor when given, else where they are), then fit the chain.
  const pinnedIds = new Set(pinned.map((x) => x.id));
  const free = items.filter((i) => !pinnedIds.has(i.id)).map((i) => {
    const a = p.rules.anchors[i.id];
    return { it: i, desired: a ? a.y - i.rect.height / 2 : i.rect.y };
  }).sort((a, b) => a.desired - b.desired || (a.it.id < b.it.id ? -1 : 1));
  const blockers = [...pinned.map((x) => x.rect), ...fixedObstacles.map((o) => o.rect)];

  // Free items that share columns with a blocker are split into the bands above and below it.
  const columnBlockers = (it: R) => blockers.filter((b) => overlapsX(b, it)).sort((a, b) => a.y - b.y);
  const bands = new Map<string, number>(); // id -> index of the band (between blockers) the item belongs to
  for (const f of free) {
    const bl = columnBlockers(placed.get(f.it.id)!);
    let band = 0;
    for (const b of bl) if (f.desired + f.it.rect.height / 2 > b.y + b.height / 2) band++;
    bands.set(f.it.id, band);
  }
  const groups = new Map<number, typeof free>();
  for (const f of free) { const b = bands.get(f.it.id)!; groups.set(b, [...(groups.get(b) ?? []), f]); }
  for (const [band, chain] of groups) {
    const ref = placed.get(chain[0].it.id)!;
    const bl = columnBlockers(ref);
    const top = band === 0 ? region.y : bl[band - 1].y + bl[band - 1].height + gap;
    const bottom = band >= bl.length ? region.y + region.height : bl[band].y - gap;
    // pool adjacent violators on z_i = y_i - offset_i (offset is the stack above item i)
    const offs: number[] = [];
    let acc = 0;
    for (const c of chain) { offs.push(acc); acc += c.it.rect.height + gap; }
    const total = acc - gap;
    if (total > bottom - top + 1e-9) {
      return { ok: false, reason: "no-room", category: "conflict", detail: { ids: chain.map((c) => c.it.id), needed: total, available: bottom - top }, message: "the labels do not fit between the pins and the region edges" };
    }
    type Block = { sum: number; n: number; from: number; to: number };
    const blocks: Block[] = [];
    chain.forEach((c, i) => {
      blocks.push({ sum: c.desired - offs[i], n: 1, from: i, to: i });
      while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
        const b = blocks.pop()!, a = blocks.pop()!;
        blocks.push({ sum: a.sum + b.sum, n: a.n + b.n, from: a.from, to: b.to });
      }
    });
    const ys: number[] = new Array(chain.length);
    for (const b of blocks) for (let i = b.from; i <= b.to; i++) ys[i] = b.sum / b.n + offs[i];
    // shift the whole chain into the band when it sticks out
    const shift = ys[0] < top ? top - ys[0] : ys[ys.length - 1] + chain[chain.length - 1].it.rect.height > bottom ? bottom - (ys[ys.length - 1] + chain[chain.length - 1].it.rect.height) : 0;
    chain.forEach((c, i) => { const r = placed.get(c.it.id)!; placed.set(c.it.id, { ...r, y: ys[i] + shift }); });
  }
  return { ok: true, placements: items.map((i) => ({ id: i.id, rect: placed.get(i.id)! })) };
};
