node --test test/issue-174-say.test.ts test/storyboard.test.ts test/voiceover*.test.ts 2>&1 | grep -E "^ *✖|ssert|rror|^ *[+-] |^. (pass|fail)" | cut -c1-250 | head -50
