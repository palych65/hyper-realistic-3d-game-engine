/** Shapes that three.js does not have: boxes with round edges, bodies from cross sections, ropes, stones, land. */
import {
  BufferAttribute,
  BufferGeometry,
  type Color,
  type Curve,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  type Material,
  type Matrix4,
  type Vector3,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** A box with round edges. Real things never have quite sharp ones: a round edge catches the light. */
export function softBox(width: number, height: number, depth: number, radius = 0.02, steps = 3) {
  return new RoundedBoxGeometry(
    width,
    height,
    depth,
    steps,
    Math.min(radius, width / 2, height / 2, depth / 2),
  );
}

/**
 * A skin over rows of points: every row has the same number of points. closed = the last point of a row is joined
 * to the first one. Faces look to the side from which the rows run upwards and the points to the right.
 */
export function skinOver(rows: [number, number, number][][], closed = false): BufferGeometry {
  const across = rows[0].length;
  const places: number[] = [];
  const uvs: number[] = [];
  rows.forEach((row, j) => {
    let way = 0;
    row.forEach((p, i) => {
      if (i) way += Math.hypot(p[0] - row[i - 1][0], p[1] - row[i - 1][1], p[2] - row[i - 1][2]);
      places.push(...p);
      uvs.push(way, j / (rows.length - 1));
    });
  });
  const index: number[] = [];
  const columns = closed ? across : across - 1;
  for (let j = 0; j + 1 < rows.length; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * across + i;
      const b = j * across + ((i + 1) % across);
      index.push(a, b, a + across, b, b + across, a + across);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(places, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/**
 * Body made of cross sections that are rounded boxes: hulls, cars, planes. Each section stands at z and has a
 * width, a lowest and a highest point; `power` 2 = ellipse, 4 and more = nearly a box.
 */
export interface Section {
  z: number;
  width: number;
  low: number;
  high: number;
  power?: number;
}
export function loft(sections: Section[], around = 48, between = 6): BufferGeometry {
  const rows: [number, number, number][][] = [];
  const smooth = smoothSections(sections, between);
  for (const s of smooth) {
    const row: [number, number, number][] = [];
    const n = 2 / (s.power ?? 3);
    for (let i = 0; i < around; i++) {
      const a = (i / around) * 2 * Math.PI;
      const c = Math.cos(a);
      const d = Math.sin(a);
      const x = (Math.sign(c) * Math.abs(c) ** n * s.width) / 2;
      const y = (s.low + s.high) / 2 + (Math.sign(d) * Math.abs(d) ** n * (s.high - s.low)) / 2;
      row.push([x, y, s.z]);
    }
    rows.push(row);
  }
  // both ends are closed with a point in the middle
  const end = (s: Section): [number, number, number][] =>
    Array.from({ length: around }, () => [0, (s.low + s.high) / 2, s.z]);
  rows.unshift(end(smooth[0]));
  rows.push(end(smooth[smooth.length - 1]));
  return skinOver(rows, true);
}

/** More sections between the given ones, on a smooth curve (Catmull and Rom). */
function smoothSections(list: Section[], between: number): Section[] {
  const at = (i: number) => list[Math.max(0, Math.min(list.length - 1, i))];
  const out: Section[] = [];
  for (let i = 0; i + 1 < list.length; i++) {
    for (let k = 0; k < between; k++) {
      const t = k / between;
      const curve = (f: (s: Section) => number) => {
        const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)].map(f);
        return (
          0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
        );
      };
      out.push({
        z: curve((s) => s.z),
        width: Math.max(
          0,
          curve((s) => s.width),
        ),
        low: curve((s) => s.low),
        high: curve((s) => s.high),
        power: Math.max(
          1.2,
          curve((s) => s.power ?? 3),
        ),
      });
    }
  }
  out.push(list[list.length - 1]);
  return out;
}

/** Rope or pipe along a curve. uv.x is the way in metres, as `materials.rope` wants it. */
export function ropeGeometry(path: Curve<Vector3>, diameter = 0.012, steps = 80, sides = 10): BufferGeometry {
  const length = path.getLength();
  const frames = path.computeFrenetFrames(steps, false);
  const places: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= steps; j++) {
    const p = path.getPointAt(j / steps);
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * 2 * Math.PI;
      const n = frames.normals[j]
        .clone()
        .multiplyScalar(-Math.cos(a))
        .addScaledVector(frames.binormals[j], Math.sin(a));
      places.push(p.x + (n.x * diameter) / 2, p.y + (n.y * diameter) / 2, p.z + (n.z * diameter) / 2);
      normals.push(n.x, n.y, n.z);
      uvs.push((j / steps) * length, i / sides);
      if (j < steps && i < sides) {
        const k = j * (sides + 1) + i;
        index.push(k, k + sides + 1, k + 1, k + 1, k + sides + 1, k + sides + 2);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(places, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/** Repeatable chance: the same seed gives the same row of numbers 0..1. */
export function chance(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise over a plane, -1..1, one feature per unit. */
export function noise2(x: number, y: number, seed = 0): number {
  const hash = (i: number, j: number) => {
    let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash(i, j) * (1 - u) + hash(i + 1, j) * u;
  const b = hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u;
  return a * (1 - v) + b * v;
}

/** Several sizes of noise on top of each other. ridges = sharp crests as on mountains. */
export function layered(x: number, y: number, octaves = 5, seed = 0, ridges = false): number {
  let sum = 0;
  let weight = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    const n = noise2(x * f, y * f, seed + i * 17);
    sum += weight * (ridges ? 1 - 2 * Math.abs(n) : n);
    weight *= 0.5;
    f *= 2.03;
  }
  return sum;
}

/** A boulder. Every seed gives another one, about 2 m large. */
export function stoneGeometry(seed: number, detail = 5): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, detail).deleteAttribute('uv').deleteAttribute('normal'));
  const p = g.attributes.position as BufferAttribute;
  const next = chance(seed);
  // some flat faces where pieces have broken off
  const cuts = Array.from({ length: 13 }, () => {
    const y = next() * 2 - 1;
    const a = next() * 2 * Math.PI;
    const r = Math.sqrt(1 - y * y);
    return { x: r * Math.cos(a), y, z: r * Math.sin(a), at: 0.58 + next() * 0.34 };
  });
  for (let i = 0; i < p.count; i++) {
    let [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const n = layered(x * 1.3 + z * 0.7 + 10, y * 1.3 - z * 0.9 + 10, 4, seed);
    // broad bulges, and cracks that run round the stone
    const crack = Math.abs(layered(x * 2.6 - y * 1.9 + 5, z * 2.6 + y * 1.4, 3, seed + 5));
    const size = 1 + n * 0.32 - 0.07 * Math.max(0, 1 - crack * 9);
    x *= size;
    y *= size * 0.78;
    z *= size;
    for (const c of cuts) {
      const over = x * c.x + y * c.y + z * c.z - c.at;
      if (over > 0) {
        x -= c.x * over * 0.94;
        y -= c.y * over * 0.94;
        z -= c.z * over * 0.94;
      }
    }
    const rough = 1 + 0.022 * layered(x * 6 + 3, z * 6 + y * 4, 3, seed + 9);
    p.setXYZ(i, x * rough, y * rough, z * rough);
  }
  g.computeVertexNormals();
  return g;
}

export interface ScatterOptions {
  /** One colour for each place. */
  colors?: Color[];
  /** Side of the squares in metres into which the places are sorted. The engine leaves out squares out of view. */
  cell?: number;
  /** Farther away than this (metres) nothing is drawn, or `far` if there is one. */
  to?: number;
  /** A simple version of the shape for far away. */
  far?: BufferGeometry;
}

/** Many copies of one shape: stones, trees, grass. Sorted into squares so that only those in view cost time. */
export function scatter(
  shape: BufferGeometry,
  material: Material,
  places: Matrix4[],
  o: ScatterOptions = {},
): Group {
  const cell = o.cell ?? 60;
  const squares = new Map<string, number[]>();
  places.forEach((m, i) => {
    const key = `${Math.floor(m.elements[12] / cell)},${Math.floor(m.elements[14] / cell)}`;
    const list = squares.get(key);
    if (list) list.push(i);
    else squares.set(key, [i]);
  });
  const group = new Group();
  for (const list of squares.values()) {
    const add = (geometry: BufferGeometry, limits: { drawFrom?: number; drawTo?: number }) => {
      const mesh = new InstancedMesh(geometry, material, list.length);
      list.forEach((from, to) => {
        mesh.setMatrixAt(to, places[from]);
        if (o.colors) mesh.setColorAt(to, o.colors[from]);
      });
      Object.assign(mesh.userData, limits);
      group.add(mesh);
    };
    add(shape, o.to ? { drawTo: o.to } : {});
    if (o.far && o.to) add(o.far, { drawFrom: o.to });
  }
  return group;
}
