export ECMANIM_DEMO_QUALITY=low
npm run corpus -- render 2>&1 | tail -40
npm run corpus -- diff | tail -40
mkdir -p dbg-out; (cd test/golden/parity; find . -name '*.case.json' | tar cf - -T -) | tar xf - -C dbg-out; git status --short | head -60
node --test test/parity-corpus.test.ts test/golden-parity.test.ts 2>&1 | grep -E "^✖|^. (tests|pass|fail)|rror" | head -30
