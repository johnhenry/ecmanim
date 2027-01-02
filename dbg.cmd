echo T this; node --no-warnings prof.mjs; git fetch -q --depth 1 origin main; git checkout -q FETCH_HEAD -- src; echo T main; node --no-warnings prof.mjs
