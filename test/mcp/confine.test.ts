import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRoot, resolveInRoot, toRel, ConfinementError } from "../../src/mcp/confine.ts";
import { makeProject } from "./_util.ts";

const refused = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: any) => e instanceof ConfinementError && re.test(e.message));

test("openRoot refuses an unset, empty, missing or non-directory root", () => {
  refused(() => openRoot(undefined), /--project/);
  refused(() => openRoot(""), /--project/);
  refused(() => openRoot(join(tmpdir(), "ecmanim-no-such-dir-xyz")), /not a directory|does not exist/);
  const f = join(mkdtempSync(join(tmpdir(), "ecm-")), "file.txt");
  writeFileSync(f, "x");
  refused(() => openRoot(f), /not a directory/);
});

test("openRoot returns the real path of the root", () => {
  const { root } = makeProject();
  assert.equal(openRoot(root), root);
  const link = join(mkdtempSync(join(tmpdir(), "ecm-")), "link");
  symlinkSync(root, link);
  assert.equal(openRoot(link), realpathSync(root));
});

test("resolveInRoot accepts a plain relative file, including through an in-root symlink", () => {
  const { root } = makeProject();
  assert.equal(resolveInRoot(root, "scenes/tiny.ts", { kind: "file" }), join(root, "scenes", "tiny.ts"));
  assert.equal(resolveInRoot(root, "./scenes/tiny.ts", { kind: "file" }), join(root, "scenes", "tiny.ts"));
  assert.equal(resolveInRoot(root, "inside-link.ts", { kind: "file" }), join(root, "scenes", "tiny.ts"));
  assert.equal(toRel(root, join(root, "scenes", "tiny.ts")), "scenes/tiny.ts");
});

test("resolveInRoot refuses absolute paths, drive letters, URLs and backslash roots", () => {
  const { root, outside } = makeProject();
  for (const p of [join(outside, "scene.ts"), "/etc/passwd", "C:\\Windows\\x", "c:/x", "file:///etc/passwd", "\\\\host\\share", "\\x"]) {
    refused(() => resolveInRoot(root, p, { kind: "file" }), /relative|absolute/);
  }
});

test("resolveInRoot refuses '..' segments however they are spelled", () => {
  const { root } = makeProject();
  for (const p of ["../outside/scene.ts", "scenes/../../outside/scene.ts", "..", "scenes/..\\..\\x", "a/./../../b"]) {
    refused(() => resolveInRoot(root, p, { kind: "file" }), /\.\./);
  }
});

test("resolveInRoot refuses empty, non-string, NUL and over-long input", () => {
  const { root } = makeProject();
  for (const p of ["", undefined, null, 5, {}, "a\0b", "x".repeat(600)]) refused(() => resolveInRoot(root, p as any, { kind: "file" }), /path/);
});

test("resolveInRoot refuses a symlink that leaves the root, as a directory component or as the file itself", () => {
  const { root } = makeProject();
  refused(() => resolveInRoot(root, "escape-dir/scene.ts", { kind: "file" }), /outside the project/);
  refused(() => resolveInRoot(root, "escape-file.ts", { kind: "file" }), /outside the project/);
  refused(() => resolveInRoot(root, "escape-dir", { kind: "dir" }), /outside the project/);
});

test("resolveInRoot refuses a missing file and the wrong kind", () => {
  const { root } = makeProject();
  refused(() => resolveInRoot(root, "scenes/nope.ts", { kind: "file" }), /not found/);
  refused(() => resolveInRoot(root, "scenes", { kind: "file" }), /not a file/);
  refused(() => resolveInRoot(root, "scenes/tiny.ts", { kind: "dir" }), /not a directory/);
});

test("resolveInRoot refuses a path whose real location is a sibling that shares the root's name prefix", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ecm-")));
  mkdirSync(join(base, "proj"));
  mkdirSync(join(base, "proj-evil"));
  writeFileSync(join(base, "proj-evil", "a.ts"), "x");
  symlinkSync(join(base, "proj-evil"), join(base, "proj", "link"));
  refused(() => resolveInRoot(join(base, "proj"), "link/a.ts", { kind: "file" }), /outside the project/);
});
