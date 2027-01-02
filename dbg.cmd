mkdir -p dbg-out; cat > u.ts <<'X'
import { MathTex, Scene, render, VGroup } from "./src/node.ts";
const R = (n:number)=>Array(n).fill("x").join("\\\\ ");
class S extends Scene { async construct(){
  this.add(new MathTex("\\underline{\\text{left}}\\ \\overline{abc}\\ \\overbrace{a+b+c+d+e+f}^{n}\\ \\overrightarrow{ABCDE}").scale(1).moveTo([-2.5,3,0]));
  this.add(new MathTex(`\\left[\\begin{matrix}${R(7)}\\end{matrix}\\right]\\left(\\begin{matrix}${R(7)}\\end{matrix}\\right)\\left\\{\\begin{matrix}${R(7)}\\end{matrix}\\right\\}\\left|\\begin{matrix}${R(7)}\\end{matrix}\\right|`).scale(.7).moveTo([0,-.8,0]));
}}
await render(S,{output:`dbg-out/${process.argv[2]}.mp4`,quality:"medium",fps:5});
X
node u.ts new; git checkout origin/main -- src/mobject/mathtex.ts 2>/dev/null; git show origin/main:src/mobject/mathtex.ts > src/mobject/mathtex.ts; node u.ts old; git checkout HEAD -- .
for f in old new; do ffmpeg -v error -i dbg-out/$f.mp4 -frames:v 1 dbg-out/$f.png; done
node --test test/issue-153-text-mode.test.ts 2>&1 | grep -E "✖|✔|ssert|rror" | head -30
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
rm -f dbg-all.txt u.ts
for f in $(grep -lE "MathTex|Tex\(" examples/*-parity/*.ts examples/*/*.ts | sort -u); do n=$(echo $f | sed 's#examples/##;s#\.ts$##'); [ -f test/golden/parity/$n.png ] && timeout 300 npm run corpus -- render $n 2>&1 | grep -v "^$\|^>" | tail -2; done
git status --short | head -40; for f in $(git ls-files -m test/golden; git ls-files -o test/golden | grep actual); do mkdir -p dbg-out/g; cp $f dbg-out/g/; done
