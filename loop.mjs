import { DiGraph, Graph, Text, Square, Circle, Ellipse, Scene, VGroup } from "./src/index.ts";
import { render } from "./src/node.ts";
const g=new DiGraph(["A","B"],[["A","A"],["A","B"]],{layout:{A:[0,0,0],B:[2,0,0]},layout_scale:1,edge_config:{"A,A":{pathArc:5,buff:0}}});
const e=g.getEdge("A","A"); console.log("Z loop",e.getWidth(),e.getHeight(),e.getStart(),e.getEnd()); g.getVertex("A").shift([1,1,0]); g.updateEdges(); console.log("Z",e.getWidth(),e.getStart());
import fs from "node:fs"; fs.mkdirSync("dbg-out",{recursive:true});
const draw = (Kind, mk) => async (scene) => {
  const sets=[["1","2"],["Start","Run"],["Check input","Run"],["Check input","Write result"]];
  const col=[]; let x=-5.6;
  for (const [a,b] of sets) for (const d of [[0,1]]) {
    let y=2.9;
    const one=(pb)=>{ const g=mk(a,b,[x,y,0],[x+pb[0],y+pb[1],0]); scene.add(g); };
    one([1.9,0]); y=2.1; one([1.5,-0.9]); y=0.5; one([0,-1.1]); y=-1.3; one([0.5,-1.1]); x+=3.1;
  }
  await scene.wait(0.1);
};
for (const [n,mk] of [
 ["dots",(a,b,p,q)=>new DiGraph(["A","B"],[["A","B"]],{layout:{A:p,B:q},layout_scale:1,labels:{A:new Text(a,{fontSize:0.3}),B:new Text(b,{fontSize:0.3})},vertex_config:{color:"#3355aa"}})],
 ["big",(a,b,p,q)=>new DiGraph(["A","B"],[["A","B"]],{layout:{A:p,B:q},layout_scale:1,labels:{A:new Text(a,{fontSize:0.3}),B:new Text(b,{fontSize:0.3})},vertex_config:{radius:0.3,color:"#3355aa"}})],
]) await render(draw(0,mk),{output:`dbg-out/${n}.png`,format:"png",quality:"high",fps:10}).catch((e)=>console.log("Z ERR",e.message));
const k=60,ids=[...Array(k).keys()],es=[];for(let i=0;i<200;i++)es.push([i%k,(i*7+1+Math.floor(i/k))%k]);
const big=new DiGraph(ids,es.filter(([a,b])=>a!==b),{layout:"circular",labels:true});big.updateEdges();let t=performance.now();for(let i=0;i<30;i++){big.getVertex(1).shift([0.01,0,0]);big.updateEdges();}console.log("Z ms per update",(performance.now()-t)/30);
