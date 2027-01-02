mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1; npm run build >/dev/null 2>&1
EDITOR_PICTURE=dbg-out/editor.png ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-158-studio-editor.test.ts test/studio*.test.ts test/api-surface.test.ts 2>&1 | grep -E "^ *✖|ssert|^ *[+-] |is not|^. (pass|fail)" | head -40
