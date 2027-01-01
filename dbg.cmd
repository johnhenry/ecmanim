node --test test/issue-543*.test.ts test/issue-146-cache*.test.ts 2>&1 | grep -E '^✖|^. (pass|fail)|^  [+-] |rror' | head -80
