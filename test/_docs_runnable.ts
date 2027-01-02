// Shared by the docs tests: pull marked code blocks out of a markdown file and run them against the
// sources (the published specifiers are mapped to src/), so documented programs cannot drift from the API.
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const src = (rel: string) => pathToFileURL(resolve(root, rel)).href;

const SPECIFIERS: Record<string, string> = {
  "@johnhenry/ecmanim/node": "src/node.ts",
  "@johnhenry/ecmanim/measure": "src/measure/index.ts",
  "@johnhenry/ecmanim/authoring": "src/authoring.ts",
  "@johnhenry/ecmanim/studio": "src/studio.ts",
  "@johnhenry/ecmanim": "src/index.ts",
};

/** The code of every block preceded by a `<!-- runnable -->` line (a complete program: imports and all). */
export function runnableBlocks(markdownPath: string): string[] {
  const text = readFileSync(resolve(root, markdownPath), "utf8");
  return [...text.matchAll(/<!-- runnable -->\n```(?:ts|js)\n([\s\S]*?)```/g)].map((m) => m[1]);
}

/** The published specifiers in `code`, as paths of the sources. */
export function mapSpecifiers(code: string): string {
  for (const [spec, rel] of Object.entries(SPECIFIERS)) code = code.replaceAll(JSON.stringify(spec), JSON.stringify(src(rel)));
  return code;
}

/** Maps published specifiers to the sources and runs the program with the vector font loaded. */
export function runProgram(code: string): { status: number | null; stdout: string; stderr: string } {
  const mapped = mapSpecifiers(code);
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-docs-"));
  try {
    const file = join(dir, "example.ts");
    writeFileSync(file, `import { loadVectorFont } from ${JSON.stringify(src("src/node.ts"))};\nawait loadVectorFont();\n${mapped}`);
    const r = spawnSync(process.execPath, [file], { encoding: "utf8", cwd: dir });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
