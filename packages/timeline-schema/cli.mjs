#!/usr/bin/env node
/**
 * timeline-validate <file.json>... [--quiet]
 * Exit code 0 when every file is valid, 1 otherwise, 2 on usage errors.
 */
import { readFileSync } from "node:fs";
import { validate, satisfies, SCHEMA_VERSION } from "./index.mjs";

const args = process.argv.slice(2);
if (args.includes("--version")) { console.log(SCHEMA_VERSION); process.exit(0); }
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`usage: timeline-validate <file.json>... [--quiet]\nValidates motion timeline documents against schema ${SCHEMA_VERSION}.`);
  process.exit(args.length === 0 ? 2 : 0);
}
const quiet = args.includes("--quiet");
const files = args.filter((a) => !a.startsWith("--"));
let failed = 0;
for (const file of files) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    console.error(`${file}: cannot read JSON: ${err.message}`);
    failed++;
    continue;
  }
  const { valid, errors } = validate(doc);
  if (valid) {
    if (!quiet) console.log(`${file}: valid (schemaVersion ${doc.schemaVersion})`);
    continue;
  }
  failed++;
  if (typeof doc?.schemaVersion === "string" && !satisfies(doc.schemaVersion)) {
    console.error(`${file}: schemaVersion ${doc.schemaVersion} is not readable by this validator (${SCHEMA_VERSION})`);
  }
  for (const e of errors) console.error(`${file}: ${e.path || "(root)"}: ${e.message}`);
}
process.exit(failed ? 1 : 0);
