// ecmanim's failure categories follow the contract shared with Constrain and Window Algebra.
// docs/shared-contract.json is a vendored copy of Constrain's fixture (see its `_vendored` key).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REASON_CATEGORY, categoryOf } from "../src/measure/index.ts";

const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, "../docs/shared-contract.json"), "utf8"));

// Binding decisions: one category per reason name across the libraries, and `conflict` for an unlisted reason.
const SHARED_REASONS: Record<string, string> = {
  "duplicate-id": "conflict", "limit-exceeded": "conflict", "unknown-target": "missing", "stale-measurement": "missing",
  "nested-targets": "invalid", "size-changed": "invalid", "plan-rejected": "conflict", "apply-failed": "failed",
  "solver-threw": "failed", "restore-failed": "failed",
};

test("vendored fixture names its source commit", () => {
  assert.match(fixture._vendored.commit, /^[0-9a-f]{40}$/);
  assert.match(fixture._vendored.source, /constrain/);
});

test("every category in the table is one the fixture lists", () => {
  for (const [reason, cat] of Object.entries(REASON_CATEGORY)) assert.ok(fixture.categories.includes(cat), `${reason}: ${cat}`);
});

test("shared reasons carry the shared category", () => {
  const shared = { ...SHARED_REASONS, ...(fixture.reasons ?? {}) };
  for (const [reason, cat] of Object.entries(shared)) {
    if (reason in REASON_CATEGORY) assert.equal(REASON_CATEGORY[reason], cat, reason);
  }
  assert.equal(REASON_CATEGORY["duplicate-id"], "conflict");
  assert.equal(REASON_CATEGORY["limit-exceeded"], "conflict");
});

test("an unlisted reason is conflict", () => {
  assert.equal(categoryOf("some-extension-reason"), "conflict");
});

test("failures carry the required fields and no `code`", () => {
  for (const k of fixture.failure.required) assert.ok(["ok", "reason", "category"].includes(k));
  assert.deepEqual(fixture.failure.forbidden, ["code"]);
});
