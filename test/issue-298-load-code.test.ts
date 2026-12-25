import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Code, codeLanguageOf, loadCode } from "../src/node.ts";
import { loadCode as loadCodeInBrowser } from "../src/browser.ts";

test("loadCode in Node: # and ? in a file name, and file URLs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-code-"));
  try {
    for (const name of ["a#b.rs", "c?d.rs", "e.js#f.rs", "g h.rs"].filter((f) => process.platform !== "win32" || !f.includes("?"))) {
      const file = join(dir, name);
      writeFileSync(file, "fn x() {}");
      for (const from of [file, pathToFileURL(file), pathToFileURL(file).href]) {
        const code = await loadCode(from);
        assert.deepEqual([code.codeString, code.language], ["fn x() {}", "rust"], String(from));
      }
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("loadCode fetches http(s) URLs, in Node too, as text or URL objects", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: any) => {
    asked.push(String(url));
    return String(url).includes("none") ? new Response("no", { status: 404 }) : new Response("x = 1\n");
  });
  for (const load of [loadCode, loadCodeInBrowser]) {
    for (const url of ["https://example.com/a.py?raw=b.js#c.go", new URL("http://example.com/a.py?x")]) {
      const code = await load(url);
      assert.deepEqual([code.codeString, code.language], ["x = 1", "python"]);
    }
    await assert.rejects(load("https://example.com/none.py"), /answered 404/);
  }
  assert.equal(asked.length, 6);
  assert.equal((await loadCodeInBrowser("src/a.py?v=2")).language, "python", "relative to the page");
});

test("codeLanguageOf: names and URLs", () => {
  assert.deepEqual(["a#b.rs", "a.rs?raw=1", "https://x.y/a.rs?f=b.py", "https://x.rs/", "C:\\d#\\e.go", "a#b"].map(codeLanguageOf), ["rust", "rust", "rust", undefined, "go", undefined]);
});

test("Code.themes cannot be changed", () => {
  assert.throws(() => (Code.themes as string[]).push("x"), TypeError);
});
