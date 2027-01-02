node --no-warnings loop.mjs | grep -a Z
node --test test/graph*.test.ts test/issue-141*.test.ts test/*arrow*.test.ts test/*tip*.test.ts 2>&1 | grep -E "^✖|ssert|rror|^. (pass|fail)" | cut -c1-250 | head -50
mkdir -p dbg-out; node --no-warnings loop.mjs | grep -a Z; node --no-warnings pic.mjs dbg-out/now.png >/dev/null
git fetch -q --depth=1 origin main; git worktree add -q ../m FETCH_HEAD; cp pic.mjs ../m/; ln -s $PWD/node_modules ../m/node_modules; (cd ../m; node --no-warnings pic.mjs $OLDPWD/dbg-out/main.png | tail -3); rm -rf dbg-out/big* dbg-out/dots*
find dbg-out; rm loop.mjs pic.mjs
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror"; grep -E "^. (tests|pass|fail)" dbg-all.txt
