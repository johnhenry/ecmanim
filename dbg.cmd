mkdir -p dbg-out/ass; node --test test/subtitle-and-slide-finds.test.ts 2>&1 | grep -E "^ *✖|ssert|^. (pass|fail)|at |rror"| head -40
rm test/golden/ass/*.png; UPDATE_SNAPSHOTS=1 node --test test/ass-mobject.test.ts 2>&1 | grep -E "^. (pass|fail)"; git status --short test/golden; cp test/golden/ass/*.png dbg-out/ass/
npm run build >/dev/null 2>&1; npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
