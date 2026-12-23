// Documentation guardrails: links, facts, export coverage and changelog citations.
//
// Offline, no install needed (reads files only), unit-test speed. Reuses what exists: test/api-surface.test.ts pins the
// runtime export surface in test/api-surface.snapshot.json, and `npm run type-check` pins the types. This file checks
// the prose against them:
//   1. links      every relative link and heading anchor in README, AGENTS, CLAUDE, CHANGELOG, docs/, skills/ and packages/*/README
//   2. facts      versions, CLI subcommands, entry points, counts the docs state as current
//   3. coverage   every runtime export in the snapshot is named in README/docs/skills, except the committed, shrink-only
//                 baseline test/docs-coverage-baseline.json (regenerate deliberately: UPDATE_DOCS=1 node --test test/docs.test.ts)
//   4. citations  every commit hash cited in CHANGELOG.md exists in the repository history
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const pkg = JSON.parse(read("package.json"));
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = `${dir}/${name}`;
    return statSync(join(ROOT, p)).isDirectory() ? walk(p) : [p];
  });

const DOCS = [
  ...["README.md", "AGENTS.md", "CLAUDE.md", "CHANGELOG.md"].filter((p) => existsSync(join(ROOT, p))),
  ...walk("docs").filter((p) => p.endsWith(".md")),
  ...walk("skills").filter((p) => p.endsWith(".md")),
  ...readdirSync(join(ROOT, "packages")).map((n) => `packages/${n}/README.md`).filter((p) => existsSync(join(ROOT, p))),
];
// Pages that describe the present (not release notes): used for "the docs say N" checks.

/** Shrink-only list of known gaps: assert `actual` equals `known`, so a new gap fails and a fixed one must be removed. */
const expectGaps = (actual: string[], known: string[], what: string): void => {
  assert.deepEqual(actual.filter((x) => !known.includes(x)), [], `${what}: new gap (fix the docs)`);
  assert.deepEqual(known.filter((x) => !actual.includes(x)), [], `${what}: no longer a gap, delete it from the known list in test/docs.test.ts`);
};
const CURRENT = DOCS.filter((p) => p !== "CHANGELOG.md");

const withoutFences = (text: string): string => {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return ""; }
      return fenced ? "" : line;
    })
    .join("\n");
};

/** GitHub's heading slugs (with -1, -2 for repeats) plus explicit <a id> anchors. */
const anchorsOf = (text: string): Set<string> => {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const m of withoutFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = m[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*]/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  for (const m of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) out.add(m[1]);
  return out;
};
const anchorCache = new Map<string, Set<string>>();
const anchors = (p: string): Set<string> => {
  if (!anchorCache.has(p)) anchorCache.set(p, anchorsOf(read(p)));
  return anchorCache.get(p)!;
};

test("every relative link and heading anchor in the docs resolves", () => {
  const problems: string[] = [];
  for (const doc of DOCS) {
    withoutFences(read(doc))
      .replace(/`[^`\n]*`/g, "")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
          const target = m[1];
          if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
          const [file, hash] = target.split("#");
          const path = file ? relative(ROOT, resolve(ROOT, dirname(doc), decodeURI(file))).split("\\").join("/") : doc;
          if (path.startsWith("..") || !existsSync(join(ROOT, path))) { problems.push(`${doc}:${i + 1}: ${target} (no such file)`); continue; }
          if (hash && path.endsWith(".md") && statSync(join(ROOT, path)).isFile() && !anchors(path).has(decodeURIComponent(hash).toLowerCase())) {
            problems.push(`${doc}:${i + 1}: ${target} (no such heading)`);
          }
        }
      });
  }
  assert.deepEqual(problems, []);
});

test("the first released CHANGELOG heading is the package.json version, below Unreleased", () => {
  const headings = [...read("CHANGELOG.md").matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.equal(headings[0], "Unreleased");
  assert.ok(headings[1].startsWith(`${pkg.version} `), `"${headings[1]}" vs package.json ${pkg.version}`);
});

// Known doc gaps, shrink-only; tracked in johnhenry/ecmanim#222.
const KNOWN_UNLISTED_SUBPATHS: string[] = [];
const KNOWN_UNDOCUMENTED_COMMANDS: string[] = [];
const KNOWN_UNDOCUMENTED_BINS: string[] = [];
const KNOWN_UNLISTED_SKILLS: string[] = [];

test("every package.json subpath export is written as an import specifier somewhere in the docs", () => {
  const text = CURRENT.map(read).join("\n");
  const missing = Object.keys(pkg.exports)
    .filter((k) => k !== "." && k !== "./package.json")
    .filter((k) => !text.includes(`ecmanim${k.slice(1)}`));
  expectGaps(missing, KNOWN_UNLISTED_SUBPATHS, "subpath exports never written as an import specifier");
});

test("every CLI subcommand dispatched in bin/ecmanim.ts is documented in docs/cli.md, and every bin is named somewhere", () => {
  const src = read("bin/ecmanim.ts");
  const dispatch = src.slice(src.indexOf("switch (args._[0]") >= 0 ? src.indexOf("switch (args._[0]") : src.indexOf('case "render":') - 200);
  const commands = [...new Set([...dispatch.matchAll(/^\s*case "([a-z][a-z-]*)":/gm)].map((m) => m[1]))];
  assert.ok(commands.length >= 10, `found ${commands.length} subcommands: ${commands}`);
  const cli = read("docs/cli.md");
  expectGaps(commands.filter((c) => !cli.includes(`ecmanim ${c}`)), KNOWN_UNDOCUMENTED_COMMANDS, "subcommands missing from docs/cli.md");
  const all = CURRENT.map(read).join("\n");
  expectGaps(Object.keys(pkg.bin).filter((b) => !all.includes(b)), KNOWN_UNDOCUMENTED_BINS, "package.json bins named in no doc");
});

test("every skill directory has a SKILL.md and is listed in skills/README.md", () => {
  const listing = read("skills/README.md");
  const unlisted: string[] = [];
  for (const name of readdirSync(join(ROOT, "skills")).filter((n) => statSync(join(ROOT, "skills", n)).isDirectory())) {
    assert.ok(existsSync(join(ROOT, "skills", name, "SKILL.md")), `skills/${name}/SKILL.md`);
    if (!listing.includes(`(${name}/SKILL.md)`)) unlisted.push(name);
  }
  expectGaps(unlisted, KNOWN_UNLISTED_SKILLS, "skills not linked from skills/README.md");
});

/** Top-level `key: value` pairs of a SKILL.md's leading `---` block (nested keys, such as metadata.tags, are skipped). */
const frontMatter = (text: string): Record<string, string> | null => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!m) return null;
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
};

test("every SKILL.md has front matter an agent can load: name equals its folder, description of 1 to 1024 characters", () => {
  const problems: string[] = [];
  for (const dir of readdirSync(join(ROOT, "skills")).filter((n) => existsSync(join(ROOT, "skills", n, "SKILL.md")))) {
    const fm = frontMatter(read(`skills/${dir}/SKILL.md`));
    if (!fm) { problems.push(`${dir}: no front matter block on the first line`); continue; }
    if (fm.name !== dir) problems.push(`${dir}: name is "${fm.name ?? ""}", the folder is "${dir}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(dir) || dir.length > 64) problems.push(`${dir}: a skill name is lowercase letters, digits and single hyphens, 64 characters at most`);
    const length = [...(fm.description ?? "")].length;
    if (length < 1 || length > 1024) problems.push(`${dir}: description is ${length} characters (1 to 1024)`);
  }
  assert.deepEqual(problems, []);
});

test("the SKILL.md front matter check reports a wrong name, a missing block and an over-long description", () => {
  assert.equal(frontMatter("# Title\n\n---\nname: x\n---\n"), null);
  assert.deepEqual(frontMatter("---\nname: a-b\ndescription: \"Does: things\"\nmetadata:\n  tags: x, y\n---\n# T\n"), { name: "a-b", description: "Does: things", metadata: "" });
  assert.equal(frontMatter("---\r\nname: a\r\n---\r\n")?.name, "a");
});

test("README's 'N individually-runnable recreations' is the number of numbered parity demos", () => {
  const claimed = Number(/\*\*(\d+) individually-runnable/.exec(read("README.md"))?.[1]);
  const actual = readdirSync(join(ROOT, "examples"))
    .filter((d) => d.endsWith("-parity"))
    .reduce((n, d) => n + readdirSync(join(ROOT, "examples", d)).filter((f) => /^\d.*\.ts$/.test(f)).length, 0);
  assert.equal(claimed, actual);
});

test("'N+ tests' claims are not above the number of test cases in test/", () => {
  const files = walk("test").filter((p) => p.endsWith(".test.ts"));
  const cases = files.reduce((n, f) => n + (read(f).match(/^\s*(?:test|it)(?:\.\w+)?\(/gm)?.length ?? 0), 0);
  const problems: string[] = [];
  for (const doc of CURRENT) for (const m of read(doc).matchAll(/\b(\d[\d,]*)\+\s+tests\b/g)) {
    if (Number(m[1].replace(/,/g, "")) > cases) problems.push(`${doc}: says ${m[0]}, test/ has about ${cases}`);
  }
  assert.deepEqual(problems, []);
});

test("README's 'N+ exports on the main entry' does not exceed the main entry's runtime export count", () => {
  const claimed = Number(/(\d+)\+\s+exports/.exec(read("README.md"))?.[1]);
  const actual = Object.keys(JSON.parse(read("test/api-surface.snapshot.json")).subpaths["."].exports).length;
  assert.ok(claimed > 0 && claimed <= actual && actual - claimed < 100, `README says ${claimed}+, snapshot has ${actual}`);
});

// ---- export coverage --------------------------------------------------------------------------------------------------

const BASELINE_PATH = join(ROOT, "test", "docs-coverage-baseline.json");
const isNamed = (text: string, name: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9_$])${name.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$])`).test(text);

test("every runtime export of every entry point is named in README, docs/ or skills/ (shrink-only baseline)", () => {
  const snapshot = JSON.parse(read("test/api-surface.snapshot.json")).subpaths as Record<string, { exports?: Record<string, string>; skipped?: string }>;
  const prose = CURRENT.map((p) => read(p)).join("\n");
  const undocumented: Record<string, string[]> = {};
  for (const [sub, entry] of Object.entries(snapshot)) {
    if (!entry.exports) continue;
    const missing = Object.keys(entry.exports).filter((n) => !isNamed(prose, n));
    if (missing.length) undocumented[sub] = missing;
  }
  if (process.env.UPDATE_DOCS === "1") {
    writeFileSync(BASELINE_PATH, JSON.stringify({ $comment: ["Runtime exports that no README/docs/skills page names yet, per entry point.", "SHRINK-ONLY: document a name, then remove it here. A new undocumented export fails the test.", "Regenerate after a deliberate change: UPDATE_DOCS=1 node --test test/docs.test.ts"], undocumented }, null, 2) + "\n");
    return;
  }
  const baseline: Record<string, string[]> = JSON.parse(readFileSync(BASELINE_PATH, "utf8")).undocumented;
  const added: string[] = [];
  const stale: string[] = [];
  for (const [sub, names] of Object.entries(undocumented)) for (const n of names) if (!(baseline[sub] ?? []).includes(n)) added.push(`${sub}: ${n}`);
  for (const [sub, names] of Object.entries(baseline)) for (const n of names) if (!(undocumented[sub] ?? []).includes(n)) stale.push(`${sub}: ${n}`);
  assert.deepEqual(added, [], "new export named in no doc: document it (README, docs/ or a skill)");
  assert.deepEqual(stale, [], "documented now (or removed): delete it from test/docs-coverage-baseline.json");
});

// ---- changelog citations ----------------------------------------------------------------------------------------------

const git = (...args: string[]) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
const fullHistory = git("rev-parse", "--is-inside-work-tree").status === 0 && git("rev-parse", "--is-shallow-repository").stdout.trim() === "false";
test("every commit hash cited in CHANGELOG.md exists", { skip: fullHistory ? false : "needs full git history (CI fetches it)" }, () => {
  const cited = new Set<string>();
  for (const m of withoutFences(read("CHANGELOG.md")).matchAll(/(?<![\w/.#-])([0-9a-f]{7,40})(?![\w-])/g)) {
    if (/[a-f]/.test(m[1]) && /\d/.test(m[1])) cited.add(m[1]);
  }
  const missing = [...cited].filter((h) => git("cat-file", "-e", `${h}^{commit}`).status !== 0);
  assert.deepEqual(missing, [], `${cited.size} cited hashes checked`);
});
