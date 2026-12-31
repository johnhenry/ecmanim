// On the default file system of macOS and Windows two names that differ only in case are one file:
// a clone then shows a change at once, and committing it stores the wrong contents (#283).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("no two files of the repository differ only in case", (t) => {
  let files: string[];
  try {
    files = execFileSync("git", ["ls-files", "-z"], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  } catch { return t.skip("not a git checkout"); }
  const seen = new Map<string, string>(), clashes: string[][] = [];
  for (const file of files) {
    // Directories too: a/x and A/y share one directory there.
    const parts = file.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join("/"), other = seen.get(path.toLowerCase());
      if (other !== undefined && other !== path) clashes.push([other, path]);
      seen.set(path.toLowerCase(), path);
    }
  }
  assert.deepEqual(clashes, []);
});
