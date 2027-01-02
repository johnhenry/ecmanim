// Which classes are the library's own, for a page that keeps the pictures of a scene (`player.reuse`). Node has
// known_classes.ts. Here the page gives the modules: naming all of them in the library would undo tree-shaking.
import { fnv1a, registerKnownClasses, registerReaders } from "./fingerprint.ts";

/** What a loaded image shows. A canvas can change between two steps, so that a step with one is drawn each time. */
function pixels(image: any): string {
  const { width, height } = image, doc = (globalThis as any).document;
  if (typeof image.getContext === "function" || !(width > 0 && height > 0)) throw new Error("not an image");
  const canvas = Object.assign(doc.createElement("canvas"), { width, height }), ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const words = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) { h = Math.imul(h ^ words[i], 0x01000193); h ^= h >>> 15; }
  return fnv1a(`${width}x${height}:${h}`);
}

/**
 * Needed once before `player.reuse = true`: names the modules of ecmanim that the page uses. What a class outside them
 * does is unknown, so that a step with an animation of your own, for example, is drawn each time.
 *
 *     import * as ecmanim from "@johnhenry/ecmanim/browser";
 *     ecmanim.registerLibrary(ecmanim);
 */
export function registerLibrary(...modules: Array<Record<string, unknown>>): void {
  for (const exports of modules) registerKnownClasses(exports);
  registerReaders({ pixels, font: () => "" });
}
