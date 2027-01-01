import { Scene, BarChart, SampleSpace, initMathTex, VGroup } from "./src/index.ts";
import { render } from "./src/node.ts";
await initMathTex();
await render(async (scene) => {
  const chart = new BarChart([5, -2, 3], { yRange: [-4, 6, 2], yLength: 5, xLength: 5.5, barNames: ["one", "two", "three"], includeBarNames: true, barWidth: 0.8, yAxisConfig: { includeNumbers: true } });
  const space = new SampleSpace({ width: 4, height: 4 });
  space.divideHorizontally(space.completePList(0.3)); space.getSideBracesAndLabels(["P(A)", "P(\\bar A)"]); 
  space.addBracesAndLabels();
  const s2 = new SampleSpace({ width: 2, height: 2 }); 
  const both = new VGroup(new VGroup(chart, chart.getBarValueLabels()), space).arrange([1,0,0], 1);
  scene.add(both);
  await scene.wait(0.1);
}, { output: "dbg-out/pic.png", width: 1000, height: 560, format: "png" });
