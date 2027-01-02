import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, extname } from "node:path";
import { chromium } from "playwright-core";
const root = process.cwd();
const server = createServer((req, res) => {
  const u = decodeURIComponent(req.url.split("?")[0]);
  if (u === "/") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<!DOCTYPE html><canvas id=c></canvas>"); }
  const p = join(root, u);
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  let body = readFileSync(p);
  if (extname(p) === ".ts" && u.startsWith("/examples")) {
    body = stripTypeScriptTypes(String(body), { mode: "transform" }).replace(/from "\.\.\/\.\.\/src\/(node|index)\.ts"/g, 'from "/dist/browser.js"').replace(/from "\.\.\/\.\.\/src\/(.*?)\.ts"/g, 'from "/dist/$1.js"').replace(/import .*from "\.\/_run\.ts";?/g, "const demoRender = (s) => { globalThis.__scene = s; };");
  }
  res.writeHead(200, { "content-type": "text/javascript" }); res.end(body);
}).listen(0);
await new Promise((r) => server.on("listening", r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
console.log("Z demo | seconds of video | steps | run the code ms | draw all ms | frames MB");
for (const suite of ["manim", "gsap", "threeb1b", "d3", "motion-canvas", "echarts", "p5"]) for (const f of readdirSync(`examples/${suite}-parity`).filter((x) => /^\d.*\.ts$/.test(x))) {
  const page = await browser.newPage(); await page.goto(url);
  const job = page.evaluate(async (path) => {
    const b = await import("/dist/browser.js"); await import(path);
    const S = globalThis.__scene; if (!S) return "no scene";
    try { await b.initMathTex?.(); } catch {}
    const P = b.Player; const mk = () => new P({ canvas: document.getElementById("c"), quality: "medium", pixelWidth: 1280, pixelHeight: 720, fps: 30 });
    const fast = async () => {
      const isClass = /^class/.test(String(S)); const cam = new b.Camera({ pixelWidth: 1280, pixelHeight: 720 });
      const s = isClass ? new S({ fps: 30, camera: cam }) : new b.Scene({ fps: 30, camera: cam });
      s.frameHandler = async () => {}; s.onSegment = () => ({ skip: true });
      const t = performance.now(); await (isClass ? s.construct() : S(s)); return [performance.now() - t, s];
    };
    await fast(); const [run, s] = await fast();
    const p = mk(); const t = performance.now(); await p.record(S); const all = performance.now() - t;
    return [(p.frames.length / 30).toFixed(1), s.playRecords.length, Math.round(run), Math.round(all), Math.round(p.frames.length * 1280 * 720 * 4 / 1e6)].join(" | ");
  }, `/examples/${suite}-parity/${f}`);
  const r = await Promise.race([job.catch((e) => "ERR " + String(e.message).split("\n")[0].slice(0, 120)), new Promise((r) => setTimeout(() => r("more than 60 s"), 60000))]);
  console.log("Z", suite + "/" + f, "|", r); await page.close().catch(() => {});
}
await browser.close(); server.close(); process.exit(0);
