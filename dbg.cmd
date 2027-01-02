mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1
ECMANIM_REQUIRE_BROWSER=1 node --test test/shader-mobject.test.ts test/issue-161-shader-browser.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |\.test\.ts:" | cut -c1-300 | head -90
ECMANIM_REQUIRE_BROWSER=1 node --test test/webgl-alpha-browser.test.ts 2>&1 | grep -E "✖|^. (pass|fail)"
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
