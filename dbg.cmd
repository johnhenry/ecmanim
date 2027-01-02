mkdir -p dbg-out; git fetch -q --depth 1 origin main; git worktree add -q ../main FETCH_HEAD; ln -s $PWD/node_modules ../main/node_modules
cat > pic.ts <<'X'
import { Brace, MathTex, Rectangle, Scene, Text, VGroup, render, initMathTex } from "./src/node.ts";
await initMathTex();
const where = process.argv[2];
class Brackets extends Scene { async construct() {
  const rows = "\\begin{matrix}1\\\\2\\\\3\\\\4\\\\5\\\\6\\end{matrix}";
  const a = new MathTex(`\\left(${rows}\\right) \\left[${rows}\\right] \\left\\{${rows}\\right\\}`, { fontSize: 0.5 }), b = new MathTex("\\underline{\\text{left}} \\quad \\overbrace{a+b+c+d+e+f}^{n}", { fontSize: 0.7 });
  this.add(new VGroup(a, b).arrange([1, 0, 0], 1)); await this.wait(0.1);
} }
class Braces extends Scene { async construct() {
  const r = new Rectangle({ width: 3, height: 2 }); this.add(r);
  for (const d of [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0.8, 0.6, 0]].slice(0, 4)) { const b = new Brace(r, { direction: d }); this.add(b, b.getText("label")); }
  await this.wait(0.1);
} }
for (const [n, s] of [["brackets", Brackets], ["braces", Braces]] as any) await render(s, { output: `${where}-${n}.png`, pixelWidth: 960, pixelHeight: 540, stillFrame: 0, verbose: false } as any);
X
cp pic.ts ../main/; O=$PWD/dbg-out; node pic.ts $O/after; (cd ../main; node pic.ts $O/before); rm pic.ts
for n in brackets braces; do ffmpeg -v error -y -i dbg-out/before-$n.png -i dbg-out/after-$n.png -filter_complex "[0]pad=iw+12:ih:0:0:gray[a];[a][1]hstack" dbg-out/$n.png; done; ls dbg-out
cat > dbg-s.ts <<'T'
import { render, Scene, Tex, initMathTex } from "./src/node.ts";
await initMathTex();
const t = [
 ["{\\Large \\textbf{A title}} \\\\ a line with \\textit{italic}, \\texttt{code} and \\textbf{\\textit{both}} \\\\ and $e^{i\\pi} = -1$", [-3.3, 2.2, 0]],
 ["\\begin{itemize}\\item first \\item second, which \\\\ has two lines \\begin{enumerate}\\item one\\item two\\end{enumerate}\\item \\textcolor{yellow}{third}\\end{itemize}", [-3.4, -1.3, 0]],
 ["\\raggedright left \\\\ and \\underline{left} again \\\\ 50\\% -- ``quoted'' caf\\'e", [3.4, 2.2, 0]],
 ["\\textsc{Small Caps} \\textsf{sans} \\\\ {\\tiny tiny} {\\small small} {\\large large} {\\huge huge}", [3.4, 0, 0]],
 ["\\begin{description}\\item[Point] no size\\item[Line] no width\\end{description}", [3.4, -2.4, 0]],
] as any;
class S extends Scene { async construct() { for (const [s, p] of t) this.add(new Tex(s, { fontSize: 0.4 }).moveTo(p)); await this.wait(0.1); } }
await render(S as any, { output: "dbg-out/text.mp4", width: 1280, height: 720, verbose: false } as any);
T
node dbg-s.ts; ffmpeg -v error -y -i dbg-out/text.mp4 -frames:v 1 dbg-out/text.png; rm dbg-s.ts
