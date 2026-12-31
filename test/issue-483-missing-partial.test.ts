// #483: a partial that disappears during a render gave a shorter video, without an error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/node.ts";
import { partialNames } from "../src/renderer/partial_cache.ts";

const dir = mkdtempSync(join(tmpdir(), "ecm-483-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const options = { pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false };

test("render(): a segment that is gone at the end is an error, and no video is written", async () => {
  const output = join(dir, "a.mp4"), cache = join(dir, "partial");
  await assert.rejects(render(async (s: any) => {
    await s.wait(0.5);
    await s.wait(0.6);
    // The first two are finished, or will be: remove them as another process would.
    await s.wait(0.7);
    for (let i = 0; i < 200 && !readdirSync(cache).some((f) => !f.includes(".tmp-")); i++) await new Promise((r) => setTimeout(r, 25));
    for (const f of readdirSync(cache)) if (!f.includes(".tmp-")) rmSync(join(cache, f));
    await s.wait(0.8);
  }, { ...options, output }), /cannot join the video: segment 0 is missing/);
  assert.equal(existsSync(output), false);
});

test("a segment without a frame has no file, and that is fine", async () => {
  const output = join(dir, "b.mp4");
  await render(async (s: any) => { await s.wait(0.5); await s.wait(0); await s.wait(0.4); }, { ...options, output });
  assert.equal(existsSync(output), true);
});

test("inOrder(): loose frames are needed when the render knows of them", () => {
  const names = partialNames(join(dir, "none"), "c0c0c0c0", "mp4", join(dir, "c.mp4"));
  const empty = [{ index: 0, hash: "aaaaaaaa", startFrame: 0, endFrame: 0 }];
  assert.deepEqual(names.inOrder(empty), []);
  assert.deepEqual(names.inOrder(empty, () => false), []);
  assert.throws(() => names.inOrder(empty, (i) => i === 0), /the part after segment 0 is missing/);
  assert.throws(() => names.inOrder([{ ...empty[0], endFrame: 3 }]), /segment 0 is missing/);
});
