// Tells the cache key which classes are the library's own (see foreignOwner()
// in fingerprint.ts). Imported by the Node backends only, which are the ones
// with a partial-movie cache: a browser bundle keeps its tree-shaking.
import * as library from "../index.ts";
import * as skeletal from "../skeletal.ts";
import { registerKnownClasses } from "./fingerprint.ts";

registerKnownClasses(library);
registerKnownClasses(skeletal);
