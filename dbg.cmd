npx playwright-core install --with-deps chromium > /dev/null 2>&1; ls dist/browser.js || npm run build >/dev/null
timeout 1500 node --no-warnings mb.mjs 2>&1 | grep -a "^Z\|rror" | cut -c1-200
