// Mouse events of single mobjects (#166): `mob.on("click", ...)`. A scene gets
// pointer events through `_emit()`; this file finds the mobject at the pointer
// and tells its listeners. No DOM here: `_emit()` in a test does the same.
import type { Mobject } from "../mobject/Mobject.ts";
import type { Scene, SceneEvent } from "./Scene.ts";
import { drawing, partsDrawn } from "../core/drawn_parts.ts";
import * as V from "../core/math/vector.ts";

/** What `mobject.on()` listens for. */
export type MobjectEventType = "click" | "pointerenter" | "pointerleave" | "drag";

/** An event of one mobject. `point` and `pixel` are those of the pointer, also in a 3D scene. */
export interface MobjectEvent extends SceneEvent {
  type: MobjectEventType;
  /** The mobject that the listener is on. */
  mobject: Mobject;
  /** `drag`: how far the pointer went since the last one, in scene units: `event.mobject.shift(event.delta)`. */
  delta?: number[];
}

export type MobjectEventHandler = (event: MobjectEvent) => void;

const TYPES: readonly string[] = ["click", "pointerenter", "pointerleave", "drag"];
/** Farther than this, in canvas pixels, and a click is a drag. Also how far beside a thin line counts as on it. */
const SLACK = 4;

// By mobject, and not on it, so that a copy has none and nothing that compares or saves mobjects sees them.
const listeners = new WeakMap<object, Map<string, MobjectEventHandler[]>>();
let used = false;

export function listenTo(mob: Mobject, type: MobjectEventType, handler: MobjectEventHandler): () => void {
  if (!TYPES.includes(type)) throw new TypeError(`mobject.on(type, handler): type must be one of ${TYPES.join(", ")} (got ${JSON.stringify(type)}). scene.on() has the others`);
  if (typeof handler !== "function") throw new TypeError("mobject.on(type, handler): handler must be a function");
  used = true;
  const all = listeners.get(mob) ?? new Map<string, MobjectEventHandler[]>();
  listeners.set(mob, all);
  all.set(type, [...(all.get(type) ?? []), handler]);
  return () => stopListening(mob, type, handler);
}

export function stopListening(mob: Mobject, type: MobjectEventType, handler?: MobjectEventHandler): void {
  const all = listeners.get(mob), list = all?.get(type);
  if (!all || !list) return;
  const i = handler ? list.indexOf(handler) : -1;
  const left = handler ? (i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)]) : [];
  if (left.length) all.set(type, left);
  else all.delete(type);
  if (!all.size) listeners.delete(mob);
}

interface Spot { mob: Mobject; fixed: boolean }
interface Press extends Spot { at: number[]; last: number[] | null; dragged: boolean }
interface State { over: Spot | null; press: Press | null }
const states = new WeakMap<Scene, State>();

/** Whether the pointer was pressed on a mobject that listens for it. */
export function holdsMobject(scene: Scene): boolean {
  return !!states.get(scene)?.press;
}

/** What the mobjects of `scene` are to be told because of `event`, in order. */
export function mobjectDeliveries(scene: Scene, event: SceneEvent): Array<() => void> {
  const out: Array<() => void> = [];
  if (!used || !/^pointer(down|move|up|cancel|leave)$/.test(event.type)) return out;
  const state = states.get(scene) ?? { over: null, press: null };
  states.set(scene, state);
  const { pixel } = event, { press } = state;
  const tell = (spot: Spot, type: MobjectEventType, more: Partial<MobjectEvent> = {}): void => {
    for (const handler of listeners.get(spot.mob)?.get(type) ?? []) {
      out.push(() => handler({ ...event, point: pixel ? pointerPoint(scene, spot, pixel) : null, ...more, type, mobject: spot.mob }));
    }
  };
  const hover = (to: Spot | null): void => {
    if (to?.mob === state.over?.mob) return;
    if (state.over) tell(state.over, "pointerleave");
    if (to) tell(to, "pointerenter");
    state.over = to;
  };

  if (event.type === "pointercancel") { state.press = null; return out; }
  if (event.type === "pointerleave" || !pixel) { hover(null); return out; }
  if (event.type === "pointerdown") {
    const spot = (event.button ?? 0) === 0 ? spotAt(scene, pixel, ["click", "drag"]) : null;
    state.press = spot && { ...spot, at: pixel, last: pointerPoint(scene, spot, pixel), dragged: false };
  } else if (press) {
    press.dragged ||= Math.hypot(pixel[0] - press.at[0], pixel[1] - press.at[1]) > SLACK;
    if (press.dragged) {
      const point = pointerPoint(scene, press, pixel), delta = point && press.last ? V.sub(point, press.last) : [0, 0, 0];
      if (V.length(delta) > 0) tell(press, "drag", { delta });
      press.last = point;
    }
    if (event.type === "pointerup") {
      state.press = null;
      if (!press.dragged) tell(press, "click");
    }
  }
  // While something is dragged, the pointer may be faster than it. It is not left for that.
  if (!state.press) hover(spotAt(scene, pixel, ["pointerenter", "pointerleave"]));
  return out;
}

/** The mobject drawn last at a pixel, of those that listen for one of `types`. Its bounding box counts. */
function spotAt(scene: Scene, pixel: readonly number[], types: string[]): Spot | null {
  if (!scene.camera) return null; // nothing is shown
  const found: Array<Spot & { z: number }> = [];
  const walk = (m: any, z: number, fixed: boolean): void => {
    z = m.zIndex ?? z;
    fixed ||= !!m._fixedInFrame;
    const own = listeners.get(m);
    if (own && types.some((t) => own.has(t))) found.push({ mob: m, z, fixed });
    for (const part of partsDrawn(m)) walk(part, z, fixed);
  };
  drawing(scene.mobjects, () => { for (const m of scene.mobjects) walk(m, 0, false); });
  // As it is drawn: by z-index, and in the order of the scene where that is the same.
  for (const spot of found.sort((a, b) => a.z - b.z).reverse()) {
    const { min, max } = spot.mob.getBoundingBox();
    const at = [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z) => toPixel(scene, spot.fixed, [x, y, z]))));
    const xs = at.map((p) => p[0]), ys = at.map((p) => p[1]);
    if (pixel[0] >= Math.min(...xs) - SLACK && pixel[0] <= Math.max(...xs) + SLACK && pixel[1] >= Math.min(...ys) - SLACK && pixel[1] <= Math.max(...ys) + SLACK) return { mob: spot.mob, fixed: spot.fixed };
  }
  return null;
}

/** What is fixed in the frame of a 3D scene is drawn as if there were no 3D camera. */
function toPixel(scene: Scene, fixed: boolean, p: number[]): number[] {
  const c = scene.camera!;
  if (!fixed) return c.toPixel(p);
  return [((p[0] - c.frameCenter[0]) / c.frameWidth + 0.5) * c.pixelWidth, (0.5 - (p[1] - c.frameCenter[1]) / c.frameHeight) * c.pixelHeight];
}

/**
 * The pointer in scene units. For a 3D camera a pixel is a line, so it is the point of that line as far from the
 * camera as the middle of the mobject: dragged by the differences, it stays under the pointer.
 */
function pointerPoint(scene: Scene, spot: Spot, pixel: readonly number[]): number[] | null {
  const c = scene.camera as any;
  if (spot.fixed) return [(pixel[0] / c.pixelWidth - 0.5) * c.frameWidth + c.frameCenter[0], (0.5 - pixel[1] / c.pixelHeight) * c.frameHeight + c.frameCenter[1], 0];
  const flat = c.fromPixel?.(pixel);
  if (flat || typeof c.rayFromPixel !== "function") return flat ?? null;
  const { origin, direction } = c.rayFromPixel(pixel), away = c.rayFromPixel([c.pixelWidth / 2, c.pixelHeight / 2]).direction;
  const slope = V.dot(direction, away);
  return slope > 1e-9 ? V.add(origin, V.scale(direction, V.dot(V.sub(spot.mob.getCenter(), origin), away) / slope)) : null;
}
