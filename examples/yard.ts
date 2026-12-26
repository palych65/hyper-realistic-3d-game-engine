/** A scene without a sea: a loading yard at night after the rain. Lamps, wet asphalt and puddles that mirror. */
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  type Object3D,
  PlaneGeometry,
  PointLight,
  SpotLight,
  Vector2,
  Vector3,
} from 'three';
import { materials as M } from '../src/engine';
import { chance, softBox } from '../src/kit/shapes';
import { openViewer } from '../src/kit/viewer';

const random = chance(5);

function put(parent: Object3D, mesh: Mesh, x: number, y: number, z: number, turn = 0) {
  mesh.position.set(x, y, z);
  mesh.rotation.y = turn;
  parent.add(mesh);
  return mesh;
}

/** An oil drum: a lathe with two ribs and a sunk lid. */
function drum(material: Material) {
  const line: Vector2[] = [];
  const add = (r: number, y: number) => line.push(new Vector2(r, y));
  add(0, 0);
  add(0.285, 0);
  add(0.295, 0.012);
  for (let i = 0; i <= 80; i++) {
    const y = 0.02 + (i / 80) * 0.84;
    const rib = Math.exp(-(((y - 0.3) / 0.014) ** 2)) + Math.exp(-(((y - 0.59) / 0.014) ** 2));
    add(0.285 + rib * 0.012, y);
  }
  add(0.297, 0.868);
  add(0.297, 0.88);
  add(0.28, 0.882);
  add(0.275, 0.862);
  add(0, 0.862);
  return new Mesh(new LatheGeometry(line, 72), material);
}

/** A crate of boards with a frame. */
function crate(size: number) {
  const g = new Group();
  const boards = M.wood({ color: '#8d6a43', grain: 'x', dirt: 0.5, wear: 0.4 });
  const frame = M.wood({ color: '#7a5735', grain: 'y', dirt: 0.5, wear: 0.4 });
  const count = 5;
  const high = size / count;
  for (const turn of [0, 1, 2, 3]) {
    const side = new Group();
    side.rotation.y = (turn * Math.PI) / 2;
    for (let i = 0; i < count; i++) {
      put(
        side,
        new Mesh(softBox(size, high - 0.012, 0.022, 0.004), boards),
        0,
        high * (i + 0.5),
        size / 2 - 0.02,
      );
    }
    for (const s of [-1, 1]) {
      const post = new Mesh(softBox(0.09, size, 0.024, 0.004), frame);
      put(side, post, s * (size / 2 - 0.045), size / 2, size / 2 + 0.003);
    }
    g.add(side);
  }
  for (let i = 0; i < count; i++) {
    put(g, new Mesh(softBox(size, 0.022, high - 0.012, 0.004), boards), 0, size, (i - 2) * high);
  }
  return g;
}

function cone() {
  const g = new Group();
  const orange = M.plastic({ color: '#d8420f', roughness: 0.45, dirt: 0.4 });
  const white = M.plastic({ color: '#d9d9d4', roughness: 0.35, dirt: 0.3 });
  put(g, new Mesh(softBox(0.38, 0.035, 0.38, 0.015), M.rubber()), 0, 0.018, 0);
  const radius = (y: number) => 0.135 - y * 0.155;
  const part = (from: number, to: number, material: Material) =>
    put(
      g,
      new Mesh(new CylinderGeometry(radius(to), radius(from), to - from, 48), material),
      0,
      0.03 + (from + to) / 2,
      0,
    );
  part(0, 0.3, orange);
  part(0.3, 0.46, white);
  part(0.46, 0.7, orange);
  return g;
}

await openViewer({
  title: 'Yard',
  text: 'No sea here: wet asphalt, puddles and lamps. Drag to look round, W A S D to fly, H hides this box.',
  camera: {
    orbit: { distance: 8.5, turn: -18, height: 7, look: new Vector3(0, 1, -1), nearest: 1 },
    view: { orbit: 34 },
    floor: () => 0,
  },
  build: ({ engine, scene }) => {
    engine.water.on = false;
    engine.mirrorHeight = 0;
    engine.wetness = 0.75;
    engine.daylight.setSun(285, -6.5);
    engine.weather.set('broken');
    engine.groundColor.splice(0, 3, 0.03, 0.03, 0.03);

    const floor = new Mesh(new PlaneGeometry(160, 160), M.asphalt({ puddles: 0.34, mirror: true }));
    floor.rotation.x = -Math.PI / 2;
    floor.userData.ground = true;
    scene.add(floor);

    // the shed with its roller door
    const shed = new Group();
    const wall = M.concrete({ color: '#8b8780', wear: 0.6, dirt: 0.6 });
    const steel = M.metal({ color: '#7d8286', roughness: 0.42, brushed: 0.3, wear: 0.35, dirt: 0.4 });
    put(shed, new Mesh(softBox(5.4, 4.6, 0.4, 0.03), wall), -4.8, 2.3, -4.4);
    put(shed, new Mesh(softBox(7, 4.6, 0.4, 0.03), wall), 5.6, 2.3, -4.4);
    put(shed, new Mesh(softBox(4.4, 1.2, 0.4, 0.03), wall), 0, 4, -4.4);
    const door = M.paint({ color: '#2d5a57', roughness: 0.4, wear: 0.4, dirt: 0.5 });
    for (let i = 0; i < 34; i++) {
      const slat = new Mesh(new CylinderGeometry(0.056, 0.056, 4.2, 20, 1), door);
      slat.rotation.z = Math.PI / 2;
      slat.scale.x = 1;
      slat.position.set(0, 0.06 + i * 0.1, -4.36);
      shed.add(slat);
    }
    for (const s of [-1, 1]) put(shed, new Mesh(softBox(0.14, 3.5, 0.12, 0.02), steel), s * 2.12, 1.75, -4.18);
    put(shed, new Mesh(softBox(12.4, 0.16, 1.5, 0.03), steel), 0.2, 4.7, -3.8);
    scene.add(shed);

    // the things in the yard: the focus
    const things = new Group();
    const colors = ['#1f4d7a', '#8c1d18', '#c79a1b'];
    [
      [-2.15, -2.5, 0],
      [-2.8, -2.1, 1],
      [-2.42, -1.75, 2],
    ].forEach(([x, z, i]) => {
      const paint = M.paint({ color: colors[i], roughness: 0.42, wear: 0.65, dirt: 0.5 });
      put(things, drum(paint), x, 0, z, random() * 6);
    });
    const crates: [number, number, number, number, number][] = [
      [1.9, 0, -2.5, 0.95, 0.1],
      [2.95, 0, -2.2, 0.95, -0.16],
      [2.3, 0.965, -2.42, 0.75, 0.35],
    ];
    for (const [x, y, z, size, turn] of crates) {
      const c = crate(size);
      c.position.set(x, y, z);
      c.rotation.y = turn;
      things.add(c);
    }
    for (const [x, z] of [
      [-1.05, 0.3],
      [0.55, -0.55],
      [1.75, 0.55],
    ]) {
      const c = cone();
      c.position.set(x, 0, z);
      c.rotation.y = random() * 2;
      things.add(c);
    }
    scene.add(things);
    engine.focus = things;

    // lamps: a bulkhead light over the door, a tall lamp to the right, a cold tube to the left
    const bulb = M.glow({ color: '#ffc27a', strength: 0.7 });
    const tube = M.glow({ color: '#bfe0ff', strength: 0.5 });
    const hood = M.paint({ color: '#1b1e20', roughness: 0.4 });
    const over = new Mesh(new CylinderGeometry(0.07, 0.26, 0.2, 48, 1, true), hood);
    put(scene, over, 0, 3.55, -3.7);
    put(scene, new Mesh(new CylinderGeometry(0.02, 0.02, 0.5, 16), steel), 0, 3.86, -3.7);
    put(scene, new Mesh(new CylinderGeometry(0.085, 0.085, 0.05, 32), bulb), 0, 3.5, -3.7);
    const doorLight = new SpotLight('#ffbe78', 2.6, 24, 1.05, 0.9);
    doorLight.position.set(0, 3.42, -3.6);
    doorLight.target.position.set(0, 0, -2.2);
    scene.add(doorLight, doorLight.target);

    const mast = new Group();
    put(mast, new Mesh(new CylinderGeometry(0.05, 0.07, 5.6, 32), steel), 6.2, 2.8, 0.4);
    put(mast, new Mesh(softBox(0.7, 0.1, 0.24, 0.03), hood), 5.9, 5.6, 0.4);
    put(mast, new Mesh(new BoxGeometry(0.5, 0.02, 0.18), bulb), 5.86, 5.54, 0.4);
    scene.add(mast);
    const high = new SpotLight('#ffb468', 5, 40, 0.8, 0.9);
    high.position.set(5.86, 5.45, 0.4);
    high.target.position.set(2.4, 0, -0.6);
    scene.add(high, high.target);

    put(scene, new Mesh(softBox(1.3, 0.07, 0.1, 0.02), hood), -4.6, 3.14, -4.12);
    put(scene, new Mesh(softBox(1.2, 0.05, 0.05, 0.02), tube), -4.6, 3.08, -4.1);
    const cold = new PointLight('#a9d2ff', 0.4, 16);
    cold.position.set(-4.6, 2.95, -3.85);
    scene.add(cold);
    let left = 0;
    return (dt) => {
      // the old tube flickers now and then
      left -= dt;
      if (left < -0.09) left = 2 + Math.random() * 6;
      const on = left > 0 ? 1 : 0.35;
      cold.intensity = 0.4 * on;
      tube.emissiveIntensity = 0.5 * on;
    };
  },
});
