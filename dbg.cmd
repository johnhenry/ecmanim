node --test test/issue-222-docs-values.test.ts 2>&1 | grep -A18 "interpolate is not\|strictly" | head -60
mkdir -p dbg-out
node --test test/issue-222*.test.ts test/docs*.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |~|^ *(at )?.*222" | cut -c1-300 | head -90
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror"; grep -E "^. (tests|pass|fail)" dbg-all.txt
