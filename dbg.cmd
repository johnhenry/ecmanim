npm run type-check 2>&1 | tail -5
node --test test/issue-222*.test.ts test/arrow-square-tip.test.ts test/mc-scene-transitions.test.ts test/ce-*.test.ts test/issue-133*.test.ts 2>&1 | grep -E "^ *✖|ssert|rror|^ *[+-] |^. (pass|fail)" | cut -c1-300 | head -60
