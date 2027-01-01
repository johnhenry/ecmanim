node --test test/issue-543*.test.ts test/service*.test.ts 2>&1 | grep -E '^✖|^. (pass|fail)|^  [+-] |rror' | head -40
