// Which processes run on this computer, also on Windows, which has no `ps`.
import { execFileSync } from "node:child_process";

const powershell = (command: string): string => execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8" });

/** How every process was started. */
export const commandLines = (): string => process.platform === "win32"
  ? powershell("(Get-CimInstance Win32_Process).CommandLine")
  : execFileSync("ps", ["-A", "-o", "command"], { encoding: "utf8" });

/** How many ffmpeg processes that this one started are running. */
export const ownFfmpegs = (): number => process.platform === "win32"
  ? Number(powershell(`@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} and Name='ffmpeg.exe'").Count`))
  : execFileSync("ps", ["-A", "-o", "ppid=,stat=,args="], { encoding: "utf8" }).split("\n")
    .filter((line) => { const [ppid, stat, command] = line.trim().split(/\s+/); return Number(ppid) === process.pid && !stat.startsWith("Z") && /ffmpeg$/.test(command); }).length;
