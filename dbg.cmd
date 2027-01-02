node --no-warnings loop.mjs | grep -a Z
node --test test/graph*.test.ts test/issue-141*.test.ts test/*arrow*.test.ts test/*tip*.test.ts 2>&1 | grep -E "^✖|ssert|rror|^. (pass|fail)" | cut -c1-250 | head -50
rm loop.mjs
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror"; grep -E "^. (tests|pass|fail)" dbg-all.txt
