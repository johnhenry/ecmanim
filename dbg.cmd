node --test test/issue-153-text-mode.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |text-mode.test.ts:" | cut -c1-250 | head -60
