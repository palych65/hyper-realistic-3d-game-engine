/** Grass and pines, grown from chance: every seed gives another one. */
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { chance, skinOver } from './shapes';

/** Some blades of grass that grow out of one point. */
export function tuftGeometry(seed: number): BufferGeometry {
  const next = chance(300 + seed);
  const blades: BufferGeometry[] = [];
  for (let b = 0; b < 26; b++) {
    const turn = next() * 2 * Math.PI;
    const high = 0.34 + next() * 0.42;
    const lean = 0.12 + next() * 0.38;
    const wide = 0.004 + next() * 0.005;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const [x0, z0] = [(next() - 0.5) * 0.34, (next() - 0.5) * 0.34];
    const row = (t: number): [number, number, number][] => {
      const out = lean * t * t;
      const w = wide * (1 - t * 0.92);
      const y = high * t * (1 - 0.25 * lean * t);
      return [
        [x0 + c * out - s * w, y, z0 + s * out + c * w],
        [x0 + c * out + s * w, y, z0 + s * out - c * w],
      ];
    };
    blades.push(skinOver([row(0), row(0.45), row(0.8), row(1)]));
  }
  return mergeGeometries(blades);
}

/** A pine: a slightly bent trunk, branches in rings that get shorter upwards, and bunches of needles. */
export function pineGeometry(seed: number): {
  trunk: BufferGeometry;
  crown: BufferGeometry;
  far: BufferGeometry;
} {
  const next = chance(700 + seed);
  const wood: BufferGeometry[] = [];
  const high = 6.5 + next() * 2;
  const bend = (t: number) =>
    new Vector3(0.45 * t * t + 0.1 * Math.sin(t * 5), high * t, 0.2 * Math.sin(t * 3 + seed));
  const tube = (at: (t: number) => Vector3, from: number, to: number, steps: number, sides: number) => {
    const rows = Array.from({ length: steps + 1 }, (_, j) => {
      const t = j / steps;
      const p = at(t);
      const way = at(Math.min(1, t + 0.02))
        .sub(at(Math.max(0, t - 0.02)))
        .normalize();
      const right = new Vector3(0, 0, 1).cross(way).normalize();
      const up = way.clone().cross(right);
      const r = from + (to - from) * t;
      return Array.from({ length: sides }, (_, i) => {
        const a = (i / sides) * 2 * Math.PI;
        const q = p
          .clone()
          .addScaledVector(right, Math.cos(a) * r)
          .addScaledVector(up, Math.sin(a) * r);
        return q.toArray() as [number, number, number];
      });
    });
    wood.push(skinOver(rows, true));
  };
  tube(bend, 0.13, 0.02, 12, 10);
  const near = new Needles();
  const far = new Needles();
  const middle = bend(0.62);
  for (let b = 0; b < 46; b++) {
    const t = 0.2 + 0.79 * (b / 46) ** 0.9;
    const turn = b * 2.4 + next() * 0.6;
    const long = (0.25 + 1.75 * (1 - t) ** 0.8 * Math.min(1, (t - 0.1) * 5)) * (0.75 + next() * 0.5);
    const base = bend(t);
    // lower branches hang, upper ones point upwards
    const rise = (t - 0.55) * 1.3 * long;
    const branch = (u: number) =>
      base
        .clone()
        .add(new Vector3(Math.cos(turn) * long * u, rise * u - 0.12 * long * u * u, Math.sin(turn) * long * u));
    tube(branch, 0.022, 0.005, 4, 5);
    const bunches = Math.round(5 + long * 9);
    for (let k = 0; k < bunches; k++) {
      const u = 0.18 + 0.85 * ((k + next()) / bunches);
      const wide = 0.42 * long * (1.1 - u);
      const at = branch(u);
      const side = (next() - 0.5) * 2 * wide;
      at.add(new Vector3(-Math.sin(turn) * side, (next() - 0.6) * 0.12, Math.cos(turn) * side));
      const ahead = new Vector3(
        Math.cos(turn) - Math.sin(turn) * side * 1.4,
        0.35,
        Math.sin(turn) + Math.cos(turn) * side * 1.4,
      );
      for (let q = 0; q < 14; q++) near.add(at, ahead, 0.13 + next() * 0.1, 0.011, middle, next);
      for (let q = 0; q < 2; q++) far.add(at, ahead, 0.24 + next() * 0.12, 0.085, middle, next);
    }
  }
  return { trunk: mergeGeometries(wood), crown: near.geometry(), far: far.geometry() };
}

/** Needles are single thin triangles. Together they are lit like a soft round body. */
class Needles {
  private places: number[] = [];
  private normals: number[] = [];

  add(at: Vector3, ahead: Vector3, long: number, wide: number, middle: Vector3, next: () => number) {
    const way = new Vector3(next() - 0.5, next() - 0.5, next() - 0.5)
      .multiplyScalar(2.2)
      .add(ahead)
      .normalize();
    const side = new Vector3(next() - 0.5, next() - 0.5, next() - 0.5)
      .cross(way)
      .normalize()
      .multiplyScalar(wide / 2);
    const foot = at.clone().addScaledVector(way, -long * 0.1);
    const tip = at.clone().addScaledVector(way, long);
    const round = at
      .clone()
      .sub(middle)
      .multiply(new Vector3(1, 0.5, 1))
      .normalize();
    const n = side.clone().cross(way).normalize();
    if (n.dot(round) < 0) n.negate();
    n.multiplyScalar(0.45)
      .add(round)
      .add(new Vector3(0, 0.25, 0))
      .normalize();
    for (const p of [foot.clone().sub(side), foot.clone().add(side), tip]) {
      this.places.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.places, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    return g;
  }
}
