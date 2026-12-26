/** All materials next to each other on a wooden deck by the sea. */
import {
  CapsuleGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  type Object3D,
  PointLight,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three';
import { LOOKS, materials as M } from '../src/engine';
import { DrawnTexture } from '../src/kit/screens';
import { ropeGeometry, softBox, stoneGeometry } from '../src/kit/shapes';
import { openViewer } from '../src/kit/viewer';

/** The sample body: a ball with a groove and a foot, so that one sees flat, round and sharp places. */
function sample(material: Material, base: Material): Group {
  const g = new Group();
  const outline: Vector2[] = [new Vector2(0, 0.062)];
  for (let i = 1; i <= 90; i++) {
    const a = -Math.PI / 2 + (i / 90) * Math.PI;
    const groove = Math.exp(-(((a - 0.32) / 0.05) ** 2)) * 0.018;
    const r = 0.17 - groove;
    outline.push(new Vector2(Math.max(0, Math.cos(a) * r), 0.24 + Math.sin(a) * r));
  }
  g.add(new Mesh(new LatheGeometry(outline, 128), material));
  const foot = [
    [0, 0],
    [0.118, 0],
    [0.124, 0.005],
    [0.124, 0.018],
    [0.118, 0.024],
    [0.09, 0.03],
    [0.082, 0.04],
    [0.088, 0.088],
    [0.08, 0.094],
    [0, 0.094],
  ];
  g.add(
    new Mesh(
      new LatheGeometry(
        foot.map(([x, y]) => new Vector2(x, y)),
        96,
      ),
      base,
    ),
  );
  return g;
}

const SAMPLES: [string, () => Material][] = [
  ['Car paint', () => M.paint({ color: '#a3121b' })],
  ['Metal flake paint', () => M.paint({ color: '#12418f', flakes: 1 })],
  ['Carbon fibre', () => M.carbon()],
  ['Brushed steel', () => M.metal({ brushed: 0.9 })],
  ['Polished gold', () => M.metal({ color: M.METALS.gold, brushed: 0, roughness: 0.06 })],
  ['Worn copper', () => M.metal({ color: M.METALS.copper, brushed: 0.3, wear: 0.9, roughness: 0.28 })],
  ['Glass', () => M.glass({ opacity: 0.06 })],
  ['Raw wood', () => M.wood({ color: '#a8794a', grain: 'y' })],
  ['Varnished wood', () => M.wood({ color: '#6b3a1e', grain: 'y', gloss: 1 })],
  ['Leather', () => M.leather({ color: '#7a4526' })],
  ['Woven cloth', () => M.cloth({ color: '#2f5668', folds: 0.4 })],
  ['Rubber', () => M.rubber()],
  ['Plastic', () => M.plastic({ color: '#e0a21b', grain: 0.6 })],
  ['Stone', () => M.stone()],
  ['Concrete', () => M.concrete()],
  ['Asphalt', () => M.asphalt({ puddles: 0 })],
  ['Skin', () => M.skin()],
  ['Rusty iron', () => M.metal({ color: '#6d6a66', wear: 1, dirt: 0.8, roughness: 0.6 })],
];

openViewer({
  title: 'Materials',
  text: 'Every surface is worked out in code: grain, weave, scratches, dust. Drag to look round, use the wheel to come closer.',
  camera: {
    orbit: { distance: 3.4, turn: 24, height: 17, look: new Vector3(0, 0.98, 0), nearest: 0.35, farthest: 30 },
    view: { orbit: 30 },
  },
  build: ({ engine, scene }) => {
    engine.look = LOOKS.studio;
    engine.weather.set('fair');
    engine.daylight.setSun(118, 24);
    engine.water.waveHeight = 0.2;
    engine.water.fetch = 1;

    const stage = new Group();
    scene.add(stage);
    engine.focus = stage;
    const put = (
      shape: BufferGeometry,
      m: Material,
      x: number,
      y: number,
      z: number,
      parent: Object3D = stage,
    ) => {
      const mesh = new Mesh(shape, m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };

    const plank = M.wood({ color: '#8f7354', grain: 'x', wear: 0.5, dirt: 0.35, roughness: 0.7 });
    for (let i = 0; i < 17; i++)
      put(softBox(3.9, 0.04, 0.138, 0.006), plank, (i % 3) * 0.02 - 0.02, 0.74, (i - 8) * 0.146);
    const beam = M.wood({ color: '#5d5042', grain: 'z', wear: 0.8, dirt: 0.6 });
    for (const x of [-1.6, 0, 1.6]) put(softBox(0.12, 0.18, 2.5, 0.01), beam, x, 0.63, 0);
    const pile = M.wood({ color: '#5d5042', grain: 'y', wear: 0.9, dirt: 0.8 });
    for (const x of [-1.6, 1.6])
      for (const z of [-1, 1]) put(new CylinderGeometry(0.09, 0.1, 2.4, 32), pile, x, -0.6, z);

    const dark = M.plastic({ color: '#1b1d1f', grain: 0.5 });
    SAMPLES.forEach(([name, material], i) => {
      const s = sample(material(), dark);
      s.name = name;
      s.position.set(
        ((i % 6) - 2.5) * 0.56 + (Math.floor(i / 6) % 2 ? 0.1 : -0.1),
        0.76,
        (Math.floor(i / 6) - 1) * 0.62,
      );
      s.rotation.y = i;
      stage.add(s);
    });

    // things of everyday use between them
    const line: Vector3[] = [];
    for (let i = 0; i <= 120; i++) {
      const a = (i / 24) * 2 * Math.PI;
      line.push(
        new Vector3(
          Math.cos(a) * (0.05 + i * 0.0009),
          0.008 + 0.0015 * Math.sin(a * 3.7),
          Math.sin(a) * (0.05 + i * 0.0009),
        ),
      );
    }
    const rope = put(
      ropeGeometry(new CatmullRomCurve3(line), 0.0135, 900, 14),
      M.rope({ color: '#d8c9a4', diameter: 0.0135 }),
      1.66,
      0.76,
      0.92,
    );
    rope.rotation.y = 1;
    const pebble = M.stone({ color: '#77736b', roughness: 0.55, wear: 0.2 });
    [
      [-1.66, 0.94, 0.055],
      [-1.56, 1.02, 0.036],
      [-1.73, 1.04, 0.028],
    ].forEach(([x, z, size], i) => {
      put(stoneGeometry(8 + i, 14), pebble, x, 0.76 + size * 0.6, z).scale.setScalar(size);
    });
    const screen = new DrawnTexture(640, 400, (p, w, h) => {
      const sky = p.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#152036');
      sky.addColorStop(1, '#0b0f1a');
      p.fillStyle = sky;
      p.fillRect(0, 0, w, h);
      p.strokeStyle = '#ffb35c';
      p.lineWidth = 6;
      p.beginPath();
      for (let x = 40; x < w - 40; x += 4) {
        const y =
          h * 0.62 - 70 * Math.sin(x / 60) * Math.exp(-(((x - w / 2) / 210) ** 2)) - 20 * Math.sin(x / 19);
        if (x === 40) p.moveTo(x, y);
        else p.lineTo(x, y);
      }
      p.stroke();
      p.fillStyle = '#eef4fb';
      p.font = '600 54px system-ui, sans-serif';
      p.fillText('21.4 °C', 40, 90);
    });
    const tablet = new Group();
    tablet.position.set(1.66, 0.768, 0.28);
    tablet.rotation.set(0, -0.35, 0);
    stage.add(tablet);
    put(softBox(0.34, 0.014, 0.225, 0.007, 4), M.metal({ color: '#4c4f52', brushed: 0.1 }), 0, 0, 0, tablet);
    const face = new Mesh(softBox(0.32, 0.205, 0.002, 0.001, 2), M.screen({ map: screen.texture }));
    face.rotation.x = -Math.PI / 2;
    face.position.y = 0.0075;
    tablet.add(face);
    const grip = put(new CapsuleGeometry(0.03, 0.12, 8, 32), M.grip(), -1.66, 0.79, 0.3);
    grip.rotation.set(Math.PI / 2, 0, 0.4);
    put(
      new TorusGeometry(0.05, 0.007, 20, 64),
      M.metal({ color: M.METALS.brass, brushed: 0.1, roughness: 0.12 }),
      -1.62,
      0.767,
      0.02,
    ).rotation.x = Math.PI / 2;

    // a lamp for the night
    const glow = M.glow({ color: '#ffc27a', strength: 0.02 });
    put(new SphereGeometry(0.05, 32, 20), glow, -1.68, 1.3, -0.95);
    put(new CylinderGeometry(0.012, 0.016, 0.5, 20), M.metal({ brushed: 0.4 }), -1.68, 1.0, -0.95);
    put(
      new CylinderGeometry(0.02, 0.13, 0.07, 48, 1, true),
      M.metal({ color: M.METALS.brass, brushed: 0.2 }),
      -1.68,
      1.37,
      -0.95,
    );
    const lamp = new PointLight('#ffb766', 0, 14);
    lamp.position.set(-1.6, 1.27, -0.86);
    stage.add(lamp);
    return () => {
      const night = engine.daylight.night();
      lamp.intensity = night * 2.6;
      glow.emissiveIntensity = 0.02 + night * 1.2;
    };
  },
});
