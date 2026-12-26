/** A cove with a beach, a rocky headland and a lighthouse: water, sky and sun, and the moon and lamps at night. */
import {
  Bone,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  type Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  SpotLight,
  TorusGeometry,
  Uint16BufferAttribute,
  Vector2,
  Vector3,
} from 'three';
import { materials as M } from '../src/engine';
import { pineGeometry, tuftGeometry } from '../src/kit/plants';
import { chance, layered, scatter, skinOver, softBox, stoneGeometry } from '../src/kit/shapes';
import { type Spot, Terrain } from '../src/kit/terrain';
import { openViewer } from '../src/kit/viewer';

/** Where the lighthouse stands. */
const TOWER = { x: 92, z: 34 };

/** Land in the north, sea in the south, a headland in the east. */
function shape(x: number, z: number): number {
  const shore = 16 * layered(x / 70, 3, 3, 4) - 0.0016 * x * x * (x < 0 ? 1 : 0.2);
  const inland = shore - z;
  let h = inland * (inland > 0 ? 0.07 : 0.05);
  // dunes behind the beach
  const dune = Math.min(1, Math.max(0, (inland - 30) / 40));
  h += dune * (3.2 + 4.5 * layered(x / 48, z / 48, 4, 6, true)) + dune * dune * inland * 0.05;
  h = Math.max(-15, h + 0.12 * layered(x / 9, z / 9, 3, 2));
  // the headland: flat on top, steep at its sides
  const wx = x + 13 * layered(x / 26, z / 26, 4, 14);
  const wz = z + 13 * layered(x / 26 + 7, z / 26, 4, 15);
  const d = Math.hypot((wx - 98) / 47, (wz + 18) / 78);
  const wall = Math.min(1, Math.max(0, (1.1 - d) / 0.42));
  const rock = 12.5 * wall ** 0.8 + 2.2 * layered(x / 13, z / 13, 4, 21, true) * Math.min(1, wall * 2);
  const calm = Math.max(0, 1 - Math.hypot(x - TOWER.x, z - TOWER.z) / 14);
  const head = -3 + rock + (13.2 - rock) * Math.min(1, calm * 2);
  return wall > 0 ? Math.max(h, head * Math.min(1, wall * 3) + h * (1 - Math.min(1, wall * 3))) : h;
}

openViewer({
  title: 'Coast',
  text: 'Waves run up the beach, clouds throw shadows, the lighthouse turns at night. Drag to look round; W A S D, Q and E fly; H hides this box.',
  camera: {
    orbit: { distance: 26, turn: -62, height: 4, look: new Vector3(4, 2.4, 2), nearest: 1, farthest: 300 },
    view: { orbit: 38 },
  },
  build: ({ engine, scene, rig }) => {
    engine.weather.set('fair');
    engine.weather.wind = 7;
    engine.weather.windFrom = 190;
    engine.daylight.setSun(222, 21);
    engine.daylight.moonDirection = [-0.35, 0.34, 0.87];
    engine.water.waveHeight = 0.75;

    const land = new Terrain({
      size: 720,
      step: 2,
      unseen: -4,
      height: shape,
      material: M.ground({ color: '#52602c', sand: 2.4, rock: 0.86, dry: 0.3 }),
    });
    scene.add(land);
    engine.water.setBed(land.depths());
    rig.floor = (x, z) => Math.max(land.heightAt(x, z), engine.water.heightAt(x, z));
    plant(scene, land);
    const tower = lighthouse(scene, land.heightAt(TOWER.x, TOWER.z));
    const sock = windsock(scene, new Vector3(3, land.heightAt(3, -8), -8));
    engine.focus = sock.stand;

    let time = 0;
    return (dt) => {
      time += dt;
      const dark = Math.min(1, Math.max(0, 0.35 - engine.daylight.sun()[1] * 4));
      tower.turn(time, dark);
      sock.blow(time, engine.weather.windDirection(), engine.weather.wind);
    };
  },
});

/** Stones on the beach and in the surf, grass on the dunes, a few pines. */
function plant(scene: Object3D, land: Terrain) {
  const next = chance(5);
  const turned = (s: Spot, size: number, sink: number) =>
    new Matrix4().compose(
      new Vector3(s.x, s.h - sink, s.z),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), next() * 6.3),
      new Vector3(size * (0.8 + next() * 0.5), size * (0.65 + next() * 0.35), size),
    );
  const stone = M.stone({ color: '#77736c', wear: 0.6 });
  const foot = land.find(
    170,
    1,
    (n) => [45 + n() * 105, -40 + n() * 110],
    (s) => s.h > -2.5 && s.h < 2.6 && s.steep < 0.45,
  );
  const beach = land.find(
    260,
    2,
    (n) => [-90 + n() * 140, -26 + n() * 40],
    (s) => s.h > -0.7 && s.h < 1.6 && s.steep < 0.4,
  );
  for (let kind = 0; kind < 3; kind++) {
    const large = foot.filter((_, i) => i % 3 === kind).map((s) => turned(s, 0.6 + next() ** 2 * 2.4, 0.2));
    const small = beach.filter((_, i) => i % 3 === kind).map((s) => turned(s, 0.06 + next() ** 3 * 0.75, 0.02));
    scene.add(
      scatter(stoneGeometry(60 + kind, 18), stone, large, { to: 60, far: stoneGeometry(60 + kind, 5) }),
    );
    scene.add(
      scatter(stoneGeometry(70 + kind, 10), stone, small, { to: 45, far: stoneGeometry(70 + kind, 2) }),
    );
  }
  const tones = ['#565f30', '#6f6a3c', '#48552a', '#7d7348'].map((c) => new Color(c));
  const tufts = land.find(
    26000,
    3,
    (n) => [-150 + n() * 300, -130 + n() * 150],
    (s) => s.h > 2.5 && s.steep < 0.6 && layered(s.x / 9, s.z / 9, 2, 31) > -0.12,
  );
  for (let kind = 0; kind < 3; kind++) {
    const mine = tufts.filter((_, i) => i % 3 === kind);
    const grass = scatter(
      tuftGeometry(kind),
      M.foliage({ color: '#ffffff', translucency: 0.22 }),
      mine.map((s) => turned(s, 0.7 + next() * 0.9, 0.03)),
      { colors: mine.map(() => tones[Math.floor(next() * tones.length)]), cell: 30, to: 100 },
    );
    for (const g of grass.children) Object.assign(g.userData, { noShadow: true, noMirror: true });
    scene.add(grass);
  }
  const trees = land.find(
    46,
    4,
    (n) => [-190 + n() * 230, -170 + n() * 90],
    (s) => s.h > 5 && s.steep < 0.5,
  );
  for (let kind = 0; kind < 3; kind++) {
    const { trunk, crown, far } = pineGeometry(kind);
    const places = trees.filter((_, i) => i % 3 === kind).map((s) => turned(s, 0.9 + next() * 0.5, 0.1));
    scene.add(scatter(trunk, M.wood({ color: '#5b4635', grain: 'y', wear: 0.9, roughness: 0.95 }), places));
    scene.add(scatter(crown, M.foliage({ color: '#3d5230', translucency: 0.3 }), places, { to: 80, far }));
  }
}

const adder =
  (parent: Object3D) =>
  (shape: BufferGeometry, material: Material, x = 0, y = 0, z = 0) => {
    const m = new Mesh(shape, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };

/** An invented lighthouse. Its lamp turns when it gets dark. */
function lighthouse(scene: Object3D, ground: number) {
  const tower = new Group();
  tower.position.set(TOWER.x, ground - 0.3, TOWER.z);
  scene.add(tower);
  const add = adder(tower);
  const white = M.concrete({ color: '#e9e5da', wear: 0.5, dirt: 0.45, roughness: 0.7 });
  const red = M.concrete({ color: '#9c2b1f', wear: 0.5, dirt: 0.4, roughness: 0.65 });
  const iron = M.metal({ color: '#2f3436', brushed: 0, wear: 0.4, roughness: 0.45 });
  const wall = (low: number, high: number) => {
    const r = (y: number) => 1.62 + 1.15 * (1 - y / 15) ** 1.7;
    return new LatheGeometry(
      Array.from({ length: 13 }, (_, i) => low + ((high - low) * i) / 12).map((y) => new Vector2(r(y), y)),
      96,
    );
  };
  add(wall(0, 5.4), white);
  add(wall(5.4, 9.2), red);
  add(wall(9.2, 14.4), white);
  add(new CylinderGeometry(3.3, 3.5, 0.7, 96), M.stone({ color: '#8d857a' }), 0, 0.1, 0);
  add(new CylinderGeometry(2.5, 1.7, 0.5, 96), white, 0, 14.5, 0);
  add(new CylinderGeometry(2.55, 2.55, 0.12, 96), iron, 0, 14.8, 0);
  for (const y of [15.25, 15.6, 15.95])
    add(new TorusGeometry(2.42, 0.022, 10, 96), iron, 0, y, 0).rotation.x = Math.PI / 2;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * 2 * Math.PI;
    add(new CylinderGeometry(0.02, 0.02, 1.15, 10), iron, Math.cos(a) * 2.42, 15.4, Math.sin(a) * 2.42);
  }
  // lantern room
  add(new CylinderGeometry(1.35, 1.35, 0.55, 64), white, 0, 15.1, 0);
  const pane = add(
    new CylinderGeometry(1.3, 1.3, 2, 64, 1, true),
    M.glass({ color: '#0c1412', opacity: 0.08, dirt: 0.3 }),
    0,
    16.35,
    0,
  );
  pane.userData.noShadow = true;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * Math.PI;
    add(new CylinderGeometry(0.03, 0.03, 2, 10), iron, Math.cos(a) * 1.32, 16.35, Math.sin(a) * 1.32);
  }
  const roof = [
    [1.55, 17.3],
    [1.5, 17.4],
    [1.2, 17.75],
    [0.7, 18.15],
    [0.24, 18.38],
    [0.2, 18.6],
    [0, 18.75],
  ];
  add(
    new LatheGeometry(
      roof.map(([x, y]) => new Vector2(x, y)),
      64,
    ),
    red,
  );
  add(new CylinderGeometry(0.02, 0.03, 1.4, 12), iron, 0, 19.3, 0);
  // door and windows
  const dark = M.glass({ color: '#0b1012', opacity: 0.8 });
  for (const [y, turn] of [
    [4.2, 2.6],
    [8, 2.2],
    [11.8, 2.6],
  ]) {
    const r = 1.6 + 1.15 * (1 - y / 15) ** 1.7;
    const frame = add(softBox(0.62, 0.95, 0.16, 0.03), white, Math.sin(turn) * r, y, Math.cos(turn) * r);
    frame.rotation.y = turn;
    const glass = add(
      softBox(0.44, 0.76, 0.03, 0.01),
      dark,
      Math.sin(turn) * (r + 0.08),
      y,
      Math.cos(turn) * (r + 0.08),
    );
    glass.rotation.y = turn;
  }
  const lens = M.glow({ color: '#ffe2ae', strength: 0.05 });
  const head = new Group();
  head.position.y = 16.35;
  tower.add(head);
  const lamps = [0, Math.PI].map((turn) => {
    const bull = new Mesh(new SphereGeometry(0.42, 40, 24), lens);
    bull.scale.z = 0.4;
    bull.position.set(Math.sin(turn) * 0.45, 0, Math.cos(turn) * 0.45);
    bull.rotation.y = turn;
    const beam = new SpotLight('#ffe0a8', 0, 420, 0.09, 0.8);
    beam.position.set(Math.sin(turn) * 1.6, 0, Math.cos(turn) * 1.6);
    beam.target.position.set(Math.sin(turn) * 60, -7, Math.cos(turn) * 60);
    head.add(bull, beam, beam.target);
    return beam;
  });
  return {
    turn(time: number, dark: number) {
      head.rotation.y = time * 0.55;
      lens.emissiveIntensity = 0.05 + dark * 7;
      for (const l of lamps) l.intensity = dark * 2600;
    },
  };
}

/** A windsock with bones: skinned meshes work as in three.js. */
function windsock(scene: Object3D, foot: Vector3) {
  const stand = new Group();
  stand.position.copy(foot);
  scene.add(stand);
  const add = adder(stand);
  const steel = M.metal({ color: '#a9adb0', brushed: 0.3, wear: 0.4 });
  add(new CylinderGeometry(0.035, 0.05, 4.6, 24), steel, 0, 2.2, 0);
  add(new SphereGeometry(0.06, 24, 16), M.paint({ color: '#c2410c' }), 0, 4.55, 0);
  add(stoneGeometry(3, 14), M.stone({ color: '#857b6d' }), 0.05, 0.05, 0).scale.set(0.42, 0.26, 0.4);

  const count = 7;
  const long = 0.3;
  const rows: [number, number, number][][] = [];
  for (let j = 0; j <= 48; j++) {
    const t = j / 48;
    const r = 0.21 - 0.1 * t;
    rows.push(
      Array.from({ length: 33 }, (_, i) => {
        const a = -(i / 32) * 2 * Math.PI;
        return [Math.cos(a) * r, Math.sin(a) * r, t * count * long] as [number, number, number];
      }),
    );
  }
  const cloth = skinOver(rows);
  const places = cloth.attributes.position;
  const colors: number[] = [];
  const bonesOf: number[] = [];
  const shares: number[] = [];
  for (let i = 0; i < places.count; i++) {
    const at = places.getZ(i) / long;
    const bone = Math.min(count - 1, Math.floor(at));
    bonesOf.push(bone, Math.min(count - 1, bone + 1), 0, 0);
    shares.push(1 - (at - bone), at - bone, 0, 0);
    const stripe = Math.floor(at / 1.4) % 2 ? [0.86, 0.84, 0.79] : [0.85, 0.16, 0.03];
    colors.push(...stripe);
  }
  cloth.setAttribute('skinIndex', new Uint16BufferAttribute(bonesOf, 4));
  cloth.setAttribute('skinWeight', new Float32BufferAttribute(shares, 4));
  cloth.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const material = M.canvas({ color: '#ffffff', translucency: 0.5 });
  material.vertexColors = true;
  const bones = Array.from({ length: count }, (_, i) => {
    const b = new Bone();
    b.position.z = i ? long : 0;
    return b;
  });
  bones.forEach((b, i) => bones[i + 1] && b.add(bones[i + 1]));
  const sock = new SkinnedMesh(cloth, material);
  sock.add(bones[0]);
  sock.bind(new Skeleton(bones));
  const arm = new Group();
  arm.position.y = 4.32;
  sock.position.z = 0.27;
  arm.add(sock);
  stand.add(arm);
  const ring = new Mesh(new TorusGeometry(0.212, 0.009, 10, 48), steel);
  ring.position.z = 0.27;
  arm.add(ring);
  const rod = new Mesh(new CylinderGeometry(0.012, 0.012, 0.3, 12), steel);
  rod.rotation.x = Math.PI / 2;
  rod.position.set(0, 0.212, 0.13);
  arm.add(rod);
  return {
    stand,
    blow(time: number, to: readonly [number, number], wind: number) {
      arm.rotation.y = Math.atan2(to[0], to[1]) + 0.12 * Math.sin(time * 0.7) + 0.06 * Math.sin(time * 1.9);
      const hang = 1.25 * Math.exp(-wind / 5.5);
      bones.forEach((b, i) => {
        b.rotation.x = (hang / 3) * (i < 4 ? 1 : 0.4) + 0.045 * i ** 0.5 * Math.sin(time * 7 - i * 0.9);
        b.rotation.y = 0.05 * Math.sin(time * 5.3 - i * 1.1);
      });
    },
  };
}
