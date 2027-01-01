node --test test/skills-code.test.ts > t.log 2>&1; awk '/failing tests/{f=1} f' t.log | grep -vE '^ +at .*(node:|assert)|^$' | head -300; grep -E '^. (pass|fail|skipped)|authoring' t.log
