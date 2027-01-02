mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1; npm run build 2>&1 | tail -5
ECMANIM_REQUIRE_BROWSER=1 node --test test/scene-camera-backends.test.ts 2>&1 | grep -E "^ *(✖|✔)|not the same|ssert|rror|is not|actual|expected|^ *[+-] |at .*(test|src)/" | cut -c1-300 | head -60
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
