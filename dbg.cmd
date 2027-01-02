mkdir -p dbg-out/old dbg-out/new
cp -r test/__snapshots__ dbg-out/snapbase 2>/dev/null || find test -type d -name 'ass' | head
G=$(dirname $(git ls-files | grep -m1 'ass/09-rotation')); echo $G; rm -rf dbg-out/snapbase; cp $G/* dbg-out/old/
node --test test/subtitle-and-slide-finds.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] " | cut -c1-250 | head -60
UPDATE_SNAPSHOTS=1 node --test test/ass-mobject.test.ts 2>&1 | grep -E "^. (pass|fail)"; cp $G/* dbg-out/new/
for d in 01-markdown-deck 04-vertical-stacks 06-rendered-narration; do npm run corpus -- render $d >/dev/null 2>&1; done; git status --short | head -40
cat > dbg-slides.ts <<'T'
import { render, deckFromMarkdown, loadASS, Scene } from "./src/node.ts";
const md = "# Nested list\n- one\n  - a longer item that is in the first\n    - three\n- four";
const many = "# A long slide\n" + Array.from({length:16},(_, i)=>`- item number ${i+1}`).join("\n");
const code = "# Code below a list\n- one\n- two\n\n```js\n" + Array.from({length:14},(_, i)=>`const value${i} = ${i};`).join("\n") + "\n```";
const kar = `[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, Alignment, MarginL, MarginR, MarginV\nStyle: Default,Arial,90,&H00FFFFFF,&H000000FF,2,20,20,0\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`
 + ["{\\an8}at {\\k100}the {\\k100}top","{\\an5\\pos(480,400)}la {\\k100}one\\N{\\kf200}second row","{\\an5\\pos(1300,540)\\frz30}a turned line turns as one","{\\an2}at {\\k100}the {\\k100}bottom"].map((t)=>`Dialogue: 0,0:00:00.00,0:00:04.00,Default,,0,0,0,,${t}\n`).join("");
const one = (m: string) => deckFromMarkdown(m, { fragmentRunTime: 0.07, holdTime: 2 });
class Kar extends Scene { async construct() { const s = loadASS(kar, { width: 14.2 }); s.attachTo(this); await this.wait(2); } }
for (const [n, sc] of [["nested", one(md)], ["long", one(many)], ["code", one(code)], ["karaoke", Kar]] as any) { await render(sc, { output: `dbg-out/s-${n}.mp4`, width: 854, height: 480, fps: 15, verbose: false } as any).catch((e: any) => console.log(n, e.message)); }
T
px() { for f in s-*.mp4; do ffmpeg -v error -y -sseof -1.5 -i $f -frames:v 1 ${f%.mp4}.png; done; }
node dbg-slides.ts; (cd dbg-out; px); ls dbg-out
mkdir dbg-prev; git fetch -q --depth=1 origin main; git worktree add -q dbg-prev/w FETCH_HEAD && ln -s $PWD/node_modules dbg-prev/w/node_modules && cp dbg-slides.ts dbg-prev/w/ && mkdir -p dbg-prev/w/dbg-out && (cd dbg-prev/w && node dbg-slides.ts; cd dbg-out; px; for f in s-*.png; do cp $f ../../../dbg-out/old-$f; done); git worktree remove --force dbg-prev/w; rm -rf dbg-prev dbg-slides.ts
rm -rf dbg-out/partial
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
