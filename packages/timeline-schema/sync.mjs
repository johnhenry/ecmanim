#!/usr/bin/env node
/**
 * Copies timeline.schema.json into ecmanim's source as a TS module, so the
 * ecmanim package can validate timeline.json without depending on this
 * package being published. test/timeline-schema.test.ts fails if the two
 * drift apart. Run from the repo root: npm run timeline-schema:sync
 */
import { readFileSync, writeFileSync } from "node:fs";

const json = JSON.parse(readFileSync(new URL("./timeline.schema.json", import.meta.url), "utf8"));
const out = new URL("../../src/timeline/schema.generated.ts", import.meta.url);
writeFileSync(
  out,
  `// Generated from packages/timeline-schema/timeline.schema.json by\n` +
    `// packages/timeline-schema/sync.mjs. Do not edit by hand.\n\n` +
    `/** The motion timeline JSON Schema (draft 2020-12) this build of ecmanim writes. */\n` +
    `export const TIMELINE_JSON_SCHEMA: Record<string, any> = ${JSON.stringify(json, null, 2)};\n`,
);
console.log(`wrote ${out.pathname}`);
