// Tells the cache key what it cannot find out by itself: which classes are the
// library's own (see foreignOwner() in fingerprint.ts), what a loaded bitmap
// shows, and which font file a family name stands for. Imported by the Node
// backends only, which are the ones with a partial-movie cache: a browser
// bundle keeps its tree-shaking.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import * as library from "../index.ts";
import * as skeletal from "../skeletal.ts";
import { registeredFontDigests } from "../renderer/fonts-node.ts";
import { registerKnownClasses, registerReaders } from "./fingerprint.ts";

registerKnownClasses(library);
registerKnownClasses(skeletal);

// The canvas module is optional, so it is loaded at the first bitmap.
const require = createRequire(import.meta.url);
function pixels(image: any): string {
  const { createCanvas } = require("@napi-rs/canvas");
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return createHash("sha1").update(canvas.data()).digest("hex");
}

registerReaders({ pixels, font: registeredFontDigests });
