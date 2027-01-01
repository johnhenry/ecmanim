node --test t183.test.ts 2>&1 | grep -E '^(R|V) |rror|pass|fail' | head -40
