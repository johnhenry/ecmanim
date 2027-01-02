mkdir -p dbg-out/g; rm test/golden/ass/*.png
UPDATE_SNAPSHOTS=1 node --test test/ass-mobject.test.ts 2>&1 | grep -E "✖|^ℹ"; node --test test/ass-mobject.test.ts 2>&1 | grep -E "✖|^ℹ (pass|fail)"
git status --short | wc -l; cp test/golden/ass/*.png dbg-out/g/
