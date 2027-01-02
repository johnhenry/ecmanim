// Changing a picture by hand in Studio (ManimGL's InteractiveScene, #158): move, resize, color, copy, delete and
// group what is selected, each as one step that can be undone, and the code that does the same in the scene.
// `createEditor()` has no page; `mountEditor()` connects it to the pointer, the keys and a row of buttons.

import { Color } from "../core/color.ts";
import type { ColorLike } from "../core/types.ts";
import * as V from "../core/math/vector.ts";
import { Polygon } from "../mobject/geometry.ts";
import type { Camera } from "../renderer/CanvasRenderer.ts";
import { createEditHistory } from "./history.ts";
import type { EditHistory } from "./history.ts";
import { pickAt } from "./interactive.ts";
import { createSelection, isCodeName } from "./selection.ts";
import type { ScreenRect, SelectionSession } from "./selection.ts";

/** ManimGL's `selection_nudge_size`; ten times that with shift. */
const NUDGE = 0.05;
const round = (n: number): number => Math.round(n * 1e4) / 1e4 || 0;
const list = (v: readonly number[]): string => `[${v.map(round).join(", ")}]`;

export interface EditorOptions {
  /** The mobjects of the scene, back to front. Deleting and pasting change this very list. */
  mobjects: any[] | (() => any[]);
  camera: Camera;
  /** Shared with others that change the picture; by default the editor has its own. */
  history?: EditHistory;
  /** After every change of the selection or of a mobject. */
  onChange?: () => void;
}

export interface Editor {
  readonly selection: SelectionSession;
  readonly history: EditHistory;
  /** Move the selection by a vector of the scene. */
  moveBy(delta: number[]): void;
  /** A small step, as with an arrow key: 0.05, or 0.5 with `large`. */
  nudge(direction: number[], large?: boolean): void;
  /** Resize the selection around a point, by default its center. */
  scaleBy(factor: number, aboutPoint?: number[]): void;
  setColor(color: ColorLike): void;
  /** Take the selection out of the scene. */
  remove(): void;
  /** Remember the selection for `paste()`. */
  copy(): void;
  /** Add copies of what was remembered, a little lower and to the right, and select them. */
  paste(): void;
  /** Make one group of the selection. It is drawn in front of the rest, as `scene.add()` would. */
  group(): void;
  /** Put the parts of each selected group into the scene, in front of the rest. */
  ungroup(): void;
  /**
   * Begin to drag at a canvas pixel: "move", or "resize" away from the opposite corner of the selection
   * (`around: "center"`: from its center).
   */
  grab(px: number, py: number, how?: "move" | "resize", around?: "corner" | "center"): void;
  /** Go on dragging. `axis` keeps a move on a line: "x" is level, "y" upright. */
  dragTo(px: number, py: number, opts?: { axis?: "x" | "y" }): void;
  /** End the drag: one step, however long it was. With `cancel`, as if it never was. */
  drop(opts?: { cancel?: boolean }): void;
  readonly dragging: boolean;
  /** The corners of the selection in canvas pixels, to take hold of for a resize. */
  handles(): Array<{ x: number; y: number }>;
  undo(): boolean;
  redo(): boolean;
  /**
   * The statements that do in `construct()` what was done here, in the same order. A mobject without a name of
   * its own is called `mob0`, `mob1`, ..., and a comment says which one it is.
   */
  code(): string;
}

type Op =
  | { kind: "move"; on: any[]; by: number[] }
  | { kind: "scale"; on: any[]; factor: number; about: number[] }
  | { kind: "color"; on: any[]; color: string }
  | { kind: "remove"; on: any[] }
  | { kind: "paste"; from: any[]; on: any[]; by: number[] }
  | { kind: "group"; on: any[]; group: any }
  | { kind: "ungroup"; on: any[] };

const familyOf = (mobs: any[]): any[] => [...new Set(mobs.flatMap((m) => m.getFamily()))];

/** Everything about the mobjects and their parts, to be put back exactly. */
function photograph(mobs: any[]): () => void {
  const kept = familyOf(mobs).map((m) => ({ m, own: { ...m }, points: m.points.map((p: number[]) => [...p]), parts: [...m.submobjects] }));
  return () => {
    for (const { m, own, points, parts } of kept) {
      for (const key of Object.keys(m)) if (!(key in own)) delete m[key];
      Object.assign(m, own);
      m.points = points.map((p: number[]) => [...p]);
      m.submobjects = [...parts];
    }
  };
}

export function createEditor(opts: EditorOptions): Editor {
  const scene = (): any[] => (typeof opts.mobjects === "function" ? opts.mobjects() : opts.mobjects) ?? [];
  const { camera } = opts, history = opts.history ?? createEditHistory();
  const selection = createSelection({ mobjects: scene, camera, onChange: () => opts.onChange?.() });
  const ops: Array<Op & { live: boolean }> = [];
  let clipboard: any[] = [], drag: { restore: () => void; from: number[]; how: "move" | "resize"; anchor: number[]; op: Op | null } | null = null;

  // --- names for the code
  const names = new Map<any, string>(), notes = new Map<string, string>(), taken = new Set<string>();
  const unique = (base: string): string => {
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
  const first = [...scene()], all = first.map((m) => m?.name);
  for (const m of first) if (isCodeName(m) && all.indexOf(m.name) === all.lastIndexOf(m.name)) names.set(m, unique(m.name));
  first.forEach((m, i) => {
    if (names.has(m)) return;
    const name = unique(`mob${i}`);
    names.set(m, name);
    notes.set(name, `${name}: ${m?.constructor?.name ?? "Mobject"}, mobjects[${i}]`);
  });
  const nameOf = (m: any): string => names.get(m) ?? "mob";

  /** Do it, and note how to take it back. `put` is what the scene's list and the selection are after it. */
  const commit = (op: Op, touched: any[], act: () => void, before = photograph(touched)): void => {
    const mobjects = scene(), listBefore = [...mobjects], selectedBefore = [...selection.selected];
    act();
    const after = photograph(touched), listAfter = [...mobjects], selectedAfter = [...selection.selected];
    const entry = Object.assign(op, { live: true });
    ops.push(entry);
    const go = (restore: () => void, all: any[], selected: any[], live: boolean) => () => {
      restore();
      mobjects.splice(0, mobjects.length, ...all);
      entry.live = live;
      selection.select(selected);
      opts.onChange?.();
      return { ok: true as const, ids: [] };
    };
    history.record({ label: op.kind, undo: go(before, listBefore, selectedBefore, false), redo: go(after, listAfter, selectedAfter, true) });
    opts.onChange?.();
  };
  const chosen = (): any[] => { const all = scene(); return selection.selected.filter((m) => all.includes(m)).sort((a, b) => all.indexOf(a) - all.indexOf(b)); };
  const shift = (mobs: any[], by: number[]): void => { for (const m of mobs) m.shift(by); };
  const scale = (mobs: any[], factor: number, about: number[]): void => { for (const m of mobs) m.scale(factor, { aboutPoint: about }); };
  const middle = (mobs: any[]): number[] => {
    const boxes = mobs.map((m) => m.getBoundingBox());
    return [0, 1, 2].map((k) => (Math.min(...boxes.map((b) => b.min[k])) + Math.max(...boxes.map((b) => b.max[k]))) / 2);
  };

  /** The point of the scene under a pixel: on the plane through `near` that faces a 3D camera. */
  const pointAt = (px: number, py: number, near: number[]): number[] => {
    const flat = camera.fromPixel([px, py]);
    if (flat) return [...flat];
    const { origin, direction } = (camera as any).rayFromPixel([px, py]);
    const facing = (camera as any).rayFromPixel([camera.pixelWidth / 2, camera.pixelHeight / 2]).direction;
    return V.add(origin, V.scale(direction, V.dot(V.sub(near, origin), facing) / V.dot(direction, facing)));
  };

  const corners = (r: ScreenRect): Array<{ x: number; y: number }> => [
    { x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height },
  ];

  const editor: Editor = {
    selection, history,
    get dragging() { return drag !== null; },
    moveBy(delta) {
      const on = chosen(), by = [delta[0] ?? 0, delta[1] ?? 0, delta[2] ?? 0];
      if (on.length && by.some(Boolean)) commit({ kind: "move", on, by }, on, () => shift(on, by));
    },
    nudge(direction, large = false) { editor.moveBy(V.scale(direction, large ? NUDGE * 10 : NUDGE)); },
    scaleBy(factor, aboutPoint) {
      const on = chosen();
      if (!(factor > 0) || !Number.isFinite(factor)) throw new RangeError(`scaleBy(): the factor must be a number above 0, got ${factor}`);
      if (!on.length || factor === 1) return;
      const about = aboutPoint ?? middle(on);
      commit({ kind: "scale", on, factor, about }, on, () => scale(on, factor, about));
    },
    setColor(color) {
      const on = chosen(), c = Color.parse(color);
      if (on.length) commit({ kind: "color", on, color: c.toHex() }, on, () => { for (const m of on) m.setColor(c); });
    },
    remove() {
      const on = chosen();
      if (!on.length) return;
      commit({ kind: "remove", on }, on, () => {
        const all = scene();
        for (const m of on) all.splice(all.indexOf(m), 1);
        selection.clear();
      });
    },
    copy() { const on = chosen(); if (on.length) clipboard = on; },
    paste() {
      if (!clipboard.length) return;
      const from = clipboard, by = [0.5, -0.5, 0];
      const on = from.map((m) => m.copy());
      on.forEach((m, i) => names.set(m, unique(`${nameOf(from[i])}Copy`)));
      shift(on, by);
      // The next one goes a step further.
      clipboard = on;
      commit({ kind: "paste", from, on, by }, on, () => { scene().push(...on); selection.select(on); });
    },
    group() {
      const on = chosen();
      if (on.length < 2) return;
      const group = on[0]._makeGroup(on);
      names.set(group, unique("group1"));
      commit({ kind: "group", on, group }, [...on, group], () => {
        const all = scene();
        for (const m of on) all.splice(all.indexOf(m), 1);
        all.push(group);
        selection.select(group);
      });
    },
    ungroup() {
      const on = chosen().filter((m) => m.submobjects.length && !m.points.length);
      if (!on.length) return;
      for (const g of on) g.submobjects.forEach((m: any, i: number) => { if (!names.has(m)) names.set(m, `${nameOf(g)}.submobjects[${i}]`); });
      commit({ kind: "ungroup", on }, on, () => {
        const all = scene();
        for (const g of on) { all.splice(all.indexOf(g), 1); all.push(...g.submobjects); }
        selection.select(on.flatMap((g) => g.submobjects));
      });
    },

    handles() { const b = selection.bounds(); return b ? corners(b) : []; },
    grab(px, py, how = "move", around = "corner") {
      const on = chosen(), box = selection.bounds();
      if (drag || !on.length || !box) return;
      const center = middle(on);
      let anchor = center;
      if (how === "resize" && around === "corner") {
        const far = corners(box).sort((a, b) => Math.hypot(b.x - px, b.y - py) - Math.hypot(a.x - px, a.y - py))[0];
        anchor = pointAt(far.x, far.y, center);
      }
      drag = { restore: photograph(on), from: pointAt(px, py, center), how, anchor, op: null };
    },
    dragTo(px, py, { axis } = {}) {
      if (!drag) return;
      const on = chosen(), to = pointAt(px, py, drag.from);
      drag.restore();
      if (drag.how === "move") {
        const by = V.sub(to, drag.from);
        if (axis === "x") by[1] = by[2] = 0;
        if (axis === "y") by[0] = by[2] = 0;
        drag.op = { kind: "move", on, by };
        shift(on, by);
      } else {
        const size = V.length(V.sub(drag.from, drag.anchor));
        // How far along the way from the fixed point, so that going past it does not turn anything over.
        const along = size > 1e-9 ? V.dot(V.sub(to, drag.anchor), V.sub(drag.from, drag.anchor)) / size ** 2 : 1;
        const factor = Math.max(0.01, along);
        drag.op = { kind: "scale", on, factor, about: drag.anchor };
        scale(on, factor, drag.anchor);
      }
      opts.onChange?.();
    },
    drop({ cancel = false } = {}) {
      if (!drag) return;
      const { op, restore } = drag;
      drag = null;
      if (cancel || !op || (op.kind === "move" && !op.by.some(Boolean)) || (op.kind === "scale" && op.factor === 1)) { restore(); opts.onChange?.(); return; }
      commit(op, op.kind === "move" || op.kind === "scale" ? op.on : [], () => {}, restore);
    },
    undo() { return history.undo().ok; },
    redo() { return history.redo().ok; },

    code() {
      // Steps of the same kind on the same mobjects, one after the other, are one statement.
      const merged: Op[] = [];
      for (const op of ops) {
        if (!op.live) continue;
        const last = merged.at(-1), same = last && last.on.length === op.on.length && last.on.every((m, i) => m === op.on[i]);
        if (same && last.kind === "move" && op.kind === "move") merged[merged.length - 1] = { ...last, by: V.add(last.by, op.by) };
        else if (same && last.kind === "color" && op.kind === "color") merged[merged.length - 1] = op;
        else merged.push(op);
      }
      const lines: string[] = [], all = (mobs: any[]): string => mobs.map(nameOf).join(", ");
      for (const op of merged) {
        if (op.kind === "move") { if (op.by.some(round)) for (const m of op.on) lines.push(`${nameOf(m)}.shift(${list(op.by)});`); }
        else if (op.kind === "scale") {
          const own = op.on.length === 1 && V.length(V.sub(op.about, op.on[0].getCenter())) < 1e-4;
          for (const m of op.on) lines.push(`${nameOf(m)}.scale(${round(op.factor)}${own ? "" : `, { aboutPoint: ${list(op.about)} }`});`);
        } else if (op.kind === "color") for (const m of op.on) lines.push(`${nameOf(m)}.setColor("${op.color}");`);
        else if (op.kind === "remove") lines.push(`this.remove(${all(op.on)});`);
        else if (op.kind === "paste") {
          op.on.forEach((m, i) => lines.push(`const ${nameOf(m)} = ${nameOf(op.from[i])}.copy().shift(${list(op.by)});`));
          lines.push(`this.add(${all(op.on)});`);
        } else if (op.kind === "group") {
          lines.push(`const ${nameOf(op.group)} = new ${op.group.constructor.name}(${all(op.on)});`, `this.remove(${all(op.on)});`, `this.add(${nameOf(op.group)});`);
        } else for (const g of op.on) lines.push(`this.remove(${nameOf(g)});`, `this.add(...${nameOf(g)}.submobjects);`);
      }
      const text = lines.join("\n");
      const used = [...notes].filter(([name]) => new RegExp(`\\b${name}\\b`).test(text)).map(([, note]) => `// ${note}`);
      return lines.length ? [...used, ...lines].join("\n") + "\n" : "";
    },
  };
  return editor;
}

/** The statement that gives a scene the view this camera has now (ManimGL's `copy_frame_positioning`). */
export function cameraAsCode(camera: any): string {
  const center = camera.frameCenter ?? [0, 0, 0], moved = center.some((c: number) => round(c) !== 0), zoom = round(camera.zoom ?? 1);
  if (typeof camera.projectionDepth === "function") {
    const degrees = (radians: number): string => { const d = Math.round(((radians * 180) / Math.PI) * 100) / 100 || 0; return d ? `${d} * DEGREES` : "0"; };
    const parts = [`phi: ${degrees(camera.phi)}`, `theta: ${degrees(camera.theta)}`];
    if (round(camera.gamma ?? 0)) parts.push(`gamma: ${degrees(camera.gamma)}`);
    if (zoom !== 1) parts.push(`zoom: ${zoom}`);
    if (moved) parts.push(`frameCenter: ${list(center)}`);
    return `this.setCameraOrientation({ ${parts.join(", ")} });\n`;
  }
  if (camera.frame) return `this.camera.frame.setWidth(${round(camera.frameWidth / zoom)}).moveTo(${list(center)});\n`;
  return [`this.camera.frameCenter = ${list(center)};`, ...(zoom !== 1 ? [`this.camera.zoom = ${zoom};`] : [])].join("\n") + "\n";
}

// --- the page ------------------------------------------------------------------------------------------------------

/** What {@link mountEditor} needs: a `<manim-player>`, or something like it. */
export interface EditorTarget {
  player: any;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
  rerender(props?: any): void;
}

export interface MountEditorOptions {
  /** The `<manim-player>`. */
  player: EditorTarget;
  /** Where the buttons and the code go. */
  container: any;
  /** Default: the global `document`. */
  doc?: any;
  /** Gives the history that others share; asked again for each recording. */
  history?: () => EditHistory | undefined;
}

export interface MountedEditor {
  /** The editor while "Edit" is on, else null. */
  readonly editor: Editor | null;
  /** Turn "Edit" on or off. */
  edit(on: boolean): void;
  dispose(): void;
}

const COLORS = ["#FFFFFF", "#58C4DD", "#83C167", "#F7D96F", "#FF862F", "#FC6255", "#9A72AC", "#888888"];
const STYLE = `
.ecm-edit{display:flex;flex-wrap:wrap;gap:4px;align-items:center;font:12px system-ui;max-width:96vw}
.ecm-edit button{font:inherit;color:#cdd6f4;background:#1b2030;border:1px solid #394260;border-radius:4px;padding:3px 8px;cursor:pointer}
.ecm-edit button:disabled{opacity:.45;cursor:default}
.ecm-edit button[aria-pressed=true]{background:#3b4a7a}
.ecm-edit button[data-color]{width:20px;height:20px;padding:0}
.ecm-edit-info{opacity:.8}
.ecm-edit-code{font:12px ui-monospace,monospace;white-space:pre-wrap;margin:4px 0 0;max-width:96vw;user-select:text}`;
const HANDLE = 6;

/** A rectangle of canvas pixels as a mobject that the camera draws in that very place, in front of everything. */
function outline(r: ScreenRect, camera: any, color: string, strokeWidth: number): Polygon {
  const flat = typeof camera.projectionDepth !== "function";
  const at = (x: number, y: number): number[] => flat ? camera.fromPixel([x, y]) : [
    camera.frameCenter[0] + (x / camera.pixelWidth - 0.5) * camera.frameWidth,
    camera.frameCenter[1] + (0.5 - y / camera.pixelHeight) * camera.frameHeight, 0,
  ];
  const box = new Polygon([at(r.x, r.y), at(r.x + r.width, r.y), at(r.x + r.width, r.y + r.height), at(r.x, r.y + r.height)], { color, strokeWidth, fillOpacity: 0 });
  box.zIndex = 1e9;
  return flat ? box : box.fixInFrame();
}

/**
 * An "Edit" button below the player. While it is on, the player stands at the end of the step that it showed, and
 * the pointer works on the picture: click and shift-click select, a drag moves, a corner resizes, a drag from an
 * empty place selects what it touches. The file of the scene is not changed: the code is shown, to be copied, and a new recording starts without the edits.
 */
export function mountEditor({ player: target, container, doc = (globalThis as any).document, history }: MountEditorOptions): MountedEditor {
  const make = (tag: string, props: Record<string, any> = {}): any => Object.assign(doc.createElement(tag), props);
  const style = make("style", { textContent: STYLE }), bar = make("div", { className: "ecm-edit" });
  const code = make("pre", { className: "ecm-edit-code", hidden: true }), info = make("span", { className: "ecm-edit-info" });
  const tools = make("span", { hidden: true });
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Edit the picture");
  info.setAttribute("aria-live", "polite");
  const button = (text: string, title: string, act: () => void, into = tools): any => {
    const b = make("button", { type: "button", textContent: text, title });
    b.addEventListener("click", act);
    into.append(b, " ");
    return b;
  };

  // The one of this recording stays when "Edit" is turned off: so does what it did to the mobjects.
  let kept: Editor | null = null;
  let editor: Editor | null = null, waiting = false, canvas: any = null, band: ScreenRect | null = null, start: [number, number] | null = null;
  const held = new Set<string>();
  const p = (): any => target.player;

  const draw = (): void => {
    if (!editor) return;
    const extra: any[] = [], box = (r: ScreenRect, color: string, width = 2): void => { extra.push(outline(r, p().camera, color, width)); };
    for (const { rect } of editor.selection.highlights()) box(rect, "#58C4DD");
    for (const h of editor.handles()) box({ x: h.x - HANDLE, y: h.y - HANDLE, width: 2 * HANDLE, height: 2 * HANDLE }, "#FFFF00");
    if (band) box(band, "#CDD6F4", 1);
    p().rerenderCurrentFrame(extra);
  };
  const refresh = (): void => {
    if (!editor) return;
    const { selected } = editor.selection, one = selected.length === 1 ? selected[0] : null;
    info.textContent = one
      ? `${one.name ?? one.constructor.name}: center ${list(one.getCenter())}, width ${round(one.getWidth())}, height ${round(one.getHeight())}`
      : selected.length ? `${selected.length} selected` : "Click something, or drag around it.";
    undo.disabled = !editor.history.canUndo;
    redo.disabled = !editor.history.canRedo;
    for (const b of needs) b.disabled = !selected.length;
    joinButton.disabled = selected.length < 2;
    code.textContent = editor.code();
    code.hidden = !code.textContent;
    copyCode.disabled = code.hidden;
    draw();
  };
  const write = async (text: string): Promise<void> => {
    const clipboard = (globalThis as any).navigator?.clipboard;
    try { await clipboard.writeText(text); info.textContent = "Copied."; } catch {
      code.textContent = text;
      code.hidden = false;
      info.textContent = "The browser does not let the page copy. The text is below.";
    }
  };

  const toggle = button("\u270E Edit", "Change the picture with the pointer, and copy the code for it", () => edit(!editor && !waiting), bar);
  toggle.setAttribute("aria-pressed", "false");
  bar.append(tools, info);
  const undo = button("Undo", "Undo (Ctrl+Z)", () => editor?.undo()), redo = button("Redo", "Redo (Ctrl+Shift+Z)", () => editor?.redo());
  const needs = [
    button("Duplicate", "Copy and paste (Ctrl+C, Ctrl+V)", () => { editor?.copy(); editor?.paste(); }),
    button("Delete", "Delete (Del)", () => editor?.remove()),
  ];
  const joinButton = button("Group", "Group (Ctrl+G)", () => editor?.group());
  needs.push(button("Ungroup", "Ungroup (Ctrl+Shift+G)", () => editor?.ungroup()));
  for (const color of COLORS) {
    const b = button("", color, () => editor?.setColor(color));
    b.dataset.color = color;
    b.style.background = color;
    b.setAttribute("aria-label", `Color ${color}`);
    needs.push(b);
  }
  const copyCode = button("Copy code", "Copy the code that does the same in construct()", () => { if (editor) void write(editor.code()); });
  button("Copy view", "Copy the code for the place of the camera", () => { if (p()?.camera) void write(cameraAsCode(p().camera)); });
  container.append(style, bar, code);

  const at = (e: any): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) * canvas.width) / (r.width || 1), ((e.clientY - r.top) * canvas.height) / (r.height || 1)];
  };
  // First in line, so that a camera that is moved with the pointer stays where it is.
  const mine = (e: any): void => { e.stopImmediatePropagation(); e.preventDefault?.(); };
  const onDown = (e: any): void => {
    if (!editor || (e.button ?? 0) !== 0) return;
    mine(e);
    const [x, y] = at(e), reach = (HANDLE + 4) * Math.max(1, canvas.width / (canvas.getBoundingClientRect().width || canvas.width));
    canvas.setPointerCapture?.(e.pointerId);
    const onCorner = editor.handles().some((h) => Math.abs(h.x - x) <= reach && Math.abs(h.y - y) <= reach);
    if (held.has("t") || onCorner) { editor.grab(x, y, "resize", held.has("t") ? "center" : "corner"); return; }
    const hit = pickAt(x, y, p().liveMobjects ?? [], p().camera);
    if (e.shiftKey && hit) { editor.selection.toggle(hit.mobject); return; }
    if (!hit) { start = [x, y]; if (!e.shiftKey) editor.selection.clear(); return; }
    if (!editor.selection.isSelected(hit.mobject)) editor.selection.select(hit.mobject);
    editor.grab(x, y);
  };
  const onMove = (e: any): void => {
    if (!editor) return;
    if (!start && !editor.dragging) return;
    mine(e);
    const [x, y] = at(e);
    if (start) { band = { x: Math.min(x, start[0]), y: Math.min(y, start[1]), width: Math.abs(x - start[0]), height: Math.abs(y - start[1]) }; draw(); return; }
    editor.dragTo(x, y, { axis: held.has("h") ? "x" : held.has("v") ? "y" : undefined });
  };
  const onUp = (e: any): void => {
    if (!editor || (!start && !editor.dragging)) return;
    mine(e);
    if (start && band && (band.width > 2 || band.height > 2)) editor.selection.selectInRect(band.x, band.y, band.x + band.width, band.y + band.height, { add: e.shiftKey });
    start = band = null;
    editor.drop({ cancel: e.type === "pointercancel" });
    refresh();
  };
  const onClick = (e: any): void => { if (editor) mine(e); };
  const ARROWS: Record<string, number[]> = { ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 1, 0], ArrowDown: [0, -1, 0] };
  const onKey = (e: any): void => {
    if (!editor || e.target?.closest?.("input, select, textarea, [contenteditable]")) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, cmd = e.ctrlKey || e.metaKey;
    if (!cmd && !e.altKey && "hvt".includes(key)) { held.add(key); return; }
    let act: (() => unknown) | undefined;
    const some = editor.selection.selected.length > 0;
    if (cmd && !e.altKey) {
      if (key === "z") act = () => (e.shiftKey ? editor!.redo() : editor!.undo());
      else if (key === "y") act = () => editor!.redo();
      else if (key === "a") act = () => editor!.selection.selectAll();
      else if (key === "g") act = () => (e.shiftKey ? editor!.ungroup() : editor!.group());
      // With text selected on the page, these are the browser's.
      else if (key === "c" && some && !String((globalThis as any).getSelection?.() ?? "")) act = () => editor!.copy();
      else if (key === "v") act = () => editor!.paste();
    } else if (!e.altKey) {
      if (ARROWS[key] && some) act = () => editor!.nudge(ARROWS[key], e.shiftKey);
      else if ((key === "Delete" || key === "Backspace") && some) act = () => editor!.remove();
      else if (key === "Escape") act = () => { if (editor!.dragging) editor!.drop({ cancel: true }); else if (some) editor!.selection.clear(); else edit(false); };
    }
    if (!act) return;
    mine(e);
    act();
  };
  const onKeyUp = (e: any): void => { held.delete(String(e.key).toLowerCase()); };

  const begin = (): void => {
    const player = p();
    waiting = false;
    if (!player?.liveMobjects || !player.canvas) { info.textContent = "There is no picture to edit."; stopEditing(); return; }
    player.pause();
    if (player.currentFrame !== player.frameCount - 1) player.seek(player.frameCount - 1);
    canvas = player.canvas;
    canvas.addEventListener("pointerdown", onDown, true);
    canvas.addEventListener("pointermove", onMove, true);
    for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, onUp, true);
    canvas.addEventListener("click", onClick, true);
    editor = kept ??= createEditor({ mobjects: () => p()?.liveMobjects ?? [], camera: player.camera, history: history?.(), onChange: refresh });
    tools.hidden = false;
    toggle.setAttribute("aria-pressed", "true");
    refresh();
  };
  const stopEditing = (): void => {
    waiting = false;
    editor = null;
    start = band = null;
    held.clear();
    if (canvas) {
      canvas.removeEventListener("pointerdown", onDown, true);
      canvas.removeEventListener("pointermove", onMove, true);
      for (const type of ["pointerup", "pointercancel"]) canvas.removeEventListener(type, onUp, true);
      canvas.removeEventListener("click", onClick, true);
      canvas = null;
    }
    tools.hidden = code.hidden = true;
    toggle.setAttribute("aria-pressed", "false");
  };
  const edit = (on: boolean): void => {
    const player = p();
    if (on === (!!editor || waiting) || (on && !player)) return;
    if (!on) { stopEditing(); info.textContent = ""; player?.seek(player.currentFrame); return; }
    // The mobjects are those of the last picture. To edit an earlier one, the scene stops there.
    const step = player.stepContaining(player.currentFrame)?.index, last = player.stepList().findLastIndex((s: any) => s.state !== "left out");
    if (player.reuse && step != null && step < last) {
      player.stopAfterStep = step;
      waiting = true;
      target.rerender();
    } else begin();
  };
  const onReady = (): void => {
    const was = editor !== null;
    kept = null;
    if (waiting) begin();
    else if (was) { stopEditing(); info.textContent = "The scene was drawn again, without the edits."; }
  };
  const onFrame = (): void => {
    // Someone went to another picture, which is a recorded one.
    if (editor && p() && p().currentFrame !== p().frameCount - 1) { stopEditing(); info.textContent = ""; }
  };
  target.addEventListener("ready", onReady);
  target.addEventListener("frame", onFrame);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("keyup", onKeyUp, true);

  return {
    get editor() { return editor; },
    edit,
    dispose() {
      stopEditing();
      target.removeEventListener("ready", onReady);
      target.removeEventListener("frame", onFrame);
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("keyup", onKeyUp, true);
      for (const el of [style, bar, code]) el.remove();
    },
  };
}
