// A headless selection model for Studio (ManimGL's InteractiveScene, first
// slice): which mobjects are selected, changed by a click, a shift-click or a
// rectangle; where to draw their highlights; and "copy as code", the statement
// that carries a moved mobject's new position back into the scene source.
//
// No DOM and no renderer here: positions come in as canvas pixels and are
// tested against each mobject's screen-space bounding box, the same test
// `pickAt()` makes. The caller wires pointer events and redraws.
//
// Moving, resizing, coloring, copying and grouping what is selected is in editor.ts.

import type { Camera } from "../renderer/CanvasRenderer.ts";
import { pickAt } from "./interactive.ts";
import type { PickResult } from "./interactive.ts";

/** A rectangle in canvas pixels. */
export interface ScreenRect { x: number; y: number; width: number; height: number }

export interface SelectionOptions {
  /** The mobjects that can be selected, back to front (a list, or a function read on every use so it follows the scene). */
  mobjects: any[] | (() => any[]);
  camera: Camera;
  /** Called after every change of the selection. */
  onChange?: (selected: ReadonlyArray<any>) => void;
}

export interface SelectionHighlight {
  mobject: any;
  /** Index in the candidate list, or -1 when it is no longer there. */
  index: number;
  /** Screen-space bounding box, in canvas pixels. */
  rect: ScreenRect;
}

export interface CopyAsCodeOptions {
  /** "moveTo" (default): the new centre. "shift": the offset from where the mobject was when it was selected. */
  form?: "moveTo" | "shift";
  /** Also emit mobjects that have not moved since they were selected (default false). */
  includeUnmoved?: boolean;
}

export interface SelectionSession {
  /** The selected mobjects, in the order they were selected. */
  readonly selected: ReadonlyArray<any>;
  isSelected(mobject: any): boolean;
  /** Replace the selection (one mobject, several, or null for none). */
  select(mobjects: any | any[] | null): void;
  add(...mobjects: any[]): void;
  remove(...mobjects: any[]): void;
  toggle(mobject: any): void;
  clear(): void;
  selectAll(): void;
  /**
   * A click at a canvas pixel. Plain: select the topmost mobject there, or
   * clear the selection on empty space. With `toggle` (a shift-click): add
   * the mobject there, or remove it if it is selected; empty space changes
   * nothing. Returns what was hit.
   */
  clickAt(px: number, py: number, opts?: { toggle?: boolean }): PickResult | null;
  /**
   * A selection rectangle between two canvas pixels (any two opposite
   * corners). Selects the mobjects whose screen box touches it ("touch", the
   * default, as ManimGL) or lies wholly inside it ("contain"). With `add`
   * they join the selection, otherwise they replace it. Returns them.
   */
  selectInRect(x0: number, y0: number, x1: number, y1: number, opts?: { add?: boolean; mode?: "touch" | "contain" }): any[];
  /** One screen rectangle per selected mobject, for a highlight overlay. */
  highlights(): SelectionHighlight[];
  /** The screen rectangle around the whole selection, or null when it is empty. */
  bounds(): ScreenRect | null;
  /** World-space centre each selected mobject had when it was selected (the "was" of copy-as-code). */
  originOf(mobject: any): number[] | null;
  /**
   * Statements that reproduce where the selected mobjects were moved to since
   * they were selected, one per mobject. A mobject whose `name` was set by
   * the scene (not the default class name), is a usable identifier and is not
   * shared with another candidate is addressed by that name. Any other gets
   * the placeholder `mob`, with its class and its index in the candidate list
   * in a comment, for the author to replace.
   */
  copyAsCode(opts?: CopyAsCodeOptions): string;
}

const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async implements interface package private protected public arguments eval undefined NaN Infinity".split(" "));

const r6 = (n: number) => {
  const v = Math.round(n * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
};

/** Screen-space bounding box of a mobject: its world box's corners through `camera.toPixel()`, as `pickAt()` tests it. Null when it has no box. */
export function screenRectOf(mobject: any, camera: Camera): ScreenRect | null {
  if (typeof mobject?.getBoundingBox !== "function") return null;
  const { min, max } = mobject.getBoundingBox();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const x of [min[0], max[0]]) {
    for (const y of [min[1], max[1]]) {
      for (const z of [min[2], max[2]]) {
        const [sx, sy] = camera.toPixel([x, y, z]);
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
    }
  }
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** True when the scene gave this mobject a name of its own: `name` defaults to the class name. */
function explicitName(m: any): string | null {
  const name = m?.name;
  if (typeof name !== "string" || !name) return null;
  return name !== m?.constructor?.name ? name : null;
}

/** Whether the mobject has a name of its own that can stand for it in code. */
export const isCodeName = (m: any): boolean => {
  const name = explicitName(m);
  return name !== null && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !RESERVED.has(name);
};

const centerOf = (m: any): number[] | null => {
  if (typeof m?.getCenter !== "function") return null;
  const c = m.getCenter();
  return [c[0] || 0, c[1] || 0, c[2] || 0];
};

/** Create a selection over `opts.mobjects`, seen through `opts.camera`. */
export function createSelection(opts: SelectionOptions): SelectionSession {
  const candidates = (): any[] => (typeof opts.mobjects === "function" ? opts.mobjects() : opts.mobjects) ?? [];
  let selected: any[] = [];
  const origins = new Map<any, number[] | null>();

  const commit = (next: any[]): void => {
    const unique: any[] = [];
    for (const m of next) if (m != null && !unique.includes(m)) unique.push(m);
    const same = unique.length === selected.length && unique.every((m, i) => m === selected[i]);
    for (const m of Array.from(origins.keys())) if (!unique.includes(m)) origins.delete(m);
    for (const m of unique) if (!origins.has(m)) origins.set(m, centerOf(m));
    if (same) return;
    selected = unique;
    opts.onChange?.(selected);
  };

  const session: SelectionSession = {
    get selected() { return selected; },
    isSelected: (m) => selected.includes(m),
    select(mobjects) { commit(mobjects == null ? [] : Array.isArray(mobjects) ? mobjects : [mobjects]); },
    add(...mobjects) { commit([...selected, ...mobjects]); },
    remove(...mobjects) { commit(selected.filter((m) => !mobjects.includes(m))); },
    toggle(m) { if (selected.includes(m)) session.remove(m); else session.add(m); },
    clear() { commit([]); },
    selectAll() { commit(candidates().filter((m) => screenRectOf(m, opts.camera) != null)); },

    clickAt(px, py, o = {}) {
      const hit = pickAt(px, py, candidates(), opts.camera);
      if (o.toggle) { if (hit) session.toggle(hit.mobject); }
      else commit(hit ? [hit.mobject] : []);
      return hit;
    },

    selectInRect(x0, y0, x1, y1, o = {}) {
      const left = Math.min(x0, x1), right = Math.max(x0, x1), top = Math.min(y0, y1), bottom = Math.max(y0, y1);
      const contain = o.mode === "contain";
      const hits: any[] = [];
      for (const m of candidates()) {
        const r = screenRectOf(m, opts.camera);
        if (!r) continue;
        const inside = contain
          ? r.x >= left && r.x + r.width <= right && r.y >= top && r.y + r.height <= bottom
          : r.x <= right && r.x + r.width >= left && r.y <= bottom && r.y + r.height >= top;
        if (inside) hits.push(m);
      }
      commit(o.add ? [...selected, ...hits] : hits);
      return hits;
    },

    highlights() {
      const list = candidates();
      const out: SelectionHighlight[] = [];
      for (const m of selected) {
        const rect = screenRectOf(m, opts.camera);
        if (rect) out.push({ mobject: m, index: list.indexOf(m), rect });
      }
      return out;
    },

    bounds() {
      const hs = session.highlights();
      if (!hs.length) return null;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const { rect } of hs) {
        minX = Math.min(minX, rect.x); minY = Math.min(minY, rect.y);
        maxX = Math.max(maxX, rect.x + rect.width); maxY = Math.max(maxY, rect.y + rect.height);
      }
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    },

    originOf(m) {
      const o = origins.get(m);
      return o ? [...o] : null;
    },

    copyAsCode(o = {}) {
      const list = candidates();
      const nameCount = new Map<string, number>();
      for (const m of list) { const n = explicitName(m); if (n) nameCount.set(n, (nameCount.get(n) ?? 0) + 1); }
      const lines: string[] = [];
      for (const m of selected) {
        const now = centerOf(m);
        if (!now) continue;
        const was = origins.get(m) ?? now;
        const d = [now[0] - was[0], now[1] - was[1], now[2] - was[2]].map(r6);
        const moved = d.some((v) => v !== 0);
        if (!moved && !o.includeUnmoved) continue;
        const call = o.form === "shift" ? `shift([${d.join(", ")}])` : `moveTo([${now.map(r6).join(", ")}])`;
        const cls = m?.constructor?.name ?? "Mobject";
        const index = list.indexOf(m);
        const where = index >= 0 ? `mobjects[${index}]` : "not in the scene's list";
        const name = explicitName(m);
        const usable = name != null && isCodeName(m) && (nameCount.get(name) ?? 1) === 1;
        if (usable) lines.push(`${name}.${call};`);
        else {
          const why = name == null ? "" : nameCount.get(name)! > 1 ? `, name ${JSON.stringify(name)} is shared` : `, name ${JSON.stringify(name)} is not an identifier`;
          lines.push(`mob.${call}; // ${cls}, ${where}${why}`);
        }
      }
      return lines.length ? lines.join("\n") + "\n" : "";
    },
  };
  return session;
}

export interface SelectionOverlayStyle {
  /** Stroke of each selected mobject's box (default "#58C4DD"). */
  color?: string;
  lineWidth?: number;
  /** Pixels between a mobject's box and its highlight (default 4). */
  padding?: number;
  /** Dash pattern (default solid). */
  dash?: number[];
}

/**
 * Draw the selection's highlight boxes on a 2D context that shares the
 * canvas's pixel space (an overlay canvas, or the scene canvas after the
 * frame). Draws nothing for an empty selection. Returns the boxes drawn.
 */
export function renderSelectionOverlay(ctx: any, session: SelectionSession, style: SelectionOverlayStyle = {}): ScreenRect[] {
  const pad = style.padding ?? 4;
  const boxes = session.highlights().map(({ rect }) => ({ x: rect.x - pad, y: rect.y - pad, width: rect.width + 2 * pad, height: rect.height + 2 * pad }));
  if (!boxes.length) return boxes;
  ctx.save?.();
  ctx.strokeStyle = style.color ?? "#58C4DD";
  ctx.lineWidth = style.lineWidth ?? 2;
  ctx.setLineDash?.(style.dash ?? []);
  for (const b of boxes) ctx.strokeRect(b.x, b.y, b.width, b.height);
  ctx.restore?.();
  return boxes;
}
