// What the library says goes through here: one level for each message, and one
// setting, the config key `verbosity`, for which of them are printed (#146).
// Isomorphic: the console in a browser, stdout and stderr in Node.
import { config } from "../_config.ts";

/** The levels of Python's logging, as in Manim CE. */
export const LOG_LEVELS = ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Set by the Node backend. */
export const logHooks: {
  /** Also gets each message that `verbosity` lets through. */
  file?: (level: LogLevel, message: string) => void;
  /** Called before something is printed, to take a progress bar away. */
  beforePrint?: () => void;
} = {};

/** The lowest level that is printed. A render checks the value; here one that is none counts as not set. */
function verbosity(): LogLevel {
  const set = String(config.verbosity ?? "INFO").toUpperCase() as LogLevel;
  return LOG_LEVELS.includes(set) ? set : "INFO";
}

/**
 * Say something. `print: false`, for what is not printed unless it is asked for
 * (the option `verbose`): only the log file gets it, and the console with
 * `verbosity: "DEBUG"`.
 */
export function logMessage(level: LogLevel, message: unknown, print = true): void {
  const least = verbosity();
  if (LOG_LEVELS.indexOf(level) < LOG_LEVELS.indexOf(least)) return;
  logHooks.file?.(level, typeof message === "string" ? message : JSON.stringify(message) ?? String(message));
  if (!print && least !== "DEBUG") return;
  logHooks.beforePrint?.();
  if (level === "WARNING") console.warn(message);
  else if (level === "DEBUG" || level === "INFO") console.log(message);
  else console.error(message);
}
