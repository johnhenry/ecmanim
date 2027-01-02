mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1; npm run build >/dev/null 2>&1
EDITOR_PICTURE=dbg-out/editor.png ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-158-studio-editor.test.ts test/studio-corrections.test.ts test/studio-corrections-browser.test.ts test/issue-159-studio-steps.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |\.test\.ts:|is not" | cut -c1-300 | grep -v "✔.*(correct|Correct)" | head -110
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
