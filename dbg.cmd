node --test test/issue-153-text-mode.test.ts 2>&1 | tail -40
npm test > a.txt 2>&1; grep -E "^(ℹ|✖)" a.txt | tail -20
