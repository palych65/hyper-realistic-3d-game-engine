# How it works

## Why three.js as input

three.js is only the way to describe the scene: groups, shapes, materials, loaders. It never draws. That choice has three reasons. Many people and Claude know it already, every loader for models works at once, and a scene can be tested or shown in other tools. The price is that the lights and shader materials of three.js have no effect here: sun and sky are the engine's own, and only point and spot lights are read.

## One picture, step by step

1. **Read the scene.** `scene/reader.ts` finds meshes, matrices, materials and lights and copies what changed to the graphics card. Things out of view or too far away are left out.
2. **Skin.** Bones move the corners of skinned meshes in a compute shader.
3. **Waves.** `passes/ocean.ts`: three patches of waves by Fourier transform, from the wind and the size of the water.
4. **Sky.** `passes/atmosphere.ts`: scattering in the air and clouds in a 360 degree picture, a few columns at a time. From it come blurred copies for reflections and the light from all sides.
5. **Shadows.** Three maps for the sun. One to six of 48 directions around the focus for the light of the sky, spread over several pictures.
6. **Reflections.** One side of a cube around the focus per picture, and a flat mirror picture for water and wet floors.
7. **World.** `passes/world.ts`: solid things, sea, sky, clear things, spray and rain, in light values as in nature. `shaders/surface.wgsl` holds the materials.
8. **Smoothing over time.** `passes/resolve.ts`: the inner picture is smaller than the canvas, moves by a part of a pixel each time and is put together over several pictures.
9. **Motion blur** along the movement of every pixel.
10. **Film.** `post/film.ts`: exposure, bloom, flare, colours of a film, grain and vignette.

## The automatic size

`quality.scale = 'auto'` measures how long the graphics card needs and changes the size of the inner picture. The canvas stays as sharp as the display, only fine detail gets softer.

## What comes from RallyBench

See [CREDITS.md](../CREDITS.md) for the list file by file.
