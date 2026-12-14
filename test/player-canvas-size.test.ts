// #215: the display canvas takes the quality preset's resolution unless the host set an explicit size.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Player } from "../src/player.ts";

/** A stand-in for a DOM canvas: reports 300x150 until an attribute is set, like a real <canvas>. */
function domCanvas(attrs: { width?: number; height?: number } = {}) {
  const attributes = new Map<string, string>(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const c: any = {
    width: attrs.width ?? 300, height: attrs.height ?? 150, getContext: () => null,
    hasAttribute: (n: string) => attributes.has(n),
    getAttribute: (n: string) => attributes.get(n) ?? null,
    // like the DOM, assigning width/height reflects into the attribute
    setAttribute: (n: string, v: string) => { attributes.set(n, v); },
  };
  let w = c.width, h = c.height;
  Object.defineProperty(c, "width", { get: () => w, set: (v: number) => { w = v; attributes.set("width", String(v)); } });
  Object.defineProperty(c, "height", { get: () => h, set: (v: number) => { h = v; attributes.set("height", String(v)); } });
  return c;
}

test("a fresh DOM canvas (300x150 default) takes the preset resolution", () => {
  for (const [q, w, h] of [["low", 854, 480], ["medium", 1280, 720], ["high", 1920, 1080]] as const) {
    const c = domCanvas();
    const p = new Player({ canvas: c, quality: q });
    assert.deepEqual([p.pixelWidth, p.pixelHeight], [w, h], q);
    assert.deepEqual([c.width, c.height], [w, h], "the canvas is resized to it");
  }
  assert.equal(new Player({ canvas: domCanvas() }).pixelWidth, 1280, "default preset is medium");
});

test("an explicit canvas size (attributes) or explicit pixel size wins over the preset", () => {
  const p = new Player({ canvas: domCanvas({ width: 640, height: 360 }), quality: "high" });
  assert.deepEqual([p.pixelWidth, p.pixelHeight], [640, 360]);
  const q = new Player({ canvas: domCanvas({ width: 640 }), quality: "low" });
  assert.deepEqual([q.pixelWidth, q.pixelHeight], [640, 480], "per axis");
  const r = new Player({ canvas: domCanvas(), quality: "high", pixelWidth: 320, pixelHeight: 180 });
  assert.deepEqual([r.pixelWidth, r.pixelHeight], [320, 180]);
});

test("a canvas-like object that cannot tell keeps its own size (unchanged behaviour)", () => {
  const p = new Player({ canvas: { width: 100, height: 50, getContext: () => null } as any, quality: "high" });
  assert.deepEqual([p.pixelWidth, p.pixelHeight], [100, 50]);
});

test("no canvas: the preset, as before", () => {
  const p = new Player({ quality: "low" });
  assert.deepEqual([p.pixelWidth, p.pixelHeight, p.fps], [854, 480, 15]);
});

test("a second Player on a reused canvas takes its own quality preset, not the size the first one wrote", () => {
  const c = domCanvas();
  const a = new Player({ canvas: c, quality: "low" });
  assert.deepEqual([a.pixelWidth, a.pixelHeight], [854, 480]);
  const b = new Player({ canvas: c, quality: "high" });
  assert.deepEqual([b.pixelWidth, b.pixelHeight], [1920, 1080]);
  assert.deepEqual([c.width, c.height], [1920, 1080]);
  const d = new Player({ canvas: c, quality: "medium" });
  assert.deepEqual([d.pixelWidth, d.pixelHeight], [1280, 720], "and again");
});

test("a size the host sets after a Player ran still counts as explicit", () => {
  const c = domCanvas();
  new Player({ canvas: c, quality: "low" });
  c.width = 640; c.height = 360; // the host resizes it
  const p = new Player({ canvas: c, quality: "high" });
  assert.deepEqual([p.pixelWidth, p.pixelHeight], [640, 360]);
});
