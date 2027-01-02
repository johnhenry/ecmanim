mkdir -p dbg-out; npm run build >/dev/null 2>&1; ls dist/browser-three.js
ECMANIM_REQUIRE_BROWSER=1 node --test test/shader-mobject.test.ts test/api-surface.test.ts test/docs-coverage.test.ts 2>&1 | grep -E "✖|^. (pass|fail)"
chrome="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium)"
export MANIM_CDP_URL=http://127.0.0.1:9222
"$chrome" --headless=new --no-sandbox --enable-unsafe-swiftshader --remote-debugging-port=9222 --user-data-dir="$RUNNER_TEMP/chrome" about:blank > /tmp/chrome.log 2>&1 &
for i in $(seq 30); do curl -sf "$MANIM_CDP_URL/json/version" >/dev/null && break; sleep 1; done
node examples/shaders.ts 2>&1 | tail -12
ffprobe -v error -show_entries stream=nb_frames,duration,width,height -of csv examples/out/shaders.mp4
for t in 0.3 1.5 3 4.4 5.5 6.8; do ffmpeg -v error -y -ss $t -i examples/out/shaders.mp4 -frames:v 1 -vf scale=640:-1 dbg-out/s$t.png; done
ffmpeg -v error -y -i dbg-out/s0.3.png -i dbg-out/s1.5.png -i dbg-out/s3.png -i dbg-out/s4.4.png -i dbg-out/s5.5.png -i dbg-out/s6.8.png -filter_complex "[0][1][2][3][4][5]xstack=inputs=6:layout=0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0" dbg-out/all.png
kill %1
