# Start your own game

This guide turns the starter game into yours. You need Node 22.18 or newer and Chrome, Edge or another browser with WebGPU.

## 1. Make a copy

Press **Use this template** on GitHub, or:

```bash
git clone https://github.com/palych65/hyper-realistic-3d-game-engine.git my-game
```

```bash
cd my-game && npm install && npm run dev
```

Open http://localhost:5230. The starter game is on the first page, the examples `materials`, `coast` and `yard` are at `/examples/materials.html` and so on.

If you work with Claude Code, open the folder and say what game you want. `CLAUDE.md` tells it how the parts fit together.

## 2. Know the three folders

| Folder | What it is | Do you change it? |
|---|---|---|
| `src/engine` | Draws the picture | Seldom |
| `src/kit` | Game loop, input, cameras, shapes, terrain, sound | Sometimes |
| `src/game` | The starter game, Lantern Run | Yes, this becomes your game |

`src/game/main.ts` is the place to start reading. It is one file that builds the world, sets up the controls, holds the rules and draws.

## 3. The smallest scene

```ts
import { Mesh, PerspectiveCamera, Scene, SphereGeometry } from 'three';
import { Engine, materials } from './engine';

const canvas = document.querySelector('canvas')!;
const engine = await Engine.create({ canvas, assets: './assets' });
engine.daylight.hour = 19;
engine.weather.set('fair');

const scene = new Scene();
const ball = new Mesh(new SphereGeometry(1, 64, 48), materials.paint({ color: '#b3141b', flakes: 0.4 }));
ball.position.y = 1.2;
scene.add(ball);
engine.focus = ball;

const camera = new PerspectiveCamera(40, canvas.clientWidth / canvas.clientHeight, 0.05, 20000);
camera.position.set(4, 2, 6);
camera.lookAt(ball.position);

const draw = () => {
  camera.aspect = canvas.clientWidth / canvas.clientHeight;
  camera.updateProjectionMatrix();
  engine.render(scene, camera);
  requestAnimationFrame(draw);
};
draw();
```

There are no lights to set up. Sun, sky and moon come from `engine.daylight` and `engine.weather`.

## 4. Replace the parts

1. **The thing you move.** `craft.ts` builds the hovercraft from code. Swap it for your own object or a model file (see below). Set `engine.focus` to it: it then gets the finest shadows and reflections.
2. **How it moves.** `driving.ts` holds the physics as plain numbers without any drawing, so it can be tested in Node. Write your own class with a `step(dt, controls)` function.
3. **The world.** `lagoon.ts` makes land from a function that returns a height. Change the function and you have other land. For a scene without water set `engine.water.on = false`, as in `examples/yard.ts`.
4. **The goal.** `lanterns.ts` and the part "the rules" in `main.ts`.
5. **The display.** `display.ts` and `style.css` are ordinary HTML and CSS above the canvas.
6. **The controls.** The `Input` in `main.ts` lists actions and axes with their keys, mouse, touch and controller buttons.

## 5. Bring in models

Anything that three.js can load works, for example glTF:

```ts
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { tuneSurface } from './engine';

const { scene: car } = await new GLTFLoader().loadAsync('./models/car.glb');
car.traverse((o) => {
  // fine detail for a material that comes from the file
  if ('material' in o) tuneSurface(o.material as never, { kind: 'paint', wear: 0.2 });
});
```

Colour, normal, roughness, metalness, emissive and alpha textures are used. Skinned meshes and instanced meshes work. Morph targets do not.

## 6. Rules that keep the picture real

- One unit is one metre. Fine structure, water and lens are made for real sizes.
- Round every edge a little. `softBox` does it for boxes. Perfect edges are what gives computer pictures away.
- Use real colours. White paint is about `#e8e8e4` and not `#ffffff`, and few things are darker than `#0c0c0c`.
- A camera sees 30 to 45 degrees from top to bottom. Wide angles look like a game.
- A cockpit or a room needs `engine.probePlace`: the place from which its reflections are taken.
- Low sun makes the best pictures: try `engine.daylight.hour` between 7 and 8.5 or from 17.5 to 19.5.

## 7. Keep it fast

- `engine.stats` shows draws and triangles, `engine.timings` the milliseconds of each pass.
- `npm run speed` measures the frame rate without waiting for the display.
- Many equal things belong in an `InstancedMesh`; `scatter` in the kit makes one with near and far versions.
- `mesh.userData.drawTo = 80` leaves a mesh out when it is more than 80 m away; `drawFrom` is the opposite.
- `userData.noShadow` and `userData.noMirror` leave small things out of shadows and reflections.
- `engine.quality.scale = 'auto'` is the default: the inner picture shrinks until the frame rate is right.

## 8. Test, film, publish

| Command | What it does |
|---|---|
| `npm test` | Physics in Node, then every page in Chrome: starts, shows a picture, no errors, the game can be won |
| `npm run build` | Type check and build into `dist/` |
| `npm run test:build` | The same page tests with the built files |
| `npm run shoot -- plan.json` | Pictures of your game, set up in a small JSON file |
| `npm run film -- plan.json` | A smooth film, picture by picture, also on a slow computer. Needs ffmpeg |

`dist/` is a folder of plain files. Any web server can hand it out over https, also from a subfolder. WebGPU does not work from `file://` or plain http, except on localhost.

To publish with GitHub Pages, open Settings, Pages in your repository, set the source to **GitHub Actions**, and start the workflow "Publish the demo" under Actions. The file is `.github/workflows/pages.yml`.

`dist/licences.txt` has to stay with your build. See [CREDITS.md](../CREDITS.md) for what to mention.
