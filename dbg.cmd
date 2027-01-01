RUNS=60738 timeout 100 node --test-name-pattern='random steps' test/zz-one.test.ts 2>&1 | grep -v '^ *at ' | grep -B60 -A40 'AssertionError' | cut -c1-260
