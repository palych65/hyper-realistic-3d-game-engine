/** Land made from a function that gives its height. It is drawn in tiles, and the game can ask for the same heights. */
import { type BufferGeometry, Group, type Material, Mesh } from 'three';
import type { WaterDepths } from '../engine';
import { chance, skinOver } from './shapes';

export interface TerrainOptions {
  /** Side of the square in metres; its middle lies at 0, 0. */
  size: number;
  /** Metres between two heights. */
  step: number;
  /** Height in metres at a place (x east, z south). Below 0 = under water. */
  height: (x: number, z: number) => number;
  material: Material;
  /** Tiles along one side. The engine leaves out tiles that are not in the view. */
  tiles?: number;
  /** Land lower than this is not drawn, because the water hides it. */
  unseen?: number;
}

export interface Spot {
  x: number;
  z: number;
  /** Height in metres. */
  h: number;
  /** Metres up per metre ahead, 0 = flat. */
  steep: number;
}

export class Terrain extends Group {
  private heights: Float32Array;
  private side: number;
  private size: number;
  private stepSize: number;

  constructor(o: TerrainOptions) {
    super();
    const tiles = o.tiles ?? 8;
    // the number of cells has to be a multiple of the number of tiles
    const cells = Math.ceil(o.size / o.step / tiles) * tiles;
    this.size = o.size;
    this.stepSize = o.size / cells;
    this.side = cells + 1;
    this.heights = new Float32Array(this.side ** 2);
    for (let j = 0; j < this.side; j++) {
      for (let i = 0; i < this.side; i++) {
        this.heights[j * this.side + i] = o.height(this.place(i), this.place(j));
      }
    }
    const per = cells / tiles;
    for (let b = 0; b < tiles; b++) {
      for (let a = 0; a < tiles; a++) {
        const g = this.tile(a * per, b * per, per, o.unseen ?? -Infinity);
        if (g) this.add(new Mesh(g, o.material));
      }
    }
  }

  private place(i: number) {
    return i * this.stepSize - this.size / 2;
  }

  /** Height of the drawn land at a place, in metres. */
  heightAt(x: number, z: number): number {
    const last = this.side - 1.001;
    const u = Math.min(last, Math.max(0, (x + this.size / 2) / this.stepSize));
    const v = Math.min(last, Math.max(0, (z + this.size / 2) / this.stepSize));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const h = (a: number, b: number) => this.heights[b * this.side + a];
    const north = h(i, j) + (h(i + 1, j) - h(i, j)) * (u - i);
    const south = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * (u - i);
    return north + (south - north) * (v - j);
  }

  /** Depths for `engine.water.setBed`: waves get lower near the beaches and foam runs up. */
  depths(): WaterDepths {
    const every = this.side > 400 ? 2 : 1;
    const side = Math.floor((this.side - 1) / every) + 1;
    const depths = new Float32Array(side * side);
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) depths[j * side + i] = -this.heights[j * every * this.side + i * every];
    }
    const from = -this.size / 2;
    return { depths, width: side, height: side, x: from, z: from, spacing: this.stepSize * every };
  }

  /** Places found by chance: draws from `where` until `count` of them fit, or gives up after a while. */
  find(
    count: number,
    seed: number,
    where: (next: () => number) => [number, number],
    fits: (s: Spot) => boolean,
  ): Spot[] {
    const next = chance(seed);
    const out: Spot[] = [];
    for (let tries = 0; out.length < count && tries < count * 60; tries++) {
      const [x, z] = where(next);
      const h = this.heightAt(x, z);
      const steep = Math.hypot(this.heightAt(x + 1.5, z) - h, this.heightAt(x, z + 1.5) - h) / 1.5;
      const spot = { x, z, h, steep };
      if (fits(spot)) out.push(spot);
    }
    return out;
  }

  private tile(left: number, top: number, cells: number, unseen: number): BufferGeometry | null {
    const rows: [number, number, number][][] = [];
    for (let j = cells; j >= 0; j--) {
      rows.push(
        Array.from({ length: cells + 1 }, (_, i) => {
          const h = this.heights[(top + j) * this.side + left + i];
          return [this.place(left + i), h, this.place(top + j)] as [number, number, number];
        }),
      );
    }
    const g = skinOver(rows);
    const p = g.attributes.position;
    const index = g.index!.array;
    const kept: number[] = [];
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
      if (Math.max(p.getY(a), p.getY(b), p.getY(c)) > unseen) kept.push(a, b, c);
    }
    if (!kept.length) return null;
    g.setIndex(kept);
    // smooth across the edges of the tiles: the normals come from the whole map
    const n = g.attributes.normal;
    const d = this.stepSize;
    for (let k = 0; k < p.count; k++) {
      const [x, z] = [p.getX(k), p.getZ(k)];
      const dx = this.heightAt(x + d, z) - this.heightAt(x - d, z);
      const dz = this.heightAt(x, z + d) - this.heightAt(x, z - d);
      const l = Math.hypot(dx, 2 * d, dz);
      n.setXYZ(k, -dx / l, (2 * d) / l, -dz / l);
    }
    return g;
  }
}
