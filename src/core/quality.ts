// Looking up a render preset by name, the same way in every backend.
import { QUALITIES } from "./constants.ts";
import type { Quality } from "./constants.ts";
import { logMessage } from "./log.ts";

const warned = new Set<string>();

/** The preset called `name`, or undefined (with a warning, once per name) when there is none. */
export function findQuality(name: string | undefined): Quality | undefined {
  if (!name) return undefined;
  if (Object.hasOwn(QUALITIES, name)) return QUALITIES[name];
  if (!warned.has(name)) {
    warned.add(name);
    logMessage("WARNING", `[ecmanim] There is no quality "${name}", so it is ignored. The names are ${Object.keys(QUALITIES).join(", ")}.`);
  }
  return undefined;
}

/** The preset called `name`, or `medium`. */
export function qualityOrMedium(name?: string): Quality {
  return findQuality(name) ?? QUALITIES.medium;
}
