mkdir -p dbg-out; cat > u.ts <<'X'
import { DiGraph, Graph, Text, MathTex, Scene, render, initMathTex } from "./src/node.ts";
await initMathTex?.();
const E=[['A','B'],['B','C'],['A','D']] as any, tree={ layout: 'tree', layout_config: { root_vertex: 'A' }, layout_scale: 2.2 } as any, V=['A','B','C','D'];
const W:any={ A: 'Check input', B: 'Run', C: 'Done', D: 'Stop' };
const mob=(c:string,dy=0)=>Object.fromEntries(V.map(k=>[k,new Text(W[k],{fontSize:.3,color:c})]));
const cases:any={
 strings:()=>new DiGraph(V,E,{...tree,labels:W}),
 numbers:()=>new Graph([1,2,3,4],[[1,2],[2,3],[3,4]] as any,{layout:"circular",labels:true}),
 radius:()=>new Graph([1,2,3,4],[[1,2],[2,3],[3,4]] as any,{layout:"circular",labels:true,vertex_config:{radius:.3,color:"#58C4DD"}}),
 white:()=>new DiGraph(V,E,{...tree,labels:mob("#FFFFFF")}),
 yellow:()=>new DiGraph(V,E,{...tree,labels:mob("#FFFF00")}),
 black:()=>new DiGraph(V,E,{...tree,labels:mob("#000000")}),
 whitebg:()=>new DiGraph(V,E,{...tree,labels:W,vertex_config:{color:"#58C4DD"},edge_config:{color:"#888888"}}),
};
for (const [n,f] of Object.entries(cases)) await render(class extends Scene{async construct(){this.add((f as any)());await this.wait(.1)}},{output:`dbg-out/${process.argv[2]}-${n}.mp4`,quality:"low",fps:10,background:n==="whitebg"?"#FFFFFF":"#000000"});
X
ALL=1 node u.ts all; git show HEAD:src/mobject/graph.ts > src/mobject/graph.ts; git diff HEAD~1 --stat | tail -1; git show origin/fix/subtitle-finds:src/mobject/graph.ts > src/mobject/graph.ts; node u.ts now
for f in dbg-out/*.mp4; do ffmpeg -v error -i $f -frames:v 1 ${f%.mp4}.png; done; rm -r dbg-out/*.mp4 dbg-out/partial
