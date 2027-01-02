mkdir -p dbg-out
node --test test/issue-136*.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |\.test\.ts:" | cut -c1-250 | head -90
cat > u.ts <<'X'
import { MathTex, DecimalNumber, VGroup, Scene, render, initMathTex } from "./src/node.ts";
await initMathTex();
class S extends Scene { async construct(){
  const a=new MathTex("v = 12.5\\,\\tfrac{\\text{m}}{\\text{s}} + x^{25}"), b=a.copy() as MathTex, c=a.copy() as MathTex;
  b.makeNumberChangeable("12.5"); b.makeNumberChangeable(25);
  c.makeNumberChangeable("12.5")!.setValue(81.7); c.makeNumberChangeable(25)!.setValue(-3);
  this.add(new VGroup(a,b,c,new DecimalNumber({re:1.5,im:-2}),new DecimalNumber(1234.5,{mobClass:MathTex,unit:"\\,\\text{cm}^2"})).arrange([0,-1,0],.5)); await this.wait(.2);
}}
await render(S,{output:"dbg-out/n.mp4",quality:"medium",fps:5,verbose:false});
X
node u.ts; ffmpeg -v error -i dbg-out/n.mp4 -frames:v 1 dbg-out/n.png; rm u.ts
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
