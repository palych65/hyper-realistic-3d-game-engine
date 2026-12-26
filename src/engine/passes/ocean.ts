/** Four patches of small waves (inverse Fourier transform on the graphics card) and the grid of the sea. */
import type { Timer } from '../gpu/device';
import { bufferOf } from '../gpu/device';
import { clamp, mix, smooth } from '../gpu/math';
import { HDR, type Resources } from '../gpu/resources';
import OCEAN from '../shaders/ocean.wgsl?raw';
import type { Water } from '../water';

/** Size in metres of the three patches of small waves. */
export const PATCHES = [47, 11.3, 2.71];
/** Size of the patch of the wind sea, the same as LARGE in sea.wgsl. */
const LARGE = 233;
/** Corners of the grid across and away from the camera, the same as in sea.wgsl. */
const ACROSS = 220;
const AWAY = 280;
const TAU = 2 * Math.PI;

const STEPS = ['seed', 'evolve', 'rows', 'cols', 'store'] as const;

export class Ocean {
  readonly grid: GPUBuffer;
  readonly corners = ACROSS * AWAY * 6;
  private pipes = {} as Record<(typeof STEPS)[number], GPUComputePipeline>;
  private settings: GPUBuffer[];
  private groups: GPUBindGroup[];
  private smallKey = '';
  private largeKey = '';
  private largeSize = 0;
  private largeSlope = 0.1;

  constructor(
    private r: Resources,
    private timer: Timer,
  ) {
    const d = r.device;
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    const points = 256 * 256;
    const start = d.createBuffer({ size: 4 * points * 16, usage: storage, label: 'start of the waves' });
    const fields = d.createBuffer({ size: points * 24, usage: storage, label: 'waves' });
    const foam = d.createBuffer({ size: 4 * points * 4, usage: storage, label: 'foam' });
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.settings = [0, 1, 2, 3].map(() => d.createBuffer({ size: 80, usage: uniform, label: 'ocean' }));

    const visibility = GPUShaderStage.COMPUTE;
    const picture = { storageTexture: { format: HDR, viewDimension: '2d-array' as const } };
    const layout = d.createBindGroupLayout({
      label: 'ocean',
      entries: [
        { binding: 0, visibility, buffer: {} },
        { binding: 1, visibility, buffer: { type: 'storage' } },
        { binding: 2, visibility, buffer: { type: 'storage' } },
        { binding: 3, visibility, buffer: { type: 'storage' } },
        { binding: 4, visibility, ...picture },
        { binding: 5, visibility, ...picture },
      ],
    });
    const module = r.module('ocean', OCEAN);
    for (const entryPoint of STEPS) {
      this.pipes[entryPoint] = d.createComputePipeline({
        label: entryPoint,
        layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module, entryPoint },
      });
    }
    const first = (t: GPUTexture) => t.createView({ dimension: '2d-array', mipLevelCount: 1 });
    this.groups = this.settings.map((buffer) =>
      d.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: { buffer: start } },
          { binding: 2, resource: { buffer: fields } },
          { binding: 3, resource: { buffer: foam } },
          { binding: 4, resource: first(r.textures.waveShift) },
          { binding: 5, resource: first(r.textures.waveSlope) },
        ],
      }),
    );
    this.grid = this.makeGrid();
  }

  private makeGrid() {
    const corners = new Uint32Array(this.corners);
    let k = 0;
    for (let j = 0; j < AWAY; j++) {
      for (let i = 0; i < ACROSS; i++) {
        const p = j * (ACROSS + 1) + i;
        const q = p + ACROSS + 1;
        corners.set([p, p + 1, q, p + 1, q + 1, q], k);
        k += 6;
      }
    }
    return bufferOf(this.r.device, corners, GPUBufferUsage.INDEX, 'grid of the sea');
  }

  update(e: GPUCommandEncoder, water: Water, wind: number, windTo: [number, number], time: number, dt: number) {
    const q = this.r.queue;
    // how much the small waves tilt the water (Cox and Munk), shared out between the patches
    const slope = 0.003 + 0.00512 * Math.min(wind, 22);
    const shares = [0.1, 0.3, 0.5].map((p) => p * slope);
    const limits = [TAU / 9, TAU, TAU / 0.22, TAU / 0.022];
    const smallKey = `${Math.round(wind * 2)} ${Math.round(Math.atan2(windTo[1], windTo[0]) * 20)}`;
    const newSmall = smallKey !== this.smallKey;
    this.smallKey = smallKey;
    const foamFrom = mix(0.62, 0.3, smooth(5, 16, wind));
    for (let l = 0; l < 3; l++) {
      const numbers = [...PATCHES, 0, ...windTo, wind, time, ...shares, 0, ...limits, l, dt, 2.1, foamFrom];
      q.writeBuffer(this.settings[l], 0, new Float32Array(numbers));
    }
    const newLarge = this.largeSea(water, wind, time, dt);

    const pass = e.beginComputePass({ label: 'waves', timestampWrites: this.timer.pass('waves') });
    for (let l = 0; l < 4; l++) {
      pass.setBindGroup(0, this.groups[l]);
      if (l === 3 ? newLarge : newSmall) {
        pass.setPipeline(this.pipes.seed);
        pass.dispatchWorkgroups(32, 32);
      }
      pass.setPipeline(this.pipes.evolve);
      pass.dispatchWorkgroups(32, 32);
      pass.setPipeline(this.pipes.rows);
      pass.dispatchWorkgroups(256);
      pass.setPipeline(this.pipes.cols);
      pass.dispatchWorkgroups(256);
      pass.setPipeline(this.pipes.store);
      pass.dispatchWorkgroups(32, 32);
    }
    pass.end();
    this.r.mipmaps(e, this.r.textures.waveSlope);
  }

  /** The wind sea away from the focus: as high, long and turned as the waves of water.ts. */
  private largeSea(water: Water, wind: number, time: number, dt: number): boolean {
    const { height, period, direction: dir } = water.now;
    const peak = TAU / clamp(1.56 * period * period, 8, 60);
    const lowest = TAU / 62;
    const highest = TAU / 4.4;
    const key = `${Math.round(height * 25)} ${Math.round(period * 5)} ${Math.round(Math.atan2(dir[1], dir[0]) * 24)}`;
    const fresh = key !== this.largeKey;
    this.largeKey = key;
    if (fresh) {
      let sum = 0;
      let squeeze = 0;
      const dk = TAU / LARGE;
      for (let y = -64; y < 64; y++) {
        for (let x = -64; x < 64; x++) {
          const kx = x * dk;
          const kz = y * dk;
          const k = Math.hypot(kx, kz);
          if (k < lowest || k > highest) continue;
          const along = Math.max((kx * dir[0] + kz * dir[1]) / k, 0);
          const v = (Math.exp(-1.25 * (peak / k) ** 2) / k ** 4) * mix(along * along, 1, 0.06);
          sum += v;
          squeeze += v * k * k;
        }
      }
      this.largeSize = (height / 4) ** 2 / Math.max(sum, 1e-9);
      this.largeSlope = Math.sqrt(squeeze * this.largeSize);
    }
    // Foam appears where the surface is squeezed most, on as much of the sea as is usual for the wind (Monahan).
    const share = clamp(3.84e-6 * wind ** 3.41 * 0.8, 1e-5, 0.1);
    const t = Math.sqrt(-2 * Math.log(share));
    const limit = t - (2.30753 + 0.27061 * t) / (1 + 0.99229 * t + 0.04481 * t * t);
    const spread = Math.max(this.largeSlope, 0.01);
    this.r.queue.writeBuffer(
      this.settings[3],
      0,
      new Float32Array([
        ...[...PATCHES, LARGE],
        ...[...dir, wind, time],
        ...[0, 0, 0, this.largeSize],
        ...[lowest, highest, peak, 0],
        ...[3, dt, 1 / (spread * 0.32), limit * spread],
      ]),
    );
    return fresh;
  }
}
