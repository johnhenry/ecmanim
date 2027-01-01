curl -sSfL -o dv.zip https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.zip
sha256sum dv.zip; unzip -q dv.zip; find . -name DejaVuSans.ttf -not -path "./node_modules/*"
ECMANIM_PINNED_FONT="$(cygpath -w "$PWD/dejavu-fonts-ttf-2.37/ttf/DejaVuSans.ttf")" node --test test/ass-mobject.test.ts 2>&1 | grep -E "^✖|^. (pass|fail|skip)|^  [+-] |rror" | head -60
