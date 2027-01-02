import { Scene, VGroup, Square, FadeIn } from "./src/index.ts";
const s = new Scene({ fps: 2 }); s.frameHandler = () => {};
const [a, b, c] = [1, 2, 3].map(() => new Square()); const g = new VGroup(a, b, c); let n = 0; g.addUpdater(() => { n++; });
s.add(g); await s.wait(1); console.log("Z", n); s.add(a); await s.wait(1); console.log("Z after add(part)", n, s.mobjects.length, g.submobjects.length);
s.add(g); await s.wait(1); console.log("Z after add(group)", n, s.mobjects.length);
await s.play(new FadeIn(a, b)); await s.wait(1); console.log("Z FadeIn(a,b)", n, s.mobjects.length);
