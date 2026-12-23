// Scene-level snapshots (#159): `scene.saveState()` / `scene.restoreState()`,
// ManimGL's `SceneState`. A state holds a copy of every scene mobject, the
// draw order, the camera and the scene clock; restoring is a rewind.
//
// IDENTITY: restoring writes the saved data back into the ORIGINAL mobjects,
// member by member (transplantFamilyState in Mobject.ts). Nothing is swapped
// for a copy, so references the scene code holds, including references to
// children of a group, stay valid, and updaters stay attached.

import { preserveMobjectIds, transplantFamilyState } from "../mobject/Mobject.ts";
import type { Mobject } from "../mobject/Mobject.ts";

interface MobjectEntry {
  mobject: Mobject;
  /** Deep copy taken at save time; never added to a scene. */
  copy: Mobject;
}

/**
 * A snapshot returned by `Scene.saveState()`. Opaque: pass it back to
 * `scene.restoreState(state)`. `time`, `playCount` and `frameCount` are
 * readable for tooling.
 */
export class SceneState {
  /** Scene clock (seconds) at save time. */
  readonly time: number;
  /** Number of play()/wait() segments seen at save time. */
  readonly playCount: number;
  /** Frames counted at save time. */
  readonly frameCount: number;
  /** @internal */ readonly _order: Mobject[];
  /** @internal */ readonly _foreground: Mobject[];
  /** @internal */ readonly _entries: MobjectEntry[];
  /** @internal */ readonly _children: Map<Mobject, Mobject[]>;
  /** @internal */ readonly _camera: Record<string, any> | null;
  /** @internal */ readonly _cameraRef: any;
  /** @internal */ readonly _lengths: { playRecords: number; timeEventRecords: number; sounds: number };

  /** @internal Use `scene.saveState()`. */
  constructor(scene: any, foreground: Mobject[]) {
    this.time = scene.time;
    this.playCount = scene.playCount;
    this.frameCount = scene.frameCount;
    this._order = [...scene.mobjects];
    this._foreground = [...foreground];
    this._lengths = {
      playRecords: scene.playRecords.length,
      timeEventRecords: scene.timeEventRecords.length,
      sounds: scene.sounds.length,
    };

    // Top-level mobjects only: a scene mobject that is also inside another
    // scene mobject's family is saved (and restored) as part of that family.
    const nested = new Set<Mobject>();
    for (const m of this._order) for (const f of m.getFamily()) if (f !== m) nested.add(f);
    const tops: Mobject[] = this._order.filter((m) => !nested.has(m));
    // The camera's frame mobject (MovingCameraScene) is state too.
    const camera = scene.camera;
    const frame: Mobject | undefined = camera?.frame;
    if (frame && typeof (frame as any).copy === "function" && !nested.has(frame) && !tops.includes(frame)) tops.push(frame);

    this._children = new Map();
    // The copies are never added to a scene, so they must not use up mobject
    // ids: mobjects created after saveState() keep the ids they would have had.
    this._entries = preserveMobjectIds(() => tops.map((mobject) => {
      for (const f of mobject.getFamily()) if (!this._children.has(f)) this._children.set(f, [...f.submobjects]);
      return { mobject, copy: mobject.copy() };
    }));

    this._cameraRef = camera ?? null;
    this._camera = camera ? snapshotPlain(camera) : null;
  }

  /** @internal Use `scene.restoreState(state)`. */
  _restoreMobjects(): void {
    preserveMobjectIds(() => {
      for (const { mobject, copy } of this._entries) {
        // A fresh copy each time, so the state can be restored again later.
        transplantFamilyState(mobject, copy.copy(), this._children);
      }
    });
  }

  /** @internal */
  _restoreCamera(camera: any): void {
    if (!camera || !this._camera || camera !== this._cameraRef) return;
    for (const [k, v] of Object.entries(this._camera)) camera[k] = Array.isArray(v) ? [...v] : v;
    // A plain field that did not exist at save time (an optional one set later) is cleared.
    for (const k of Object.keys(snapshotPlain(camera))) if (!(k in this._camera)) delete camera[k];
  }
}

const isNumberArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === "number");

/** The camera's plain own fields: numbers, strings, booleans and numeric arrays (copied). */
function snapshotPlain(obj: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const t = typeof v;
    if (t === "number" || t === "string" || t === "boolean") out[k] = v;
    else if (isNumberArray(v)) out[k] = [...v];
  }
  return out;
}
