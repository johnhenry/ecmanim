node --test test/skills-code.test.ts test/docs-runnable.test.ts test/docs.test.ts 2>&1 | grep -vE '^✔|^ +at ' | head -400
