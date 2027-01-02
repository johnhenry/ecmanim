echo "B == this"; timeout 300 node --no-warnings bench.mjs
git fetch -q --depth 1 origin main; cp -r src /tmp/src; git checkout -q FETCH_HEAD -- src; echo "B == main"; timeout 300 node --no-warnings bench.mjs
