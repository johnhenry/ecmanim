node --test test/zz.test.ts 2>&1 | grep -E '^(T|E|M) |rror'; npm test 2>&1 | grep -A200 'failing tests' | grep -E '^test at|^✖|rror'
