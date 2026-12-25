// A warning that is given once, however often the scene runs. Isomorphic.

const warned = new Set<string>();
let muted = false;

/** `console.warn(message)`, the first time only for each `id`. */
export function warnOnce(id: string, message: string): void {
  if (muted || warned.has(id)) return;
  warned.add(id);
  console.warn(`[ecmanim] ${message}`);
}

/** For a render worker: the main thread has run the same scene and given its warnings. */
export function muteWarnOnce(): void {
  muted = true;
}
