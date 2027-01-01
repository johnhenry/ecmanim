node --test test/issue-540-once.test.ts 2>&1 | grep -E "^✖|^. (pass|fail)|^  [+-] |rror" | head -40
RUNS=100000 node --test test/issue-541-out-of-a-shape.test.ts test/issue-55*.test.ts test/issue-53*.test.ts test/issue-527*.test.ts test/issue-508*.test.ts 2>&1 | grep -vE '^✔|^ℹ (suites|canc|todo|skip)|^ +at ' | cut -c1-400 | head -60
