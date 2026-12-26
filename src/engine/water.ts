/**
 * The water. Eleven long waves are worked out here, on the processor, in the same way as in shaders/sea.wgsl, so
 * a game can ask for the height of the water and float things on it. Everything smaller exists only in the
 * picture. Water stands at y = 0.
 */
import { Color } from 'three';
import { WAVES } from './frame';
import { clamp, mix, smooth } from './gpu/math';
import type { Resources } from './gpu/resources';

const G = 9.81;

interface Wave {
  x: number;
  z: number;
  /** wave number, 2 pi / length */
  k: number;
  height: number;
  /** turns per second, times 2 pi */
  speed: number;
  shift: number;
}

export interface WaterDepths {
  /** Metres of water, row by row from north to south, below 0 = land. */
  depths: Float32Array;
  width: number;
  height: number;
  /** Place of the first value in the world, and the distance between two values, in metres. */
  x: number;
  z: number;
  spacing: number;
}

export class Water {
  /** false = no water at all: indoors, in the mountains, in space. */
  on = true;
  /** Height of the waves in metres (mean of the highest third). 'wind' = as the wind makes them. */
  waveHeight: number | 'wind' = 'wind';
  /** How far the wind has blown over the water in kilometres: a lake 2, a bay 20, the open sea 300. */
  fetch = 12;
  /** Degrees the waves come from. 'wind' = with the wind. */
  waveFrom: number | 'wind' = 'wind';
  /** What deep water looks like from above. */
  color = new Color(0.0042, 0.0125, 0.0105);
  /** 0 = clear as in the tropics, 1 = like a harbour. */
  murky = 0.15;
  /** Strength of the small ripples, 1 = as in life. */
  ripples = 0.92;
  /** Amount of foam, 1 = as in life. */
  foam = 1.25;

  /** What the picture uses now. */
  readonly now = { height: 0.3, period: 3, direction: [0, 1] as [number, number] };
  readonly waves: Wave[] = Array.from({ length: WAVES }, () => ({
    x: 0,
    z: 1,
    k: 1,
    height: 0,
    speed: 1,
    shift: 0,
  }));
  private time = 0;
  private bed: WaterDepths | null = null;
  private bedNew = false;
  private key = '';

  /** Depth of the water: waves get lower, sand shines through and foam runs up where it is shallow. */
  setBed(bed: WaterDepths | null) {
    this.bed = bed;
    this.bedNew = true;
  }

  /** Metres of water at a place, 60 where nothing is known, below 0 on land. */
  depthAt(x: number, z: number): number {
    const b = this.bed;
    if (!b) return 60;
    const u = clamp((x - b.x) / b.spacing, 0, b.width - 1.001);
    const v = clamp((z - b.z) / b.spacing, 0, b.height - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const at = (a: number, c: number) => b.depths[c * b.width + a];
    return mix(mix(at(i, j), at(i + 1, j), u - i), mix(at(i, j + 1), at(i + 1, j + 1), u - i), v - j);
  }

  /** Waves get lower in shallow water. The same line is in sea.wgsl. */
  private shoaling(depth: number) {
    return smooth(-0.1, 1, depth / (1.6 * this.now.height + 0.5));
  }

  /** Height of the water at a place, in metres. Exact close to the focus, farther away only nearly. */
  heightAt(x: number, z: number): number {
    if (!this.on) return -Infinity;
    // waves also move the surface sideways: look for the point that ends up here
    let px = x;
    let pz = z;
    let up = 0;
    const calm = this.shoaling(this.depthAt(x, z));
    for (let round = 0; round < 3; round++) {
      let dx = 0;
      let dz = 0;
      up = 0;
      for (const w of this.waves) {
        if (!w.height) continue;
        const phase = w.k * (w.x * px + w.z * pz) - w.speed * this.time + w.shift;
        const c = Math.cos(phase) * 0.55 * w.height;
        dx += w.x * c;
        dz += w.z * c;
        up += Math.sin(phase) * w.height;
      }
      px = x - dx * calm;
      pz = z - dz * calm;
    }
    return up * calm;
  }

  /** Direction at right angles to the water, over a square of the given size in metres. */
  normalAt(x: number, z: number, size = 1): [number, number, number] {
    const h = size / 2;
    const dx = (this.heightAt(x + h, z) - this.heightAt(x - h, z)) / size;
    const dz = (this.heightAt(x, z + h) - this.heightAt(x, z - h)) / size;
    const l = Math.hypot(dx, 1, dz);
    return [-dx / l, 1 / l, -dz / l];
  }

  update(r: Resources, wind: number, windTo: [number, number], dt: number): boolean {
    this.time += dt;
    // height and period that a wind makes over a distance (JONSWAP)
    const u = Math.max(wind, 0.5);
    const way = Math.min((this.fetch * 1000 * G) / u ** 2, 22000);
    const windHeight = (0.0016 * Math.sqrt(way) * u ** 2) / G;
    const height = this.waveHeight === 'wind' ? windHeight : this.waveHeight;
    let period = ((0.286 * way ** (1 / 3) * u) / G) * 0.92;
    if (this.waveHeight !== 'wind') period = Math.max(period, 3.6 * Math.sqrt(Math.max(height, 0.02)));
    let to = windTo;
    if (this.waveFrom !== 'wind') {
      const a = (this.waveFrom * Math.PI) / 180;
      to = [-Math.sin(a), Math.cos(a)];
    }
    this.now.height = clamp(height, 0.02, 9);
    this.now.period = clamp(period, 1.2, 9);
    this.now.direction = to;
    this.makeWaves();
    if (this.bedNew) {
      this.bedNew = false;
      const b = this.bed;
      if (b) r.setBed(b.depths, b.width, b.height);
      else r.setBed(new Float32Array([60]), 1, 1);
      return true;
    }
    return false;
  }

  /** Eleven waves of different length that together are as high as the sea should be. */
  private makeWaves() {
    const { height, period, direction } = this.now;
    const key = [height.toFixed(3), period.toFixed(2), direction.map((v) => v.toFixed(2))].join();
    if (key === this.key) return;
    this.key = key;
    const middle = Math.atan2(direction[0], direction[1]);
    let sum = 0;
    this.waves.forEach((w, i) => {
      const part = i / (WAVES - 1);
      // periods from a little longer than the usual one down to about a third
      const T = period * mix(1.18, 0.34, part ** 0.85);
      const omega = (2 * Math.PI) / T;
      const turn = middle + Math.sin(i * 2.4 + 0.6) * mix(0.18, 0.95, part);
      const energy = Math.exp(-1.25 * (T / period) ** 4) * (T / period) ** 5;
      w.x = Math.sin(turn);
      w.z = Math.cos(turn);
      w.k = omega ** 2 / G;
      w.speed = omega;
      w.shift = (i * 2.399963) % (2 * Math.PI);
      w.height = Math.sqrt(energy * (0.6 + 0.8 * part));
      sum += w.height ** 2 / 2;
    });
    // the height of the highest third is four times the standard deviation
    const scale = (height / 4) * Math.sqrt(1 / Math.max(sum, 1e-9));
    for (const w of this.waves) {
      w.height *= scale;
      // no wave may be steeper than about 1 : 9, it would break
      w.height = Math.min(w.height, 0.32 / w.k);
    }
  }

  /** Phase of wave i for a picture whose zero point lies at x, z. */
  phase(i: number, x: number, z: number): number {
    const w = this.waves[i];
    return (w.k * (w.x * x + w.z * z) - w.speed * this.time + w.shift) % (2 * Math.PI);
  }

  /** Corner and scale of the depth map for the shader. */
  bedFrame(originX: number, originZ: number): [number, number, number, number] {
    const b = this.bed;
    if (!b) return [0, 0, 0, 0];
    return [
      b.x - originX - b.spacing / 2,
      b.z - originZ - b.spacing / 2,
      1 / (b.width * b.spacing),
      1 / (b.height * b.spacing),
    ];
  }
}
