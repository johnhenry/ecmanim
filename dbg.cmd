node --test test/issue-160-look.test.ts test/webgl-text-batching.test.ts test/api-surface.test.ts 2>&1 | grep -E "^ *✖|ssert|pixels|^. (pass|fail)"
