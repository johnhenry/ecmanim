import { Scene, Text, FadeIn, Create, Line, Rectangle } from "../../../src/index.ts";

// Two versions of one scene. In `Draft` a line crosses the label, a box covers it, and a caption runs off the frame.
// `Fixed` moves the line and the box out of the way, leaves the caption, and adds a tiny note.
class Base extends Scene {
  fixed = false;
  async construct() {
    const label = new Text("Revenue", { fontSize: 0.6 });
    label.name = "label";
    await this.play(new FadeIn(label), { _playConfig: true, runTime: 0.2 });
    const strike = new Line([-3, 0, 0], [3, 0, 0]);
    strike.name = "strike";
    if (this.fixed) strike.shift([0, -1.5, 0]);
    await this.play(new Create(strike), { _playConfig: true, runTime: 0.2 });
    const caption = new Text("Quarterly figures", { fontSize: 0.6 }).moveTo([7, 3, 0]);
    caption.name = "caption";
    this.add(caption);
    await this.wait(0.2);
    const cover = new Rectangle({ width: 5, height: 1.2, fillColor: "#00ff00", fillOpacity: 1 });
    cover.name = "cover";
    if (this.fixed) cover.shift([0, 2, 0]);
    this.add(cover);
    if (this.fixed) {
      const note = new Text("small print", { fontSize: 0.05 }).moveTo([-4, -3, 0]);
      note.name = "note";
      this.add(note);
    }
    await this.wait(0.2);
  }
}

export class Draft extends Base {}
export class Fixed extends Base { fixed = true; }
