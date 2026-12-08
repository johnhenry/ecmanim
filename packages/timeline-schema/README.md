# @johnhenry/ecmanim-timeline-schema

A versioned JSON Schema for motion timelines, plus a zero-dependency validator
and CLI. A timeline is tool-neutral: markers (`beat:N`, `bar:N`,
`section:name`, `word:N`, `cue:name`), layers stacked bottom to top, and
per-layer tracks that are either keyframes or a function of time (with samples
for readers that can't run the code). [ecmanim](../../README.md) writes one
per render with `render(..., { timeline: true })` or `ecmanim render --timeline`.

Schema version: **0.1.0** (`timeline.schema.json`, draft 2020-12). Documents
declare `schemaVersion`; this package reads any `0.1.x`.

## Use

```js
import { validate, satisfies, schema } from "@johnhenry/ecmanim-timeline-schema";

const { valid, errors } = validate(JSON.parse(text));
for (const e of errors) console.error(`${e.path}: ${e.message}`);
```

```sh
npx timeline-validate out.timeline.json other.json
```

`validate()` checks the schema and then what a schema can't: unique marker and
layer ids, marker references that exist, mask layers that exist, keys in time
order, `out >= in`. Any JSON Schema 2020-12 validator (e.g. Ajv) can use
`timeline.schema.json` for the structural part.

## Shape

```json
{
  "schemaVersion": "0.1.0",
  "generator": { "name": "ecmanim", "version": "0.14.2" },
  "fps": 30, "duration": 12, "frameCount": 360, "firstFrameTime": 0.0333,
  "size": { "width": 1920, "height": 1080 },
  "frame": { "width": 14.2222, "height": 8 },
  "markers": [{ "id": "beat:1", "t": 0.5 }, { "id": "section:chorus", "t": 8 }],
  "segments": [{ "index": 0, "kind": "play", "start": 0.5, "end": 1.5, "animations": ["FadeIn"], "at": "beat:1" }],
  "layers": [
    {
      "id": "sky", "type": "media",
      "source": {
        "uri": "assets/sky.mp4", "hash": "sha256:…", "kind": "video",
        "in": 0, "out": 4, "rate": 1, "loop": false, "start": "section:chorus",
        "provenance": { "generator": "video-api", "model": "m-2", "prompt": "storm clouds", "seed": 42 }
      },
      "timeRange": [8, 12],
      "tracks": { "sourceTime": { "kind": "keyframes", "keys": [{ "t": 8, "v": 0 }, { "t": 12, "v": 4 }] } },
      "blend": "normal", "mask": null
    },
    {
      "id": "title", "type": "ecmanim", "class": "Text", "timeRange": [0.5, 12],
      "tracks": {
        "opacity": { "kind": "keyframes", "keys": [{ "t": 0.5, "v": 0 }, { "t": 1.5, "v": 1, "ease": "smooth" }] },
        "position": { "kind": "function", "ref": { "module": "./motion.ts", "export": "bob" }, "sampleRate": 30, "keys": [{ "t": 0, "v": [0, 2, 0] }] }
      }
    }
  ]
}
```

- Times are seconds. Frame `i` shows `firstFrameTime + i / fps`.
- A `timeRef` is seconds, a marker id, or `{ "marker", "offset" }`.
- `ease` on a key eases the segment arriving at it (a rate-function name such as
  `smooth` or `easeInOutCubic`); `easeOut: "hold"` holds the value until the next key.
- Positions and sizes are in scene units (`frame`), origin at the centre, y up.
- Layer `type`s other than `ecmanim` and `media` are allowed; readers skip types
  they don't know. Keys starting `x-` are allowed at the top level and on layers.

## Versioning

Semver on the schema. Patch: clarifications and new optional fields readers can
ignore. Minor (while 0.x): anything a 0.1 reader could misread. Validators read
documents with the same major and, while 0.x, the same minor.

## Licence

MIT
