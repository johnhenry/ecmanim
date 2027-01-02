mkdir -p dbg-out; npm run build >/dev/null 2>&1
PICTURES=$PWD/dbg-out node --test test/issue-144-scene.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|is not|^. (pass|fail)" | cut -c1-300 | head -60
node -e 'import("@napi-rs/canvas").then(async({loadImage,createCanvas})=>{const c=createCanvas(970,270),x=c.getContext("2d");x.fillStyle="#888";x.fillRect(0,0,970,270);for(const[i,f]of["png","svg"].entries())x.drawImage(await loadImage("dbg-out/fixed."+f),i*490,0,480,270);require("fs").writeFileSync("dbg-out/both.png",c.toBuffer("image/png"))})'
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
