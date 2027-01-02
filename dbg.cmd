npm run type-check 2>&1 | tail -5
mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1
ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-166-input.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |166-input.test.ts:" | cut -c1-250 | head -90
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
ECMANIM_REQUIRE_BROWSER=1 node --test test/studio*.test.ts 2>&1 | grep -E "^ *✖|^. (pass|fail)"
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
