node --test test/issue-141-graph*.test.ts test/docs*.test.ts test/api*.test.ts 2>&1 | grep -E '^✖|^. (pass|fail)|^  [+-] |rror' | head; mkdir -p dbg-out; node --no-warnings zz-pic.mjs; ls dbg-out/*
