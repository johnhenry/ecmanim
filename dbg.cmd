npx playwright-core install --with-deps chromium >/dev/null 2>&1
t() { for i in $(seq 1 $1); do ECMANIM_REQUIRE_BROWSER=1 node --test test/load-video-browser.test.ts 2>&1 | grep -E "^ℹ (pass|fail)|AssertionError.*|seen live" | cut -c1-200 | tr '\n' ' '; echo; done; }
for i in 1 2 3 4 5 6; do yes > /dev/null & done
echo new; t 12
git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- src/video-browser.ts
git show FETCH_HEAD:test/load-video-browser.test.ts > test/load-video-browser.test.ts; echo old; t 12
kill $(jobs -p)
