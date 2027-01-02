cat > z.test.ts <<'F'
import { Scene, Circle, Square, zoomInTransition } from "./src/index.ts";
const scene = new Scene({ fps: 10 }), old = new Circle({ radius: 1 }), next = new Square({ sideLength: 4 }), seen: any[] = [];
scene.add(old);
next.addUpdater(() => { seen.push([scene.time.toFixed(2), next.getWidth().toFixed(2), old.opacity, old.strokeOpacity, scene.mobjects.length]); });
await zoomInTransition(scene, { center: [3, 2, 0], width: 1, height: 1 }, next, { runTime: 1, overlap: 0 });
console.log(JSON.stringify(seen));
F
node z.test.ts
