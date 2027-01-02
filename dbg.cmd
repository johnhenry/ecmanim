mkdir -p dbg-out; cat > u.ts <<'X'
import { MathTex } from "./src/node.ts";
import * as M from "./src/mobject/MathTex.ts";
for (const s of ["\\underline{\\text{left}}","\\underline{abc}","\\overline{abc}","\\underline{\\text{abcdefghijklmnop}}","\\text{left}"]) { const m:any=new MathTex(s); console.log(s, m.getWidth()/m.getHeight(), m.getWidth(), m.glyphs().map((g:any)=>[g.getLeft()[0].toFixed(2),g.getRight()[0].toFixed(2)].join(":")).join(" ")); }
X
node u.ts; git grep -n "tex2svg\|mathjax" -- src | head
