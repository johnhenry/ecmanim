npx playwright-core install --with-deps chromium >/dev/null 2>&1
ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-160-look-browser.test.ts 2>&1 | grep -B2 -A14 "TypeError" | cut -c1-200 | head -40
