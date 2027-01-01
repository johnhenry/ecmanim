node --test test/render-frame.test.ts test/ffmpeg-single-stream-crash.test.ts test/raw-rgba.test.ts test/issue-337-worker-early-exit.test.ts 2>&1 | grep -E '^✖|^. (pass|fail|skip)|rror|parallel'
