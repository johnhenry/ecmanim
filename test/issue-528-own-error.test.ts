// The unfinished file of a failed render that cannot be removed does not take the place of the scene's own error (#528).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discard } from "../src/renderer/ffmpeg.ts";

const locked = () => { throw Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" }); };

test("a file that is held for a moment is removed later", async () => {
  let tries = 0;
  await discard("a", () => { if (++tries < 4) locked(); });
  assert.equal(tries, 4);
});

test("a file that stays locked is left, without an error", async () => {
  let tries = 0;
  await discard("a", () => { tries++; locked(); });
  assert.ok(tries > 4);
});

test("a file and a missing one", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "ecm-528-")), "a");
  writeFileSync(file, "x");
  await discard(file);
  assert.ok(!existsSync(file));
  await discard(file);
});
