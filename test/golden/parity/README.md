# Parity-campaign golden frames

One PNG per demo in [`../../golden-parity-demos.ts`](../../golden-parity-demos.ts)
(the same demos `.github/workflows/ci.yml`'s `demo-smoke` matrix already
renders — 3 per campaign). Each is a single frame (50% through the demo's
duration) extracted from that demo's real rendered `.mp4`, checked by
[`../../golden-parity.test.ts`](../../golden-parity.test.ts) via
[`../../_parity_snapshot_util.ts`](../../_parity_snapshot_util.ts).

**`ass-parity`'s 3 goldens are lower-risk than the rest of this directory**:
none of its fixtures name a font this environment (or CI's `fonts-dejavu-core`)
actually resolves, so every one of them falls back to ecmanim's own bundled
default *vector* font — the same deterministic path the tight-tolerance
`test/golden/ass/` goldens already use, not real system-font
hinting/antialiasing. If CI's font stack ever does resolve one of these
fixtures' font names, that demo's rendering (and tolerance needs) would
change — re-baseline it the same way as any other drift, per the procedure
below.

## Why this exists

`../` (the original `test/golden/`) only covers 6 synthetic, vector-only
scenes — deliberately no text, so they're stable across machines/font stacks.
That leaves the actual campaign demos (charts, diagrams, captions — heavy
text users) with no regression protection beyond "did it crash." This adds
that, at a looser tolerance (±20/channel, 3% of pixels — vs. the core
goldens' ±8/channel, 0.5%) to absorb font hinting/anti-aliasing differences
across environments without absorbing real regressions (wrong colors, missing
content, blank/collapsed layouts).

## Records beside each golden

- `<demo>.case.json`, generated: the sha256 of the demo's source file, and the
  golden's sha256, size, seek position and perceptual hash (compare two with
  `hamming` in [`../../_perceptual_hash.ts`](../../_perceptual_hash.ts)).
  `timeline` has the length of the video and the hash of its frames at 10, 30,
  70 and 90%. CI fails when the length is off by more than 0.05 s or a hash by
  more than 16 of its 256 bits, so a change beside the golden is seen too. An
  optional `ce` object, written by hand and kept by the generator, says what
  Manim CE does on the original when it has a bug there: `{ version, result:
  "ok" | "crashes" | "misbehaves", note, date }`.
- `<demo>.review.json`: `{ verdict, note, date, golden }`, what a person made of
  the golden with that sha256. Verdicts are `accepted`,
  `accepted-with-differences` and `rejected`.
- [`unreviewed.json`](unreviewed.json): the goldens nobody has reviewed yet. It
  may only shrink.

`npm test` ([`../../parity-corpus.test.ts`](../../parity-corpus.test.ts), no
render) fails when a demo's source changed and its record did not, when a golden
changed after its record or its review, and when the unreviewed list grows. Only
the demo's own file is hashed, not the helpers and data it loads.

```bash
npm run corpus -- status                      # stale, unreviewed, rendered (no render)
npm run corpus -- render d3-parity/11-treemap # render; rewrite the golden only beyond the tolerance
npm run corpus -- diff d3-parity              # compare what is already rendered
npm run corpus -- record d3-parity/11-treemap # refresh case.json without rendering
npm run corpus -- review d3-parity/11-treemap --verdict accepted --note "..."
```

`render` compares at this directory's tolerance, but a machine whose fonts are
not CI's (`fonts-dejavu-core`) can still go beyond it on text-heavy demos with no
change in the code. Look at the rewritten PNGs in `git diff` before committing
them, and restore the ones you did not mean to change.

Each campaign's scorecard README stays the source for its numbers.

## Regenerating

`npm run corpus -- render <suite or suite/demo>` is the usual way. By hand:

```bash
npm run gallery:render-missing -- --category d3-parity   # or whichever suite changed
UPDATE_SNAPSHOTS=1 npm run test:golden-parity              # writes/overwrites goldens for whatever's rendered
npm run corpus -- record                                   # then bring the records up to date
```

Only regenerate what actually changed intentionally — review the diff (or the
`.actual.png` written next to a failing golden) before overwriting, same as
`../../_snapshot_util.ts`'s convention.

## If CI drifts from a locally-baselined golden

These goldens were first generated on a NixOS dev machine, not CI's
`ubuntu-latest` + `fonts-dejavu-core`. `demo-smoke`'s golden-frame step ran
`continue-on-error: true` for its first two runs to confirm that wasn't going
to cause false failures — both passed clean (the first run's one failure
turned out to be 2 lottie-parity goldens baselined from stale medium-quality
mp4s, a real bug, not font/AA drift — see commit `09d5346`), so it's now a
hard gate. If it ever does fail from a genuine font/AA difference rather than
a real regression:

1. Download that job's `golden-parity-actuals-<suite>` artifact (the
   `.actual.png` files it captured from CI's own render).
2. Replace the corresponding golden(s) in this directory with them, and run
   `npm run corpus -- record`.
3. Commit.
