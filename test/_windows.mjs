// The windows job of ci.yml: run every test file that is not in not-on-windows.json (#177).
//   node test/_windows.mjs            the tests that pass there
//   node test/_windows.mjs --listed   the others, to see what is left to do
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";

const { $comment: _, ...reasons } = JSON.parse(readFileSync(new URL("not-on-windows.json", import.meta.url), "utf8"));
const listed = new Set(Object.values(reasons).flat().map((f) => `test/${f}`));
const all = globSync("test/**/*.test.ts").map((f) => f.replaceAll("\\", "/")).sort();
const files = all.filter((f) => listed.has(f) === process.argv.includes("--listed"));
console.log(`${files.length} of ${all.length} test files`);
const { status } = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(status ?? 1);
