---
title: "Building blocks for tools"
description: "The parsers, loaders, text and scene functions under the mobjects, for plugins, importers and programs around ecmanim."
---

# Building blocks for tools

Scenes rarely need these. They are for plugins, importers, and programs that run scenes. All are exported from the
package root.

## Running a scene

| Function | |
|---|---|
| `isSceneLike(value)` | Whether it is a scene class (not a scene), also when it comes from another copy of ecmanim, where `instanceof` says no |
| `makeScene(sceneOrFunction, config)` | A scene: of that class, or a plain one for a bare `construct` function |
| `runConstruct(sceneOrFunction, scene, props?)` | Runs it, and closes the last section. A bare function gets `props` as its second argument |
| `resolveSceneMetadata(scene, params, defaults)` | Checks `params` with the scene's `schema`, calls its `calculateMetadata({ params, defaults })`, and returns `{ metadata, params }` |
| `frameIndexAtTime(frameTimes, t)` | The last frame that is not after `t` |
| `snapshotMobjects(mobjects)`, `snapshotCamera(camera)` | Copies that stay as they are while the scene goes on |

### Waiting for something before rendering

```ts
const handle = delayRender("font");
loadFont().then(() => continueRender(handle));
await waitForRender();        // all handles are back; after 30 s it fails and names those that are not
```

`delayRenderUntil(promise, label)` does both for a promise and returns it. `getPendingRenders()` lists
the open handles.

## Text

| Function | |
|---|---|
| `getDefaultFont()`, `setDefaultFontSync(font)` | The opentype.js font that `Text` uses when none is named |
| `setTextShapingBackend("harfbuzz")` | Loads HarfBuzz, for ligatures and scripts that need it. Await it before you make the text. The default is `"opentype"` |
| `getTextShapingBackend()` | The one that was chosen |
| `isTextShapingBackendActive()` | The name of the one that the last text really used: without a font file, HarfBuzz gives way to `"opentype"` |
| `buildGlyphRun(line, { font, scaleToWorld })` | One line as `{ entries, endX }`: a mobject for each letter, from the origin to the right |
| `measureGlyphRunWidth(line, options)` | How wide that line is, without making the letters |

## TeX

| Function | |
|---|---|
| `texToSVG(tex, config?)` | MathJax's SVG as a string |
| `texToVGroup(tex, config?)` | The letters as mobjects, without the parts that `MathTex` knows. After `await initMathTex()` |
| `glyphsFromDomSvg(svg, config?)` | The letters from an `<svg>` element that MathJax made in a page |
| `parseTexGroups("{{a}} + b")` | `{ tex: "a + b", isolate: ["a"] }`: how `MathTex` reads double braces |
| `mathTexImage(tex, { fontSize, height, width })` | A formula as a picture, a `MathTexImage`. Quick to draw and good for long formulas, but it can't be transformed |

## SVG

| Function | |
|---|---|
| `parseXML(text)` | A tree of `{ tag, attrs, children, text }`, where `text` is what is directly in that element. Comments are left out |
| `parseTransform("translate(1 2) rotate(30)")` | One affine matrix for all of it |
| `subpathsToVMobject(vmobject, subpaths, { scale, translate, flipY })` | Puts lists of cubic points into a mobject |

`new Path({ data: "M0 0 L1 1", scale, flipY })` draws path data directly. SVG counts `y` downwards, so `flipY` is on.

## Lottie

`loadLottie()` is on the page [Interchange](interchange.md#lottie-importexport). Under it are `parseLottie(textOrObject)`,
`evalProperty(property, frame)` for the value of an animated property, and `cubicBezierEase(x1, y1, x2, y2)` for its
curve, which also serves as a rate function.

## Meshes

| Function | |
|---|---|
| `loadMeshOBJ(text, options)`, `loadMeshSTL(bytesOrText, options)` | A `Polyhedron`. `showVertices` and `showEdges` add dots and lines |
| `loadMesh3D(data, { format: "obj" })` or `"stl"` | A `Mesh3D` for the Three.js renderer, which has many more triangles in reach |
| `extractMeshData(object3D)`, `extractMeshDataFromGeometry(geometry)` | `{ vertexCoords, facesList }` from objects of three.js, with equal points joined |
| `isMeshLoaderAvailable()` | Whether `three`, which reads the files, was loaded before |

`GenericGraph` is the class under `Graph` and `DiGraph`, `ParticlePreset` the one under the
[particle presets](particles.md), and `_BooleanOps` the one under `Union` and the others.

## Pictures

`normalizePixelArray(rows)` turns rows of numbers (grey), or of `[r, g, b]` or `[r, g, b, a]`, into the bytes that
`imageFromArray()` draws.

## Mermaid

`renderMermaidSvg(source, config)` returns the SVG of a diagram as a string, without a browser. It needs the packages `mermaid`
and `jsdom`. `parseEdgeEndpoints(edgeId, nodeIds)` reads `{ source, target }` out of the id of an edge, or gives `null`.

`revealDiagram()` returns a `DiagramReveal`; its `startOf(id)` is the time at which a part comes in. `diffDiagrams()`
returns a `DiagramDiff`. See [diagram-as-code](animation-presentation.md#diagram-as-code).

## What an automatic Transform would match

`matchingParts(mobject)` returns a `Map` from the key of each part, which is its TeX or its shape, to the part or parts.
`autoMatchKeys(mobject)` is the list of keys that `TransformMatchingAuto` compares.

## Expressions

`compileExpr("0.5 - 0.5*cos(2*pi*t)", ["t"])` returns a function that takes `{ t: 0.25 }`. It knows numbers, the
variables that you name and mathematical functions, and nothing else: any other name is an error. The result is always a number.
`evalExpr(text, scope, names)` does it once.

## Camera

- `new CameraFrameTween(frame, { center, width, height, roll }, { path })` moves the frame of a `MovingCameraScene`. With `path: "zoom"`
  it goes out on the way and in again, as on a map. A turn keeps the frame a rectangle.
- `ZoomedDisplay` is the enlarged view of a `ZoomedScene`; you get it from there.
- `effectWeight(entry, t)` and `evaluateCameraEffects(entries, t)` give the strength of one
  [camera effect](camera-motion.md) and the sum of all of them, at a time.

## Other

- `makeAnimateBuilder(mobject, config)` is what `mobject.animate` returns.
- `rtSeconds(time)` turns a time of [OpenTimelineIO](interchange.md#opentimelineio-otio) into seconds.
- `vectorDecimalNumber(value, config)` is `new VectorDecimalNumber(value, config)`.
