// Packaging and isolation: the MCP SDK and zod are OPTIONAL peers that only the `mcp` subcommand loads, the tarball
// ships the skills and the mcp entry, and the core entries still work with the peers absent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "./_util.ts";

const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
const BUILT = existsSync(join(REPO, "dist", "mcp", "server.js")) && existsSync(join(REPO, "dist", "bin", "ecmanim.js"));
const SKIP = BUILT ? false : "dist/ is not built (run `npm run build` first): package checks skipped";

test("the MCP SDK and zod are optional peers, not dependencies", () => {
  for (const name of ["@modelcontextprotocol/server", "zod"]) {
    assert.ok(pkg.peerDependencies?.[name], `${name} is a peerDependency`);
    assert.equal(pkg.peerDependenciesMeta?.[name]?.optional, true, `${name} is optional`);
    for (const field of ["dependencies", "optionalDependencies"]) assert.equal(pkg[field]?.[name], undefined, `${name} is not in ${field}`);
    assert.ok(pkg.devDependencies?.[name], `${name} is a devDependency so tests can run`);
  }
  assert.ok(pkg.devDependencies["@modelcontextprotocol/client"], "the SDK client is a devDependency (tests only)");
});

test("only src/mcp/server.ts imports the optional peers; nothing else under src/ or bin/ does", () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith(".ts") && files.push(join(d, n))));
  walk(join(REPO, "src"));
  walk(join(REPO, "bin"));
  const offenders = files
    .filter((f) => /["'](?:@modelcontextprotocol\/|zod["'/])/.test(readFileSync(f, "utf8").split("\n").filter((l) => /\b(?:from|import)\b/.test(l)).join("\n")))
    .map((f) => relative(REPO, f).replaceAll("\\", "/"))
    .filter((f) => f !== "src/mcp/server.ts");
  assert.deepEqual(offenders, []);
  // and nothing reaches server.ts statically except its own index (the ./mcp entry)
  const importers = files.filter((f) => /from\s+["'][^"']*mcp\/server(?:\.ts|\.js)?["']/.test(readFileSync(f, "utf8"))).map((f) => relative(REPO, f).replaceAll("\\", "/"));
  assert.deepEqual(importers, []);
  const indexImports = readFileSync(join(REPO, "src/index.ts"), "utf8") + readFileSync(join(REPO, "src/node.ts"), "utf8") + readFileSync(join(REPO, "src/browser.ts"), "utf8");
  assert.ok(!/mcp/.test(indexImports), "no library entry point mentions the mcp module");
});

test("npm pack --dry-run includes the skills (all 14) and the mcp entry", { skip: SKIP }, () => {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: REPO, encoding: "utf8", shell: process.platform === "win32" });
  const files: string[] = JSON.parse(out)[0].files.map((f: { path: string }) => f.path);
  for (const must of ["dist/mcp/index.js", "dist/mcp/index.d.ts", "dist/mcp/server.js", "dist/mcp/cli.js", "dist/bin/ecmanim.js", "skills/ecmanim-mcp/SKILL.md", "skills/README.md"]) assert.ok(files.includes(must), `tarball has ${must}`);
  const skills = new Set(files.filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f)).map((f) => f.split("/")[1]));
  assert.equal(skills.size, readdirSync(join(REPO, "skills")).filter((n) => statSync(join(REPO, "skills", n)).isDirectory()).length);
  assert.equal(skills.size, 14);
  assert.ok(pkg.exports["./mcp"], "./mcp subpath is exported");
});

// A Node loader that makes the optional peers unresolvable, exactly as if they were not installed.
function absentPeersLoader(): string {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-nopeers-"));
  writeFileSync(join(dir, "hooks.mjs"), `export async function resolve(spec, ctx, next) {
  if (/^(@modelcontextprotocol\\/|zod($|\\/))/.test(spec)) {
    const e = new Error("Cannot find package '" + spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/") + "' imported from " + (ctx.parentURL ?? "?"));
    e.code = "ERR_MODULE_NOT_FOUND";
    throw e;
  }
  return next(spec, ctx);
}\n`);
  writeFileSync(join(dir, "register.mjs"), `import { register } from "node:module";\nregister(${JSON.stringify(pathToFileURL(join(dir, "hooks.mjs")).href)});\n`);
  return pathToFileURL(join(dir, "register.mjs")).href;
}

test("with the optional peers ABSENT the core entries import and the CLI works; only `mcp` asks for them", { skip: SKIP }, () => {
  const reg = absentPeersLoader();
  const cwd = mkdtempSync(join(tmpdir(), "ecmanim-throwaway-"));
  const run = (args: string[]) => spawnSync(process.execPath, ["--import", reg, ...args], { cwd, encoding: "utf8", input: "" });
  const entries = ["index", "node", "service", "measure/index", "authoring", "browser"];
  for (const e of entries) {
    const r = run(["--input-type=module", "-e", `const m = await import(${JSON.stringify(pathToFileURL(join(REPO, "dist", `${e}.js`)).href)}); if (Object.keys(m).length < 1) process.exit(3);`]);
    assert.equal(r.status, 0, `dist/${e}.js imports without the peers: ${r.stderr}`);
  }
  const bin = join(REPO, "dist", "bin", "ecmanim.js");
  const help = run([bin, "--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /ecmanim mcp --project/);
  const hc = run([bin, "validate-timeline", join(REPO, "docs", "fixtures", "does-not-exist.json")]);
  assert.ok(!/@modelcontextprotocol|zod/.test(hc.stderr), "other commands never touch the peers");
  const mcp = run([bin, "mcp", "--project", cwd]);
  assert.equal(mcp.status, 2);
  assert.match(mcp.stderr, /npm install @modelcontextprotocol\/server zod/);
  assert.equal(mcp.stdout, "");
  const sub = run(["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(join(REPO, "dist", "mcp", "index.js")).href)})`]);
  assert.notEqual(sub.status, 0, "the ./mcp entry itself needs the peers");
  assert.match(sub.stderr, /Cannot find package/);
});
