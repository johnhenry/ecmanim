// Removes the unfinished files of `ecmanim render` when it is stopped (#370).
// A signal ends Node without its "exit" event. A signal handler here would not
// do: it waits until the scene's own code is done, so Ctrl-C and `timeout` could
// not stop a scene with an endless loop, or not at once. A small shell process
// waits for the end of this one instead, whatever ends it, and removes them then.
// Not on Windows, which has no `sh`. Node-only.

/// <reference types="node" />
import { spawn } from "node:child_process";
import { resolve } from "node:path";

// It reads what may be left over, a line each: "T <dir>" for this process's
// .tmp- files in a folder, "R <path>" for a file or folder. The end of its input
// is the end of this process, unless "done" comes first. It removes twice: an
// ffmpeg that has just been started may still make its file.
const SCRIPT = `trap '' INT TERM HUP
pid=$1; set --
while IFS= read -r line; do [ "$line" = done ] && exit; set -- "$@" "$line"; done
for pause in 1 0; do
  for line; do path=\${line#? }; case $line in
    "T "*) rm -f -- "$path"/*.tmp-pid"$pid"-* ;;
    "R "*) rm -rf -- "$path" ;;
  esac; done
  sleep $pause
done`;

let tell: ((line: string) => void) | undefined;
const told = new Set<string>();

/** Start to look after the files of this process. For the command line only: a program that calls render() gets no extra process. */
export function removeLeftoversAtEnd(): () => void {
  if (tell || process.platform === "win32") return () => {};
  try {
    const sh = spawn("sh", ["-c", SCRIPT, "ecmanim-leftovers", String(process.pid)], { stdio: ["pipe", "ignore", "ignore"], detached: true, cwd: "/" });
    sh.on("error", () => {}); // no sh: as without this
    sh.stdin.on("error", () => {});
    sh.unref();
    (sh.stdin as any).unref?.();
    tell = (line) => {
      if (told.has(line) || line.includes("\n")) return;
      told.add(line);
      sh.stdin.write(`${line}\n`);
    };
    return () => { tell = undefined; told.clear(); sh.stdin.end("done\n"); };
  } catch { return () => {}; }
}

/** This process, or a worker of it, writes .tmp- files into `dir`. */
export function hasTempFilesIn(dir: string): void { tell?.(`T ${resolve(dir)}`); }

/** `path` is a file or folder of this process that nobody needs after it. */
export function isTemporary(path: string): void { tell?.(`R ${resolve(path)}`); }
