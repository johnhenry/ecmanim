mkdir -p dbg-out
node --test test/issue-153-text-mode.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |text-mode.test.ts:" | cut -c1-250 | head -90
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
cat > dbg-c.ts <<'T'
import { Tex, MathTex, initMathTex } from "./src/node.ts";
await initMathTex();
for (const x of ["5\\% \\$3", "5\\%", "50% off", "\\$3", "\\textbf{5%} 3", "a\\&b"]) console.log(JSON.stringify(x), new Tex(x).glyphs().length);
for (const x of ["\\text{5% }\\$", "\\text{5\\% }\\$", "\\text{5\\% a}"]) console.log(JSON.stringify(x), new MathTex(x).glyphs().length);
T
node dbg-c.ts; rm dbg-c.ts
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
