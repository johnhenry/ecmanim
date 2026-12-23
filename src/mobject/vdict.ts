// Manim CE's VDict (mobject/types/vectorized_mobject.py): a VMobject whose
// direct children can also be looked up by key. CE's `vdict[key]`,
// `vdict[key] = mob`, `key in vdict` and `del vdict[key]` are `get(key)`,
// `set(key, mob)`, `has(key)` and `remove(key)` here.

import { Mobject } from "./Mobject.ts";
import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Tex } from "./mathtex.ts";
import { LEFT } from "../core/math/vector.ts";

/** A VDict key: anything a `Map` can key on. A plain-object mapping gives string keys. */
export type VDictKey = string | number | symbol | object;

/**
 * What {@link VDict} is built from or added to: a plain object of key to
 * mobject, a `Map`, or a list of `[key, mobject]` pairs.
 */
export type VDictMapping =
  | Record<string, Mobject>
  | Map<VDictKey, Mobject>
  | Array<[VDictKey, Mobject]>;

/** Configuration for {@link VDict}. */
export interface VDictConfig extends VMobjectConfig {
  /**
   * Put a `Tex` of each key to the left of its mobject, as a child of it (CE
   * `show_keys`, for debugging). Needs `await initMathTex()` first, as any
   * `Tex` does. Default false.
   */
  showKeys?: boolean;
}

function isMobject(v: unknown): v is Mobject {
  return v instanceof Mobject;
}

function isPairList(v: unknown): v is Array<[VDictKey, Mobject]> {
  return Array.isArray(v) && v.length > 0 && v.every((e) => Array.isArray(e) && e.length === 2 && isMobject(e[1]));
}

function mappingEntries(mapping: VDictMapping): Array<[VDictKey, Mobject]> {
  if (mapping instanceof Map) return [...mapping.entries()];
  if (Array.isArray(mapping)) return mapping;
  return Object.entries(mapping);
}

/**
 * A VMobject that keeps its children under keys (Manim CE's `VDict`).
 *
 * ```ts
 * const d = new VDict({ sq: new Square(), ci: new Circle() });
 * d.get("sq")!.setColor(RED);
 * d.set("ci", new Triangle());        // replaces the circle
 * d.addKeyValuePair("label", text);
 * d.remove("sq");
 * ```
 *
 * The keyed mobjects are ordinary submobjects, in insertion order, so the dict
 * moves, scales, copies and animates as a group does.
 */
export class VDict extends VMobject {
  /** Key to child, in insertion order (CE `submob_dict`). */
  submobDict: Map<VDictKey, Mobject>;
  /** CE `show_keys`. */
  showKeys: boolean;

  constructor(mapping: VDictMapping = {}, config: VDictConfig = {}) {
    super(config);
    this.showKeys = config.showKeys ?? false;
    this.submobDict = new Map();
    this.add(mapping);
  }

  /**
   * Add every pair of one or more mappings (CE `VDict.add(mapping_or_iterable)`).
   * A plain mobject is added as a child with no key, as `Mobject.add` does.
   */
  add(...items: Array<Mobject | Mobject[] | VDictMapping>): this {
    for (const item of items) {
      if (item == null) continue;
      if (isMobject(item)) super.add(item);
      else if (Array.isArray(item) && !isPairList(item)) super.add(item as Mobject[]);
      else for (const [key, mob] of mappingEntries(item as VDictMapping)) this.addKeyValuePair(key, mob);
    }
    return this;
  }

  /**
   * Remove by key (CE `VDict.remove(key)`; an unknown key throws), or remove
   * the given mobjects as `Mobject.remove` does, dropping their keys too.
   */
  remove(...items: Array<VDictKey | Mobject | Mobject[]>): this {
    for (const item of items) {
      if (isMobject(item) || (Array.isArray(item) && item.every(isMobject) && !this.submobDict.has(item))) {
        const mobs = new Set<Mobject>(Array.isArray(item) ? item : [item]);
        super.remove(...mobs);
        for (const [key, mob] of [...this.submobDict]) if (mobs.has(mob)) this.submobDict.delete(key);
        continue;
      }
      const mob = this.submobDict.get(item as VDictKey);
      if (mob === undefined) throw new Error(`VDict has no key ${describeKey(item)}.`);
      this.submobDict.delete(item as VDictKey);
      // The same mobject may sit under another key; it stays a child until its last key goes.
      if (![...this.submobDict.values()].includes(mob)) super.remove(mob);
    }
    return this;
  }

  /** The mobject under `key`, or `undefined` (CE `vdict[key]`, which raises instead). */
  get(key: VDictKey): Mobject | undefined {
    return this.submobDict.get(key);
  }

  /** Whether `key` is in the dict (CE `key in vdict`). */
  has(key: VDictKey): boolean {
    return this.submobDict.has(key);
  }

  /**
   * Put `mobject` under `key` (CE `vdict[key] = mobject`). An existing key's
   * mobject is removed first, so the new one goes to the end of the children.
   */
  set(key: VDictKey, mobject: Mobject): this {
    if (this.submobDict.has(key)) this.remove(key);
    return this.addKeyValuePair(key, mobject);
  }

  /** The keyed mobjects, in insertion order (CE `get_all_submobjects`). */
  getAllSubmobjects(): Mobject[] {
    return [...this.submobDict.values()];
  }

  /**
   * Add one pair (CE `add_key_value_pair`). Unlike {@link set}, an existing
   * key is overwritten in the lookup without removing its old mobject from the
   * children, as in CE.
   */
  addKeyValuePair(key: VDictKey, value: Mobject): this {
    if (!isMobject(value)) throw new TypeError(`VDict values must be mobjects (key ${describeKey(key)}).`);
    if (this.showKeys) {
      const keyText = new Tex(String(typeof key === "symbol" ? key.description ?? "" : key));
      keyText.nextTo(value, LEFT);
      value.add(keyText);
    }
    this.submobDict.set(key, value);
    super.add(value);
    return this;
  }

  copy(): this {
    const c = super.copy();
    // Mobject.copy() gives the copy a new Map only when an entry had to be
    // repointed; an empty dict would otherwise share its Map with the copy.
    if (c.submobDict === this.submobDict && this.submobDict.size === 0) c.submobDict = new Map();
    return c;
  }
}

function describeKey(key: unknown): string {
  return typeof key === "string" ? JSON.stringify(key) : String(typeof key === "symbol" ? key.toString() : key);
}
