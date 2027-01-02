export ECMANIM_DEMO_QUALITY=low
mkdir -p dbg-out; G=test/golden/parity/ass-parity; cp $G/03* dbg-out/; cp $G/01* dbg-out/; rm $G/03-export-roundtrip.png $G/01-karaoke-sweep.png
npm run corpus -- render ass-parity | tail -4
mkdir dbg-out/new; cp $G/0[13]* dbg-out/new
node --test test/ass-mobject.test.ts test/deck-markdown.test.ts test/golden-parity.test.ts test/parity-corpus.test.ts 2>&1 | grep -E "^✖|^. (pass|fail)"
