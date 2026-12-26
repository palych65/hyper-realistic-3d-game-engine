# Notes for Claude Code

A hyper-realistic 3D game engine for the browser (WebGPU, TypeScript), with a starter game that is meant to be replaced. When someone asks for a new game, build it on `src/engine` and `src/kit` and change `src/game`. Read `docs/START-YOUR-OWN-GAME.md` first, then `src/game/main.ts`.

## Where things are

| Path | What |
|---|---|
| `src/engine/index.ts` | Everything a game may import from the engine |
| `src/engine/engine.ts` | Order of the passes |
| `src/engine/materials.ts` | Materials. Each kind has a branch in `shaders/surface.wgsl` |
| `src/engine/passes`, `shaders` | Sky, waves, world, smoothing |
| `src/engine/post` | Film look from RallyBench |
| `src/kit` | Loop, input, cameras, shapes, terrain, plants, sound |
| `src/game` | Lantern Run: `main.ts` (rules), `driving.ts` (physics), `craft.ts`, `lagoon.ts`, `lanterns.ts`, `display.ts` |
| `examples` | Materials, coast, and a yard without a sea. Every `.html` in this folder is built by itself |
| `tools`, `tests` | Pictures, films, speed; physics and page tests |

## Commands

```
npm run dev            # http://localhost:5230
npm run typecheck
npm test               # physics in Node, then all pages in Chrome
npm run build && npm run test:build
npm run shoot -- plan.json      # pictures; examples in docs/gallery
npm run speed -- http://localhost:5230/ 1920 1080 auto
npm run format
```

The tools need Google Chrome. `shoot`, `speed` and `film` also need the dev server, and `film` needs ffmpeg.

## Conventions

- Axes: x east, y up, z south. Metres, seconds. The water is at y = 0. Things look along -z.
- three.js is only the description of the scene. Never add a three.js renderer, and do not use `DirectionalLight` or `AmbientLight`: they have no effect. Sun, moon and sky come from `engine.daylight` and `engine.weather`.
- Set `engine.focus` to the main object and call `engine.cut()` after every jump of the camera or of a thing.
- Rules and physics go into `step(dt)`, which always gets the same dt. What is only for the eye goes into `draw(dt)`. Keep physics free of drawing, so that Node can test it.
- `window.game = { engine, rig, loop, input, ..., ready: true }` is how the tools and tests reach a page. Keep it in every page, and set `window.failed` when the start fails.
- Every new `Mesh` gets a material from `materials`, or `tuneSurface` for materials from files.
- `frame.ts` is the only place where the numbers for a picture are laid out. The WGSL struct is made from it.
- `move`, `active`, `target` and other words are reserved in WGSL. Compile errors only show in the browser console.

## A picture that looks real

- Look at the result. Take pictures with `npm run shoot`, open them, and compare them with photos. Do it by day, at sunset and at night, from far and from close.
- Round all edges (`softBox`, `loft`). Vary colour, wear and dirt a little. No pure white or black.
- Views of 30 to 45 degrees from top to bottom. Low sun. Something near, something in the middle, something far away.
- Lamps are measured against the sun: a glow of 1 is white paper in sunlight. At night the exposure opens by about three stops, so a lamp that suits dusk is far too bright then.

## Speed

Measure before and after with `npm run speed`. The cost lies mostly in pixels, then in draws. Use `InstancedMesh` or `scatter`, `drawTo`, `noShadow` and `noMirror` for small things.

## Licences

Keep `LICENSE`, `licences/`, `CREDITS.md` and `public/licences.txt`. The engine is built on RallyBench by @matthewabides (MIT), and `film.pack` is CC BY 4.0. Do not add models, sounds or fonts without a clear licence, and note each one in `CREDITS.md`.
