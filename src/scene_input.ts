// The mouse and the keyboard of a page as events of a scene (#166). For the
// browser: `play()`, the Player and Studio use it, and a page can itself.
import type { Scene } from "./scene/Scene.ts";
import { holdsMobject } from "./scene/mobject_events.ts";

export interface SceneInputOptions {
  /** Called after an event for which the scene had a listener, to draw what it changed. */
  redraw?: () => void;
  /** The element, or `window`, whose keys count. Default: the canvas, which takes the focus when it is clicked. */
  keys?: any;
}

export interface SceneInput {
  /** Take the listeners off the page. */
  detach(): void;
}

/** The input of `play()`: the scene draws itself while it runs, and after its end when a listener was called. */
export function liveInput(canvas: any, draw: (mobjects: any[]) => void): { input: SceneInput; begin(scene: Scene): void; end(): void } {
  let scene: Scene | null = null, ended = false;
  const input = attachSceneInput(canvas, () => scene, { redraw: () => { if (ended && scene) { scene.updateMobjects(0); draw(scene.mobjects); } } });
  return { input, begin(s) { scene = s; }, end() { ended = true; } };
}

const attached = new WeakMap<object, SceneInput>();

/**
 * Give a scene the pointer and the keys of `canvas`: its `scene.on()` and `mobject.on()` listeners are called.
 * `source` is the scene, or a function that gives the one on the canvas now, or null for none. A canvas has one
 * input: a new one takes the place of the old one.
 */
export function attachSceneInput(canvas: any, source: Scene | (() => Scene | null | undefined), options: SceneInputOptions = {}): SceneInput {
  attached.get(canvas)?.detach();
  const sceneNow = typeof source === "function" ? source : () => source;
  const keys = options.keys ?? canvas;

  const send = (e: any, more: Record<string, unknown>): Scene | null => {
    const scene = sceneNow();
    if (!scene) return null;
    const { altKey, ctrlKey, metaKey, shiftKey } = e;
    let heard = true;
    try {
      heard = scene._emit(e.type, { ...more, altKey, ctrlKey, metaKey, shiftKey, originalEvent: e });
    } finally {
      // Also when a listener threw: the others ran.
      if (heard) options.redraw?.();
    }
    return scene;
  };
  const onPointer = (e: any): void => {
    const camera = sceneNow()?.camera;
    if (!camera) return;
    // The canvas may be shown larger or smaller than it is.
    const box = canvas.getBoundingClientRect();
    const pixel = [(e.clientX - box.left) * camera.pixelWidth / (box.width || camera.pixelWidth), (e.clientY - box.top) * camera.pixelHeight / (box.height || camera.pixelHeight)];
    const { button, buttons, deltaX, deltaY, pointerId } = e;
    const held = holdsMobject(sceneNow()!);
    const scene = send(e, { pixel, point: camera.fromPixel?.(pixel) ?? null, button, buttons, ...(e.type === "wheel" ? { deltaX, deltaY } : { pointerId }) });
    if (!scene || !(held || holdsMobject(scene))) return;
    // A mobject has the pointer: it is not also for the camera of Studio, and it stays with the canvas outside of it.
    e.stopImmediatePropagation();
    if (e.type === "pointerdown") { try { canvas.setPointerCapture?.(pointerId); } catch { /* the pointer is gone again */ } }
  };
  const onKey = (e: any): void => { send(e, { key: e.key, code: e.code, repeat: e.repeat }); };

  const POINTER = ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerleave", "wheel"];
  // Passive, and a listener could not keep the page from scrolling with originalEvent.preventDefault().
  for (const type of POINTER) canvas.addEventListener(type, onPointer, { passive: false });
  // First of all, so that a listener can keep a key from the player with originalEvent.preventDefault().
  for (const type of ["keydown", "keyup"]) keys.addEventListener(type, onKey, true);
  const focusable = keys === canvas && canvas.getAttribute?.("tabindex") === null;
  if (focusable) canvas.setAttribute("tabindex", "0");

  const input: SceneInput = {
    detach() {
      for (const type of POINTER) canvas.removeEventListener(type, onPointer, { passive: false });
      for (const type of ["keydown", "keyup"]) keys.removeEventListener(type, onKey, true);
      if (focusable) canvas.removeAttribute("tabindex");
      if (attached.get(canvas) === input) attached.delete(canvas);
    },
  };
  attached.set(canvas, input);
  return input;
}
