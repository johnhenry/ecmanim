mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1; npm run build 2>&1 | tail -5
PICTURES=$PWD/dbg-out ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-180-shadows-browser.test.ts test/lights.test.ts test/issue-161-shader-browser.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|not \[|, not|actual|expected|^. (pass|fail)" | cut -c1-300 | head -90
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; git diff --stat test; cp test/api-surface.snapshot.json dbg-out
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
