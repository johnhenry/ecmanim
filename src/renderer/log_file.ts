// `log_to_file` (#146): what a render says, as one JSON object a line, as in Manim CE. Node only.

/// <reference types="node" />
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { renderConfig } from "../_config.ts";
import { logHooks } from "../core/log.ts";
import type { LogLevel } from "../core/log.ts";

/** The file of the render that is going on, so that renders at the same time each have their own. */
const current = new AsyncLocalStorage<(level: LogLevel, message: string) => void>();

/** Run a render that writes `output`. With `log_to_file` its messages also go to `<log_dir>/<name of output>.log`. */
export async function withLogFile<T>(output: string, run: () => Promise<T>): Promise<T> {
  const settings = renderConfig();
  if (!settings.log_to_file || current.getStore()) return run(); // the second: a render inside renderParallel()
  const dir = settings.log_dir ?? join(dirname(resolve(output)), "logs");
  const path = join(dir, basename(output).replace(/\.[^.]+$/, "") + ".log");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, "");
  } catch (err: any) {
    throw new Error(`cannot write the log file ${path}: ${err.message}`);
  }
  const write = (levelname: LogLevel, message: string): void =>
    appendFileSync(path, JSON.stringify({ time: new Date().toISOString(), levelname, message }) + "\n");
  logHooks.file = (level, message) => current.getStore()?.(level, message);
  return current.run(write, async () => {
    try {
      return await run();
    } catch (err: any) {
      write("ERROR", err?.stack ?? String(err));
      throw err;
    }
  });
}
