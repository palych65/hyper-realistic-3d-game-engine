/** The white trail that something leaves on the water. Add it to the scene and call `push` while it moves. */
import { Object3D } from 'three';

export interface FoamTrailOptions {
  /** Points along the trail. */
  length?: number;
  /** Seconds until the foam is gone. */
  life?: number;
  /** How much wider it gets, metres per second on each side. */
  spread?: number;
  /** Distance in metres between two points. */
  spacing?: number;
}

interface Point {
  x: number;
  z: number;
  sideX: number;
  sideZ: number;
  half: number;
  strength: number;
  born: number;
}

export class FoamTrail extends Object3D {
  readonly isFoamTrail = true;
  /** Six numbers per corner: x, y, z, place across -1..1, place along, strength. */
  readonly corners: Float32Array;
  /** Corners in use, always an even number. */
  count = 0;
  readonly max: number;
  private points: Point[] = [];
  private time = 0;
  private readonly life: number;
  private readonly spread: number;
  private readonly spacing: number;

  constructor(o: FoamTrailOptions = {}) {
    super();
    this.max = o.length ?? 160;
    this.life = o.life ?? 9;
    this.spread = o.spread ?? 0.35;
    this.spacing = o.spacing ?? 0.8;
    this.corners = new Float32Array(this.max * 2 * 6);
  }

  /** x, z: where the foam is made now. width in metres. strength 0..1, 0 = none here (for example on land). */
  push(x: number, z: number, width: number, strength: number, dt: number) {
    this.time += dt;
    const last = this.points[0];
    const dx = x - (last?.x ?? x);
    const dz = z - (last?.z ?? z);
    const way = Math.hypot(dx, dz);
    if (!last || way > this.spacing) {
      const n = way > 1e-3 ? way : 1;
      this.points.unshift({ x, z, sideX: -dz / n, sideZ: dx / n, half: width / 2, strength, born: this.time });
      if (this.points.length > this.max - 1) this.points.pop();
    }
    this.build(x, z, width, strength);
  }

  private build(x: number, z: number, width: number, strength: number) {
    let n = 0;
    const corner = (p: Point, side: number, half: number, alpha: number, along: number) => {
      this.corners.set(
        [p.x + p.sideX * half * side, 0, p.z + p.sideZ * half * side, side, along, alpha],
        n * 6,
      );
      n++;
    };
    const first = this.points[0];
    if (!first) return;
    const head: Point = { ...first, x, z, half: width / 2, strength, born: this.time };
    [head, ...this.points].forEach((p, i) => {
      const age = this.time - p.born;
      const left = Math.max(0, 1 - age / this.life);
      const half = p.half + age * this.spread;
      corner(p, -1, half, p.strength * left, i);
      corner(p, 1, half, p.strength * left, i);
    });
    this.count = n;
  }

  /** Forgets everything, for a new start. */
  reset() {
    this.points = [];
    this.count = 0;
  }
}
