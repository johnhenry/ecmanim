// ecmanim's failure categories follow the contract shared with Constrain and Window Algebra.
// docs/shared-contract.json is a vendored copy of Constrain's fixture (see its `_vendored` key).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REASON_CATEGORY, categoryOf } from "../src/measure/index.ts";

const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, "../docs/shared-contract.json"), "utf8"));

test("vendored fixture names its source commit", () => {
  assert.match(fixture._vendored.commit, /^[0-9a-f]{40}$/);
  assert.match(fixture._vendored.source, /constrain/);
});

test("every category in the table is one the fixture lists", () => {
  for (const [reason, cat] of Object.entries(REASON_CATEGORY)) assert.ok(fixture.categories.includes(cat), `${reason}: ${cat}`);
});

test("every shared reason ecmanim uses carries the shared category", () => {
  const used = Object.keys(fixture.reasons).filter((r) => r in REASON_CATEGORY);
  assert.ok(used.includes("duplicate-id") && used.includes("limit-exceeded") && used.includes("unknown-target"));
  for (const r of used) assert.equal(REASON_CATEGORY[r], fixture.reasons[r], r);
  for (const [r, cat] of Object.entries(fixture.reasons)) assert.ok(fixture.categories.includes(cat as string), r);
});

test("an unlisted reason gets the fixture's default category", () => {
  assert.equal(fixture.defaultCategory, "conflict");
  assert.equal(categoryOf("some-extension-reason"), fixture.defaultCategory);
});

test("failures carry the required fields and no `code`", () => {
  assert.deepEqual(fixture.results.query.keys.slice(0, 3), fixture.failure.required);
  for (const k of fixture.failure.required) assert.ok(["ok", "reason", "category"].includes(k));
  assert.deepEqual(fixture.failure.forbidden, ["code"]);
});
