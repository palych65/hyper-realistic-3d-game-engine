# API of the engine

Everything comes from `src/engine/index.ts`. Axes: x east, y up, z south. The water lies at y = 0. Objects look along -z. Units are metres, seconds and degrees.

## Engine

```ts
const engine = await Engine.create({ canvas, assets: './assets', skyDetail: 1 });
engine.render(scene, camera, dt);
```

`create` throws `Unsupported`, with a sentence you can show, where the browser or the graphics driver cannot do it. `scene` is a three.js scene and `camera` a `PerspectiveCamera`. three.js draws nothing: the engine reads shapes, materials, point lights and spot lights, and draws them itself.

| Property | What it does |
|---|---|
| `daylight` | Sun and moon, see below |
| `weather` | Clouds, wind, rain, haze, storms |
| `water` | Waves, depth, foam, colour |
| `focus` | The object that matters most. It gets fine shadows, light from the sky with 48 directions, and reflections of its own surroundings |
| `probePlace` | Where the reflections near the focus are taken from, in its axes: the driver in a cockpit, the middle of a room. Without it, just above the focus |
| `look` | `'outside'`, `'inside'`, `'studio'`, your own numbers, or a mix of two |
| `exposure` | Stops brighter or darker |
| `wetness` | `'auto'` or 0 to 1 |
| `mirrorHeight` | Height of a flat floor that mirrors the scene, `null` for the water |
| `groundColor` | Land below the horizon in reflections, when there is no water |
| `glow` | Brightness of screens and glowing things |
| `quality` | `scale`, `target`, `pixelRatio`, `motionBlur`, `skyShadows`, `mirror` |
| `stats`, `timings` | Draws, triangles, sizes, milliseconds |

| Function | When |
|---|---|
| `cut()` | After a jump of the camera or of a thing, so that the last picture does not smear into the new one |
| `measureFocus()` | After parts were added to the focus |
| `dispose()` | At the end |

## Daylight

`hour` 0 to 24, `day` of the year, `latitude`, `speed` in hours per second, `moon` 0 to 1, `moonDirection`. `setSun(azimuth, elevation)` places the sun by hand. `sun()` gives its direction, `night()` 0 to 1.

## Weather

`weather.set(name, seconds)` with one of `WEATHERS`, or set single numbers: `cover`, `base`, `sheet`, `cirrus`, `veil`, `mackerel`, `grey`, `rainCloud`, `rain`, `visibility`, `wind`, `windFrom`, `gusts`. `weather.storms` holds single showers, each at a place on the map, that a player can see coming. `at(x, z)` tells how much it rains and gusts at a place. `keepSunClear` leaves a gap in the low clouds before the sun.

## Water

`on`, `waveHeight` (`'wind'` or metres), `fetch` (kilometres of open water), `waveFrom`, `color`, `murky`, `ripples`, `foam`. `setBed(depths)` gives the depth: waves get lower near the shore and sand shines through. `heightAt(x, z)` and `normalAt(x, z)` are for floating things.

## Things in the scene

`Particles` for spray, smoke and sparks, `FoamTrail` for the white trail behind something that moves on water.

| `userData` | Meaning |
|---|---|
| `drawFrom`, `drawTo` | Distance in metres at which a mesh is drawn |
| `noShadow`, `noMirror` | Leave it out of shadows or reflections |
| `outsideFocus` | Part of the focus that does not count for its size |
| `keepsWaterOut` | A closed hull: no water is drawn inside |
| `ground` | Land and floors: they do not count as an obstacle for the light of the sky |

## Kit

| File | What |
|---|---|
| `loop.ts` | `GameLoop`: physics in equal steps, pictures as often as the display shows them. `skip`, `advance` and `takeOver` for tests and films |
| `input.ts` | `Input`: keyboard, mouse, touch and controllers as actions and axes |
| `cameras.ts` | `CameraRig`: orbit, chase, cockpit, free; handheld movement and shake |
| `shapes.ts` | `softBox`, `loft`, `skinOver`, `ropeGeometry`, `stoneGeometry`, `scatter`, noise |
| `terrain.ts`, `plants.ts` | Land from a height function; grass and pines |
| `screens.ts` | Displays drawn with a 2D canvas |
| `sound.ts` | A small motor, wind and bell, made from code |
| `viewer.ts` | The frame of the example pages |
