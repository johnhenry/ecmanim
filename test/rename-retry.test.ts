// Windows refuses to rename a file while another program has it open: then it is tried again for about a second.
import { test } from "node:test";
import assert from "node:assert/strict";
import { giveName } from "../src/renderer/ffmpeg.ts";

const failing = (times: number, code: string) => {
  const calls: string[][] = [];
  return { calls, rename: (from: string, to: string): void => { calls.push([from, to]); if (calls.length <= times) throw Object.assign(new Error(`${code}: operation not permitted`), { code }); } };
};

for (const code of ["EPERM", "EBUSY", "EACCES"]) test(`${code} on Windows: again until it works`, async () => {
  const r = failing(3, code);
  await giveName("a.tmp", "a", r.rename, "win32");
  assert.deepEqual(r.calls, Array(4).fill(["a.tmp", "a"]));
});

test("after about a second it is the error of the system", async () => {
  const r = failing(Infinity, "EPERM"), start = performance.now();
  await assert.rejects(giveName("a.tmp", "a", r.rename, "win32"), { code: "EPERM" });
  assert.ok(r.calls.length === 21 && performance.now() - start > 900);
});

test("another error, and every error on another system, counts at once", async () => {
  for (const [code, platform] of [["ENOENT", "win32"], ["EPERM", "linux"], ["EACCES", "darwin"]]) {
    const r = failing(1, code);
    await assert.rejects(giveName("a.tmp", "a", r.rename, platform), { code });
    assert.equal(r.calls.length, 1);
  }
});
