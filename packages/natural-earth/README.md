# Natural Earth land outlines

`build.mjs` makes `src/earth_data.ts`, the coastlines behind `VectorizedEarth`
(`@johnhenry/ecmanim/earth`, see [docs/icons.md](../../docs/icons.md#vectorizedearth)).

- **Source:** [Natural Earth](https://www.naturalearthdata.com/), 1:110m
  physical vectors, "land", version 5.2.0-pre: `geojson/ne_110m_land.geojson` of
  [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector)
  at commit `ca96624a56bd078437bca8184e78163e5039ad19`.
- **Licence:** public domain. Any use is allowed, without permission or credit.
- **What the script changes:** positions are rounded to 0.1 degree, the pieces of
  Asia and Antarctica that a flat map cuts at 180 degrees are joined, and the
  rings are packed into text (138 KB of GeoJSON becomes 12 KB of source).

The GeoJSON file is not in the repository. To build again, download it and run,
from the repository root:

```sh
node packages/natural-earth/build.mjs path/to/ne_110m_land.geojson > src/earth_data.ts
```

The same input gives the same file; its header has the input's SHA-256.
