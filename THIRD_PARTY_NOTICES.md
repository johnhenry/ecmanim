# Third-party notices

## sticknodes-rs

The Stick Nodes `.nodes` importer (`src/loaders/sticknodes_loader.ts`,
exported as `loadStickNodes` / `parseStickNodes` from
`@johnhenry/ecmanim/skeletal`) implements the binary file layout documented by
and read in [sticknodes-rs](https://github.com/vinceTheProgrammer/sticknodes-rs).
It is an independent TypeScript re-implementation; no source code was copied.

```
MIT License

Copyright (c) 2025 vinceTheProgrammer

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Natural Earth

`src/earth_data.ts`, the land outlines that `VectorizedEarth`
(`@johnhenry/ecmanim/earth`) draws, is made from
[Natural Earth](https://www.naturalearthdata.com/)'s 1:110m physical vectors,
"land", version 5.2.0-pre, by `packages/natural-earth/build.mjs`: positions
rounded to 0.1 degree, and the pieces the flat map cuts at 180 degrees joined.

Natural Earth is in the public domain. Its
[terms of use](https://www.naturalearthdata.com/about/terms-of-use/) allow any
use, modification and redistribution without permission or credit. It is listed
here so the source is known.
