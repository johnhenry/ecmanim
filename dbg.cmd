mkdir -p dbg-out/g dbg-out/p; rm test/golden/ass/*.png
UPDATE_SNAPSHOTS=1 node --test test/ass-mobject.test.ts 2>&1 | grep -E "✖|^ℹ"; node --test test/ass-mobject.test.ts test/subtitle-and-slide-finds.test.ts test/*ass*.test.ts 2>&1 | grep -E "✖|^ℹ (pass|fail)|ssert"
rm test/golden/parity/ass-parity/*.png; npm run corpus -- render ass-parity 2>&1 | tail -4
cp test/golden/ass/*.png dbg-out/g/; cp test/golden/parity/ass-parity/* dbg-out/p/
