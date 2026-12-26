# Materials

A material is a three.js `MeshPhysicalMaterial` with a few more numbers. The colour, roughness and metalness set the large look. The kind of surface adds the fine structure in the shader: grain, weave, scratches, pores. No textures are needed, and it stays sharp when the camera is a few centimetres away.

```ts
import { materials as M } from './engine';

new Mesh(shape, M.wood({ color: '#8a4f24', grain: 'z', gloss: 0.8 }));
```

| Function | For | Special settings |
|---|---|---|
| `paint` | Car paint, lacquer | `flakes` 0 to 1: metal flakes under the clear coat |
| `plastic` | Moulded parts | `grain` |
| `metal` | Steel, aluminium, brass, copper | `brushed` length of the brush marks, `wear` scratches and rust. `METALS` has ready colours |
| `wood` | Planks, veneer | `grain` axis, `gloss` varnish |
| `carbon` | Carbon fibre under lacquer | |
| `glass` | Windows, lenses | `opacity`, `dirt` |
| `cloth`, `canvas` | Clothes, seats; sails, flags, shades | `folds`, `sheen`; `translucency` |
| `leather`, `rubber`, `grip` | Seats, tyres, floors | |
| `rope` | Braided rope | `diameter`. Needs `ropeGeometry` from the kit |
| `skin` | Hands, faces | A little light comes through |
| `concrete`, `stone`, `asphalt` | Buildings, rocks, roads | `puddles` for asphalt |
| `ground` | Land | `sand` height of the beach, `rock` how steep rock starts, `dry` |
| `foliage` | Leaves, grass | `translucency` |
| `screen` | Displays behind glass | `map`, `brightness` |
| `glow` | Lamps, signs | `strength`, 1 = white paper in the sun |

All of them take `color`, `roughness`, `clearcoat`, `map`, `scale` (size of the fine structure), `wear`, `dirt` and `wet`.

`exterior: true` belongs on the outside of the object in focus. It then mirrors the sky and not the inside of the cockpit. `mirror: true` belongs on a flat floor at the height of `engine.mirrorHeight`.

Rain wets everything by itself. Wood, cloth and concrete go darker, paint and glass get drops. `engine.wetness` sets it by hand.

`tuneSurface(material, { ... })` changes one material later, also one from a model file.
