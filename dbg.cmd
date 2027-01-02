node --test test/ass-mobject.test.ts test/deck-markdown.test.ts 2>&1 | grep -vE "^ +at |^✔" | grep -E "^✖|ssert|rror|differs|off|between|begins" | cut -c1-220 | sort -u | head -70
export ECMANIM_DEMO_QUALITY=low
mkdir -p dbg-out/old dbg-out/new; sudo apt-get install -y -qq imagemagick >/dev/null 2>&1
cp -r test/golden dbg-out/old/golden; rm -f test/golden/ass/*.actual.png
UPDATE_SNAPSHOTS=1 node --test test/ass-mobject.test.ts > /dev/null 2>&1
npm run corpus -- render ass-parity reveal-slidev-parity | tail -8
git status --short test; cp -r test/golden dbg-out/new/golden
for f in $(git diff --name-only -- test/golden | grep png$); do n=$(echo $f | tr / _); montage dbg-out/old/${f#test/} dbg-out/new/${f#test/} -geometry 480x270+3+3 -tile 2x1 -background '#888' dbg-out/$n; done
montage $(ls dbg-out/test_golden_ass_*.png | head -24) -geometry 486x140+2+2 -tile 2x dbg-out/sheet.png
rm -rf dbg-out/old
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror"; grep -E "^. (tests|pass|fail)" dbg-all.txt
