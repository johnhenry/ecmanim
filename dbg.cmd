mkdir -p dbg-out
rm test/golden/parity/ass-parity/*.png
npm run corpus -- render ass-parity 2>&1 | tail -5; git status --short
cp test/golden/parity/ass-parity/* dbg-out/
