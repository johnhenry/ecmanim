mkdir -p dbg-out
STORYBOARD_PICTURE=dbg-out/board.png node --test test/storyboard.test.ts test/storyboard-before-after.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |storyboard.test.ts:" | cut -c1-300 | grep -v ✔ | head -60
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
