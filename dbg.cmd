echo 'B == this'; timeout 600 node --no-warnings bench.mjs; rm -rf dbg-out; mkdir dbg-out
git fetch -q --depth 1 origin main; cp -r src /tmp/src; git checkout -q FETCH_HEAD -- src; echo "B == main"; timeout 600 node --no-warnings bench.mjs; rm -rf src; cp -r /tmp/src src
node --no-warnings zz.mjs | grep Z; echo GROWTH;  node --test test/issue-540-growth.test.ts 2>&1 | grep -vE "^ +at " | head -150

node --test test/issue-540-once.test.ts 2>&1 | grep -E "^✖|^. (pass|fail)|^  [+-] |rror" | head -40
sed -i.bak 's/if (x === old) return true; seen/if (false) return true; seen/' src/animation/hand_over.ts; echo WITHOUT; node --test test/issue-540-once.test.ts 2>&1 | grep -E "^✖|^. (pass|fail)|^  [+-] |rror" | head; mv src/animation/hand_over.ts.bak src/animation/hand_over.ts
RUNS=120000 node --test test/issue-541-out-of-a-shape.test.ts test/issue-55*.test.ts test/issue-53*.test.ts test/issue-527*.test.ts test/issue-508*.test.ts 2>&1 | grep -vE '^✔|^ℹ (suites|canc|todo|skip)|^ +at ' | cut -c1-400 | head -60
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror"; grep -E "^. (tests|pass|fail)" dbg-all.txt
