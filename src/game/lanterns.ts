/** Lanterns that float in the lagoon. Drive past one to light it. */
import {
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  PointLight,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { materials as M } from '../engine';
import { ropeGeometry, softBox } from '../kit/shapes';

/** Places in metres. The order is the shortest way round. */
const PLACES: [number, number][] = [
  [32, 72],
  [128, 88],
  [152, -6],
  [104, -118],
  [18, -168],
  [-22, -88],
  [-122, -70],
  [-150, 38],
  [-54, 64],
];

/** So near the craft has to come, in metres. */
export const REACH = 7.5;

export class Lantern extends Group {
  lit = false;
  /** 0..1, grows after it was lit */
  glow = 0;
  private flame = M.glow({ color: '#ffb457', strength: 0 });
  private paper = M.canvas({ color: '#f3dfb8', translucency: 0.7, dirt: 0.2 });
  private light = new PointLight('#ff9a3d', 0, 34);
  private phase: number;

  constructor(
    readonly home: Vector3,
    index: number,
  ) {
    super();
    this.phase = index * 1.7;
    const wood = M.wood({ color: '#7c5532', grain: 'x', gloss: 0.5, wear: 0.4 });
    const brass = M.metal({ color: M.METALS.brass, brushed: 0.2, wear: 0.4 });
    const put = (m: Mesh, y: number, x = 0, z = 0) => {
      m.position.set(x, y, z);
      this.add(m);
      return m;
    };
    // the float: a round wooden plate on a cork ring
    put(new Mesh(new CylinderGeometry(0.62, 0.6, 0.06, 64), wood), 0.17);
    const cork = put(
      new Mesh(new TorusGeometry(0.52, 0.12, 20, 64), M.rubber({ color: '#a5371d', wear: 0.6, dirt: 0.4 })),
      0.07,
    );
    cork.rotation.x = Math.PI / 2;
    // the lantern: paper on brass rings
    const outline = [0.2, 0.27, 0.31, 0.325, 0.31, 0.27, 0.2].map((r, i) => new Vector2(r, i * 0.105));
    const smooth = new CatmullRomCurve3(outline.map((p) => new Vector3(p.x, p.y, 0))).getPoints(40);
    put(
      new Mesh(
        new LatheGeometry(
          smooth.map((p) => new Vector2(p.x, p.y)),
          64,
        ),
        this.paper,
      ),
      0.26,
    ).userData.noShadow = true;
    outline.forEach((p, i) => {
      const ring = put(
        new Mesh(new TorusGeometry(p.x + 0.002, i % 6 ? 0.0035 : 0.012, 8, 64), brass),
        0.26 + p.y,
      );
      ring.rotation.x = Math.PI / 2;
    });
    put(new Mesh(new CylinderGeometry(0.05, 0.21, 0.07, 48), brass), 0.93);
    put(new Mesh(new CylinderGeometry(0.21, 0.23, 0.05, 48), brass), 0.225);
    put(new Mesh(new SphereGeometry(0.03, 24, 16), brass), 0.985);
    put(new Mesh(new SphereGeometry(0.075, 24, 16), this.flame), 0.55).scale.y = 1.5;
    for (const s of [-1, 1]) {
      put(new Mesh(softBox(0.05, 0.05, 0.12, 0.012), brass), 0.225, s * 0.45);
      const line = new CatmullRomCurve3([
        new Vector3(s * 0.45, 0.25, 0),
        new Vector3(s * 0.36, 0.42, 0.02),
        new Vector3(s * 0.2, 0.86, 0),
      ]);
      put(new Mesh(ropeGeometry(line, 0.011, 60, 8), M.rope({ color: '#c9b68c', diameter: 0.011 })), 0);
    }
    this.light.position.y = 0.62;
    this.add(this.light);
  }

  update(time: number, dt: number, height: (x: number, z: number) => number, dark: number) {
    const { x, z } = this.home;
    const reach = 0.7;
    const y = height(x, z);
    this.position.set(x, y - 0.03, z);
    this.rotation.x = Math.atan2(height(x, z + reach) - height(x, z - reach), 2 * reach) * 0.8;
    this.rotation.z = -Math.atan2(height(x + reach, z) - height(x - reach, z), 2 * reach) * 0.8;
    if (this.lit) this.glow = Math.min(1, this.glow + dt * 0.7);
    // the flame is never quite still
    const flicker = 1 + 0.05 * Math.sin(time * 9 + this.phase) + 0.04 * Math.sin(time * 23.7 + this.phase * 3);
    const bright = this.glow * flicker;
    const day = 1 - dark;
    this.flame.emissiveIntensity = bright * (0.45 + 4 * day * day);
    this.light.intensity = bright * (3 + 22 * day * day);
    this.paper.emissive.set('#ff9a45');
    this.paper.emissiveIntensity = bright * (0.05 + 0.5 * day * day);
  }
}

export const makeLanterns = () => PLACES.map(([x, z], i) => new Lantern(new Vector3(x, 0, z), i));
