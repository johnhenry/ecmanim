// llms.txt (#176): the agent primer at the repository root. Its code blocks
// are type-checked and run, every export it names is checked against the
// API-surface snapshot, and its links to this repository must point at files
// that exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { runProgram } from "./_docs_runnable.ts";

const root = resolve(import.meta.dirname, "..");
const text = readFileSync(resolve(root, "llms.txt"), "utf8");
const surface = JSON.parse(readFileSync(resolve(root, "test/api-surface.snapshot.json"), "utf8")).subpaths as
  Record<string, { exports?: Record<string, string> }>;
const PACKAGE = "@johnhenry/ecmanim";
const exportsOf = (specifier: string): Record<string, string> | undefined => {
  const subpath = specifier === PACKAGE ? "." : "." + specifier.slice(PACKAGE.length);
  return surface[subpath]?.exports;
};
const everyExport = new Set(Object.values(surface).flatMap((s) => Object.keys(s.exports ?? {})));

const blocks = [...text.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
const prose = text.replace(/```[\s\S]*?```/g, "");

test("llms.txt follows the llms.txt layout: title, summary, numbered primer, link sections", () => {
  const lines = text.split("\n");
  assert.equal(lines[0], "# ecmanim");
  assert.ok(lines.find((l) => l.trim() !== "" && l !== lines[0])!.startsWith("> "), "a blockquote summary follows the title");
  assert.equal(text.match(/^# /gm)!.length, 1, "exactly one H1");
  const h2 = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(h2, ["Primer", "Guides", "Optional"]);
  const steps = [...text.matchAll(/^### (\d+)\. /gm)].map((m) => Number(m[1]));
  assert.ok(steps.length >= 5, "a primer of at least five steps");
  assert.deepEqual(steps, steps.map((_, i) => i + 1), "steps are numbered 1, 2, 3, ...");
  assert.ok(blocks.length >= 4, "several complete programs");
});

test("llms.txt is shipped in the npm package", () => {
  const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  assert.ok(pkg.files.includes("llms.txt"));
});

test("every import in the primer's code is an export of that entry point", () => {
  let checked = 0;
  for (const code of blocks) {
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
      const names = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      const exported = exportsOf(m[2]);
      assert.ok(exported, `${m[2]} is an entry point in the API-surface snapshot`);
      for (const name of names) {
        assert.ok(name in exported!, `${name} is exported from ${m[2]}`);
        checked++;
      }
    }
    assert.ok(/from "@johnhenry\/ecmanim/.test(code), "each block is a complete program with its imports");
  }
  assert.ok(checked > 20);
});

test("every class and function the primer's prose names is an export", () => {
  const spans = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  const named = new Set<string>();
  for (const span of spans) {
    // `render()`, `fontSizePt(96)`, `play(Scene, { canvas })`: a call of a bare name.
    const call = /^([A-Za-z_$][\w$]*)\(/.exec(span);
    if (call) named.add(call[1]);
    // `Scene`, `ValueTracker`, `Axes.plot`: a class-like name (not ALL_CAPS such as PATH).
    const cls = /^([A-Z][A-Za-z0-9]*)(\.[\w$]+)?$/.exec(span);
    if (cls && /[a-z]/.test(cls[1])) named.add(cls[1]);
  }
  assert.ok(named.size >= 8, `found ${[...named].join(", ")}`);
  for (const name of named) assert.ok(everyExport.has(name), `\`${name}\` is named in llms.txt but is not an export`);
});

test("links into this repository point at files that exist", () => {
  const links = [...text.matchAll(/\]\((https?:[^)\s]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 10);
  let local = 0;
  for (const url of links) {
    assert.ok(url.startsWith("https://"), url);
    const raw = /^https:\/\/raw\.githubusercontent\.com\/johnhenry\/ecmanim\/main\/(.+)$/.exec(url);
    const tree = /^https:\/\/github\.com\/johnhenry\/ecmanim\/(?:tree|blob)\/main\/(.+)$/.exec(url);
    const path = raw?.[1] ?? tree?.[1];
    assert.ok(path, `${url} is a link into this repository's main branch`);
    assert.ok(existsSync(resolve(root, path!)), `${path} exists`);
    local++;
  }
  assert.equal(local, links.length);
  // Markdown sources, so an agent reads text rather than a rendered page.
  assert.ok(links.filter((u) => u.endsWith(".md")).every((u) => u.startsWith("https://raw.githubusercontent.com/")));
});

test("the primer's programs type-check against the sources", { timeout: 300_000 }, () => {
  const require = createRequire(import.meta.url);
  const ts = require("typescript") as typeof import("typescript");
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-llms-"));
  try {
    // .mts: an ES module wherever the file is, so top-level await is allowed.
    const files = blocks.map((code, i) => {
      const file = join(dir, `block${i + 1}.mts`);
      writeFileSync(file, code);
      return file;
    });
    const src = (rel: string) => [resolve(root, rel)];
    const program = ts.createProgram(files, {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      allowImportingTsExtensions: true,
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      esModuleInterop: true,
      typeRoots: [resolve(root, "node_modules/@types")],
      paths: {
        "@johnhenry/ecmanim": src("src/index.ts"),
        "@johnhenry/ecmanim/node": src("src/node.ts"),
        "@johnhenry/ecmanim/measure": src("src/measure/index.ts"),
      },
    });
    // Only the primer's own files: the sources have their own type-check.
    const diagnostics = files.flatMap((f) => {
      const sf = program.getSourceFile(f)!;
      return [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)];
    });
    const report = diagnostics.map((d) => {
      const where = d.file && d.start != null ? d.file.getLineAndCharacterOfPosition(d.start) : null;
      return `${d.file ? d.file.fileName.split("/").pop() : ""}${where ? `:${where.line + 1}` : ""} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`;
    });
    assert.deepEqual(report, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
blocks.forEach((code, i) => {
  test(`primer program ${i + 1} runs`, { timeout: 180_000, skip: ffmpeg ? false : "ffmpeg is not on PATH" }, () => {
    const r = runProgram(code);
    assert.equal(r.status, 0, `${r.stderr}\n--- program ---\n${code}`);
  });
});
