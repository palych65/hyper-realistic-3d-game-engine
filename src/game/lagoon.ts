/** The place where the game happens: a ring of low rocky islands with sand, grass and pines round a lagoon. */
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  type Material,
  Matrix4,
  Mesh,
  PointLight,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { materials as M } from '../engine';
import { pineGeometry, tuftGeometry } from '../kit/plants';
import { chance, layered, scatter, softBox, stoneGeometry } from '../kit/shapes';
import { type Spot, Terrain } from '../kit/terrain';

/** Islands: place, size and height in metres. */
const ISLANDS: [number, number, number, number][] = [
  [-205, -150, 105, 17],
  [-250, 60, 80, 11],
  [-150, 230, 95, 14],
  [60, 265, 85, 10],
  [235, 170, 100, 19],
  [270, -60, 75, 9],
  [150, -235, 110, 22],
  [-35, -285, 80, 12],
  [-52, -44, 26, 3.4],
  [70, 62, 21, 2.6],
  [96, -72, 15, 2.0],
  [-88, 92, 17, 2.4],
];

export interface Obstacle {
  x: number;
  z: number;
  radius: number;
}

export class Lagoon extends Group {
  readonly terrain = new Terrain({
    size: 1200,
    step: 2.5,
    unseen: -3.2,
    height: shape,
    material: M.ground({ color: '#4d5a2a', sand: 0.9, rock: 0.9, dry: 0.42 }),
  });
  readonly obstacles: Obstacle[] = [];
  /** Where the craft starts, next to the jetty, and the way it looks (degrees, 0 = north). */
  readonly start = { x: 7.5, z: 128, heading: 0 };
  readonly lamps: PointLight[] = [];
  private lampGlow = M.glow({ color: '#ffcf8f', strength: 0.02 });
  private next = chance(20);

  constructor() {
    super();
    this.add(this.terrain);
    this.stones();
    this.grass();
    this.pines();
    this.jetty();
  }

  /** Height of the land or of the bed under the water, in metres. */
  heightAt(x: number, z: number): number {
    return this.terrain.heightAt(x, z);
  }

  depths() {
    return this.terrain.depths();
  }

  /** Places on and round the islands. */
  private find(count: number, fits: (s: Spot) => boolean) {
    const where = (next: () => number): [number, number] => {
      const [x, z, r] = ISLANDS[Math.floor(next() * ISLANDS.length)];
      const turn = next() * 2 * Math.PI;
      const far = Math.sqrt(next()) * r * 1.25;
      return [x + Math.cos(turn) * far, z + Math.sin(turn) * far];
    };
    return this.terrain.find(count, Math.floor(this.next() * 1e6), where, fits);
  }

  private stones() {
    const material = M.stone({ color: '#7a7670', wear: 0.6, exterior: true });
    const spots = this.find(
      230,
      ({ h, steep, x, z }) => h > -1.6 && h < 2.6 && steep < 0.45 && Math.hypot(x - 7, z - 135) > 26,
    );
    const groups: Matrix4[][] = [[], [], [], [], [], []];
    for (const s of spots) {
      const large = this.next() > 0.82;
      const size = large ? 1.1 + this.next() * 1.7 : 0.18 + this.next() ** 2 * 0.85;
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.next() * 6.3);
      const scale = new Vector3(size * (0.8 + this.next() * 0.5), size * (0.6 + this.next() * 0.4), size);
      const place = new Vector3(s.x, s.h - size * 0.12, s.z);
      const kind = (large ? 0 : 3) + Math.floor(this.next() * 3);
      groups[kind].push(new Matrix4().compose(place, turn, scale));
      if (size > 0.55) this.obstacles.push({ x: s.x, z: s.z, radius: size * 0.95 });
    }
    groups.forEach((places, kind) => {
      const [near, far] = kind < 3 ? [16, 5] : [7, 2];
      this.add(
        scatter(stoneGeometry(40 + kind, near), material, places, {
          to: 70,
          far: stoneGeometry(40 + kind, far),
        }),
      );
    });
  }

  private grass() {
    // more of it near the shore, where the craft passes
    const spots = this.find(
      14000,
      ({ h, steep }) => h > 1.3 && steep < 0.42 && (h < 4.5 || this.next() < 0.35),
    );
    const colors = ['#565f30', '#6f6a3c', '#48552a', '#7d7348'].map((c) => new Color(c));
    for (let kind = 0; kind < 3; kind++) {
      const mine = spots.filter((_, i) => i % 3 === kind);
      const places = mine.map((s) => {
        const size = 0.55 + this.next() * 0.75;
        const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.next() * 6.3);
        return new Matrix4().compose(new Vector3(s.x, s.h - 0.03, s.z), turn, new Vector3(size, size, size));
      });
      const tufts = scatter(tuftGeometry(kind), M.foliage({ color: '#ffffff', translucency: 0.22 }), places, {
        colors: mine.map(() => colors[Math.floor(this.next() * colors.length)]),
        cell: 40,
        to: 130,
      });
      for (const t of tufts.children) Object.assign(t.userData, { noShadow: true, noMirror: true });
      this.add(tufts);
    }
  }

  private pines() {
    // they stand in groups, out of the wind
    const spots = this.find(
      210,
      ({ h, steep, x, z }) => h > 2.4 && steep < 0.55 && layered(x / 55, z / 55, 2, 77) > 0.12,
    );
    const bark = M.wood({ color: '#5b4635', grain: 'y', wear: 0.9, dirt: 0.5, roughness: 0.95 });
    const needles = M.foliage({ color: '#3d5230', translucency: 0.3, roughness: 0.75 });
    for (let kind = 0; kind < 3; kind++) {
      const { trunk, crown, far } = pineGeometry(kind);
      const places = spots
        .filter((_, i) => i % 3 === kind)
        .map((s) => {
          const size = 0.75 + this.next() * 0.6;
          const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.next() * 6.3);
          this.obstacles.push({ x: s.x, z: s.z, radius: 0.5 });
          return new Matrix4().compose(new Vector3(s.x, s.h - 0.1, s.z), turn, new Vector3(size, size, size));
        });
      this.add(scatter(trunk, bark, places));
      this.add(scatter(crown, needles, places, { to: 90, far }));
    }
  }

  /** A wooden jetty with lamps. It runs from the southern island into the lagoon. */
  private jetty() {
    const old = M.wood({ color: '#8d8272', grain: 'x', wear: 0.8, dirt: 0.5, roughness: 0.8 });
    const post = M.wood({ color: '#5e5143', grain: 'y', wear: 0.9, dirt: 0.7, roughness: 0.9 });
    const steel = M.metal({ color: '#7e8183', brushed: 0.2, wear: 0.6 });
    const from = 122;
    const to = 196;
    const planks: Matrix4[] = [];
    for (let z = from; z < to; z += 0.162) {
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (this.next() - 0.5) * 0.012);
      planks.push(
        new Matrix4().compose(
          new Vector3((this.next() - 0.5) * 0.05, 1.0 + (this.next() - 0.5) * 0.008, z),
          turn,
          new Vector3(1, 1, 0.94 + this.next() * 0.08),
        ),
      );
    }
    this.add(scatter(softBox(2.4, 0.045, 0.148, 0.008, 2), old, planks, { cell: 25 }));
    for (const x of [-0.95, 0.95]) {
      const beam = new Mesh(new BoxGeometry(0.12, 0.2, to - from), post);
      beam.position.set(x, 0.87, (from + to) / 2);
      this.add(beam);
    }
    const posts: Matrix4[] = [];
    for (let z = from + 0.3; z < to; z += 6.1) {
      for (const x of [-1.27, 1.27]) {
        posts.push(new Matrix4().makeTranslation(x, 0.1, z));
        this.obstacles.push({ x, z, radius: 0.35 });
      }
    }
    this.add(scatter(new CylinderGeometry(0.115, 0.13, 3.4, 20, 6), post, posts));
    for (let k = 0; k < 4; k++) this.lampPost(k % 2 ? 1.27 : -1.27, from + 0.3 + k * 12.2, steel);
  }

  private lampPost(x: number, z: number, steel: Material) {
    const g = new Group();
    g.position.set(x, 1.8, z);
    this.add(g);
    const pole = new Mesh(new CylinderGeometry(0.032, 0.04, 1.7, 20), steel);
    pole.position.y = 0.85;
    const roof = new Mesh(new CylinderGeometry(0.03, 0.2, 0.09, 32), steel);
    roof.position.y = 1.98;
    const globe = new Mesh(new SphereGeometry(0.085, 24, 16), this.lampGlow);
    globe.position.y = 1.83;
    const jar = new Mesh(
      new CylinderGeometry(0.115, 0.1, 0.24, 32, 1, true),
      M.glass({ color: '#0d1210', opacity: 0.08, dirt: 0.4 }),
    );
    jar.position.y = 1.81;
    const foot = new Mesh(new CylinderGeometry(0.11, 0.09, 0.03, 32), steel);
    foot.position.y = 1.69;
    const light = new PointLight('#ffb35c', 0, 24);
    light.position.y = 1.8;
    g.add(pole, roof, globe, jar, foot, light);
    this.lamps.push(light);
  }

  /** The lamps on the jetty come on when it gets dark. */
  update(dark: number) {
    this.lampGlow.emissiveIntensity = 0.02 + dark * 1.1;
    for (const l of this.lamps) l.intensity = dark * 2.6;
  }
}

/** Height of the land at a place: islands with bays, ridges and small steps on them. */
function shape(x: number, z: number): number {
  const wx = x + 22 * layered(x / 70, z / 70, 3, 3);
  const wz = z + 22 * layered(x / 70 + 9, z / 70, 3, 5);
  let h = -9 - 3 * layered(x / 120, z / 120, 2, 8);
  for (const [ix, iz, r, high] of ISLANDS) {
    const d = Math.hypot(wx - ix, wz - iz) / r;
    if (d > 1.9) continue;
    const dome = Math.max(0, 1 - (d / 1.9) ** 1.6);
    // a low shelf round every island, a steeper heart
    const land = -9 + (9 + 1.4) * Math.min(1, dome * 1.75) + high * Math.max(0, dome - 0.42) ** 1.35 * 2.1;
    h = Math.max(h, land);
  }
  if (h > -4) {
    const inland = Math.min(1, Math.max(0, (h - 0.6) / 5));
    h += 0.8 * layered(x / 24, z / 24, 4, 11) * Math.min(1, (h + 4) / 4);
    h += inland * 5.5 * layered(x / 46, z / 46, 4, 13, true);
  }
  // nothing stands in the way of the jetty
  const lane = Math.max(0, 1 - Math.max(Math.abs(x - 6) / 34, Math.abs(z - 132) / 40) ** 2);
  return h - Math.max(0, h + 4) * lane;
}
