// `progress_bar` (#146): a bar in the terminal for each play() and wait(), as in Manim CE. Node only.

/// <reference types="node" />
import { renderConfig } from "../_config.ts";
import { logHooks } from "../core/log.ts";
import type { Scene } from "../scene/Scene.ts";

/** Where the bar goes. */
export interface BarStream { isTTY?: boolean; columns?: number; write(text: string): unknown }

const WIDTH = 24;

/** The line of a bar. */
function line(label: string, done: number, total: number, columns = 80): string {
  const part = total > 0 ? Math.min(1, done / total) : 1;
  const bar = "█".repeat(Math.round(part * WIDTH)).padEnd(WIDTH, "░");
  const end = ` ${String(Math.round(part * 100)).padStart(3)}% ${bar} ${done}/${total}`;
  const room = Math.max(0, columns - 1 - end.length);
  return (label.length > room ? label.slice(0, Math.max(0, room - 1)) + "…" : label) + end;
}

/** A bar, or null when `progress_bar` is "none" or the output is no terminal. */
export function openBar(stream: BarStream = process.stderr): { show(label: string, done: number, total: number): void; end(): void } | null {
  const mode = renderConfig().progress_bar;
  if (mode === "none" || !stream.isTTY) return null;
  let shown = "", at = 0;
  const clear = (): void => { if (shown) stream.write("\r\x1b[K"); shown = ""; };
  return {
    show(label, done, total) {
      const now = performance.now();
      if (shown && done < total && now - at < 50) return; // not more often than one can see
      at = now;
      const next = line(label, done, total, stream.columns);
      stream.write(`\r\x1b[K${next}`);
      shown = next;
      logHooks.beforePrint = clear;
    },
    end() {
      if (shown && mode === "leave") { stream.write("\n"); shown = ""; }
      clear();
      if (logHooks.beforePrint === clear) logHooks.beforePrint = undefined;
    },
  };
}

/** Show a bar for each play() and wait() of a scene. Returns the function that takes it away. */
export function showProgress(scene: Scene, stream?: BarStream): () => void {
  const bar = openBar(stream);
  if (!bar) return () => {};
  let label = "", done = 0, total = 0;
  const stop = scene.observe({
    segmentStart(info) {
      const names = [...new Set(info.animations.map((a: any) => a?.constructor?.name ?? "animation"))].join(", ");
      label = info.kind === "wait" ? `Animation ${info.index}: wait` : `Animation ${info.index}: ${names}`;
      done = 0;
      total = info.frames;
      bar.show(label, done, total);
    },
    frame() { if (total > 0 && done < total) bar.show(label, ++done, total); },
    segmentEnd() {
      if (done < total) bar.show(label, total, total); // a wait() that a condition ended
      total = 0;
      bar.end();
    },
  });
  return () => { stop(); bar.end(); };
}
