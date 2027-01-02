export ECMANIM_DEMO_QUALITY=low
npm run corpus -- render 2>&1 | tail -40
npm run corpus -- diff | tail -40
mkdir -p dbg-out; (cd test/golden/parity; find . -name '*.case.json' | tar cf - -T -) | tar xf - -C dbg-out; git status --short | head -60
node --test test/parity-corpus.test.ts test/golden-parity.test.ts 2>&1 | grep -E "^✖|^. (tests|pass|fail)|rror" | head -30
sudo apt-get install -y -qq imagemagick >/dev/null 2>&1
cd test/golden/parity; ls */*.png | grep -v actual > /tmp/list; split -l 6 /tmp/list /tmp/part-
for p in /tmp/part-a?; do montage $(cat $p) -geometry 760x428+4+4 -tile 2x3 -background '#888' ../../../dbg-out/$(basename $p).png; done
