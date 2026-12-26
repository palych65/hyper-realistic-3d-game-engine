# Hyper-Realistic 3D Game Engine for the Browser

**A hyper-realistic 3D game engine that works in the browser, written by Claude Opus 5.6 in Claude Code.** It draws photorealistic materials, water, sky and light in real time with WebGPU and TypeScript, and comes with a small playable game as a template for your own 3D builds.

**[Play the demo in your browser](https://palych65.github.io/hyper-realistic-3d-game-engine/)** · [Materials](https://palych65.github.io/hyper-realistic-3d-game-engine/examples/materials.html) · [Coast](https://palych65.github.io/hyper-realistic-3d-game-engine/examples/coast.html) · [Yard](https://palych65.github.io/hyper-realistic-3d-game-engine/examples/yard.html)

[![A white hovercraft on a lagoon at sunset, with the low sun reflected in the waves, drawn in real time in the browser](docs/images/hero.jpg)](https://palych65.github.io/hyper-realistic-3d-game-engine/)

The demo needs a browser with WebGPU, such as a current Chrome or Edge on a computer, and loads about 3.5 MB.

It is built on [RallyBench](https://github.com/matthewthedude/rallybench) by [@matthewabides](https://x.com/matthewabides): the film look, the graphics core and the first version of the smoothing and motion blur come from there. See [Credits](#credits).

Every picture on this page is a screenshot of the engine. Nothing was painted over, and no photo textures are used: all shapes and surfaces are made from code.

## What you get

- **Photorealistic PBR materials** with fine detail in the shader: car paint, wood, carbon fibre, metal, glass, cloth, leather, rubber, rope, skin, stone, concrete, asphalt, land and leaves. Sharp from a few centimetres away, without texture files.
- **Light as outdoors**: sun with soft shadows, light from the whole sky, moon and stars, lamps, and a full day from morning to night.
- **Reflections** in water, paint, glass and wet floors.
- **Water and weather**: waves from wind and depth, foam on the shore, drawn clouds, haze, rain that wets every surface, single showers on the horizon.
- **A film camera**: exposure, bloom, lens flare, motion blur, grain and film colours.
- **Cameras** for orbit, chase, cockpit and free flight, with a handheld feel.
- **Lantern Run**, a small complete game: craft, physics, input for keyboard, touch and controllers, sound, display, goal and best time.
- **Tools** for screenshots, smooth films, speed measurements and page tests.

## Quick start

You need [Node](https://nodejs.org) 22.18 or newer and a browser with WebGPU.

```bash
git clone https://github.com/palych65/hyper-realistic-3d-game-engine.git
```

```bash
cd hyper-realistic-3d-game-engine && npm install && npm run dev
```

Open http://localhost:5230 and press Start. The examples are linked below the Start button: [materials](examples/materials.ts), [coast](examples/coast.ts) and [yard](examples/yard.ts).

## Gallery

### Sun, sunset and water reflections

| | |
|---|---|
| ![Hovercraft seen from behind at sunset, with sunlight glittering on the water](docs/images/sunset-water-reflections.jpg) | ![Sun setting over the sea, with a path of light on the waves and on wet sand](docs/images/coast-sunset.jpg) |
| Sunset, glitter and long shadows | Low sun over the sea and wet sand |
| ![Beach with clear green water, foam at the edge, stones and a windsock](docs/images/coast-day.jpg) | ![Red and white lighthouse on a rocky headland above green water](docs/images/lighthouse-day.jpg) |
| Clear shallow water and foam | Rock, grass and an original lighthouse |

### Helm view, day to night

| | |
|---|---|
| ![View from the helm by day with live displays, wooden dashboard and blue water](docs/images/helm-view-day.jpg) | ![View from the helm at dusk towards a glowing lantern on the water](docs/images/helm-view-dusk.jpg) |
| By day | At dusk |
| ![View from the helm at night with lit displays, moonlight and a lantern](docs/images/helm-view-night.jpg) | ![Lighthouse with its lamp lit under a starry sky](docs/images/lighthouse-night.jpg) |
| At night | A lamp, stars and the last light of the sky |
| ![Paper lantern glowing on a round float under red clouds](docs/images/lantern-dusk.jpg) | ![Moonlight reflected on a dark sea under stars and clouds](docs/images/moonlight-water.jpg) |
| Artificial light on water | Moonlight |

### Lamps, wet asphalt and puddles

| | |
|---|---|
| ![Loading yard at night with warm and cold lamps, drums, crates and cones reflected in wet asphalt](docs/images/yard-night-reflections.jpg) | ![The same yard in sunlight, with sharp reflections of drums, crates and cones in puddles](docs/images/yard-day.jpg) |
| Night, three lamps | The same yard in the sun |

### Close-ups of materials

| | |
|---|---|
| ![Close-up of varnished wood, carbon fibre, steel, brass and leather samples that mirror each other and the sky](docs/images/close-up-metal-carbon.jpg) | ![Close-up of asphalt, varnished wood, leather and blue metallic paint samples](docs/images/close-up-wood-leather.jpg) |
| Wood, carbon, steel, brass, leather | Asphalt, varnish, metallic paint |
| ![Braided rope, planks, rusty metal and a small display in sunlight](docs/images/close-up-rope-screen.jpg) | ![Cockpit with leather dashboard, wood veneer, displays and a carbon yoke](docs/images/close-up-cockpit.jpg) |
| Rope, planks, rust, a display | Leather, veneer and live displays |
| ![White foredeck with teak planks, coiled rope and steel rails in the sun](docs/images/close-up-foredeck.jpg) | ![The same foredeck in the rain, with darker wood and wet paint](docs/images/rain-wet-deck.jpg) |
| Dry | The same deck in the rain |

![Eighteen material samples on a wooden deck above the sea](docs/images/materials.jpg)

`npm run gallery` takes these pictures again on your computer, while `npm run dev` runs in another window. The set-ups are in [docs/gallery](docs/gallery).

## Use it as a template for your next game

Press **Use this template** at the top of this page, then read [Start your own game](docs/START-YOUR-OWN-GAME.md). In short:

```ts
const engine = await Engine.create({ canvas, assets: './assets' });
engine.daylight.hour = 19;
engine.weather.set('fair');
engine.focus = car; // gets the finest shadows and reflections
engine.render(scene, camera, dt); // a three.js scene and camera
```

You describe the world with [three.js](https://threejs.org), so its shapes and model loaders work. The engine does the drawing.

[CLAUDE.md](CLAUDE.md) tells Claude Code how the parts fit together. Open the folder there and describe the game you want.

| Guide | What is in it |
|---|---|
| [Start your own game](docs/START-YOUR-OWN-GAME.md) | From the copy to the finished build |
| [Materials](docs/MATERIALS.md) | All surfaces and their settings |
| [API](docs/API.md) | Engine, daylight, weather, water, kit |
| [How it works](docs/HOW-IT-WORKS.md) | The passes, and why three.js is only the input |

## Browser support

The engine needs WebGPU; there is no fallback to WebGL. Where WebGPU is missing, the page says so.

| Browser | State |
|---|---|
| Chrome 159 on macOS, Apple M1 | Tested |
| Edge, and Chrome on Windows and Linux | Same core as the tested browser, not tested |
| Safari and Firefox | New versions have WebGPU, not tested |
| Phones and tablets | Not tested. The layout fits, but expect it to be slow |

## Speed

Measured on a MacBook Air with M1 and 8 GB, the first of Apple's M chips, with `npm run speed` and automatic inner size:

| Page | 1280 x 720 | 1920 x 1080 |
|---|---|---|
| Lantern Run, driving | 36 pictures per second | 29 |
| Coast | 42 | 31 |
| Yard | 37 | 29 |
| Materials | 32 | 22 |

The inner picture was 746 to 1382 pixels wide and is sharpened over time. Other computers have not been measured. If you run it on one, an issue with your figures is welcome.

## Known limits

- WebGPU only, and a strong graphics chip helps a lot.
- Lamps throw no shadows, and only the eight brightest lamps count in each picture. There are no visible beams of light.
- One object at a time is in focus and gets the finest shadows and reflections.
- Water is one flat level at y = 0. A thing on the water leaves foam and spray, but no bow wave.
- Clear things do not show up in reflections.
- three.js directional, ambient and hemisphere lights, shader materials and morph targets have no effect.
- There is no physics engine. The craft in the starter game has its own small physics.
- No people, hair or animals. Plants are simple, and hill outlines look a little angular.
- Touch buttons and controllers are built in, but were not tried on real devices.

## Questions

**Can a browser really show hyper-realistic 3D graphics?**
Yes. WebGPU gives a web page much more direct use of the graphics chip than WebGL did. The pictures above come from a browser tab.

**Did an AI write this game engine?**
Claude Opus 5.6 wrote it in Claude Code, on top of RallyBench, with a person setting the goals and judging the pictures. It is not a product of Anthropic and has no link to the company.

**How is it different from three.js?**
three.js describes the scene here and does not draw it. Sky, water, materials, shadows, reflections and film look are the engine's own WebGPU shaders.

**Can I make a game without boats or water?**
Yes. Set `engine.water.on = false` and put your own ground in the scene. For a wet or polished floor add `engine.mirrorHeight`. The yard example does both.

**Can I use Blender models?**
Yes. Export glTF and load it with the loader of three.js.

**Is it free for commercial games?**
The code is under the MIT licence. The film look file `film.pack` is CC BY 4.0, so your game has to name its author. [CREDITS.md](CREDITS.md) has a line you can copy.

**Is this the 3D Builds feature of Claude?**
No. It is a code template that you can use for your own 3D builds, for games and other real-time scenes.

## Credits

Built on [RallyBench: Trollvei 84](https://github.com/matthewthedude/rallybench) by [@matthewabides](https://x.com/matthewabides). Its code is MIT, its film look `film.pack` is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and used unchanged. Also uses [three.js](https://threejs.org) and [meshoptimizer](https://github.com/zeux/meshoptimizer), both MIT. Details file by file are in [CREDITS.md](CREDITS.md).

New code: [MIT](LICENSE), © 2026 palych65. Written by Claude Opus 5.6.
