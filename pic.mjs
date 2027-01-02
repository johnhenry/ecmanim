import { DiGraph, Text, Square } from "./src/index.ts";
import { render } from "./src/node.ts";
class Turned extends Square { constructor() { super({ sideLength: 0.7, fillOpacity: 1, color: "#3355aa" }); this.rotate(0.4); } }
await render(async (scene) => {
  const g=(a,b,p,q,c={})=>scene.add(new DiGraph(["A","B"],[["A","B"]],{layout:{A:[...p,0],B:[...q,0]},layout_scale:1,...(a?{labels:{A:new Text(a,{fontSize:0.3}),B:new Text(b,{fontSize:0.3})}}:{}),vertex_config:{color:"#3355aa"},...c}));
  g("1","2",[-6,2.6],[-3.6,2.6]); g("1","2",[-6,1.6],[-4.2,0.2]); g("1","2",[-6,-0.6],[-6,-2.6]);
  g("Check input","Run",[-1.4,2.6],[1.8,2.6]); g("Check input","Run",[-1.4,1.6],[0.8,0.2]); g("Check input","Run",[-1.4,-0.6],[-1.4,-2.6]);
  const v={vertex_type:Turned}; g(0,0,[4,2.6],[6.2,2.6],v); g(0,0,[4,1.2],[6,-0.2],v); g(0,0,[4,-0.8],[4,-2.6],v);
  await scene.wait(0.1);
},{output:process.argv[2],format:"png",quality:"high",fps:10});
