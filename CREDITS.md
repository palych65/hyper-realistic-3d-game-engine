# Credits

## RallyBench

This engine is built on [RallyBench: Trollvei 84](https://github.com/matthewthedude/rallybench) by [@matthewabides](https://x.com/matthewabides).

| What | Licence | How it is used |
|---|---|---|
| Code | MIT, text in [licences/rallybench-MIT.txt](licences/rallybench-MIT.txt) | See the table below |
| `public/assets/grade/film.pack`, the film look | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Unchanged |

No car, track, plant, sound, typeface or other picture from RallyBench is in this repository.

| Files | Where they come from |
|---|---|
| `src/engine/post/*`, `src/engine/gpu/device.ts`, `math.ts`, `pack.ts` | RallyBench, laid out anew and shortened, the method unchanged |
| `src/engine/shaders/motion_blur.wgsl`, `resolve.wgsl`, `mips.wgsl`, `src/engine/engine.ts`, `tools/browser.mjs`, `tools/film.mjs` | After RallyBench, changed |
| Everything else in `src`, `examples`, `tests` and `tools` | Written for this engine by Claude Opus 5.6 |

## Other code

| Package | Licence | Used for |
|---|---|---|
| [three.js](https://threejs.org) | MIT, [text](licences/three-MIT.txt) | Describing the scene, shapes, loaders. Part of every build |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | MIT, [text](licences/meshoptimizer-MIT.txt) | Reading `film.pack`. Part of every build |
| Vite, TypeScript, Prettier, puppeteer-core, type packages | Their own | Building and testing only, not part of a build |

## What your game has to keep

`public/licences.txt` holds all texts and is copied into every build. Leave it there, and show this line where your players can find it:

> Film look from RallyBench by @matthewabides (https://github.com/matthewthedude/rallybench), CC BY 4.0.

## Not an Anthropic product

The engine was written with Claude Opus 5.6 in Claude Code. Claude is a product of Anthropic. Anthropic did not make, check or endorse this project.
